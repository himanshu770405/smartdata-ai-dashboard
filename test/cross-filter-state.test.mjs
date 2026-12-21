import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceFilterStore,filterIdentity,filterGroup,toggleFilter} from '../src/components/crossFilterState.ts';
const a={kind:'table',tableId:'customers',column:'city',value:'Ribeirao Preto',period:'month'},b={...a,value:'Sao Paulo'},c={kind:'table',tableId:'products',column:'category',value:'Books',period:'month'};
const job={id:'a',token:'private-a'},other={id:'b',token:'private-b'};
const report=opts=>({schemaVersion:26,filters:opts.filters.map(f=>({...f,label:f.value,groupKey:filterGroup(f)})),selectedEntity:opts.filters.length?{...opts.filters.at(-1),label:opts.filters.at(-1).value,groupKey:filterGroup(opts.filters.at(-1))}:null,trendGrain:opts.trendGrain,rankCount:opts.rankCount});
test('filter chips toggle exact selections within field group and preserve other fields',()=>{
 assert.equal(filterGroup(a),filterGroup(b));assert.notEqual(filterGroup(a),filterGroup(c));
 assert.deepEqual(toggleFilter([a,b],a),[b]);assert.deepEqual(toggleFilter([a,b],c),[a,b,c]);
});
test('central store commits filters and report together, survives subscribers, clears individual/group/all and isolates jobs',async()=>{
 const store=createWorkspaceFilterStore(async(_job,opts)=>report(opts));let calls=0;const unsubscribe=store.subscribe(()=>calls++);
 await store.toggle(job,a);unsubscribe();await store.toggle(job,b);await store.toggle(job,c);
 assert.equal(store.get(job.id).filters.length,3);assert.equal(store.get(job.id).selectedEntity.value,'Books');
 assert.equal(store.get(other.id).filters.length,0);assert.ok(calls>=2);
 await store.remove(job,filterIdentity(a));assert.deepEqual(store.get(job.id).filters.map(f=>f.value),['Sao Paulo','Books']);
 await store.clearGroup(job,filterGroup(b));assert.deepEqual(store.get(job.id).filters.map(f=>f.value),['Books']);
 await store.clear(job);assert.equal(store.get(job.id).selectedEntity,null);
});
test('busy requests ignored, rejected query and aborted workspace reset cannot replace committed data',async()=>{
 let resolve,fail=false;const store=createWorkspaceFilterStore(async(_job,opts)=>{if(fail)throw Error('expired');return await new Promise(r=>{resolve=()=>r(report(opts));});});
 const pending=store.toggle(job,a);assert.equal(store.get(job.id).waiting,true);assert.equal(await store.toggle(job,b),false);
 resolve();assert.equal(await pending,true);assert.equal(store.get(job.id).filters.length,1);
 fail=true;assert.equal(await store.toggle(job,b),false);assert.equal(store.get(job.id).filters.length,1);assert.match(store.get(job.id).message,/expired/);
 fail=false;const late=store.toggle(job,b);store.reset();resolve();assert.equal(await late,false);assert.equal(store.get(job.id).filters.length,0);
});
