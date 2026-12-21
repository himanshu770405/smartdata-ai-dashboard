import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
// Run only against a local test backend; never uploads client data to production.
const base=process.env.SMARTDATA_TEST_URL||'http://127.0.0.1:17461';
assert.ok(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base),'Use a local backend.');
async function upload(form,fn){
 form.append('temporary','true');const up=await fetch(base+'/api/upload',{method:'POST',body:form});assert.equal(up.status,202);
 const {jobId,token}=await up.json(),headers={'X-SmartData-Job-Token':token,'Content-Type':'application/json'};
 try{
  let result;
  for(let i=0;i<180;i++){const res=await fetch(base+'/api/jobs/'+jobId,{headers});assert.equal(res.status,200);result=await res.json();if(!result.pending)break;await new Promise(r=>setTimeout(r,1200));}
  assert.ok(result&&!result.pending&&result.datasets?.length,JSON.stringify(result?.errors));
  const get=async(datasetId,options,auth=headers)=>{const res=await fetch(base+'/api/analytics',{method:'POST',headers:auth,body:JSON.stringify({jobId,datasetId,options})});const p=await res.json();assert.equal(res.status,200,JSON.stringify(p));return p.analytics;};
  const unauthorized=await fetch(base+'/api/analytics',{method:'POST',headers:{'X-SmartData-Job-Token':'wrong','Content-Type':'application/json'},body:JSON.stringify({jobId,datasetId:'__workspace',options:{}})});assert.equal(unauthorized.status,410);
  return await fn(result,get);
 }finally{await fetch(base+'/api/jobs/'+jobId+'/release',{method:'POST',headers});}
}
const form=new FormData();
for(const [name,body] of [['customers.csv','customer_id,customer_city\nc1,Ribeirao Preto\nc2,Sao Paulo\n'],['sales.csv','customer_id,product_id,Revenue\nc1,p1,100\nc1,p2,50\nc2,p2,20\n'],['products.csv','product_id,category\np1,Books\np2,Toys\n']])form.append('files',new Blob([body],{type:'text/csv'}),name);
await upload(form,async(result,get)=>{
 const customer=result.datasets.find(d=>d.name==='customers.csv'),product=result.datasets.find(d=>d.name==='products.csv'),sales=result.datasets.find(d=>d.name==='sales.csv');
 const city={kind:'table',tableId:customer.id,column:'customer_city',value:'Ribeirao Preto',period:'month'},category={kind:'table',tableId:product.id,column:'category',value:'Toys',period:'month'};
 for(const [filters,total,rows] of [[[city,category],50,1],[[city],150,2],[[],170,3]]){
  const workspace=await get('__workspace',{filters}),analytics=await get(sales.id,{filters,metric:'Revenue'});
  assert.equal(workspace.cards.find(c=>c.id===sales.id).value,total);assert.equal(analytics.total,total);assert.equal(analytics.records,rows);assert.equal(analytics.preview.length,rows);assert.equal(analytics.scope.workspace.filters.length,filters.length);
 }
 console.log('PASS HTTP: multi-file upload; workspace + detailed analytics agree: 50 → 150 → 170; preview counts 1 → 2 → 3; invalid token denied.');
});
if(process.argv[2]){
 const path=process.argv[2],large=new FormData();large.append('files',new Blob([await readFile(path)]),basename(path));
 await upload(large,async(result,get)=>{
  const d=result.datasets[0];assert.equal(d.fullRowCount,500000);
  const full=await get(d.id,{metric:'__count',dimension:'Region'});
  const group=full.groups[0];assert.ok(group.filterTarget&&group.labels.length);
  const index=group.labels.findIndex((_,i)=>group.selectable[i]);assert.ok(index>=0);
  const filters=[{kind:'table',...group.filterTarget,value:group.labels[index]}];
  const workspace=await get('__workspace',{filters}),selected=await get(d.id,{filters,metric:'__count',page:9999});
  assert.equal(selected.records,group.values[index]);assert.equal(selected.records,workspace.cards[0].records);assert.equal(selected.scope.totalRows,500000);assert.ok(selected.preview.length>0&&selected.preview.length<=100);
  assert.equal((await get(d.id,{filters:[],metric:'__count'})).records,500000);
  console.log('PASS HTTP: real 500,000-row archive; Region='+group.labels[index]+' gives '+selected.records+' rows; final page '+(selected.page+1)+'; reset restores 500,000.');
 });
}
