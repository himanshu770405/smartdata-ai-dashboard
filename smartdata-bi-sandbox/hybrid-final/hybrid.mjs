import {runLargeAnalysis,queryLargeAnalytics} from '../../backend/large-engine.js';
import {execFile} from 'node:child_process';
import {createRequire} from 'node:module';
import {readFile,writeFile,stat,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
const require=createRequire(new URL('../../backend/package.json',import.meta.url));
const XLSX=require('xlsx');
const verifier=fileURLToPath(new URL('./verify.py',import.meta.url));
const MAX_ROWS=2500, MAX_BYTES=2_000_000;
const grains={week:'weekly',month:'monthly',year:'yearly'};
const num=v=>v===null||v===undefined?null:Number(v);
const near=(a,b)=>a==null||b==null?a==null&&b==null:Math.abs(a-b)<=0.011;
const worker=(data)=>new Promise(resolve=>{
 const body=JSON.stringify(data);
 if(Buffer.byteLength(body)>MAX_BYTES)return resolve({ok:false,reason:'Payload exceeds verification budget'});
 const child=execFile(process.env.PYTHON_BIN||'python3',[verifier],{timeout:12000,maxBuffer:2_000_000},(err,stdout)=>{
  if(err)return resolve({ok:false,reason:'Python verifier unavailable or timed out'});
  try{resolve(JSON.parse(stdout));}catch{resolve({ok:false,reason:'Invalid verifier output'});}
 });
 child.stdin.on('error',()=>{});
 child.stdin.end(body);
});
function parseOne(_name,buffer){
 const wb=XLSX.read(buffer,{type:'buffer',cellDates:true,dense:true});
 return wb.SheetNames.map(sheetName=>({sheetName,rows:XLSX.utils.sheet_to_json(wb.Sheets[sheetName],{defval:null,raw:false,blankrows:false})}));
}
export async function ingest(files,dir){
 const r=await runLargeAnalysis({files,dir,jobId:randomUUID(),token:randomUUID(),parseOne,onProgress:()=>{}});
 if(!r.session)throw Error('No readable data tables');
 return {r,dir,baseline:new Map()};
}
export async function demo(){
 const dir=await mkdtemp(join(tmpdir(),'smartdata-hybrid-'));
 try{
  const fixture=JSON.parse(await readFile(new URL('./fixture.json',import.meta.url)));
  const files=[];
  for(const [name,rows] of Object.entries(fixture)){
   const path=join(dir,name+'.csv');
   const csv=v=>'"'+String(v??'').replaceAll('"','""')+'"';
   const h=Object.keys(rows[0]);
   await writeFile(path,[h.map(csv).join(','),...rows.map(r=>h.map(k=>csv(r[k])).join(','))].join('\n'),{mode:0o600});
   files.push({path,originalname:name+'.csv',size:(await stat(path)).size});
  }
  return await ingest(files,dir);
 }catch(e){await rm(dir,{recursive:true,force:true});throw e;}
}
export function metadata(ctx){
 const {r}=ctx;
 return {datasets:r.datasets.map(d=>({id:d.id,name:d.name,headers:d.headers,displayHeaders:d.displayHeaders,rows:d.fullRowCount,input:d.input,blank:d.blank,duplicates:d.duplicates,metrics:d.serverAnalytics.metrics,dimensions:d.serverAnalytics.dimensions,dateColumns:d.serverAnalytics.dateColumns,defaultMetric:d.serverAnalytics.metric,defaultDate:d.serverAnalytics.dateColumn})),
  relationships:r.relationships.filter(x=>x.qualified).map(x=>({from:x.a.name,to:x.b.name,fromColumn:x.ha,toColumn:x.hb,matches:x.matches})),errors:r.errors,warnings:r.warnings};
}
function verificationInput(ctx,d,a,options){
 const {r}=ctx,ds=r.datasets;
 if(ds.some(t=>t.large||t.rows.length!==t.fullRowCount)||ds.reduce((n,t)=>n+t.fullRowCount,0)>MAX_ROWS)
  return {reason:'Full cleaned tables exceed independent verification budget; native full-data results retained'};
 if(!['sum','avg'].includes(a.aggregation)||!a.metric||!d.headers.includes(a.metric))
  return {reason:'Independent verifier currently covers sum and average on original numeric fields'};
 if(options.search||options.dimensionValue||options.fromDate||options.toDate||(options.grain&&options.grain!=='all'))
  return {reason:'Local report constraints are not supported by the independent verifier'};
 const dateTarget=a.highlight?.trend?.filterTarget;
 if(a.dateColumn&&!dateTarget)return {reason:'No unambiguous date source for verification'};
 const filters=a.scope?.workspace?.filters||[];
 if(filters.length!==options.filters.length||filters.some(f=>f.kind!=='table'||f.postalTargetId))return {reason:'Only verified table filters can be independently checked'};
 const unique=new Set();
 const names=new Map(ds.map((t,i)=>[t.id,'source_'+i]));
 const normalized=filters.map(f=>{
  const key=f.tableId+'\0'+f.column;
  if(unique.has(key))return null;
  unique.add(key);
  const t=ds.find(t=>t.id===f.tableId);
  if(!t||!t.headers.includes(f.column))return null;
  const date=t.serverAnalytics.dateColumns?.includes(f.column)||f.tableId===dateTarget?.tableId&&f.column===dateTarget?.column;
  return {table:names.get(f.tableId),column:f.column,value:f.value,date:!!date,period:grains[f.period]||'monthly'};
 });
 if(normalized.some(x=>!x))return {reason:'Repeated or unsupported filters are not independently verified'};
 return {data:{tables:ds.map(t=>({name:names.get(t.id),headers:t.headers,rows:t.rows.map(r=>Object.fromEntries(t.headers.map(h=>[h,r[h]])))})),
  options:{metric_table:names.get(d.id),metric:a.metric,aggregation:a.aggregation,filters:normalized,
   grain:grains[options.trendGrain]||'monthly',date_table:dateTarget?names.get(dateTarget.tableId):null,date_col:dateTarget?.column||null,date_order:['mdy','dmy'].includes(a.dateOrder)?a.dateOrder.toUpperCase():null}}};
}
function compare(a,base,p,d,workspace,ds){
 const failures=[];
 if(p.records!==a.records)failures.push('Matching row count');
 if(p.baselineRecords!==base.records)failures.push('Baseline row count');
 if(p.aggregation!==a.aggregation)failures.push('Aggregation policy');
 // Empty sum scopes are SQL NULL vs Python zero; compare zero only for empty scopes.
 const equalTotal=(x,y,n)=>n===0&&a.aggregation==='sum'?near(x??0,y??0):near(x,y);
 if(!equalTotal(num(a.total),p.total,a.records))failures.push('Selected metric');
 if(!equalTotal(num(base.total),p.baseline,base.records))failures.push('Baseline metric');
 let trendBuckets=0;
 const tr=a.highlight?.trend;
 if(tr){
  const map=new Map(p.date_series.map(x=>[x.date,x]));
  // Native provides up to latest 24 buckets, verify every returned bucket.
  for(let i=0;i<tr.labels.length;i++){
   const q=map.get(tr.labels[i]);
   if(!q||q.highlighted!==tr.matchingRows[i]||!near(num(tr.values[i]),q.metric_total)||!equalTotal(num(tr.selectedValues[i]),q.metric_highlighted,q.highlighted))failures.push('Trend '+tr.labels[i]);
   else trendBuckets++;
  }
  if(tr.groupCount!==map.size)failures.push('Number of dated buckets');
 }
 // Match record flags on original unique identifier where possible.
 let rowFlags=0;
 if(p.rows.length&&a.highlight?.rows?.length===p.rows.length){
  const ids=d.headers.filter(h=>/(^|_)id$/i.test(h));
  for(const id of ids){
   const norm=id.toLowerCase().replace(/[^a-z0-9]+/g,'_');
   const map=new Map(p.rows.map(x=>[String(x.row[norm]),x.matching]));
   if(map.size!==p.rows.length||map.has('undefined')||map.has('null'))continue;
   for(const x of a.highlight.rows){if(map.get(String(x.row[id]))!==x.matching)failures.push('Row identity highlight');else rowFlags++;}
   break;
  }
 }
 let tableCounts=0;
 for(const card of workspace){
  const n=ds.findIndex(t=>t.id===card.id), py=p.tables['source_'+n];
  if(!py||py.selected!==card.records||py.total!==card.totalRows)failures.push('Linked table count: '+card.name);
  else tableCounts++;
 }
 return {status:failures.length?'mismatch':'verified',checks:{kpis:5,trendBuckets,rowFlags,tableCounts},failures,
  python:{records:p.records,baselineRecords:p.baselineRecords,total:p.total,baseline:p.baseline,aggregation:p.aggregation,links:p.links,queryMs:p.query_ms,tables:p.tables}};
}
export async function dashboard(ctx,datasetId,input={}){
 const d=ctx.r.datasets.find(x=>x.id===datasetId);
 if(!d)throw Error('Unknown dataset');
 const opts={metric:typeof input.metric==='string'?input.metric:undefined,
  aggregation:['sum','avg','min','max','rows','count'].includes(input.aggregation)?input.aggregation:undefined,
  dateColumn:typeof input.dateColumn==='string'?input.dateColumn:undefined,
  trendGrain:grains[input.trendGrain]?input.trendGrain:'month',rankCount:Number(input.rankCount)===20?20:10,
  rankMode:input.rankMode==='bottom'?'bottom':'top',contextPage:Math.max(0,Number(input.contextPage)||0),
  highlightContext:true,filters:Array.isArray(input.filters)?input.filters.slice(0,8):[]};
 if(input.dimension&&d.displayHeaders.includes(input.dimension))opts.dimension=input.dimension;
 const a=await queryLargeAnalytics(ctx.r.session,d.id,opts);
 const key=JSON.stringify([d.id,a.metric,a.aggregation,a.dateColumn,opts.trendGrain]);
 let baseline=ctx.baseline.get(key);
 if(!baseline){
  const b=opts.filters.length?await queryLargeAnalytics(ctx.r.session,d.id,{...opts,filters:[],contextPage:0}):a;
  baseline={records:b.records,total:b.total,statistics:b.statistics};if(ctx.baseline.size>=32)ctx.baseline.clear();ctx.baseline.set(key,baseline);
 }
 const scope=await queryLargeAnalytics(ctx.r.session,'__workspace',opts);
 const workspace=scope.cards.map(c=>({id:c.id,name:c.name,records:c.records,totalRows:c.totalRows,scope:c.scope,metric:c.metric,value:c.value,aggregationLabel:c.aggregationLabel}));
 const params=verificationInput(ctx,d,a,opts);
 let verification;
 if(params.reason)verification={status:'not_checked',reason:params.reason};
 else{
  const checked=await worker(params.data);
  verification=checked.ok?compare(a,baseline,checked.result,d,workspace,ctx.r.datasets):{status:'not_checked',reason:checked.reason};
 }
 return {analytics:a,baseline,verification,workspace};
}

/** Optional verifier for the original website's existing authenticated analysis job.
 * The caller passes the exact already-computed native report. Unsupported or
 * oversized scopes are never labeled as verified, and a verifier failure does
 * not prevent the native result from being returned.
 */
export async function verifyExistingAnalytics(ctx,datasetId,input,a){
 const d=ctx.r.datasets.find(x=>x.id===datasetId);
 if(!d||!a.highlight)return {status:'not_checked',reason:'Full-data highlight report is required'};
 const opts={...input,filters:Array.isArray(input.filters)?input.filters:[],trendGrain:a.scope?.trendGrain||'month'};
 const params=verificationInput(ctx,d,a,opts);
 if(params.reason)return {status:'not_checked',reason:params.reason};
 const checked=await worker(params.data);
 if(!checked.ok)return {status:'not_checked',reason:checked.reason};
 const key=JSON.stringify([d.id,a.metric,a.aggregation,a.dateColumn,opts.trendGrain]);
 let baseline=ctx.baseline.get(key);
 if(!baseline){
  const b=opts.filters.length?await queryLargeAnalytics(ctx.r.session,d.id,{...opts,filters:[],contextPage:0,page:0}):a;
  baseline={records:b.records,total:b.total,statistics:b.statistics};
  if(ctx.baseline.size>=32)ctx.baseline.clear();
  ctx.baseline.set(key,baseline);
 }
 const scope=await queryLargeAnalytics(ctx.r.session,'__workspace',opts);
 return compare(a,baseline,checked.result,d,scope.cards,ctx.r.datasets);
}
