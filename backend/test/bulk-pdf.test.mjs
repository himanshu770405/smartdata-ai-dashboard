import {generateBulkPdf,inspectCsv} from '../bulk-pdf-engine.js';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createWriteStream} from 'node:fs';
import {once} from 'node:events';
const d=await mkdtemp(join(tmpdir(),'sd-pdf-test-'));
try{
 const source=join(d,'source.csv'),out=join(d,'output.pdf');
 const count=process.env.BULK_STRESS==='1'?1_000_000:process.env.BULK_WIDE_STRESS==='1'?100_000:1000;
 const wide=process.env.BULK_STRESS!=='1';
 const w=createWriteStream(source);
 w.write(wide?'Product ID,Name,Category,Supplier,Unit Cost,Retail Price,Opening Stock,Units Sold,Closing Stock,Reorder Point,Stock Status\n':'Record ID\n');
 for(let i=1;i<=count;i++){
  const row=wide?`PRD-${i},Item ${i},Beauty,Acme,$6.40,$12.71,100,${i===52?9:0},100,9,In Stock\n`:`ID-${String(i).padStart(7,'0')}\n`;
  if(!w.write(row))await once(w,'drain');
 }w.end();await once(w,'finish');
 const t=Date.now(),result=await generateBulkPdf(source,out,{onProgress:p=>{if(p.rows%100000===0)console.log(p);}});
 assert.equal(result.rows,count);assert.equal(result.columns,wide?11:1);assert.ok(result.pages>1);console.log(JSON.stringify({...result,seconds:(Date.now()-t)/1000,rssMB:Math.round(process.memoryUsage().rss/1024**2),output:out}));
 if(process.env.KEEP_BULK_TEST==='1')console.log('Kept output at '+out);
 const sample=join(d,'sample.csv');await writeFile(sample,'ID,,Units Sold,Price,Name\n01,,0,$6.40,Café\n,,,,\n02,,9,$12.71,"A\nB"\n,,,,\n');
 const inspection=await inspectCsv(sample,',');assert.equal(inspection.rows,3);assert.equal(inspection.trailing,1);assert.equal(inspection.keep.length,4);assert.deepEqual(inspection.missing,[1,1,1,1]);
}catch(e){console.error(e);process.exitCode=1;}finally{if(process.env.KEEP_BULK_TEST!=='1')await rm(d,{recursive:true,force:true});}
