import express from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import {fork} from 'node:child_process';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {mkdtemp,rm,statfs} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const worker=fileURLToPath(new URL('./bulk-pdf-worker.js',import.meta.url));
const TTL=30*60_000,MAX_MS=45*60_000,MAX_UPLOAD=100*1024**2;
const enabled=()=>process.env.BULK_PDF_ENABLED==='true';
const safeTitle=(filename)=>filename.replace(/\.[^.]+$/,'').replace(/[^a-zA-Z0-9 ._-]/g,'_').slice(0,80)||'Full data report';
function same(a,b){const x=Buffer.from(String(a||'')),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export function bulkPdfRouter({reserve=()=>()=>{}}={}){
 const router=express.Router();let current=null;
 const clean=async j=>{clearTimeout(j.timer);await rm(j.dir,{recursive:true,force:true}).catch(()=>{});if(current===j)current=null;};
 const expire=j=>{clearTimeout(j.timer);j.timer=setTimeout(()=>{if(j.downloads){expire(j);return;}void clean(j);},TTL);j.timer.unref?.();};
 const publicState=j=>({id:j.id,status:j.status,stage:j.stage,rows:j.rows||0,totalRows:j.totalRows||null,pages:j.pages||0,result:j.result||null,error:j.error||null});
 router.get('/capability',(_req,res)=>res.json({enabled:enabled(),maxRows:1_000_000,maxBytes:MAX_UPLOAD,formats:['csv','tsv'],maxColumns:32,maxCells:16_000_000}));
 router.post('/jobs',rateLimit({windowMs:60_000,limit:2}),async(req,res)=>{
  if(!enabled())return res.status(503).json({error:'Large PDF processing is not enabled on this server yet.'});
  if(current)return res.status(409).json({error:'The large PDF worker is occupied. Wait for the active job to finish or expire.'});
  const release=reserve();if(!release)return res.status(503).json({error:'Server is processing another job or is low on memory. Retry shortly.'});
  const j={id:randomBytes(16).toString('hex'),token:randomBytes(32).toString('hex'),status:'uploading',stage:'Uploading',rows:0,downloads:0};current=j;
  try{
   j.dir=await mkdtemp(join(tmpdir(),'smartdata-pdf-'));
   const space=await statfs(j.dir);if(Number(space.bavail)*Number(space.bsize)<800*1024**2)throw Error('Insufficient temporary disk space for a large PDF. Try again later.');
   const upload=multer({storage:multer.diskStorage({destination:j.dir,filename:(_r,_f,cb)=>cb(null,'source')}),limits:{fileSize:MAX_UPLOAD,files:1,fields:0,parts:1}});
   await new Promise((resolve,reject)=>{const aborted=()=>reject(Error('Upload interrupted. Retry the original file.'));req.once('aborted',aborted);upload.single('file')(req,res,e=>{req.removeListener('aborted',aborted);e?reject(e):resolve();});});
   if(!req.file)throw Error('Select one CSV or TSV file.');
   const ext=extname(req.file.originalname).toLowerCase();if(!['.csv','.tsv'].includes(ext))throw Error('For the server-assisted converter, save the source as CSV or TSV.');
   j.title=safeTitle(req.file.originalname);j.output=join(j.dir,'report.pdf');j.status='running';j.stage='Validating rows';
   const child=fork(worker,[req.file.path,j.output,ext==='.tsv'?'\t':',',j.title],{execArgv:['--max-old-space-size=256'],stdio:['ignore','ignore','ignore','ipc']});j.child=child;
   j.timer=setTimeout(()=>{j.error='Processing exceeded 45 minutes. Split the source and retry.';child.kill('SIGKILL');},MAX_MS);j.timer.unref?.();
   child.on('message',m=>{if(m.type==='progress'){j.stage=m.stage;j.rows=m.rows;j.pages=m.pages||0;j.totalRows=m.totalRows||null;}else if(m.type==='complete'){j.result=m.result;}else if(m.type==='error'){j.error=m.message;}});
   child.on('error',()=>{j.error='The PDF worker could not start.';});
   child.once('close',async(code)=>{clearTimeout(j.timer);release();j.child=null;await rm(req.file.path,{force:true}).catch(()=>{});if(code===0&&j.result&&!j.cancelled){j.status='complete';j.stage='PDF ready';j.rows=j.result.rows;j.totalRows=j.result.rows;j.pages=j.result.pages;}else{j.status=j.cancelled?'cancelled':'failed';j.stage=j.cancelled?'Cancelled':'Processing failed';j.error=j.error||'The PDF worker stopped before completion. No partial report was published.';await rm(j.output,{force:true}).catch(()=>{});}expire(j);});
   res.status(202).json({...publicState(j),token:j.token});
  }catch(e){release();if(j.dir)await clean(j);else if(current===j)current=null;if(!res.headersSent)res.status(400).json({error:e instanceof multer.MulterError?'File exceeds the upload limit or is not a single CSV/TSV file.':/^(Insufficient temporary disk|Upload interrupted|Select one CSV|For the server-assisted)/.test(e.message||'')?String(e.message).slice(0,240):'The upload could not be accepted. Retry when the server is available.'});}
 });
 function auth(req,res,next){const j=current;if(!j||j.id!==req.params.id||!same(req.get('X-SmartData-Job-Token')||req.body?.token,j.token))return res.status(404).json({error:'Job not found or expired.'});req.pdfJob=j;next();}
 router.get('/jobs/:id',auth,(req,res)=>res.json(publicState(req.pdfJob)));
 router.post('/jobs/:id/cancel',auth,(req,res)=>{const j=req.pdfJob;if(j.child){j.cancelled=true;j.child.kill('SIGKILL');res.json({ok:true});}else if(j.downloads)res.status(409).json({error:'A download is in progress.'});else void clean(j).then(()=>res.json({ok:true}));});
 router.post('/jobs/:id/download',express.urlencoded({extended:false,limit:'1kb'}),auth,(req,res)=>{const j=req.pdfJob;if(j.status!=='complete')return res.status(409).json({error:'The PDF is not ready.'});j.downloads++;expire(j);res.download(j.output,j.title+'.pdf',{headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}},()=>{j.downloads--;expire(j);});});
 return router;
}
