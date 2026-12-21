import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runLargeAnalysis,queryLargeAnalytics} from '../large-engine.js';
import {selectReportMeasures,reportDomain} from '../smart-report.js';
test('smart report selects valid measures and domain without treating IDs, coordinates or dates as business metrics',()=>{
 const f=(name,kind,defaultAggregation,allowed)=>({name,kind,defaultAggregation,allowed});
 const fields=[f('product_id','identifier','count',['count']),f('geolocation_lat','coordinate','avg',['avg']),f('order_date','date','count',['count']),f('sales','additive','sum',['sum','avg']),f('profit_margin','nonadditive','avg',['avg']),f('profit','additive','sum',['sum'])];
 assert.deepEqual(selectReportMeasures(fields,'sales').map(m=>[m.name,m.aggregation]),[['sales','sum'],['profit','sum'],['profit_margin','avg']]);
 assert.equal(reportDomain(fields),'Sales & operations');
 assert.equal(reportDomain([{name:'patient_id'},{name:'department'}]),'Healthcare operations');
 assert.equal(reportDomain([{name:'alpha'},{name:'beta'}]),'Dataset analysis');
});
test('smart report computes all measures, independent trend, opposite rank and alerts from exact scoped rows',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'smart-report-'));
 try{
  const files=[['sales.csv','order_id,product_id,order_date,sales,profit,profit_margin,region\n01,p1,2026-01-02,100,20,20%,North\n02,p1,2026-02-02,150,-5,-3%,North\n03,p2,2026-02-05,50,10,20%,South\n04,p3,2026-03-01,400,80,20%,West\n'],['products.csv','product_id,product_name,category\np1,Pen,Office\np2,Pad,Office\np3,Desk,Furniture\n']];
  const inputs=[];for(const [name,body] of files){const path=join(dir,name);await writeFile(path,body);inputs.push({path,originalname:name,size:(await stat(path)).size});}
  const r=await runLargeAnalysis({files:inputs,dir,jobId:'report',token:'report',parseOne:()=>[]});
  const sales=r.datasets.find(d=>d.name.includes('sales.csv')),products=r.datasets.find(d=>d.name.includes('products.csv'));
  const a=sales.serverAnalytics,s=a.smartReport;
  const metric=(report,name)=>report.metrics.find(m=>m.name===name);
  assert.equal(s.domain,'Sales & operations');assert.equal(metric(s,'sales').value,700);assert.equal(metric(s,'profit').value,105);assert.equal(metric(s,'profit').negative,1);assert.equal(metric(s,'profit_margin').aggregation,'avg');
  assert.ok(s.comparisonTrend.labels.length>=2);assert.equal(s.oppositeRanking.rankMode,'bottom');
  assert.ok(s.oppositeRanking.values[0]<=s.oppositeRanking.values.at(-1));
  const filtered=await queryLargeAnalytics(r.session,sales.id,{metric:'sales',dimension:'region',dimensionValue:'North'});
  assert.equal(filtered.smartReport.metrics.find(m=>m.name==='sales').value,250);assert.equal(metric(filtered.smartReport,'profit').value,15);assert.equal(filtered.records,2);
  const cross=await queryLargeAnalytics(r.session,sales.id,{metric:'sales',filters:[{kind:'table',tableId:products.id,column:'product_name',period:'month',value:'Pen'}]});
  assert.equal(cross.records,2);assert.equal(metric(cross.smartReport,'profit').value,15);assert.equal(metric(cross.smartReport,'sales').valid,2);
  const empty=await queryLargeAnalytics(r.session,sales.id,{dimension:'region',dimensionValue:'Nowhere'});
  assert.equal(empty.records,0);assert.ok(empty.smartReport.metrics.every(m=>m.valid===0&&m.value===null));assert.equal(empty.smartReport.oppositeRanking,null);
 }finally{await rm(dir,{recursive:true,force:true});}
});
