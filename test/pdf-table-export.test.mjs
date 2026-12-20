import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tableFromMatrix,parseDelimited,filterRows,makeCsv} from '../src/components/clientToolData.ts';
import {preparePdfTable,pdfRange,pdfScope,parsePdfNumber,pdfCellKind,pdfColumnKind,pdfDisplayValue,pdfQuality,formatPdfMetric,planPrintLayout,printHtml} from '../src/components/pdfTableExport.ts';
const retailHeaders=['Product ID','Product Name','Unit Cost','','Stock Quantity','Reorder Point','Stock Status','pincode'];
const retailRows=Array.from({length:21},(_,i)=>['PRD-'+(1029+i),'Retail item '+(i+1),'$11.88','',String(20+i),'10',i%2?'In Stock':'Reorder','']);
const retailInput=()=>tableFromMatrix([retailHeaders,...retailRows,['',' ','','','','','',''],['','','','','','','','']], '01 Retail Inventory.xlsx','Retail Inventory','retail');
test('21 records plus header and trailing blanks display Rows 1–21 of 21; no change to original',()=>{
 const raw=retailInput(),t=preparePdfTable(raw);
 assert.equal(raw.rows.length,23);assert.equal(t.rows.length,21);
 assert.equal(t.headers.length,7);assert.ok(!t.headers.includes('Column 4'));assert.ok(t.headers.includes('pincode'));
 assert.equal(t.rows[0][0],'PRD-1029');assert.equal(t.rows[0][2],'$11.88');assert.equal(t.rows[0][4],'10');assert.equal(t.rows[0][5],'Reorder');
 assert.equal(raw.headers.length,8);assert.equal(raw.rows[22].length,8);
 const rows=filterRows(t.rows,'',[],-1,'asc'),r=pdfRange(rows.length,t.headers.length,'summary','1','');
 assert.deepEqual(r,{first:1,last:21,count:21,valid:true,error:''});
 assert.equal(pdfScope(r.first,r.last,rows.length,t.rows.length,t.headers.length),'Rows 1–21 of 21 matching rows · 21 source rows · 7 selected columns');
 assert.ok(t.notes.some(n=>n.includes('2 completely empty trailing')));assert.ok(t.notes.some(n=>n.includes('1 unnamed empty spacer')));
});
test('blank interior rows, named empty columns and unnamed populated columns are preserved',()=>{
 const raw=tableFromMatrix([['ID','','pincode','','Status'],['001','real value','','','Active'],['','','','',''],['002','','','','Inactive'],['','','','','']], 'churn.csv','CSV','churn');
 const t=preparePdfTable(raw);
 assert.deepEqual(t.headers,['ID','Column 2','pincode','Status']);assert.equal(t.rows.length,3);
 assert.deepEqual(t.rows[1],['','','','']);assert.equal(t.rows[2][3],'Inactive');
 const csv=makeCsv(t.headers,t.rows);assert.match(csv,/"pincode"/);assert.match(csv,/"real value"/);
 const explicit=preparePdfTable(tableFromMatrix([['Column 2','Name'],['','A']], 'x','s','1'));
 assert.deepEqual(explicit.headers,['Column 2','Name']); // named field, never guessed spacer
 const only=preparePdfTable(tableFromMatrix([['ID','Name'],['','']], 'x','s','2'));
 assert.equal(only.rows.length,0);assert.equal(pdfRange(0,2,'summary','1','').valid,false);
});
test('CSV and actual Excel worker trailing range produce the same corrected counts',async()=>{
 const csv=tableFromMatrix(parseDelimited('ID,Amount\r\n0007,$11.88\r\n0008,$2.30\r\n,\r\n\r\n'), 'x.csv','CSV','1');
 assert.equal(preparePdfTable(csv).rows.length,2);
 const XLSX=await import('xlsx');
 let output;
 globalThis.self={postMessage:data=>{output=data;}};
 try{
  await import('../src/components/clientToolWorker.ts');
  const wb=XLSX.utils.book_new(), ws=XLSX.utils.aoa_to_sheet([retailHeaders,...retailRows]);
  // Formatted workbook used range contains extra trailing blanks and spacer columns.
  ws['!ref']='A1:I24';ws.I24={t:'s',v:''};
  XLSX.utils.book_append_sheet(wb,ws,'Inventory');
  await self.onmessage({data:{file:new File([XLSX.write(wb,{bookType:'xlsx',type:'array'})],'fixture.xlsx'),id:'retail'}});
  assert.equal(output.issues.length,0);assert.equal(output.tables.length,1);
  const t=preparePdfTable(output.tables[0]);assert.equal(t.rows.length,21);assert.equal(t.headers.length,7);
 }finally{delete globalThis.self;}
});
test('default compact report uses at most 100 sorted matching rows; full export explicit and safe',()=>{
 const matches=1350,columns=7;
 assert.equal(pdfRange(matches,columns,'summary','900','1200').count,100);
 assert.equal(pdfRange(matches,columns,'full','1','').count,1350);
 assert.equal(pdfRange(matches,columns,'full','101','200').count,100);
 assert.equal(pdfRange(2001,1,'full','1','').valid,false);
 assert.equal(pdfRange(2000,13,'full','1','').valid,false);
 assert.equal(pdfRange(matches,columns,'full','0','42').valid,false);
 assert.equal(pdfRange(matches,0,'summary','1','').valid,false);
 // Filtering and sorting happen before sampling.
 const rows=Array.from({length:150},(_,i)=>[String(i+1),i%2?'A':'B']);
 const filtered=filterRows(rows,'a',[],0,'desc'),r=pdfRange(filtered.length,2,'summary','1','');
 assert.equal(r.count,75);assert.equal(filtered[0][0],'150');
});
test('quality hints use exact matching rows, preserve aliases, flag pincode and skip IDs, coordinates and dates as KPIs',()=>{
 const headers=['Customer ID','Gender','pincode','Monthly Charges','Order Date','geolocation_lat','Status','Mixed Currency','Missing'];
 const rows=[['001','Male','','$11.88','9/5/2012','-23.4','Active','$5',''],['002','Men','','$8.12','9/6/2012','-23.5',' active ','€5','x'],['003','Female','','$20.00','9/7/2012','-23.6','Active','$5',''],['004','Women','','','9/8/2012','-23.7','Active','$5','']];
 const copy=JSON.stringify(rows),q=pdfQuality(headers,rows);
 assert.equal(JSON.stringify(rows),copy);
 assert.equal(q.rowCount,4);assert.equal(q.columns[2].missingPct,100);assert.equal(q.columns[2].empty,true);assert.equal(q.emptyColumns,1);
 assert.equal(q.columns[3].missingPct,25);assert.equal(q.columns[8].missingPct,75);
 assert.ok(q.columns[1].hints.some(h=>h.includes('Male vs Men')));assert.ok(q.columns[1].hints.some(h=>h.includes('Female vs Women')));
 assert.ok(q.columns[6].hints.some(h=>h.includes('Case/spacing')));
 assert.deepEqual(q.kpis.map(k=>k.header),['Monthly Charges']);
 assert.equal(q.kpis[0].count,3);assert.equal(formatPdfMetric(q.kpis[0].average,q.kpis[0].unit),'$13.33');
 assert.equal(pdfQuality(['x'],[]).columns[0].missingPct,null);
});
test('ID, date and currencies are directionally isolated without changing source values',()=>{
 assert.equal(pdfCellKind('Product ID','PRD-1029'),'id');assert.equal(pdfCellKind('Order ID','000123'),'id');
 assert.equal(pdfCellKind('Unit Cost','$11.88'),'number');assert.equal(pdfCellKind('Stock Status','In Stock'),'text');
 assert.deepEqual(parsePdfNumber('₹1,00,000.50'),{unit:'₹',value:100000.5});
 assert.deepEqual(parsePdfNumber('($11.88)'),{unit:'$',value:-11.88});
 assert.deepEqual(parsePdfNumber('11.88 $'),{unit:'$',value:11.88});
 assert.equal(parsePdfNumber('PRD-1029'),null);assert.equal(parsePdfNumber('(-12)'),null);assert.equal(parsePdfNumber('+$-12'),null);
 const html=printHtml('Inventory','fixture',['Product ID','Unit Cost'],[['PRD-1029','$11.88']],'Rows 1–1','portrait');
 assert.match(html,/class="fixed id" dir="ltr"><bdi dir="ltr" class="cell-token">PRD-1029<\/bdi><\/td>/);
 assert.match(html,/class="fixed number" dir="ltr"><bdi dir="ltr" class="cell-token">\$11\.88<\/bdi><\/td>/);
 assert.match(html,/white-space:nowrap;direction:ltr;unicode-bidi:isolate/);
});
test('wide PDF layout uses landscape, explicit fixed widths and complete column groups',()=>{
 const t=preparePdfTable(retailInput()),layout=planPrintLayout(t.headers,t.rows,'portrait');
 assert.equal(layout.orientation,'landscape');assert.deepEqual(layout.bands.flatMap(b=>b.columns),t.headers.map((_,i)=>i));
 for(const b of layout.bands)assert.ok(Math.abs(b.widths.reduce((a,n)=>a+n,0)-100)<1e-9);
 const wideHeaders=Array.from({length:25},(_,i)=>'Column '+(i+1)),rows=[wideHeaders.map((_,i)=>'Value '+i)];
 const wide=planPrintLayout(wideHeaders,rows,'portrait');assert.equal(wide.orientation,'landscape');assert.ok(wide.bands.length>1);
 assert.deepEqual(wide.bands.flatMap(b=>b.columns),wideHeaders.map((_,i)=>i));assert.ok(wide.bands.every(b=>b.rowIndex));
 const html=printHtml('Wide','fixture',wideHeaders,rows,'Rows 11–11','portrait',{firstRow:11,layout:wide});
 assert.equal((html.match(/<colgroup>/g)||[]).length,wide.bands.length);
 assert.equal((html.match(/<th scope="col" class="number">Row #<\/th>/g)||[]).length,wide.bands.length);
 assert.match(html,/class="fixed number" dir="ltr">11<\/td>/);
 assert.match(html,/@page\{size:A4 landscape/);assert.match(html,/table-layout:fixed;width:100%;border-collapse:collapse/);
 assert.match(html,/thead\{display:table-header-group\}/);assert.match(html,/page-break-inside:avoid/);
 for(let i=1;i<=25;i++)assert.ok(html.includes('>Column '+i+'</th>'));
 for(let i=0;i<25;i++)assert.ok(html.includes('>Value '+i+'</td>'));
 assert.throws(()=>planPrintLayout(['Product ID'],[['A'.repeat(200)]],'portrait'),/too wide/);
 assert.throws(()=>planPrintLayout(['Note'],[['text '.repeat(10000)]],'portrait'),/exceed one A4 page/);
});
test('executive summary precedes raw data, counts full filtered scope; untrusted text escaped and offline CSP intact',()=>{
 const headers=['Customer ID','Gender','pincode','Charge','Note'], rows=Array.from({length:150},(_,i)=>[String(i+1),i%2?'Male':'Men','','$11.88','<img src=x onerror=alert(1)>']);
 const q=pdfQuality(headers,rows),html=printHtml('Churn <script>','file',headers,rows.slice(0,100),pdfScope(1,100,150,150,5),'portrait',{summary:q,sourceRows:150});
 assert.ok(html.indexOf('Executive summary / Data quality')<html.indexOf('<table class="data-table">'));
 assert.match(html,/150 matching rows, out of 150 source rows; 100 raw rows printed/);
 assert.match(html,/150 \(100\.00%\)/);assert.match(html,/Male vs Men/);assert.match(html,/\$11\.88/);
 assert.equal((html.match(/<tbody class="print-row/g)||[]).length,100);assert.equal((html.match(/<tr>/g)||[]).length,101);
 assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img '));assert.match(html,/default-src 'none'/);
 const rawOnly=printHtml('Churn','file',headers,rows,'All data','portrait');assert.ok(!rawOnly.includes('Executive summary / Data quality'));assert.equal((rawOnly.match(/<tr>/g)||[]).length,151);
 const ui=readFileSync(new URL('../src/components/ClientTools.tsx',import.meta.url),'utf8');
 assert.match(ui,/useState<ExportMode>\('summary'\)/);assert.match(ui,/Summary \+ Top 100 Rows/);assert.match(ui,/Full Data Export/);assert.match(ui,/large&&<label/);
});

test('11-column inventory export stays in one landscape band and aligns every header with its cells',()=>{
 const headers=['Product ID','Product Name','Category','Supplier Name','Unit Cost','Retail Price','Opening Stock','Units Sold','Closing Stock','Reorder Point','Stock Status'];
 const values=['PRD-1029','Premium Garden Tool Set','Home & Garden','Northwest Wholesale','$11.88','$23.99','120','45','75','20','In Stock'];
 const raw=tableFromMatrix([[...headers.slice(0,6),'',...headers.slice(6)],[...values.slice(0,6),'',...values.slice(6)],[...values.slice(0,6),'',...values.slice(6)]],'inventory.xlsx','Inventory','1');
 const t=preparePdfTable(raw);
 assert.deepEqual(t.headers,headers);assert.deepEqual(t.rows[0],values);
 const layout=planPrintLayout(t.headers,t.rows,'portrait');
 assert.equal(layout.orientation,'landscape');assert.equal(layout.bands.length,1);assert.equal(layout.bands[0].rowIndex,false);
 assert.equal(layout.bands[0].widths.length,11);assert.ok(Math.abs(layout.bands[0].widths.reduce((a,b)=>a+b,0)-100)<1e-9);
 assert.deepEqual(layout.columnKinds,['id','text','text','text','number','number','number','number','number','number','status']);
 const html=printHtml('Inventory','fixture',t.headers,t.rows,'Rows 1–2 of 2','portrait',{layout});
 assert.match(html,/@page\{size:A4 landscape;margin:12mm\}/);
 assert.match(html,/padding:6px 8px;text-align:left;vertical-align:middle/);
 assert.match(html,/\.data-table th\.number,\.data-table td\.number,\.data-table th\.id,\.data-table td\.id,\.data-table th\.status,\.data-table td\.status\{text-align:center\}/);
 assert.equal((html.match(/<col style=/g)||[]).length,11);
 assert.equal((html.match(/<th scope="col"/g)||[]).length,11);
 for(const label of headers.slice(4,10))assert.ok(html.includes('<th scope="col" class="number">'+label+'</th>'));
 for(const label of headers.slice(1,4))assert.ok(html.includes('<th scope="col">'+label+'</th>'));
 assert.ok(html.includes('<th scope="col" class="id">Product ID</th>'));
 assert.ok(html.includes('<th scope="col" class="status">Stock Status</th>'));
 assert.ok(html.includes('<td class="status">In Stock</td>'));
 assert.ok(html.includes('<td>Northwest Wholesale</td>'));
 assert.ok(html.includes('<td class="fixed number" dir="ltr"><bdi dir="ltr" class="cell-token">$11.88</bdi></td>'));
 assert.ok(html.includes('<td class="fixed id" dir="ltr"><bdi dir="ltr" class="cell-token">PRD-1029</bdi></td>'));
 assert.match(html,/white-space:nowrap;direction:ltr;unicode-bidi:isolate/);
 assert.match(html,/thead\{display:table-header-group\}/);
 assert.match(html,/tr\{break-inside:avoid;page-break-inside:avoid\}/);
 assert.ok(!html.includes('Column group 1'));assert.ok(!html.includes('>Row #</th>'));
});
test('semantic numeric columns align blank cells; inferred measures and names use consistent column styling',()=>{
 const headers=['Unit Cost','Score','Product Name','Category','Supplier Name','Stock Status'];
 const rows=[['$0.00','42','123','01','0007','Out of Stock'],['','-2.5','456','02','0008',''],['N/A','','789','03','0009','Reorder']];
 assert.deepEqual(headers.map((h,i)=>pdfColumnKind(h,rows,i)),['number','number','text','text','text','status']);
 const html=printHtml('Inventory','fixture',headers,rows,'Rows 1–3','landscape');
 assert.ok(html.includes('<th scope="col" class="number">Score</th>'));
 assert.ok(html.includes('<td class="fixed number" dir="ltr"><span class="missing-marker"'));
 assert.ok(html.includes('<td class="fixed number" dir="ltr"><bdi dir="ltr" class="cell-token">N/A</bdi></td>'));
 assert.ok(html.includes('<td>0007</td>'));assert.ok(html.includes('<td class="status"><span class="missing-marker"'));
 const ui=readFileSync(new URL('../src/components/ClientTools.tsx',import.meta.url),'utf8');
 assert.match(ui,/useState<Orientation>\('landscape'\)/);
});

test('display-only dollar normalization preserves exact digits, signs and other currencies',()=>{
 for(const [raw,display] of [['12.71 $','$12.71'],['10.27$','$10.27'],['$12.71','$12.71'],['$12','$12.00'],['$12.7','$12.70'],['12.71235 $','$12.71235'],['$1,234.50','$1,234.50'],['(12.71 $)','-$12.71'],['$-10.27','-$10.27'],['+10.27 $','+$10.27'],['0 $','$0.00'],['.50 $','$0.50'],['10.27 USD','US$10.27'],['10.27 CA$','CA$10.27'],['12.71 ₹','12.71 ₹'],['12.71','12.71'],['N/A','N/A']]){
  assert.equal(pdfDisplayValue('Unit Cost',raw,'number'),display,raw);
 }
 assert.equal(pdfDisplayValue('Product ID','PRD-1052','id'),'PRD-1052');
 assert.equal(pdfDisplayValue('Product Name','12.71 $','text'),'12.71 $');
 assert.equal(pdfDisplayValue('Units Sold','0','number'),'0');
 assert.equal(pdfDisplayValue('Units Sold','  ','number'),'—');
});
test('1,000-row inventory scope, missing counts, currency placement and category wrapping are preserved',()=>{
 const headers=['Product ID','Product Name','Category','Supplier Name','Unit Cost','Retail Price','Opening Stock','Units Sold','Closing Stock','Reorder Point','Stock Status'];
 const rows=Array.from({length:1000},(_,i)=>['PRD-'+(1001+i),'Inventory item '+(i+1),i===7?'Home & Garden\nTools':i===10?'':'Household', 'Example Supplier',i%2?'12.71 $':'$12.71',i%2?'10.27 $':'$10.27','125',i===51?'   ':i===0?'0':'45','80','20','In Stock']);
 const original=JSON.stringify(rows),before=pdfQuality(headers,rows),range=pdfRange(1000,11,'full','1','');
 assert.equal(range.valid,true);assert.equal(range.count,1000);assert.equal(before.rowCount,1000);assert.equal(before.missingCells,2);
 assert.equal(before.columns[2].missing,1);assert.equal(before.columns[2].missingPct,0.1);
 assert.equal(before.columns[7].missing,1);assert.equal(before.columns[7].missingPct,0.1);
 assert.equal(before.kpis.find(k=>k.header==='Units Sold').count,999);
 assert.equal(before.kpis.find(k=>k.header==='Unit Cost').average,12.71);
 const layout=planPrintLayout(headers,rows,'landscape');
 assert.equal(layout.bands.length,1);assert.equal(layout.bands[0].columns.length,11);
 const html=printHtml('01 Retail Inventory — Retail Inventory','01 Retail Inventory.xlsx',headers,rows,pdfScope(1,1000,1000,1000,11),'landscape',{summary:before,sourceRows:1000,firstRow:1,layout});
 assert.equal(JSON.stringify(rows),original);assert.deepEqual(pdfQuality(headers,rows),before);
 assert.match(html,/Rows 1–1,000 of 1,000 matching rows · 1,000 source rows · 11 selected columns/);
 assert.match(html,/1,000 matching rows, out of 1,000 source rows; 1,000 raw rows printed/);
 assert.equal((html.match(/<tr>/g)||[]).length,1001);
 assert.equal((html.match(/class="missing-marker"/g)||[]).length,2);
 assert.match(html,/2 missing cell\(s\) in the printed rows/);
 const printedRows=[...html.matchAll(/<tbody[^>]*>([\s\S]*?)<\/tbody>/g)].map(m=>m[1]).join('');
 assert.ok(!/<td[^>]*>\s*<\/td>/.test(printedRows));
 assert.match(printedRows,/PRD-1008<\/bdi><\/td><td>Inventory item 8<\/td><td class="category-text">Home &amp; Garden Tools<\/td>/);
 assert.match(printedRows,/PRD-1011<\/bdi><\/td><td>Inventory item 11<\/td><td class="category-text"><span class="missing-marker"/);
 const row1052=printedRows.split('</tr>').find(s=>s.includes('PRD-1052'));
 assert.match(row1052,/class="fixed number" dir="ltr"><span class="missing-marker"/);
 assert.ok(!printedRows.includes('12.71 $'));assert.ok(!printedRows.includes('10.27 $'));
 assert.ok(printedRows.includes('>$12.71</bdi></td>'));assert.ok(printedRows.includes('>$10.27</bdi></td>'));assert.ok(printedRows.includes('>0</bdi></td>'));
 assert.match(html,/body\{font:10pt Arial,system-ui,sans-serif;color:#111827/);
 assert.match(html,/color:#111827;background:#fff/);
 assert.match(html,/border:0.65pt solid #9ca3af/);
 assert.match(html,/\.data-table tbody\.print-row\.even tr\{background:#f5f6f8\}/);
 assert.match(html,/\.data-table td.category-text\{white-space:normal;overflow-wrap:anywhere;word-break:normal;hyphens:none;line-height:1.4;text-align:left;vertical-align:middle\}/);
 assert.match(html,/thead\{display:table-header-group\}/);
 assert.match(html,/tr\{break-inside:avoid;page-break-inside:avoid\}/);
 assert.match(html,/default-src 'none'/);
 assert.equal(makeCsv(headers,rows).includes('"12.71 $"'),true);
});
test('missing marker count reflects the printed slice rather than changing executive summary totals',()=>{
 const headers=['Category','Units Sold'],rows=[['','0'],['Food',''],['Tools','50']];
 const q=pdfQuality(headers,rows),html=printHtml('Sample','fixture',headers,rows.slice(0,1),'Rows 1–1 of 3','landscape',{summary:q,sourceRows:3});
 assert.equal(q.missingCells,2);assert.match(html,/3 matching rows, out of 3 source rows; 1 raw rows printed/);
 assert.match(html,/1 missing cell\(s\) in the printed rows/);
 assert.equal((html.match(/class="missing-marker"/g)||[]).length,1);
});

test('Excel PDF import recovers actual formatted-hidden 9 and zero, leaves truly empty cells, and preserves the cleaning workflow',async()=>{
 const XLSX=await import('xlsx');
 const wb=XLSX.utils.book_new();
 const headers=['Product ID','Product Name','Category','Supplier Name','Unit Cost','Retail Price','Opening Stock','Units Sold','Closing Stock','Reorder Point','Stock Status'];
 const rows=Array.from({length:1000},(_,i)=>['PRD-'+(1001+i),'Inventory item '+(i+1),i%4?'Accessories':'Long category name that wraps cleanly','Example Supplier',i%2?'6.40 $':'$12.71',i%2?'10.27 $':'$10.27',125,i===51?9:i===52?0:i===53?null:45,80,20,'In Stock']);
 const ws=XLSX.utils.aoa_to_sheet([headers,...rows]);
 ws.H53.z=';;;';ws.H54.z='0;0;;@'; // exact raw numeric 9 and 0, display suppressed
 XLSX.utils.book_append_sheet(wb,ws,'Retail Inventory');
 const file=new File([XLSX.write(wb,{bookType:'xlsx',type:'array'})],'01 Retail Inventory.xlsx');
 let result;
 globalThis.self={postMessage:data=>{result=data;}};
 try{
  // The worker was loaded by an earlier test; reload under a distinct module URL.
  await import('../src/components/clientToolWorker.ts?pdf-hidden-numbers');
  await self.onmessage({data:{file,id:'cleaning'}});
  assert.equal(result.issues.length,0);assert.equal(result.tables[0].rows[51][7],'');assert.equal(result.tables[0].rows[52][7],'');
  await self.onmessage({data:{file,id:'pdf',preserveHiddenNumbers:true}});
  assert.equal(result.issues.length,0);
  const t=preparePdfTable(result.tables[0]);
  assert.equal(t.rows.length,1000);assert.equal(t.rows[51][0],'PRD-1052');assert.equal(t.rows[51][7],'9');assert.equal(t.rows[52][7],'0');assert.equal(t.rows[53][7],'');
  assert.ok(t.notes.some(n=>n.includes('2 hidden numeric')));
  const q=pdfQuality(t.headers,t.rows);
  assert.equal(q.columns[7].missing,1);assert.equal(q.kpis.find(k=>k.header==='Units Sold').count,999);
  const html=printHtml('01 Retail Inventory — Retail Inventory','fixture',t.headers,t.rows,pdfScope(1,1000,1000,1000,11),'landscape',{summary:q});
  const blocks=[...html.matchAll(/<tbody class="print-row(?: even)?" data-row="(\d+)">([\s\S]*?)<\/tbody>/g)];
  assert.equal(blocks.length,1000);
  blocks.forEach((m,i)=>{assert.equal(Number(m[1]),i+1);assert.equal((m[2].match(/<tr>/g)||[]).length,1);assert.equal((m[2].match(/<td(?: |>)/g)||[]).length,11);assert.ok(m[2].includes('PRD-'+(1001+i)));});
  assert.match(blocks[51][2],/>9<\/bdi><\/td>/);assert.match(blocks[52][2],/>0<\/bdi><\/td>/);
  assert.ok(!blocks[51][2].includes('missing-marker'));assert.ok(blocks[53][2].includes('missing-marker'));
  for(const identifier of [1017,1018,1019,1020,1021,1022,1023,1034]){
   const row=blocks[identifier-1001][2];assert.match(row,/class="cell-token">\$(?:6\.40|12\.71)<\/bdi>/);assert.match(row,/class="cell-token">\$10\.27<\/bdi>/);
  }
  assert.match(html,/<span class="summary-token">n=1,000<\/span>/);assert.match(html,/<span>0 \(0\.00%\)<\/span>/);
  assert.match(html,/<span>1 \(0\.10%\)<\/span>/);
  assert.match(html,/tbody\.print-row td\{break-inside:avoid;page-break-inside:avoid\}/);
  assert.match(html,/\.cell-token\{display:inline-block;white-space:nowrap;direction:ltr;unicode-bidi:isolate;overflow:visible/);
  assert.match(html,/\.data-table\{border-collapse:separate;border-spacing:0/);
  assert.ok(!html.includes('n-1,000'));assert.ok(!html.includes('0-0.00%'));
  assert.equal(pdfDisplayValue('Unit Cost','\u200f6.40 $\u202c','number'),'$6.40');
  assert.equal(pdfDisplayValue('Retail Price','\u202e$10.27\u202c','number'),'$10.27');
  // Small counts use the original numeric data, not a falsey test or guessed ID-specific fix.
  assert.deepEqual([0,1,9].map(n=>pdfDisplayValue('Units Sold',String(n),'number')),['0','1','9']);
 }finally{delete globalThis.self;}
});
