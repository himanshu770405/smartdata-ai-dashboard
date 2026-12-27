import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
const root=new URL('../../',import.meta.url);
const require=createRequire(new URL('backend/package.json',root));
const XLSX=require('xlsx'),JSZip=require('jszip');
const port=18766,origin='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['backend/server.js'],{cwd:root,env:{...process.env,PORT:String(port),HOST:'127.0.0.1',FRONTEND_ORIGIN:origin,SMARTDATA_FRONTEND_DIR:fileURLToPath(new URL('dist',root)),SMARTDATA_HYBRID_PREVIEW:'1',SMARTDATA_HYBRID_VERIFY:'1',SMARTDATA_BRIDGE_TOKEN:'',SUPABASE_URL:''},stdio:['ignore','inherit','inherit']});
const csv=rows=>[Object.keys(rows[0]).join(','),...rows.map(r=>Object.values(r).map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(','))].join('\n');
async function req(path,o={}){const r=await fetch(origin+path,o);return [r.status,await r.json()];}
try{
 for(let i=0;i<120;i++){try{if((await req('/health'))[0]===200)break;}catch{}await delay(250);}
 const page=await fetch(origin+'/');assert.equal(page.status,200);assert.match(await page.text(),/SmartData AI — Analytics/);assert.match(page.headers.get('content-security-policy'),/worker-src/);
 const [,status]=await req('/api/status');assert.equal(status.hybridPreview,true);assert.equal(status.hybridVerification,true);assert.equal(status.supabaseConfigured,false);
 const fixture=JSON.parse(await readFile(new URL('fixture.json',import.meta.url),'utf8'));
 const [,demo]=await req('/demo-fixture.json');assert.deepEqual(demo,fixture);
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(fixture.orders),'Orders');
 const zip=new JSZip();zip.file('order_items.csv',csv(fixture.order_items));
 const form=new FormData();for(const [name,bytes] of [['sellers.csv',csv(fixture.sellers)],['orders.xlsx',XLSX.write(book,{type:'buffer',bookType:'xlsx'})],['items.zip',await zip.generateAsync({type:'nodebuffer'})]])form.append('files',new Blob([bytes]),name);
 const [accepted,job]=await req('/api/upload',{method:'POST',body:form});assert.equal(accepted,202);assert.equal(job.temporary,true);
 const auth={'X-SmartData-Job-Token':job.token};let result;
 for(let i=0;i<60;i++){await delay(250);const [code,r]=await req('/api/jobs/'+job.jobId,{headers:auth});assert.equal(code,200,JSON.stringify(r));if(!r.pending){result=r;break;}}
 assert.equal(result.datasets.length,3);assert.equal(result.persistenceEnabled,false);
 const items=result.datasets.find(d=>d.displayHeaders.includes('product_name')),sellers=result.datasets.find(d=>d.displayHeaders.includes('seller_city'));assert.ok(items&&sellers);
 async function report(filters,trendGrain='month',extra={}){
  const [code,r]=await req('/api/analytics',{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify({jobId:job.jobId,datasetId:items.id,options:{metric:'revenue',aggregation:'sum',dateColumn:'order_date',highlightContext:true,filters,trendGrain,...extra}})});assert.equal(code,200,JSON.stringify(r));return r.analytics;
 }
 let a=await report([]);assert.equal(a.total,304000);assert.equal(a.records,6);assert.equal(a.engineVerification.status,'verified',JSON.stringify(a.engineVerification));console.log('PASS baseline',a.engineVerification);
 a=await report([{kind:'table',tableId:sellers.id,column:'seller_city',value:'Ribeirao Preto'}],'week');assert.equal(a.total,123000);assert.equal(a.records,2);assert.equal(a.engineVerification.status,'verified',JSON.stringify(a.engineVerification));console.log('PASS city crossfilter',a.engineVerification);
 a=await report([{kind:'table',tableId:items.id,column:'product_name',value:'Power Bank'}],'year');assert.equal(a.total,147000);assert.equal(a.records,2);assert.equal(a.engineVerification.status,'verified',JSON.stringify(a.engineVerification));console.log('PASS product crossfilter',a.engineVerification);
 const [denied]=await req('/api/analytics',{method:'POST',headers:{'Content-Type':'application/json','X-SmartData-Job-Token':'invalid'},body:JSON.stringify({jobId:job.jobId,datasetId:items.id})});assert.equal(denied,410);
 const [released]=await req('/api/jobs/'+job.jobId+'/release',{method:'POST',headers:auth});assert.equal(released,200);
 const bad=new FormData();bad.append('files',new Blob(['x']),'invalid.pdf');assert.equal((await req('/api/upload',{method:'POST',body:bad}))[0],400);
 console.log('PASS original frontend, mixed upload, temporary isolation, baseline, weekly and yearly crossfilters, release and rejection.');
}finally{server.kill('SIGTERM');}
