import type {SheetTable} from './clientToolData.ts';

export type Orientation='portrait'|'landscape';
export type ExportMode='summary'|'full';
const blank=(value:string|undefined)=>!(value??'').trim();
const fmt=new Intl.NumberFormat('en-IN');
const decimals=new Intl.NumberFormat('en-IN',{maximumFractionDigits:2,minimumFractionDigits:2});
const pct=(n:number)=>decimals.format(n)+'%';
const escape=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const words=(h:string)=>h.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const idHeader=(h:string)=>/\b(id|identifier|sku|uuid|guid|code|pincode|postcode|postal|zip|phone|mobile|barcode|serial|isbn|year)\b|\b(pin code|account number|customer number|order number|product number)\b|^(customer|product|order|seller|employee|user|transaction|record)id$/.test(words(h));
const dateHeader=(h:string)=>/\b(date|time|timestamp|dob|year|month|week|day)\b/.test(words(h));
const geoHeader=(h:string)=>/\b(latitude|longitude|lat|lng|lon)\b/.test(words(h));
const categoricalHeader=(h:string)=>/\b(gender|sex|status|category|type|country|region|city|flag)\b/.test(words(h));

// A PDF-specific view: original imported rows, including interior blank rows,
// remain intact for cleaning. Only truly empty trailing rows and original
// unnamed, completely empty spacer columns are excluded from this view.
export function preparePdfTable(table:SheetTable):SheetTable{
 let end=table.rows.length;
 while(end>0&&table.rows[end-1].every(blank))end--;
 const source=table.rows.slice(0,end);
 const spacers=new Set((table.unnamedColumns??[]).filter(i=>i>=0&&i<table.headers.length&&source.every(r=>blank(r[i]))));
 const keep=table.headers.map((_,i)=>i).filter(i=>!spacers.has(i));
 const notes=[...table.notes];
 if(end<table.rows.length)notes.push('PDF view excludes '+fmt.format(table.rows.length-end)+' completely empty trailing row(s). Interior empty rows are retained.');
 if(spacers.size)notes.push('PDF view excludes '+fmt.format(spacers.size)+' unnamed empty spacer column(s). Named empty columns are retained for data quality review.');
 return {...table,headers:keep.map(i=>table.headers[i]),rows:spacers.size?source.map(r=>keep.map(i=>r[i]??'')):source,notes,unnamedColumns:keep.flatMap((i,j)=>(table.unnamedColumns??[]).includes(i)?[j]:[])};
}

export const PDF_ROW_LIMIT=2000, PDF_CELL_LIMIT=24000, SUMMARY_ROW_LIMIT=100;
export function pdfRange(matches:number, columns:number, mode:ExportMode, start:string, end:string){
 const first=mode==='summary'?1:Number(start),last=mode==='summary'?Math.min(SUMMARY_ROW_LIMIT,matches):end===''?matches:Number(end);
 const count=last-first+1;
 let error='';
 if(!matches)error='No matching data rows to print.';
 else if(!columns)error='Select at least one column.';
 else if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||last<first||last>matches)error='Choose a valid matching row range.';
 else if(count>PDF_ROW_LIMIT||count*columns>PDF_CELL_LIMIT)error='This range exceeds the browser PDF limit of 2,000 rows or 24,000 cells. Use the server-assisted full CSV / TSV converter, select a smaller range, or download the complete filtered CSV.';
 return {first,last,count:Math.max(0,count),valid:!error,error};
}
export function pdfScope(first:number,last:number,matches:number,source:number,columns:number){
 return 'Rows '+fmt.format(first)+'–'+fmt.format(last)+' of '+fmt.format(matches)+' matching rows · '+fmt.format(source)+' source rows · '+fmt.format(columns)+' selected columns';
}

