import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(new URL('../../backend/package.json',import.meta.url));
const XLSX=require('xlsx'),JSZip=require('jszip');
const port=18765;
const s=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,HOST:'127.0.0.1',PORT:String(port),RENDER:'false'},stdio:['ignore','pipe','pipe']});
s.stdout.on('data',x=>process.stdout.write(x));s.stderr.on('data',x=>process.stderr.write(x));
const origin='http://127.0.0.1:'+port;
async function req(path,o={}){const r=await fetch(origin+path,o);return [r.status,await r.json()];}
async function upload(files){
 const form=new FormData();for(const [name,bytes] of files)form.append('files',new Blob([bytes]),name);
 const [status,m]=await req('/api/upload',{method:'POST',body:form});assert.equal(status,200,JSON.stringify(m));return m;
}
async function report(m,options,token=m.token){
 const [status,r]=await req('/api/dashboard',{method:'POST',headers:{'Content-Type':'application/json',...(token?{'X-Workspace-Token':token}:{})},body:JSON.stringify({datasetId:m.datasets.find(d=>d.name==='order_items.csv')?.id||m.datasets[0].id,options:{filters:[],...options}})});return [status,r];
}
let tests=0;
try {
 for(let i=0;i<120;i++){try{if((await req('/health'))[0]===200)break;}catch{}await delay(250);}
 let [status,m]=await req('/api/demo');assert.equal(status,200);assert.equal(m.datasets.length,3);console.log('Demo metadata',JSON.stringify(m.datasets[2]));
 const page=await fetch(origin+'/');assert.equal(page.status,200);assert.match(await page.text(),/SmartData AI/);tests++;
 let [,q]=await report(m,{metric:'revenue',aggregation:'sum',dateColumn:'order_date'});assert.equal(q.analytics.total,304000);assert.equal(q.verification.status,'verified');tests++;
 const csv='product_name,revenue,order_date\nPower Bank,10,2026-01-01\nHeadphones,20,2026-02-01\n';
 const workbook=XLSX.utils.book_new();XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['product_name','revenue','order_date'],['Power Bank',10,'2026-01-01'],['Headphones',20,'2026-02-01']]),'Sales');
 const xlsx=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'});
 const zip=new JSZip();zip.file('sales.csv',csv);
 const zipBytes=await zip.generateAsync({type:'nodebuffer'});
 for(const [name,bytes] of [['sales.csv',csv],['sales.xlsx',xlsx],['sales.zip',zipBytes]]){
  const u=await upload([[name,bytes]]);
  const [ok,r]=await report(u,{metric:'revenue',aggregation:'sum',dateColumn:'order_date'});
  assert.equal(ok,200,JSON.stringify(r));assert.equal(r.analytics.records,2);assert.equal(r.analytics.total,30);
  assert.equal(r.verification.status,'verified',JSON.stringify(r.verification));
  const [bad]=await report(u,{metric:'revenue'},'invalid-token');assert.equal(bad,404);
  const [del]=await req('/api/workspace',{method:'DELETE',headers:{'X-Workspace-Token':u.token}});assert.equal(del,200);
  const [stale]=await report(u,{metric:'revenue'});assert.equal(stale,404);
  console.log('Passed upload, dashboard, token isolation, cleanup',name);tests++;
 }
 const u=await upload([['sellers.csv','seller_id,seller_city\nS01,Delhi\nS02,Kanpur\n'],['items.csv','item_id,seller_id,revenue\nI01,S01,10\nI02,S02,20\n']]);
 const ds=u.datasets.find(d=>d.name==='items.csv'),sell=u.datasets.find(d=>d.name==='sellers.csv');
 const [st,r]=await req('/api/dashboard',{method:'POST',headers:{'Content-Type':'application/json','X-Workspace-Token':u.token},body:JSON.stringify({datasetId:ds.id,options:{metric:'revenue',aggregation:'sum',filters:[{kind:'table',tableId:sell.id,column:'seller_city',value:'Kanpur'}]}})});
 assert.equal(st,200);assert.equal(r.analytics.records,1);assert.equal(r.analytics.total,20);assert.equal(r.verification.status,'verified',JSON.stringify(r.verification));tests++;
 await req('/api/workspace',{method:'DELETE',headers:{'X-Workspace-Token':u.token}});
 const form=new FormData();form.append('files',new Blob(['x']),'invalid.pdf');const [reject]=await req('/api/upload',{method:'POST',body:form});assert.equal(reject,400);tests++;
 console.log('PASS',tests,'HTTP workflow checks');
}finally{s.kill('SIGTERM');}
