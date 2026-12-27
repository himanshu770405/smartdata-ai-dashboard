import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join,extname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {demo,ingest,metadata,dashboard} from './hybrid.mjs';
const require=createRequire(new URL('../../backend/package.json',import.meta.url));
const express=require('express'),multer=require('multer'),helmet=require('helmet'),yauzl=require('yauzl');
const {rateLimit}=require('express-rate-limit');
const app=express(), root=fileURLToPath(new URL('./web/',import.meta.url));
const MB=1024*1024,TTL=15*60*1000,MAX_SESSIONS=3;
const sessions=new Map(),demoCache=new Map();
let busy=false,demoCtx=null;
const host=process.env.RENDER==='true'?'0.0.0.0':(process.env.HOST||'127.0.0.1');
if(process.env.RENDER==='true')app.set('trust proxy',1);
app.disable('x-powered-by');
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'"],imgSrc:["'self'","data:"],connectSrc:["'self'"],objectSrc:["'none'"],baseUri:["'none'"]}}}));
app.use(express.json({limit:'32kb'}));
app.use('/api',(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
const limiter=rateLimit({windowMs:60*60*1000,limit:10,standardHeaders:true,legacyHeaders:false,message:{error:'Upload rate limit reached. Try again later.'}});
app.get('/health',(_req,res)=>res.status(demoCtx?200:503).json({ready:!!demoCtx}));
app.use(express.static(root,{index:'index.html'}));
app.get('/api/demo',(_req,res)=>demoCtx?res.json({mode:'demo',...metadata(demoCtx)}):res.status(503).json({error:'Demo starting'}));
function getContext(req){
 const token=req.get('X-Workspace-Token');
 if(!token)return {ctx:demoCtx,mode:'demo'};
 const obj=sessions.get(token);
 if(!obj||Date.now()>obj.expires)return null;
 obj.expires=Date.now()+TTL;
 return {ctx:obj.ctx,mode:'upload',token};
}
async function clear(token){
 const s=sessions.get(token);
 if(s){sessions.delete(token);await rm(s.ctx.dir,{recursive:true,force:true});}
}
const timer=setInterval(async()=>{if(busy)return;for(const [key,s] of sessions)if(Date.now()>s.expires)await clear(key);},60000);timer.unref();
function inspectZip(path,workbook){
 return new Promise((resolve,reject)=>{
  yauzl.open(path,{lazyEntries:true,autoClose:true,validateEntrySizes:true},(e,z)=>{
   if(e)return reject(Error('Invalid archive'));
   let bytes=0,count=0;let failed=false;
   const stop=()=>{if(!failed){failed=true;try{z.close()}catch{};reject(Error('Archive exceeds the preview safety limits or has a nested archive'));}};
   z.on('error',stop);z.on('end',()=>{if(!failed)resolve();});
   z.on('entry',entry=>{
    bytes+=entry.uncompressedSize;count++;
    const ext=extname(entry.fileName).toLowerCase();
    if(bytes>25*MB||count>300||(entry.generalPurposeBitFlag&1)||(!workbook&&['.zip','.7z','.xlsx','.xlsm','.ods'].includes(ext)))return stop();
    z.readEntry();
   });z.readEntry();
  });
 });
}
app.post('/api/upload',limiter,async(req,res)=>{
 if(busy)return res.status(429).json({error:'Engine is busy. Retry shortly.'});
 if(sessions.size>=MAX_SESSIONS)return res.status(429).json({error:'Preview session capacity reached. Clear a previous session or retry in 15 minutes.'});
 busy=true;
 let dir,keep=false;
 try{
  dir=await mkdtemp(join(tmpdir(),'smartdata-upload-'));
  const upload=multer({dest:dir,limits:{fileSize:5*MB,files:4,fields:0,parts:5},fileFilter:(_req,file,cb)=>{
   if(!['.csv','.tsv','.xlsx','.xls','.zip'].includes(extname(file.originalname).toLowerCase()))return cb(Error('Use CSV, TSV, Excel or ZIP'));
   cb(null,true);
  }}).array('files',4);
  await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(e):resolve()));
  if(!req.files?.length)throw Error('Select at least one file');
  if(req.files.reduce((n,f)=>n+f.size,0)>12*MB)throw Error('Total upload limit is 12 MB');
  for(const f of req.files){const ext=extname(f.originalname).toLowerCase();if(ext==='.zip'||ext==='.xlsx')await inspectZip(f.path,ext==='.xlsx');}
  const ctx=await ingest(req.files.map(f=>({...f,originalname:basename(f.originalname)})),dir);
  const token=randomBytes(32).toString('hex');sessions.set(token,{ctx,expires:Date.now()+TTL});keep=true;
  return res.json({mode:'upload',token,...metadata(ctx)});
 }catch(e){return res.status(400).json({error:['LIMIT_FILE_SIZE','LIMIT_FILE_COUNT','LIMIT_PART_COUNT'].includes(e.code)?'Upload exceeds the file or size limit':'Could not process upload. Check format, file size and archive contents.'});}
 finally{if(dir&&!keep)await rm(dir,{recursive:true,force:true});busy=false;}
});
app.post('/api/dashboard',async(req,res)=>{
 const current=getContext(req);
 if(!current||!current.ctx)return res.status(404).json({error:'Workspace expired. Reload the demo or upload again.'});
 const {datasetId,options}=req.body||{};
 if(typeof datasetId!=='string'||!options||typeof options!=='object'||Array.isArray(options))return res.status(400).json({error:'Invalid report request'});
 if(!Array.isArray(options.filters)||options.filters.length>8||options.filters.some(f=>!f||f.kind!=='table'||typeof f.tableId!=='string'||typeof f.column!=='string'||typeof f.value!=='string'||f.value.length>500))return res.status(400).json({error:'Invalid filters'});
 const key=current.mode==='demo'?JSON.stringify([datasetId,options]):null;
 if(key&&demoCache.has(key))return res.json(demoCache.get(key));
 if(busy)return res.status(429).json({error:'Engine busy. Try again in a moment.'});
 busy=true;
 try{
  const result=await dashboard(current.ctx,datasetId,options);
  if(key){if(demoCache.size>=50)demoCache.clear();demoCache.set(key,result);}
  res.json(result);
 }catch{res.status(400).json({error:'Report could not be calculated safely. Try another field or clear filters.'});}
 finally{busy=false;}
});
app.delete('/api/workspace',async(req,res)=>{
 if(busy)return res.status(429).json({error:'Engine busy. Try again shortly.'});
 const token=req.get('X-Workspace-Token');if(token)await clear(token);res.json({ok:true});
});
app.use((_req,res)=>res.status(404).json({error:'Not found'}));
app.use((_err,_req,res,_next)=>res.status(400).json({error:'Invalid request'}));
demoCtx=await demo();
const listener=app.listen(Number(process.env.PORT)||8765,host,()=>console.log('SmartData hybrid ready on port',listener.address().port));
async function close(){listener.close();for(const token of sessions.keys())await clear(token);await rm(demoCtx.dir,{recursive:true,force:true});process.exit(0);}
process.on('SIGTERM',close);process.on('SIGINT',close);
