import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {PDFDocument} from 'pdf-lib';
import {generateProfessionalPdf,pdfStatusDistribution} from '../src/components/professionalPdf.ts';
import {pdfQuality} from '../src/components/pdfTableExport.ts';

const headers=['Product ID','Product Name','Category','Supplier Name','Unit Cost','Retail Price','Opening Stock','Units Sold','Closing Stock','Reorder Point','Stock Status'];
const rows=Array.from({length:1000},(_,i)=>['PRD-'+(1001+i),i%7?'Retail item '+(i+1):'Bluetooth Adapter',i%3?'Home & Kitchen':'Sports & Outdoors','National Supply Group',i%2?'12.71 $':'$6.40','$10.27','125',i===51?'9':i===52?'0':'45','80','20',i%14?'In Stock':'Low Stock']);
const base={title:'TEST FIXTURE — Retail Inventory Report',source:'Synthetic inventory — 1,000 rows; not client data',headers,rows,firstRow:1,matchingRows:1000,sourceRows:1000,orientation:'auto',density:'compact',summary:pdfQuality(headers,rows),status:pdfStatusDistribution(headers,rows)};
test('actual vector PDF: all 1,000 rows, 11 columns, true page count, no gaps or excess page overflow',async()=>{
 const copy=JSON.stringify(rows),result=await generateProfessionalPdf(base);
 assert.equal(result.orientation,'portrait');assert.equal(result.groups,1);
 const doc=await PDFDocument.load(result.bytes);
 assert.equal(doc.getPageCount(),result.pages.length);
 assert.ok(doc.getPageCount()>20&&doc.getPageCount()<70);
 assert.ok(result.pages[0].rowCount>=12);assert.ok(result.pages[1].rowCount>=24);
 assert.equal(result.pages.filter(p=>p.rowCount).reduce((a,p)=>a+p.rowCount,0),1000);
 let next=1;for(const p of result.pages){assert.ok(p.filledPt<=p.availablePt+.5);if(p.rowCount){assert.equal(p.firstRow,next);next=p.lastRow+1;}}
 assert.equal(next,1001);assert.equal(JSON.stringify(rows),copy);
 assert.deepEqual(base.status.groups,[{label:'In Stock',count:928},{label:'Low Stock',count:72}]);
 for(const p of result.pages.slice(0,-1)){if(p.kind==='data'&&p.rowCount)assert.ok(p.filledPt/p.availablePt>.92);}
 if(process.env.SMARTDATA_PDF_TEST_OUTPUT){mkdirSync(process.env.SMARTDATA_PDF_TEST_OUTPUT,{recursive:true});writeFileSync(process.env.SMARTDATA_PDF_TEST_OUTPUT+'/SmartData-v1.0.12-test-inventory-1000-rows.pdf',result.bytes);}
});
test('landscape, standard and comfortable density use physical page sizes, preserve matching-row offsets',async()=>{
 const subset=rows.slice(51,91);
 const input={...base,rows:subset,firstRow:52,summary:undefined,status:undefined,orientation:'landscape'};
 const standard=await generateProfessionalPdf({...input,density:'standard'}),comfortable=await generateProfessionalPdf({...input,density:'comfortable'});
 assert.equal(standard.orientation,'landscape');
 assert.equal(standard.pages[0].firstRow,52);assert.equal(standard.pages.at(-1).lastRow,91);
 assert.ok(comfortable.pages.length>=standard.pages.length);
 const doc=await PDFDocument.load(standard.bytes),size=doc.getPage(0).getSize();assert.ok(size.width>size.height);
});
test('wide table column groups preserve all selected rows; actual page range is truthful',async()=>{
 const h=Array.from({length:26},(_,i)=>'Column '+i),r=Array.from({length:12},(_,j)=>h.map((_,i)=>'Value '+j+'-'+i));
 const answer=await generateProfessionalPdf({title:'Wide sheet',source:'fixture',headers:h,rows:r,firstRow:1,matchingRows:12,sourceRows:12,orientation:'auto',density:'compact'});
 assert.equal(answer.orientation,'landscape');assert.ok(answer.groups>1);
 for(let g=1;g<=answer.groups;g++){const list=answer.pages.filter(p=>p.group===g);assert.equal(list.reduce((n,p)=>n+p.rowCount,0),12);assert.equal(list[0].firstRow,1);assert.equal(list.at(-1).lastRow,12);}
});
test('Unicode direct PDF supports rupee and Devanagari with bundled fonts; unsupported text fails safely',async()=>{
 const pair=(subset)=>({regular:readFileSync(new URL('../node_modules/@fontsource/noto-sans/files/noto-sans-'+subset+'-400-normal.woff',import.meta.url)),bold:readFileSync(new URL('../node_modules/@fontsource/noto-sans/files/noto-sans-'+subset+'-700-normal.woff',import.meta.url))});
 const input={title:'Unicode',source:'fixture',headers:['Name','Cost'],rows:[['नमस्ते','₹10.00'],['café','0']],firstRow:1,matchingRows:2,sourceRows:2,orientation:'portrait',density:'compact'};
 const out=await generateProfessionalPdf(input,[pair('latin-ext'),pair('devanagari')]);
 assert.equal((await PDFDocument.load(out.bytes)).getPageCount(),1);
 await assert.rejects(generateProfessionalPdf({...input,rows:[['中','1']],matchingRows:1,sourceRows:1},[]),/cannot safely render/);
});
test('invalid scopes, oversized rows, and true missing counts are handled without padding or truncating',async()=>{
 const input={title:'Small table',source:'fixture',headers:['Product ID','Units Sold'],rows:[['PRD-1052','9'],['PRD-1053','0'],['PRD-1054','']],firstRow:1,matchingRows:3,sourceRows:3,orientation:'portrait',density:'compact'};
 assert.equal(pdfQuality(input.headers,input.rows).missingCells,1);
 await assert.rejects(generateProfessionalPdf({...input,matchingRows:2}),/scope/);
 await assert.rejects(generateProfessionalPdf({...input,headers:['Product ID'],rows:[['A'.repeat(800)]],matchingRows:1,sourceRows:1}),/too wide/);
 assert.equal((await generateProfessionalPdf(input)).pages[0].rowCount,3);
});
