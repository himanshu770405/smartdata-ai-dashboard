export type SheetTable={id:string;file:string;sheet:string;headers:string[];rows:string[][];notes:string[]};
export type CleanOptions={trim:boolean;blank:boolean;duplicates:boolean;fill:string};
export type RowFilter={column:number;op:'contains'|'equals'|'not-contains'|'empty'|'nonempty';value:string};
export const MAX_FILE_BYTES=25*1024*1024, MAX_ROWS=200_000, MAX_CELLS=2_000_000, MAX_COLUMNS=200;
const norm=(s:string)=>s.normalize('NFKC').trim().toLocaleLowerCase();
export function safeHeaders(values:string[]){
 const used=new Set<string>();return values.map((raw,i)=>{const base=raw.replace(/^\uFEFF/,'').trim()||'Column '+(i+1);let name=base,n=2;while(used.has(norm(name)))name=base+' ('+n+++')';used.add(norm(name));return name;});
}
export function tableFromMatrix(matrix:string[][],file:string,sheet:string,id:string):SheetTable{
 const first=matrix.findIndex(row=>row.some(v=>v.trim()!==''));
 if(first<0)throw Error('No header or readable data was found.');
 // Use the first non-empty row as the header. Preserve all remaining data and longer rows.
 const records=matrix.slice(first+1),width=matrix.slice(first).reduce((n,r)=>Math.max(n,r.length),0);
 if(width>MAX_COLUMNS||records.length>MAX_ROWS||width*records.length>MAX_CELLS)throw Error('This table exceeds the browser-tool limit. Use a smaller file or the server analytics workspace.');
 const notes:string[]=[];if(first)notes.push(first+' blank line(s) before the header ignored.');
 if(records.some(r=>r.length!==matrix[first].length))notes.push('Uneven row widths: missing cells padded; extra columns retained.');
 const headers=safeHeaders(Array.from({length:width},(_,i)=>matrix[first][i]??''));
 return {id,file,sheet,headers,rows:records.map(r=>Array.from({length:width},(_,i)=>r[i]??'')),notes};
}
export function parseDelimited(text:string):string[][]{
 text=text.replace(/^\uFEFF/,'');
 // Count field delimiters in the first non-empty logical record, excluding quoted fields.
 let quoted=false;const counts={',':0,';':0,'\t':0};let nonblank=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){i++;continue;}quoted=!quoted;nonblank=true;}else if(!quoted){if(c==='\r'||c==='\n'){if(nonblank)break;continue;}if(c in counts)counts[c as keyof typeof counts]++;if(c.trim())nonblank=true;}}
 const sep=(Object.keys(counts) as (keyof typeof counts)[]).sort((a,b)=>counts[b]-counts[a])[0];
 const matrix:string[][]=[];let row:string[]=[],value='',inQuote=false,closed=false,cells=0;
 const field=()=>{row.push(value);value='';closed=false;if(row.length>MAX_COLUMNS)throw Error('Too many columns for the browser tool.');};
 const record=()=>{field();matrix.push(row);cells+=row.length;row=[];if(matrix.length>MAX_ROWS+101||cells>MAX_CELLS+MAX_COLUMNS)throw Error('This file exceeds the browser-tool row or cell limit.');};
 for(let i=0;i<text.length;i++){const c=text[i];
  if(inQuote){if(c==='"'){if(text[i+1]==='"'){value+='"';i++;}else{inQuote=false;closed=true;}}else value+=c;continue;}
  if(c===sep){field();continue;}if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;record();continue;}
  if(closed){if(c===' '||c==='\t')continue;throw Error('Unexpected text after a quoted CSV field. Check the source file.');}
  if(c==='"'&&value===''){inQuote=true;continue;}value+=c;
 }
 if(inQuote)throw Error('A quoted CSV field is not closed. Repair the source file and retry.');
 if(value!==''||row.length||closed)record();
 return matrix;
}
const missing=(s:string)=>s.trim()==='';
export function cleanTable(table:SheetTable,options:CleanOptions){
 let trimmed=0,blankRemoved=0,duplicatesRemoved=0,filled=0;const rows:string[][]=[],seen=new Set<string>();
 for(const source of table.rows){
  const row=source.map(s=>{const next=options.trim?s.trim():s;if(next!==s)trimmed++;return next;});
  if(options.blank&&row.every(missing)){blankRemoved++;continue;}
  // Exact, case-sensitive duplicates after optional whitespace trimming. Never join on IDs or guess values.
  if(options.duplicates){const key=JSON.stringify(row);if(seen.has(key)){duplicatesRemoved++;continue;}seen.add(key);}
  if(options.fill!=='')for(let i=0;i<row.length;i++)if(missing(row[i])){row[i]=options.fill;filled++;}
  rows.push(row);
 }
 const missingByColumn=table.headers.map(()=>0);for(const row of rows)row.forEach((v,i)=>{if(missing(v))missingByColumn[i]++;});
 return {rows,trimmed,blankRemoved,duplicatesRemoved,filled,missingByColumn,missing:missingByColumn.reduce((a,b)=>a+b,0)};
}
export function filterRows(rows:string[][],query:string,filters:RowFilter[],sortColumn:number,direction:'asc'|'desc'){
 const q=norm(query);const compiled=filters.map(f=>({...f,value:norm(f.value)}));
 const result=rows.filter(row=>(!q||row.some(v=>norm(v).includes(q)))&&compiled.every(f=>{
  const v=norm(row[f.column]??'');switch(f.op){case 'empty':return !v;case 'nonempty':return !!v;case 'equals':return v===f.value;case 'not-contains':return !v.includes(f.value);default:return v.includes(f.value);}
 }));
 if(sortColumn>=0){const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});result.sort((a,b)=>collator.compare(a[sortColumn]??'',b[sortColumn]??'')*(direction==='asc'?1:-1));}
 return result;
}
// CSV is spreadsheet-safe by default: untrusted leading formula characters become literal text.
// Keep regular numeric values, including negative numbers, unchanged.
export function csvCell(value:string){
 const literal=/^[\s\uFEFF]*[=+@-]/.test(value)&&!/^[-+]?\d+(\.\d+)?$/.test(value.trim())||/^[\t\r]/.test(value)? "'"+value:value;
 return '"'+literal.replace(/"/g,'""')+'"';
}
export const makeCsv=(headers:string[],rows:string[][])=>'\uFEFF'+[headers,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n');
const esc=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function printHtml(title:string,source:string,headers:string[],rows:string[][],scope:string,orientation:'portrait'|'landscape'){
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>'+esc(title)+'</title><style>@page{size:A4 '+orientation+';margin:12mm}*{box-sizing:border-box}body{font:12px system-ui,sans-serif;color:#182230;background:#fff;margin:24px}h1{font-size:21px;margin:0 0 8px;overflow-wrap:anywhere}p{margin:0 0 12px;color:#475569;font-size:11px;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}th,td{border:1px solid #d7dee9;padding:6px;text-align:left;white-space:pre-wrap;overflow-wrap:break-word;vertical-align:top}th{background:#e8e9f5;color:#212c43;font-weight:700}tr{break-inside:avoid}td.num{text-align:right;font-variant-numeric:tabular-nums}tbody tr:nth-child(even){background:#f6f8fb}@media print{body{margin:0}th,tbody tr:nth-child(even){print-color-adjust:exact;-webkit-print-color-adjust:exact}}</style></head><body><h1>'+esc(title)+'</h1><p>'+esc(source)+' · '+esc(scope)+'</p><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td'+(/^-?\d+(?:\.\d+)?$/.test(v)&&!/^0\d/.test(v)?' class="num"':'')+'>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></body></html>';
}
