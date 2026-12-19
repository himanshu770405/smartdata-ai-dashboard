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
const postal=h=>/(zip|postal)(?:_code)?(?:_prefix)?$/.test(safeKey(h));
const coordinate=h=>/(?:^|_)(lat|lng|lon|latitude|longitude)(?:$|_)/.test(safeKey(h));
const dateField=h=>/(?:^|_)(date|timestamp|datetime|time|created|updated|purchased|approved|delivered)(?:$|_)/.test(safeKey(h));
const candidate=(a,b,h,k)=>{if(postal(h)&&postal(k))return true;const x=entityKey(a,h),y=entityKey(b,k);return !!x&&x===y&&(isId(h)||isId(k)?isId(h)&&isId(k):isLabel(h)&&isLabel(k));};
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
 const opts="header=true, all_varchar=true, auto_detect=true, sample_size=20480, null_padding=true, parallel=false, strict_mode=false, maximum_line_size=16777216"+(format==="tsv"?", delim='\t'":"")+enc;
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
   links.push({a:compactMeta(a),b:compactMeta(b),ha:h,hb:k,matches,coverageA,coverageB,uniqueA:x.unique,uniqueB:y.unique,qualified,aggregateOnly:!qualified&&postal(h)&&postal(k)&&matches>0&&Math.max(coverageA,coverageB)>=.5,reason:qualified?"Matched":postal(h)&&postal(k)&&matches>0?"Shared postal keys; aggregate only (never multiply rows)":!matches?"No shared values":!x.unique&&!y.unique?"Many-to-many: review required":matches<2&&!singleton?"Too few shared values":"Low value overlap"});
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
   for(const h of target.headers.filter(h=>h!==edge.to&&!isId(h)&&(isLabel(h)||dateField(h)))){
    const hs=safeKey(h);let label=hs===base||hs.startsWith(base+"_")||hs.includes("_"+base+"_")?hs:base+"_"+hs;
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
 for(let i=0;i<headers.length;i++){const h=headers[i],q=qi(h);terms.push("count("+q+") AS p"+i);if(!isId(h)&&!coordinate(h)&&!/date|time|year|month|day/i.test(h)&&!dateField(h)&&!isLabel(h))terms.push("count("+numeric(q)+") AS m"+i);}
 const row=(await query(c,"SELECT "+terms.join(",")+" FROM "+d.view))[0]||{};
 const quality=headers.map((h,i)=>({name:h,present:number(row["p"+i]),missing:d.fullRowCount-number(row["p"+i])}));
 const metrics=headers.filter((h,i)=>row["m"+i]!=null&&number(row["p"+i])>0&&number(row["m"+i])/number(row["p"+i])>=.95);
 const dimensions=headers.filter(h=>!metrics.includes(h)&&!isId(h)&&!coordinate(h)&&!dateField(h)&&!/comment|note|description|address|email|date|time/i.test(h));
 const preferred=dimensions.filter(h=>isLabel(h));const groups=[...new Set([...preferred,...dimensions])];
 const dateColumn=headers.find(h=>/purchase.*(time|date)|order.*(purchase|created)/i.test(h))||headers.find(h=>dateField(h)||/date|time|timestamp/i.test(h))||"";
 return {quality,metrics,dimensions:groups,dateColumn};
}
async function aggregate(c,d,options={}){
 const {metrics,dimensions,dateColumn,quality}=d.profile;
 const metric=options.metric==="__count"?"":metrics.includes(options.metric)?options.metric:metrics.find(h=>/sales|revenue|amount|price|total|profit|value|cost/i.test(h))||metrics[0]||"";
 const value=metric?numeric(qi(metric)):"1";
 const nonadditive=metric&&/(?:^|_)(rate|ratio|percentage|percent|score|rating|age|installments|length|weight|width|height|duration|average|avg)(?:_|$)/i.test(metric);
 const aggregation=metric&&["sum","avg","min","max","count","distinct"].includes(options.aggregation)?options.aggregation:metric?(nonadditive?"avg":"sum"):"count";
 const sum=aggregation==="count"?"count(*)":aggregation==="distinct"?"count(distinct "+value+")":"coalesce("+aggregation+"("+value+"),0)";
 const mode=options.rankMode==="bottom"?"ASC":"DESC",limit=Number(options.rankCount)===20?20:10;
 const grain=["week","month","year","quarter"].includes(options.grain)?options.grain:"all";
 const trendGrain=["week","month","year"].includes(options.trendGrain)?options.trendGrain:"month";
 const where=[];
 if(dateColumn&&grain!=="all"){const days={week:7,month:30,quarter:90,year:365}[grain];const date=dateVal(qi(dateColumn));where.push(date+">=(SELECT max("+date+") FROM "+d.view+") - INTERVAL '"+days+" days'");}
 if(dateColumn){const date=dateVal(qi(dateColumn));if(/^\d{4}-\d{2}-\d{2}$/.test(String(options.fromDate||"")))where.push(date+">=try_cast("+qs(options.fromDate)+" AS date)");if(/^\d{4}-\d{2}-\d{2}$/.test(String(options.toDate||"")))where.push(date+"<=try_cast("+qs(options.toDate)+" AS date)");}
 if(dimensions.includes(options.dimension)&&String(options.dimensionValue||"").trim())where.push(normalized(qi(options.dimension))+"=lower("+qs(String(options.dimensionValue).trim().slice(0,200))+")");
 const search=String(options.search||"").trim().slice(0,100);
 if(search)where.push("("+d.displayHeaders.map(h=>"contains(lower(coalesce(cast("+qi(h)+" as varchar),'')),lower("+qs(search)+"))").join(" OR ")+")");
 const filter=where.length?" WHERE "+where.join(" AND "):"";
 const total=(await query(c,"SELECT count(*) n,"+sum+" AS total"+(metric?",count("+value+") numeric_count,avg("+value+") mean,min("+value+") min_value,max("+value+") max_value,stddev_pop("+value+") stddev":"")+" FROM "+d.view+filter))[0];
 const statistics=metric?{count:number(total.numeric_count),mean:total.mean==null?null:number(total.mean),min:total.min_value==null?null:number(total.min_value),max:total.max_value==null?null:number(total.max_value),stddev:total.stddev==null?null:number(total.stddev)}:null;
 const groups=[];
 for(const column of (dimensions.includes(options.dimension)?[options.dimension]:dimensions.slice(0,6))){const q=qi(column);const data=await query(c,"SELECT coalesce(cast("+q+" as varchar),'(blank)') label,"+sum+" val FROM "+d.view+filter+" GROUP BY 1 ORDER BY val "+mode+",label LIMIT "+limit);groups.push({column,labels:data.map(x=>String(x.label)),values:data.map(x=>number(x.val))});}
 const ranking=groups.find(g=>/seller|product|customer|category|item|name/i.test(g.column))||groups[0]||{column:"",labels:[],values:[]};
 let trend={labels:[],values:[]};
 if(dateColumn){const date=dateVal(qi(dateColumn));const f=filter?(filter+" AND "):" WHERE ";const data=await query(c,"SELECT cast(date_trunc("+qs(trendGrain)+","+date+") as varchar) label,"+sum+" val FROM "+d.view+f+date+" IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 24");data.reverse();trend={labels:data.map(x=>String(x.label).slice(0,10)),values:data.map(x=>number(x.val))};}
 const page=Math.max(0,Math.min(100000,Math.floor(Number(options.page)||0)));
 const preview=await query(c,"SELECT * FROM "+d.view+filter+" LIMIT 100 OFFSET "+page*100);
 return {metric,metrics,dimensions,dateColumn,quality,records:number(total.n),total:number(total.total),aggregation,statistics,groups,ranking,trend,preview,page};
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
 return {kind:"commerce",states,statuses,hasPayments:!!payments,hasReviews:!!reviews,hasCustomers:!!customers,hasFreight:!!field(items,"freight_value"),hasDelivery:!!field(orders,"order_delivered_customer_date"),hasLate:!!field(orders,"order_estimated_delivery_date"),members:[orders,items,customers,products,sellers,payments,reviews,translation].filter(Boolean).map(compactMeta),identity:customers&&field(customers,"customer_unique_id")?"Unique customer ID":"Customer ID"};
}
async function connectedReport(c,m,options={}){
 const grain=["week","month","year","quarter"].includes(options.grain)?options.grain:"all",trend=["week","month","year"].includes(options.trendGrain)?options.trendGrain:"month";
 const clauses=[],days={week:7,month:30,quarter:90,year:365};
 if(grain!=="all")clauses.push("order_date >= (SELECT max(order_date) FROM connected_order_core)-INTERVAL '"+days[grain]+" days'");
 if(m.states.includes(options.state))clauses.push("customer_state="+qs(options.state));
 if(m.statuses.includes(options.status))clauses.push("order_status="+qs(options.status));
 const where=clauses.length?" WHERE "+clauses.join(" AND "):"",and=where?where+" AND ":" WHERE ";
 const r=(await query(c,"SELECT count(*) orders,count(distinct customer_key) customers,coalesce(sum(item_count),0) items,sum(item_sales) sales,sum(freight) freight,sum(payment_value) payments,avg(item_sales) aov,avg(delivery_days) delivery,100*avg(late_delivery) late,sum(score_sum)/nullif(sum(score_count),0) rating,sum(score_count) reviews FROM connected_orders"+where))[0];
 const kpis=[{label:"Orders",value:number(r.orders)},{label:"Item sales",value:number(r.sales)},{label:"Line items",value:number(r.items)},{label:"Customers",value:number(r.customers),note:m.identity},{label:"Avg. item sales per order with items",value:r.aov==null?null:number(r.aov)}];
 if(m.hasFreight)kpis.push({label:"Freight total",value:r.freight==null?null:number(r.freight)});
 if(m.hasPayments)kpis.push({label:"Recorded payments",value:r.payments==null?null:number(r.payments)});
 if(m.hasReviews)kpis.push({label:"Average review score",value:r.rating==null?null:number(r.rating),note:number(r.reviews)+" scored reviews"});
 if(m.hasDelivery)kpis.push({label:"Average delivery days",value:r.delivery==null?null:number(r.delivery)});
 if(m.hasLate)kpis.push({label:"Late deliveries (%)",value:r.late==null?null:number(r.late)});
 const charts=[],limit=Number(options.rankCount)===20?20:10,mode=options.rankMode==="bottom"?"ASC":"DESC";
 const chart=async(title,table,col,measure,extra="")=>{const rs=await query(c,"SELECT cast("+col+" AS VARCHAR) label,"+measure+" val FROM "+table+and+col+" IS NOT NULL "+extra+" GROUP BY 1 ORDER BY val "+mode+",label LIMIT "+limit);if(rs.length)charts.push({title,labels:rs.map(x=>String(x.label)),values:rs.map(x=>number(x.val))})};
 const tr=await query(c,"SELECT cast(date_trunc("+qs(trend)+",order_date) AS VARCHAR) label,sum(item_sales) val FROM connected_orders"+and+"order_date IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 36");tr.reverse();if(tr.length)charts.push({title:"Item sales trend",labels:tr.map(x=>String(x.label).slice(0,10)),values:tr.map(x=>number(x.val)),trend:true});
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
 return {...m,kpis,charts,insights,filters:{grain,trendGrain:trend,state:options.state||"",status:options.status||"",rankCount:limit,rankMode:options.rankMode||"top"},notes:"Amounts are source units, across all selected order statuses. Orders with no matching items do not contribute to item sales. Payments and item sales are shown separately."};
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
  let model=null,connected=null;try{onProgress?.("Building connected multi-table business model",72);model=await buildConnected(c,tables,links);if(model)connected=await connectedReport(c,model);}catch(e){warnings.push("Connected business model unavailable: "+String(e.message||e).slice(0,180));model=null;}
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
  if(connected&&datasets.length)datasets[0].connectedReport=connected;
  return {datasets,relationships:links,files:responseFiles,errors,warnings,connectedReport:connected,session:{dbPath,dir,tables,model}};
 }finally{db.close();}
}
export async function queryLargeAnalytics(session,datasetId,options){
 if(datasetId==="__connected"){if(!session.model)throw Error("No verified connected business model");const db=await connection(session.dbPath,session.dir);try{return await connectedReport(db.c,session.model,options);}finally{db.close();}}
 const d=session.tables.find(t=>t.id===datasetId);if(!d)throw Error("Dataset not found");
 const db=await connection(session.dbPath,session.dir);try{return await aggregate(db.c,d,options);}finally{db.close();}
}
