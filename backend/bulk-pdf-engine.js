// Streaming PDF conversion: no sampling, no duplicate removal, no full-table arrays.
// First pass validates input and counts true rows; second pass emits one PDF.
import PDFDocument from 'pdfkit';
import {parse} from 'csv-parse';
import {createReadStream,createWriteStream} from 'node:fs';
import {stat,unlink} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const FONT=require.resolve('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff');
const FONT_BOLD=require.resolve('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff');
export const LIMITS={rows:1_000_000,columns:32,cells:16_000_000,inputBytes:100*1024**2,outputBytes:512*1024**2,recordBytes:128*1024,fieldLength:4096,pages:100_000};
const fmt=n=>n.toLocaleString('en-IN');
const empty=s=>!String(s??'').trim();
const fail=s=>{throw Error(s)};
function normalize(record,cols){
 if(record.length>cols)fail('A data row contains more fields than the header. Correct the CSV delimiter or columns.');
 const row=Array.from({length:cols},(_,i)=>String(record[i]??''));
 if(row.some(v=>v.length>LIMITS.fieldLength||v.includes('\uFFFD')||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)))fail('A field is too long or uses unsupported encoding/control characters. Save a UTF-8 CSV with shorter fields.');
 return row;
}
async function* records(path,delimiter){
 const input=createReadStream(path);
 const parser=parse({delimiter,bom:true,relax_column_count_less:true,skip_empty_lines:false,max_record_size:LIMITS.recordBytes});
 input.on('error',e=>parser.destroy(e));
 input.pipe(parser);
 try{for await(const record of parser)yield record;}finally{input.destroy();parser.destroy();}
}
export async function inspectCsv(path,delimiter,onProgress=()=>{}){
 if((await stat(path)).size>LIMITS.inputBytes)fail('File exceeds the 100 MB input limit.');
 let headers=null,seen=0,rows=0,pending=0,missing=[],nonempty=[],lengths=[],unicode=false;
 for await(const record of records(path,delimiter)){
  if(!headers){
   if(record.length>LIMITS.columns)fail('This converter supports up to 32 columns.');
   headers=normalize(record,record.length);unicode=headers.some(v=>/[^\x20-\x7e\r\n\t]/.test(v));missing=headers.map(()=>0);nonempty=headers.map(()=>false);lengths=headers.map(h=>Math.max(6,h.length));continue;
  }
  const row=normalize(record,headers.length);seen++;if(!unicode)unicode=row.some(v=>/[^\x20-\x7e\r\n\t]/.test(v));
  if(seen>LIMITS.rows)fail('More than 1,000,000 data rows, including blank rows. Split the source before exporting.');
  if(seen*headers.length>LIMITS.cells)fail('More than 16 million input cells. Select fewer columns in the source.');
  if(row.every(empty)){pending++;continue;}
  rows=seen;
  for(let i=0;i<row.length;i++){
   missing[i]+=pending+(empty(row[i])?1:0);if(!empty(row[i]))nonempty[i]=true;
   lengths[i]=Math.max(lengths[i],Math.min(40,row[i].length));
  }
  pending=0;
  if(seen%10_000===0){onProgress({stage:'Validating rows',rows:seen});await yieldTurn();}
 }
 if(!headers||!rows)fail('No data rows found. A header and at least one non-empty data row are required.');
 const keep=headers.map((_,i)=>i).filter(i=>!empty(headers[i])||nonempty[i]);
 if(!keep.length)fail('No usable columns found.');
 return {headers:keep.map(i=>headers[i]||'Column '+(i+1)),keep,cols:headers.length,rows,missing:keep.map(i=>missing[i]),lengths:keep.map(i=>lengths[i]),trailing:seen-rows,unicode};
}
const rgb={text:'#111827',muted:'#475569',line:'#cbd5e1',navy:'#18354d',wash:'#eef3f7'};
export async function generateBulkPdf(input,output,{delimiter=',',title='SmartData AI — Full data report',onProgress=()=>{}}={}){
 const data=await inspectCsv(input,delimiter,onProgress);
 const doc=new PDFDocument({size:'A4',layout:data.headers.length>6?'landscape':'portrait',margin:0,bufferPages:false,fontLayoutCache:false,autoFirstPage:false,compress:true,info:{Title:title,Creator:'SmartData AI'}});
 const embed=data.unicode||/[^\x20-\x7e—]/.test(title);
 const bodyFont=embed?FONT:'Helvetica',boldFont=embed?FONT_BOLD:'Helvetica-Bold';
 let bytes=0;
 const bound=new Transform({transform(chunk,_enc,cb){bytes+=chunk.length;if(bytes>LIMITS.outputBytes)return cb(Error('The PDF exceeded the 512 MB output limit. Split the source.'));cb(null,chunk);}});
 const outputStream=createWriteStream(output,{flags:'wx'});
 let streamError=null;
 const complete=pipeline(doc,bound,outputStream).catch(e=>{streamError=e;});
 const cols=data.headers.length,M=29,fs=8,pad=3;
 let W,H,widths=[],xpos=[],y=0,first=1,last=0,page=0,headerHeight=0;
 const cache=new Map();
 function checkText(s){
  if(!embed)return;
  const font=doc.font(bodyFont)._font.font;
  for(const char of s){if(char==='\n'||char==='\r'||char==='\t')continue;const cp=char.codePointAt(0);if(!cache.has(cp))cache.set(cp,font.hasGlyphForCodePoint(cp));if(!cache.get(cp))fail('The bulk PDF font cannot render one or more characters. Use a supported Latin-script CSV or the standard PDF converter.');}
 }
 function cellText(s,header=false){s=String(s??'');checkText(s);return header?s:(empty(s)?'—':s.replace(/\r\n|\r/g,'\n').replace(/\t/g,' '));}
 const text=(s,x,t,w,opts={})=>doc.text(s,x,t,{width:w,lineBreak:false,...opts});
 function heights(values,bold=false){doc.font(bold?boldFont:bodyFont).fontSize(fs);return values.map((s,i)=>{const w=widths[i]-2*pad;return s.includes('\n')||doc.widthOfString(s)>w?doc.heightOfString(s,{width:w,lineGap:0}):doc.currentLineHeight(true);});}
 function drawRow(values,height,header=false,index=0){
  const fill=header?rgb.navy:index%2? '#ffffff':rgb.wash;
  doc.rect(M,y,W-2*M,height).fill(fill);doc.font(header?boldFont:bodyFont).fontSize(fs).fillColor(header?'#ffffff':rgb.text);
  for(let i=0;i<cols;i++){
   const x=xpos[i],w=widths[i];doc.rect(x,y,w,height).lineWidth(.35).strokeColor(rgb.line).stroke();
   const value=values[i],align=header?'left':/^[\s$€£¥₹+\-\d,.%]+$/.test(value)||/\b(id|code|status)\b/i.test(data.headers[i])?'center':'left';
   const wrapped=value.includes('\n')||doc.widthOfString(value)>w-2*pad;
   doc.fillColor(header?'#ffffff':rgb.text).text(value,x+pad,y+pad,{width:w-2*pad,align,lineBreak:wrapped,lineGap:0});
  }
  y+=height;
 }
 function footer(){doc.font(bodyFont).fontSize(8).fillColor(rgb.muted);text(last>=first?'SmartData AI | Rows '+fmt(first)+'–'+fmt(last)+' of '+fmt(data.rows):'SmartData AI | Executive summary',M,H-22,W-2*M-75);text('Page '+fmt(page),W-M-75,H-22,75,{align:'right'});}
 function begin(){
  if(page){footer();}
  if(++page>LIMITS.pages)fail('PDF exceeds the page limit. Split the source.');
  doc.addPage();W=doc.page.width;H=doc.page.height;first=last+1;
  const weights=data.lengths.map(x=>Math.sqrt(x)),sum=weights.reduce((a,b)=>a+b,0);widths=weights.map(w=>(W-2*M)*w/sum);
  xpos=widths.map((_,i)=>M+widths.slice(0,i).reduce((a,b)=>a+b,0));
  doc.font(boldFont).fontSize(15).fillColor(rgb.navy);text(title,M,M,W-2*M,{ellipsis:true});
  doc.font(bodyFont).fontSize(9).fillColor(rgb.muted);text(fmt(data.rows)+' source rows | '+cols+' columns | Full data export',M,M+21,W-2*M);
  y=M+40;
  if(page===1){
   const missing=data.missing.reduce((a,b)=>a+b,0);
   doc.roundedRect(M,y,W-2*M,44,5).fill(rgb.wash);
   doc.font(boldFont).fontSize(11).fillColor(rgb.text);text('Executive summary',M+8,y+7,W-2*M-16);
   doc.font(bodyFont).fontSize(9).fillColor(rgb.muted);text('Rows: '+fmt(data.rows)+' | Missing cells: '+fmt(missing)+' ('+(100*missing/(data.rows*cols)).toFixed(2)+'%) | Trailing blank rows excluded: '+fmt(data.trailing),M+8,y+24,W-2*M-16);y+=53;
  }
  const heads=data.headers.map(h=>cellText(h,true));headerHeight=Math.max(...heights(heads,true))+2*pad;if(headerHeight>H/3)fail('Column headers are too tall to fit a readable PDF. Use shorter headers.');drawRow(heads,headerHeight,true);
 }
 try{
  // Validate title and all header glyphs before rendering.
  checkText(title);begin();
  let skip=true,index=0;
  for await(const record of records(input,delimiter)){
   if(skip){skip=false;continue;}if(index>=data.rows)break;
   const row=normalize(record,data.cols),values=data.keep.map(i=>cellText(row[i]));
   const height=Math.max(...heights(values))+2*pad;
   if(height>H-2*M-80-headerHeight)fail('A row is too tall to fit a complete A4 page. Shorten long fields or use a larger page format.');
   if(y+height>H-35){begin();}
   drawRow(values,height,false,index+1);last=++index;
   if(index%100===0){
    if(streamError)throw streamError;
    while(doc.readableLength>1024*1024&&!streamError)await yieldTurn();
    if(index%2000===0)onProgress({stage:'Generating PDF',rows:index,totalRows:data.rows,pages:page});
    await yieldTurn();
   }
  }
  if(index!==data.rows)fail('Input changed during conversion. Retry the original file.');
  footer();doc.end();await complete;if(streamError)throw streamError;
  return {rows:data.rows,columns:cols,pages:page,bytes,missing:data.missing.reduce((a,b)=>a+b,0),trailing:data.trailing};
 }catch(e){doc.destroy();await complete;await unlink(output).catch(()=>{});throw e;}
}