// Strict numeric parsing used only for statistics and display classification.
// Original text (currency signs, commas, ID padding, minus signs) is never rewritten.
type Numeric={value:number;unit:string};
const stripDirectionMarks=(s:string)=>s.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
export function parsePdfNumber(raw:string):Numeric|null{
 let s=stripDirectionMarks(raw).trim(),negative=false;
 if(!s)return null;
 if(/^\(.*\)$/.test(s)){negative=true;s=s.slice(1,-1).trim();}
 let sign=1,hasSign=false;
 if(/^[+-]/.test(s)){if(negative)return null;hasSign=true;sign=s[0]==='-'?-1:1;s=s.slice(1).trim();}
 let unit='';
 const prefix=/^(US\$|CA\$|A\$|HK\$|[$₹€£¥]|USD|INR|EUR|GBP|JPY|CAD|AUD)(?=\s|[+\-\d.])/i.exec(s);
 if(prefix){unit=prefix[0].toUpperCase();s=s.slice(prefix[0].length).trim();}
 if(/^[+-]/.test(s)){if(negative||hasSign)return null;sign=s[0]==='-'?-1:1;s=s.slice(1).trim();}
 const suffix=/(%|US\$|CA\$|A\$|HK\$|[$₹€£¥]|USD|INR|EUR|GBP|JPY|CAD|AUD)$/i.exec(s);
 if(suffix){if(unit)return null;unit=suffix[0].toUpperCase();s=s.slice(0,-suffix[0].length).trim();}
 if(!/^(?:\d+|\d{1,3}(?:,\d{2,3})*,\d{3})(?:\.\d+)?$|^\.\d+$/.test(s))return null;
 const value=Number(s.replace(/,/g,''))*sign*(negative?-1:1);
 return Number.isFinite(value)?{value,unit}:null;
}
const numericText=(raw:string)=>parsePdfNumber(raw)!==null;
export function pdfCellKind(header:string,value:string):'id'|'number'|'text'{
 return idHeader(header)||dateHeader(header)?'id':numericText(value)?'number':'text';
}
// One semantic classification per PDF column keeps the header, blank cells,
 // values and exceptional text aligned together, instead of guessing per cell.
