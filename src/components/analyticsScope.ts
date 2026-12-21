import {filterIdentity, type CrossSelection} from './crossFilterState.ts';
export type FilterTarget={tableId:string;column:string;period:string;canonicalizeReferral?:boolean};
export type WorkspaceScope={status:'all'|'selected'|'linked'|'geography'|'partial'|'unlinked'|'ambiguous';applied:boolean;filters:CrossSelection[];label:string;evidence?:{applied:string[];ambiguous:string[];unreachable:string[]}};
export const filterSignature=(filters:readonly CrossSelection[]=[]):string=>JSON.stringify(filters.map(filterIdentity).sort());
export function matchesWorkspaceScope(scope:WorkspaceScope|undefined,filters:readonly CrossSelection[]):boolean{
 return filterSignature(scope?.filters||[])===filterSignature(filters);
}
export function selectionFor(target:FilterTarget|null|undefined,value:unknown):CrossSelection|null{
 if(!target||value==null||String(value)===''||String(value).length>500)return null;
 const text=String(value);
 return {kind:'table',tableId:target.tableId,column:target.column,period:target.period,value:target.canonicalizeReferral&&text.toLowerCase()==='refferal'?'Referral':text};
}
export const workspaceScopeLabel=(status:WorkspaceScope['status'])=>({all:'All source rows',selected:'Selected groups',linked:'Verified key path',geography:'Postal comparison only',partial:'Partial verified path',unlinked:'No verified path · unchanged',ambiguous:'Ambiguous path · unchanged'}[status]);
// Render accepts one heavy analytics query at a time. Serialize client queries
// (even across tabs) rather than race an automatic refresh against a chart click.
export function createAnalyticsQueue(){
 let tail:Promise<unknown>=Promise.resolve();
 return function enqueue<T>(run:()=>Promise<T>,signal?:AbortSignal):Promise<T>{
  const next=tail.then(()=>{signal?.throwIfAborted();return run();});
  tail=next.catch(()=>undefined);return next;
 };
}
