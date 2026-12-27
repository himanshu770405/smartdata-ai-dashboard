import express from "express";
import {bulkPdfRouter} from "./bulk-pdf-router.js";
import {billingRouter} from "./billing/router.js";
import cors from "cors";
import helmet from "helmet";
import multer from "multer";
import rateLimit from "express-rate-limit";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { parse as parseCsv } from "csv-parse/sync";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, unlink, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReadStream } from "node:fs";
import { runLargeAnalysis, queryLargeAnalytics, friendlyError } from "./large-engine.js";
const app=express();
// Opt-in staging frontend and verifier; existing production configuration remains unchanged.
const PREVIEW=process.env.SMARTDATA_HYBRID_PREVIEW==="1";
const HYBRID_VERIFY=process.env.SMARTDATA_HYBRID_VERIFY==="1";
const FRONTEND_DIR=process.env.SMARTDATA_FRONTEND_DIR||"";
const PORT=Number(process.env.PORT||10000);
const SUPABASE_URL=(process.env.SUPABASE_URL||"").replace(/\/$/,"");
const BRIDGE_TOKEN=process.env.SMARTDATA_BRIDGE_TOKEN||"";
const BUCKET=process.env.STORAGE_BUCKET||"smartdata-uploads";
// The deployed frontend and future HTTPS custom domains are configured explicitly.
const FRONTEND_ORIGINS=new Set([process.env.FRONTEND_ORIGIN, ...(process.env.FRONTEND_ORIGINS||"").split(",")].map(v=>String(v||"").trim().replace(/\/$/,"")).filter(Boolean));
const SESSION_TTL_MS=30*60*1000, TEMP_TTL_MS=15*60*1000;
const MAX_UPLOAD_BYTES=Math.min(Number(process.env.MAX_UPLOAD_BYTES||100*1024*1024),(PREVIEW?12:100)*1024*1024);
const MAX_EXPANDED_BYTES=Math.min(Number(process.env.MAX_EXPANDED_BYTES||100*1024*1024),100*1024*1024);
const MAX_ENTRY_BYTES=Math.min(Number(process.env.MAX_ENTRY_BYTES||30*1024*1024),40*1024*1024);
const MAX_FILES=Math.min(Number(process.env.MAX_FILES||20),PREVIEW?4:20);
const MAX_CELLS=2000000, MAX_TABLES=100;
const SUPPORTED=new Set(["csv","tsv","txt","xlsx","xls","xlsm","ods","json","jsonl"]);
const configured=()=>!PREVIEW&&Boolean(SUPABASE_URL&&BRIDGE_TOKEN);
const safeName=(s="dataset")=>s.replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,150)||"dataset";
const extOf=(s="")=>s.toLowerCase().split(".").pop()||"";
const errMsg=e=>friendlyError(e);
app.set("trust proxy",1);
app.use(helmet({crossOriginResourcePolicy:{policy:"cross-origin"},...(FRONTEND_DIR?{contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'"],imgSrc:["'self'","data:","blob:"],fontSrc:["'self'","data:"],connectSrc:["'self'"],workerSrc:["'self'","blob:"],objectSrc:["'none'"],baseUri:["'self'"],frameSrc:["'self'","blob:"],frameAncestors:["'none'"],upgradeInsecureRequests:PREVIEW?null:[]}}}:{})}));
app.disable("x-powered-by");
app.use((req,res,next)=>{if(req.path.startsWith("/api/")){res.set("Cache-Control","no-store");const origin=req.get("Origin");if(origin&&!FRONTEND_ORIGINS.has(origin))return res.status(403).json({error:"Origin not allowed. Contact the workspace administrator."});}next();});
app.use(cors({origin(origin,cb){cb(null,!origin||FRONTEND_ORIGINS.has(origin));},methods:["GET","POST","OPTIONS"],allowedHeaders:["Content-Type","X-SmartData-Job-Token","Authorization"]}));
app.use(express.json({limit:"25mb"}));
app.use(rateLimit({windowMs:60000,limit:30,skip:req=>req.path.startsWith("/api/jobs/")||(PREVIEW&&!req.path.startsWith("/api/")),standardHeaders:"draft-7",legacyHeaders:false}));
// Test credit ledger is fail-closed and rejects production project credentials.
app.use("/api/billing",PREVIEW?(_req,res)=>res.status(503).json({error:"Billing is disabled in the temporary preview."}):billingRouter());
// Bulk conversion and analytics share the one heavy-job slot on the free server.
app.use("/api/bulk-pdf",bulkPdfRouter({reserve:()=>{
 if(activeJobs||process.memoryUsage.rss()>160*1024**2)return null;
 activeJobs++;let released=false;
 return ()=>{if(!released){released=true;activeJobs=Math.max(0,activeJobs-1);}};
}}));
const upload=multer({storage:multer.diskStorage({destination:tmpdir(),filename(_req,_file,cb){cb(null,"smartdata-upload-"+randomUUID());}}),limits:{fileSize:PREVIEW?5*1024*1024:MAX_UPLOAD_BYTES,files:MAX_FILES,fields:2,fieldSize:1024}});
let activeJobs=0;
async function bridge(body){
 if(!configured())throw new Error("Supabase bridge is not configured");
 const res=await fetch(SUPABASE_URL+"/functions/v1/smartdata-ingestion-bridge",{method:"POST",headers:{"Content-Type":"application/json","x-smartdata-token":BRIDGE_TOKEN},body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
 if(!res.ok)throw new Error("Supabase bridge HTTP "+res.status);
 return res.json();
}
async function dbWrite(table,rows,id){
 return bridge({action:"write",table,method:id?"PATCH":"POST",rows,id});
}
async function storeFile(path,buffer,mime,size){
 const {signedUrl}=await bridge({action:"sign",path});
 if(typeof signedUrl!=="string"||new URL(signedUrl).origin!==new URL(SUPABASE_URL).origin)throw new Error("Invalid storage upload URL");
 const response=await fetch(signedUrl,{method:"PUT",headers:{"Content-Type":mime||"application/octet-stream","x-upsert":"false"},body:buffer,...(size?{duplex:"half",headers:{"Content-Type":mime||"application/octet-stream","x-upsert":"false","Content-Length":String(size)}}:{}),signal:AbortSignal.timeout(120000)});
 if(!response.ok)throw new Error("Supabase Storage HTTP "+response.status);
}
                                                     
                                                                                                                                       
const norm = (v        ) => String(v ?? '').trim().toLowerCase().replace(/\s+/g,' ');
const num = (v        )             => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const s=v.trim().replace(/[₹$£€,\s%]/g,'');
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n=Number(s); return Number.isFinite(n)?n:null;
};
const safeField=(h       )=>h.normalize('NFKC').replace(/([a-z0-9])([A-Z])/g,'$1_$2').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
const tokens=(h       )=>safeField(h).split('_').filter(Boolean).flatMap(t=>/^(product|item|seller|vendor|customer|order|category|supplier|employee|store|region|department|transaction|user|client|buyer|merchant)(id|name|code)$/.test(t)?t.split(/(?=id$|name$|code$)/):[t]);
const aliases                      ={items:'product',item:'product',products:'product',vendors:'seller',vendor:'seller',sellers:'seller',merchant:'seller',merchants:'seller',clients:'customer',client:'customer',buyers:'customer',buyer:'customer',customers:'customer',categories:'category',cat:'category',dept:'department',departments:'department',orders:'order',suppliers:'supplier',stores:'store',regions:'region',employees:'employee',transactions:'transaction',users:'user'};
const semanticKey=(h       )=>{const s=tokens(h).filter(x=>!['id','key','code','uuid','name','title','label','fk','pk','primary','foreign','identifier'].includes(x)).map(x=>aliases[x]||x).join(' ');return ['unit cost category','unitcost category','unitcostcategory'].includes(s)?'category':s;};
const isIdField=(h       )=>tokens(h).some(t=>['id','key','code','uuid','sku','identifier','vid','zip','postal'].includes(t));
const isLabelField=(h       )=>tokens(h).some(t=>['name','title','label','city','state','country','category','description','email','brand','region','type','status','model','address'].includes(t));
const fieldBase=(h       )=>semanticKey(h).replace(/ /g,'_');
const labelFor=(column       ,fields         )=>fields.find(h=>h!==column&&semanticKey(h)===semanticKey(column)&&isLabelField(h)&&!isIdField(h))||column;
const tableEntity=(d)=>{for(const part of d.name.split(' / ').reverse()){const t=tokens(part.replace(/\.(csv|xlsx?|xlsm|jsonl?|tsv|txt|ods|zip)\b/gi,' ')).map(x=>aliases[x]||x);const f=Array.from(new Set(t.filter(x=>['product','seller','customer','order','category','supplier','employee','store','region','department','transaction','user'].includes(x))));if(f.length===1)return f[0];if(f.length>1)return '';}return '';};
const entityKey=(d        ,h       )=>semanticKey(h)||tableEntity(d);
const joinCandidate=(a        ,b        ,left       ,right       )=>{if(/(zip|postal)(?:_code)?(?:_prefix)?$/.test(safeField(left))&&/(zip|postal)(?:_code)?(?:_prefix)?$/.test(safeField(right)))return true;const x=entityKey(a,left),y=entityKey(b,right);if(!x||x!==y)return false;if(isIdField(left)||isIdField(right))return isIdField(left)&&isIdField(right);return isLabelField(left)&&isLabelField(right);};
const keyValue=(v        )=>norm(v).normalize('NFKC');
const makeIndex=(d        ,h       )=>{const index=new Map              ();for(const r of d.rows){const k=keyValue(r[h]);if(k){const list=index.get(k);if(list)list.push(r);else index.set(k,[r]);}}return index;};
                                                                                                                                                                                                                           
const discoverLinks=(datasets          )=>{
 const result           =[];const cache=new Map                                       ();
 const get=(d        ,h       )=>{let cols=cache.get(d);if(!cols){cols=new Map();cache.set(d,cols);}let idx=cols.get(h);if(!idx){idx=makeIndex(d,h);cols.set(h,idx);}return idx;};
 for(let i=0;i<datasets.length;i++)for(let j=i+1;j<datasets.length;j++){const a=datasets[i],b=datasets[j];for(const ha of a.headers)for(const hb of b.headers){
 if(!joinCandidate(a,b,ha,hb))continue;const indexA=get(a,ha),indexB=get(b,hb);let matches=0;for(const k of indexA.keys())if(indexB.has(k))matches++;
 const coverageA=matches/Math.max(1,indexA.size),coverageB=matches/Math.max(1,indexB.size);
 const uniqueA=Array.from(indexA.values()).every(v=>v.length===1),uniqueB=Array.from(indexB.values()).every(v=>v.length===1);
 const generic=!semanticKey(ha)||!semanticKey(hb),required=generic ? .8 : isIdField(ha) ? .5 : .6;
 const singleton=matches===1&&indexA.size===1&&indexB.size===1&&!generic;
 const geographic=/(zip|postal)(?:_code)?(?:_prefix)?$/.test(safeField(ha))&&/(zip|postal)(?:_code)?(?:_prefix)?$/.test(safeField(hb));
 const qualified=!geographic&&(matches>=2||singleton)&&Math.max(coverageA,coverageB)>=required&&(uniqueA||uniqueB);
 const reason=qualified?'Matched':geographic&&matches?'Shared postal-code values; geographic comparison only, not identity.':!matches?'No shared values':!uniqueA&&!uniqueB?'Many-to-many: manual review required':matches<2&&!singleton?'Too few shared values':'Low value overlap';
 result.push({a,b,ha,hb,matches,coverageA,coverageB,uniqueA,uniqueB,qualified,reason,aggregateOnly:geographic&&matches>0,indexA,indexB});
 }}
 return result.sort((a,b)=>Number(b.qualified)-Number(a.qualified)||Number(isIdField(b.ha))-Number(isIdField(a.ha))||Math.max(b.coverageA,b.coverageB)-Math.max(a.coverageA,a.coverageB)||b.matches-a.matches);
};
const descriptiveFields=(d        ,key       )=>d.headers.filter(h=>h!==key&&!isIdField(h)&&isLabelField(h));
const enrichRows=(active                  ,links           )=>{
 if(!active)return []         ;
 const graph=new Map                                                                          ();
 for(const l of links.filter(l=>l.qualified)){const add=(source        ,target        ,from       ,to       ,index                  )=>{const edges=graph.get(source)||[];edges.push({target,from,to,index});graph.set(source,edges);};if(l.uniqueB)add(l.a,l.b,l.ha,l.hb,l.indexB);if(l.uniqueA)add(l.b,l.a,l.hb,l.ha,l.indexA);}
 return active.rows.map(row=>{const out    ={...row};const queue=[{dataset:active,row,depth:0}];const visited=new Set         ([active]);const conflicts=new Set        ();
 const append=(key       ,value            )=>{if(!key||value===''||value==null||active.headers.includes(key)||conflicts.has(key))return;if(out[key]!==undefined&&keyValue(out[key])!==keyValue(value)){delete out[key];conflicts.add(key);return;}out[key]=value;};
 for(let i=0;i<queue.length;i++){const current=queue[i];if(current.depth>=3)continue;for(const edge of graph.get(current.dataset)||[]){if(visited.has(edge.target))continue;const found=edge.index.get(keyValue(current.row[edge.from]))||[];if(found.length!==1)continue;const match=found[0],base=fieldBase(edge.from)||fieldBase(edge.to)||tableEntity(edge.target)||'related';
 for(const label of descriptiveFields(edge.target,edge.to)){const ls=safeField(label);append(ls===base||ls.startsWith(base+'_')?ls:base+'_'+ls,match[label]);}
 if(!visited.has(edge.target)){visited.add(edge.target);queue.push({dataset:edge.target,row:match,depth:current.depth+1});}}}
 return out;});
};

const clean = (input      , name       )         => {
  const originalCount=input.length;
  const nonblank=input.filter(r=>Object.values(r).some(v=>v!==null&&v!==undefined&&String(v).trim()!==''));
  const blank=originalCount-nonblank.length;
  if(!nonblank.length) throw new Error(name+': no usable rows found');
  const oldKeys=Array.from(new Set(nonblank.flatMap(r=>Object.keys(r))));
  const usedHeaders=new Set        ();const headers=oldKeys.map((h,i)=>{const base=String(h).normalize('NFKC').replace(/\uFEFF/g,'').replace(/\s+/g,' ').trim()||('Column '+(i+1));let name=base,n=2;while(usedHeaders.has(norm(name)))name=base+'_'+n++;usedHeaders.add(norm(name));return name;});
  const missing=nonblank.reduce((n,r)=>n+oldKeys.filter(k=>r[k]===null||r[k]===undefined||String(r[k]).trim()==='').length,0);
  const rows=nonblank.map(r=>{
    const out    =Object.create(null);
    oldKeys.forEach((k,i)=>{
      let v    =r[k]??'';
      if(typeof v==='string') v=v.replace(/\u00a0/g,' ').trim();
      if(v instanceof Date&&!Number.isNaN(v.getTime())) v=v.toISOString().slice(0,10);
      out[headers[i]]=typeof v==='string'||typeof v==='number'||typeof v==='boolean'?v:String(v);
    });
    return out;
  });
  headers.forEach(h=>{
    if(isIdField(h)||/phone|mobile|year/i.test(h)||isLabelField(h)) return;
    const vals=rows.map(r=>r[h]).filter(v=>v!=='');
    if(vals.length&&vals.filter(v=>num(v)!==null).length/vals.length>=.85)
      rows.forEach(r=>{if(r[h]!==''){const n=num(r[h]);if(n!==null)r[h]=n;}});
  });
  const seen=new Set        (); let duplicates=0;
  const unique=rows.filter(r=>{
    const key=JSON.stringify(headers.map(h=>norm(r[h])));
    if(seen.has(key)){duplicates++;return false;} seen.add(key);return true;
  });
  if(!unique.length) throw new Error(name+': no rows remained after cleaning');
  return {id:randomUUID(),name,rows:unique,headers,input:originalCount,blank,duplicates,missing};
};

function csvRows(buffer,ext){
 const used=new Set();const columns=values=>values.map((v,i)=>{const base=String(v??"").replace(/^\uFEFF/,"").trim()||"Column "+(i+1);let key=base,n=2;while(used.has(key.toLowerCase()))key=base+"_"+n++;used.add(key.toLowerCase());return key;});
 return parseCsv(buffer,{bom:true,columns,skip_empty_lines:true,relax_column_count:false,delimiter:ext==="tsv"?"\t":","});
}
function workbookRows(buffer){
 const wb=XLSX.read(buffer,{type:"buffer",cellDates:true,dense:true});
 return wb.SheetNames.map(sheetName=>({sheetName,rows:XLSX.utils.sheet_to_json(wb.Sheets[sheetName],{defval:null,raw:false,blankrows:false})}));
}
function parseOne(name,buffer){
 const ext=extOf(name);
 if(["csv","tsv","txt"].includes(ext))return [{sheetName:null,rows:csvRows(buffer,ext)}];
 if(["xlsx","xls","xlsm","ods"].includes(ext))return workbookRows(buffer);
 if(["json","jsonl"].includes(ext)){
  const txt=buffer.toString("utf8").replace(/^\uFEFF/,"");
  const value=ext==="jsonl"?txt.split(/\r?\n/).filter(x=>x.trim()).map(x=>JSON.parse(x)):JSON.parse(txt);
  const rows=Array.isArray(value)?value:[value];
  if(rows.some(x=>!x||typeof x!=="object"||Array.isArray(x)))throw new Error("JSON must contain object records");
  return [{sheetName:null,rows}];
 }
 throw new Error("Unsupported extension: "+ext);
}
async function* collectDatasets(file,buffer){
 const filename=file.originalname;
 if(extOf(filename)!=="zip"){if(!SUPPORTED.has(extOf(filename)))throw new Error("Unsupported file format");yield {name:filename,buffer};return;}
 const zip=await JSZip.loadAsync(buffer);
 const entries=Object.values(zip.files).filter(e=>!e.dir&&!e.name.startsWith("__MACOSX/")&&!e.name.split("/").includes("..")&&SUPPORTED.has(extOf(e.name)));
 if(!entries.length)throw new Error("ZIP contains no supported dataset files");
 if(entries.length>MAX_TABLES)throw new Error("ZIP has more than "+MAX_TABLES+" dataset files");
 let declared=0;
 for(const e of entries){const bytes=e._data?.uncompressedSize;if(!Number.isSafeInteger(bytes)||bytes<0||bytes>MAX_ENTRY_BYTES||(declared+=bytes)>MAX_EXPANDED_BYTES)throw new Error("ZIP size limit exceeded; split the archive or remove large compressed entries");}
 let actual=0;
 for(const e of entries){const bytes=await e.async("nodebuffer");actual+=bytes.length;if(bytes.length>MAX_ENTRY_BYTES||actual>MAX_EXPANDED_BYTES)throw new Error("ZIP expanded size limit exceeded");yield {name:filename+" / "+e.name,buffer:bytes};}
}
function analyze(tables){
 const links=discoverLinks(tables);
 const relationships=links.map(l=>({a:{id:l.a.id,name:l.a.name},b:{id:l.b.id,name:l.b.name},ha:l.ha,hb:l.hb,matches:l.matches,coverageA:l.coverageA,coverageB:l.coverageB,uniqueA:l.uniqueA,uniqueB:l.uniqueB,qualified:l.qualified,reason:l.reason,aggregateOnly:l.aggregateOnly}));
 const datasets=tables.map(d=>({...d,rows:enrichRows(d,links),serverAnalyzed:true}));
 return {datasets,relationships};
}
function checkBudget(tables){
 let cells=0;
 if(tables.length>MAX_TABLES)throw new Error("More than "+MAX_TABLES+" tables in one analysis");
 for(const d of tables){cells+=d.rows.length*Math.max(1,d.headers.length);if(cells>MAX_CELLS)throw new Error("Analysis exceeds "+MAX_CELLS+" cells. Split into smaller datasets; no rows silently discarded.");}
}
const jobs=new Map();
const cleanupJob=async job=>{jobs.delete(job.id);if(job.dir)await rm(job.dir,{recursive:true,force:true}).catch(()=>{});};
const authorized=(req,job)=>{const token=req.get("X-SmartData-Job-Token");if(!job||!token||typeof token!=="string")return false;const a=Buffer.from(token),b=Buffer.from(job.token);return a.length===b.length&&timingSafeEqual(a,b);};
setInterval(()=>{for(const j of jobs.values())if(j.status!=="processing"&&!j.querying&&Date.now()-j.updated>(j.temporary?TEMP_TTL_MS:SESSION_TTL_MS))void cleanupJob(j);},60000).unref();
app.get("/api/jobs/:id",rateLimit({windowMs:60000,limit:60}), (req,res)=>{
 const j=jobs.get(req.params.id);if(!authorized(req,j))return res.status(404).json({error:"Job expired or not found. Upload again."});
 if(j.status==="processing")return res.json({ok:true,pending:true,progress:j.progress,message:j.message,stage:j.stage});
 if(j.status==="failed")return res.status(422).json(j.result);
 j.updated=Date.now();res.json(j.result);
});
app.post("/api/jobs/:id/release",rateLimit({windowMs:60000,limit:30}),async(req,res)=>{
 const j=jobs.get(req.params.id);if(!authorized(req,j))return res.status(404).json({error:"Job expired or not found."});
 if(j.status==="processing"||j.querying){j.releaseRequested=true;return res.status(202).json({ok:true,pending:true});}
 await cleanupJob(j);res.json({ok:true,released:true});
});
app.post("/api/analytics",async(req,res)=>{
 const j=jobs.get(req.body?.jobId);if(!authorized(req,j)||!j.session)return res.status(410).json({error:"Analysis session expired. Re-upload original files for live filters."});
 if(activeJobs||j.querying)return res.status(503).json({error:"Server busy. Try applying filters again."});
 j.querying=true;activeJobs++;
 try{
  const options=req.body.options||{},datasetId=req.body.datasetId;
  const analytics=await queryLargeAnalytics(j.session,datasetId,options);
  if(HYBRID_VERIFY&&options.highlightContext===true&&datasetId!=="__workspace"&&datasetId!=="__connected"){
   try{
    const {verifyExistingAnalytics}=await import("../smartdata-bi-sandbox/hybrid-final/hybrid.mjs");
    analytics.engineVerification=await verifyExistingAnalytics({r:{session:j.session,datasets:j.result.datasets},baseline:j.hybridBaselines??=new Map()},datasetId,options,analytics);
   }catch{analytics.engineVerification={status:"not_checked",reason:"Independent verifier could not finish; native analytics retained"};}
  }
  j.updated=Date.now();res.json({ok:true,analytics});
 }
 catch(e){res.status(422).json({error:errMsg(e)});}
 finally{j.querying=false;activeJobs=Math.max(0,activeJobs-1);if(j.releaseRequested)await cleanupJob(j);}
});
async function startLargeJob(files,res,temporary=false){
 if(PREVIEW)temporary=true;
 const job={id:randomUUID(),token:randomUUID(),status:"processing",progress:10,stage:"upload",message:"Upload received · preparing validation",temporary,updated:Date.now()};
 jobs.set(job.id,job);res.status(202).json({ok:true,pending:true,jobId:job.id,token:job.token,progress:10,stage:"upload",message:job.message,temporary});
 const warnings=[],fileIds=new Map();let cloudId=null,cloudOk=!temporary&&configured();
 try{
  const old=[...jobs.values()].filter(j=>j!==job&&j.status!=="processing"&&!j.querying).sort((a,b)=>a.updated-b.updated);while(old.length>1)await cleanupJob(old.shift());
  job.dir=await mkdtemp(join(tmpdir(),"smartdata-analysis-"));
  if(cloudOk)try{
   const [r]=await dbWrite("processing_jobs",[{status:"extracting",original_file_count:files.length,total_bytes:files.reduce((a,f)=>a+f.size,0),progress:5}]);cloudId=r.id;
  }catch(e){cloudOk=false;warnings.push("Cloud job: "+errMsg(e));}
  // Store original private files before parsing, including unreadable ones.
  if(cloudId)for(let i=0;i<files.length;i++){const f=files[i];try{
   job.message="Saving original "+f.originalname+" to private storage";
   const path=cloudId+"/original/"+randomUUID()+"-"+safeName(f.originalname);
   await storeFile(path,createReadStream(f.path),f.mimetype,f.size);
   const [r]=await dbWrite("uploaded_files",[{job_id:cloudId,original_name:f.originalname,storage_path:path,file_type:extOf(f.originalname),size_bytes:f.size,status:"ready"}]);fileIds.set(i,r.id);
  }catch(e){cloudOk=false;warnings.push(f.originalname+": private storage save failed ("+errMsg(e)+")");}}
  const a=await runLargeAnalysis({files,dir:job.dir,jobId:job.id,token:job.token,parseOne,onProgress:(message,progress,stage)=>{job.message=message;job.progress=Math.max(job.progress,progress);if(stage)job.stage=stage;}});
  if(cloudId){
   try{
    for(const f of a.files){f.fileId=fileIds.get(f.fileIndex)||null;if(f.fileId&&f.status!=="ready")await dbWrite("uploaded_files",{status:"failed"},f.fileId);}
    const rows=a.datasets.map(d=>({id:d.id,job_id:cloudId,file_id:fileIds.get(d.sourceIndex)||null,dataset_name:d.name,sheet_name:null,row_count:d.fullRowCount,column_count:d.headers.length,schema_json:{columns:d.headers,cleaning:{input:d.input,blank:d.blank,duplicates:d.duplicates,missing:d.missing},analytics:{...d.serverAnalytics,preview:undefined},connectedReport:d.connectedReport??undefined},preview_json:d.rows.slice(0,20)}));
    for(let i=0;i<rows.length;i+=5)await dbWrite("datasets",rows.slice(i,i+5));
    const rels=a.relationships.filter(r=>r.qualified).map(r=>({job_id:cloudId,left_dataset_id:r.a.id,right_dataset_id:r.b.id,left_column:r.ha,right_column:r.hb,relationship_type:r.uniqueA&&r.uniqueB?"one_to_one":"safe_lookup",confidence:Math.max(r.coverageA,r.coverageB),evidence_json:{shared:r.matches,leftCoverage:r.coverageA,rightCoverage:r.coverageB,uniqueA:r.uniqueA,uniqueB:r.uniqueB}}));
    for(let i=0;i<rels.length;i+=100)await dbWrite("dataset_relationships",rels.slice(i,i+100));
    await dbWrite("processing_jobs",{status:a.datasets.length&&cloudOk?"completed":"failed",processed_file_count:files.length,progress:100,error_message:[...a.errors.map(x=>x.name+": "+x.message),...warnings].join("; ").slice(0,1000)||null},cloudId);
   }catch(e){cloudOk=false;warnings.push("Cloud metadata: "+errMsg(e));}
  }
  job.session=a.session;job.stage="complete";job.progress=100;job.status=a.datasets.length?"completed":"failed";job.result={ok:!!a.datasets.length,error:a.datasets.length?undefined:"No usable datasets",jobId:job.id,processing:"server",persistenceEnabled:!!(cloudId&&cloudOk),temporary,files:a.files,datasets:a.datasets,relationships:a.relationships,errors:a.errors,warnings:[...warnings,...a.warnings]};
 }catch(e){job.status="failed";job.result={ok:false,error:errMsg(e),warnings,errors:[{name:"Server processing",message:errMsg(e)}]};if(cloudId)await dbWrite("processing_jobs",{status:"failed",error_message:errMsg(e).slice(0,1000)},cloudId).catch(()=>{});}
 finally{job.updated=Date.now();await Promise.all(files.map(f=>unlink(f.path).catch(()=>{})));if(!job.session&&job.dir)await rm(job.dir,{recursive:true,force:true}).catch(()=>{});activeJobs=Math.max(0,activeJobs-1);if(job.releaseRequested)await cleanupJob(job);}
}
app.get(["/healthz","/health"],(_req,res)=>res.json({ok:true,service:"smartdata-ai-backend",version:"2.8.1",hybridPreview:PREVIEW,hybridVerification:HYBRID_VERIFY,supportedArchives:PREVIEW?["zip"]:["zip","7z"],supabaseConfigured:configured(),limits:{maxUploadBytes:MAX_UPLOAD_BYTES,maxFiles:MAX_FILES}}));
app.get("/api/status",async(_req,res)=>{
 let cloud={ok:false,database:false,privateStorage:false};
 if(configured()){try{cloud=await bridge({action:"ping"});}catch{}}
 res.json({ok:true,version:"2.8.1",supportedArchives:PREVIEW?["zip"]:["zip","7z"],hybridPreview:PREVIEW,hybridVerification:HYBRID_VERIFY,supabaseConfigured:configured(),cloud,processing:"server",limits:{maxUploadBytes:MAX_UPLOAD_BYTES,maxExpandedBytes:(PREVIEW?25:700)*1024*1024,maxEntryBytes:(PREVIEW?25:500)*1024*1024,maxFiles:MAX_FILES,maxCells:MAX_CELLS}});
});
app.post("/api/upload",(req,res,next)=>{
 const size=Number(req.headers["content-length"]||0);
 if(size>MAX_UPLOAD_BYTES+1024*1024)return res.status(413).json({error:"Upload batch too large. Maximum "+Math.floor(MAX_UPLOAD_BYTES/1024/1024)+" MB."});
 if(activeJobs>=1)return res.status(503).json({error:"Server is processing another job. Please retry shortly."});
 activeJobs++;
 const release=()=>{activeJobs=Math.max(0,activeJobs-1);};
 upload.array("files",MAX_FILES)(req,res,e=>{if(e){release();return next(e);}next();});
},async(req,res)=>{
 const files=req.files||[];
 if(PREVIEW&&files.length){try{
  const {validatePreviewFiles}=await import("./hybrid-preview-guards.js");await validatePreviewFiles(files);
 }catch{await Promise.all(files.map(f=>unlink(f.path).catch(()=>{})));activeJobs=Math.max(0,activeJobs-1);return res.status(400).json({error:"Preview accepts up to four CSV, Excel or ZIP files: 5 MB each, 12 MB total, no nested archives."});}}
 if(files.length&&files.reduce((n,f)=>n+f.size,0)<=MAX_UPLOAD_BYTES)return startLargeJob(files,res,req.body?.temporary==="true");
 const failures=[],warnings=[],responseFiles=[],tables=[],metadata=[];
 let cloudJobId=null,jobId=randomUUID(),cloudOk=configured();
 try{
  if(!files.length)return res.status(400).json({error:"Select at least one file"});
  const size=files.reduce((sum,f)=>sum+f.size,0);
  if(size>MAX_UPLOAD_BYTES)return res.status(413).json({error:"Upload batch size limit exceeded"});
  if(cloudOk){try{const [job]=await dbWrite("processing_jobs",[{status:"extracting",original_file_count:files.length,total_bytes:size,progress:5}]);if(!job?.id)throw new Error("No cloud job ID");cloudJobId=job.id;jobId=job.id;}catch(e){cloudOk=false;warnings.push("Cloud job not saved: "+errMsg(e));}}
  for(let i=0;i<files.length;i++){
   const file=files[i];let fileId=null;let loaded=0,partial=false;
   try{
    const buffer=await readFile(file.path);
    for await(const part of collectDatasets(file,buffer)){
     try{
      const sheets=parseOne(part.name,part.buffer);
      for(const sheet of sheets){
       try{
        if(!sheet.rows.length)throw new Error("Empty sheet");
        const displayName=part.name+(sheet.sheetName?" / "+sheet.sheetName:"");
        const d=clean(sheet.rows,displayName);
        checkBudget([...tables,d]);
        tables.push(d);metadata.push({dataset:d,source:i,part:part.name,sheet:sheet.sheetName});
        loaded++;
       }catch(e){partial=true;failures.push({fileIndex:i,name:part.name+(sheet.sheetName?" / "+sheet.sheetName:""),message:errMsg(e)});}
      }
     }catch(e){partial=true;failures.push({fileIndex:i,name:part.name,message:errMsg(e)});}
    }
    if(!loaded)throw new Error("No usable datasets in file");
    if(cloudJobId){
     try{
      // Keep the original file private; ZIP is extracted on Render, not the phone.
      const path=jobId+"/original/"+randomUUID()+"-"+safeName(file.originalname);
      await storeFile(path,buffer,file.mimetype);
      const [row]=await dbWrite("uploaded_files",[{job_id:jobId,original_name:file.originalname,storage_path:path,file_type:extOf(file.originalname),size_bytes:file.size,status:partial?"failed":"ready"}]);
      fileId=row?.id||null;
      if(!fileId)throw new Error("No uploaded-file ID returned");
     }catch(e){cloudOk=false;warnings.push(file.originalname+": cloud storage not saved ("+errMsg(e)+")");}
    }
    responseFiles.push({fileIndex:i,name:file.originalname,bytes:file.size,extractedDatasets:loaded,status:partial?"partial":"ready",fileId});
   }catch(e){failures.push({fileIndex:i,name:file.originalname,message:errMsg(e)});responseFiles.push({fileIndex:i,name:file.originalname,status:loaded?"partial":"failed",extractedDatasets:loaded,fileId});}
   if(cloudJobId){try{await dbWrite("processing_jobs",{processed_file_count:i+1,progress:Math.min(85,Math.round(10+75*(i+1)/files.length))},jobId);}catch(e){cloudOk=false;warnings.push("Cloud progress update failed");}}
  }
  if(!tables.length){if(cloudJobId)try{await dbWrite("processing_jobs",{status:"failed",error_message:"No usable tables"},jobId);}catch{}return res.status(422).json({error:"No usable datasets",files:responseFiles,errors:failures,warnings});}
  if(cloudJobId)try{await dbWrite("processing_jobs",{status:"matching",progress:90},jobId);}catch{cloudOk=false;}
  const analysis=analyze(tables);
  if(cloudJobId){
   try{
    const rows=metadata.map(m=>({id:m.dataset.id,job_id:jobId,file_id:responseFiles.find(f=>f.fileIndex===m.source)?.fileId||null,dataset_name:m.part,sheet_name:m.sheet,row_count:m.dataset.rows.length,column_count:m.dataset.headers.length,schema_json:{columns:m.dataset.headers,cleaning:{input:m.dataset.input,blank:m.dataset.blank,duplicates:m.dataset.duplicates,missing:m.dataset.missing}},preview_json:m.dataset.rows.slice(0,20)}));
    for(let i=0;i<rows.length;i+=10)await dbWrite("datasets",rows.slice(i,i+10));
    const rels=analysis.relationships.filter(r=>r.qualified).map(r=>({job_id:jobId,left_dataset_id:r.a.id,right_dataset_id:r.b.id,left_column:r.ha,right_column:r.hb,relationship_type:r.uniqueA&&r.uniqueB?"one_to_one":"safe_lookup",confidence:Math.max(r.coverageA,r.coverageB),evidence_json:{shared:r.matches,leftCoverage:r.coverageA,rightCoverage:r.coverageB,uniqueA:r.uniqueA,uniqueB:r.uniqueB}}));
    for(let i=0;i<rels.length;i+=100)await dbWrite("dataset_relationships",rels.slice(i,i+100));
    await dbWrite("processing_jobs",{status:cloudOk?"completed":"failed",progress:100,error_message:warnings.length?warnings.join("; ").slice(0,1000):null},jobId);
   }catch(e){cloudOk=false;warnings.push("Cloud analysis metadata not saved: "+errMsg(e));try{await dbWrite("processing_jobs",{status:"failed",error_message:"Cloud analysis metadata not fully saved"},jobId);}catch{}}
  }
  res.json({ok:true,jobId,processing:"server",persistenceEnabled:Boolean(cloudJobId&&cloudOk),files:responseFiles,datasets:analysis.datasets,relationships:analysis.relationships,errors:failures,warnings,message:"ZIP/7z extracted, data cleaned and matched on Render"});
 }catch(e){if(cloudJobId)try{await dbWrite("processing_jobs",{status:"failed",error_message:errMsg(e).slice(0,1000)},jobId);}catch{}res.status(500).json({error:errMsg(e),jobId});}
 finally{await Promise.all(files.map(f=>unlink(f.path).catch(()=>{})));activeJobs=Math.max(0,activeJobs-1);}
});
app.post("/api/match",(req,res)=>{
 try{
  const input=req.body?.datasets;
  if(!Array.isArray(input)||!input.length||input.length>MAX_TABLES)throw new Error("Provide cleaned datasets");
  const tables=input.map(d=>{if(!d||!Array.isArray(d.headers)||!Array.isArray(d.rows)||typeof d.id!=="string"||typeof d.name!=="string"||d.headers.some(h=>typeof h!=="string")||d.rows.some(r=>!r||typeof r!=="object"||Array.isArray(r)))throw new Error("Invalid dataset");const headers=d.headers;return {id:d.id,name:d.name,headers,rows:d.rows.map(r=>Object.fromEntries(headers.map(h=>[h,r[h]??""]))),input:Number(d.input)||d.rows.length,blank:Number(d.blank)||0,duplicates:Number(d.duplicates)||0,missing:Number(d.missing)||0};});
  checkBudget(tables);res.json({ok:true,processing:"server",...analyze(tables)});
 }catch(e){res.status(422).json({error:errMsg(e)});}
});
if(FRONTEND_DIR)app.use(express.static(FRONTEND_DIR,{index:"index.html"}));
app.use((e,_req,res,_next)=>res.status(e instanceof multer.MulterError?413:400).json({error:errMsg(e)}));
app.listen(PORT,"0.0.0.0",()=>console.log("SmartData AI backend 2.8 listening"));