export type PdfColumnKind='id'|'number'|'status'|'text';
export function pdfColumnKind(header:string,rows:string[][],index:number):PdfColumnKind{
 const name=words(header);
 if(idHeader(header)||dateHeader(header))return 'id';
 if(/\bstatus\b/.test(name))return 'status';
 // Explicit text fields remain left aligned even if a label consists of digits.
 if(/\b(name|category|supplier|description|brand|gender|sex|country|city|region|type|note|comment)\b/.test(name))return 'text';
 if(/\b(cost|price|quantity|qty|count|units?|stock|reorder|inventory|amount|total|subtotal|revenue|sales|balance|profit|loss|margin|discount|tax|rate|percent|percentage|weight|volume|charges?)\b/.test(name))return 'number';
 let any=false;
 for(const row of rows){const value=row[index]??'';if(blank(value))continue;any=true;if(!numericText(value))return 'text';}
 return any?'number':'text';
}
// Display formatting only: leave the parsed source, filtered rows, CSV and
// KPI inputs unchanged. A missing marker uses the exact same predicate as
// the quality report. Do not invent currency for unmarked numeric values.
const dollarUnits:Record<string,string>={'$':'$','US$':'US$','CA$':'CA$','A$':'A$','HK$':'HK$','USD':'US$','CAD':'CA$','AUD':'A$'};
const categoryText=(header:string,kind:PdfColumnKind)=>kind==='text'&&/\bcategory\b/.test(words(header));
export function pdfDisplayValue(header:string,raw:string,kind:PdfColumnKind):string{
 if(blank(raw))return '—';
 if(kind==='number'){
  const parsed=parsePdfNumber(raw),symbol=parsed&&dollarUnits[parsed.unit];
  if(symbol){
   // Retain the original exact digits, including any extra decimal precision
   // and grouping. Never round raw cell values via floating-point conversion.
   const clean=stripDirectionMarks(raw).trim();
   const magnitude=clean.match(/(?:\d[\d,]*(?:\.\d+)?|\.\d+)/)?.[0];
   if(magnitude){
    const [whole,fraction='']=magnitude.split('.');
    const sign=clean.startsWith('(')||clean.includes('-')?'-':clean.includes('+')?'+':'';
    return sign+symbol+(whole||'0')+'.'+fraction.padEnd(2,'0');
   }
  }
 }
 // Category labels are visually normalized to continuous text so embedded
 // line breaks cannot introduce unexpected whitespace, but source stays intact.
 return categoryText(header,kind)?raw.replace(/\s+/g,' ').trim():kind==='number'&&numericText(raw)?stripDirectionMarks(raw):raw;
}
type QualityColumn={header:string;missing:number;missingPct:number|null;empty:boolean;hints:string[]};
type Kpi={header:string;count:number;average:number;min:number;max:number;unit:string};
export type QualitySummary={rowCount:number;columns:QualityColumn[];kpis:Kpi[];missingCells:number;emptyColumns:number;inconsistentColumns:number};
export function pdfQuality(headers:string[],rows:string[][]):QualitySummary{
 const columns:QualityColumn[]=[],kpis:Kpi[]=[];
 let missingCells=0,emptyColumns=0,inconsistentColumns=0;
 for(const [i,header] of headers.entries()){
  let missing=0,n=0,min=Infinity,max=-Infinity,avg=0,unit:string|undefined,mixed=false,invalid=false;
  const isGender=/\b(gender|sex)\b/.test(words(header));
  const eligible=!idHeader(header)&&!dateHeader(header)&&!geoHeader(header)&&!categoricalHeader(header);
  const variants=new Map<string,Set<string>>();
  const trackVariants=!idHeader(header)&&!dateHeader(header);
  let highCardinality=false;
  for(const row of rows){
   const value=row[i]??'';
   if(blank(value)){missing++;continue;}
   const parsed=trackVariants||eligible?parsePdfNumber(value):null;
   if(trackVariants&&!highCardinality){
    const key=value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
    const set=variants.get(key)||new Set<string>();
    // Bounded category memory. Numeric/ID-like or high-cardinality fields
    // should not produce thousands of accidental spelling suggestions.
    if(!parsed&&value.length<=80){
     if(set.size<5)set.add(value);
     variants.set(key,set);
     if(variants.size>100){variants.clear();highCardinality=true;}
    }
   }
   if(eligible){
    if(!parsed||/^0\d+$/.test(value.trim())){invalid=true;continue;}
    if(unit===undefined)unit=parsed.unit;else if(unit!==parsed.unit)mixed=true;
    n++;avg+=(parsed.value-avg)/n;min=Math.min(min,parsed.value);max=Math.max(max,parsed.value);
   }
  }
  const empty=rows.length>0&&missing===rows.length,hints:string[]=[];
  if(empty){hints.push('Completely empty in matching rows. Verify the source or omit from the PDF if appropriate.');emptyColumns++;}
  else if(missing)hints.push('Missing values: verify against the source; no values inferred or filled.');
  let inconsistent=false;
  if(!highCardinality){
   if(isGender)for(const group of [['male','men'],['female','women']]){
    if(group.every(k=>variants.has(k))){
     const labels=group.map(k=>[...variants.get(k)!].map(v=>v.trim()).join(' / '));
     hints.push('Inconsistent category labels: '+labels.join(' vs ')+'. Review possible standardization; source unchanged.');inconsistent=true;
    }
   }
   const cases=[...variants.values()].filter(s=>s.size>1);
   if(cases.length){hints.push('Case/spacing variants: '+cases.slice(0,2).map(s=>[...s].map(v=>JSON.stringify(v)).join(' / ')).join('; ')+'. Review before standardizing.');inconsistent=true;}
  }
  if(inconsistent)inconsistentColumns++;
  if(n&&!mixed&&!invalid&&Number.isFinite(avg))kpis.push({header,count:n,average:avg,min,max,unit:unit??''});
  missingCells+=missing;
  columns.push({header,missing,missingPct:rows.length?missing/rows.length*100:null,empty,hints});
 }
 return {rowCount:rows.length,columns,kpis,missingCells,emptyColumns,inconsistentColumns};
}
export function formatPdfMetric(value:number,unit:string){
 const formatted=decimals.format(value);
 return !unit?formatted:unit==='%'?formatted+'%':/^(?:US|CA|A|HK)?\$|^[₹€£¥]$/.test(unit)?unit+formatted:unit+' '+formatted;
}

