import express from 'express';
import {bulkPdfRouter} from '../bulk-pdf-router.js';
import assert from 'node:assert/strict';
process.env.BULK_PDF_ENABLED='true';
let busy=true, acquired=0,released=0;
const app=express();app.use('/api/bulk-pdf',bulkPdfRouter({reserve:()=>{if(busy)return null;busy=true;acquired++;return ()=>{busy=false;released++;};}}));
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/bulk-pdf';
try{
 const blocked=await fetch(base+'/jobs',{method:'POST'});assert.equal(blocked.status,503);busy=false;
 const form=new FormData();form.append('file',new Blob(['ID,Units Sold\n001,0\n002,9\n']),'example.csv');
 const r=await fetch(base+'/jobs',{method:'POST',body:form});const job=await r.json();assert.equal(r.status,202,JSON.stringify(job));
 const endpoint=base+'/jobs/'+job.id,headers={'X-SmartData-Job-Token':job.token};
 assert.equal((await fetch(endpoint)).status,404);
 let state;for(let n=0;n<100;n++){state=await (await fetch(endpoint,{headers})).json();if(state.status!=='running')break;await new Promise(r=>setTimeout(r,100));}
 assert.equal(state.status,'complete',JSON.stringify(state));assert.equal(state.result.rows,2);assert.equal(busy,false);assert.equal(acquired,1);assert.equal(released,1);
 const p=await fetch(endpoint+'/download',{method:'POST',body:new URLSearchParams({token:job.token})});assert.equal(p.status,200);assert.equal(Buffer.from(await p.arrayBuffer()).subarray(0,4).toString(),'%PDF');
 assert.equal((await fetch(endpoint+'/cancel',{method:'POST',headers})).status,200);
 console.log('Bulk PDF API upload, private status, completed PDF download and release passed.');
}finally{server.close();}
