import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runLargeAnalysis,queryLargeAnalytics} from '../large-engine.js';

test('cross-highlight retains all groups and rows, computes matching metrics, and supports weekly/monthly/yearly and alternate dates',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'cross-highlight-'));
 try{
  const lines=['customer_id,name,state,order_date,renewal_date,sales'];
  for(let i=0;i<121;i++)lines.push([String(i),i<3?'Mah'+i:'Other'+i,i<3?'Maharashtra':'Other State',i<2?'2025-01-06':i===2?'2026-02-02':'2026-03-10',i<2?'12/31/2025':'01/15/2026',i+1].join(','));
  const path=join(dir,'customers.csv');await writeFile(path,lines.join('\n'));
  const r=await runLargeAnalysis({files:[{path,originalname:'customers.csv',size:(await stat(path)).size}],dir,jobId:'highlight',token:'highlight',parseOne:()=>[]});
  const d=r.datasets[0], filters=[{kind:'table',tableId:d.id,column:'state',period:'month',value:'Maharashtra'}];
  const run=extra=>queryLargeAnalytics(r.session,d.id,{metric:'sales',highlightContext:true,filters,...extra});
  const a=await run({trendGrain:'month'}),h=a.highlight;
  assert.equal(a.records,3);assert.equal(a.total,6);assert.equal(h.baselineRecords,121);
  const state=h.groups.find(g=>g.column==='state');assert.equal(state.groupCount,2);const m=state.labels.indexOf('Maharashtra'),o=state.labels.indexOf('Other State');assert.equal(state.selectedValues[m],6);assert.equal(state.matchingRows[o],0);assert.equal(state.selectedValues[o],null);assert.ok(state.values[o]>6);
  const all=[...h.rows,...(await run({contextPage:1})).highlight.rows];assert.equal(all.length,121);assert.equal(all.filter(x=>x.matching).length,3);assert.ok(all.every(x=>x.matching===(x.row.state==='Maharashtra')));
  assert.ok(h.ranking.chartIndices.some(i=>h.ranking.labels[i]==='Mah0'));
  assert.deepEqual(h.trend.labels,['2025-01-01','2026-02-01','2026-03-01']);assert.deepEqual(h.trend.selectedValues,[3,3,null]);
  assert.deepEqual((await run({trendGrain:'week'})).highlight.trend.labels,['2025-01-06','2026-02-02','2026-03-09']);
  assert.deepEqual((await run({trendGrain:'year'})).highlight.trend.labels,['2025-01-01','2026-01-01']);
  const alt=await run({dateColumn:'renewal_date',trendGrain:'month'});assert.equal(alt.dateOrder,'mdy');assert.deepEqual(alt.highlight.trend.labels,['2025-12-01','2026-01-01']);
  const empty=await run({filters:[{...filters[0],value:'Nowhere'}]});assert.equal(empty.records,0);assert.equal(empty.highlight.baselineRecords,121);assert.ok(empty.highlight.rows.every(x=>!x.matching));
  const noFilter=await run({filters:[]});assert.equal(noFilter.records,121);assert.deepEqual(noFilter.highlight.trend.selectedValues,noFilter.highlight.trend.values);
 }finally{await rm(dir,{recursive:true,force:true});}
});
