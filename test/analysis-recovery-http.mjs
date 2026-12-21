import assert from 'node:assert/strict';
import {createAnalysisRecovery} from '../src/components/analysisRecovery.ts';
import {createWorkspaceFilterStore,filterIdentity} from '../src/components/crossFilterState.ts';
const base=process.env.SMARTDATA_TEST_URL||'http://127.0.0.1:17466';
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const form=new FormData();
form.append('files',new Blob(['Product ID,Product Name,Category,Supplier Name,Stock Status,Units Sold,Unit Cost\n001,Power Bank,Electronics,Premier,In Stock,300,12\n002,Power Bank,Electronics,Heritage,Low Stock,72,14\n003,Eye Mask,Beauty,Premier,In Stock,100,3\n004,Desk,Office,Coastal,In Stock,20,40\n'],{type:'text/csv'}),'retail inventory.csv');
form.append('files',new Blob(['Product ID,Brand\n001,Volt\n002,Charge\n003,Relax\n004,OfficeCo\n'],{type:'text/csv'}),'products.csv');
form.append('temporary','true');
const u=await fetch(base+'/api/upload',{method:'POST',body:form});assert.equal(u.status,202);const accepted=await u.json();
const job={id:accepted.jobId,token:accepted.token},headers={'X-SmartData-Job-Token':job.token};
let result;
for(let i=0;i<100;i++){const res=await fetch(base+'/api/jobs/'+job.id,{headers});assert.equal(res.status,200);const p=await res.json();if(!p.pending){result=p;break;}await new Promise(r=>setTimeout(r,500));}
assert.ok(result?.ok);const tables=result.datasets.map(d=>({...d,serverRelations:result.relationships.filter(r=>r.a.id===d.id||r.b.id===d.id)}));const source=tables.find(t=>t.name.includes('inventory')),product=tables.find(t=>t.name==='products.csv');
const manager=createAnalysisRecovery(base);manager.register(tables);
const signal=()=>AbortSignal.timeout(120000);
const initial=await manager.request(job,source.id,{metric:'Units Sold'},signal());assert.equal(initial.total,492);assert.equal(initial.records,4);
await fetch(base+'/api/jobs/'+job.id+'/release',{method:'POST',headers});
try{
 const cross=createWorkspaceFilterStore((j,opts,signal)=>manager.request(j,'__workspace',opts,signal));
 const selection={kind:'table',tableId:source.id,column:'Product Name',period:'month',value:'Power Bank'};
 assert.equal(await cross.toggle(job,selection),true,cross.get(job.id).message);
 const filters=cross.get(job.id).filters;assert.equal(filterIdentity(filters[0]),filterIdentity(selection));
 const workspace=cross.get(job.id).report;assert.equal(workspace.cards.find(c=>c.id===source.id).records,2);
 assert.equal(workspace.cards.find(c=>c.id===product.id).records,2);
 const next=await manager.request(job,source.id,{metric:'Units Sold',filters},signal());
 assert.equal(next.records,2);assert.equal(next.total,372);assert.ok(next.preview.every(r=>r['Product Name']==='Power Bank'));
 assert.equal(next.smartReport.metrics.find(m=>m.name==='Units Sold').value,372);
 assert.ok(next.groups.find(g=>g.column==='Category').labels.every(l=>l==='Electronics'));
 assert.equal(next.scope.workspace.filters[0].tableId,source.id);
 assert.equal(await cross.clear(job),true);
 const reset=await manager.request(job,source.id,{metric:'Units Sold',filters:[]},signal());assert.equal(reset.records,4);assert.equal(reset.total,492);
 console.log('PASS: expired session recovered through exact temporary CSV import; Power Bank 372 units/2 rows; related products filtered to 2; clear restored 492/4.');
}finally{await manager.release(manager.activeJob(job));}
