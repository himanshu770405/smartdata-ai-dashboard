import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm,stat,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
import {execFile} from "node:child_process";
import {path7z} from "7z-bin";
import JSZip from "jszip";
import {runLargeAnalysis,queryLargeAnalytics} from "../large-engine.js";
const run=promisify(execFile);
test("7z and ZIP/7z imports retain rows, detect US dates, and apply exact date filters",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"smartdata-7z-test-"));
 try{
  const source=join(dir,"Sales Records.csv"),seven=join(dir,"sales.7z"),archive=join(dir,"nested.zip");
  await writeFile(source,"Order ID,Order Date,Region,Total Revenue\n001,7/27/2012,East,100\n002,2/1/2015,West,200\n003,1/31/2015,West,300\n004,1/4/2015,East,400\n");
  await run(path7z,["a","-t7z","-mmt=1","--",seven,"Sales Records.csv"],{cwd:dir,timeout:20000});
  const zip=new JSZip();zip.file("inside/sales.7z",await readFile(seven));await writeFile(archive,await zip.generateAsync({type:"nodebuffer"}));
  const plain=join(dir,"plain.csv");await writeFile(plain,"item,amount\n1,9\n2,8\n");
  const files=await Promise.all([[seven,"sales.7z"],[archive,"nested.zip"],[plain,"plain.csv"]].map(async([path,originalname])=>({path,originalname,size:(await stat(path)).size})));
  const r=await runLargeAnalysis({files,dir,jobId:"test-7z",token:"test",parseOne:()=>[]});
  assert.equal(r.datasets.length,3);assert.equal(r.errors.length,0);assert(r.files.every(f=>f.status==="ready"));
  const d=r.datasets[0];assert.equal(d.fullRowCount,4);assert.equal(d.serverAnalytics.dateOrder,"mdy");
  const a=await queryLargeAnalytics(r.session,d.id,{metric:"Total Revenue",aggregation:"sum",fromDate:"2015-01-01",toDate:"2015-01-31"});
  assert.equal(a.records,2);assert.equal(a.total,700);assert.equal(a.trend.labels[0],"2015-01-01");
 }finally{await rm(dir,{recursive:true,force:true});}
});
test("damaged 7z is isolated and another readable file completes",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"smartdata-7z-bad-"));
 try{
  const bad=join(dir,"bad.7z"),good=join(dir,"good.csv");await writeFile(bad,"not an archive");await writeFile(good,"item,amount\nx,1\ny,3\n");
  const files=await Promise.all([bad,good].map(async path=>({path,originalname:path.split("/").at(-1),size:(await stat(path)).size})));
  const r=await runLargeAnalysis({files,dir,jobId:"test-bad",token:"test",parseOne:()=>[]});assert.equal(r.datasets.length,1);assert.equal(r.datasets[0].fullRowCount,2);assert.equal(r.files[0].status,"failed");assert.equal(r.files[1].status,"ready");assert.match(r.errors[0].message,/7z archive/);assert(!r.errors[0].message.includes(dir));
 }finally{await rm(dir,{recursive:true,force:true});}
});
