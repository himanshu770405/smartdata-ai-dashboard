// Bounded 7z reader. Never extracts archived paths or invokes a shell.
import { spawn } from "node:child_process";
import { existsSync, createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import { path7z } from "7z-bin";

const MAX_LIST_BYTES=2*1024*1024, MAX_ARCHIVE_TIME=180000;
const limitPrefix=process.platform==="linux"&&existsSync("/usr/bin/prlimit")?"/usr/bin/prlimit":null;
const safeFailure=()=>new Error("The 7z archive could not be read safely. Check that it is complete and unencrypted, or convert it to ZIP.");
function launch(args,dir,timeout){
 const command=limitPrefix||path7z,argv=limitPrefix?["--as=268435456","--cpu=120","--",path7z,...args]:args;
 // The decoder does not need database credentials, bridge tokens or other app environment variables.
 const child=spawn(command,argv,{cwd:dir,env:{PATH:process.env.PATH||"/usr/bin:/bin",LANG:"C.UTF-8",LC_ALL:"C.UTF-8",HOME:dir},stdio:["ignore","pipe","pipe"],windowsHide:true});
 let expired=false;const timer=setTimeout(()=>{expired=true;child.kill("SIGKILL");},Math.max(1,timeout));
 // Consume diagnostics without leaking file paths, system details or content to the UI.
 child.stderr.resume();
 const done=new Promise((ok,bad)=>{
  child.once("error",()=>{clearTimeout(timer);bad(safeFailure());});
  child.once("close",code=>{clearTimeout(timer);if(expired)bad(new Error("7z extraction exceeded the server time limit. Split the archive and retry."));else if(code!==0)bad(safeFailure());else ok();});
 });
 done.catch(()=>{});return {child,done};
}
const common=["-t7z","-bd","-mmt=1","-mmemuse=128m","-sccUTF-8"];
const cleanName=name=>name.length<=1024&&!/[\x00-\x1f\x7f]/.test(name)&&!/^[/\\]|^[a-z]:/i.test(name)&&!name.replace(/\\/g,"/").split("/").some(p=>p===".."||p===".");
async function list(path,dir,timeout){
 const {child,done}=launch(["l","-slt","-ba",...common,"--",resolve(path)],dir,timeout);
 let bytes=0;const chunks=[];
 try{for await(const chunk of child.stdout){bytes+=chunk.length;if(bytes>MAX_LIST_BYTES)throw Error("7z archive entry listing exceeds the server safety limit.");chunks.push(chunk);}await done;}
 catch(e){child.kill("SIGKILL");await done.catch(()=>{});throw e;}
 const blocks=Buffer.concat(chunks).toString("utf8").trim().split(/\r?\n[ \t]*\r?\n/),entries=[],seen=new Set();
 for(const block of blocks){
  if(!block.trim())continue;
  const props=new Map();
  for(const line of block.split(/\r?\n/)){const ix=line.indexOf(" = ");if(ix<1)throw safeFailure();const key=line.slice(0,ix);if(props.has(key))throw safeFailure();props.set(key,line.slice(ix+3));}
  const name=props.get("Path"),attrs=props.get("Attributes")||"";
  if(!name||!cleanName(name))throw Error("Unsafe 7z archive entry name. Repackage the files with ordinary relative names.");
  if(props.get("Folder")==="+"||/^D/i.test(attrs)||name.endsWith("/"))continue;
  if(props.has("Symbolic Link")||props.has("Hard Link")||/\b[lbcps][rwx-]{9}\b/.test(attrs))throw Error("7z archive contains filesystem links or special entries. Repackage regular files only.");
  if(seen.has(name))throw Error("7z archive contains duplicate entry names. Repackage the files first.");
  seen.add(name);
  const size=Number(props.get("Size"));if(!props.has("Size")||!Number.isSafeInteger(size)||size<0)throw safeFailure();
  entries.push({name,size,encrypted:props.get("Encrypted")==="+"});
  if(entries.length>1000)throw Error("7z archive exceeds the server entry safety limit.");
 }
 return entries;
}
/** handle() receives only private, randomly named regular files with verified byte counts. */
export async function readSevenZip(path,dir,{supported,reserve,handle,deadline=Date.now()+MAX_ARCHIVE_TIME}){
 const entries=await list(path,dir,Math.min(20000,deadline-Date.now()));
 for(const e of entries){
  const format=e.name.toLowerCase().split(".").pop();
  if(e.name.startsWith("__MACOSX/")||!supported(format))continue;
  if(e.encrypted)throw Error("Encrypted 7z entry. Decrypt the archive before uploading.");
  reserve(e.size);const tmp=join(dir,randomUUID()+"."+format);
  if(deadline<=Date.now())throw Error("7z extraction exceeded the server time limit. Split the archive and retry.");
  const {child,done}=launch(["x","-so","-spd","-r-",...common,"--",resolve(path),e.name],dir,deadline-Date.now());
  let actual=0;
  const cap=new Transform({transform(chunk,_enc,cb){actual+=chunk.length;if(actual>e.size)cb(Error("7z output exceeds the declared entry size."));else cb(null,chunk);}});
  try{
   await pipeline(child.stdout,cap,createWriteStream(tmp,{mode:0o600,flags:"wx"}));
   await done;
   if(actual!==e.size)throw Error("7z archive entry could not be fully extracted. Verify the archive and retry.");
   await handle(tmp,e.name,format,actual);
  }catch(err){child.kill("SIGKILL");await done.catch(()=>{});throw err;}
  finally{await unlink(tmp).catch(()=>{});}
 }
}