type Band={columns:number[];widths:number[];rowIndex:boolean};
export type PrintLayout={orientation:Orientation;bands:Band[];columnKinds:PdfColumnKind[]};
// A4 @page margins are 12mm. Keep a small safety margin for print rounding.
const contentPt=(orientation:Orientation)=>orientation==='landscape'?760:510;
function tokenWidth(value:string){
 let length=0;for(const char of value){length+=char.codePointAt(0)!>0x2ff?2:1;}
 return length*5.75+16;
}
const fixedKind=(kind:PdfColumnKind)=>kind==='id'||kind==='number';
export function planPrintLayout(headers:string[],rows:string[][],requested:Orientation):PrintLayout{
 const orientation=headers.length>6?'landscape':requested;
 const content=contentPt(orientation),indexWidth=40,maxColumns=orientation==='landscape'?12:6;
 const columnKinds=headers.map((h,i)=>pdfColumnKind(h,rows,i));
 // Header words may wrap on spaces. Reserve hard widths for indivisible
 // numeric/ID values, and flex the preferred text widths to fit the sheet.
 const sizes=headers.map((h,i)=>{
  const kind=columnKinds[i],fixed=fixedKind(kind);
  const longestHeaderWord=h.split(/\s+/).reduce((n,word)=>Math.max(n,tokenWidth(word)),0);
  let min=Math.max(fixed?42:kind==='status'?50:55,Math.min(76,longestHeaderWord));
  let pref=Math.max(min,Math.min(fixed?85:kind==='status'?75:100,tokenWidth(h)));
  for(const row of rows){
   const value=pdfDisplayValue(h,row[i]??'',kind);
   if(fixed)min=Math.max(min,tokenWidth(value));else pref=Math.max(pref,Math.min(kind==='status'?75:100,tokenWidth(value)));
  }
  if(min>content)throw Error('An ID, date or numeric value in '+h+' is too wide for an A4 page. Use CSV or remove this column from the PDF.');
  return {min,pref:Math.max(min,pref)};
 });
 const groups:number[][]=[];
 const allMin=sizes.reduce((n,s)=>n+s.min,0);
 if(headers.length&&headers.length<=maxColumns&&allMin<=content){
  // In particular, an ordinary 11-column inventory table remains on one page width.
  groups.push(headers.map((_,i)=>i));
 }else{
  let current:number[]=[],used=0;
  for(const [i,size] of sizes.entries()){
   if(size.min>content-indexWidth)throw Error('An ID, date or numeric value in '+headers[i]+' is too wide for an A4 column group. Use CSV or remove this column from the PDF.');
   if(current.length&&(used+size.min>content-indexWidth||current.length>=maxColumns)){groups.push(current);current=[];used=0;}
   current.push(i);used+=size.min;
  }
  if(current.length)groups.push(current);
 }
 const rowIndex=groups.length>1;
 const bands=groups.map(columns=>{
  const minTotal=columns.reduce((n,i)=>n+sizes[i].min,0),available=content-(rowIndex?indexWidth:0);
  const extra=Math.max(0,available-minTotal),flex=columns.reduce((n,i)=>n+sizes[i].pref-sizes[i].min,0);
  const towardPrefs=Math.min(extra,flex),remainder=extra-towardPrefs;
  const prefTotal=columns.reduce((n,i)=>n+sizes[i].pref,0);
  const widths=[...(rowIndex?[indexWidth]:[]),...columns.map(i=>sizes[i].min+(flex?towardPrefs*(sizes[i].pref-sizes[i].min)/flex:0)+(prefTotal?remainder*sizes[i].pref/prefTotal:0))];
  const total=widths.reduce((a,b)=>a+b,0);
  return {columns,widths:widths.map(w=>w/total*100),rowIndex};
 });
 // A row larger than the physical sheet cannot honor break-inside:avoid.
 for(const band of bands)for(const [pos,i] of band.columns.entries()){
  if(fixedKind(columnKinds[i]))continue;
  const available=content*band.widths[pos+(rowIndex?1:0)]/100-14;
  const lineBudget=orientation==='landscape'?35:55;
  for(const row of rows){
   const value=pdfDisplayValue(headers[i],row[i]??'',columnKinds[i]);
   const lines=value.split(/\r?\n/).reduce((n,line)=>n+Math.max(1,Math.ceil((tokenWidth(line)-16)/available)),0);
   if(lines>lineBudget)throw Error('A long text value in '+headers[i]+' may exceed one A4 page. Export CSV or exclude this column from the PDF.');
  }
 }
 return {orientation,bands,columnKinds};
}
type PrintOptions={summary?:QualitySummary;sourceRows?:number;firstRow?:number;layout?:PrintLayout};
function summaryHtml(summary:QualitySummary,sourceRows:number,printed:number){
 const cards=summary.kpis.slice(0,6);
 return '<section class="report-summary"><h2>Executive summary / Data quality</h2><p>Scope: '+fmt.format(summary.rowCount)+' matching rows, out of '+fmt.format(sourceRows)+' source rows; '+fmt.format(printed)+' raw rows printed. Statistics cover all matching rows and selected columns, not only the printed sample.</p>'+
 '<div class="summary-stats">'+[['Matching rows',summary.rowCount],['Source rows',sourceRows],['Missing cells',summary.missingCells],['Empty columns',summary.emptyColumns],['Inconsistent categories',summary.inconsistentColumns]].map(([label,value])=>'<div><small>'+escape(label)+'</small><strong>'+fmt.format(Number(value))+'</strong></div>').join('')+'</div>'+
 (cards.length?'<h3>Numeric KPIs · average and range (non-missing values)</h3><div class="metric-grid">'+cards.map(k=>'<div><b>'+escape(k.header)+'</b><strong>'+escape(formatPdfMetric(k.average,k.unit))+'</strong><small>Range: '+escape(formatPdfMetric(k.min,k.unit))+' to '+escape(formatPdfMetric(k.max,k.unit))+' · <span class="summary-token">n='+fmt.format(k.count)+'</span></small></div>').join('')+'</div>'+(cards.length<summary.kpis.length?'<p>Showing '+cards.length+' of '+summary.kpis.length+' eligible numeric measures.</p>':''):'<p>No consistently numeric measure is available for the selected columns.</p>')+
 '<h3>Missing values by selected column</h3><div class="quality-grid">'+summary.columns.map(c=>'<div><b>'+escape(c.header)+'</b> <span>'+fmt.format(c.missing)+' ('+(c.missingPct===null?'N/A':pct(c.missingPct))+')'+'</span>'+(c.hints.length?'<ul>'+c.hints.map(h=>'<li>'+escape(h)+'</li>').join('')+'</ul>':'')+'</div>').join('')+'</div><p class="quality-note">Quality notes are suggestions only. Original categories, IDs and values are preserved; no missing values are guessed or overwritten.</p></section>';
}
export function printHtml(title:string,source:string,headers:string[],rows:string[][],scope:string,orientation:Orientation,options:PrintOptions={}){
 const layout=options.layout??planPrintLayout(headers,rows,orientation);
 const rowStart=options.firstRow??1;
 const printedMissing=rows.reduce((n,r)=>n+headers.reduce((m,_,i)=>m+Number(blank(r[i])),0),0);
 const legend='<p class="missing-legend"><b>—</b> = missing source value (blank or whitespace). '+fmt.format(printedMissing)+' missing cell(s) in the printed rows. No values have been filled.</p>';
 const bands=layout.bands.map((band,index)=>{
  const heading=layout.bands.length>1?'<h2 class="band-title">Column group '+(index+1)+' of '+layout.bands.length+' · same '+fmt.format(rows.length)+' rows</h2><p>Use the matching row number to compare column groups. All selected columns are included.</p>':'<h2 class="band-title">Data table</h2>';
  const cols='<colgroup>'+band.widths.map(w=>'<col style="width:'+w.toFixed(5)+'%">').join('')+'</colgroup>';
  const head='<thead><tr>'+(band.rowIndex?'<th scope="col" class="number">Row #</th>':'')+band.columns.map(i=>{const kind=layout.columnKinds[i];return '<th scope="col"'+(kind==='text'?'':' class="'+kind+'"')+'>'+escape(headers[i])+'</th>';}).join('')+'</tr></thead>';
  const body=rows.map((row,j)=>'<tbody class="print-row'+((rowStart+j)%2===0?' even':'')+'" data-row="'+(rowStart+j)+'"><tr>'+(band.rowIndex?'<td class="fixed number" dir="ltr">'+fmt.format(rowStart+j)+'</td>':'')+band.columns.map(i=>{
   const raw=row[i]??'',kind=layout.columnKinds[i],value=pdfDisplayValue(headers[i],raw,kind);
   const classes=kind==='text'?(categoryText(headers[i],kind)?'category-text':''):fixedKind(kind)?'fixed '+kind:'status';
   const attrs=(classes?' class="'+classes+'"':'')+(fixedKind(kind)?' dir="ltr"':'');
   return '<td'+attrs+'>'+(blank(raw)?'<span class="missing-marker" aria-label="Missing source value" title="Missing source value">—</span>':(fixedKind(kind)?'<bdi dir="ltr" class="cell-token">'+escape(value)+'</bdi>':escape(value)))+'</td>';
  }).join('')+'</tr></tbody>').join('');
  return '<section class="table-band'+(index?' next-band':'')+'">'+heading+'<table class="data-table">'+cols+head+body+'</table></section>';
 }).join('');
 return '<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>'+escape(title)+'</title><style>'+
 '@page{size:A4 '+layout.orientation+';margin:12mm}*{box-sizing:border-box}html{direction:ltr}body{font:10pt Arial,system-ui,sans-serif;color:#111827;background:#fff;margin:18px;line-height:1.35}h1{font-size:18pt;margin:0 0 4pt;overflow-wrap:anywhere}h2{font-size:12pt;margin:8pt 0 5pt}h3{font-size:10pt;margin:8pt 0 4pt}p{margin:0 0 8pt;color:#111827;font-size:9pt;overflow-wrap:anywhere}header p{margin:0 0 4pt}table{table-layout:fixed;width:100%;border-collapse:collapse;direction:ltr}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}th,td{border:0.65pt solid #9ca3af;padding:6px 8px;text-align:left;vertical-align:middle;overflow-wrap:anywhere;white-space:pre-wrap;word-break:normal;min-width:0;font-size:9pt}th{background:#e5e7eb;color:#111827;font-weight:700;break-after:avoid}.fixed{white-space:nowrap;direction:ltr;unicode-bidi:isolate;overflow-wrap:normal;word-break:normal;font:8.5pt/1.45 "Courier New",monospace;font-variant-numeric:tabular-nums}.data-table th.number,.data-table td.number,.data-table th.id,.data-table td.id,.data-table th.status,.data-table td.status{text-align:center}.data-table{border-collapse:separate;border-spacing:0;border-left:0.65pt solid #9ca3af;border-top:0.65pt solid #9ca3af}.data-table th,.data-table td{border-top:0;border-left:0}.data-table tbody.print-row,.data-table tbody.print-row tr,.data-table tbody.print-row td{break-inside:avoid;page-break-inside:avoid}.data-table tbody.print-row.even tr{background:#f5f6f8}.cell-token{display:inline-block;white-space:nowrap;direction:ltr;unicode-bidi:isolate;overflow:visible;word-break:normal;overflow-wrap:normal;max-width:none;line-height:1.4}.summary-token,.quality-grid span{display:inline-block;white-space:nowrap;direction:ltr;unicode-bidi:isolate;overflow-wrap:normal}.data-table td{line-height:1.4;color:#111827}.data-table td.category-text{white-space:normal;overflow-wrap:anywhere;word-break:normal;hyphens:none;line-height:1.4;text-align:left;vertical-align:middle}.missing-marker{font-family:Arial,system-ui,sans-serif;font-weight:700;color:#111827;white-space:nowrap}.missing-legend{color:#111827;font-size:9pt;margin:4pt 0 6pt}.summary-stats,.metric-grid,.quality-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5pt;margin:0 0 8pt}.summary-stats>div,.metric-grid>div,.quality-grid>div{padding:6pt;border:0.65pt solid #d6ddeb;border-radius:4pt;break-inside:avoid;page-break-inside:avoid;overflow-wrap:anywhere}.summary-stats{grid-template-columns:repeat(5,minmax(0,1fr))}.summary-stats small,.metric-grid small{display:block;font-size:8pt;color:#111827}.summary-stats strong,.metric-grid strong{display:block;font-size:12pt;margin:2pt 0;font-variant-numeric:tabular-nums}.quality-grid{grid-template-columns:repeat(2,minmax(0,1fr));font-size:8.5pt}.quality-grid span{color:#111827}.quality-grid ul{margin:3pt 0 0;padding-left:12pt}.quality-note{background:#f1f4f8;padding:6pt}.band-title{break-after:avoid;page-break-after:avoid}'+
 '@media print{body{margin:0;color:#111827}th,.data-table tbody.print-row.even tr,.quality-note{print-color-adjust:exact;-webkit-print-color-adjust:exact}.next-band{break-before:page;page-break-before:always}}'+
 '</style></head><body><header><h1>'+escape(title)+'</h1><p>'+escape(source)+'</p><p>'+escape(scope)+'</p></header>'+
 (options.summary?summaryHtml(options.summary,options.sourceRows??options.summary.rowCount,rows.length):'')+legend+bands+'</body></html>';
}

export function pdfStatusDistribution(headers:string[],rows:string[][]){
 const i=headers.findIndex(h=>/\b(stock status|status)\b/i.test(h.replace(/[_-]/g,' ')));
 if(i<0)return undefined;
 const values=new Map<string,number>();for(const row of rows){const label=row[i]?.trim()||'Unspecified';values.set(label,(values.get(label)||0)+1);}
 const groups=[...values.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([label,count])=>({label,count}));
 return {header:headers[i],groups:groups.length<=3?groups:[...groups.slice(0,2),{label:'Other categories',count:groups.slice(2).reduce((a,g)=>a+g.count,0)}]};
}

