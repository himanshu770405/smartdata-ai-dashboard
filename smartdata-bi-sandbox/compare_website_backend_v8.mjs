import {pathToFileURL} from 'node:url';
import {mkdtemp,stat,rm,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const base=process.argv[2], archive=process.argv[3], dest=process.argv[4];
const {runLargeAnalysis,queryLargeAnalytics}=await import(pathToFileURL(base+'/large-engine.js'));
const dir=await mkdtemp('/tmp/smartdata-v8-native-');
function record(a){return {rows:a.records,total:a.total,dateOrder:a.dateOrder,trend:a.highlight?.trend,baselineRecords:a.highlight?.baselineRecords};}
try{
 const st=Date.now();
 const r=await runLargeAnalysis({files:[{path:archive,originalname:'500000-Sales-Records.7z',size:(await stat(archive)).size}],dir,jobId:'offline-v8',token:'offline-v8',parseOne:()=>[],onProgress: (m,p)=>console.log('Progress',p,m)});
 assert.equal(r.datasets.length,1,JSON.stringify(r.errors));
 const d=r.datasets[0];assert.equal(d.fullRowCount,500000);
 console.log('Archive ingest',d.fullRowCount,'ms',Date.now()-st,'errors',r.errors.length);
 const result={rows:d.fullRowCount,cleaning:{input:d.input,blank:d.blank,duplicates:d.duplicates},scopes:{}};
 const selection={kind:'table',tableId:d.id,column:'Region',value:'Asia',period:'month'};
 const category={kind:'table',tableId:d.id,column:'Item Type',value:'Office Supplies',period:'month'};
 for(const [name,filters,grains] of [['baseline',[],['month']],['region',[selection],['week','month','year']],['combined',[selection,category],['month']]]){
   result.scopes[name]={};
   for(const trendGrain of grains){
     const t=Date.now();
     const a=await queryLargeAnalytics(r.session,d.id,{metric:'Total Revenue',aggregation:'sum',dateColumn:'Order Date',dimension:'Region',highlightContext:true,trendGrain,filters});
     console.log(name,trendGrain,JSON.stringify({rows:a.records,total:a.total,baseline:a.highlight?.baselineRecords,dateOrder:a.dateOrder,ms:Date.now()-t,points:a.highlight?.trend?.labels?.length}));
     result.scopes[name][trendGrain]=record(a);
   }
 }
 await writeFile(dest,JSON.stringify(result),{mode:0o600});
 console.log('Backend verification data saved');
}finally{await rm(dir,{recursive:true,force:true});}
