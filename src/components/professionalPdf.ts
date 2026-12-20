/**
 * Private, deterministic vector PDF export. All calculations use PDF points
 * and the very same font metrics used for drawing. No browser-print pagination.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import 'regenerator-runtime/runtime.js';
import { pdfColumnKind, pdfDisplayValue, formatPdfMetric, pdfScope, PDF_ROW_LIMIT, PDF_CELL_LIMIT, type QualitySummary, type PdfColumnKind, type Orientation } from './pdfTableExport.ts';

export type PdfOrientation = Orientation | 'auto';
export type PdfDensity = 'compact' | 'standard' | 'comfortable';
export type StatusGroup = {label:string;count:number};
export type ProfessionalPdfInput = {
 title:string;source:string;headers:string[];rows:string[][];firstRow:number;
 matchingRows:number;sourceRows:number;orientation:PdfOrientation;density:PdfDensity;
 summary?:QualitySummary;status?:{header:string;groups:StatusGroup[]};
};
export type PdfPageInfo = {page:number;kind:'summary'|'data'|'quality';group?:number;firstRow?:number;lastRow?:number;rowCount?:number;filledPt:number;availablePt:number};
export type ProfessionalPdfResult={bytes:Uint8Array;orientation:Orientation;groups:number;pages:PdfPageInfo[]};
export type FontPair={regular:Uint8Array;bold:Uint8Array};
type FontRun={font:PDFFont;text:string};
type Style={size:number;bold?:boolean;color?:RGB};
type PreparedRow={cells:string[][];height:number};
type Band={columns:number[];widths:number[];index:boolean;header:PreparedRow;rows:PreparedRow[]};
type Layout={orientation:Orientation;width:number;height:number;bands:Band[];kinds:PdfColumnKind[];metrics:Density};
type Density={font:number;header:number;padX:number;padY:number;line:number};
const PAGE={portrait:[595.28,841.89],landscape:[841.89,595.28]} as const;
const M=28, FOOT=43;
const ink=rgb(0.067,0.094,0.153), muted=rgb(.26,.32,.39), navy=rgb(.10,.22,.33), grid=rgb(.76,.80,.84), stripe=rgb(.95,.96,.97), pale=rgb(.91,.94,.96), white=rgb(1,1,1);
const count=new Intl.NumberFormat('en-IN');
const percent=new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const densityMap:Record<PdfDensity,Density>={compact:{font:7.5,header:7.5,padX:3,padY:3,line:10.2},standard:{font:8.5,header:8,padX:4,padY:4,line:11.6},comfortable:{font:9.5,header:9,padX:5,padY:5,line:13.1}};
const isFixed=(kind:PdfColumnKind)=>kind==='number'||kind==='id';
const fmt=(v:number)=>count.format(v);
const clean=(s:string)=>s.replace(/\r\n?/g,'\n').replace(/\t/g,'    ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
const style=(size:number,bold=false,color=ink):Style=>({size,bold,color});
const graphemes=(s:string):string[]=>{
 const Segmenter=(Intl as unknown as {Segmenter?:new (lang:string,opts:{granularity:'grapheme'})=>{segment:(value:string)=>Iterable<{segment:string}>}}).Segmenter;
 if(Segmenter)return Array.from(new Segmenter('en',{granularity:'grapheme'}).segment(s),x=>x.segment);
 return Array.from(s);
};

export {pdfStatusDistribution} from './pdfTableExport.ts';

// Standard PDF fonts keep Latin data searchable. Bundled Noto subsets cover
// extra characters; unsupported glyphs fail closed (HTML/CSV stay available).
class FontBook{
 private cache=new Map<string,number>();
 private coverage=new Map<PDFFont,Set<number>>();
 private regular:PDFFont[]; private bold:PDFFont[];
 constructor(regular:PDFFont[],bold:PDFFont[]){this.regular=regular;this.bold=bold;}
 private has(font:PDFFont,char:string){
  let set=this.coverage.get(font);if(!set){set=new Set(font.getCharacterSet());this.coverage.set(font,set);}
  return set.has(char.codePointAt(0)!);
 }
 runs(s:string,bold=false):FontRun[]{
  const fonts=bold?this.bold:this.regular;
  if(!s)return [];
  // Prefer a single font for the entire line, preserving shaped text runs.
  const whole=fonts.find(f=>Array.from(s).every(c=>this.has(f,c)));
  if(whole)return [{font:whole,text:s}];
  const output:FontRun[]=[];
  for(const g of graphemes(s)){
   const f=fonts.find(font=>Array.from(g).every(c=>this.has(font,c)));
   if(!f)throw Error('Direct PDF cannot safely render a character in this report (U+'+(g.codePointAt(0)??0).toString(16).toUpperCase()+'). Use Print / HTML export so the source text stays intact.');
   const last=output[output.length-1];if(last?.font===f)last.text+=g;else output.push({font:f,text:g});
  }
  return output;
 }
 width(s:string,st:Style){
  const key=(st.bold?'b':'r')+st.size+':'+s, cached=this.cache.get(key);
  if(cached!==undefined)return cached;
  const n=this.runs(s,st.bold).reduce((a,r)=>a+r.font.widthOfTextAtSize(r.text,st.size),0);
  if(this.cache.size<80000)this.cache.set(key,n);
  return n;
 }
 // Whitespace wrapping is measured with the same shapes used by draw().
 wrap(value:string,available:number,st:Style,nowrap=false):string[]{
  const text=clean(value);
  if(nowrap&&!text.includes('\n')){
   if(this.width(text,st)>available+.05)throw Error('A numeric value or ID is too wide for this page. Choose Landscape or a smaller column selection.');
   return [text];
  }
  const out:string[]=[];
  for(const paragraph of text.split('\n')){
   if(!paragraph){out.push('');continue;}
   let line='';
   for(const word of paragraph.match(/\S+\s*|\s+/gu)??[]){
    const next=line+word;
    if(this.width(next.trimEnd(),st)<=available){line=next;continue;}
    if(line.trim()){out.push(line.trimEnd());line='';}
    if(this.width(word.trimEnd(),st)<=available){line=word.trimStart();continue;}
    // Only split an overlong word, at grapheme boundaries; never discard it.
    for(const g of graphemes(word)){
     if(this.width(g,st)>available+.05)throw Error('A character is wider than its PDF column. Choose Landscape or fewer columns.');
     if(line&&this.width(line+g,st)>available){out.push(line);line='';}
     line+=g;
    }
   }
   out.push(line.trimEnd());
  }
  return out.length?out:[''];
 }
}

function fitWidths(sizes:{min:number;pref:number}[],available:number){
 const min=sizes.reduce((a,s)=>a+s.min,0),pref=sizes.reduce((a,s)=>a+s.pref,0);
 if(min>available+.001)throw Error('Selected columns cannot fit safely at the chosen page size.');
 const extra=available-min,flex=pref-min,used=Math.min(flex,extra),rest=extra-used;
 const result=sizes.map(s=>s.min+(flex?used*(s.pref-s.min)/flex:0)+(pref?rest*s.pref/pref:0));
 result[result.length-1]+=available-result.reduce((a,b)=>a+b,0);
 return result;
}
function prepareRow(values:string[],widths:number[],kinds:PdfColumnKind[],book:FontBook,d:Density,header=false):PreparedRow{
 const st=style(header?d.header:d.font,header);
 const cells=values.map((v,i)=>book.wrap(v,widths[i]-2*d.padX,st,!header&&isFixed(kinds[i])&&!v.includes('\n')));
 return {cells,height:Math.max(1,...cells.map(c=>c.length))*d.line+2*d.padY+.4};
}
function design(input:ProfessionalPdfInput,orientation:Orientation,book:FontBook):Layout{
 const [width,height]=PAGE[orientation],available=width-2*M,d=densityMap[input.density],body=style(d.font),head=style(d.header,true);
 const kinds=input.headers.map((h,i)=>pdfColumnKind(h,input.rows,i));
 const values=input.rows.map(r=>input.headers.map((h,i)=>pdfDisplayValue(h,r[i]??'',kinds[i])));
 // Allocate by actual cell/header widths, not character count or column count.
 const sizes=input.headers.map((h,i)=>{
  const k=kinds[i],fixed=isFixed(k);
  const headerWidth=book.width(clean(h).replace(/\n/g,' '),head)+2*d.padX;
  let min=Math.max(fixed?24:k==='status'?34:39,Math.min(headerWidth,36)),pref=Math.max(min,Math.min(headerWidth,100));
  for(const r of values){
   const v=clean(r[i]);
   const w=Math.max(0,...v.split('\n').map(t=>book.width(t,body)))+2*d.padX+.4;
   if(fixed)min=Math.max(min,w);
   else pref=Math.max(pref,Math.min(w,k==='status'?64:128));
  }
  return {min,pref:Math.max(min,pref)};
 });
 const groups:number[][]=[];
 if(sizes.reduce((s,v)=>s+v.min,0)<=available){groups.push(sizes.map((_,i)=>i));}
 else{
  let current:number[]=[],used=0;
  const limit=available-30;
  for(const [i,size] of sizes.entries()){
   if(size.min>limit)throw Error('A selected ID or numeric column is too wide for A4. Choose Landscape, omit that column from the PDF, or export CSV.');
   if(current.length&&used+size.min>limit){groups.push(current);current=[];used=0;}
   current.push(i);used+=size.min;
  }
  if(current.length)groups.push(current);
 }
 const index=groups.length>1;
 const bands=groups.map(columns=>{
  const widths=fitWidths([...(index?[{min:30,pref:30}]:[]),...columns.map(i=>sizes[i])],available);
  const colKinds:PdfColumnKind[]=[...(index?['id' as const]:[]),...columns.map(i=>kinds[i])];
  return {columns,widths,index,header:prepareRow([...(index?['Row #']:[]),...columns.map(i=>input.headers[i])],widths,colKinds,book,d,true),
   rows:values.map((r,i)=>prepareRow([...(index?[fmt(input.firstRow+i)]:[]),...columns.map(j=>r[j])],widths,colKinds,book,d))};
 });
 return {orientation,width,height,bands,kinds,metrics:d};
}

function chooseLayout(input:ProfessionalPdfInput,book:FontBook){
 if(input.orientation!=='auto')return design(input,input.orientation,book);
 try{const p=design(input,'portrait',book);if(p.bands.length===1)return p;}catch{/* Landscape may fit a wide indivisible cell. */}
 return design(input,'landscape',book);
}

