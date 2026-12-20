import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tableFromMatrix,parseDelimited,filterRows,makeCsv} from '../src/components/clientToolData.ts';
import {preparePdfTable,pdfRange,pdfScope,parsePdfNumber,pdfCellKind,pdfColumnKind,pdfQuality,formatPdfMetric,planPrintLayout,printHtml} from '../src/components/pdfTableExport.ts';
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
 assert.match(html,/class="fixed id" dir="ltr">PRD-1029<\/td>/);
 assert.match(html,/class="fixed number" dir="ltr">\$11\.88<\/td>/);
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
 assert.match(html,/150 · 100\.00%/);assert.match(html,/Male vs Men/);assert.match(html,/\$11\.88/);
 assert.equal((html.match(/<tbody>/g)||[]).length,1);assert.equal((html.match(/<tr>/g)||[]).length,101);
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
 assert.ok(html.includes('<td class="fixed number" dir="ltr">$11.88</td>'));
 assert.ok(html.includes('<td class="fixed id" dir="ltr">PRD-1029</td>'));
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
 assert.ok(html.includes('<td class="fixed number" dir="ltr"></td>'));
 assert.ok(html.includes('<td class="fixed number" dir="ltr">N/A</td>'));
 assert.ok(html.includes('<td>0007</td>'));assert.ok(html.includes('<td class="status"></td>'));
 const ui=readFileSync(new URL('../src/components/ClientTools.tsx',import.meta.url),'utf8');
 assert.match(ui,/useState<Orientation>\('landscape'\)/);
});
