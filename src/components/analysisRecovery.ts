import type { CrossJob } from './crossFilterState';
type Value=string|number|boolean|null|undefined;
type SavedTable={id:string;name:string;headers:string[];rows:Record<string,Value>[];fullRowCount?:number;large?:boolean;analysisJob?:CrossJob;serverRelations?:unknown[]};
type Alias={job:CrossJob;toServer:Map<string,string>;toClient:Map<string,string>};
type RecoveredTable=SavedTable&{sourceIndex:number};
type RecoveryResult={datasets:RecoveredTable[];relationships?:unknown[];temporary?:boolean;ok?:boolean;pending?:boolean;error?:string};
const MAX_TABLES=20,MAX_CELLS=600000,MAX_BYTES=20*1024*1024;
const fail=()=>Error('Analysis session expired. Re-upload the original related files together to restore full-data filters. Saved preview kept unchanged.');
const csvCell=(v:Value)=>'"'+String(v??'').replace(/"/g,'""')+'"';
export function completeRecoveryTables(tables:readonly SavedTable[]){
 if(!tables.length||tables.length>MAX_TABLES)return false;
 let cells=0;
 return tables.every(t=>t.large!==true&&Number.isSafeInteger(t.fullRowCount)&&t.fullRowCount===t.rows.length&&t.rows.length>0&&t.headers.length>0&&(cells+=t.rows.length*t.headers.length)<=MAX_CELLS&&t.rows.every(row=>t.headers.every(h=>Object.prototype.hasOwnProperty.call(row,h))));
}
export function recoveryCsv(t:SavedTable){
 return [t.headers.map(csvCell).join(','),...t.rows.map(r=>t.headers.map(h=>csvCell(r[h])).join(','))].join('\r\n');
}
const rowKeys=(t:SavedTable,headers:string[])=>t.rows.map(r=>JSON.stringify(headers.map(h=>String(r[h]??'')))).sort();
export function validateRecoveredTables(saved:readonly SavedTable[],received:readonly RecoveredTable[]){
 if(saved.length!==received.length)return null;
 const toServer=new Map<string,string>(),toClient=new Map<string,string>();
 for(let i=0;i<saved.length;i++){
  const original=saved[i],replacement=received.find(t=>t.sourceIndex===i);
  if(!replacement||replacement.large||replacement.fullRowCount!==original.fullRowCount||replacement.rows.length!==original.rows.length||JSON.stringify(replacement.headers)!==JSON.stringify(original.headers)||toClient.has(replacement.id))return null;
  const a=rowKeys(original,original.headers),b=rowKeys(replacement,original.headers);
  if(a.some((v,j)=>v!==b[j]))return null;
  toServer.set(original.id,replacement.id);toClient.set(replacement.id,original.id);
 }
 return {toServer,toClient};
}
const identityKeys=new Set(['id','tableId','postalTargetId','datasetId','sourceId','targetId','hubId','leftTableId','rightTableId']);
const skipKeys=new Set(['rows','preview','joinPreview','previewRows','labels','values','headers','displayHeaders','columns','metrics','dimensions','fieldTypes','quality','keyInsights','insights']);
/** Translate ONLY structural IDs. Never mutate raw row cells, labels or values. */
export function translateAnalysisIds<T>(input:T,map:ReadonlyMap<string,string>):T{
 const visit=(v:unknown):unknown=>{
  if(Array.isArray(v))return v.map(visit);
  if(v===null||typeof v!=='object')return v;
  return Object.fromEntries(Object.entries(v).map(([k,value])=>{
   if(k==='dimensions'&&value&&typeof value==='object'&&!Array.isArray(value))return [k,Object.fromEntries(Object.entries(value).map(([id,x])=>[map.get(id)||id,x]))];
   if(identityKeys.has(k)&&typeof value==='string')return [k,map.get(value)||value];
   if(skipKeys.has(k))return [k,value];
   return [k,visit(value)];
  }));
 };
 return visit(input) as T;
}
function relationEvidence(relations:unknown[],map:ReadonlyMap<string,string>){
 const set=new Set<string>();
 for(const raw of relations){const r=raw as {a?:{id?:string};b?:{id?:string};ha?:string;hb?:string;qualified?:boolean;aggregateOnly?:boolean;bridgeVia?:{id?:string};matches?:number};
  if(!(r.qualified||r.aggregateOnly||r.bridgeVia)||!r.a?.id||!r.b?.id)continue;
  const a=[map.get(r.a.id)||r.a.id,r.ha],b=[map.get(r.b.id)||r.b.id,r.hb];
  const pair=[a,b].sort((x,y)=>JSON.stringify(x).localeCompare(JSON.stringify(y)));
  set.add(JSON.stringify([pair,!!r.qualified,!!r.aggregateOnly,r.bridgeVia?.id?map.get(r.bridgeVia.id)||r.bridgeVia.id:'',r.matches]));
 }
 return [...set].sort();
}
export function sameVerifiedRelationships(saved:readonly SavedTable[],received:unknown[],map:ReadonlyMap<string,string>){
 return JSON.stringify(relationEvidence(saved.flatMap(t=>t.serverRelations||[]),map))===JSON.stringify(relationEvidence(received,new Map()));
}
const delay=(ms:number,signal:AbortSignal)=>new Promise<void>((resolve,reject)=>{if(signal.aborted){reject(signal.reason);return;}const abort=()=>{clearTimeout(timer);reject(signal.reason)};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);signal.addEventListener('abort',abort,{once:true});});
export function createAnalysisRecovery(base:string,fetcher:typeof fetch=fetch){
 let groups=new Map<string,SavedTable[]>(),aliases=new Map<string,Alias>(),generation=0;
 const register=(tables:readonly SavedTable[])=>{const next=new Map<string,SavedTable[]>();for(const t of tables)if(t.analysisJob?.id){const g=next.get(t.analysisJob.id)||[];g.push(t);next.set(t.analysisJob.id,g);}groups=next;for(const id of aliases.keys())if(!groups.has(id))aliases.delete(id);};
 const reset=()=>{generation++;groups.clear();aliases.clear();};
 const activeJob=(job:CrossJob)=>aliases.get(job.id)?.job||job;
 const release=(job:CrossJob)=>fetcher(base+'/api/jobs/'+encodeURIComponent(job.id)+'/release',{method:'POST',headers:{'X-SmartData-Job-Token':job.token},signal:AbortSignal.timeout(15000)}).catch(()=>undefined);
 async function restore(original:CrossJob,signal:AbortSignal){
  const tables=groups.get(original.id)||[],epoch=generation;
  if(!completeRecoveryTables(tables))throw fail();
  const form=new FormData();let bytes=0;
  for(const t of tables){const blob=new Blob([recoveryCsv(t)],{type:'text/csv'});bytes+=blob.size;if(bytes>MAX_BYTES)throw fail();const name=t.name.split(' / ').pop()!.split('/').pop()!.replace(/\.[a-z0-9]+$/i,'')||'saved-table';form.append('files',blob,name+'.csv');}
  form.append('temporary','true');
  let restored:CrossJob|undefined;
  try{
   const up=await fetcher(base+'/api/upload',{method:'POST',body:form,signal});
   const accepted=await up.json();
   if(!up.ok||!accepted.pending||accepted.temporary!==true||typeof accepted.jobId!=='string'||typeof accepted.token!=='string')throw Error(accepted.error||'Unable to restore saved analysis. Retry or re-upload.');
   restored={id:accepted.jobId,token:accepted.token};let result:RecoveryResult|undefined;
   for(let i=0;i<100;i++){
    signal.throwIfAborted();const response=await fetcher(base+'/api/jobs/'+encodeURIComponent(restored.id),{headers:{'X-SmartData-Job-Token':restored.token},signal});const p=await response.json();
    if(!response.ok)throw Error(p.error||'Saved analysis recovery failed.');
    if(!p.pending){result=p;break;}await delay(1000,signal);
   }
   if(!result?.ok||result.temporary!==true||!Array.isArray(result.datasets)||epoch!==generation||!groups.has(original.id))throw fail();
   const mapping=validateRecoveredTables(tables,result.datasets);
   if(!mapping||!sameVerifiedRelationships(tables,result.relationships||[],mapping.toServer))throw fail();
   const alias={job:restored,...mapping};aliases.set(original.id,alias);return alias;
  }catch(e){if(restored)void release(restored);throw e;}
 }
 async function request<T>(job:CrossJob,datasetId:string,options:Record<string,unknown>,signal:AbortSignal){
  const execute=async(alias:Alias|undefined)=>{
   const live=alias?.job||job;
   const response=await fetcher(base+'/api/analytics',{method:'POST',headers:{'Content-Type':'application/json','X-SmartData-Job-Token':live.token},body:JSON.stringify({jobId:live.id,datasetId:alias?.toServer.get(datasetId)||datasetId,options:alias?translateAnalysisIds(options,alias.toServer):options}),signal});
   if(response.status===410)return null;
   const p=await response.json();if(!response.ok||!p.analytics)throw Error(p.error||'Calculation failed.');
   return {value:(alias?translateAnalysisIds(p.analytics,alias.toClient):p.analytics) as T};
  };
  let alias=aliases.get(job.id),result=await execute(alias);
  if(result)return result.value;
  aliases.delete(job.id);
  alias=await restore(job,signal);result=await execute(alias);
  if(!result)throw fail();
  return result.value;
 }
 return {register,reset,request,activeJob,release};
}
