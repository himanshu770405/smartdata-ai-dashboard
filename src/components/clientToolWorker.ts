import * as XLSX from 'xlsx';
import {MAX_CELLS,MAX_COLUMNS,MAX_ROWS,parseDelimited,tableFromMatrix,type SheetTable} from './clientToolData.ts';
self.onmessage=async(event:MessageEvent<{file:File;id:string;preserveHiddenNumbers?:boolean}>)=>{
 const {file,id,preserveHiddenNumbers=false}=event.data,tables:SheetTable[]=[],issues:string[]=[];
 try{
  const buffer=await file.arrayBuffer();
  if(/\.(csv|tsv)$/i.test(file.name)){
   const bytes=new Uint8Array(buffer),encoding=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':'utf-8';
   const text=new TextDecoder(encoding,{fatal:true}).decode(buffer);
   tables.push(tableFromMatrix(parseDelimited(text),file.name,'CSV',id+'-0'));
  }else{
   const workbook=XLSX.read(buffer,{type:'array',raw:true,cellText:true,cellFormula:false,sheetRows:MAX_ROWS+102});
   let cells=0;
   for(const [i,name] of workbook.SheetNames.entries()){
    try{
     const sheet=workbook.Sheets[name];if(!sheet['!ref'])continue;
     const range=XLSX.utils.decode_range(sheet['!fullref']||sheet['!ref']);
     const height=range.e.r-range.s.r+1,width=range.e.c-range.s.c+1;
     if(width>MAX_COLUMNS||height>MAX_ROWS+101||height*width+cells>MAX_CELLS)throw Error('Worksheet exceeds the browser-tool limit.');
     // Formatted cell text preserves displayed dates, leading zeros, and Excel ID formatting.
     const raw=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,raw:false,defval:'',blankrows:true});
     const matrix=raw.map(r=>Array.from({length:r.length},(_,j)=>String(r[j]??'')));
     // Excel custom formats can intentionally display numeric 0 or 9 as
     // empty strings. For PDF only, recover a real numeric cell when its
     // formatted display is blank; never infer a value for an empty cell.
     let recovered=0;
     if(preserveHiddenNumbers){
      const start=XLSX.utils.decode_range(sheet['!ref']).s;
      for(let r=0;r<matrix.length;r++)for(let c=0;c<matrix[r].length;c++){
       if(matrix[r][c].trim()!=='')continue;
       const cell=sheet[XLSX.utils.encode_cell({r:r+start.r,c:c+start.c})];
       if(cell?.t==='n'&&typeof cell.v==='number'&&Number.isFinite(cell.v)){matrix[r][c]=String(cell.v);recovered++;}
      }
     }
     const table=tableFromMatrix(matrix,file.name,name,id+'-'+i);
     if(recovered)table.notes.push(recovered+' hidden numeric value(s) recovered from the original Excel cells for the PDF view; workbook unchanged.');
     cells+=table.rows.length*table.headers.length;tables.push(table);
    }catch(e){issues.push(name+': '+(e instanceof Error?e.message:'Worksheet could not be read.'));}
   }
  }
 }catch(e){issues.push(file.name+': '+(e instanceof Error&&/limit|quoted CSV|quoted|columns|readable|header|source file/.test(e.message)?e.message:'Could not read this file. Check that it is an intact Excel workbook or UTF-8 CSV.'));}
 if(!tables.length&&!issues.length)issues.push(file.name+': No readable tables found.');
 self.postMessage({tables,issues});
};
