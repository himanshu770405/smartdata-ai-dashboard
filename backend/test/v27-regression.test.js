import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import JSZip from "jszip";
import {runLargeAnalysis,queryLargeAnalytics} from "../large-engine.js";

test("exact match evidence, blocked many-to-many, scoped insights and recoverable CSV rows",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"smartdata-v27-"));
 try{
  const zip=new JSZip();
  zip.file("orders.csv","order_id,customer_id,amount,order_date,category\n01,c1,10,2025-01-01,Alpha\n02,c1,20,2025-01-02,Alpha\n03,c2,30,2025-02-01,Beta\n04,c9,40,2025-03-01,\n05,,50,2025-03-02,\n");
  zip.file("customers.csv","customer_id,customer_name\nc1,Alice\nc2,Bob\nc3,Charlie\n");
  zip.file("customer_visits.csv","customer_id,visit_name\nc1,one\nc1,two\nc2,three\nc2,four\n");
  zip.file("recovery.csv","code,amount\na,5\nb,6\nbad,7,unwanted\nc,8\nd,9\n");
  zip.file("broken.csv",'"id","comment"\n"111","unterminated\ncontinued\n');
  const path=join(dir,"mixed.zip");await writeFile(path,await zip.generateAsync({type:"nodebuffer"}));const progress=[];
  const r=await runLargeAnalysis({files:[{path,originalname:"mixed.zip",size:(await stat(path)).size}],dir,jobId:"test-v27",token:"test",parseOne:()=>[],onProgress:(message,percent,stage)=>progress.push({message,percent,stage})});
  assert.equal(r.datasets.length,4);assert.equal(r.files[0].status,"partial");assert.ok(r.errors.some(e=>e.name.includes("broken.csv")));assert.ok(r.warnings.some(e=>e.includes("extra-field rows skipped")));
  assert.ok(progress.some(p=>p.stage==="extract"));assert.ok(progress.some(p=>p.stage==="validate"));assert.ok(progress.some(p=>p.stage==="clean"));assert.ok(progress.some(p=>p.stage==="match"));assert.ok(progress.some(p=>p.stage==="chart"));
  const orders=r.datasets.find(d=>d.name.endsWith("orders.csv")),customers=r.datasets.find(d=>d.name.endsWith("customers.csv")),visits=r.datasets.find(d=>d.name.endsWith("customer_visits.csv"));
  const good=r.relationships.find(l=>l.a.id===orders.id&&l.b.id===customers.id&&l.ha==="customer_id");
  assert.equal(good.qualified,true);assert.equal(good.matches,2);assert.equal(good.matchedRowsA,3);assert.equal(good.unmatchedRowsA,2);assert.equal(good.matchedRowsB,2);assert.equal(good.unmatchedRowsB,1);assert.equal(good.previewKind,"joined");assert.ok(good.joinPreview.length<=5&&good.joinPreview.some(row=>row["Right · customer_name"]==="Alice"));
  const bad=r.relationships.find(l=>l.a.id===orders.id&&l.b.id===visits.id&&l.ha==="customer_id");
  assert.equal(bad.qualified,false);assert.equal(bad.uniqueA,false);assert.equal(bad.uniqueB,false);assert.equal(bad.previewKind,"key-counts");assert.ok(bad.joinPreview.every(row=>row["Left rows"]&&row["Right rows"]));
  assert.equal(orders.fullRowCount,5);assert.equal(orders.rows.length,5);
  const filtered=await queryLargeAnalytics(r.session,orders.id,{metric:"amount",dimension:"category",dimensionValue:"Alpha"});
  assert.equal(filtered.records,2);assert.equal(filtered.total,30);assert.ok(filtered.keyInsights.some(line=>line.includes("2 clean records")&&line.includes("out of 5")));assert.ok(filtered.keyInsights.some(line=>line.includes("No missing cells")));
  const recovery=r.datasets.find(d=>d.name.endsWith("recovery.csv"));assert.equal(recovery.fullRowCount,4);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("large ZIP retains the true CSV header and every data row",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"smartdata-v27-large-"));
 try{
  const n=180000,rows=["order_id,customer_id,amount,order_date,category,note"];
  for(let i=0;i<n;i++)rows.push(i+",c"+(i%1200)+","+(i%100+1)+",2025-"+String(i%12+1).padStart(2,"0")+"-01,category"+(i%12)+","+"synthetic test description ".repeat(8)+i);
  const csv=rows.join("\n"),zip=new JSZip();zip.file("orders.csv",csv);zip.file("customers.csv","customer_id,customer_name\n"+Array.from({length:1200},(_,i)=>"c"+i+",Client "+i).join("\n"));
  const path=join(dir,"large.zip");await writeFile(path,await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"}));
  const r=await runLargeAnalysis({files:[{path,originalname:"large.zip",size:(await stat(path)).size}],dir,jobId:"large",token:"test",parseOne:()=>[]});
  assert.equal(r.datasets.length,2);assert.equal(r.errors.length,0);
  const d=r.datasets.find(d=>d.name.endsWith("orders.csv"));
  assert.deepEqual(d.headers,["order_id","customer_id","amount","order_date","category","note"]);
  assert.equal(d.input,n);assert.equal(d.fullRowCount,n);assert.equal(d.large,true);assert.equal(d.serverAnalytics.records,n);assert.equal(d.serverAnalytics.total,9090000);
  const link=r.relationships.find(l=>l.ha==="customer_id"&&l.hb==="customer_id");assert.equal(link.matchedRowsA,n);assert.equal(link.unmatchedRowsA,0);assert.ok(link.joinPreview.length>0);
  const filtered=await queryLargeAnalytics(r.session,d.id,{metric:"order_id",aggregation:"distinct"});assert.equal(filtered.total,n);
 }finally{await rm(dir,{recursive:true,force:true});}
});
