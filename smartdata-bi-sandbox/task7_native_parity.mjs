import assert from 'node:assert/strict';
import {mkdtemp,writeFile,stat,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {runLargeAnalysis,queryLargeAnalytics} from '../backend/large-engine.js';
const dir=await mkdtemp(join(tmpdir(),'task7-parity-'));
try {
 const path=join(dir,'sales.csv');
 await writeFile(path,'Region,Total Revenue,Order Date\nAsia,10,2023-08-01\nEurope,20,2023-08-02\nAsia,30,2023-09-01\n');
 const r=await runLargeAnalysis({files:[{path,originalname:'sales.csv',size:(await stat(path)).size}],dir,jobId:'task7',token:'task7',parseOne:()=>[],onProgress:()=>{}});
 assert.equal(r.datasets.length,1,JSON.stringify(r.errors));
 const d=r.datasets[0];
 const python=JSON.parse(execFileSync('python',['-c',`import json
from relational_engine_v8 import SmartDataV8Engine
from relational_engine_v3 import normalize_column
e=SmartDataV8Engine()
e.ingest_rows("sales", [{"Region":"Asia","Total Revenue":10},{"Region":"Europe","Total Revenue":20},{"Region":"Asia","Total Revenue":30}], [])
e.discover_relationships()
out=[]
for filters in ([],[{"table":"sales","column":normalize_column("Region"),"value":"Asia"}]):
 e.set_filters(filters)
 active,_=e._active_sets()
 rows=e.tables["sales"].rows
 out.append({"rows":len(active["sales"]),"total":sum(rows[i][normalize_column("Total Revenue")] for i in active["sales"])})
print(json.dumps(out))`],{cwd:new URL('.',import.meta.url),encoding:'utf8'}));
 for(const [i,filters] of [[],[{kind:'table',tableId:d.id,column:'Region',value:'Asia'}]].entries()){
 const a=await queryLargeAnalytics(r.session,d.id,{metric:'Total Revenue',aggregation:'sum',dimension:'Region',dateColumn:'Order Date',highlightContext:true,trendGrain:'month',filters});
 assert.equal(a.records,python[i].rows);
 assert.equal(a.total,python[i].total);
 }
 console.log('Task 7 native/Python parity passed');
} finally {await rm(dir,{recursive:true,force:true});}
