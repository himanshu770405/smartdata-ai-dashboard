// Staging-only archive preflight; limits match the preserved standalone preview.
import yauzl from 'yauzl';
import {extname} from 'node:path';
const MiB=1024*1024;
export async function validatePreviewFiles(files){
 if(files.length>4||files.some(f=>f.size>5*MiB)||files.reduce((n,f)=>n+f.size,0)>12*MiB)throw Error('Preview limit: 4 files, 5 MB each, 12 MB total');
 for(const f of files){
  const ext=extname(f.originalname).toLowerCase();
  if(!['.csv','.tsv','.xlsx','.xls','.zip'].includes(ext))throw Error('Preview accepts CSV, TSV, Excel or ZIP containing CSV/TSV');
  if(ext==='.zip'||ext==='.xlsx')await inspectArchive(f.path,ext==='.xlsx');
 }
}
function inspectArchive(path,workbook){
 return new Promise((resolve,reject)=>yauzl.open(path,{lazyEntries:true,autoClose:true,validateEntrySizes:true},(e,z)=>{
  if(e)return reject(Error('Invalid archive'));
  let bytes=0,count=0,settled=false;
  const fail=()=>{if(!settled){settled=true;try{z.close()}catch{}reject(Error('Preview archive limit exceeded or unsupported nested archive'));}};
  z.on('error',fail);z.on('end',()=>{if(!settled){settled=true;resolve();}});
  z.on('entry',entry=>{
   bytes+=entry.uncompressedSize;count++;
   const ext=extname(entry.fileName).toLowerCase();
   if(bytes>25*MiB||count>300||(entry.generalPurposeBitFlag&1)||(!workbook&&['.zip','.7z','.xlsx','.xlsm','.ods'].includes(ext)))return fail();
   z.readEntry();
  });z.readEntry();
 }));
}
