import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {execFileSync} from 'node:child_process';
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
// Compare the same logical rows in the repaired Python engine. XLSX/ZIP
// decoding remains the responsibility of the existing native upload API.
const python=JSON.parse(execFileSync('python',['-c',`import json
from engine import AdvancedRelationalEngine
engine=AdvancedRelationalEngine()
engine.ingest_rows("customers", [{"customer_id":"c1","customer_city":"Ribeirao Preto"},{"customer_id":"c2","customer_city":"Sao Paulo"}])
engine.ingest_rows("sales", [{"customer_id":"c1","product_id":"p1","Revenue":100},{"customer_id":"c1","product_id":"p2","Revenue":50},{"customer_id":"c2","product_id":"p2","Revenue":20}])
engine.ingest_rows("products", [{"product_id":"p1","category":"Books"},{"product_id":"p2","category":"Toys"}])
engine.discover_relationships()
city={"table":"customers","column":"customer_city","value":"Ribeirao Preto"}
category={"table":"products","column":"category","value":"Toys"}
results=[]
for filters in ([city,category],[city],[]):
    engine.set_filters(filters)
    r=engine.compute_live_dashboard("revenue",metric_table="sales")
    results.append([r["headline_metric"]["filtered"],r["tables"]["sales"]["filtered_rows"]])
print(json.dumps(results))`],{cwd:new URL('../../smartdata-bi-sandbox/',import.meta.url),encoding:'utf8'}));
assert.deepEqual(python,[[50,1],[150,2],[170,3]]);
const form=new FormData();
const wb=XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['customer_id','customer_city'],['c1','Ribeirao Preto'],['c2','Sao Paulo']]),'Customers');
form.append('files',new Blob([XLSX.write(wb,{type:'buffer',bookType:'xlsx'})]),'customers.xlsx');
form.append('files',new Blob(['customer_id,product_id,Revenue\nc1,p1,100\nc1,p2,50\nc2,p2,20\n']),'sales.csv');
const zip=new JSZip();zip.file('nested/products.csv','product_id,category\np1,Books\np2,Toys\n');
form.append('files',new Blob([await zip.generateAsync({type:'nodebuffer'})]),'catalog.zip');
await upload(form,async(result,get)=>{
 const customer=result.datasets.find(d=>d.name.startsWith('customers.xlsx')),product=result.datasets.find(d=>d.name.endsWith('products.csv')),sales=result.datasets.find(d=>d.name==='sales.csv');
 assert.equal(result.datasets.length,3,JSON.stringify(result.errors));
 assert.ok(customer&&product&&sales,JSON.stringify(result.datasets.map(d=>d.name)));
 const city={kind:'table',tableId:customer.id,column:'customer_city',value:'Ribeirao Preto',period:'month'},category={kind:'table',tableId:product.id,column:'category',value:'Toys',period:'month'};
 for(const [i,filters] of [[city,category],[city],[]].entries()){
  const [total,rows]=python[i];
  const workspace=await get('__workspace',{filters}),analytics=await get(sales.id,{filters,metric:'Revenue'});
  assert.equal(workspace.cards.find(c=>c.id===sales.id).value,total);assert.equal(analytics.total,total);assert.equal(analytics.records,rows);assert.equal(analytics.preview.length,rows);assert.equal(analytics.scope.workspace.filters.length,filters.length);
 }
 console.log('PASS HTTP: CSV + XLSX + nested ZIP in one request; workspace + detailed analytics agree: 50 → 150 → 170; preview counts 1 → 2 → 3; Python V8 parity and invalid token denial verified.');
});
