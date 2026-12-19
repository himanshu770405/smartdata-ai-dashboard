/** Self-contained, private report export. Only explicitly selected report data is serialized. */
type Value = string | number | boolean | null;
export type ReportRow = Record<string, Value>;
export type ExportTable = {
 id:string; name:string; headers:string[]; rows:ReportRow[]; preview:boolean;
 total:number; input:number; duplicates:number; missing:number; blank:number;
 analytics?:any; mode?:string;
};
export type ReportSnapshot = {
 created:string; tables:ExportTable[]; relationships:any[]; connected:{name:string;memberIds:string[];report:any;mode?:string}[];
 activeId:string; activeSlide:string; query:string; section:string; rankMode:string; rankCount:string;
};
export function downloadCsv(headers:string[],rows:ReportRow[],name:string) {
 const quote=(v:Value|undefined)=>{let s=String(v??'');if(typeof v==='string'&&/^[\s]*[=+\-@\t\r]/.test(s)&&!/^[-+]?\d+(?:\.\d+)?$/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 saveFile(new Blob(['\uFEFF'+[headers.map(quote).join(','),...rows.map(r=>headers.map(h=>quote(r[h])).join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'}),name);
}
function saveFile(blob:Blob,name:string) {
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
const safeJson=(x:unknown)=>JSON.stringify(x).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const reportCss=`
:root{color-scheme:dark;--bg:#090e19;--panel:#121b2c;--border:#28354d;--text:#eef2ff;--muted:#a1adc5;--accent:#9a82ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px system-ui,sans-serif}main{max-width:1240px;margin:auto;padding:clamp(14px,3vw,32px)}h1{font-size:clamp(23px,3vw,34px);margin:0 0 7px}h2{font-size:21px;margin:24px 0 10px}h3{font-size:15px;margin:0 0 6px}.muted,small{color:var(--muted);line-height:1.55}small{display:block}p{line-height:1.55;overflow-wrap:anywhere}button,input,select{color:var(--text);background:#172237;border:1px solid var(--border);border-radius:8px;padding:10px 12px;font:inherit;min-width:0}button{cursor:pointer}button:hover,button.active{border-color:var(--accent);background:#39305d}button:disabled{opacity:.45;cursor:default}.primary{background:#5741b1;border-color:#8e78f1}.controls,nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0}nav{padding:10px 0;border-block:1px solid var(--border)}.controls label{display:grid;gap:4px;font-size:12px;flex:1 1 135px;min-width:0}.controls button{align-self:end}.panel,.kpi{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:16px;min-width:0;margin-bottom:12px;overflow-wrap:anywhere}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(155px,100%),1fr));gap:10px}.kpi strong{display:block;font-size:clamp(19px,3vw,27px);margin:7px 0;overflow-wrap:anywhere}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:12px}.grid .panel{margin:0}.tablewrap{overflow:auto;max-width:100%;border:1px solid var(--border);border-radius:8px}table{width:100%;border-collapse:collapse;text-align:left;font-size:12px}th,td{padding:10px;border-bottom:1px solid var(--border);max-width:320px;overflow-wrap:anywhere;vertical-align:top}th{background:#1c2941;white-space:normal}td{min-width:65px}th button{padding:0;background:none;border:0;text-align:left;font-weight:bold}.barrow{display:grid;grid-template-columns:minmax(60px,1.2fr) minmax(55px,2fr) minmax(42px,auto);align-items:center;gap:8px;margin:9px 0;font-size:12px}.barrow span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.track{height:13px;border-radius:3px;background:#23304a;overflow:hidden}.fill{height:100%;background:#9275ef;border-radius:3px}.negative{background:#e38391}.notice{border-left:3px solid var(--accent);padding:10px 13px;background:#1a2038;margin:12px 0}.page{margin-top:22px}svg{width:100%;height:auto} .legend{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px;font-size:12px}.legend span{overflow-wrap:anywhere}.no-print{display:block}
@media(max-width:500px){main{padding:12px}.panel{padding:12px}th,td{padding:7px}.controls label{flex-basis:130px}.barrow{gap:5px}}
@media print{ :root{color-scheme:light;--bg:#fff;--panel:#fff;--border:#ccd2e0;--text:#152036;--muted:#465169;--accent:#5741b1}body,main{background:white;color:var(--text);padding:0;max-width:none}.no-print,nav,button,input,select{display:none!important}.panel,.kpi{break-inside:avoid;box-shadow:none}.grid{display:block}.grid .panel{margin:0 0 12px}h2,h3{break-after:avoid}table{font-size:9px}thead{display:table-header-group}tr{break-inside:avoid}th{background:#e9eef8}td,th{max-width:120px;min-width:0;padding:5px}.tablewrap{overflow:visible}.track,.fill{print-color-adjust:exact;-webkit-print-color-adjust:exact}.page{break-before:auto}.kpis{grid-template-columns:repeat(3,1fr)}.notice{background:#f0f2fc} }
`;
/** This function is embedded as source. Keep it independent of module imports and closures. */
function standaloneReport() {
 const data=JSON.parse(document.getElementById('report-data')!.textContent!) as ReportSnapshot;
 const staticMode=document.body.dataset.mode==='static';
 const root=document.querySelector('main')!;
 const el=(tag:string,text?:unknown,cls?:string)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;};
 const add=(parent:Element,tag:string,text?:unknown,cls?:string)=>{const e=el(tag,text,cls);parent.append(e);return e;};
 const fmt=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('en-IN',{maximumFractionDigits:2}):v==null?'—':String(v);
 const label=(x:unknown)=>{const s=String(x??'').trim();return !s||s==='(blank)'?'Unspecified':s.replace(/\brefferal\b/gi,'Referral');};
 const human=(x:unknown)=>String(x??'').replace(/_/g,' ');
 const scope=(s:any)=>s?(s.filtered?'Filtered ':'All ')+fmt(s.records)+' of '+fmt(s.totalRows)+' clean records'+(s.filters?.length?' · '+s.filters.map(human).join(' · '):''):'Saved report scope';
 const panel=(p:Element,title:string,sub?:string)=>{const e=add(p,'section',undefined,'panel');add(e,'h3',title);if(sub)add(e,'small',sub);return e;};
 const button=(p:Element,t:string,fn:()=>void,cls='')=>{const b=add(p,'button',t,cls) as HTMLButtonElement;b.type='button';b.onclick=fn;return b;};
 const field=(p:Element,t:string,opts:[string,string][],val:string,fn:(v:string)=>void)=>{const l=add(p,'label',t),s=add(l,'select') as HTMLSelectElement;for(const [value,text] of opts){const o=add(s,'option',text) as HTMLOptionElement;o.value=value;}s.value=val;s.onchange=()=>fn(s.value);return s;};
 const input=(p:Element,t:string,val:string,ph:string,fn:(v:string)=>void)=>{const l=add(p,'label',t),i=add(l,'input') as HTMLInputElement;i.value=val;i.placeholder=ph;i.oninput=()=>fn(i.value);return i;};
 const kpis=(p:Element,items:any[])=>{const grid=add(p,'div',undefined,'kpis');for(const k of items){const card=add(grid,'div',undefined,'kpi');add(card,'small',human(k.label));add(card,'strong',fmt(k.value));add(card,'small',[k.aggregationLabel,k.scope,k.note].filter(Boolean).join(' · '));}};
 const table=(p:Element,headers:string[],rows:unknown[][],sort?:(i:number)=>void)=>{const wrapper=add(p,'div',undefined,'tablewrap'),t=add(wrapper,'table'),head=add(add(t,'thead'),'tr');headers.forEach((h,i)=>{const th=add(head,'th');if(sort)button(th,h,()=>sort(i));else th.textContent=h;});const body=add(t,'tbody');rows.forEach(r=>{const tr=add(body,'tr');r.forEach(v=>add(tr,'td',fmt(v)));});if(!rows.length)add(p,'p','No matching rows.','muted');};
 let rank=data.rankMode==='bottom'?'bottom':'top',limit=Number(data.rankCount)||10,style='bar',groupQuery='',slide=data.activeSlide||'summary';
 const tabs=[['summary','Connected overview'],['business','Business insights'],['links','Relationships'],['quality','Data quality'],...data.tables.map(t=>[t.id,t.name])];
 if(!tabs.some(t=>t[0]===slide))slide='summary';
 const chart=(p:Element,ch:any,defaultScope:string,preferred?:string)=>{
  const e=panel(p,human(ch.title),[ch.aggregationLabel||'Saved calculation',ch.scope||defaultScope].join(' · '));
  const points=(ch.labels||[]).map((l:unknown,i:number)=>({name:label(l),value:ch.values[i]})).filter((x:any)=>typeof x.value==='number'&&Number.isFinite(x.value));
  let shown=points;
  if(!staticMode){shown=points.filter((x:any)=>x.name.toLowerCase().includes(groupQuery.toLowerCase()));if(!ch.trend)shown=shown.sort((a:any,b:any)=>rank==='bottom'?a.value-b.value:b.value-a.value).slice(0,limit);}
  add(e,'small',staticMode?'Captured '+points.length+' groups':'Showing '+shown.length+' of '+points.length+' embedded groups'+(ch.groupCount!=null?' ('+fmt(ch.groupCount)+' source groups)':'')+' · saved values, not recomputed');
  const chartStyle=staticMode?(ch.trend?'line':'bar'):style==='saved'?(ch.trend?'line':preferred||'bar'):style;
  if(!shown.length){add(e,'p','No matching groups.','muted');return;}
  if(chartStyle==='table'){table(e,['Group','Value'],shown.map((x:any)=>[x.name,x.value]));return;}
  if(chartStyle==='donut'&&/^(sum|record count|count of|count$)/i.test(ch.aggregationLabel||'')&&shown.every((x:any)=>x.value>=0)&&shown.some((x:any)=>x.value>0)){
   const colors=['#9275ef','#43c4a0','#edac65','#79a8f5','#e875a1','#d5cf65','#a8a4e6','#69c8d0'];
   const sum=shown.reduce((a:number,b:any)=>a+b.value,0);let offset=0;
   const ring=add(e,'div');ring.style.cssText='width:128px;height:128px;margin:14px auto;border-radius:50%;display:grid;place-items:center';
   ring.style.background='conic-gradient('+shown.map((x:any,i:number)=>{const start=offset;offset+=x.value/sum*100;return colors[i%colors.length]+' '+start+'% '+offset+'%';}).join(',')+')';
   const center=add(ring,'div',fmt(sum));center.style.cssText='width:83px;height:83px;border-radius:50%;background:var(--panel);display:grid;place-items:center;font-size:13px';
   add(e,'small','Donut total: displayed groups only');
   const legend=add(e,'div',undefined,'legend');shown.forEach((x:any,i:number)=>{const v=add(legend,'span',x.name+' · '+fmt(x.value));v.style.borderLeft='3px solid '+colors[i%colors.length];v.style.paddingLeft='5px';});return;
  }
  if(chartStyle==='line'&&shown.length>1){
   const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 340 130');svg.setAttribute('role','img');svg.setAttribute('aria-label','Line chart: '+human(ch.title));const lo=Math.min(...shown.map((x:any)=>x.value)),hi=Math.max(...shown.map((x:any)=>x.value)),line=document.createElementNS(ns,'polyline');line.setAttribute('points',shown.map((x:any,i:number)=>(8+i*324/(shown.length-1))+','+(117-(x.value-lo)/Math.max(hi-lo,1)*102)).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','#9275ef');line.setAttribute('stroke-width','3');svg.append(line);e.append(svg);table(e,['Group','Value'],shown.map((x:any)=>[x.name,x.value]));return;
  }
  if(chartStyle==='donut')add(e,'small','Bars used for non-additive or signed values.');
  const max=Math.max(1,...shown.map((x:any)=>Math.abs(x.value)));shown.forEach((x:any)=>{const row=add(e,'div',undefined,'barrow'),name=add(row,'span',x.name);name.title=x.name;const track=add(row,'div',undefined,'track');const fill=add(track,'div',undefined,'fill'+(x.value<0?' negative':''));fill.style.width=Math.abs(x.value)/max*100+'%';add(row,'b',fmt(x.value));});
 };
 const inventory=(p:Element)=>{const count=data.tables.reduce((s,t)=>s+t.total,0),dupes=data.tables.reduce((s,t)=>s+t.duplicates,0);kpis(p,[{label:'Tables',value:data.tables.length,scope:'All embedded sources'},{label:'Clean source rows',value:count,scope:'Source rows, not unique entities'},{label:'Verified relationships',value:data.relationships.filter(r=>r.qualified).length,scope:'All embedded sources'},{label:'Duplicates removed',value:dupes,scope:'Original sources'}]);const e=panel(p,'Dataset inventory','Full source counts; row inclusion is declared per table.');table(e,['Table','Clean source rows','Embedded rows','Scope'],data.tables.map(t=>[t.name,t.total,t.rows.length,t.preview?'Preview only':'Complete cleaned rows']));};
 const insightBox=(p:Element,items:string[]|undefined,sub:string)=>{if(!items?.length)return;const e=panel(p,'Automated Key Insights',sub);const ul=add(e,'ul');items.slice(0,5).forEach(i=>add(ul,'li',label(i)));};
 const analytics=(p:Element,t:ExportTable)=>{const a=t.analytics;if(!a||a.schemaVersion!==25){kpis(p,[{label:'Clean source rows',value:t.total,scope:'Entire source'},{label:'Duplicate rows removed',value:t.duplicates,scope:'Original source'}]);return;}const s=scope(a.scope);insightBox(p,a.keyInsights,s);kpis(p,[{label:human(a.metric==='__count'?'Records':a.metric),value:a.total,aggregationLabel:a.aggregationLabel,scope:s},{label:'Matching records',value:a.records,aggregationLabel:'Record count',scope:s},{label:'All clean rows',value:t.total,scope:'Entire source before filters'}]);if(a.statistics)kpis(p,[{label:'Average',value:a.statistics.mean,scope:s},{label:'Minimum',value:a.statistics.min,scope:s},{label:'Maximum',value:a.statistics.max,scope:s}]);const g=add(p,'div',undefined,'grid');if(a.trend?.labels?.length)chart(g,{...a.trend,title:human(a.metric)+' · time trend',trend:true,aggregationLabel:a.aggregationLabel+' per '+(a.scope?.trendGrain||'period')},s,t.mode);for(const c of a.groups||[])chart(g,{...c,title:human(a.metric)+' by '+human(c.column),aggregationLabel:c.aggregationLabel||a.aggregationLabel},s,t.mode);if(a.ranking?.labels?.length)chart(g,{...a.ranking,title:'Ranking · displayed groups',aggregationLabel:a.aggregationLabel},s,'table');};
 const business=(p:Element)=>{if(!data.connected.length){add(p,'p','No verified connected business model was saved. Per-table analyses remain available; unrelated metrics are not combined.','muted');return;}for(const c of data.connected){const r=c.report;add(p,'h3',c.name);insightBox(p,r.keyInsights,scope(r.scope));kpis(p,r.kpis.map((k:any)=>({...k,scope:k.scope||scope(r.scope)})));const g=add(p,'div',undefined,'grid');for(const ch of r.charts||[])chart(g,ch,scope(r.scope),c.mode);const e=panel(p,'Connected insights',r.notes);for(const i of r.insights||[]){add(e,'h3',i.title);add(e,'p',i.detail);}}};
 const relations=(p:Element)=>{const e=panel(p,'Relationship mappings','Exact row coverage and distinct-key coverage are different. Many-to-many candidates are not merged.');table(e,['Source / key','Target / key','Shared keys','Key coverage A / B','Unmatched rows A / B','Type / reason'],data.relationships.map(r=>[r.a.name+' / '+r.ha,r.b.name+' / '+r.hb,r.matches,(r.coverageA*100).toFixed(1)+'% / '+(r.coverageB*100).toFixed(1)+'%',(r.unmatchedRowsA??'Not computed')+' / '+(r.unmatchedRowsB??'Not computed'),r.aggregateOnly?'Aggregate only':r.qualified?(r.uniqueA&&r.uniqueB?'One-to-one':'Safe lookup'):r.reason]));for(const r of data.relationships.filter(r=>r.joinPreview?.length)){const preview=panel(p,'Join preview · '+r.ha+' ↔ '+r.hb,r.previewKind==='key-counts'?'Many-to-many key frequencies; not merged':'Saved sample of safe lookup matches');const cols=Object.keys(r.joinPreview[0]);table(preview,cols,r.joinPreview.map((row:any)=>cols.map(c=>row[c]??'')));}};
 const quality=(p:Element)=>{const e=panel(p,'Source cleaning summary','Counts before and after cleaning, across all embedded sources.');table(e,['Table','Input rows','Clean rows','Blank rows removed','Duplicates','Missing cells'],data.tables.map(t=>[t.name,t.input,t.total,t.blank,t.duplicates,t.missing]));for(const t of data.tables){if(t.analytics?.quality?.length){const e=panel(p,t.name+' · field completeness','Saved server quality counts');table(e,['Field','Present','Missing'],t.analytics.quality.map((q:any)=>[human(q.name),q.present,q.missing]));}}};
 const tableView=(p:Element,t:ExportTable)=>{
  analytics(p,t);
  const e=panel(p,'Data explorer · '+t.name,t.preview?'Embedded preview: only '+fmt(t.rows.length)+' of '+fmt(t.total)+' source rows. Search and filters below affect these embedded rows only.':'Complete cleaned dataset embedded · '+fmt(t.rows.length)+' rows. Local filters below apply to these rows, not saved server charts.');
  if(staticMode){table(e,t.headers,t.rows.slice(0,10).map(r=>t.headers.map(h=>r[h]??'')));add(e,'small','Static record sample · first '+Math.min(t.rows.length,10)+' embedded rows');return;}
  const controls=add(e,'div',undefined,'controls');let q=data.activeId===t.id?data.query:'',column='',exact='',dateCol=t.analytics?.dateColumn||'',start='',end='',page=0,sortKey='',desc=false;
  if(!t.headers.includes(dateCol))dateCol=t.headers.find(h=>/date|timestamp/i.test(h))||'';
  input(controls,'Search embedded rows',q,'Search values…',v=>{q=v;page=0;draw();});
  field(controls,'Filter column',[['','All columns'],...t.headers.map(h=>[h,h] as [string,string])],column,v=>{column=v;page=0;draw();});
  input(controls,'Exact value',exact,'Optional exact match',v=>{exact=v;page=0;draw();});
  if(dateCol){input(controls,'Start date',start,'dd/mm/yyyy',v=>{start=v;page=0;draw();});input(controls,'End date',end,'dd/mm/yyyy',v=>{end=v;page=0;draw();});}
  const local=add(e,'div'),meta=add(e,'p',undefined,'muted'),wrap=add(e,'div'),pager=add(e,'div',undefined,'controls');
  let result=t.rows.slice();
  const parse=(v:string)=>{if(!v)return '';const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);if(!m)return null;const iso=m[3]+'-'+m[2]+'-'+m[1],d=new Date(iso+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===iso?iso:null;};
  const download=()=>{const quote=(v:unknown)=>{let s=String(v??'');if(typeof v==='string'&&/^[\s]*[=+\-@\t\r]/.test(s)&&!/^[-+]?\d+(?:\.\d+)?$/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const blob=new Blob(['\uFEFF'+[t.headers.map(quote).join(','),...result.map(r=>t.headers.map(h=>quote(r[h])).join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=t.name.replace(/[^a-z0-9]+/gi,'-')+(t.preview?'-preview':'-clean')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
  function draw(){const a=parse(start),b=parse(end);local.replaceChildren();wrap.replaceChildren();pager.replaceChildren();if(a===null||b===null||(a&&b&&a>b)){meta.textContent='Enter valid dates as dd/mm/yyyy, with start on or before end.';return;}
   result=t.rows.filter(r=>{if(q&&!t.headers.some(h=>String(r[h]??'').toLowerCase().includes(q.toLowerCase())))return false;if(column&&exact&&String(r[column]??'').toLowerCase()!==exact.toLowerCase())return false;if(dateCol&&(a||b)){const v=String(r[dateCol]??''),d=new Date(v);if(!Number.isFinite(+d))return false;const iso=d.toISOString().slice(0,10);if(a&&iso<a||b&&iso>b)return false;}return true;});
   if(sortKey)result.sort((x,y)=>String(x[sortKey]??'').localeCompare(String(y[sortKey]??''),undefined,{numeric:true})*(desc?-1:1));
   kpis(local,[{label:'Locally matching rows',value:result.length,aggregationLabel:'Record count',scope:t.preview?'Embedded preview only':'Complete embedded dataset'}]);
   if(column){const groups=new Map<string,number>();result.forEach(r=>{const key=label(r[column]);groups.set(key,(groups.get(key)||0)+1);});chart(local,{title:'Local record count by '+human(column),labels:[...groups.keys()],values:[...groups.values()],groupCount:groups.size,aggregationLabel:'Record count',scope:'Locally filtered '+(t.preview?'embedded preview':'complete embedded dataset')},'Local rows');}
   page=Math.min(page,Math.max(0,Math.ceil(result.length/50)-1));meta.textContent='Rows '+(result.length?page*50+1:0)+'–'+Math.min(result.length,(page+1)*50)+' of '+fmt(result.length)+' locally matching embedded rows.';
   table(wrap,t.headers,result.slice(page*50,(page+1)*50).map(r=>t.headers.map(h=>r[h]??'')),i=>{const h=t.headers[i];desc=sortKey===h?!desc:false;sortKey=h;page=0;draw();});
   const prev=button(pager,'Previous page',()=>{page--;draw();});prev.disabled=page===0;const next=button(pager,'Next page',()=>{page++;draw();});next.disabled=(page+1)*50>=result.length;button(pager,t.preview?'Export filtered preview CSV':'Export filtered clean CSV',download,'primary');
  }
  draw();
 };
 add(root,'h1','SmartData AI · '+(staticMode?'Summary snapshot':'Interactive report'));
 add(root,'p','Captured '+new Date(data.created).toLocaleString()+' · '+data.tables.length+' source tables · View-only report','muted');
 add(root,'p',staticMode?'Static point-in-time record. Saved calculations and source counts reflect the captured report; there are no live filters.':'Offline report: saved full-data summaries retain their original scope. Re-rank and search embedded chart groups, change chart style, navigate slides, and filter embedded rows locally. Server-only data and live cross-table filters are not included. The HTML contains data: share only with authorized recipients.','notice');
 const content=el('div');
 const renderSection=(id:string,p:Element)=>{if(id==='summary')inventory(p);else if(id==='business')business(p);else if(id==='links')relations(p);else if(id==='quality')quality(p);else {const t=data.tables.find(t=>t.id===id);if(t)tableView(p,t);}};
 if(staticMode){button(root,'Print / Save as PDF',()=>window.print(),'no-print primary');root.append(content);for(const [id,name] of tabs){const page=add(content,'section',undefined,'page');add(page,'h2',name);renderSection(id,page);}return;}
 style='saved';const controls=add(root,'div',undefined,'controls');let nav:HTMLElement;
 const draw=()=>{content.replaceChildren();nav.querySelectorAll('button').forEach((b,i)=>{b.classList.toggle('active',tabs[i][0]===slide);if(tabs[i][0]===slide)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});const title=tabs.find(t=>t[0]===slide)![1];add(content,'h2',title);renderSection(slide,content);};
 input(controls,'Search chart groups',groupQuery,'Group label…',v=>{groupQuery=v;draw();});field(controls,'Rank shown groups',[['top','Highest'],['bottom','Lowest']],rank,v=>{rank=v;draw();});field(controls,'Rank size',[['10','10'],['20','20'],['50','50']],String(limit),v=>{limit=Number(v);draw();});field(controls,'Chart style',[['saved','Saved style'],['bar','Bars'],['donut','Donut'],['line','Line'],['table','Table']],style,v=>{style=v;draw();});
 nav=add(root,'nav');tabs.forEach(([id,name])=>button(nav,name,()=>{slide=id;draw();}));const step=add(root,'div',undefined,'controls');button(step,'‹ Previous slide',()=>{slide=tabs[Math.max(0,tabs.findIndex(t=>t[0]===slide)-1)][0];draw();});button(step,'Next slide ›',()=>{slide=tabs[Math.min(tabs.length-1,tabs.findIndex(t=>t[0]===slide)+1)][0];draw();});root.append(content);draw();
}
function makeHtml(snapshot:ReportSnapshot,mode:'interactive'|'static') {
 // JSON cannot close the script element; all dataset text is rendered using textContent.
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; connect-src \'none\'; base-uri \'none\'; form-action \'none\'"><title>SmartData AI report</title><style>'+reportCss+'</style></head><body data-mode="'+mode+'"><main></main><script id="report-data" type="application/json">'+safeJson(snapshot)+'</script><script>('+standaloneReport.toString()+')();</script></body></html>';
}
export function exportInteractive(snapshot:ReportSnapshot) {
 saveFile(new Blob([makeHtml(snapshot,'interactive')],{type:'text/html;charset=utf-8'}),'smartdata-interactive-report.html');
}
export function openPrintSnapshot(snapshot:ReportSnapshot):boolean {
 const w=window.open('','_blank');if(!w)return false;w.opener=null;
 // Print needs only the first ten embedded rows per table, minimising exported data.
 w.document.open();w.document.write(makeHtml({...snapshot,tables:snapshot.tables.map(t=>({...t,rows:t.rows.slice(0,10),preview:t.preview||t.rows.length>10}))},'static'));w.document.close();return true;
}
