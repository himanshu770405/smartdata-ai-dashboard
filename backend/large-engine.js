import { DuckDBInstance } from "@duckdb/node-api";
import yauzl from "yauzl";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, writeFile, mkdir, unlink, open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const MiB=1024*1024, MAX_EXPANDED=700*MiB, MAX_ENTRY=500*MiB, MAX_TABLES=100, MAX_COLS=250;
const SUPPORTED=new Set(["csv","tsv","txt","parquet","xlsx","xls","xlsm","ods","json","jsonl","zip"]);
const ext=s=>s.toLowerCase().split(".").pop();
const qi=s=>'"'+String(s).replaceAll('"','""')+'"';
const qs=s=>"'"+String(s).replaceAll("'","''")+"'";
const number=(v)=>Number.isFinite(Number(v))?Number(v):0;
const arr=v=>Array.isArray(v)?v:[];
const safeKey=s=>String(s).normalize("NFKC").replace(/([a-z0-9])([A-Z])/g,"$1_$2").toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
const aliases={products:"product",item:"product",items:"product",vendors:"seller",vendor:"seller",sellers:"seller",merchant:"seller",merchants:"seller",clients:"customer",client:"customer",buyers:"customer",buyer:"customer",customers:"customer",categories:"category",cat:"category",dept:"department",departments:"department",orders:"order",suppliers:"supplier",stores:"store",regions:"region",employees:"employee",transactions:"transaction",users:"user"};
const toks=s=>safeKey(s).split("_").filter(Boolean).flatMap(t=>/^(product|item|seller|vendor|customer|order|category|supplier|employee|store|region|department|transaction|user|client|buyer|merchant)(id|name|code)$/.test(t)?t.split(/(?=id$|name$|code$)/):[t]);
const semantic=s=>{const t=toks(s).filter(x=>!["id","key","code","uuid","name","title","label","fk","pk","primary","foreign","identifier"].includes(x)).map(x=>aliases[x]||x).join(" ");return /^(unit cost category|unitcost category|unitcostcategory|product category)$/.test(t)?"category":t;};
const isId=s=>toks(s).some(t=>["id","key","code","uuid","sku","identifier","vid","zip","postal"].includes(t));
const isLabel=s=>toks(s).some(t=>["name","title","label","city","state","country","category","description","email","brand","region","type","status","model","address"].includes(t));
const entity=d=>{for(const part of d.name.split(" / ").reverse()){const a=Array.from(new Set(toks(part.replace(/\.[\w]+$/,"")).map(x=>aliases[x]||x).filter(x=>["product","seller","customer","order","category","supplier","employee","store","region","department","transaction","user"].includes(x))));if(a.length===1)return a[0];if(a.length>1)return "";}return "";};
const entityKey=(d,h)=>semantic(h)||entity(d);
const candidate=(a,b,h,k)=>{const x=entityKey(a,h),y=entityKey(b,k);return !!x&&x===y&&(isId(h)||isId(k)?isId(h)&&isId(k):isLabel(h)&&isLabel(k));};
const normalized=(col)=>"lower(trim(cast("+col+" as varchar)))";
const textValue=col=>"nullif(trim(cast("+col+" as varchar)), '')";
const numeric=col=>"try_cast(regexp_replace(trim(cast("+col+" as varchar)), '[,₹$£% ]', '', 'g') as double)";
const dateVal=col=>"coalesce(try_cast(substr(cast("+col+" as varchar),1,10) as date), cast(try_strptime(cast("+col+" as varchar), ['%d/%m/%Y','%d-%m-%Y','%Y/%m/%d']) as date))";
const openZip=path=>new Promise((resolve,reject)=>yauzl.open(path,{lazyEntries:true,autoClose:true,validateEntrySizes:true},(err,z)=>err?reject(err):resolve(z)));
async function archive(path,label,dir,budget,handle,depth=0){
 if(depth>2)throw Error("Nested ZIP depth exceeds 2; split archive");
 const z=await openZip(path);
 await new Promise((resolve,reject)=>{
  let settled=false;const done=e=>{if(settled)return;settled=true;try{z.close()}catch{};e?reject(e):resolve()};
  z.once("error",done);z.once("end",()=>done());
  z.on("entry",async e=>{
   let tmp;
   try{
    const name=e.fileName;
    if(name.endsWith("/")||name.startsWith("__MACOSX/")||!SUPPORTED.has(ext(name))){z.readEntry();return;}
    if((e.generalPurposeBitFlag&1)!==0)throw Error("Encrypted ZIP entry: "+name+"; decrypt it first");
    if(!Number.isSafeInteger(e.uncompressedSize)||e.uncompressedSize>MAX_ENTRY||budget.bytes+e.uncompressedSize>MAX_EXPANDED)throw Error("Expanded ZIP limit exceeded (700 MB total / 500 MB entry): "+name);
    if(++budget.entries>MAX_TABLES*2)throw Error("Archive contains too many data entries");
    budget.bytes+=e.uncompressedSize;tmp=join(dir,randomUUID()+"."+ext(name));
    const stream=await new Promise((ok,bad)=>z.openReadStream(e,(err,s)=>err?bad(err):ok(s)));
    let actual=0;const limit=new Transform({transform(chunk,_enc,cb){actual+=chunk.length;if(actual>e.uncompressedSize||actual>MAX_ENTRY)cb(Error("ZIP output exceeded declared size"));else cb(null,chunk);}});
    await pipeline(stream,limit,createWriteStream(tmp,{mode:0o600,flags:"wx"}));
    if(ext(name)==="zip")await archive(tmp,label+" / "+name,dir,budget,handle,depth+1);else await handle(tmp,label+" / "+name,ext(name),actual);
    await unlink(tmp).catch(()=>{});z.readEntry();
   }catch(err){if(tmp)await unlink(tmp).catch(()=>{});done(err);}
  });z.readEntry();
 });
}
async function connection(dbPath,dir){
 const i=await DuckDBInstance.create(dbPath,{memory_limit:"128MB",threads:"1",temp_directory:join(dir,"spill"),max_temp_directory_size:"1GB",preserve_insertion_order:"false",enable_external_access:"true"});
 const c=await i.connect();
 return {i,c,close(){try{c.closeSync()}finally{i.closeSync()}}};
}
const query=async(c,sql)=>(await c.runAndReadAll(sql)).getRowObjectsJson();
const count=async(c,sql)=>number((await query(c,sql))[0]?.n);
const compactMeta=d=>({id:d.id,name:d.name});
async function csvSource(path,format){
 const fh=await open(path,"r");const b=Buffer.alloc(4);await fh.read(b,0,4,0);await fh.close();const enc=b[0]===0xff&&b[1]===0xfe||b[0]===0xfe&&b[1]===0xff?", encoding='utf-16'":"";
 const opts="header=true, all_varchar=true, auto_detect=true, sample_size=20480, null_padding=true, strict_mode=false, maximum_line_size=16777216"+(format==="tsv"?", delim='\t'":"")+enc;
 return "read_csv("+qs(path)+", "+opts+")";
}
async function ingest(c,source,name,tableIndex,sourceIndex){
 const raw="raw_"+tableIndex,table="data_"+tableIndex;
 try{
  await c.run("CREATE TABLE "+raw+" AS SELECT * FROM "+source);
  const ds=await query(c,"DESCRIBE "+raw);
  const headers=ds.map(d=>String(d.column_name));
  if(!headers.length||headers.length>MAX_COLS)throw Error("Unsupported column count: "+headers.length);
  const expr=headers.map(h=>textValue(qi(h))+" AS "+qi(h));
  const nonblank=headers.map(h=>textValue(qi(h))+" IS NOT NULL").join(" OR ");
  const input=await count(c,"SELECT count(*) n FROM "+raw);
  const nonblankCount=await count(c,"SELECT count(*) n FROM "+raw+" WHERE "+nonblank);
  if(!nonblankCount)throw Error("Table is empty");
  const missing=await count(c,"SELECT coalesce(sum("+headers.map(h=>"(CASE WHEN "+textValue(qi(h))+" IS NULL THEN 1 ELSE 0 END)").join("+")+"),0) n FROM "+raw+" WHERE "+nonblank);
  await c.run("CREATE TABLE "+table+" AS SELECT DISTINCT "+expr.join(",")+" FROM "+raw+" WHERE "+nonblank);
  const fullRowCount=await count(c,"SELECT count(*) n FROM "+table);
  return {id:randomUUID(),name,table,view:table,headers,sourceIndex,input,blank:input-nonblankCount,duplicates:nonblankCount-fullRowCount,missing,fullRowCount};
 }finally{await c.run("DROP TABLE IF EXISTS "+raw).catch(()=>{});}
}
async function discover(c,tables,progress){
 const cache=new Map(),links=[];
 const keys=async(d,h)=>{const id=d.id+":"+h;if(cache.has(id))return cache.get(id);const k="keys_"+cache.size;const x=normalized(qi(h));await c.run("CREATE TEMP TABLE "+k+" AS SELECT "+x+" k,count(*) n FROM "+d.table+" WHERE "+x+" IS NOT NULL AND "+x+"<>'' GROUP BY 1");const stats=(await query(c,"SELECT count(*) n,coalesce(max(n),0) mx FROM "+k))[0];const obj={k,size:number(stats.n),unique:number(stats.mx)<=1};cache.set(id,obj);return obj};
 let tested=0;
 for(let i=0;i<tables.length;i++)for(let j=i+1;j<tables.length;j++){
  const a=tables[i],b=tables[j];
  for(const h of a.headers)for(const k of b.headers){
   if(!candidate(a,b,h,k))continue;
   if(++tested>300)return {links,warning:"Relationship scan safety limit: 300 candidate column pairs. Split the datasets if more links are required."};
   const x=await keys(a,h),y=await keys(b,k),matches=await count(c,"SELECT count(*) n FROM "+x.k+" a INNER JOIN "+y.k+" b USING(k)");
   const coverageA=matches/Math.max(1,x.size),coverageB=matches/Math.max(1,y.size),generic=!semantic(h)||!semantic(k),singleton=matches===1&&x.size===1&&y.size===1&&!generic;
   const qualified=(matches>=2||singleton)&&Math.max(coverageA,coverageB)>=(generic?.8:isId(h)?.5:.6)&&(x.unique||y.unique);
   links.push({a:compactMeta(a),b:compactMeta(b),ha:h,hb:k,matches,coverageA,coverageB,uniqueA:x.unique,uniqueB:y.unique,qualified,reason:qualified?"Matched":!matches?"No shared values":!x.unique&&!y.unique?"Many-to-many: review required":matches<2&&!singleton?"Too few shared values":"Low value overlap"});
  }
  if(tested%20===0)progress?.("Matching dataset relationships",70);
 }
 return {links};
}
function viewSQL(d,tables,links){
 const byId=new Map(tables.map(t=>[t.id,t]));const bySource=new Map();
 for(const l of links.filter(x=>x.qualified).sort((a,b)=>Number(isId(b.ha))-Number(isId(a.ha))||Math.max(b.coverageA,b.coverageB)-Math.max(a.coverageA,a.coverageB)||b.matches-a.matches)){
  const add=(id,target,from,to)=>{const a=bySource.get(id)||[];a.push({target,from,to});bySource.set(id,a)};
  const primary=(id,h)=>{const t=byId.get(id),e=entity(t);return !e||!semantic(h)||semantic(h)===e;};
  if(l.uniqueB&&primary(l.b.id,l.hb))add(l.a.id,l.b.id,l.ha,l.hb);if(l.uniqueA&&primary(l.a.id,l.ha))add(l.b.id,l.a.id,l.hb,l.ha);
 }
 const seen=new Set([d.id]),queue=[{d,alias:"t0",depth:0}],cols=["t0.*"],joined=[],outHeaders=[...d.headers],used=new Set(d.headers.map(h=>h.toLowerCase()));
 for(let i=0;i<queue.length;i++){
  const from=queue[i];if(from.depth>=3)continue;
  for(const edge of bySource.get(from.d.id)||[]){
   if(seen.has(edge.target))continue;const target=byId.get(edge.target),alias="t"+queue.length;
   if(!target)continue;const left=normalized(from.alias+"."+qi(edge.from)),right=normalized(alias+"."+qi(edge.to));
   joined.push("LEFT JOIN "+target.table+" "+alias+" ON "+left+"="+right+" AND "+left+"<>''");
   const base=safeKey(semantic(edge.from)||semantic(edge.to)||entity(target)||"related");
   for(const h of target.headers.filter(h=>h!==edge.to&&!isId(h)&&isLabel(h))){
    const hs=safeKey(h);let label=hs===base||hs.startsWith(base+"_")?hs:base+"_"+hs;
    if(!label||used.has(label.toLowerCase()))continue;used.add(label.toLowerCase());outHeaders.push(label);cols.push(alias+"."+qi(h)+" AS "+qi(label));
   }
   seen.add(target.id);queue.push({d:target,alias,depth:from.depth+1});
   if(queue.length>=16)break;
  }
  if(queue.length>=16)break;
 }
 return {sql:"SELECT "+cols.join(",")+" FROM "+d.table+" t0 "+joined.join(" "),headers:outHeaders};
}
async function profile(c,d){
 const headers=d.displayHeaders;
 const terms=[];
 for(let i=0;i<headers.length;i++){const h=headers[i],q=qi(h);terms.push("count("+q+") AS p"+i);if(!isId(h)&&!/date|time|year|month|day/i.test(h)&&!isLabel(h))terms.push("count("+numeric(q)+") AS m"+i);}
 const row=(await query(c,"SELECT "+terms.join(",")+" FROM "+d.view))[0]||{};
 const quality=headers.map((h,i)=>({name:h,present:number(row["p"+i]),missing:d.fullRowCount-number(row["p"+i])}));
 const metrics=headers.filter((h,i)=>row["m"+i]!=null&&number(row["p"+i])>0&&number(row["m"+i])/number(row["p"+i])>=.95);
 const dimensions=headers.filter(h=>!metrics.includes(h)&&!isId(h)&&!/date|time/i.test(h));
 const preferred=dimensions.filter(h=>isLabel(h));const groups=[...new Set([...preferred,...dimensions])].slice(0,6);
 const dateColumn=headers.find(h=>/date|time|timestamp|created|purchase|approved|delivered/i.test(h))||"";
 return {quality,metrics,dimensions:groups,dateColumn};
}
async function aggregate(c,d,options={}){
 const {metrics,dimensions,dateColumn,quality}=d.profile;
 const metric=metrics.includes(options.metric)?options.metric:metrics.find(h=>/sales|revenue|amount|price|total|profit|value|cost/i.test(h))||metrics[0]||"";
 const value=metric?numeric(qi(metric)):"1";
 const sum=metric?"coalesce(sum("+value+"),0)":"count(*)";
 const mode=options.rankMode==="bottom"?"ASC":"DESC",limit=Number(options.rankCount)===20?20:10;
 const grain=["week","month","year","quarter"].includes(options.grain)?options.grain:"all";
 const trendGrain=["week","month","year"].includes(options.trendGrain)?options.trendGrain:"month";
 const where=[];
 if(dateColumn&&grain!=="all"){const days={week:7,month:30,quarter:90,year:365}[grain];const date=dateVal(qi(dateColumn));where.push(date+">=(SELECT max("+date+") FROM "+d.view+") - INTERVAL '"+days+" days'");}
 const search=String(options.search||"").trim().slice(0,100);
 if(search)where.push("("+d.displayHeaders.map(h=>"contains(lower(coalesce(cast("+qi(h)+" as varchar),'')),lower("+qs(search)+"))").join(" OR ")+")");
 const filter=where.length?" WHERE "+where.join(" AND "):"";
 const total=(await query(c,"SELECT count(*) n,"+sum+" AS total FROM "+d.view+filter))[0];
 const groups=[];
 for(const column of dimensions){const q=qi(column);const data=await query(c,"SELECT coalesce(cast("+q+" as varchar),'(blank)') label,"+sum+" val FROM "+d.view+filter+" GROUP BY 1 ORDER BY val "+mode+",label LIMIT "+limit);groups.push({column,labels:data.map(x=>String(x.label)),values:data.map(x=>number(x.val))});}
 const ranking=groups.find(g=>/seller|product|customer|category|item|name/i.test(g.column))||groups[0]||{column:"",labels:[],values:[]};
 let trend={labels:[],values:[]};
 if(dateColumn){const date=dateVal(qi(dateColumn));const f=filter?(filter+" AND "):" WHERE ";const data=await query(c,"SELECT cast(date_trunc("+qs(trendGrain)+","+date+") as varchar) label,"+sum+" val FROM "+d.view+f+date+" IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 24");data.reverse();trend={labels:data.map(x=>String(x.label).slice(0,10)),values:data.map(x=>number(x.val))};}
 const preview=await query(c,"SELECT * FROM "+d.view+filter+" LIMIT 100");
 return {metric,metrics,dimensions,dateColumn,quality,records:number(total.n),total:number(total.total),groups,ranking,trend,preview};
}
export async function runLargeAnalysis({files,dir,jobId,token,parseOne,onProgress}){
 await mkdir(join(dir,"spill"),{recursive:true});const dbPath=join(dir,"analysis.duckdb"),db=await connection(dbPath,dir);
 const tables=[],errors=[],warnings=[],responseFiles=[],budget={bytes:0,entries:0},c=db.c;
 let tableIndex=0;
 try{
  for(let i=0;i<files.length;i++){
   const f=files[i];let loaded=0,partial=false;
   const handle=async(path,name,format,size)=>{
    try{
     onProgress?.("Reading "+name,10+Math.floor(i/Math.max(1,files.length)*50));
     if(tables.length>=MAX_TABLES)throw Error("Analysis table limit reached (100)");
     if(["csv","tsv","txt","parquet","json","jsonl"].includes(format)){
      const source=format==="parquet"?"read_parquet("+qs(path)+")":format==="json"||format==="jsonl"?"read_json_auto("+qs(path)+")":await csvSource(path,format);
      const t=await ingest(c,source,name,tableIndex++,i);tables.push(t);loaded++;return;
     }
     if(size>30*MiB)throw Error("Large Excel worksheet exceeds 30 MB parser safety limit. Convert that worksheet to CSV.");
     const buffer=await readFile(path),sheets=parseOne(name,buffer);
     for(const sheet of sheets){
      const tmp=join(dir,randomUUID()+".jsonl");
      try{if(tables.length>=MAX_TABLES)throw Error("Analysis table limit reached");if(!sheet.rows.length)throw Error("Worksheet is empty");await writeFile(tmp,sheet.rows.map(x=>JSON.stringify(x)).join("\n"),{mode:0o600});
       const t=await ingest(c,"read_json_auto("+qs(tmp)+", format='newline_delimited')",name+(sheet.sheetName?" / "+sheet.sheetName:""),tableIndex++,i);tables.push(t);loaded++;
      }catch(e){partial=true;errors.push({fileIndex:i,name:name+" / "+sheet.sheetName,message:e.message});}
      finally{await unlink(tmp).catch(()=>{});}
     }
    }catch(e){partial=true;errors.push({fileIndex:i,name,message:String(e.message||e).slice(0,400)});}
   };
   try{if(ext(f.originalname)==="zip")await archive(f.path,f.originalname,dir,budget,handle);else if(SUPPORTED.has(ext(f.originalname)))await handle(f.path,f.originalname,ext(f.originalname),f.size);else throw Error("Unsupported file format");}
   catch(e){partial=true;errors.push({fileIndex:i,name:f.originalname,message:String(e.message||e).slice(0,400)});}
   if(!loaded&&!errors.some(e=>e.fileIndex===i))errors.push({fileIndex:i,name:f.originalname,message:"Archive has no supported tables"});
   responseFiles.push({fileIndex:i,name:f.originalname,bytes:f.size,extractedDatasets:loaded,status:loaded?(partial?"partial":"ready"):"failed"});
  }
  if(!tables.length)return {datasets:[],relationships:[],errors,warnings,files:responseFiles,session:null};
  onProgress?.("Matching all cleaned tables on server",65);
  const {links,warning}=await discover(c,tables,onProgress);if(warning)warnings.push(warning);
  const datasets=[];
  for(let i=0;i<tables.length;i++){
   const d=tables[i];onProgress?.("Building full-data insights: "+d.name,75+Math.floor(i/tables.length*20));
   const {sql,headers}=viewSQL(d,tables,links);d.displayHeaders=headers;d.view="view_"+i;await c.run("CREATE VIEW "+d.view+" AS "+sql);
   d.profile=await profile(c,d);
   const analysis=await aggregate(c,d);
   const previewOnly=d.fullRowCount>2500||d.fullRowCount*headers.length>30000;
   const rows=previewOnly?analysis.preview:await query(c,"SELECT * FROM "+d.view);
   datasets.push({id:d.id,name:d.name,headers:d.headers,displayHeaders:headers,rows,input:d.input,blank:d.blank,duplicates:d.duplicates,missing:d.missing,fullRowCount:d.fullRowCount,serverAnalyzed:true,large:previewOnly,analysisJob:{id:jobId,token},serverAnalytics:analysis,sourceIndex:d.sourceIndex});
  }
  return {datasets,relationships:links,files:responseFiles,errors,warnings,session:{dbPath,dir,tables}};
 }finally{db.close();}
}
export async function queryLargeAnalytics(session,datasetId,options){
 const d=session.tables.find(t=>t.id===datasetId);if(!d)throw Error("Dataset not found");
 const db=await connection(session.dbPath,session.dir);try{return await aggregate(db.c,d,options);}finally{db.close();}
}
