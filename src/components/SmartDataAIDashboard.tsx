import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';

type Row = Record<string, string | number | boolean>;
type Dataset = { id:string; name:string; rows:Row[]; headers:string[]; input:number; blank:number; duplicates:number; missing:number };
const norm = (v:unknown) => String(v ?? '').trim().toLowerCase().replace(/\s+/g,' ');
const num = (v:unknown):number|null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const s=v.trim().replace(/[₹$£€,\s%]/g,'');
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n=Number(s); return Number.isFinite(n)?n:null;
};
const fmt = (n:number) => new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(n);
const DB_NAME='smartdata-ai-workspace', DB_STORE='datasets', DB_KEY='current';
const saveWorkspace=async(data:Dataset[])=>{if(typeof indexedDB==='undefined')return;await new Promise<void>((resolve,reject)=>{const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(DB_STORE))req.result.createObjectStore(DB_STORE);};req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;const tx=db.transaction(DB_STORE,'readwrite');tx.objectStore(DB_STORE).put(data,DB_KEY);tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};};});};
const loadWorkspace=async():Promise<Dataset[]>=>{if(typeof indexedDB==='undefined')return [];return new Promise((resolve)=>{const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(DB_STORE))req.result.createObjectStore(DB_STORE);};req.onerror=()=>resolve([]);req.onsuccess=()=>{const db=req.result;const tx=db.transaction(DB_STORE,'readonly');const get=tx.objectStore(DB_STORE).get(DB_KEY);get.onsuccess=()=>resolve(Array.isArray(get.result)?get.result:[]);get.onerror=()=>resolve([]);tx.oncomplete=()=>db.close();};});};
const canonicalKey=(h:string)=>norm(h).replace(/[^a-z0-9]/g,'').replace(/(foreignkey|primarykey)$/,'').replace(/(id|name|title|label)$/,'').replace(/^(fk|pk)/,'');
const isLabelField=(h:string)=>{const k=norm(h).replace(/[^a-z0-9]+/g,'_');return /(^|_)(name|title|label|city|state|country|category|description|email)$/.test(k)||/(name|title|city|state|country)$/.test(k);};
const labelFor=(column:string,fields:string[])=>fields.find(h=>h!==column&&canonicalKey(h)===canonicalKey(column)&&isLabelField(h))||fields.find(h=>h===canonicalKey(column)+'_name')||column;
const isIdField=(h:string)=>/(^|[_\s-])(id|key|code|uuid|sku|zip|postal)([_\s-]|$)/i.test(h)||/(id|_key|_code|_uuid|_sku)$/i.test(h);
const fieldBase=(h:string)=>canonicalKey(h).replace(/[^a-z0-9]/g,'');
const safeField=(h:string)=>norm(h).replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
const semanticKey=(h:string)=>{
 const k=norm(h).replace(/[^a-z0-9]+/g,' ').trim().split(' ');
 const aliases:Record<string,string>={item:'product',sku:'product',products:'product',items:'product',seller:'seller',vendor:'seller',merchant:'seller',client:'customer',buyer:'customer',user:'customer',dept:'department',cat:'category',unitcost:'unit cost'};
 const tokens=k.map(t=>aliases[t]||t);
 return tokens.filter(t=>!['id','key','code','uuid','name','title','label','description','fk','pk'].includes(t)).join(' ').trim();
};
const joinCandidate=(left:string,right:string)=>{
 const a=semanticKey(left),b=semanticKey(right);
 if(isIdField(left)||isIdField(right)){
  if(!isIdField(left)||!isIdField(right))return false;
  return a===b||!a||!b;
 }
 // Descriptive dimensions can link too (e.g. Category ↔ Unit Cost Category).
 return !!a&&a===b;
};
const joinStats=(a:Dataset,b:Dataset,ha:string,hb:string)=>{
 const index=new Map<string,Row[]>();
 b.rows.forEach(r=>{const k=norm(r[hb]);if(k){const list=index.get(k)||[];list.push(r);index.set(k,list);}});
 const av=new Set(a.rows.map(r=>norm(r[ha])).filter(Boolean));
 const bv=new Set(index.keys());
 let matches=0;av.forEach(v=>{if(bv.has(v))matches++;});
 const coverage=matches/Math.max(1,Math.min(av.size,bv.size));
 const generic=!fieldBase(ha)||!fieldBase(hb);
 // Generic id ↔ named foreign key needs strong overlap to avoid accidental joins.
 const idJoin=isIdField(ha)&&isIdField(hb);
 const qualified=matches>=2&&(idJoin?(generic?coverage>=0.8:coverage>=0.05):coverage>=0.5);
 return {matches,coverage,qualified,index};
};
const descriptiveFields=(d:Dataset,key:string)=>d.headers.filter(h=>h!==key&&!isIdField(h)&&(
 isLabelField(h)||/(description|type|status|city|state|country|region|category|brand|model|unit|address)/i.test(h)
));

