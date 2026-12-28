import {selectReportMeasures,reportDomain} from "./smart-report.js";
import {MAX_WORKSPACE_FILTERS,verifiedGraph,resolveWorkspaceRows,discoverCompositeLinks} from "./cross-filter-engine.js";
import { DuckDBInstance } from "@duckdb/node-api";
import yauzl from "yauzl";
import { readSevenZip } from "./archive-7z.js";
import { parse as csvStream } from "csv-parse";
import { parse as parseCsvHeader } from "csv-parse/sync";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, writeFile, mkdir, unlink, open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const MiB=1024*1024, MAX_EXPANDED=700*MiB, MAX_ENTRY=500*MiB, MAX_TABLES=100, MAX_COLS=250;
const SUPPORTED=new Set(["csv","tsv","txt","parquet","xlsx","xls","xlsm","ods","json","jsonl","zip","7z"]);
const archiveType=format=>format==="zip"||format==="7z";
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
const postal=h=>/(zip|postal)(?:_code)?(?:_prefix)?$/.test(safeKey(h));
const coordinate=h=>/(?:^|_)(lat|lng|lon|latitude|longitude)(?:$|_)/.test(safeKey(h));
const dateField=h=>/(?:^|_)(date|timestamp|datetime|time|created|updated|purchased|approved|delivered)(?:$|_)/.test(safeKey(h));
const candidate=(a,b,h,k)=>{if(postal(h)&&postal(k))return true;const x=entityKey(a,h),y=entityKey(b,k);return !!x&&x===y&&(isId(h)||isId(k)?isId(h)&&isId(k):isLabel(h)&&isLabel(k));};
const normalized=(col)=>"lower(trim(cast("+col+" as varchar)))";
const textValue=col=>"nullif(trim(cast("+col+" as varchar)), '')";
const numeric=col=>"try_cast(regexp_replace(trim(cast("+col+" as varchar)), '[,₹$£% ]', '', 'g') as double)";
const dateEvidence=col=>{const v="trim(cast("+col+" as varchar))",pattern="^[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{4}$",a="try_cast(regexp_extract("+v+", '^(\\d{1,2})[/.-]',1) as integer)",b="try_cast(regexp_extract("+v+", '^\\d{1,2}[/.-](\\d{1,2})[/.-]',1) as integer)",short="regexp_matches("+v+", '"+pattern+"')";return {a,b,short};};
const dateVal=(col,order="dmy")=>{
 const v="trim(cast("+col+" as varchar))",iso="try_cast(substr("+v+",1,10) as date)",dmy="cast(try_strptime("+v+", ['%d/%m/%Y','%d-%m-%Y','%d.%m.%Y']) as date)",mdy="cast(try_strptime("+v+", ['%m/%d/%Y','%m-%d-%Y','%m.%d.%Y']) as date)",yearFirst="cast(try_strptime("+v+", ['%Y/%m/%d','%Y.%m.%d']) as date)";
 const {a,b,short}=dateEvidence(col),local=order==="mixed"?"case when "+a+">12 and "+b+"<=12 then "+dmy+" when "+b+">12 and "+a+"<=12 then "+mdy+" else null end":order==="mdy"?mdy:dmy;
 // Guard locale-like dates before the ISO cast, which may otherwise make ambiguous assumptions.
 return "case when "+short+" then "+local+" else coalesce("+iso+","+yearFirst+") end";
};
async function inferDateOrder(c,table,col){
 if(!col)return "dmy";
 const {a,b,short}=dateEvidence(qi(col)),r=(await query(c,"SELECT count(*) FILTER(WHERE "+short+" AND "+a+">12 AND "+b+" BETWEEN 1 AND 12) dmy, count(*) FILTER(WHERE "+short+" AND "+b+">12 AND "+a+" BETWEEN 1 AND 12) mdy FROM "+table))[0];
 return number(r.dmy)>0&&number(r.mdy)>0?"mixed":number(r.mdy)>0?"mdy":"dmy";
}
const openZip=path=>new Promise((resolve,reject)=>yauzl.open(path,{lazyEntries:true,autoClose:true,validateEntrySizes:true},(err,z)=>err?reject(err):resolve(z)));
async function archive(path,label,dir,budget,handle,depth=0){
 if(depth>2)throw Error("Nested archive depth exceeds 2; split archive");
 if(ext(label)==="7z"){
  await readSevenZip(path,dir,{supported:format=>SUPPORTED.has(format),reserve(size){if(size>MAX_ENTRY||budget.bytes+size>MAX_EXPANDED)throw Error("Expanded archive limit exceeded (700 MB total / 500 MB entry).");if(++budget.entries>MAX_TABLES*2)throw Error("Archive contains too many data entries");budget.bytes+=size;},handle:async(tmp,name,format,actual)=>{if(archiveType(format))await archive(tmp,label+" / "+name,dir,budget,handle,depth+1);else await handle(tmp,label+" / "+name,format,actual);}});
  return;
 }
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
    if(archiveType(ext(name)))await archive(tmp,label+" / "+name,dir,budget,handle,depth+1);else await handle(tmp,label+" / "+name,ext(name),actual);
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
async function sniffCsv(path,format){
 const fh=await open(path,"r");const b=Buffer.alloc(65536),{bytesRead}=await fh.read(b,0,b.length,0);await fh.close();
 const utf16=b[0]===255&&b[1]===254||b[0]===254&&b[1]===255,be=b[0]===254&&b[1]===255;
 let probe=b.subarray(0,bytesRead);if(be){probe=Buffer.from(probe.subarray(0,probe.length-probe.length%2));probe.swap16();}
 const sample=probe.toString(utf16?"utf16le":"utf8"),candidates=[",",";","\t","|"],counts=new Map(candidates.map(k=>[k,0]));let quoted=false;
 for(let i=0;i<sample.length;i++){const ch=sample[i];if(ch==='"'){if(quoted&&sample[i+1]==='"'){i++;continue;}quoted=!quoted;}else if(!quoted){if(ch==="\r"||ch==="\n")break;if(counts.has(ch))counts.set(ch,counts.get(ch)+1);}}
 return {delimiter:format==="tsv"?"\t":candidates.sort((a,b)=>counts.get(b)-counts.get(a))[0],utf16,be};
}
async function csvSource(path,format,compat=false){
 const {delimiter,utf16,be}=await sniffCsv(path,format),enc=utf16?", encoding='utf-16'":"";
 // Bind the first logical CSV record as the schema rather than allowing the auto-sniffer
 // to skip a genuine data row and promote it to a header on wide/large files.
 const fh=await open(path,"r"),buf=Buffer.alloc(262144);let bytesRead=0;
 try{({bytesRead}=await fh.read(buf,0,buf.length,0));}finally{await fh.close();}
 const decoder=new TextDecoder(utf16?(be?"utf-16be":"utf-16le"):"utf-8",{fatal:false});
 const sample=decoder.decode(buf.subarray(0,bytesRead));
 const first=parseCsvHeader(sample,{delimiter,bom:true,to:1,skip_empty_lines:true,max_record_size:262144})[0];
 if(!first?.length||first.length>MAX_COLS)throw Error("Unsupported column count: "+(first?.length||0));
 const used=new Set(),headers=first.map((v,i)=>{const root=String(v??"").trim()||"column_"+(i+1);let h=root,n=1;while(used.has(h.toLowerCase()))h=root+"_"+n++;used.add(h.toLowerCase());return h;});
 const columns="{"+headers.map(h=>qs(h)+": 'VARCHAR'").join(",")+"}";
 const opts="header=true, skip=0, auto_detect=false, columns="+columns+", parallel=false, maximum_line_size=16777216, delim="+qs(delimiter)+", quote="+qs('"')+", escape="+qs('"')+", "+(compat?"null_padding=true, strict_mode=false":"null_padding=false, strict_mode=true")+enc;
 return "read_csv("+qs(path)+", "+opts+")";
}
const resourceError=e=>/out of memory|memory limit|disk space|no space|permission denied|temp directory|exceeds|^table is empty$|^worksheet is empty$|^unsupported column count|limit reached/i.test(String(e?.message||e).split(/\r?\n/,1)[0]);
export function friendlyError(e,format=""){
 const m=String(e?.message||e||"");
 if(/session expired|job expired|not found|server busy|upload batch|select at least|unsupported file|no usable datasets|no usable tables|empty sheet|table is empty|worksheet is empty|analysis table limit|spreadsheet.*limit|expanded zip limit|nested zip depth|zip entries|encrypted zip|exceeds|too many data entries|limit reached|column count/i.test(m)&&!/[\n\r]/.test(m)&&m.length<220&&!/\/tmp\//i.test(m))return m;
 if(/out of memory|memory limit|disk space|no space|temp directory/i.test(m))return "The file exceeds the server's available processing resources. Split it into smaller files and retry.";
 if(/^(csv|tsv|txt)$/.test(format)||/CSV Error|scanner|parallel reader|null_padding|CSV_RECORD|CSV_INVALID|CSV_QUOTE|invalid input.*csv/i.test(m))return "This table could not be read safely after compatibility retries. Check the delimiter, quoted fields and column counts, or export it as UTF-8 CSV. Other readable tables were kept.";
 if(format==="7z"){if(/^The 7z archive could not be read safely|^Unsafe 7z|^7z archive contains|^7z archive exceeds|^Encrypted 7z|^7z extraction exceeded|^7z archive entry could not|^7z output exceeds|^Expanded archive limit exceeded|^Nested archive depth exceeds/i.test(m)&&m.length<240&&!/[\r\n]/.test(m))return m;return "The 7z archive could not be opened safely. Check that it is complete and unencrypted, or convert it to ZIP.";}
 if(format==="zip"||/central directory|end of central|invalid zip|unexpected end of file|invalid signature|unsupported compression/i.test(m))return "The ZIP could not be fully opened. Check that it is a complete, unencrypted ZIP archive; readable tables were kept.";
 if(format==="json"||format==="jsonl")return "This JSON table could not be read. Check its structure and try again.";
 if(format==="parquet")return "This Parquet table could not be read. Export it as CSV and retry.";
 if(/xlsx?|xlsm|ods/.test(format))return "This worksheet could not be read. Check the spreadsheet format or export it as CSV.";
 if(/Supabase|cloud|storage/i.test(m))return "Cloud storage could not be confirmed. Processing may still be available.";
 return "Processing could not finish safely. Please retry or split the file into smaller tables.";
}
async function csvCompatible(c,path,name,format,index,sourceIndex,dir,warnings,onProgress){
 let first;
 try{return await ingest(c,await csvSource(path,format),name,index,sourceIndex);}catch(e){if(resourceError(e))throw e;first=e;}
 onProgress?.("Retrying a CSV with compatibility mode",48);
 // Preserve quoted multiline records; only known-width extra-field records are skipped, with an exact count. Unrecoverable quote errors isolate the table.
 const tmp=join(dir,randomUUID()+".csv");
 try{
  const {delimiter,utf16,be}=await sniffCsv(path,format);
  const decoder=new TextDecoder(utf16?(be?"utf-16be":"utf-16le"):"utf-8",{fatal:true});
  const decode=new Transform({transform(chunk,_enc,cb){try{cb(null,decoder.decode(chunk,{stream:true}));}catch(e){cb(e);}},flush(cb){try{cb(null,decoder.decode());}catch(e){cb(e);}}});
  let width=0,skipped=0,padded=0;
  const serializer=new Transform({writableObjectMode:true,transform(row,_enc,cb){try{
   if(!width)width=row.length;
   if(row.length>width){skipped++;return cb();}
   if(row.length<width)padded++;
   const values=Array.from({length:width},(_,i)=>String(row[i]??""));
   cb(null,values.map(v=>'"'+v.replaceAll('"','""')+'"').join(",")+"\r\n");
  }catch(e){cb(e);}}});
  await pipeline(createReadStream(path),decode,csvStream({bom:true,delimiter,relax_column_count_less:true,relax_column_count_more:true,skip_empty_lines:false,max_record_size:16*MiB}),serializer,createWriteStream(tmp,{mode:0o600,flags:"wx"}));
  const t=await ingest(c,await csvSource(tmp,"csv",false),name,index,sourceIndex);
  warnings.push(name+": imported using CSV compatibility mode. "+padded+" short rows padded; "+skipped+" extra-field rows skipped. Quoted and multiline fields preserved.");t.skippedRows=skipped;return t;
 }catch(e){if(resourceError(e))throw e;throw Error(friendlyError(first,"csv"));}
 finally{await unlink(tmp).catch(()=>{});}
}
async function ingest(c,source,name,tableIndex,sourceIndex){
 const raw="raw_"+tableIndex,table="data_"+tableIndex;
 try{
  await c.run("CREATE TABLE "+raw+" AS SELECT * FROM "+source);
  const ds=await query(c,"DESCRIBE "+raw);
  const headers=ds.map(d=>String(d.column_name));
  if(!headers.length||headers.length>MAX_COLS)throw Error("Unsupported column count: "+headers.length);
  const expr=headers.map(h=>{const q=textValue(qi(h));return (isLabel(h)&&!isId(h)?"case when lower("+q+")='refferal' then 'Referral' else "+q+" end":q)+" AS "+qi(h);});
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
   const x=await keys(a,h),y=await keys(b,k);
   const counts=(await query(c,"SELECT count(*) n,coalesce(sum(a.n),0) matched_a,coalesce(sum(b.n),0) matched_b FROM "+x.k+" a INNER JOIN "+y.k+" b USING(k)"))[0];
   const matches=number(counts.n),matchedRowsA=number(counts.matched_a),matchedRowsB=number(counts.matched_b),unmatchedRowsA=a.fullRowCount-matchedRowsA,unmatchedRowsB=b.fullRowCount-matchedRowsB;
   const coverageA=matches/Math.max(1,x.size),coverageB=matches/Math.max(1,y.size),generic=!semantic(h)||!semantic(k),singleton=matches===1&&x.size===1&&y.size===1&&!generic;
   const geographic=postal(h)&&postal(k);
   // Postal codes are geographic group labels, never person/entity identifiers.
   const qualified=!geographic&&(matches>=2||singleton)&&Math.max(coverageA,coverageB)>=(generic?.8:isId(h)?.5:.6)&&(x.unique||y.unique);
   let joinPreview,previewKind;
   if(matches>0){
    // Preview is bounded and only uses a safe lookup join. Many-to-many pairs show key frequencies instead of multiplying rows.
    if(qualified){
     const leftFields=[h,...a.headers.filter(v=>v!==h&&isLabel(v)&&!isId(v)).slice(0,2)],rightFields=[k,...b.headers.filter(v=>v!==k&&isLabel(v)&&!isId(v)).slice(0,2)];
     const cols=[...leftFields.map(v=>"left("+ "cast(a."+qi(v)+" as varchar),160) AS "+qi("Left · "+v)),...rightFields.map(v=>"left(cast(b."+qi(v)+" as varchar),160) AS "+qi("Right · "+v))];
     try{joinPreview=await query(c,"SELECT "+cols.join(",")+" FROM "+a.table+" a JOIN "+b.table+" b ON "+normalized("a."+qi(h))+"="+normalized("b."+qi(k))+" WHERE "+normalized("a."+qi(h))+"<>'' LIMIT 5");previewKind="joined";}catch{}
    }else if(geographic||(!x.unique&&!y.unique)){joinPreview=await query(c,"SELECT left(a.k,160) AS "+qi("Shared key")+",a.n AS "+qi("Left rows")+",b.n AS "+qi("Right rows")+" FROM "+x.k+" a JOIN "+y.k+" b USING(k) LIMIT 5");previewKind="key-counts";}
   }
   links.push({a:compactMeta(a),b:compactMeta(b),ha:h,hb:k,matches,coverageA,coverageB,matchedRowsA,matchedRowsB,unmatchedRowsA,unmatchedRowsB,totalRowsA:a.fullRowCount,totalRowsB:b.fullRowCount,joinPreview,previewKind,uniqueA:x.unique,uniqueB:y.unique,qualified,aggregateOnly:geographic&&matches>0,reason:qualified?"Matched":geographic&&matches>0?"Shared postal-code values; geographic comparison only, not an identity match. No raw rows are joined.":!matches?"No shared values":!x.unique&&!y.unique?"Many-to-many: review required":matches<2&&!singleton?"Too few shared values":"Low value overlap"});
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
 const seen=new Set([d.id]),queue=[{d,alias:"t0",depth:0}],cols=["t0.*"],joined=[],outHeaders=[...d.headers],used=new Set(d.headers.map(h=>h.toLowerCase())),origins=Object.fromEntries(d.headers.map(h=>[h,{tableId:d.id,column:h}]));
 for(let i=0;i<queue.length;i++){
  const from=queue[i];if(from.depth>=3)continue;
  for(const edge of bySource.get(from.d.id)||[]){
   if(seen.has(edge.target))continue;const target=byId.get(edge.target),alias="t"+queue.length;
   if(!target)continue;const left=normalized(from.alias+"."+qi(edge.from)),right=normalized(alias+"."+qi(edge.to));
   joined.push("LEFT JOIN "+target.table+" "+alias+" ON "+left+"="+right+" AND "+left+"<>''");
   const base=safeKey(semantic(edge.from)||semantic(edge.to)||entity(target)||"related");
   for(const h of target.headers.filter(h=>h!==edge.to&&!isId(h)&&(isLabel(h)||dateField(h)))){
    const hs=safeKey(h);let label=hs===base||hs.startsWith(base+"_")||hs.includes("_"+base+"_")?hs:base+"_"+hs;
    if(!label||used.has(label.toLowerCase()))continue;used.add(label.toLowerCase());outHeaders.push(label);origins[label]={tableId:target.id,column:h};cols.push(alias+"."+qi(h)+" AS "+qi(label));
   }
   seen.add(target.id);queue.push({d:target,alias,depth:from.depth+1});
   if(queue.length>=16)break;
  }
  if(queue.length>=16)break;
 }
 return {sql:"SELECT "+cols.join(",")+" FROM "+d.table+" t0 "+joined.join(" "),headers:outHeaders,origins};
}
const tokenPattern=(h,re)=>re.test(safeKey(h));
const identifier=h=>isId(h)||postal(h)||tokenPattern(h,/(?:^|_)(?:id|ids|code|codes|postalcode|zipcode|postcode|pincode|serial|sku|uuid|guid|ean|upc|isbn|vin|phone|mobile|account_number|card_number|routing_number|identifier|sequence|sequential|index|row_number)(?:_|$)/)||/^(?:customer|product|order|seller|user|employee|account|invoice|transaction|item|record)(?:id|code|number|no)$/.test(safeKey(h));
const coordField=h=>coordinate(h)||tokenPattern(h,/(?:^|_)(?:lat|lng|lon|latitude|longitude|x_coordinate|y_coordinate|coordinates)(?:_|$)/);
const temporal=h=>dateField(h)||tokenPattern(h,/(?:^|_)(?:date|datetime|timestamp|year|month|week|day|dob|birthday)(?:_|$)/)&&!tokenPattern(h,/(?:^|_)(?:duration|count|quantity|days|elapsed|quantity|rate|monthly|yearly|per)(?:_|$)/);
const nonadd=h=>tokenPattern(h,/(?:^|_)(?:rate|ratio|percentage|percent|pct|score|rating|age|installment|installments|length|lenght|width|height|weight|duration|average|avg|mean|median|price|temperature|balance|margin|growth|per|unit_cost|unit_price|distance|speed|days|months|years)(?:_|$)/);
const additive=h=>tokenPattern(h,/(?:^|_)(?:sales|revenue|amount|total|profit|cost|expense|expenses|charge|charges|payment|payments|freight|quantity|qty|units|count|clicks|views|impressions|spend|income|tax|discount|volume|value)(?:_|$)/);
const AGG_LABELS={sum:"Sum",avg:"Average",min:"Minimum",max:"Maximum",count:"Count of non-empty values",distinct:"Distinct non-empty values",rows:"Record count"};
function fieldPolicy(h,numericRatio,dateRatio,zeroRatio,percentRatio){
 const k=identifier(h)||zeroRatio>=.5?"identifier":temporal(h)||dateRatio>=.95?"date":coordField(h)?"coordinate":numericRatio>=.95&&!isLabel(h)?(nonadd(h)||percentRatio>0?"nonadditive":additive(h)?"additive":"numeric"):"text";
 const numeric=["coordinate","nonadditive","additive","numeric"].includes(k);
 const allowed=numeric?(k==="additive"?["sum","avg","min","max","count","distinct"]:["avg","min","max","count","distinct"]):["count","distinct"];
 return {name:h,kind:k,allowed,defaultAggregation:k==="additive"?"sum":numeric?"avg":"count"};
}
async function profile(c,d){
 const headers=d.displayHeaders,terms=[],sampleTerms=[];
 for(let i=0;i<headers.length;i++){
  const q=qi(headers[i]);terms.push("count("+q+") AS p"+i,"count("+numeric(q)+") AS m"+i);
  sampleTerms.push("count("+q+") AS p"+i,"count(*) FILTER (WHERE regexp_matches("+q+",'^[0-9]{4}-[0-9]{2}-[0-9]{2}([ T].*)?$|^[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{4}$')) AS d"+i,"count(*) FILTER (WHERE regexp_matches("+q+",'^0[0-9]+$')) AS z"+i,"count(*) FILTER (WHERE contains("+q+",'%')) AS r"+i);
 }
 const row=(await query(c,"SELECT "+terms.join(",")+" FROM "+d.view))[0]||{};
 const sample=(await query(c,"SELECT "+sampleTerms.join(",")+" FROM (SELECT * FROM "+d.view+" LIMIT 1000) s"))[0]||{};
 const quality=headers.map((h,i)=>({name:h,present:number(row["p"+i]),missing:d.fullRowCount-number(row["p"+i])}));
 const fieldTypes=headers.map((h,i)=>{const n=number(row["p"+i]),s=number(sample["p"+i]);return fieldPolicy(h,n?number(row["m"+i])/n:0,s?number(sample["d"+i])/s:0,s?number(sample["z"+i])/s:0,s?number(sample["r"+i])/s:0)});
 const metrics=fieldTypes.map(f=>f.name);
 const dimensions=fieldTypes.filter(f=>["text","identifier","date"].includes(f.kind)&&!/comment|note|description|address|email/i.test(f.name)).map(f=>f.name);
 const autoDimensions=dimensions.filter(h=>fieldTypes.find(f=>f.name===h)?.kind==="text");
 autoDimensions.sort((a,b)=>Number(isLabel(b))-Number(isLabel(a)));
 const dateFields=fieldTypes.filter(f=>f.kind==="date"&&!/^(year|month|week|day)$/i.test(f.name));
 const dateColumn=dateFields.find(f=>!/cancel|expir|end|birth|dob/i.test(f.name)&&/purchase|transaction|subscription.*(start|date)|order.*(date|created)|join|created|signup|registration/i.test(f.name))?.name||dateFields.find(f=>!/dob|birth/i.test(f.name))?.name||dateFields[0]?.name||"";
 const dateOrders={};
 for(const f of dateFields)dateOrders[f.name]=await inferDateOrder(c,d.view,f.name);
 const dateOrder=dateOrders[dateColumn]||"dmy";
 return {quality,metrics,dimensions,autoDimensions,dateColumn,dateOrder,dateOrders,fieldTypes};
}
async function aggregate(c,d,options={},workspace=null,tables=[d],origins=null){
 const {metrics,dimensions,autoDimensions,quality,fieldTypes}=d.profile;
 const dateColumns=fieldTypes.filter(f=>f.kind==="date"&&!/^(year|month|week|day)$/i.test(f.name)).map(f=>f.name);
 const dateColumn=dateColumns.includes(options.dateColumn)?options.dateColumn:d.profile.dateColumn;
 const dateOrder=d.profile.dateOrders?.[dateColumn]||(dateColumn===d.profile.dateColumn?d.profile.dateOrder:await inferDateOrder(c,d.fullView||d.view,dateColumn));
 const fallback=fieldTypes.find(f=>f.kind==="additive")||fieldTypes.find(f=>["nonadditive","numeric"].includes(f.kind));
 const field=options.metric==="__count"?null:fieldTypes.find(f=>f.name===options.metric)||(options.metric?null:fallback);
 const metric=field?.name||"",isNumeric=!!field&&["coordinate","nonadditive","additive","numeric"].includes(field.kind);
 const aggregation=field?(field.allowed.includes(options.aggregation)?options.aggregation:field.defaultAggregation):"rows";
 const correction=field&&options.aggregation&&options.aggregation!=="auto"&&aggregation!==options.aggregation?"Selected aggregation is not valid for this field. Applied "+AGG_LABELS[aggregation]+".":undefined;
 const value=metric?(isNumeric?numeric(qi(metric)):qi(metric)):"1";
 const expression=aggregation==="rows"?"count(*)":aggregation==="count"?"count("+value+")":aggregation==="distinct"?"count(distinct "+value+")":aggregation==="sum"?"coalesce(sum("+value+"),0)":aggregation+"("+value+")";
 const mode=options.rankMode==="bottom"?"ASC":"DESC",limit=Number(options.rankCount)===20?20:10;
 const grain=["week","month","year","quarter"].includes(options.grain)?options.grain:"all";
 const trendGrain=["week","month","year"].includes(options.trendGrain)?options.trendGrain:"month";
 const where=[],filters=[...(workspace?.filters.length?[workspace.label]:[])];
 if(dateColumn&&grain!=="all"){const days={week:7,month:30,quarter:90,year:365}[grain];const date=dateVal(qi(dateColumn),dateOrder);where.push(date+">=(SELECT max("+date+") FROM "+(d.fullView||d.view)+") - INTERVAL '"+days+" days'");filters.push("Last "+days+" days of available "+dateColumn);}
 if(dateColumn){const date=dateVal(qi(dateColumn),dateOrder);if(/^\d{4}-\d{2}-\d{2}$/.test(String(options.fromDate||""))){where.push(date+">=try_cast("+qs(options.fromDate)+" AS date)");filters.push("From "+options.fromDate);}if(/^\d{4}-\d{2}-\d{2}$/.test(String(options.toDate||""))){where.push(date+"<=try_cast("+qs(options.toDate)+" AS date)");filters.push("Through "+options.toDate);}}
 if(dimensions.includes(options.dimension)&&String(options.dimensionValue||"").trim()){const v=String(options.dimensionValue).trim().slice(0,200);where.push(normalized(qi(options.dimension))+"=lower("+qs(v)+")");filters.push(options.dimension+" = "+v);}
 const search=String(options.search||"").trim().slice(0,100);
 if(search){where.push("("+d.displayHeaders.map(h=>"contains(lower(coalesce(cast("+qi(h)+" as varchar),'')),lower("+qs(search)+"))").join(" OR ")+")");filters.push("Search: "+search);}
 const filter=where.length?" WHERE "+where.join(" AND "):"";
 const scoped=!!filter||!!workspace?.applied;
 const missingTerms=scoped?quality.map((f,i)=>",count(*) FILTER (WHERE "+qi(f.name)+" IS NULL) AS missing_"+i).join(""):"";
 const reportMeasures=selectReportMeasures(fieldTypes,metric);
 const reportTerms=reportMeasures.map((m,i)=>{const v=numeric(qi(m.name));return ","+m.aggregation+"("+v+") AS report_value_"+i+",count("+v+") AS report_valid_"+i+",count(*) FILTER (WHERE "+v+"<0) AS report_negative_"+i;}).join("");
 const total=(await query(c,"SELECT count(*) n,"+expression+" AS total"+missingTerms+reportTerms+(isNumeric?",count("+value+") numeric_count,avg("+value+") mean,min("+value+") min_value,max("+value+") max_value,stddev_pop("+value+") stddev":"")+" FROM "+d.view+filter))[0];
 const scalar=v=>v==null?null:number(v),records=number(total.n);
 const statistics=isNumeric?{count:number(total.numeric_count),mean:scalar(total.mean),min:scalar(total.min_value),max:scalar(total.max_value),stddev:scalar(total.stddev)}:null;
 const scope={filtered:scoped,records,totalRows:d.fullRowCount,filters,rankCount:limit,rankMode:mode==="ASC"?"bottom":"top",trendGrain,...(workspace?{workspace}: {})};
 const aggregationLabel=metric?AGG_LABELS[aggregation]+" · "+metric:AGG_LABELS.rows;
 // A displayed field may come from a verified lookup rather than the active table.
 // Only expose a filter target if the exact original source dimension is known.
 const sourceFor=h=>{
  const origin=origins?.[h]||(d.headers.includes(h)?{tableId:d.id,column:h}:null);
  const source=origin&&tables.find(t=>t.id===origin.tableId);
  return source&&selectableDimension(source,origin.column)?{source,column:origin.column}:null;
 };
 const targetFor=(h,period)=>{
  const origin=sourceFor(h);if(!origin)return null;
  return {tableId:origin.source.id,column:origin.column,period:dimensionKind(origin.source,origin.column)==="date"?period:"month",canonicalizeReferral:dimensionKind(origin.source,origin.column)==="text"};
 };
 const groups=[];
 for(const column of (dimensions.includes(options.dimension)?[options.dimension]:autoDimensions.slice(0,6))){
  const origin=sourceFor(column),target=targetFor(column,trendGrain);
  const groupLabel=origin?dimensionExpression(origin.source,origin.column,trendGrain,qi(column)):displayGroup(qi(column));
  const data=await query(c,"SELECT "+groupLabel+" label,"+expression+" val,count(*) OVER() group_count FROM "+d.view+filter+" GROUP BY 1 HAVING val IS NOT NULL ORDER BY val "+mode+",label LIMIT "+limit);
  groups.push({column,labels:data.map(x=>x.label==null?"(blank)":String(x.label)),values:data.map(x=>number(x.val)),groupCount:number(data[0]?.group_count),aggregationLabel,scopeKind:"ranked",filterTarget:target,selectable:data.map(x=>!!target&&x.label!=null&&String(x.label).length<=500)});
 }
 const ranking=groups.find(g=>/seller|product|customer|category|item|name/i.test(g.column))||groups[0]||{column:"",labels:[],values:[],groupCount:0};
 let trend={labels:[],values:[],groupCount:0,aggregationLabel};
 if(dateColumn){
  const origin=sourceFor(dateColumn),date=dateVal(qi(dateColumn),dateOrder),f=filter?(filter+" AND "):" WHERE ";
  // The displayed trend must use exactly the calendar grouping the target will resolve.
  const target=origin&&dimensionKind(origin.source,origin.column)==="date"&&(!/^(day|month|year|week)$/i.test(origin.column))&&(origin.source.profile.dateOrders?.[origin.column]||origin.source.profile.dateOrder)===dateOrder?targetFor(dateColumn,trendGrain):null;
  const data=await query(c,"SELECT cast(date_trunc("+qs(trendGrain)+","+date+") as varchar) label,"+expression+" val,count(*) OVER() group_count FROM "+d.view+f+date+" IS NOT NULL GROUP BY 1 HAVING val IS NOT NULL ORDER BY 1 DESC LIMIT 24");data.reverse();
  trend={labels:data.map(x=>String(x.label).slice(0,10)),values:data.map(x=>number(x.val)),groupCount:number(data[0]?.group_count),aggregationLabel,filterTarget:target};
 }
 // Additional metrics and rankings share this query's exact filtered view.
 const reportMetrics=reportMeasures.map((m,i)=>({...m,value:scalar(total["report_value_"+i]),valid:number(total["report_valid_"+i]),negative:number(total["report_negative_"+i]),aggregationLabel:AGG_LABELS[m.aggregation]+" · "+m.name}));
 const extraMeasure=reportMetrics.find(m=>m.name!==metric&&m.valid>0);
 let comparisonTrend=null,oppositeRanking=null;
 if(dateColumn&&extraMeasure){
  const date=dateVal(qi(dateColumn),dateOrder),target=trend.filterTarget||null,v=numeric(qi(extraMeasure.name));
  const data=await query(c,"SELECT cast(date_trunc("+qs(trendGrain)+","+date+") as varchar) label,"+extraMeasure.aggregation+"("+v+") val,count(*) OVER() group_count FROM "+d.view+filter+(filter?" AND ":" WHERE ")+date+" IS NOT NULL GROUP BY 1 HAVING val IS NOT NULL ORDER BY 1 DESC LIMIT 24");data.reverse();
  comparisonTrend={column:extraMeasure.name,labels:data.map(x=>String(x.label).slice(0,10)),values:data.map(x=>number(x.val)),groupCount:number(data[0]?.group_count),aggregationLabel:extraMeasure.aggregationLabel,filterTarget:target};
 }
 if(ranking.column&&ranking.groupCount>1){
  const column=ranking.column,origin=sourceFor(column),target=targetFor(column,trendGrain),groupLabel=origin?dimensionExpression(origin.source,origin.column,trendGrain,qi(column)):displayGroup(qi(column));
  const data=await query(c,"SELECT "+groupLabel+" label,"+expression+" val,count(*) OVER() group_count FROM "+d.view+filter+" GROUP BY 1 HAVING val IS NOT NULL ORDER BY val "+(mode==="ASC"?"DESC":"ASC")+",label LIMIT "+limit);
  oppositeRanking={column,labels:data.map(x=>x.label==null?"(blank)":String(x.label)),values:data.map(x=>number(x.val)),groupCount:number(data[0]?.group_count),aggregationLabel,filterTarget:target,selectable:data.map(x=>!!target&&x.label!=null&&String(x.label).length<=500),rankMode:mode==="ASC"?"top":"bottom"};
 }
 const smartReport={domain:reportDomain(fieldTypes),metrics:reportMetrics,comparisonTrend,oppositeRanking};
 let highlight;
 if(options.highlightContext===true){
  const baseline=d.fullView||d.view;
  // Hold local report settings constant; compare full source with the verified workspace selection.
  const compare=async({column,label,expr=expression,whereSql=filter,order=mode,maxRows=100,chartLimit=limit,meta={},temporal=false})=>{
   const orderSQL=temporal?"label DESC":"value "+order+",label";
   const groupSQL=view=>"SELECT "+label+" AS label,"+expr+" AS value,count(*) AS n FROM "+view+whereSql+" GROUP BY 1";
   const data=await query(c,"WITH b AS ("+groupSQL(baseline)+"), s AS ("+groupSQL(d.view)+"), br AS (SELECT *,row_number() OVER (ORDER BY "+orderSQL+") AS r,count(*) OVER() AS groups FROM b), sr AS (SELECT *,row_number() OVER (ORDER BY "+orderSQL+") AS r FROM s) SELECT br.label,br.value baseline_value,sr.value selected_value,coalesce(sr.n,0) matching_rows,br.groups,br.r,sr.r selected_rank FROM br LEFT JOIN sr ON br.label IS NOT DISTINCT FROM sr.label WHERE br.r <= "+maxRows+" OR sr.r <= "+chartLimit+" ORDER BY br.r "+(temporal?"DESC":"ASC"));
   return {column,labels:data.map(x=>x.label==null?"(blank)":String(x.label)),values:data.map(x=>scalar(x.baseline_value)),selectedValues:data.map(x=>scalar(x.selected_value)),matchingRows:data.map(x=>number(x.matching_rows)),chartIndices:data.flatMap((x,i)=>number(x.r)<=chartLimit||(x.selected_rank!=null&&number(x.selected_rank)<=chartLimit)?[i]:[]),groupCount:number(data[0]?.groups),...meta,selectable:data.map(x=>!!meta.filterTarget&&x.label!=null&&String(x.label).length<=500)};
  };
  const compareGroup=(g,order=mode)=>{const column=g.column,origin=sourceFor(column);return compare({column,label:origin?dimensionExpression(origin.source,origin.column,trendGrain,qi(column)):displayGroup(qi(column)),order,meta:{aggregationLabel,filterTarget:targetFor(column,trendGrain),rankMode:order==="ASC"?"bottom":"top"}});};
  const allGroups=[];
  for(const g of groups)allGroups.push(await compareGroup(g));
  const allRanking=allGroups.find(g=>g.column===ranking.column)||allGroups[0]||null;
  const allOpposite=allRanking&&allRanking.groupCount>1?await compareGroup(allRanking,mode==="ASC"?"DESC":"ASC"):null;
  let allTrend=null,allComparison=null;
  if(dateColumn){
   const date=dateVal(qi(dateColumn),dateOrder),whereSql=filter+(filter?" AND ":" WHERE ")+date+" IS NOT NULL",label="substr(cast(date_trunc("+qs(trendGrain)+","+date+") AS VARCHAR),1,10)";
   allTrend=await compare({column:dateColumn,label,whereSql,temporal:true,maxRows:24,chartLimit:24,meta:{aggregationLabel,filterTarget:trend.filterTarget}});
   if(extraMeasure)allComparison=await compare({column:extraMeasure.name,label,whereSql,temporal:true,maxRows:24,chartLimit:24,expr:extraMeasure.aggregation+"("+numeric(qi(extraMeasure.name))+")",meta:{aggregationLabel:extraMeasure.aggregationLabel,filterTarget:trend.filterTarget}});
  }
  const baselineRecords=await count(c,"SELECT count(*) n FROM "+baseline+filter);
  const contextPage=Math.max(0,Math.min(Math.max(0,Math.ceil(baselineRecords/100)-1),Math.floor(Number(options.contextPage)||0)));
  const keys=d.headers.map(qi),orderBy=keys.join(",");
  let marker="__smartdata_matching";while(d.displayHeaders.some(h=>h.toLowerCase()===marker.toLowerCase()))marker+="_";
  const pageQuery="SELECT * FROM "+baseline+filter+" ORDER BY "+orderBy+" LIMIT 100 OFFSET "+contextPage*100;
  const allRows=baseline===d.view?(await query(c,pageQuery)).map(row=>({row,matching:true})):(await query(c,"WITH b AS ("+pageQuery+"), s AS (SELECT "+orderBy+" FROM "+d.view+filter+") SELECT b.*, EXISTS(SELECT 1 FROM s WHERE "+keys.map(k=>"s."+k+" IS NOT DISTINCT FROM b."+k).join(" AND ")+") AS "+qi(marker)+" FROM b ORDER BY "+keys.map(k=>"b."+k).join(","))).map(r=>{const matching=!!r[marker];delete r[marker];return {row:r,matching};});
  highlight={version:1,baselineRecords,groups:allGroups,ranking:allRanking,oppositeRanking:allOpposite,trend:allTrend,comparisonTrend:allComparison,rows:allRows,page:contextPage};
 }
 const previewFilterTargets=Object.fromEntries(d.displayHeaders.flatMap(h=>{const origin=sourceFor(h);return origin&&dimensionKind(origin.source,origin.column)!=="date"?[[h,targetFor(h,"month")]]:[];}));
 const fnum=v=>number(v).toLocaleString("en-IN",{maximumFractionDigits:2});
 const keyInsights=[fnum(records)+" clean records "+(scope.filtered?"match the applicable filters":"are in this dataset")+(scope.filtered?" out of "+fnum(d.fullRowCount)+".":".")];
 if(workspace?.filters.length&&!workspace.applied)keyInsights.push("Workspace filters have no unambiguous verified path to this table; its global scope is unchanged.");
 if(workspace?.applied&&(workspace.evidence?.ambiguous?.length||workspace.evidence?.unreachable?.length))keyInsights.push("Only applicable verified paths were used; other selected sources did not have an unambiguous path to this table.");
 const first=groups.find(g=>g.labels.length);
 if(first){const ranked=mode==="ASC"?"Lowest":"Highest";keyInsights.push(ranked+" "+aggregationLabel+" by "+first.column+": "+first.labels[0]+" ("+fnum(first.values[0])+"). Ranked across "+fnum(first.groupCount)+" groups.");}
 if(trend.values.length>1){const peak=Math.max(...trend.values),at=trend.values.indexOf(peak),last=trend.values.at(-1),prior=trend.values.at(-2);keyInsights.push("Among the "+trend.values.length+" displayed dated periods, "+trend.labels[at]+" peaks at "+fnum(peak)+". Latest period "+trend.labels.at(-1)+": "+fnum(last)+" vs "+fnum(prior)+" previously (change "+fnum(last-prior)+").");}
 const scopedMissing=quality.map((f,i)=>({name:f.name,missing:scoped?number(total["missing_"+i]):f.missing})).sort((a,b)=>b.missing-a.missing);
 if(records&&scopedMissing.length){const m=scopedMissing[0];keyInsights.push(m.missing?m.name+" has the most missing values: "+fnum(m.missing)+" of "+fnum(records)+" matching records ("+fnum(m.missing/records*100)+"%).":"No missing cells in the profiled fields for this scope.");}
 if(statistics&&statistics.count>=5&&statistics.stddev>0&&statistics.mean!=null){const outliers=await count(c,"SELECT count(*) n FROM "+d.view+(filter?filter+" AND ":" WHERE ")+"abs("+value+" - ("+statistics.mean+")) >= "+(3*statistics.stddev));keyInsights.push(fnum(outliers)+" of "+fnum(statistics.count)+" valid "+metric+" values are at least 3 population standard deviations from the filtered mean (screening rule, not proof of an error).");}
 if(keyInsights.length<3&&records){keyInsights.push("Applied calculation: "+aggregationLabel+" = "+(total.total==null?"not available":fnum(total.total))+".");}
 if(!records)keyInsights.push("No data falls within these filters. Clear or widen the selection to compare values.");
 const page=Math.max(0,Math.min(Math.max(0,Math.ceil(records/100)-1),Math.floor(Number(options.page)||0)));
 const preview=await query(c,"SELECT * FROM "+d.view+filter+" LIMIT 100 OFFSET "+page*100);
 return {schemaVersion:25,metric,metrics,fieldTypes,dimensions,dateColumn,dateColumns,dateOrder,quality:scopedMissing.map(f=>({...f,present:records-f.missing})),previewFilterTargets,records,total:scalar(total.total),aggregation,aggregationLabel,correction,scope,statistics,keyInsights,groups,ranking,trend,preview,page,smartReport,...(highlight?{highlight}:{})};
}
const field=(d,h)=>d?.headers.find(x=>safeKey(x)===h);
const has=(d,...hs)=>hs.every(h=>field(d,h));
const ref=(d,h,a)=>field(d,h)?a+"."+qi(field(d,h)):"NULL";
const key=(d,h,a)=>normalized(ref(d,h,a));
const nref=(d,h,a)=>numeric(ref(d,h,a));
const verified=(links,a,b,h,k=h)=>!!(a&&b&&links.some(l=>l.qualified&&((l.a.id===a.id&&l.b.id===b.id&&safeKey(l.ha)===h&&safeKey(l.hb)===k&&l.uniqueB)||(l.b.id===a.id&&l.a.id===b.id&&safeKey(l.hb)===h&&safeKey(l.ha)===k&&l.uniqueA))));
async function buildConnected(c,tables,links){
 // A semantic commerce model is only enabled when the required order and line facts exist and a verified unique order key connects them.
 const orders=tables.find(d=>has(d,"order_id","order_status","customer_id")&&(has(d,"order_purchase_timestamp")||has(d,"order_date")));
 const items=tables.find(d=>has(d,"order_id","product_id","price"));
 if(!verified(links,items,orders,"order_id"))return null;
 const customers=tables.find(d=>d!==orders&&has(d,"customer_id")&&(has(d,"customer_city")||has(d,"customer_unique_id"))&&verified(links,orders,d,"customer_id"));
 const products=tables.find(d=>d!==items&&has(d,"product_id")&&verified(links,items,d,"product_id"));
 const sellers=tables.find(d=>d!==items&&has(d,"seller_id")&&verified(links,items,d,"seller_id"));
 const translation=tables.find(d=>d!==products&&has(d,"product_category_name","product_category_name_english")&&verified(links,products,d,"product_category_name"));
 const payments=tables.find(d=>has(d,"order_id","payment_value")&&verified(links,d,orders,"order_id"));
 const reviews=tables.find(d=>has(d,"order_id","review_score")&&verified(links,d,orders,"order_id"));
 const date=field(orders,"order_purchase_timestamp")?"order_purchase_timestamp":"order_date";
 const orderDate=dateVal(ref(orders,date,"o"));
 const joins=(customers?" LEFT JOIN "+customers.table+" c ON "+key(orders,"customer_id","o")+"="+key(customers,"customer_id","c"):"");
 const user=customers&&field(customers,"customer_unique_id")?ref(customers,"customer_unique_id","c"):ref(orders,"customer_id","o");
 const city=customers?ref(customers,"customer_city","c"):"NULL",state=customers?ref(customers,"customer_state","c"):"NULL";
 const delivery=dateVal(ref(orders,"order_delivered_customer_date","o")),estimated=dateVal(ref(orders,"order_estimated_delivery_date","o"));
 const orderCore="SELECT "+key(orders,"order_id","o")+" order_key,"+orderDate+" order_date,"+ref(orders,"order_status","o")+" order_status,"+user+" customer_key,"+city+" customer_city,"+state+" customer_state,CASE WHEN "+delivery+">="+orderDate+" THEN date_diff('day',"+orderDate+","+delivery+") END delivery_days,CASE WHEN "+delivery+" IS NOT NULL AND "+estimated+" IS NOT NULL THEN CASE WHEN "+delivery+">"+estimated+" THEN 1 ELSE 0 END END late_delivery FROM "+orders.table+" o"+joins;
 await c.run("CREATE TABLE connected_order_core AS "+orderCore);
 let linejoins=" LEFT JOIN connected_order_core o ON "+key(items,"order_id","i")+"=o.order_key";
 if(products)linejoins+=" LEFT JOIN "+products.table+" p ON "+key(items,"product_id","i")+"="+key(products,"product_id","p");
 if(sellers)linejoins+=" LEFT JOIN "+sellers.table+" s ON "+key(items,"seller_id","i")+"="+key(sellers,"seller_id","s");
 if(translation)linejoins+=" LEFT JOIN "+translation.table+" t ON "+key(products,"product_category_name","p")+"="+key(translation,"product_category_name","t");
 const category=translation?"coalesce("+ref(translation,"product_category_name_english","t")+","+ref(products,"product_category_name","p")+")":products?ref(products,"product_category_name","p"):"NULL";
 const productLabel=products&&field(products,"product_name")?ref(products,"product_name","p"):ref(items,"product_id","i");
 const sellerLabel=sellers&&field(sellers,"seller_name")?ref(sellers,"seller_name","s"):ref(items,"seller_id","i");
 await c.run("CREATE TABLE connected_lines AS SELECT "+key(items,"order_id","i")+" order_key,o.order_date,o.order_status,o.customer_key,o.customer_city,o.customer_state,"+ref(items,"product_id","i")+" product_key,"+productLabel+" product_label,"+category+" category,"+ref(items,"seller_id","i")+" seller_key,"+sellerLabel+" seller_label,"+(sellers?ref(sellers,"seller_state","s"):"NULL")+" seller_state,"+nref(items,"price","i")+" item_sales,"+nref(items,"freight_value","i")+" freight FROM "+items.table+" i"+linejoins);
 await c.run("CREATE TABLE connected_item_totals AS SELECT order_key,count(*) item_count,sum(item_sales) item_sales,sum(freight) freight FROM connected_lines GROUP BY 1");
 if(payments){
  await c.run("CREATE TABLE connected_payments AS SELECT "+key(payments,"order_id","p")+" order_key,o.order_date,o.order_status,o.customer_city,o.customer_state,"+ref(payments,"payment_type","p")+" payment_type,"+nref(payments,"payment_value","p")+" payment_value FROM "+payments.table+" p LEFT JOIN connected_order_core o ON "+key(payments,"order_id","p")+"=o.order_key");
  await c.run("CREATE TABLE connected_payment_totals AS SELECT order_key,sum(payment_value) payment_value FROM connected_payments GROUP BY 1");
 }
 if(reviews)await c.run("CREATE TABLE connected_review_totals AS SELECT "+key(reviews,"order_id","r")+" order_key,sum("+nref(reviews,"review_score","r")+") score_sum,count("+nref(reviews,"review_score","r")+") score_count FROM "+reviews.table+" r GROUP BY 1");
 await c.run("CREATE TABLE connected_orders AS SELECT o.*,coalesce(i.item_count,0) item_count,i.item_sales,i.freight,"+(payments?"p.payment_value":"NULL::DOUBLE payment_value")+","+(reviews?"r.score_sum,r.score_count":"NULL::DOUBLE score_sum,NULL::BIGINT score_count")+" FROM connected_order_core o LEFT JOIN connected_item_totals i USING(order_key)"+(payments?" LEFT JOIN connected_payment_totals p USING(order_key)":"")+(reviews?" LEFT JOIN connected_review_totals r USING(order_key)":""));
 const orderCount=await count(c,"SELECT count(*) n FROM connected_orders"),lineCount=await count(c,"SELECT count(*) n FROM connected_lines");
 if(orderCount!==orders.fullRowCount||lineCount!==items.fullRowCount)throw Error("Connected relationship would multiply rows; model was not published");
 const states=(await query(c,"SELECT DISTINCT customer_state v FROM connected_orders WHERE customer_state IS NOT NULL ORDER BY 1 LIMIT 100")).map(x=>String(x.v));
 const statuses=(await query(c,"SELECT DISTINCT order_status v FROM connected_orders WHERE order_status IS NOT NULL ORDER BY 1 LIMIT 100")).map(x=>String(x.v));
 return {kind:"commerce",states,statuses,hasPayments:!!payments,hasReviews:!!reviews,hasCustomers:!!customers,hasFreight:!!field(items,"freight_value"),hasDelivery:!!field(orders,"order_delivered_customer_date"),hasLate:!!field(orders,"order_estimated_delivery_date"),members:[orders,items,customers,products,sellers,payments,reviews,translation].filter(Boolean).map(compactMeta),orderBridge:{hub:compactMeta(orders),factIds:[items,payments,reviews].filter(Boolean).map(t=>t.id)},identity:customers&&field(customers,"customer_unique_id")?"Unique customer ID":"Customer ID"};
}
async function connectedReport(c,m,options={},crossScope=null){
 const grain=["week","month","year","quarter"].includes(options.grain)?options.grain:"all",trend=["week","month","year"].includes(options.trendGrain)?options.trendGrain:"month";
 const clauses=[],days={week:7,month:30,quarter:90,year:365};
 if(crossScope)clauses.push("order_key IN (SELECT "+normalized(qi(crossScope.key))+" FROM "+crossScope.view+")");
 if(grain!=="all")clauses.push("order_date >= (SELECT max(order_date) FROM connected_order_core)-INTERVAL '"+days[grain]+" days'");
 if(m.states.includes(options.state))clauses.push("customer_state="+qs(options.state));
 if(m.statuses.includes(options.status))clauses.push("order_status="+qs(options.status));
 const where=clauses.length?" WHERE "+clauses.join(" AND "):"",and=where?where+" AND ":" WHERE ";
 const r=(await query(c,"SELECT count(*) orders,count(distinct customer_key) customers,coalesce(sum(item_count),0) items,sum(item_sales) sales,sum(freight) freight,sum(payment_value) payments,avg(item_sales) aov,avg(delivery_days) delivery,100*avg(late_delivery) late,sum(score_sum)/nullif(sum(score_count),0) rating,sum(score_count) reviews FROM connected_orders"+where))[0];
 const allOrders=await count(c,"SELECT count(*) n FROM connected_orders");
 const reportScope={filtered:clauses.length>0,records:number(r.orders),totalRows:allOrders,filters:[...(crossScope?[crossScope.label]:[]),...(grain!=="all"?["Last "+days[grain]+" days of available order dates"]:[]),...(m.states.includes(options.state)?["Customer state: "+options.state]:[]),...(m.statuses.includes(options.status)?["Order status: "+options.status]:[])]};
 const scopeLabel=(reportScope.filtered?"Filtered "+reportScope.records+" of "+allOrders:"All "+allOrders)+" connected orders";
 const kpis=[{label:"Orders",value:number(r.orders)},{label:"Item sales",value:number(r.sales)},{label:"Line items",value:number(r.items)},{label:"Customers",value:number(r.customers),note:m.identity},{label:"Avg. item sales per order with items",value:r.aov==null?null:number(r.aov)}];
 if(m.hasFreight)kpis.push({label:"Freight total",value:r.freight==null?null:number(r.freight)});
 if(m.hasPayments)kpis.push({label:"Recorded payments",value:r.payments==null?null:number(r.payments)});
 if(m.hasReviews)kpis.push({label:"Average review score",value:r.rating==null?null:number(r.rating),note:number(r.reviews)+" scored reviews"});
 if(m.hasDelivery)kpis.push({label:"Average delivery days",value:r.delivery==null?null:number(r.delivery)});
 if(m.hasLate)kpis.push({label:"Late deliveries (%)",value:r.late==null?null:number(r.late)});
 const kpiOps={"Orders":"Record count","Item sales":"Sum of item sales","Line items":"Sum of matched line-item counts","Customers":"Distinct customer IDs","Avg. item sales per order with items":"Average of orders with items","Freight total":"Sum of matched freight","Recorded payments":"Sum of recorded payments","Average review score":"Average of scored reviews","Average delivery days":"Average of valid delivered orders","Late deliveries (%)":"Percentage of deliveries with known estimated dates"};
 for(const k of kpis){k.aggregationLabel=kpiOps[k.label]||"Computed metric";k.scope=scopeLabel;}
 const charts=[],limit=Number(options.rankCount)===20?20:10,mode=options.rankMode==="bottom"?"ASC":"DESC";
 const baseClauses=crossScope?clauses.slice(1):clauses;
 const baseAnd=baseClauses.length?" WHERE "+baseClauses.join(" AND ")+" AND ":" WHERE ";
 const comparison=async(column,table,label,measure,suffix,aggregationLabel,isTrend=false)=>{
  if(!crossScope)return undefined;
  const rank=isTrend?"label DESC":"value "+mode+",label",top=isTrend?36:limit,max=isTrend?36:100;
  const sql=w=>"SELECT "+label+" label,"+measure+" value,count(*) n FROM "+table+w+suffix+" GROUP BY 1";
  const rows=await query(c,"WITH b AS ("+sql(baseAnd)+"), s AS ("+sql(and)+"), br AS (SELECT *,row_number() OVER(ORDER BY "+rank+") r,count(*) OVER() groups FROM b), sr AS (SELECT *,row_number() OVER(ORDER BY "+rank+") r FROM s) SELECT br.label,br.value baseline,sr.value selected,coalesce(sr.n,0) matching_rows,br.groups,br.r,sr.r selected_rank FROM br LEFT JOIN sr ON br.label IS NOT DISTINCT FROM sr.label WHERE br.r <= "+max+" OR sr.r <= "+top+" ORDER BY br.r "+(isTrend?"DESC":"ASC"));
  return {column,labels:rows.map(x=>String(x.label)),values:rows.map(x=>x.baseline==null?null:number(x.baseline)),selectedValues:rows.map(x=>x.selected==null?null:number(x.selected)),matchingRows:rows.map(x=>number(x.matching_rows)),chartIndices:rows.flatMap((x,i)=>number(x.r)<=top||(x.selected_rank!=null&&number(x.selected_rank)<=top)?[i]:[]),groupCount:number(rows[0]?.groups),aggregationLabel};
 };
 const chart=async(title,table,col,measure,extra="")=>{
  const grainNote=table==="connected_lines"?"Matched line items":table==="connected_payments"?"Matched payment records":"Connected orders";
  const matched=table==="connected_orders"?"":" AND EXISTS(SELECT 1 FROM connected_order_core o WHERE o.order_key="+table+".order_key)";
  const suffix=col+" IS NOT NULL "+matched+" "+extra,aggregationLabel=measure.startsWith("count")?"Record count":measure.includes("payment")?"Sum of recorded payments":"Sum of item sales";
  const rs=await query(c,"SELECT cast("+col+" AS VARCHAR) label,"+measure+" val,count(*) OVER() group_count FROM "+table+and+suffix+" GROUP BY 1 HAVING val IS NOT NULL ORDER BY val "+mode+",label LIMIT "+limit);
  const highlight=await comparison(col,table,"cast("+col+" AS VARCHAR)",measure,suffix,aggregationLabel);
  if(rs.length||highlight?.labels.length)charts.push({title,filterId:CONNECTED_FILTERS.find(f=>f.title===title)?.id,labels:rs.map(x=>String(x.label)),values:rs.map(x=>number(x.val)),aggregationLabel,scope:scopeLabel+" · "+grainNote+" · non-empty group values · "+(mode==="ASC"?"Bottom ":"Top ")+Math.min(limit,number(rs[0]?.group_count))+" / "+number(rs[0]?.group_count)+" groups",groupCount:number(rs[0]?.group_count),...(highlight?{highlight}:{})});
 };
 const tr=await query(c,"SELECT cast(date_trunc("+qs(trend)+",order_date) AS VARCHAR) label,sum(item_sales) val,count(*) OVER() group_count FROM connected_orders"+and+"order_date IS NOT NULL GROUP BY 1 HAVING val IS NOT NULL ORDER BY 1 DESC LIMIT 36");tr.reverse();const trendHighlight=await comparison("order_date","connected_orders","substr(cast(date_trunc("+qs(trend)+",order_date) AS VARCHAR),1,10)","sum(item_sales)","order_date IS NOT NULL","Sum of item sales per "+trend,true);if(tr.length||trendHighlight?.labels.length)charts.push({title:"Item sales trend",filterId:"trend",labels:tr.map(x=>String(x.label).slice(0,10)),values:tr.map(x=>number(x.val)),trend:true,aggregationLabel:"Sum of item sales per "+trend,scope:scopeLabel+" · dated orders · latest "+tr.length+" / "+number(tr[0]?.group_count)+" periods",...(trendHighlight?{highlight:trendHighlight}:{})});
 await chart("Item sales by product category","connected_lines","category","sum(item_sales)");
 await chart("Item sales by customer state","connected_orders","customer_state","sum(item_sales)");
 await chart("Orders by status","connected_orders","order_status","count(*)");
 await chart("Item sales by seller state","connected_lines","seller_state","sum(item_sales)");
 await chart("Item sales by product","connected_lines","product_label","sum(item_sales)");
 await chart("Item sales by seller","connected_lines","seller_label","sum(item_sales)");
 if(m.hasPayments)await chart("Recorded payments by method","connected_payments","payment_type","sum(payment_value)");
 const insights=[{title:"Grain-safe connection",detail:"Orders, line items, payments and reviews use their own record grain. Totals are aggregated by order before joining; payments are not added to item sales."}];
 if(r.orders>0)insights.push({title:"Basket size",detail:(number(r.items)/number(r.orders)).toFixed(2)+" line items per order across the selected orders."});
 if(m.hasReviews&&r.rating!=null)insights.push({title:"Customer feedback",detail:number(r.rating).toFixed(2)+" average review score from "+number(r.reviews)+" scored reviews."});
 if(r.delivery!=null)insights.push({title:"Delivery",detail:number(r.delivery).toFixed(1)+" days average for valid delivered orders."});
 const fnum=v=>number(v).toLocaleString("en-IN",{maximumFractionDigits:2});
 const keyInsights=[fnum(r.orders)+" of "+fnum(allOrders)+" connected orders are in the selected scope."];
 const top=charts.find(ch=>!ch.trend&&ch.labels.length);if(top)keyInsights.push((mode==="ASC"?"Lowest":"Highest")+" displayed group in "+top.title+": "+top.labels[0]+" ("+fnum(top.values[0])+").");
 if(tr.length>1){const peak=tr.reduce((a,b)=>number(a.val)>=number(b.val)?a:b);keyInsights.push("Among the latest "+tr.length+" displayed periods, "+String(peak.label).slice(0,10)+" has the highest item sales ("+fnum(peak.val)+"); latest period: "+fnum(tr.at(-1).val)+".");}
 if(r.orders>0)keyInsights.push(fnum(number(r.items)/number(r.orders))+" matched line items per selected order.");
 if(m.hasReviews&&r.rating!=null)keyInsights.push("Average review score: "+fnum(r.rating)+" from "+fnum(r.reviews)+" scored reviews.");
 if(!r.orders)keyInsights.push("No matching orders. Adjust the connected filters.");
 return {...m,schemaVersion:25,scope:reportScope,kpis,charts,insights,keyInsights:keyInsights.slice(0,5),filters:{grain,trendGrain:trend,state:m.states.includes(options.state)?options.state:"",status:m.statuses.includes(options.status)?options.status:"",rankCount:limit,rankMode:options.rankMode||"top"},notes:"Amounts are source units, across all selected order statuses. Orders with no matching items do not contribute to item sales. Payments and item sales are shown separately."};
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
     onProgress?.("Validating "+name,25+Math.floor(i/Math.max(1,files.length)*30),"validate");
     if(tables.length>=MAX_TABLES)throw Error("Analysis table limit reached (100)");
     if(["csv","tsv","txt","parquet","json","jsonl"].includes(format)){
      const t=["csv","tsv","txt"].includes(format)?await csvCompatible(c,path,name,format,tableIndex++,i,dir,warnings,onProgress):await ingest(c,format==="parquet"?"read_parquet("+qs(path)+")":"read_json_auto("+qs(path)+")",name,tableIndex++,i);tables.push(t);loaded++;if(t.skippedRows){partial=true;errors.push({fileIndex:i,name,message:t.skippedRows+" malformed extra-field CSV records were skipped; readable rows retained."});}onProgress?.("Cleaned "+name,45+Math.floor(i/Math.max(1,files.length)*15),"clean");return;
     }
     if(size>30*MiB)throw Error("Large Excel worksheet exceeds 30 MB parser safety limit. Convert that worksheet to CSV.");
     const buffer=await readFile(path),sheets=parseOne(name,buffer);
     for(const sheet of sheets){
      const tmp=join(dir,randomUUID()+".jsonl");
      try{if(tables.length>=MAX_TABLES)throw Error("Analysis table limit reached");if(!sheet.rows.length)throw Error("Worksheet is empty");await writeFile(tmp,sheet.rows.map(x=>JSON.stringify(x)).join("\n"),{mode:0o600});
       const t=await ingest(c,"read_json_auto("+qs(tmp)+", format='newline_delimited')",name+(sheet.sheetName?" / "+sheet.sheetName:""),tableIndex++,i);tables.push(t);loaded++;
      }catch(e){partial=true;errors.push({fileIndex:i,name:name+" / "+sheet.sheetName,message:friendlyError(e,format)});}
      finally{await unlink(tmp).catch(()=>{});}
     }
    }catch(e){partial=true;errors.push({fileIndex:i,name,message:friendlyError(e,format)});}
   };
   try{if(archiveType(ext(f.originalname))){onProgress?.("Extracting "+ext(f.originalname).toUpperCase()+" archive "+f.originalname,15+Math.floor(i/Math.max(1,files.length)*15),"extract");await archive(f.path,f.originalname,dir,budget,handle);}else if(SUPPORTED.has(ext(f.originalname)))await handle(f.path,f.originalname,ext(f.originalname),f.size);else throw Error("Unsupported file format. Choose CSV, Excel, JSON, Parquet, ZIP or 7z.");}
   catch(e){partial=true;errors.push({fileIndex:i,name:f.originalname,message:friendlyError(e,ext(f.originalname))});}
   if(!loaded&&!errors.some(e=>e.fileIndex===i))errors.push({fileIndex:i,name:f.originalname,message:"Archive has no supported tables"});
   responseFiles.push({fileIndex:i,name:f.originalname,bytes:f.size,extractedDatasets:loaded,status:loaded?(partial?"partial":"ready"):"failed"});
  }
  if(!tables.length)return {datasets:[],relationships:[],errors,warnings,files:responseFiles,session:null};
  onProgress?.("Matching all cleaned tables on server",65,"match");
  const {links,warning}=await discover(c,tables,onProgress);if(warning)warnings.push(warning);
  let compositeLinks=[];try{compositeLinks=await discoverCompositeLinks(c,tables,links,{qi,normalized,query,isId,postal,safeKey});}catch{warnings.push("Compound-key candidates could not be verified; existing single-key analysis remains available.");}
  let model=null,connected=null;try{onProgress?.("Building connected multi-table business model",72,"match");model=await buildConnected(c,tables,links);if(model){
   connected=await connectedReport(c,model);
   // Only advertise a bridge after the verified commerce model successfully
   // built its independently aggregated order-level facts and report.
   const facts=new Set(model.orderBridge.factIds);
   for(const l of links)if(!l.qualified&&!l.aggregateOnly&&l.matches>0&&!l.uniqueA&&!l.uniqueB&&safeKey(l.ha)==="order_id"&&safeKey(l.hb)==="order_id"&&facts.has(l.a.id)&&facts.has(l.b.id)){
    l.bridgeVia=model.orderBridge.hub;
    l.reason="Connected in Business insights via the verified orders table. Facts are aggregated separately by order ID before combining; direct row joins remain disabled.";
   }
  }}catch(e){warnings.push("A connected business model could not be validated; individual source analysis is still available.");model=null;}
  const datasets=[];
  for(let i=0;i<tables.length;i++){
   const d=tables[i];onProgress?.("Building full-data insights: "+d.name,75+Math.floor(i/tables.length*20),"chart");
   const {sql,headers,origins}=viewSQL(d,tables,links);d.displayHeaders=headers;d.origins=origins;d.view="view_"+i;await c.run("CREATE VIEW "+d.view+" AS "+sql);
   d.profile=await profile(c,d);
  }
  for(const d of tables){
   const headers=d.displayHeaders;
   const analysis=await aggregate(c,d,{},null,tables,d.origins);
   analysis.geoTargets=geoTargetsFor(d,links,new Map(tables.map(t=>[t.id,t])));
   const previewOnly=d.fullRowCount>2500||d.fullRowCount*headers.length>30000;
   const rows=previewOnly?analysis.preview:await query(c,"SELECT * FROM "+d.view);
   datasets.push({id:d.id,name:d.name,headers:d.headers,displayHeaders:headers,rows,input:d.input,blank:d.blank,duplicates:d.duplicates,missing:d.missing,fullRowCount:d.fullRowCount,serverAnalyzed:true,large:previewOnly,analysisJob:{id:jobId,token},serverAnalytics:analysis,sourceIndex:d.sourceIndex});
  }
  if(connected&&datasets.length)datasets[0].connectedReport=connected;
  return {datasets,relationships:links,files:responseFiles,errors,warnings,connectedReport:connected,session:{dbPath,dir,tables,model,links,compositeLinks}};
 }finally{db.close();}
}
// The only SQL identifiers used by commerce chart selections are fixed server-owned definitions.
const CONNECTED_FILTERS=[
 {id:"category",title:"Item sales by product category",table:"connected_lines",column:"category"},
 {id:"customer-state",title:"Item sales by customer state",table:"connected_orders",column:"customer_state"},
 {id:"status",title:"Orders by status",table:"connected_orders",column:"order_status"},
 {id:"seller-state",title:"Item sales by seller state",table:"connected_lines",column:"seller_state"},
 {id:"product",title:"Item sales by product",table:"connected_lines",column:"product_label"},
 {id:"seller",title:"Item sales by seller",table:"connected_lines",column:"seller_label"},
 {id:"payment",title:"Recorded payments by method",table:"connected_payments",column:"payment_type"},
 {id:"trend",title:"Item sales trend",table:"connected_orders",column:"order_date",period:true}
];
const availableDimensions=d=>d.profile.dimensions.filter(h=>d.headers.includes(h));
const selectableDimension=(d,h)=>availableDimensions(d).includes(h);
const dimensionKind=(d,h)=>d.profile.fieldTypes.find(f=>f.name===h)?.kind;
const displayGroup=q=>"case when lower(trim("+q+"))='refferal' then 'Referral' else cast("+q+" as varchar) end";
const dimensionExpression=(d,h,trend,q=qi(h))=>dimensionKind(d,h)==="date"&&!/^(day|month|year|week)$/i.test(h)?"substr(cast(date_trunc("+qs(trend)+","+dateVal(q,d.profile.dateOrders?.[h]||d.profile.dateOrder)+") AS VARCHAR),1,10)":dimensionKind(d,h)==="text"?displayGroup(q):"cast("+q+" as varchar)";
const chooseDimension=(d,wanted)=>selectableDimension(d,wanted)?wanted:d.profile.autoDimensions.find(h=>d.headers.includes(h))||availableDimensions(d).find(h=>dimensionKind(d,h)==="date")||availableDimensions(d)[0]||"";
const geoTargetsFor=(d,links,byId)=>links.filter(l=>l.aggregateOnly&&l.matches&&postal(l.ha)&&postal(l.hb)&&((l.a.id===d.id&&/^geolocation_/.test(safeKey(l.ha)))||(l.b.id===d.id&&/^geolocation_/.test(safeKey(l.hb))))).map(l=>l.a.id===d.id?{id:l.b.id,name:byId.get(l.b.id)?.name,own:l.ha,other:l.hb}:{id:l.a.id,name:byId.get(l.a.id)?.name,own:l.hb,other:l.ha}).filter(l=>l.name&&/^(customer|seller)_/.test(safeKey(l.other)));
// Resolve an entire filter stack in one query scope. Each group is an OR
// of exact values, and different groups are ANDed before propagating joins.
async function resolveWorkspaceScope(c,session,options={}){
 const {tables,model}=session,links=arr(session.links),byId=new Map(tables.map(d=>[d.id,d]));
 const trend=["week","month","year"].includes(options.trendGrain)?options.trendGrain:"month",limit=[5,10,20].includes(Number(options.rankCount))?Number(options.rankCount):10;
 const requested=options.filters===undefined?(options.selection?[options.selection]:[]):options.filters;
 if(!Array.isArray(requested)||requested.length>MAX_WORKSPACE_FILTERS)throw Error("Use up to "+MAX_WORKSPACE_FILTERS+" active workspace filters.");
 const dimensions=options.dimensions&&typeof options.dimensions==="object"?options.dimensions:{};
 const orders=model&&byId.get(model.orderBridge.hub.id),orderKey=orders&&field(orders,"order_id");
 const geoTargets=d=>geoTargetsFor(d,links,byId);
 const groups=new Map(),filters=[];
 for(const selection of requested){
  if(!selection||typeof selection!=="object"||typeof selection.value!=="string"||selection.value.length>500)throw Error("Invalid chart selection.");
  const requestedPeriod=["week","month","year"].includes(selection.period)?selection.period:trend;
  let seed,expr,def,geoTarget,period,baseLabel,normalizedFilter;
  if(selection.kind==="commerce"){
   def=CONNECTED_FILTERS.find(f=>f.id===selection.filterId);
   if(!orders||!def||(def.id==="payment"&&!model.hasPayments))throw Error("No verified order cohort for this selection.");
   period=def.period?requestedPeriod:"month";
   expr=def.period?"substr(cast(date_trunc("+qs(period)+","+qi(def.column)+") AS VARCHAR),1,10)":qi(def.column);
   seed=orders;baseLabel=def.title+(def.period?" ("+period+")":"");
   normalizedFilter={kind:"commerce",filterId:def.id,value:selection.value,period};
  }else if(selection.kind==="table"){
   seed=byId.get(selection.tableId);
   if(!seed||!selectableDimension(seed,selection.column))throw Error("Invalid source table or group field.");
   period=dimensionKind(seed,selection.column)==="date"?requestedPeriod:"month";
   expr=dimensionExpression(seed,selection.column,period);
   if(selection.postalTargetId){const choices=geoTargets(seed).filter(x=>x.id===selection.postalTargetId);if(choices.length!==1)throw Error("Choose a verified, unambiguous customer or seller postal role.");geoTarget=choices[0];}
   baseLabel=seed.name.split(" / ").at(-1)+" · "+selection.column+(geoTarget?" → "+geoTarget.name.split(" / ").at(-1)+" postal cohort":"");
   normalizedFilter={kind:"table",tableId:seed.id,column:selection.column,value:selection.value,period,...(geoTarget?{postalTargetId:geoTarget.id}:{})};
  }else throw Error("Invalid chart selection.");
  const groupKey=JSON.stringify([normalizedFilter.kind,normalizedFilter.tableId||"",normalizedFilter.column||normalizedFilter.filterId,period,normalizedFilter.postalTargetId||""]);
  const g=groups.get(groupKey)||{seed,expr,def,geoTarget,baseLabel,values:[]};
  if(g.values.includes(selection.value))continue;
  g.values.push(selection.value);groups.set(groupKey,g);
  filters.push({...normalizedFilter,label:baseLabel+" = "+selection.value,groupKey});
 }
 const seeds=[],commercePredicates=new Map();
 for(const g of groups.values()){
  const predicate=g.expr+" IN ("+g.values.map(qs).join(",")+")";
  if(g.def){const prior=commercePredicates.get(g.def.table)||[];prior.push(predicate);commercePredicates.set(g.def.table,prior);}else seeds.push({tableId:g.seed.id,predicate});
  if(g.geoTarget){
   seeds.push({tableId:g.geoTarget.id,predicate:normalized(qi(g.geoTarget.other))+" IN (SELECT "+normalized(qi(g.geoTarget.own))+" FROM "+g.seed.table+" WHERE "+predicate+" AND "+qi(g.geoTarget.own)+" IS NOT NULL)"});
  }
 }
 for(const [table,predicates] of commercePredicates)seeds.push({tableId:orders.id,predicate:normalized(qi(orderKey))+" IN (SELECT order_key FROM "+table+" WHERE "+predicates.map(x=>"("+x+")").join(" AND ")+")"});
 const description=[...groups.values()].map(g=>g.baseLabel+" = "+g.values.join(" OR ")).join(" · AND · ");
 const graph=verifiedGraph(tables,links.filter(l=>!postal(l.ha)&&!postal(l.hb)),arr(session.compositeLinks));
 const {scopes,status,evidence}=await resolveWorkspaceRows(c,{tables,graph,seeds,qi,normalized});
 // A verified subset is still partial when another requested filter cannot
 // reach this table. Explicit postal cohorts are covered by their derived
 // target seed (not an inferred identity path back to the geographic table).
 for(const d of tables){
  if(!scopes.has(d.id))continue;
  const applied=new Set(evidence.get(d.id)?.applied||[]);
  if(filters.some(f=>f.kind==="commerce"?!applied.has(orders?.id):!applied.has(f.tableId)&&!(f.postalTargetId&&applied.has(f.postalTargetId))))status.set(d.id,"partial");
 }

 // Geography is a comparison by default, never an inferred identity join.
 // Explicit postal cohort roles above seed only the chosen dimension.
 const geoScopes=new Map();
 if(filters.length){
  for(const d of tables){
   const geographicSource=d.headers.some(h=>/^geolocation_/.test(safeKey(h)));
   if((scopes.has(d.id)&&!geographicSource)||status.get(d.id)==="ambiguous")continue;
   const comparisons=[];
   for(const l of links){
    if(!l.aggregateOnly||!l.matches||!postal(l.ha)||!postal(l.hb))continue;
    const parent=l.a.id===d.id?l.b.id:l.b.id===d.id?l.a.id:null;
    if(!parent||!scopes.has(parent))continue;
    const own=l.a.id===d.id?l.ha:l.hb,other=l.a.id===d.id?l.hb:l.ha;
    if(!d.headers.includes(own)||!byId.get(parent)?.headers.includes(other))continue;
    comparisons.push(normalized("x."+qi(own))+" IN (SELECT "+normalized(qi(other))+" FROM "+scopes.get(parent)+" WHERE "+qi(other)+" IS NOT NULL)");
   }
   if(comparisons.length){
    const view="workspace_geo_"+tables.indexOf(d);
    await c.run("CREATE TEMP VIEW "+view+" AS SELECT x.* FROM "+(scopes.get(d.id)||d.table)+" x WHERE "+comparisons.join(" OR "));
    geoScopes.set(d.id,view);if(!scopes.has(d.id))status.set(d.id,"geography");
   }
  }
 }
 return {tables,model,orders,orderKey,filters,description,scopes,status,evidence,geoScopes,geoTargets,trend,limit,dimensions};
}
function workspaceScopeFor(resolved,d){
 const status=resolved.status.get(d.id)||"all",applied=resolved.scopes.has(d.id)||resolved.geoScopes.has(d.id);
 const evidence=resolved.evidence.get(d.id);
 const reason={all:"All source rows",selected:"Selected groups",linked:"Verified key path",geography:"Postal comparison only",partial:"Partial verified scope",unlinked:"No verified path; unchanged",ambiguous:"Ambiguous path; unchanged"}[status];
 return {status,applied,filters:resolved.filters,evidence,label:reason+(resolved.filters.length?" · "+resolved.description:"")};
}
function orderScope(resolved){
 const {orders,orderKey,scopes,description}=resolved;
 return orders&&scopes.has(orders.id)?{view:scopes.get(orders.id),key:orderKey,label:description+" · whole matching orders"}:null;
}
async function workspaceReport(c,session,options){
 const resolved=await resolveWorkspaceScope(c,session,options);
 const {tables,model,filters,description,scopes,status,evidence,geoScopes,geoTargets,trend,limit,dimensions}=resolved;
 const cards=[],fnum=v=>number(v).toLocaleString("en-IN",{maximumFractionDigits:2});
 for(const d of tables){
  const view=geoScopes.get(d.id)||scopes.get(d.id)||d.table,scope=status.get(d.id)||"all";
  const dimension=chooseDimension(d,dimensions[d.id]),field=d.profile.fieldTypes.find(f=>d.headers.includes(f.name)&&f.kind==="additive")||d.profile.fieldTypes.find(f=>d.headers.includes(f.name)&&["nonadditive","numeric"].includes(f.kind));
  const metric=field?.name||"",operation=field?.defaultAggregation||"rows",expression=field?(operation==="sum"?"coalesce(sum("+numeric(qi(metric))+"),0)":operation+"("+numeric(qi(metric))+")"):"count(*)",aggregationLabel=field?AGG_LABELS[operation]+" · "+metric:"Record count";
  const r=(await query(c,"SELECT count(*) n,"+expression+" val FROM "+view))[0],records=number(r.n),value=r.val==null?null:number(r.val);
  let chart=null;
  if(dimension){
   const expr=dimensionExpression(d,dimension,trend),rs=await query(c,"SELECT "+expr+" label,"+expression+" val,count(*) OVER() groups FROM "+view+" WHERE "+expr+" IS NOT NULL GROUP BY 1 HAVING val IS NOT NULL ORDER BY val DESC,label LIMIT "+limit);
   chart={title:dimension,labels:rs.map(x=>String(x.label).slice(0,500)),values:rs.map(x=>number(x.val)),groupCount:number(rs[0]?.groups),aggregationLabel,trend:dimensionKind(d,dimension)==="date"};
   // Do not advertise a truncated value as an exact filter.
   chart.selectable=rs.map(x=>String(x.label).length<=500);
  }
  const headers=d.headers.slice(0,12),preview=records?await query(c,"SELECT "+headers.map(h=>"left(cast("+qi(h)+" AS varchar),200) AS "+qi(h)).join(",")+" FROM "+view+" LIMIT 5"):[];
  const insight=fnum(records)+" of "+fnum(d.fullRowCount)+" source rows"+(scope==="selected"||scope==="linked"?" match the selection.":scope==="geography"?" overlap selected postal prefixes (comparison only).":scope==="partial"?" match the verified subset; unavailable or ambiguous paths excluded.":scope==="ambiguous"?" shown unfiltered: competing verified paths.":scope==="unlinked"?" shown unfiltered: no verified path.":" are available.")+(chart?.labels.length?" Highest displayed group: "+chart.labels[0]+" ("+fnum(chart.values[0])+").":"");
  cards.push({id:d.id,name:d.name,records,totalRows:d.fullRowCount,value,metric,aggregationLabel,scope,dimension,dimensions:availableDimensions(d),chart,headers,preview,insight,filterCoverage:evidence.get(d.id),geoTargets:geoTargets(d),dateDimensions:availableDimensions(d).filter(h=>dimensionKind(d,h)==="date"),previewSelectable:headers.filter(h=>selectableDimension(d,h)&&dimensionKind(d,h)!=="date")});
 }
 let connected=null;
 if(model){
  const extra=orderScope(resolved);
  connected=await connectedReport(c,model,{trendGrain:trend,rankCount:limit===20?20:10},extra);
  connected.crossScope=filters.length?(extra?"cohort":"independent"):"all";
  connected.workspaceFilters=filters;
  if(resolved.orders)connected.scope.workspace=workspaceScopeFor(resolved,resolved.orders);
 }
 return {schemaVersion:26,filters,selection:filters.at(-1)||null,selectedEntity:filters.at(-1)||null,description,trendGrain:trend,rankCount:limit,cards,connected,compositeRelationships:arr(session.compositeLinks),linkedCount:cards.filter(t=>["selected","linked","partial"].includes(t.scope)).length,comparisonCount:cards.filter(t=>t.scope==="geography").length,unlinkedCount:cards.filter(t=>t.scope==="unlinked"||t.scope==="ambiguous").length};
}
export async function queryLargeAnalytics(session,datasetId,options={}){
 options=options||{};
 const db=await connection(session.dbPath,session.dir);
 try{
  if(datasetId==="__workspace")return await workspaceReport(db.c,session,options);
  // Re-use the same verified semijoin scopes as the workspace cards; do not
  // filter a 100-row preview or join raw many-to-many facts.
  const resolved=await resolveWorkspaceScope(db.c,session,options);
  if(datasetId==="__connected"){
   if(!session.model)throw Error("No verified connected business model");
   const extra=orderScope(resolved),report=await connectedReport(db.c,session.model,options,extra);
   report.crossScope=resolved.filters.length?(extra?"cohort":"independent"):"all";
   report.workspaceFilters=resolved.filters;
   if(resolved.orders)report.scope.workspace=workspaceScopeFor(resolved,resolved.orders);
   return report;
  }
  const d=session.tables.find(t=>t.id===datasetId);if(!d)throw Error("Dataset not found");
  const scoped=resolved.geoScopes.get(d.id)||resolved.scopes.get(d.id),scope=workspaceScopeFor(resolved,d);
  const origins=d.origins||viewSQL(d,session.tables,arr(session.links)).origins;
  if(!scoped)return {...await aggregate(db.c,d,options,scope,session.tables,origins),geoTargets:resolved.geoTargets(d)};
  const scopedD={...d,table:scoped},view=viewSQL(scopedD,session.tables,arr(session.links));
  // Enrich only the surviving base rows using the original unique lookup
  // dimensions. Retain original date reference and full-row denominator.
  await db.c.run("CREATE TEMP VIEW workspace_analytics_view AS "+view.sql);
  return {...await aggregate(db.c,{...d,view:"workspace_analytics_view",fullView:d.view},options,scope,session.tables,view.origins),geoTargets:resolved.geoTargets(d)};
 }finally{db.close();}
}
