import {generateProfessionalPdf,type ProfessionalPdfInput,type FontPair} from './professionalPdf.ts';
import f0_400 from '@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff?url';
import f0_700 from '@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff?url';
import f1_400 from '@fontsource/noto-sans/files/noto-sans-devanagari-400-normal.woff?url';
import f1_700 from '@fontsource/noto-sans/files/noto-sans-devanagari-700-normal.woff?url';
import f2_400 from '@fontsource/noto-sans/files/noto-sans-cyrillic-400-normal.woff?url';
import f2_700 from '@fontsource/noto-sans/files/noto-sans-cyrillic-700-normal.woff?url';
import f3_400 from '@fontsource/noto-sans/files/noto-sans-cyrillic-ext-400-normal.woff?url';
import f3_700 from '@fontsource/noto-sans/files/noto-sans-cyrillic-ext-700-normal.woff?url';
import f4_400 from '@fontsource/noto-sans/files/noto-sans-greek-400-normal.woff?url';
import f4_700 from '@fontsource/noto-sans/files/noto-sans-greek-700-normal.woff?url';
import f5_400 from '@fontsource/noto-sans/files/noto-sans-greek-ext-400-normal.woff?url';
import f5_700 from '@fontsource/noto-sans/files/noto-sans-greek-ext-700-normal.woff?url';
import f6_400 from '@fontsource/noto-sans/files/noto-sans-vietnamese-400-normal.woff?url';
import f6_700 from '@fontsource/noto-sans/files/noto-sans-vietnamese-700-normal.woff?url';
import f7_400 from '@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?url';
import f7_700 from '@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff?url';
const urls=[[f0_400,f0_700],[f1_400,f1_700],[f2_400,f2_700],[f3_400,f3_700],[f4_400,f4_700],[f5_400,f5_700],[f6_400,f6_700],[f7_400,f7_700]];

// Ordinary Latin reports use built-in PDF fonts. Load bundled font assets only
// for Unicode reports, without transmitting any spreadsheet values.
const fetchFont=async(url:string)=>{const r=await fetch(url);if(!r.ok)throw Error('The PDF font asset could not load. Retry or use Print / HTML export.');return new Uint8Array(await r.arrayBuffer());};
self.onmessage=async(event:MessageEvent<ProfessionalPdfInput>)=>{
 try{
  const input=event.data;
  const containsExtra=(s:string)=>/[^\u0000-\u00ff\u2010-\u2015\u2018-\u201f\u2022\u2026\u20ac]/u.test(s);
  const needsFonts=containsExtra(input.title)||containsExtra(input.source)||input.headers.some(containsExtra)||input.rows.some(row=>row.some(containsExtra))||
   !!input.summary?.columns.some(c=>c.hints.some(containsExtra))||!!input.summary?.kpis.some(k=>containsExtra(k.unit))||!!input.status?.groups.some(g=>containsExtra(g.label));
  let fonts:FontPair[]=[];
  if(needsFonts){
   self.postMessage({type:'progress',message:'Loading local PDF fonts…'});
   fonts=await Promise.all(urls.map(async([regular,bold])=>({regular:await fetchFont(regular),bold:await fetchFont(bold)})));
  }
  const result=await generateProfessionalPdf(input,fonts,message=>self.postMessage({type:'progress',message}));
  // Transfer the PDF buffer rather than copying a large result twice.
  (self as unknown as {postMessage:(data:unknown,transfer:Transferable[])=>void}).postMessage({type:'complete',result},[result.bytes.buffer]);
 }catch(e){
  const message=e instanceof Error&&/^(Choose |PDF |Direct PDF |The PDF |A selected |A numeric |A character |A complete |A quality |A summary |The report |Selected columns |A text cell )/.test(e.message)?e.message:'Could not generate this PDF safely. Try a smaller range or use Print / HTML export.';
  self.postMessage({type:'error',message});
 }
};
