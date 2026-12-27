const $=id=>document.getElementById(id), nf=new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}), fmt=v=>v===null||v===undefined||!Number.isFinite(Number(v))?'—':nf.format(Number(v));
const label=x=>String(x??'').replaceAll('_',' ');
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=String(text);return e;};
const put=(id,...nodes)=>$(id).replaceChildren(...nodes);
let meta=null,token=null,current=null,filters=[],grain='month',page=0,pending=false,data=null;
function info(text='',error=false){$('notice').textContent=text;$('notice').className=error?'error':'';}
async function api(path,opts={}){
 const headers=new Headers(opts.headers||{});if(token)headers.set('X-Workspace-Token',token);
 const r=await fetch(path,{...opts,headers});let result;try{result=await r.json();}catch{throw Error('Server response could not be read');}
 if(!r.ok)throw Error(result.error||'Request failed');return result;
}
function disabled(on){
 pending=on;document.querySelectorAll('main button, main select, #reset, #files').forEach(x=>x.disabled=on||x.dataset.inert==='true');
 if(!on&&data){const a=data.analytics; $('prev').disabled=page<=0;$('next').disabled=(page+1)*100>=a.highlight.baselineRecords;$('clear').disabled=!filters.length;}
}
function options(id,items,val){
 const s=$(id);s.replaceChildren(...items.map(([v,l])=>{const o=el('option','',l);o.value=v;return o;}));if(items.some(x=>x[0]===val))s.value=val;
}
function setup(m){
 meta=m;token=m.token||null;filters=[];page=0;grain='month';data=null;
 $('mode').textContent=m.mode==='upload'?'Temporary upload':'Synthetic demo';
 options('dataset',m.datasets.map(d=>[d.id,d.name]),m.datasets.find(d=>d.name==='order_items.csv')?.id||m.datasets[0].id);
 current=m.datasets.find(d=>d.id===$('dataset').value);setupFields();
 renderRelationships();renderChips();
 if(m.errors?.length)info(m.errors.length+' file or worksheet errors; readable tables retained.',true);
}
function setupFields(){
 const m=current, preferred=m.headers.includes('revenue')?'revenue':m.defaultMetric;
 options('metric',[['','Smart default'],...(m.metrics||[]).map(x=>[x,label(x)])],preferred||'');
 options('date',[['','Automatic'],...(m.dateColumns||[]).map(x=>[x,label(x)])],m.defaultDate||'');
 $('aggregation').value='';$('rank').value='10';$('rankMode').value='top';
}
function renderRelationships(){
 const r=meta.relationships||[];$('relCount').textContent=r.length+' relations';
 const grid=el('div','rels');
 for(const x of r){const row=el('div','relationship');row.append(el('b','',x.from+' · '+x.fromColumn),el('span','link','↔'),el('b','',x.to+' · '+x.toColumn),el('span','muted',fmt(x.matches)+' shared keys'));grid.append(row);}
 if(!r.length)grid.append(el('p','empty','No verified relationships detected. Single-table analysis remains available.'));
 put('relationships',grid);
}
function renderChips(){
 const nodes=filters.map((f,i)=>{const t=meta.datasets.find(d=>d.id===f.tableId);const b=el('button','chip',label(f.column)+': '+f.value+' ×');b.title=(t?.name||'')+' · Remove filter';b.onclick=()=>{if(pending)return;filters.splice(i,1);page=0;refresh();};return b;});
 put('chips',...(nodes.length?nodes:[el('span','muted','All source records · No filters selected')]));
 $('clear').disabled=pending||!filters.length;
}
const same=(a,b)=>a.tableId===b.tableId&&a.column===b.column&&a.value===b.value&&(a.period||'month')===(b.period||'month');
function choose(target,value,selectable){
 if(pending||!target||!selectable)return;
 const f={kind:'table',tableId:target.tableId,column:target.column,value:String(value),period:target.period||'month'};
 const existing=filters.find(x=>same(x,f));
 filters=filters.filter(x=>!(x.tableId===f.tableId&&x.column===f.column));
 if(!existing)filters.push(f);
 page=0;refresh();
}
function kpi(title,value,detail){
 const k=el('article','kpi');const strong=el('strong','',value);strong.title=value;k.append(el('p','',title),strong,el('small','',detail));return k;
}
function rowChart(g){
 const p=el('article','panel'),h=el('div','panelhead'),l=el('div');l.append(el('h2','',label(g.column)),el('p','muted',g.aggregationLabel+' · '+fmt(g.groupCount)+' groups'));h.append(l);p.append(h);
 const indices=g.chartIndices?.length?g.chartIndices:g.labels.map((_,i)=>i);
 const max=Math.max(1,...indices.map(i=>Math.abs(Number(g.values[i])||0)),...indices.map(i=>Math.abs(Number(g.selectedValues[i])||0)));
 for(const i of indices){
  const b=el('button','barrow'),header=el('div','barhead'),n=Number(g.values[i])||0,s=Number(g.selectedValues[i])||0;
  const can=!!g.filterTarget&&!!g.selectable[i];b.type='button';b.dataset.inert=String(!can);
  b.disabled=!can;b.title=label(g.labels[i])+' · Matching '+fmt(g.selectedValues[i])+' / All '+fmt(g.values[i]);
  b.setAttribute('aria-pressed',String(filters.some(f=>g.filterTarget&&same(f,{...g.filterTarget,value:g.labels[i]}))));
  header.append(el('span','label',g.labels[i]),el('b',g.matchingRows[i]?'':'zero',fmt(g.selectedValues[i]??0)+' / '+fmt(g.values[i])));
  const track=el('div','bartrack'),base=el('span','baseline'),sel=el('span','selected');
  base.style.width=Math.min(100,Math.abs(n)/max*100)+'%';sel.style.width=Math.min(100,Math.abs(s)/Math.max(Math.abs(n),1)*100)+'%';
  // For signed measures selected totals can exceed baseline magnitude; labels remain authoritative.
  if(Math.abs(s)>Math.abs(n)){base.style.width=Math.min(100,Math.abs(s)/max*100)+'%';sel.style.width='100%';}
  base.append(sel);track.append(base);b.append(header,track);b.onclick=()=>choose(g.filterTarget,g.labels[i],can);p.append(b);
 }
 if(!indices.length)p.append(el('p','empty','No groups available.'));
 if(g.groupCount>indices.length)p.append(el('p','muted','Showing '+indices.length+' of '+g.groupCount+' ranked groups.'));
 return p;
}
function trendChart(g){
 if(!g||!g.labels?.length){put('trend',el('p','empty','No valid date periods for this dataset.'));$('trendLabel').textContent='Date trend unavailable';return;}
 $('trendLabel').textContent=g.aggregationLabel+' · '+g.labels.length+' calendar periods';
 const max=Math.max(1,...g.values.map(x=>Math.abs(Number(x)||0)),...g.selectedValues.map(x=>Math.abs(Number(x)||0)));
 put('trend',...g.labels.map((v,i)=>{
  const b=el('button','trendbar'),base=Number(g.values[i])||0,selected=Number(g.selectedValues[i])||0,can=!!g.filterTarget&&!!g.selectable[i];b.type='button';b.dataset.inert=String(!can);b.disabled=!can;
  b.setAttribute('aria-pressed',String(filters.some(f=>g.filterTarget&&same(f,{...g.filterTarget,value:v}))));
  b.title=v+' · Matching '+fmt(g.selectedValues[i])+' / All '+fmt(g.values[i]); const plot=el('div','plot'),track=el('div','track'),fill=el('span','fill');
  track.style.height=Math.max(1,Math.max(Math.abs(base),Math.abs(selected))/max*145)+'px';
  fill.style.height=Math.min(100,Math.abs(selected)/Math.max(Math.abs(base),Math.abs(selected),1)*100)+'%';
  track.append(fill);plot.append(track);
  b.append(el('span','v',fmt(g.selectedValues[i]??0)),plot,el('span','when',grain==='year'?v.slice(0,4):grain==='month'?v.slice(0,7):v.slice(5)));
  b.onclick=()=>choose(g.filterTarget,v,can);return b;
 }));
}
function verification(v){
 const badge=$('engine');badge.className='engine '+(v.status==='verified'?'ok':v.status==='mismatch'?'warn':'neutral');
 badge.textContent=v.status==='verified'?'DuckDB + Python V8 agree':v.status==='mismatch'?'Verification mismatch · review':'DuckDB primary · Python not checked';
 const nodes=[el('p',v.status==='verified'?'verified':'warning',v.status==='verified'?'Verified on this selection':v.status==='mismatch'?'Results differ — native calculations retained':'Independent check unavailable')];
 if(v.reason)nodes.push(el('p','muted',v.reason));
 if(v.python){
  const grid=el('div','verifygrid');
  for(const [k,val] of [['Python matching rows',fmt(v.python.records)],['Python measure',fmt(v.python.total)],['Trend buckets matched',fmt(v.checks.trendBuckets)],['Row flags matched',fmt(v.checks.rowFlags)],['Linked table counts matched',fmt(v.checks.tableCounts)]]){const box=el('div');box.append(el('small','',k),el('strong','',val));grid.append(box);}
  nodes.push(grid);
 }
 if(v.failures?.length)nodes.push(el('p','warning','Review: '+v.failures.join(', ')));
 nodes.push(el('p','muted','Verification uses complete small source tables; larger datasets use the native full-data engine.'));
 put('verify',...nodes);
}
function renderRows(a){
 const rows=a.highlight.rows,headers=current.displayHeaders;
 const head=el('thead'),h=el('tr');for(const x of ['Status',...headers])h.append(el('th','',label(x)));head.append(h);
 const body=el('tbody');for(const obj of rows){const tr=el('tr',obj.matching?'match':'dim');tr.append(el('td','',obj.matching?'Matching':'Other'));for(const key of headers){const td=el('td','',obj.row[key]??'—');td.title=String(obj.row[key]??'');tr.append(td);}body.append(tr);}
 put('rows',head,body);$('rowLabel').textContent=fmt(a.records)+' matching / '+fmt(a.highlight.baselineRecords)+' total · Page '+(a.highlight.page+1);page=a.highlight.page;
}
function render(result){
 data=result;const a=result.analytics,base=result.baseline,v=result.verification;
 const pct=base.records?100*a.records/base.records:0;
 put('kpis',kpi('Matching records',fmt(a.records),'of '+fmt(base.records)+' clean records'),kpi(a.aggregationLabel,fmt(a.total),'Current selection'),kpi('All source measure',fmt(base.total),'Same metric · no filters'),kpi('Record coverage',fmt(pct)+'%','Matching / baseline records'));
 trendChart(a.highlight.trend);
 put('charts',...a.highlight.groups.map(rowChart));
 if(!a.highlight.groups.length)put('charts',el('div','panel empty','No selectable groups available.'));
 put('insights',...a.keyInsights.map(x=>el('li','',x)));
 verification(v);renderRows(a);renderChips();
 put('coverage',...(result.workspace||[]).map(c=>{
  const b=el('button','coveragecard'), ratio=c.totalRows?c.records/c.totalRows:0;
  const track=el('span','bartrack'), fill=el('span','selected');fill.style.width=Math.max(0,Math.min(100,ratio*100))+'%';track.append(fill);
  b.append(el('span','muted',c.name),el('strong','',fmt(c.records)+' / '+fmt(c.totalRows)),track,el('span','muted',c.scope==='all'?'All source rows':c.scope));
  b.setAttribute('aria-pressed',String(c.id===current.id));b.onclick=()=>{if(pending)return;$('dataset').value=c.id;$('dataset').onchange();};return b;
 }));
 // Show exactly the calculation the engine selected, even for a rejected aggregation.
 if(a.correction)info(a.correction);
 document.querySelectorAll('#grain button').forEach(b=>{b.classList.toggle('active',b.dataset.grain===grain);b.setAttribute('aria-pressed',String(b.dataset.grain===grain));});
}
async function refresh(){
 if(pending||!current)return;disabled(true);info('Calculating dashboard…');renderChips();
 try{
  const options={metric:$('metric').value||undefined,aggregation:$('aggregation').value||undefined,dateColumn:$('date').value||undefined,trendGrain:grain,rankCount:Number($('rank').value),rankMode:$('rankMode').value,contextPage:page,filters};
  const r=await api('/api/dashboard',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({datasetId:current.id,options})});
  info('');render(r);
 }catch(e){info(e.message,true);}finally{disabled(false);}
}
async function reset(){
 if(pending)return;disabled(true);info('Loading demo…');
 try{if(token)await api('/api/workspace',{method:'DELETE'});token=null;setup(await api('/api/demo'));}catch(e){info(e.message,true);return;}finally{disabled(false);}
 await refresh();
}
$('reset').onclick=reset;$('clear').onclick=()=>{if(!pending){filters=[];page=0;refresh();}};
$('dataset').onchange=()=>{current=meta.datasets.find(d=>d.id===$('dataset').value);setupFields();page=0;refresh();};
for(const id of ['metric','aggregation','date','rank','rankMode'])$(id).onchange=()=>{page=0;refresh();};
document.querySelectorAll('#grain button').forEach(b=>b.onclick=()=>{if(!pending){grain=b.dataset.grain;page=0;refresh();}});
$('prev').onclick=()=>{page=Math.max(0,page-1);refresh();};$('next').onclick=()=>{page++;refresh();};
$('uploadForm').onsubmit=async e=>{
 e.preventDefault();if(pending)return;const files=Array.from($('files').files);
 if(!files.length||files.length>4||files.some(f=>f.size>5*1024*1024)||files.reduce((n,f)=>n+f.size,0)>12*1024*1024){info('Upload up to four files within the preview limits.',true);return;}
 disabled(true); info('Cleaning data and checking table relationships…');
 let success=false;
 try{
  if(token){await api('/api/workspace',{method:'DELETE'});token=null;}
  const form=new FormData();for(const f of files)form.append('files',f);
  const m=await api('/api/upload',{method:'POST',body:form});setup(m);$('uploadPanel').open=false;success=true;
 }catch(e){info(e.message,true);}finally{disabled(false);}
 if(success)await refresh();
};
reset();
