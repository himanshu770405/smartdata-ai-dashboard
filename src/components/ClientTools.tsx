import BulkPdf from './BulkPdf';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import {cleanTable,filterRows,makeCsv,MAX_FILE_BYTES,MAX_CELLS,type SheetTable,type CleanOptions,type RowFilter} from './clientToolData';
import {preparePdfTable,pdfRange,pdfScope,pdfQuality,formatPdfMetric,pdfCellKind,planPrintLayout,printHtml,pdfStatusDistribution,type ExportMode,type Orientation} from './pdfTableExport';
import type {ProfessionalPdfInput,ProfessionalPdfResult,PdfOrientation,PdfDensity} from './professionalPdf';
export type ToolKind='cleaning'|'pdf';
const fmt=new Intl.NumberFormat('en-IN').format;
const defaultOptions:CleanOptions={trim:true,blank:true,duplicates:true,fill:''};
const safeName=(s:string)=>s.replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N}._ -]/gu,'_').slice(0,90)||'smartdata';
function download(data:Blob,name:string){const url=URL.createObjectURL(data),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function ToolTable({headers,rows}:{headers:string[];rows:string[][]}){
 const [page,setPage]=useState(0),size=50,pages=Math.max(1,Math.ceil(rows.length/size)),current=Math.min(page,pages-1);
 useEffect(()=>setPage(0),[rows,headers]);
 return <div className="panel tool-preview"><div className="tool-table-head"><div><b>Table preview</b><p className="tool-help">{fmt(rows.length)} rows · {headers.length} columns · exports are not limited to this preview</p></div><div className="actions"><button className="btn" disabled={!current} onClick={()=>setPage(current-1)}>Previous</button><span className="tool-help">{current+1} / {fmt(pages)}</span><button className="btn" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next</button></div></div><div className="tool-scroll" tabIndex={0} aria-label="Scrollable table preview"><table><thead><tr><th>#</th>{headers.map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{rows.slice(current*size,(current+1)*size).map((r,i)=><tr key={i}><td>{fmt(current*size+i+1)}</td>{headers.map((_,j)=><td title={r[j]??''} className={pdfCellKind(headers[j],r[j]??'')==='number'?'numeric-cell fixed-cell':pdfCellKind(headers[j],r[j]??'')==='id'?'fixed-cell':''} key={j}>{r[j]??''}</td>)}</tr>)}</tbody></table>{!rows.length&&<p className="tool-help" style={{padding:12}}>No matching rows.</p>}</div></div>;
}
function Stats({items}:{items:[string,number][]}){return <div className="tool-stats">{items.map(([label,value])=><div className="panel" key={label}><span>{label}</span><strong title={fmt(value)}>{fmt(value)}</strong></div>)}</div>}
function Cleaning({table}:{table:SheetTable}){
 const [options,setOptions]=useState(defaultOptions),[applied,setApplied]=useState(defaultOptions),[status,setStatus]=useState(''),[saving,setSaving]=useState(false);
 const result=useMemo(()=>cleanTable(table,applied),[table,applied]);
 const dirty=JSON.stringify(options)!==JSON.stringify(applied);
 const name=safeName(table.file)+'-'+safeName(table.sheet)+'-clean';
 const csv=()=>{download(new Blob([makeCsv(table.headers,result.rows)],{type:'text/csv;charset=utf-8'}),name+'.csv');setStatus('Clean CSV downloaded. Formula-like text is escaped for spreadsheet safety.');};
 const xlsx=async()=>{setSaving(true);try{const XLSX=await import('xlsx');const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet([table.headers,...result.rows]);XLSX.utils.book_append_sheet(wb,ws,'Cleaned data');const bytes=XLSX.write(wb,{bookType:'xlsx',type:'array'});download(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),name+'.xlsx');setStatus('Clean Excel workbook downloaded. Displayed values are preserved as text.');}catch{setStatus('Excel export could not complete. Try CSV or a smaller file.');}finally{setSaving(false);}};
 return <><div className="panel tool-panel"><div className="tool-table-head"><div><h2>Cleaning rules</h2><p className="tool-help">Apply only the rules you choose. Original input is unchanged.</p></div><span className="tool-badge">Exact row matching</span></div><div className="tool-checks">{([['trim','Trim leading and trailing spaces'],['blank','Remove fully empty rows'],['duplicates','Remove exact duplicate rows']] as const).map(([key,label])=><label key={key}><input type="checkbox" checked={options[key]} onChange={e=>setOptions(p=>({...p,[key]:e.target.checked}))}/>{label}</label>)}</div><label className="tool-field">Replace missing cells (optional)<input className="select" placeholder="Leave empty to retain missing cells" value={options.fill} onChange={e=>setOptions(p=>({...p,fill:e.target.value}))}/></label><div className="actions"><button className="btn primary" onClick={()=>{setApplied({...options});setStatus('Cleaning rules applied to the complete selected table.');}}>Apply cleaning rules</button><button className="btn" onClick={()=>{setOptions(defaultOptions);setApplied(defaultOptions);setStatus('Default rules restored.');}}>Reset rules</button>{dirty&&<span className="tool-help">Changes not yet applied</span>}</div></div><Stats items={[['Source rows',table.rows.length],['Clean rows',result.rows.length],['Empty rows removed',result.blankRemoved],['Duplicates removed',result.duplicatesRemoved],['Trimmed cells',result.trimmed],['Missing cells remaining',result.missing],['Missing cells filled',result.filled]]}/><div className="panel tool-panel"><div className="tool-table-head"><div><h2>Cleaned data</h2><p className="tool-help">Export all {fmt(result.rows.length)} cleaned rows from this table. Excel export keeps displayed values as text, not formulas, workbook styling or inferred numbers.</p></div><div className="actions"><button className="btn primary" disabled={dirty||saving} onClick={csv}>Download clean CSV</button><button className="btn" disabled={dirty||saving} onClick={xlsx}>{saving?'Preparing Excel…':'Download clean Excel'}</button></div></div>{status&&<p role="status" className="tool-help">{status}</p>}<details className="tool-details"><summary>Missing values by column</summary><div className="tool-scroll"><table><thead><tr><th>Column</th><th>Missing cells</th></tr></thead><tbody>{table.headers.map((h,i)=><tr key={i}><td>{h}</td><td className="numeric-cell">{fmt(result.missingByColumn[i])}</td></tr>)}</tbody></table></div></details></div><ToolTable headers={table.headers} rows={result.rows}/></>;
}
function PdfTool({table}:{table:SheetTable}){
 const [query,setQuery]=useState(''),[filters,setFilters]=useState<RowFilter[]>([]),[sort,setSort]=useState(-1),[direction,setDirection]=useState<'asc'|'desc'>('asc');
 const [selected,setSelected]=useState(()=>table.headers.map((_,i)=>i)),[title,setTitle]=useState(()=>safeName(table.file)+' — '+table.sheet),[orientation,setOrientation]=useState<PdfOrientation>('auto'),[density,setDensity]=useState<PdfDensity>('compact');
 const [mode,setMode]=useState<ExportMode>('full'),[includeSummary,setIncludeSummary]=useState(true),[start,setStart]=useState('1'),[end,setEnd]=useState(''),[status,setStatus]=useState(''),[confirmed,setConfirmed]=useState(false);
 const filtered=useMemo(()=>filterRows(table.rows,query,filters,sort,direction),[table,query,filters,sort,direction]);
 const columns=useMemo(()=>table.headers.map((_,i)=>i).filter(i=>selected.includes(i)),[table,selected]);
 const headers=useMemo(()=>columns.map(i=>table.headers[i]),[columns,table]);
 const rows=useMemo(()=>filtered.map(r=>columns.map(i=>r[i]??'')),[filtered,columns]);
 const range=pdfRange(rows.length,headers.length,mode,start,end);
 const effectiveOrientation:Orientation=headers.length>6?'landscape':orientation==='auto'?'portrait':orientation; // legacy Print / HTML fallback only
 const printed=useMemo(()=>range.valid?rows.slice(range.first-1,range.last):[],[rows,range.valid,range.first,range.last]);
 const analysis=useMemo(()=>pdfQuality(headers,rows),[headers,rows]);
 const layoutState=useMemo(()=>{if(!range.valid)return {layout:null,error:range.error};try{return {layout:planPrintLayout(headers,printed,effectiveOrientation),error:''};}catch(e){return {layout:null,error:e instanceof Error?e.message:'Unable to lay out this PDF.'};}},[range.valid,range.error,headers,printed,effectiveOrientation]);
 const groups=layoutState.layout?.bands.length??0,large=mode==='full'&&range.valid&&(range.count>100||groups>1);
 const [pdfBusy,setPdfBusy]=useState(false),[pdfInfo,setPdfInfo]=useState('');
 const pdfWorker=useRef<Worker|null>(null),job=useRef(0),pdfMounted=useRef(true),cancelPdf=useRef<(()=>void)|null>(null);
 useEffect(()=>{pdfMounted.current=true;return()=>{pdfMounted.current=false;cancelPdf.current?.();pdfWorker.current?.terminate();job.current++;};},[]);
 const categoryStatus=useMemo(()=>pdfStatusDistribution(headers,rows),[headers,rows]);
 useEffect(()=>{cancelPdf.current?.();setConfirmed(false);setStatus('');setPdfInfo('');},[rows,range.first,range.last,mode,orientation,density,includeSummary,title]);
 const directValid=range.valid&&(!large||confirmed)&&!pdfBusy;
 const valid=directValid&&!!layoutState.layout;
 const filterChange=(index:number,patch:Partial<RowFilter>)=>setFilters(old=>old.map((f,i)=>i===index?{...f,...patch}:f));
 const html=()=>printHtml(title.trim()||'SmartData AI — Filtered table',table.file+' / '+table.sheet,headers,printed,pdfScope(range.first,range.last,rows.length,table.rows.length,headers.length),effectiveOrientation,{summary:mode==='summary'||includeSummary?analysis:undefined,sourceRows:table.rows.length,firstRow:range.first,layout:layoutState.layout??undefined});
 const directPdf=(preview:boolean)=>{
  if(!directValid)return;
  const popup=preview?window.open('','_blank'):null;
  if(preview&&!popup){setStatus('Preview window blocked. Allow pop-ups or use Download PDF.');return;}
  if(popup){popup.opener=null;popup.document.title='Preparing PDF';popup.document.body.textContent='Preparing your SmartData AI PDF…';}
  const request:ProfessionalPdfInput={title:title.trim()||'SmartData AI — Filtered table',source:table.file+' / '+table.sheet,headers,rows:printed,firstRow:range.first,matchingRows:rows.length,sourceRows:table.rows.length,orientation,density,summary:mode==='summary'||includeSummary?analysis:undefined,status:categoryStatus};
  setPdfBusy(true);setPdfInfo('');setStatus('Preparing PDF…');
  const current=++job.current;
  let w:Worker;
  try{w=new Worker(new URL('./professionalPdfWorker.ts',import.meta.url),{type:'module'});}catch{popup?.close();setPdfBusy(false);setStatus('PDF generator could not start. Retry or use Print / HTML export.');return;}
  pdfWorker.current=w;
  let timer:number;
  const finish=()=>{window.clearTimeout(timer);w.terminate();if(pdfWorker.current===w){pdfWorker.current=null;cancelPdf.current=null;}if(pdfMounted.current&&current===job.current)setPdfBusy(false);};
  const failure=(message:string)=>{finish();popup?.close();if(pdfMounted.current&&current===job.current)setStatus(message);};
  cancelPdf.current=()=>{finish();popup?.close();job.current++;};
  timer=window.setTimeout(()=>failure('PDF preparation took too long. Try a smaller range or use Print / HTML export.'),120000);
  w.onerror=()=>failure('PDF generator stopped unexpectedly. Try a smaller range or use Print / HTML export.');
  w.onmessage=(e:MessageEvent<{type:string;message?:string;result?:ProfessionalPdfResult}>)=>{
   if(!pdfMounted.current||current!==job.current){finish();popup?.close();return;}
   const data=e.data;
   if(data.type==='progress'){setStatus(data.message||'Preparing PDF…');return;}
   if(data.type==='error'||!data.result){failure(data.message||'PDF generation failed. Try Print / HTML export.');return;}
   const result=data.result;finish();
   const blob=new Blob([new Uint8Array(result.bytes)],{type:'application/pdf'});
   if(popup&&!popup.closed){const url=URL.createObjectURL(blob);popup.location.replace(url);window.setTimeout(()=>URL.revokeObjectURL(url),300000);}
   else download(blob,safeName(request.title)+'.pdf');
   const info=fmt(result.pages.length)+' page(s) · A4 '+result.orientation+' · '+fmt(request.rows.length)+' rows · '+fmt(result.groups)+' column group(s)';
   setPdfInfo(info);setStatus(popup&&!popup.closed?'PDF prepared. Use the viewer’s print or download controls.':'PDF downloaded.');
  };
  w.postMessage(request);
 };
 const print=()=>{if(!valid)return;const popup=window.open('','_blank');if(!popup){setStatus('Print window blocked. Allow pop-ups or download the print-ready HTML, open it and use Print / Save as PDF.');return;}try{popup.opener=null;popup.document.open();popup.document.write(html());popup.document.close();popup.focus();let started=false;const startPrint=()=>{if(started||popup.closed)return;started=true;try{popup.print();}catch{setStatus('Use the new tab’s print menu to Save as PDF.');}};const fallback=window.setTimeout(startPrint,1500);const waitForLayout=()=>popup.requestAnimationFrame(()=>popup.requestAnimationFrame(()=>{window.clearTimeout(fallback);startPrint();}));if(popup.document.fonts)void popup.document.fonts.ready.then(waitForLayout,waitForLayout);else waitForLayout();setStatus('In the print dialog, select Save as PDF. Keep the recommended A4 '+effectiveOrientation+' layout. Actual page count depends on the print settings.');}catch{popup.close();setStatus('Unable to open print preview. Download print-ready HTML instead.');}};
 return <>
  <div className="panel tool-panel">
   <div className="tool-table-head"><div><h2>Filter &amp; sort rows</h2><p className="tool-help">Filters use case-insensitive text matching and are combined with AND. Source rows exclude the header and completely empty trailing rows.</p></div><button className="btn" onClick={()=>{setQuery('');setFilters([]);setSort(-1);setDirection('asc');setStart('1');setEnd('');}}>Reset filters</button></div>
   <div className="tool-form"><label className="tool-field">Search all columns<input className="select" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search table"/></label><label className="tool-field">Sort by<select className="select" value={sort} onChange={e=>setSort(+e.target.value)}><option value={-1}>Original row order</option>{table.headers.map((h,i)=><option key={i} value={i}>{h}</option>)}</select></label><label className="tool-field">Sort direction<select className="select" value={direction} onChange={e=>setDirection(e.target.value as 'asc'|'desc')}><option value="asc">Ascending</option><option value="desc">Descending</option></select></label></div>
   {filters.map((f,i)=><div className="tool-filter" key={i}><label className="tool-field">Column<select className="select" value={f.column} onChange={e=>filterChange(i,{column:+e.target.value})}>{table.headers.map((h,j)=><option value={j} key={j}>{h}</option>)}</select></label><label className="tool-field">Condition<select className="select" value={f.op} onChange={e=>filterChange(i,{op:e.target.value as RowFilter['op']})}><option value="contains">Contains</option><option value="equals">Equals</option><option value="not-contains">Does not contain</option><option value="empty">Is empty</option><option value="nonempty">Is not empty</option></select></label><label className="tool-field">Value<input className="select" value={f.value} disabled={f.op==='empty'||f.op==='nonempty'} onChange={e=>filterChange(i,{value:e.target.value})}/></label><button className="btn" aria-label={'Remove filter '+(i+1)} onClick={()=>setFilters(p=>p.filter((_,j)=>j!==i))}>Remove</button></div>)}
   <button className="btn" disabled={filters.length>=10} onClick={()=>setFilters(p=>[...p,{column:0,op:'contains',value:''}])}>+ Add column filter</button>
  </div>
  <Stats items={[['Source rows',table.rows.length],['Matching rows',rows.length],['Selected columns',columns.length]]}/>
  <div className="panel tool-panel">
   <div className="tool-table-head"><div><h2>PDF layout &amp; export</h2><p className="tool-help">Generate a page-fit PDF with actual page numbers and repeated table headers. Auto layout chooses a suitable A4 orientation; very wide tables use numbered column groups.</p></div></div>
   <div className="tool-form">
    <label className="tool-field">Report title<input className="select" value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label className="tool-field">Export mode<select className="select" value={mode} onChange={e=>{setMode(e.target.value as ExportMode);setStart('1');setEnd('');setConfirmed(false);}}><option value="summary">Summary + first 100 rows (sample only)</option><option value="full">Full Data Export</option></select></label>
    <label className="tool-field">Page orientation<select className="select" value={orientation} disabled={pdfBusy} onChange={e=>setOrientation(e.target.value as PdfOrientation)}><option value="auto">Auto fit (recommended)</option><option value="portrait">A4 portrait</option><option value="landscape">A4 landscape</option></select></label>
    <label className="tool-field">Row spacing<select className="select" value={density} disabled={pdfBusy} onChange={e=>setDensity(e.target.value as PdfDensity)}><option value="compact">Compact (more rows)</option><option value="standard">Standard</option><option value="comfortable">Comfortable</option></select></label>
    {mode==='full'&&<><label className="tool-field">First matching row<input className="select" inputMode="numeric" type="number" min="1" max={rows.length} value={start} onChange={e=>setStart(e.target.value)}/></label><label className="tool-field">Last matching row<input className="select" inputMode="numeric" type="number" min="1" max={rows.length} placeholder={'All ('+fmt(rows.length)+')'} value={end} onChange={e=>setEnd(e.target.value)}/></label></>}
   </div>
   {mode==='full'?<label className="pdf-option"><input type="checkbox" checked={includeSummary} onChange={e=>setIncludeSummary(e.target.checked)}/>Include executive summary and data quality banner</label>:<p className="tool-help">First {fmt(Math.min(rows.length,100))} matching rows in the current sort order. The summary covers all matching rows, including rows outside the sample.</p>}
   <details className="tool-details" open><summary>Choose columns ({columns.length} of {table.headers.length})</summary><div className="actions" style={{margin:'10px 0'}}><button className="btn" onClick={()=>setSelected(table.headers.map((_,i)=>i))}>Select all</button><button className="btn" onClick={()=>setSelected(table.headers.slice(0,6).map((_,i)=>i))}>First 6 columns</button><button className="btn" onClick={()=>setSelected([])}>Clear selection</button></div><div className="tool-checks column-picks">{table.headers.map((h,i)=><label key={i}><input type="checkbox" checked={selected.includes(i)} onChange={e=>setSelected(p=>e.target.checked?[...p,i]:p.filter(j=>j!==i))}/>{h}</label>)}</div></details>
   <details className="tool-details pdf-quality-review"><summary>Executive summary / Data quality preview</summary><p className="tool-help">All {fmt(analysis.rowCount)} matching rows · {headers.length} selected columns. Hints only; raw values are not changed.</p>
    <Stats items={[['Missing cells',analysis.missingCells],['Empty columns',analysis.emptyColumns],['Inconsistent categories',analysis.inconsistentColumns]]}/>
    {analysis.kpis.length>0&&<div className="pdf-kpi-grid">{analysis.kpis.slice(0,6).map(k=><div key={k.header} className="panel"><span>{k.header} · Average</span><b>{formatPdfMetric(k.average,k.unit)}</b><span>Min {formatPdfMetric(k.min,k.unit)} · Max {formatPdfMetric(k.max,k.unit)} · n={fmt(k.count)}</span></div>)}</div>}
    <div className="tool-scroll" tabIndex={0} aria-label="Data quality by selected column"><table><thead><tr><th>Column</th><th>Missing</th><th>Missing %</th><th>Review notes</th></tr></thead><tbody>{analysis.columns.map(c=><tr key={c.header}><td>{c.header}</td><td className="numeric-cell">{fmt(c.missing)}</td><td className="numeric-cell">{c.missingPct===null?'N/A':c.missingPct.toFixed(2)+'%'}</td><td className="pdf-quality-note">{c.hints.join(' ')||'No missing values or detected category variants'}</td></tr>)}</tbody></table></div>
   </details>
   <div className="pdf-export-scope" role="status">{range.valid?<><b>{pdfScope(range.first,range.last,rows.length,table.rows.length,headers.length)}</b><span>{fmt(range.count)} raw rows will be exported; CSV includes all matching rows.</span></>:<b>{range.error}</b>}{pdfInfo&&<span>{pdfInfo}</span>}</div>
   {large&&<label className="pdf-option pdf-caution"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I understand this full export can produce a large, multi-page PDF.</label>}
   <div className="actions"><button className="btn primary" disabled={!directValid} onClick={()=>directPdf(false)}>{pdfBusy?'Preparing PDF…':'Download PDF'}</button><button className="btn" disabled={!directValid} onClick={()=>directPdf(true)}>Preview PDF</button><button className="btn" disabled={!valid} onClick={print}>Browser print (fallback)</button><button className="btn" disabled={!valid} onClick={()=>download(new Blob([html()],{type:'text/html;charset=utf-8'}),safeName(title||'filtered-table')+'.html')}>Download print-ready HTML</button><button className="btn" disabled={!columns.length||!rows.length} onClick={()=>download(new Blob([makeCsv(headers,rows)],{type:'text/csv;charset=utf-8'}),safeName(title||'filtered-table')+'-filtered.csv')}>Download filtered CSV</button></div>
   {status&&<p role="status" className="tool-help">{status}</p>}{pdfBusy&&<progress aria-label="Preparing PDF"/>}<p className="tool-help">Direct PDF uses fixed A4 pages. Browser print / HTML is a separate fallback, with browser-controlled pagination and broader system font support.</p>{layoutState.error&&range.valid&&<p className="tool-help">Browser print fallback: {layoutState.error}</p>}
  </div>
  <ToolTable headers={headers} rows={rows}/>
 </>;
}
export default function ClientTools({kind}:{kind:ToolKind}){
 const [tables,setTables]=useState<SheetTable[]>([]),[active,setActive]=useState(''),[issues,setIssues]=useState<string[]>([]),[busy,setBusy]=useState(''),[loaded,setLoaded]=useState<string[]>([]);
 const worker=useRef<Worker|null>(null),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;worker.current?.terminate();};},[]);
 const importFiles=async(files:File[])=>{
  if(!files.length||busy)return;setIssues([]);let next=[...tables],notes:string[]=[],names=[...loaded],cells=next.reduce((n,t)=>n+t.rows.length*t.headers.length,0);
  for(const [i,file] of files.entries()){
   if(!mounted.current)return;
   const key=file.name+'|'+file.size+'|'+file.lastModified;if(names.includes(key)){notes.push(file.name+': already loaded.');continue;}
   if(!/\.(xlsx|xls|csv|tsv)$/i.test(file.name)||file.size>MAX_FILE_BYTES){notes.push(file.name+': use Excel (.xls/.xlsx), CSV or TSV up to 25 MB per file.');continue;}
   setBusy('Reading '+(i+1)+' of '+files.length+' · '+file.name);
   try{
    const result=await new Promise<{tables:SheetTable[];issues:string[]}>((resolve,reject)=>{const w=new Worker(new URL('./clientToolWorker.ts',import.meta.url),{type:'module'});worker.current=w;const timer=setTimeout(()=>{w.terminate();reject(Error('Reading took too long. Try a smaller file.'));},90000);w.onmessage=e=>{clearTimeout(timer);w.terminate();resolve(e.data);};w.onerror=()=>{clearTimeout(timer);w.terminate();reject(Error('Could not read this file safely.'));};w.postMessage({file,id:crypto.randomUUID(),preserveHiddenNumbers:kind==='pdf'});});
    if(!mounted.current)return;notes.push(...result.issues);let kept=false;
    for(const t of result.tables){const size=t.rows.length*t.headers.length;if(cells+size>MAX_CELLS){notes.push(t.file+' / '+t.sheet+': browser session cell limit reached.');continue;}cells+=size;next.push(t);kept=true;}
    if(kept)names.push(key);
   }catch(e){notes.push(file.name+': '+(e instanceof Error?e.message:'Could not read file.'));}
  }
  if(!mounted.current)return;setTables(next);setLoaded(names);setIssues(notes);setActive(p=>p||next[0]?.id||'');setBusy('');
 };
 const visibleTables=useMemo(()=>kind==='pdf'?tables.map(preparePdfTable):tables,[tables,kind]);
 const table=visibleTables.find(t=>t.id===active)||visibleTables[0];
 return <section className="client-tool"><div className="head"><div><div className="eyebrow">✦ SMARTDATA TOOLS</div><h1>{kind==='cleaning'?'Data Cleaning':'Excel / CSV to PDF'}</h1><p className="tool-help">{kind==='cleaning'?'Clean spreadsheets and download accurate, reusable data.':'Filter spreadsheets and create a professional paginated PDF report.'}</p></div><span className="tool-badge">Private browser processing</span></div>
 <div className="panel tool-upload"><div><h2>{tables.length?'Add more spreadsheets':'Choose Excel or CSV files'}</h2><p className="tool-help">Excel, CSV, TSV · multiple files and sheets · up to 25 MB per file, 200,000 rows per table and 2 million cells per session.</p><p className="tool-help">Files are not sent to the server or saved in the analytics workspace. Leaving this tool clears the temporary files. For larger CSV/TSV PDF exports, use the server-assisted converter below. Archives belong in Analytics.</p></div><div className="actions"><label className={'btn primary tool-file'+(busy?' disabled':'')}>{busy?'Reading files…':'+ Choose files'}<input type="file" multiple accept=".csv,.tsv,.xls,.xlsx" disabled={!!busy} onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';void importFiles(files);}}/></label><button className="btn" disabled={!!busy||(!tables.length&&!issues.length)} onClick={()=>{setTables([]);setLoaded([]);setActive('');setIssues([]);}}>Clear tool files</button></div>{busy&&<div className="tool-loading" role="status">{busy}<progress/></div>}</div>
 {kind==='pdf'&&<BulkPdf/>}
 {issues.length>0&&<details className="panel tool-details" open><summary>Import notes ({issues.length})</summary><ul>{issues.map((s,i)=><li key={i}>{s}</li>)}</ul></details>}
 {table?<><div className="panel tool-panel"><label className="tool-field">Active file / sheet<select className="select" value={table.id} onChange={e=>setActive(e.target.value)}>{visibleTables.map(t=><option key={t.id} value={t.id}>{t.file} / {t.sheet} · {fmt(t.rows.length)} rows</option>)}</select></label>{table.notes.map((s,i)=><p className="tool-help" key={i}>{s}</p>)}</div>{kind==='cleaning'?<Cleaning key={table.id} table={table}/>:<PdfTool key={table.id} table={table}/>}</>:<div className="empty tool-empty"><div className="tool-empty-icon">{kind==='cleaning'?'▦':'▤'}</div><h2>{kind==='cleaning'?'Your cleaning workspace is ready':'Your PDF workspace is ready'}</h2><p>{kind==='cleaning'?'Import a spreadsheet to review cleaning rules, duplicates, missing cells and export the cleaned result.':'Import a spreadsheet to select columns, filter rows, preview and download a professional PDF.'}</p></div>}</section>;
}