const clean = (input:Row[], name:string):Dataset => {
  const originalCount=input.length;
  const nonblank=input.filter(r=>Object.values(r).some(v=>v!==null&&v!==undefined&&String(v).trim()!==''));
  const blank=originalCount-nonblank.length;
  if(!nonblank.length) throw new Error(name+': no usable rows found');
  const oldKeys=Array.from(new Set(nonblank.flatMap(r=>Object.keys(r))));
  const headers=oldKeys.map((h,i)=>String(h).replace(/\uFEFF/g,'').replace(/\s+/g,' ').trim()||('Column '+(i+1)));
  const missing=nonblank.reduce((n,r)=>n+oldKeys.filter(k=>r[k]===null||r[k]===undefined||String(r[k]).trim()==='').length,0);
  const rows=nonblank.map(r=>{
    const out:Row={};
    oldKeys.forEach((k,i)=>{
      let v:any=r[k]??'';
      if(typeof v==='string') v=v.replace(/\u00a0/g,' ').trim();
      if(v instanceof Date&&!Number.isNaN(v.getTime())) v=v.toISOString().slice(0,10);
      out[headers[i]]=typeof v==='string'||typeof v==='number'||typeof v==='boolean'?v:String(v);
    });
    return out;
  });
  headers.forEach(h=>{
    if(/(^|\b)(id|code|zip|postal|phone|mobile|year)(\b|$)/i.test(h)) return;
    const vals=rows.map(r=>r[h]).filter(v=>v!=='');
    if(vals.length&&vals.filter(v=>num(v)!==null).length/vals.length>=.85)
      rows.forEach(r=>{if(r[h]!==''){const n=num(r[h]);if(n!==null)r[h]=n;}});
  });
  const seen=new Set<string>(); let duplicates=0;
  const unique=rows.filter(r=>{
    const key=JSON.stringify(headers.map(h=>norm(r[h])));
    if(seen.has(key)){duplicates++;return false;} seen.add(key);return true;
  });
  if(!unique.length) throw new Error(name+': no rows remained after cleaning');
  return {id:name+'-'+Date.now()+'-'+Math.random(),name,rows:unique,headers,input:originalCount,blank,duplicates,missing};
};
const parseFile = (buffer:ArrayBuffer,name:string):Dataset[] => {
  const wb=XLSX.read(buffer,{type:'array',cellDates:true,raw:true});
  const result:Dataset[]=[];
  wb.SheetNames.forEach(sheet=>{
    const matrix=XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet],{header:1,defval:'',raw:true}) as unknown[][];
    let best=-1,score=-1;
    for(let i=0;i<Math.min(30,matrix.length);i++){
      const row=matrix[i]||[];
      const filled=row.filter(v=>String(v??'').trim()!=='').length;
      if(filled<2)continue;
      const txt=row.map(String).join(' ').toLowerCase();
      const semantic=(txt.match(/date|name|id|item|product|price|amount|total|revenue|sales|customer|order|quantity|category|country|city|session|conversion|device|channel|campaign|cost|click|view|rating|profit/g)||[]).length;
      const next=matrix.slice(i+1,i+8).filter(r=>r?.some(v=>String(v??'').trim()!=='')).length;
      const s=filled*8+semantic*5+next*2-i*.2;
      if(s>score){score=s;best=i;}
    }
    if(best<0)return;
    const raw=(matrix[best]||[]).map((v,i)=>String(v??'').replace(/\s+/g,' ').trim()||('Column '+(i+1)));
    const headers=raw.map((h,i)=>raw.indexOf(h)===i?h:h+'_'+(i+1));
    const rows:Row[]=matrix.slice(best+1).filter(r=>r?.some(v=>String(v??'').trim()!=='')).map(r=>{
      const out:Row={};
      headers.forEach((h,i)=>{const v=r?.[i];out[h]=v instanceof Date&&!Number.isNaN(v.getTime())?v.toISOString().slice(0,10):v==null?'':typeof v==='string'||typeof v==='number'||typeof v==='boolean'?v:String(v);});
      return out;
    });
    if(rows.length)result.push(clean(rows,name+' / '+sheet));
  });
  return result;
};
const css = '.shell{min-height:100vh;display:flex;background:#090e19;color:#e8edf8;font:14px Inter,system-ui,sans-serif}.side{width:225px;flex-shrink:0;background:#0d1422;border-right:1px solid #202a3c;padding:22px 14px;display:flex;flex-direction:column}.brand{font-size:16px;font-weight:800;padding:8px 10px 30px}.brand i{font-style:normal;color:#a895ff}.navlabel{font-size:9px;letter-spacing:1.5px;color:#63708a;padding:10px}.nav{border:0;background:transparent;color:#91a0b9;text-align:left;padding:12px;border-radius:9px;margin:2px 0;cursor:pointer}.nav.active,.nav:hover{background:#272044;color:#d8ceff}.sidefoot{margin-top:auto;background:#191b35;border:1px solid #39335e;border-radius:12px;padding:13px;color:#aeb7d0;font-size:10px;line-height:1.6}.main{min-width:0;flex:1}.top{height:65px;background:#0d1422;border-bottom:1px solid #202a3c;display:flex;align-items:center;justify-content:space-between;padding:0 26px}.muted{color:#8390a9;font-size:11px}.search,.select,.btn{border:1px solid #303b53;background:#171f31;color:#e4e9f7;border-radius:9px;padding:10px 12px;font-size:11px}.search{width:min(250px,35vw)}.content{max-width:1500px;margin:auto;padding:26px}.head{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;margin-bottom:18px}.eyebrow{color:#a895ff;font-size:10px;letter-spacing:1.5px;font-weight:800}.head h1{font-size:25px;margin:7px 0 4px}.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.btn{cursor:pointer;font-weight:700}.primary{background:linear-gradient(110deg,#7564ff,#b75bc9);border:0;color:white}.notice{padding:12px 14px;border:1px solid #38345e;background:#171a34;color:#c5bbff;border-radius:10px;font-size:11px;margin-bottom:15px;line-height:1.5}.chips{display:flex;gap:8px;overflow:auto;margin-bottom:15px}.chip{white-space:nowrap;border:1px solid #303b53;background:#131c2d;color:#aab6cc;border-radius:8px;padding:9px 12px;font-size:10px;cursor:pointer}.chip.sel{border-color:#8c78ff;background:#272044;color:#e1d9ff}.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:11px;margin-bottom:13px}.card,.panel{background:linear-gradient(145deg,#151e2e,#111827);border:1px solid #273249;border-radius:13px;padding:15px;min-width:0}.kl{font-size:10px;color:#8e9bb4}.kv{font-size:23px;font-weight:800;margin:11px 0 5px}.ks{font-size:10px;color:#65d6ad}.twocol{display:grid;grid-template-columns:1.4fr 1fr;gap:12px;margin-bottom:13px}.paneltitle{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;margin-bottom:14px}.paneltitle b{font-size:13px}.paneltitle small{display:block;color:#8390a9;font-size:10px;margin-top:5px}.pill{font-size:9px;color:#c0b4ff;border:1px solid #48406f;border-radius:20px;padding:5px 8px}.bars{height:185px;display:flex;align-items:stretch;gap:8px;justify-content:space-around}.barcol{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:5px}.barcol em{font-style:normal;font-size:9px;color:#aab4c8}.bartrack{height:135px;width:100%;background:#1b2638;border-radius:5px 5px 0 0;display:flex;align-items:flex-end;overflow:hidden}.bartrack i{width:100%;display:block;border-radius:5px 5px 0 0}.barcol small{font-size:9px;color:#8794ad;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}.donutrow{display:flex;gap:18px;align-items:center;flex-wrap:wrap;justify-content:center}.donut{width:150px;height:150px;border-radius:50%;display:grid;place-items:center}.donut div{width:88px;height:88px;border-radius:50%;background:#141c2b;display:grid;place-content:center;text-align:center}.donut strong{font-size:17px}.donut small{font-size:9px;color:#8290a9}.legend{flex:1;min-width:150px}.legend div{display:grid;grid-template-columns:8px 1fr auto;gap:8px;align-items:center;font-size:10px;color:#aab5c9;margin:9px 0}.legend i{width:8px;height:8px;border-radius:50%}.table{padding:0;overflow:hidden;margin-top:13px}.tablehead{display:flex;justify-content:space-between;align-items:center;padding:15px;border-bottom:1px solid #273249}.tablewrap{overflow:auto;max-height:520px}.table table{width:100%;border-collapse:collapse;white-space:nowrap;font-size:11px}.table th{position:sticky;top:0;background:#172235;color:#8290a9;text-align:left;font-size:9px;padding:12px}.table td{padding:11px 12px;border-top:1px solid #202b3f;color:#bdc7da}.table tr:hover td{background:#ffffff08}.foot{padding:11px 14px;border-top:1px solid #273249;color:#77849d;font-size:10px}.empty{text-align:center;padding:55px 20px;border:1px dashed #39435c;border-radius:15px;background:#111a29}.empty h2{font-size:18px}.empty p{max-width:540px;margin:10px auto 18px;color:#8996ad;font-size:12px;line-height:1.7}.rel{display:grid;grid-template-columns:1fr auto 1fr;gap:12px;align-items:center;padding:13px;border:1px solid #29354c;border-radius:10px;margin:9px 0;background:#131c2c}.rel small{display:block;color:#8491a9;font-size:10px;margin-top:4px}.match{color:#65d6ad;font-size:10px;text-align:center}.quality{display:grid;grid-template-columns:1fr 60px;gap:10px;padding:10px 0;border-bottom:1px solid #253047;font-size:11px}.quality b{text-align:right}.qbar{grid-column:1/-1;height:6px;background:#27344a;border-radius:9px;overflow:hidden}.qbar i{display:block;height:100%;background:linear-gradient(90deg,#7966ff,#b75bc9)}@media(max-width:900px){.side{width:180px}.kpis{grid-template-columns:repeat(2,1fr)}.twocol{grid-template-columns:1fr}}@media(max-width:620px){.side{display:none}.top{padding:0 12px;height:58px}.content{padding:17px 12px}.head{align-items:flex-start;flex-direction:column}.head h1{font-size:22px}.actions{width:100%}.search{width:140px}.card,.panel{padding:12px}.kv{font-size:19px}.rel{grid-template-columns:1fr}.match{text-align:left}}';
function Chart({title,labels,values,donut=false}:{title:string;labels:string[];values:number[];donut?:boolean}){
 const colors=['#9277ff','#39c5a2','#f19b55','#e36c91','#58a6df','#b3c75d','#c17de0','#e3c15a'];const max=Math.max(1,...values);const total=values.reduce((a,b)=>a+b,0);
 if(!values.length)return null;
 return <div className="panel"><div className="paneltitle"><div><b>{title}</b><small>Computed from uploaded rows</small></div><span className="pill">{donut?'Distribution':'Comparison'}</span></div>
 {donut?<div className="donutrow"><div className="donut" style={{background:'conic-gradient('+values.map((v,i)=>{const start=values.slice(0,i).reduce((a,b)=>a+b,0)/Math.max(1,total)*100;return colors[i%colors.length]+' '+start+'% '+(start+v/Math.max(1,total)*100)+'%';}).join(',')+')'}}><div><strong>{fmt(total)}</strong><small>Total</small></div></div><div className="legend">{labels.map((l,i)=><div key={l}><i style={{background:colors[i%colors.length]}}/><span>{l}</span><b>{fmt(values[i])}</b></div>)}</div></div>
 :<div className="bars">{values.map((v,i)=><div className="barcol" key={labels[i]}><em>{fmt(v)}</em><div className="bartrack"><i style={{height:Math.max(3,v/max*100)+'%',background:colors[i%colors.length]}}/></div><small>{labels[i]}</small></div>)}</div>}</div>;
}
export function SmartDataAIDashboard(){
 const [datasets,setDatasets]=useState<Dataset[]>([]);const [activeId,setActiveId]=useState('');const [section,setSection]=useState('Overview');const [query,setQuery]=useState('');const [notice,setNotice]=useState('Upload a dataset or ZIP archive to begin.');const [busy,setBusy]=useState(false);const [metric,setMetric]=useState('');const [grain,setGrain]=useState('all');const [rankMode,setRankMode]=useState('top');const [rankCount,setRankCount]=useState('10');const [trendGrain,setTrendGrain]=useState('month');
 const [restored,setRestored]=useState(false);const [selectedFiles,setSelectedFiles]=useState<File[]>([]);
 useEffect(()=>{let alive=true;loadWorkspace().then(saved=>{if(alive&&saved.length){setDatasets(saved);setActiveId(saved[0].id);setNotice('Restored '+saved.length+' saved dataset(s) from this browser. Upload more files or continue analysis.');}if(alive)setRestored(true);});return()=>{alive=false;};},[]);
 useEffect(()=>{if(restored)saveWorkspace(datasets).catch(()=>setNotice('Browser storage is full. Export your cleaned CSV files to keep a backup.'));},[datasets,restored]);

 const active=datasets.find(d=>d.id===activeId)||datasets[0];const rows=active?.rows||[];const headers=active?.headers||[];
 const dateCol=headers.find(h=>/date|time|timestamp|created|updated|approved|delivered|purchase/i.test(h));
 const relatedRows=useMemo(()=>{
  const joins=datasets.filter(d=>d.id!==active?.id).flatMap(other=>{
   const pairs:{left:string;right:string;other:Dataset;index:Map<string,Row[]>}[]=[];
   headers.forEach(left=>other.headers.forEach(right=>{
    if(!joinCandidate(left,right))return;
    const stats=joinStats(active||({rows,headers} as Dataset),other,left,right);
    if(stats.qualified)pairs.push({left,right,other,index:stats.index});
   }));
   return pairs;
  });
  return rows.map(row=>{
   const out:Row={...row};
   joins.forEach(({left,right,other,index})=>{
    const key=norm(row[left]);if(!key)return;
    const matches=index.get(key)||[];if(!matches.length)return;
    const rawBase=fieldBase(left)||fieldBase(right)||safeField(right).replace(/(^|_)id$/,'')||'related';
    const base=rawBase||'related';
    descriptiveFields(other,right).forEach(label=>{
     const values=Array.from(new Set(matches.map(m=>String(m[label]??'').trim()).filter(Boolean)));
     if(!values.length)return;
     const labelSafe=safeField(label);
     const outputName=labelSafe.startsWith(base+'_')?labelSafe:base+'_'+labelSafe;
     const combined=Array.from(new Set([...(out[outputName]!==undefined&&out[outputName]!==''?[String(out[outputName])]:[]),...values]));
     out[outputName]=combined.join(' / ');
    });
   });
   return out;
  });
 },[rows,datasets,active?.id,headers]);
 const displayHeaders=useMemo(()=>[...headers,...Array.from(new Set(relatedRows.flatMap(r=>Object.keys(r).filter(k=>!headers.includes(k)))))],[relatedRows,headers]);
 const displayValue=(r:Row,h:string)=>{const v=(r as any)[h];if(v!==undefined&&v!==null&&v!=='')return v;const alt=h.replace(/_id$/i,'_name');return (r as any)[alt]??r[h];};
 const timeFilteredRows=useMemo(()=>{if(!dateCol||grain==='all')return relatedRows;const parsed=relatedRows.map(r=>({r,t:new Date(String(r[dateCol]))})).filter(x=>!Number.isNaN(x.t.getTime()));if(!parsed.length)return relatedRows;const latest=Math.max(...parsed.map(x=>x.t.getTime()));const edge=new Date(latest);if(grain==='week')edge.setDate(edge.getDate()-7);else if(grain==='month')edge.setDate(edge.getDate()-30);else if(grain==='quarter')edge.setDate(edge.getDate()-90);else if(grain==='year')edge.setDate(edge.getDate()-365);return parsed.filter(x=>x.t>=edge).map(x=>x.r);},[relatedRows,dateCol,grain]);
 const numericCols=useMemo(()=>displayHeaders.filter(h=>{const a=relatedRows.filter(r=>(r as any)[h]!==''&&(r as any)[h]!=null);return a.length>0&&a.filter(r=>num((r as any)[h])!==null).length/a.length>=.75;}),[displayHeaders,relatedRows]);
 const catCols=useMemo(()=>displayHeaders.filter(h=>!numericCols.includes(h)&&new Set(relatedRows.map(r=>norm((r as any)[h])).filter(Boolean)).size>1),[displayHeaders,relatedRows,numericCols]);
 const measure=metric&&numericCols.includes(metric)?metric:numericCols.find(h=>/revenue|sales|amount|total|price|cost|profit|value|spend|click|view|session/i.test(h))||numericCols[0]||'';
 const total=measure?visible.reduce((s,r)=>s+(num(r[measure])||0),0):0;
 const customer=displayHeaders.find(h=>/customer.*(name|label)|client.*(name|label)|user.*(name|label)/i.test(h))||headers.find(h=>/customer|client|user|visitor/i.test(h));const item=displayHeaders.find(h=>/(product|item|sku|category|service).*(name|title|label)/i.test(h))||headers.find(h=>/product|item|sku|category|service/i.test(h));
 const uniq=(col?:string)=>col?new Set(rows.map(r=>norm(r[col])).filter(Boolean)).size:0;
 const visible=timeFilteredRows.filter(r=>!query||displayHeaders.some(h=>String((r as any)[h]??'').toLowerCase().includes(query.toLowerCase())));
 const relationships=useMemo(()=>{
  const found:{a:string;b:string;key:string;matches:number;coverage:number}[]=[];
  for(let i=0;i<datasets.length;i++)for(let j=i+1;j<datasets.length;j++){
   const a=datasets[i],b=datasets[j];
   a.headers.forEach(ha=>b.headers.forEach(hb=>{
    if(!joinCandidate(ha,hb))return;
    const stats=joinStats(a,b,ha,hb);
    if(stats.qualified)found.push({a:a.name,b:b.name,key:ha+' ↔ '+hb,matches:stats.matches,coverage:stats.coverage});
   }));
  }
  const seen=new Set<string>();
  return found.sort((a,b)=>b.coverage-a.coverage||b.matches-a.matches).filter(x=>{const k=[x.a,x.b,x.key].join('|');if(seen.has(k))return false;seen.add(k);return true;});
 },[datasets]);
 const selectFiles=(e:React.ChangeEvent<HTMLInputElement>)=>{const incoming=Array.from(e.target.files||[]);if(incoming.length)setSelectedFiles(prev=>{const seen=new Set(prev.map(f=>f.name+'|'+f.size+'|'+f.lastModified));return [...prev,...incoming.filter(f=>!seen.has(f.name+'|'+f.size+'|'+f.lastModified))];});e.target.value='';};
 const upload=async(selected:File[])=>{
  if(!selected.length)return;setBusy(true);setNotice('Scanning '+selected.length+' upload(s), extracting archives and cleaning tables…');
  const parsed:Dataset[]=[];const errors:string[]=[];let scanned=0;
  const parseOne=async(buffer:ArrayBuffer,name:string)=>{
   const ext=name.toLowerCase().split('.').pop();
   if(['json','jsonl'].includes(ext||'')){const t=new TextDecoder().decode(buffer);const d=ext==='jsonl'?t.split(/\r?\n/).filter(Boolean).map(x=>JSON.parse(x)):JSON.parse(t);const arr=Array.isArray(d)?d:Array.isArray((d as any)?.data)?(d as any).data:[d];parsed.push(clean(arr as Row[],name));return;}
   if(['csv','tsv','txt','xlsx','xls','xlsm','ods'].includes(ext||'')){const result=parseFile(buffer,name);if(!result.length)throw new Error('No usable table or worksheet found');parsed.push(...result);return;}
   throw new Error('Unsupported file type');
  };
  try{
   for(const f of selected){
    try{
     if(f.name.toLowerCase().endsWith('.zip')){
      const zip=await JSZip.loadAsync(await f.arrayBuffer());const files=Object.values(zip.files).filter(z=>!z.dir&&/\.(csv|tsv|txt|xlsx|xls|xlsm|ods|json|jsonl)$/i.test(z.name)&&!z.name.split('/').some(p=>p==='__MACOSX'||p.startsWith('._')||p.startsWith('.')));
      scanned+=files.length;
      if(!files.length){errors.push(f.name+': no supported data files inside');continue;}
      for(const z of files){try{await parseOne(await z.async('arraybuffer'),z.name);}catch(err){errors.push(z.name+': '+(err instanceof Error?err.message:'read error'));}}
     }else{scanned++;await parseOne(await f.arrayBuffer(),f.name);}
    }catch(err){errors.push(f.name+': '+(err instanceof Error?err.message:'read error'));}
   }
   if(!parsed.length)throw new Error('No usable dataset found. Supported: ZIP, CSV, TSV, TXT, XLSX, XLS, XLSM, ODS, JSON and JSONL. '+errors.slice(0,3).join(' | '));
   setDatasets(prev=>[...prev,...parsed]);setActiveId(parsed[0].id);setMetric('');setQuery('');setSelectedFiles([]);
   const all=parsed.reduce((s,d)=>s+d.rows.length,0),dup=parsed.reduce((s,d)=>s+d.duplicates,0),miss=parsed.reduce((s,d)=>s+d.missing,0);
   setNotice(scanned+' files scanned · '+parsed.length+' tables/sheets loaded · '+fmt(all)+' clean rows · '+fmt(dup)+' exact duplicates removed · '+fmt(miss)+' missing cells flagged · '+errors.length+' skipped. Related datasets are being matched automatically.');
  }catch(err){setNotice(err instanceof Error?err.message:'Files could not be read.');}
  finally{setBusy(false);}
 };
 const exportCsv=()=>{if(!active)return;const csv=[displayHeaders.map(h=>'"'+h.replace(/"/g,'""')+'"').join(','),...visible.map(r=>displayHeaders.map(h=>'"'+String(displayValue(r,h)??'').replace(/"/g,'""')+'"').join(','))].join('\r\n');const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='smartdata-cleaned.csv';a.click();URL.revokeObjectURL(url);};
 const distribution=(col:string)=>{const map=new Map<string,number>();visible.forEach(r=>{const k=String((r as any)[col]??'').trim()||'(blank)';map.set(k,(map.get(k)||0)+(measure?(num((r as any)[measure])||0):1));});return [...map.entries()].sort((a,b)=>rankMode==='top'?b[1]-a[1]:a[1]-b[1]).slice(0,Number(rankCount));};
 const trendData=useMemo(()=>{if(!dateCol||!measure)return {labels:[] as string[],values:[] as number[]};const buckets=new Map<string,number>();visible.forEach(r=>{const d=new Date(String(r[dateCol]));if(Number.isNaN(d.getTime()))return;let key='';if(trendGrain==='week'){const x=new Date(d);x.setDate(x.getDate()-((x.getDay()+6)%7));key=x.toISOString().slice(0,10);}else if(trendGrain==='year')key=String(d.getFullYear());else key=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');buckets.set(key,(buckets.get(key)||0)+(num(r[measure])||0));});const sorted=[...buckets.entries()].sort((a,b)=>a[0].localeCompare(b[0]));return {labels:sorted.map(x=>x[0]),values:sorted.map(x=>x[1])};},[visible,dateCol,measure,trendGrain]);
 const nav=['Overview','Analytics','Data explorer','Data relationships','Data quality'];
 const rankRows=useMemo(()=>{if(!measure)return [];const map=new Map<string,number>();const entityCol=item||customer||'';const labelCol=entityCol?labelFor(entityCol,displayHeaders):'';visible.forEach(r=>{const k=String((r as any)[labelCol]??r[entityCol]??'Unlabelled');map.set(k,(map.get(k)||0)+(num(r[measure])||0));});return [...map.entries()].sort((a,b)=>rankMode==='top'?b[1]-a[1]:a[1]-b[1]).slice(0,Number(rankCount));},[visible,measure,item,customer,rankMode,rankCount,displayHeaders]);
 return <main className="shell"><style>{css}</style><aside className="side"><div className="brand">✦ SmartData <i>AI</i></div><div className="navlabel">WORKSPACE</div>{nav.map(n=><button key={n} className={'nav '+(section===n?'active':'')} onClick={()=>setSection(n)}>{n}</button>)}<div className="sidefoot"><b>✦ Universal data engine</b><br/>Multi-file import · automatic cleaning · relationship discovery · dynamic charts</div></aside><section className="main"><header className="top"><span className="muted">Workspace　/　{section}</span><input className="search" placeholder="Search current dataset…" value={query} onChange={e=>setQuery(e.target.value)}/></header><div className="content">
 <div className="head"><div><div className="eyebrow">✦ DATA INTELLIGENCE</div><h1>{section==='Overview'?'Analytics overview':section}</h1><div className="muted">Clean first. Connect related datasets. Then build insights from actual data.</div></div><div className="actions"><button className="btn" disabled={!active} onClick={exportCsv}>↓ Export clean CSV</button><button className="btn" disabled={!datasets.length} onClick={()=>{if(confirm("Remove all datasets saved in this browser?")){setDatasets([]);setActiveId("");setNotice("Workspace cleared.");}}}>Clear workspace</button><label className="btn primary">{busy?'Reading…':'＋ Add files'}<input type="file" multiple accept=".zip,.csv,.tsv,.txt,.xlsx,.xls,.xlsm,.ods,.json,.jsonl" onChange={selectFiles} disabled={busy} style={{display:'none'}}/></label></div></div>
 <div className="notice">✦　{notice}　<span style={{opacity:.8}}>· Browser auto-save: {restored?'On':'Loading'}</span></div>
 {selectedFiles.length>0&&<div className="panel" style={{marginBottom:14}}><div className="paneltitle"><div><b>{selectedFiles.length} file(s) selected</b><small>आप और फाइलें जोड़ सकते हैं; पहले चुनी गई फाइलें सुरक्षित रहेंगी।</small></div><div className="actions"><button className="btn" onClick={()=>setSelectedFiles([])} disabled={busy}>Clear selection</button><button className="btn primary" onClick={()=>upload(selectedFiles)} disabled={busy}>{busy?'Processing…':'Process all selected files'}</button></div></div><div className="chips">{selectedFiles.map((f,i)=><span className="chip sel" key={f.name+f.size+f.lastModified}>{f.name} · {fmt(f.size/1024)} KB</span>)}</div></div>}
 {datasets.length>0&&<div className="actions" style={{justifyContent:'flex-end',marginBottom:12}}><span className="muted">Time</span><select className="select" value={grain} onChange={e=>setGrain(e.target.value)}><option value="all">All time</option><option value="week">Last 7 days</option><option value="month">Last 30 days</option><option value="quarter">Last 90 days</option><option value="year">Last 365 days</option></select><span className="muted">Trend</span><select className="select" value={trendGrain} onChange={e=>setTrendGrain(e.target.value)}><option value="week">Weekly</option><option value="month">Monthly</option><option value="year">Yearly</option></select><span className="muted">Rank</span><select className="select" value={rankMode} onChange={e=>setRankMode(e.target.value)}><option value="top">Highest</option><option value="bottom">Lowest</option></select><select className="select" value={rankCount} onChange={e=>setRankCount(e.target.value)}><option value="10">Top/Bottom 10</option><option value="20">Top/Bottom 20</option></select></div>}
 {!datasets.length?<div className="empty"><div style={{fontSize:34}}>▤</div><h2>Your analytics workspace is ready</h2><p>Upload a dataset or ZIP containing multiple CSV, Excel, ODS, JSON or TSV files. SmartData AI scans every supported file and worksheet, cleans the rows, detects matching columns between files and builds charts from the fields it finds. No demo numbers are shown.</p><label className="btn primary">＋ Choose dataset<input type="file" multiple accept=".zip,.csv,.tsv,.txt,.xlsx,.xls,.xlsm,.ods,.json,.jsonl" onChange={selectFiles} style={{display:'none'}}/></label></div>:
 <>
 {datasets.length>1&&<div className="chips">{datasets.map(d=><button key={d.id} className={'chip '+(active?.id===d.id?'sel':'')} onClick={()=>{setActiveId(d.id);setMetric('');}}>{d.name} · {fmt(d.rows.length)} rows</button>)}</div>}
 {section==='Data relationships'?<div className="panel"><div className="paneltitle"><div><b>Detected cross-file relationships</b><small>Shared columns and overlapping values</small></div><span className="pill">{relationships.length} links</span></div>{relationships.length?relationships.map((r,i)=><div className="rel" key={i}><div><b>{r.a}</b><small>Dataset A</small></div><div className="match">↔ {r.matches} matching values<small>Key: {r.key}</small></div><div><b>{r.b}</b><small>Dataset B</small></div></div>):<p className="muted">No strong links found. Relationships are confirmed using matching ID values: same-key joins need at least 2 overlaps; generic ID-to-foreign-key joins need at least 80% overlap.</p>}</div>:
 section==='Data quality'?<div className="panel"><div className="paneltitle"><div><b>Cleaning report · {active?.name}</b><small>Missing values are flagged, not silently filled</small></div><span className="pill">Cleaned</span></div><div className="kpis"><div className="card"><div className="kl">INPUT ROWS</div><div className="kv">{fmt(active?.input ?? 0)}</div></div><div className="card"><div className="kl">BLANK ROWS REMOVED</div><div className="kv">{fmt(active?.blank ?? 0)}</div></div><div className="card"><div className="kl">DUPLICATES REMOVED</div><div className="kv">{fmt(active?.duplicates ?? 0)}</div></div><div className="card"><div className="kl">MISSING CELLS FLAGGED</div><div className="kv">{fmt(active?.missing ?? 0)}</div></div></div>{headers.map(h=>{const p=Math.round(rows.filter(r=>r[h]!==''&&r[h]!=null).length/Math.max(1,rows.length)*100);return <div className="quality" key={h}><span>{h}</span><b>{p}%</b><div className="qbar"><i style={{width:p+'%'}}/></div></div>})}<p className="muted">Exact duplicate rows and fully blank rows are removed. Missing cells and original columns are retained for review.</p></div>:
 <>
 <div className="kpis"><div className="card"><div className="kl">TOTAL {measure?measure.toUpperCase():'NUMERIC VALUE'}</div><div className="kv">{measure?fmt(total):'—'}</div><div className="ks">Calculated from current dataset</div></div><div className="card"><div className="kl">CLEAN RECORDS</div><div className="kv">{fmt(rows.length)}</div><div className="ks">After blank and duplicate cleanup</div></div><div className="card"><div className="kl">UNIQUE {customer?'CUSTOMERS':item?'ITEMS':'VALUES'}</div><div className="kv">{fmt(uniq(customer||item||catCols[0]))}</div><div className="ks">Distinct non-empty values</div></div><div className="card"><div className="kl">DATA FIELDS</div><div className="kv">{headers.length}</div><div className="ks">Detected columns</div></div></div>
 <div className="twocol"><Chart title={measure?(trendData.labels.length?measure+' · '+trendGrain+' trend':measure+' · first 10 records'):'Record overview'} labels={trendData.labels.length?trendData.labels.slice(-12):rows.slice(0,10).map((_,i)=>'Row '+(i+1))} values={trendData.values.length?trendData.values.slice(-12):rows.slice(0,10).map(r=>measure?num(r[measure])||0:0)}/><div className="panel"><div className="paneltitle"><div><b>Dataset health</b><small>Field completeness</small></div><span className="pill">Analysed</span></div>{headers.slice(0,9).map(h=>{const p=Math.round(rows.filter(r=>r[h]!==''&&r[h]!=null).length/Math.max(1,rows.length)*100);return <div className="quality" key={h}><span>{h}</span><b>{p}%</b><div className="qbar"><i style={{width:p+'%'}}/></div></div>})}</div></div>
 {section!=='Data explorer'&&<><div className="panel" style={{marginBottom:12}}><div className="paneltitle"><div><b>Dynamic column analytics</b><small>Choose a numeric measure. Categories are grouped automatically.</small></div><select className="select" value={measure} onChange={e=>setMetric(e.target.value)}><option value="">Auto select metric</option>{numericCols.map(k=><option key={k}>{k}</option>)}</select></div>{!numericCols.length&&<p className="muted">No numeric measure found; category charts will show record counts.</p>}</div><div className="twocol">{[...new Set(catCols.map(c=>labelFor(c,displayHeaders)))].slice(0,6).map(c=>{const d=distribution(c);return <Chart key={c} title={(measure||'Record count')+' by '+c} labels={d.map(x=>x[0])} values={d.map(x=>x[1])} donut/>})}</div><div className="panel" style={{marginBottom:12}}><div className="paneltitle"><div><b>{rankMode==='top'?'Highest':'Lowest'} {rankCount} by {measure||'records'}</b><small>Based on selected time range</small></div><span className="pill">Live ranking</span></div><div className="tablewrap"><table><thead><tr><th>Rank</th><th>Entity</th><th>{measure||'Count'}</th></tr></thead><tbody>{rankRows.map(([name,value],i)=><tr key={name}><td>{i+1}</td><td>{name}</td><td>{fmt(value)}</td></tr>)}</tbody></table></div></div></>}
 </>
 }
 <div className="panel table"><div className="tablehead"><div><b>Data explorer</b><div className="muted">{active?.name} · cleaned records</div></div><button className="btn" onClick={exportCsv}>↓ Download CSV</button></div><div className="tablewrap"><table><thead><tr>{displayHeaders.map(h=><th key={h}>{h.replace(/_name$/i,' name')}</th>)}</tr></thead><tbody>{visible.slice(0,100).map((r,i)=><tr key={i}>{displayHeaders.map(h=>{const v=displayValue(r,h);return <td key={h}>{typeof v==='number'?fmt(v):String(v??'—')}</td>;})}</tr>)}</tbody></table>{!visible.length&&<p className="muted" style={{padding:20}}>No matching records.</p>}</div><div className="foot">Showing {Math.min(visible.length,100)} of {fmt(visible.length)} rows · {headers.length} columns · {fmt(rows.length)} cleaned rows</div></div>
 </>}
 <footer className="muted" style={{textAlign:'center',padding:18}}>SMARTDATA AI · Universal dataset analytics</footer></div></section></main>;
}