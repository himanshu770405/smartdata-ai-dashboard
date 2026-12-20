import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDelimited,tableFromMatrix,cleanTable,filterRows,makeCsv,printHtml} from '../src/components/clientToolData.ts';
test('CSV parses quoted commas, multiline values, blank rows, escaped quotes and leading zero IDs',()=>{
 const data=parseDelimited('ID,Name,Note\r\n001," A ","hello, world\nsecond ""line"""\r\n\r\n002,B,end\r\n');
 assert.deepEqual(data,[['ID','Name','Note'],['001',' A ','hello, world\nsecond "line"'],[''],['002','B','end']]);
 const table=tableFromMatrix(data,'file.csv','CSV','1');assert.deepEqual(table.rows[1],['','','']);assert.equal(table.rows[0][0],'001');
});
test('semicolon, TSV, uneven fields and duplicate headers preserved',()=>{
 const data=parseDelimited('ID;Name;Name\n007;A;B;extra\n008;C');
 const table=tableFromMatrix(data,'file.csv','CSV','1');
 assert.deepEqual(table.headers,['ID','Name','Name (2)','Column 4']);
 assert.deepEqual(table.rows,[['007','A','B','extra'],['008','C','','']]);
 assert.ok(table.notes.length);assert.deepEqual(parseDelimited('id\tname\n1\tA'),[['id','name'],['1','A']]);
 assert.throws(()=>parseDelimited('id,name\n1,"oops'),/not closed/);
});
test('cleaning exact case-sensitive duplicates, whitespace and missing values without mutating source',()=>{
 const t=tableFromMatrix([['ID','Name','City'],['001',' A ',''],['001','A',''],['001','a',''],['','','']], 'x','s','1');
 const c=cleanTable(t,{trim:true,blank:true,duplicates:true,fill:'Unknown'});
 assert.equal(c.trimmed,1);assert.equal(c.duplicatesRemoved,1);assert.equal(c.blankRemoved,1);assert.equal(c.filled,2);
 assert.deepEqual(c.rows,[['001','A','Unknown'],['001','a','Unknown']]);assert.equal(t.rows[0][1],' A ');
 const raw=cleanTable(t,{trim:false,blank:false,duplicates:false,fill:''});assert.equal(raw.rows.length,4);assert.equal(raw.missing,6);
});
test('combined filters, sort and blank filters do not reorder the source',()=>{
 const rows=[['002','Japan','12'],['001','India','2'],['003','India','10'],['004','India','']];
 assert.deepEqual(filterRows(rows,'india',[{column:2,op:'nonempty',value:''}],2,'desc'),[rows[2],rows[1]]);
 assert.deepEqual(filterRows(rows,'',[{column:1,op:'equals',value:' INDIA '},{column:2,op:'empty',value:''}],-1,'asc'),[rows[3]]);
 assert.equal(rows[0][0],'002');
});
test('CSV injection mitigation, quote escaping and print HTML safely escapes user cells',()=>{
 const csv=makeCsv(['ID','Text'],[['001','=HYPERLINK("evil")'],['-12','<script>alert(1)</script>']]);
 assert.match(csv,/"001","'=HYPERLINK/);assert.match(csv,/"-12"/);
 const html=printHtml('<img src=x onerror=alert(1)>','file',['ID','<script>'],[['001','<script>alert(1)</script>']],'Rows 1–1','landscape');
 assert.match(html,/Content-Security-Policy/);assert.match(html,/@page\{size:A4 landscape/);
 assert.ok(!html.includes('<script>'));assert.match(html,/&lt;script&gt;/);assert.match(html,/001/);
});
test('actual XLSX and CSV worker parses multiple worksheets, displayed identifiers and CSV errors',async()=>{
 const XLSX=await import('xlsx');
 let output;
 globalThis.self={postMessage:data=>{output=data;}};
 try{
  await import('../src/components/clientToolWorker.ts');
  const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet([['ID','Date','Amount'],[7,45000,12.5]]);
  ws.A2.z='00000';ws.B2.z='dd/mm/yyyy';
  XLSX.utils.book_append_sheet(wb,ws,'Sales');XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Code'],['001']]),'Codes');
  const file=new File([XLSX.write(wb,{bookType:'xlsx',type:'array'})],'sample.xlsx');
  await self.onmessage({data:{file,id:'fixture'}});
  assert.equal(output.issues.length,0);assert.equal(output.tables.length,2);assert.equal(output.tables[0].rows[0][0],'00007');assert.match(output.tables[0].rows[0][1],/^\d{2}\/\d{2}\/\d{4}$/);assert.equal(output.tables[1].rows[0][0],'001');
  await self.onmessage({data:{file:new File(['ID,Name\n001,Acme'],'test.csv'),id:'csv'}});
  assert.equal(output.tables[0].rows[0][0],'001');
  await self.onmessage({data:{file:new File(['ID,Name\n001,"unclosed'],'bad.csv'),id:'bad'}});
  assert.equal(output.tables.length,0);assert.match(output.issues[0],/not closed/);
 }finally{delete globalThis.self;}
});
