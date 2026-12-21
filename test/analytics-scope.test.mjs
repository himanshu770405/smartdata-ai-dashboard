import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAnalyticsQueue,filterSignature,matchesWorkspaceScope,selectionFor,workspaceScopeLabel} from '../src/components/analyticsScope.ts';
const a={kind:'table',tableId:'customers',column:'city',value:'Ribeirao Preto',period:'month'};
const b={kind:'table',tableId:'products',column:'category',value:'Toys',period:'month'};
test('confirmed global snapshots match only the same filter stack and reset',()=>{
 assert.equal(filterSignature([a,b]),filterSignature([b,a]));
 assert.equal(matchesWorkspaceScope({filters:[a,b]},[a]),false);
 assert.equal(matchesWorkspaceScope({filters:[a,b]},[b,a]),true);
 assert.equal(matchesWorkspaceScope({filters:[a]},[]),false);
 assert.equal(matchesWorkspaceScope(undefined,[]),true);
 assert.match(workspaceScopeLabel('unlinked'),/unchanged/);
});
test('chart or table values select exact verified source keys without dropping zero or truncating identifiers',()=>{
 const target={tableId:'products',column:'product_id',period:'month'};
 assert.deepEqual(selectionFor(target,'00001'),{kind:'table',...target,value:'00001'});
 assert.equal(selectionFor(target,0).value,'0');
 assert.equal(selectionFor(target,'refferal').value,'refferal');
 assert.equal(selectionFor({...target,canonicalizeReferral:true},'Refferal').value,'Referral');
 assert.equal(selectionFor(target,null),null);assert.equal(selectionFor(null,'A'),null);assert.equal(selectionFor(target,'x'.repeat(501)),null);
});
test('serial analytics requests do not overlap, failures and cancelled queued requests release the next job',async()=>{
 const queue=createAnalyticsQueue(),trace=[];let finish;
 const first=queue(async()=>{trace.push('workspace');await new Promise(r=>finish=r);return 'confirmed';});
 const controller=new AbortController();
 const cancelled=queue(async()=>{trace.push('unexpected');},controller.signal);controller.abort();
 const failure=queue(async()=>{trace.push('analytics');throw Error('expired');});
 const last=queue(async()=>{trace.push('retry');return 42;});
 await Promise.resolve();assert.deepEqual(trace,['workspace']);
 finish();assert.equal(await first,'confirmed');await assert.rejects(cancelled);await assert.rejects(failure,/expired/);assert.equal(await last,42);
 assert.deepEqual(trace,['workspace','analytics','retry']);
});