export async function generateProfessionalPdf(input:ProfessionalPdfInput,extraFonts:FontPair[]=[],progress?:(message:string)=>void):Promise<ProfessionalPdfResult>{
 if(!input.headers.length||!input.rows.length||input.rows.length>PDF_ROW_LIMIT||input.headers.length*input.rows.length>PDF_CELL_LIMIT)throw Error('Choose a valid export range (up to 2,000 rows / 24,000 cells).');
 if(!Number.isSafeInteger(input.firstRow)||input.firstRow<1||input.firstRow+input.rows.length-1>input.matchingRows||input.matchingRows>input.sourceRows)throw Error('PDF row range and source scope do not agree.');
 if(input.summary&&(input.summary.rowCount!==input.matchingRows||input.summary.columns.length!==input.headers.length))throw Error('PDF summary does not match the selected data scope.');
 const doc=await PDFDocument.create();doc.setTitle(input.title);doc.setProducer('SmartData AI');doc.setCreator('SmartData AI');
 progress?.('Measuring columns and row heights…');
 doc.registerFontkit(fontkit);
 const regular=[await doc.embedFont(StandardFonts.Helvetica)],bold=[await doc.embedFont(StandardFonts.HelveticaBold)];
 for(const pair of extraFonts){regular.push(await doc.embedFont(pair.regular,{subset:true}));bold.push(await doc.embedFont(pair.bold,{subset:true}));}
 const book=new FontBook(regular,bold),layout=chooseLayout(input,book);
 const {width:W,height:H,bands,metrics:d}=layout,content=W-2*M,endY=H-FOOT;
 const scope=pdfScope(input.firstRow,input.firstRow+input.rows.length-1,input.matchingRows,input.sourceRows,input.headers.length);
 const dataPages:PdfPageInfo[]=[];let page:PDFPage,y=0,headerEnd=0;
 const rect=(x:number,top:number,w:number,h:number,fill:RGB,border?:RGB)=>page.drawRectangle({x,y:H-top-h,width:w,height:h,color:fill,...(border?{borderColor:border,borderWidth:.5}:{})});
 const line=(x1:number,top:number,x2:number,color=grid)=>page.drawLine({start:{x:x1,y:H-top},end:{x:x2,y:H-top},thickness:.65,color});
 const text=(s:string,x:number,top:number,st:Style)=>{let dx=x;for(const run of book.runs(s,st.bold)){page.drawText(run.text,{x:dx,y:H-top-st.size*.88,size:st.size,font:run.font,color:st.color??ink});dx+=run.font.widthOfTextAtSize(run.text,st.size);}};
 const lines=(parts:string[],x:number,top:number,st:Style,step:number)=>parts.forEach((t,i)=>text(t,x,top+i*step,st));
 const addPage=(kind:PdfPageInfo['kind'])=>{
  page=doc.addPage([W,H]);y=M;
  const t=book.wrap(input.title,content,style(15,true,navy));
  lines(t,M,y,style(15,true,navy),18);y+=t.length*18+3;
  const source=book.wrap(input.source+' | '+scope,content,style(7.8,false,muted));
  lines(source,M,y,style(7.8,false,muted),10);y+=source.length*10+7;
  line(M,y,W-M,navy);y+=9;headerEnd=y;
  if(y>endY-60)throw Error('The report title or filename is too long for a printable page.');
  dataPages.push({page:doc.getPageCount(),kind,filledPt:0,availablePt:0});
 };
 const meta=()=>dataPages[dataPages.length-1];
 const finishPage=()=>{meta().filledPt=y-headerEnd;meta().availablePt=endY-headerEnd;};
 const titleLine=(label:string)=>{text(label,M,y,style(10.6,true,navy));y+=16;};
 // Compact summary: each card row measured before drawing, detailed notes later.
 const cards=(items:{label:string;value:string;note?:string}[],cols:number)=>{
  const gap=5,w=(content-gap*(cols-1))/cols;
  for(let i=0;i<items.length;i+=cols){
   const arr=items.slice(i,i+cols).map(c=>({a:book.wrap(c.label,w-12,style(8,false,muted)),b:book.wrap(c.value,w-12,style(12,true)),c:c.note?book.wrap(c.note,w-12,style(7.3,false,muted)):[]}));
   const height=Math.max(...arr.map(c=>c.a.length*10+c.b.length*14+c.c.length*9+12));
   if(y+height>endY){finishPage();addPage('summary');titleLine('Executive summary — continued');}
   if(y+height>endY)throw Error('A summary value exceeds the available A4 page space.');
   arr.forEach((c,j)=>{const x=M+j*(w+gap);rect(x,y,w,height,pale,grid);let top=y+6;lines(c.a,x+6,top,style(8,false,muted),10);top+=c.a.length*10;lines(c.b,x+6,top,style(12,true),14);top+=c.b.length*14;lines(c.c,x+6,top,style(7.3,false,muted),9);});
   y+=height+gap;
  }
 };
 const summary=input.summary;
 addPage(summary?'summary':'data');
 if(summary){
  titleLine('Executive Summary & Data Quality Insights');
  const denom=summary.rowCount*input.headers.length;
  const stats=[{label:'Matching rows',value:fmt(summary.rowCount)},{label:'Source rows',value:fmt(input.sourceRows)},{label:'Missing cells',value:fmt(summary.missingCells)+' ('+percent.format(denom?summary.missingCells/denom*100:0)+'%)'}];
  cards(stats,3);
  if(input.status?.groups.length){
   const statusText=input.status.groups.map(g=>fmt(g.count)+' '+g.label).join('  |  ');
   cards([{label:input.status.header+' (all matching rows)',value:statusText}],1);
  }
  const metrics=summary.kpis.slice(0,6).map(k=>({label:k.header,value:'Avg '+formatPdfMetric(k.average,k.unit),note:'Range '+formatPdfMetric(k.min,k.unit)+' to '+formatPdfMetric(k.max,k.unit)+' | n='+fmt(k.count)}));
  if(metrics.length)cards(metrics,3);
  const notes='Quality: '+fmt(summary.emptyColumns)+' empty column(s) | '+fmt(summary.inconsistentColumns)+' inconsistent category column(s). Summary covers all matching rows; detailed column quality follows the table.';
  const wrapped=book.wrap(notes,content,style(7.8,false,muted));
  if(y+wrapped.length*10+5>endY){finishPage();addPage('summary');}
  lines(wrapped,M,y,style(7.8,false,muted),10);y+=wrapped.length*10+7;
 }
 const rowDraw=(row:PreparedRow,widths:number[],kinds:PdfColumnKind[],top:number,header:boolean,even:boolean,dm:Density)=>{
  let x=M;const st=style(header?dm.header:dm.font,header,header?white:ink);
  row.cells.forEach((parts,i)=>{
   const w=widths[i];rect(x,top,w,row.height,header?navy:even?stripe:white,grid);
   const offset=(row.height-parts.length*dm.line)/2;
   parts.forEach((v,j)=>{
    const tw=book.width(v,st),left=kinds[i]==='text'?x+dm.padX:x+(w-tw)/2;
    if(tw>w-2*dm.padX+.1)throw Error('A text cell exceeds its measured column width.');
    text(v,left,top+offset+j*dm.line,st);
   });x+=w;
  });
 };
 progress?.('Building complete rows and page headers…');
 for(const [bi,band] of bands.entries()){
  const kinds:PdfColumnKind[]=[...(band.index?['id' as const]:[]),...band.columns.map(i=>layout.kinds[i])];
  let i=0;
  if(bi){finishPage();addPage('data');}
  while(i<band.rows.length){
   const sectionHeight=24;
   let budget=endY-y-sectionHeight-band.header.height,j=i;
   while(j<band.rows.length&&band.rows[j].height<=budget+.001){budget-=band.rows[j].height;j++;}
   if(j===i){
    if(y<=headerEnd+.05)throw Error('A complete row is taller than the printable page. Choose Compact, Landscape, fewer columns, or download CSV.');
    finishPage();addPage('data');continue;
   }
   meta().kind='data';meta().group=bi+1;meta().firstRow=input.firstRow+i;meta().lastRow=input.firstRow+j-1;meta().rowCount=j-i;
   const label=(i?'Data Table — Continued':'Data Table')+' | Rows '+fmt(input.firstRow+i)+' to '+fmt(input.firstRow+j-1)+(bands.length>1?' | Group '+(bi+1)+' of '+bands.length:'');
   rect(M,y,content,20,pale,grid);text(label,M+6,y+6,style(8.5,true,navy));y+=sectionHeight;
   rowDraw(band.header,band.widths,kinds,y,true,false,d);y+=band.header.height;
   for(let row=i;row<j;row++){rowDraw(band.rows[row],band.widths,kinds,y,false,(input.firstRow+row)%2===0,d);y+=band.rows[row].height;}
   i=j;
   if(i<band.rows.length){finishPage();addPage('data');}
  }
 }
 // The full quality analysis remains available after the dense data pages.
 if(summary){
  const qd:Density={font:8,header:8,padX:4,padY:4,line:10.8};
  const widths=[content*.25,content*.19,content*.56],kinds:PdfColumnKind[]=['text','number','text'];
  const h=prepareRow(['Column','Missing values','Quality review'],widths,kinds,book,qd,true);
  const quality=summary.columns.map(c=>prepareRow([c.header,fmt(c.missing)+' ('+(c.missingPct===null?'N/A':percent.format(c.missingPct)+'%')+')',c.hints.join(' ')||'No missing values or detected category variants'],widths,['text','text','text'],book,qd));
  y+=10;
  let i=0;
  while(i<quality.length){
   let budget=endY-y-19-h.height,j=i;
   while(j<quality.length&&quality[j].height<=budget+.001){budget-=quality[j].height;j++;}
   if(j===i){if(y<=headerEnd+.05)throw Error('A quality note exceeds the printable page height. Download CSV or HTML.');finishPage();addPage('quality');continue;}
   titleLine(i?'Data quality — continued':'Data quality — by selected column');
   rowDraw(h,widths,kinds,y,true,false,qd);y+=h.height;
   for(let r=i;r<j;r++){rowDraw(quality[r],widths,kinds,y,false,r%2===1,qd);y+=quality[r].height;}
   i=j;if(i<quality.length){finishPage();addPage('quality');}
  }
  if(summary.kpis.length>6){y+=8;for(const k of summary.kpis.slice(6)){const parts=book.wrap(k.header+' | Avg '+formatPdfMetric(k.average,k.unit)+' | Range '+formatPdfMetric(k.min,k.unit)+' to '+formatPdfMetric(k.max,k.unit)+' | n='+fmt(k.count),content,style(8));if(y+parts.length*10+4>endY){finishPage();addPage('quality');titleLine('Additional numeric KPIs');}lines(parts,M,y,style(8),10);y+=parts.length*10+4;}}
 }
 finishPage();
 progress?.('Finalizing actual page numbers…');
 const total=doc.getPageCount();
 for(const [i,p] of doc.getPages().entries()){
  page=p;line(M,H-FOOT+9,W-M,grid);
  const s='Page '+(i+1)+' of '+total;
  text(s,(W-book.width(s,style(9,true,navy)))/2,H-FOOT+16,style(9,true,navy));
  const f='SmartData AI | Report scope: Rows '+fmt(input.firstRow)+'–'+fmt(input.firstRow+input.rows.length-1)+' | '+fmt(input.headers.length)+' selected columns';
  text(f,(W-book.width(f,style(7.3,false,muted)))/2,H-FOOT+28,style(7.3,false,muted));
 }
 const bytes=await doc.save();
 return {bytes,orientation:layout.orientation,groups:bands.length,pages:dataPages};
}
