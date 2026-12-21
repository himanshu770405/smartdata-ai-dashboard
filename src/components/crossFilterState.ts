export const MAX_WORKSPACE_FILTERS=12;
export type CrossSelection={kind:'table';tableId:string;column:string;value:string;period:string;postalTargetId?:string}|{kind:'commerce';filterId:string;value:string;period:string};
export type AppliedFilter=CrossSelection&{label:string;groupKey:string};
export type CrossJob={id:string;token:string};
export type FilterReport={schemaVersion:26;filters:AppliedFilter[];selectedEntity:AppliedFilter|null;trendGrain:string;rankCount:number};
export type RequestOptions={filters:CrossSelection[];dimensions:Record<string,string>;trendGrain:string;rankCount:number};
export type WorkspaceFilterState<R extends FilterReport>={report:R|null;filters:AppliedFilter[];selectedEntity:AppliedFilter|null;dimensions:Record<string,string>;mode:'bar'|'donut'|'line'|'table';waiting:boolean;message:string};
export const filterGroup=(f:CrossSelection)=>JSON.stringify(f.kind==='table'?[f.kind,f.tableId,f.column,f.period,f.postalTargetId||'']:[f.kind,f.filterId,f.period]);
export const filterIdentity=(f:CrossSelection)=>JSON.stringify([filterGroup(f),f.value]);
export function toggleFilter(filters:CrossSelection[],next:CrossSelection):CrossSelection[]{
 const key=filterIdentity(next);
 return filters.some(f=>filterIdentity(f)===key)?filters.filter(f=>filterIdentity(f)!==key):[...filters,next];
}
// One atomic report/filter snapshot per server import, independent of React
// navigation. Failed requests retain the last confirmed state.
export function createWorkspaceFilterStore<R extends FilterReport>(fetchReport:(job:CrossJob,options:RequestOptions,signal:AbortSignal)=>Promise<R>){
 const empty:WorkspaceFilterState<R>={report:null,filters:[],selectedEntity:null,dimensions:{},mode:'bar',waiting:false,message:''};
 const states=new Map<string,WorkspaceFilterState<R>>(),pending=new Map<string,AbortController>(),listeners=new Set<()=>void>();
 const get=(id:string)=>states.get(id)||empty;
 const publish=(id:string,patch:Partial<WorkspaceFilterState<R>>)=>{states.set(id,{...get(id),...patch});for(const fn of listeners)fn();};
 const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};};
 async function run(job:CrossJob,filters:CrossSelection[]=get(job.id).filters,dimensions=get(job.id).dimensions,trendGrain=get(job.id).report?.trendGrain||'month',rankCount=get(job.id).report?.rankCount||10){
  if(pending.has(job.id))return false;
  if(filters.length>MAX_WORKSPACE_FILTERS){publish(job.id,{message:'Use up to '+MAX_WORKSPACE_FILTERS+' active workspace filters.'});return false;}
  const controller=new AbortController();pending.set(job.id,controller);
  publish(job.id,{waiting:true,message:'Recalculating verified related rows…'});
  const timeout=setTimeout(()=>controller.abort(),120000);
  try{
   const report=await fetchReport(job,{filters,dimensions,trendGrain,rankCount},controller.signal);
   if(pending.get(job.id)!==controller||controller.signal.aborted)return false;
   if(!Array.isArray(report.filters)||report.schemaVersion!==26)throw Error('Re-upload on the updated server to enable the workspace filter stack.');
   publish(job.id,{report,filters:report.filters,selectedEntity:report.selectedEntity,dimensions,waiting:false,message:'Workspace filter context updated.'});return true;
  }catch(e){if(pending.get(job.id)===controller)publish(job.id,{waiting:false,message:(e instanceof Error?e.message:'Calculation failed')+' · previous results retained.'});return false;}
  finally{clearTimeout(timeout);if(pending.get(job.id)===controller){pending.delete(job.id);if(get(job.id).waiting)publish(job.id,{waiting:false});}}
 }
 return {get,subscribe,run,toggle:(job:CrossJob,f:CrossSelection)=>run(job,toggleFilter(get(job.id).filters,f)),remove:(job:CrossJob,key:string)=>run(job,get(job.id).filters.filter(f=>filterIdentity(f)!==key)),clearGroup:(job:CrossJob,key:string)=>run(job,get(job.id).filters.filter(f=>filterGroup(f)!==key)),clear:(job:CrossJob)=>run(job,[]),setMode:(id:string,mode:WorkspaceFilterState<R>['mode'])=>publish(id,{mode}),setMessage:(id:string,message:string)=>publish(id,{message}),reset:()=>{for(const ctrl of pending.values())ctrl.abort();pending.clear();states.clear();for(const fn of listeners)fn();}};
}
