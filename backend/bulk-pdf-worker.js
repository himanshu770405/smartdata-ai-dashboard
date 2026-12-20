import {generateBulkPdf} from './bulk-pdf-engine.js';
const [input,output,delimiter,title]=process.argv.slice(2);
try{
 const result=await generateBulkPdf(input,output,{delimiter,title,onProgress:p=>{if(process.memoryUsage.rss()>300*1024**2)throw Error('The PDF worker reached its memory safety limit. Split the source and retry.');process.send?.({type:'progress',...p});}});
 process.send?.({type:'complete',result},()=>process.exit(0));
}catch(error){
 // No raw parser diagnostics (may contain source data) or stack traces returned.
 const known=/^(A data row|A field|File exceeds|This converter|More than|No data rows|No usable columns|The PDF exceeded|The PDF worker reached|The bulk PDF font|PDF exceeds|A row is too tall|Input changed|Column headers are too tall)/;
 const message=error?.code?.startsWith?.('CSV_')?'The CSV could not be parsed. Check its quotation marks and column counts; no partial PDF was published.':known.test(error?.message||'')?error.message:'The PDF worker encountered a processing or storage error. No partial PDF was published.';
 process.send?.({type:'error',message:message.slice(0,240)},()=>process.exit(1));
}
