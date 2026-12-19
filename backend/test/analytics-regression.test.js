import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import JSZip from "jszip";
import {runLargeAnalysis,queryLargeAnalytics} from "../large-engine.js";
const fixture='order_id,postal_code,geolocation_lat,geolocation_lng,event_date,monthly_charges,conversion_rate,subscription_type,comment\r\n001,00001,-23.5,-46.6,2025-01-01,100,10%,Refferal,"first line\nsecond line"\r\n002,00002,-22.5,-43.2,2025-02-01,200,20%,Referral,"quoted, text"\r\n003,00001,-21.5,-44,2025-02-05,300,30%,Organic\r\n004,00004,-20.5,-42.1,2025-03-01,400,40%,Paid,ok\r\n';
test("safe aggregation, multiline compatibility, exact IDs, partial ZIP and scope",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"smartdata-regression-"));
 try{
  const zip=new JSZip();zip.file("good.csv",fixture);zip.file("bad.csv",'"id","comment"\n"111","unterminated\ncontinued\n');
  const path=join(dir,"test.zip");await writeFile(path,await zip.generateAsync({type:"nodebuffer"}));
  const r=await runLargeAnalysis({files:[{path,originalname:"test.zip",size:(await stat(path)).size}],dir,jobId:"test",token:"test",parseOne:()=>[]});
  assert.equal(r.datasets.length,1);assert.equal(r.files[0].status,"partial");assert.equal(r.errors.length,1);assert.ok(!/scanner|\/tmp\//i.test(r.errors[0].message));assert.ok(r.warnings.some(w=>w.includes("compatibility mode")));
  const d=r.datasets[0],a=d.serverAnalytics;assert.equal(a.records,4);assert.equal(a.total,1000);assert.equal(a.aggregation,"sum");assert.equal(a.scope.filtered,false);assert.ok(a.preview.some(row=>row.comment==="first line\nsecond line"));assert.ok(a.preview.some(row=>row.postal_code==="00001"));assert.ok(a.groups.find(g=>g.column==="subscription_type").labels.includes("Referral"));
  for(const [metric,expected,aggregation] of [["geolocation_lat",-22,"avg"],["geolocation_lng",-43.975,"avg"],["order_id",4,"count"],["postal_code",4,"count"],["event_date",4,"count"],["conversion_rate",25,"avg"]]){
   const x=await queryLargeAnalytics(r.session,d.id,{metric,aggregation:"sum"});assert.equal(x.aggregation,aggregation);assert.ok(Math.abs(x.total-expected)<1e-8);assert.ok(x.correction);
  }
  assert.equal((await queryLargeAnalytics(r.session,d.id,{metric:"postal_code",aggregation:"distinct"})).total,3);
  const f=await queryLargeAnalytics(r.session,d.id,{metric:"monthly_charges",dimension:"subscription_type",dimensionValue:"Referral"});assert.equal(f.records,2);assert.equal(f.total,300);assert.equal(f.scope.filtered,true);assert.equal(f.scope.totalRows,4);assert.equal(f.groups[0].groupCount,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});
