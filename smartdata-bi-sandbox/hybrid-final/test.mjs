import assert from 'node:assert/strict';
import {rm,writeFile} from 'node:fs/promises';
import {demo,dashboard,metadata} from './hybrid.mjs';
const ctx=await demo();
try{
 const m=metadata(ctx), [seller,order,item]=m.datasets;
 assert.equal(m.relationships.length,2);
 const city=value=>({kind:'table',tableId:seller.id,column:'seller_city',value});
 const product=value=>({kind:'table',tableId:item.id,column:'product_name',value});
 const period=(value,period)=>({kind:'table',tableId:order.id,column:'order_date',value,period});
 const scenarios=[
  ['baseline',[], 'month',6,304000],
  ['city',[city('Ribeirao Preto')],'month',2,123000],
  ['city-week',[city('Ribeirao Preto')],'week',2,123000],
  ['city-year',[city('Ribeirao Preto')],'year',2,123000],
  ['product',[product('Power Bank')],'month',2,147000],
  ['city-and-product',[city('Ribeirao Preto'),product('Power Bank')],'month',1,82000],
  ['no-match',[city('Curitiba'),product('Power Bank')],'month',0,0],
  ['month-click',[period('2026-08-01','month')],'month',2,123000],
 ];
 const results=[];
 for(const [name,filters,trendGrain,n,total] of scenarios){
  const q=await dashboard(ctx,item.id,{metric:'revenue',aggregation:'sum',dateColumn:'order_date',filters,trendGrain});
  console.log(name,JSON.stringify({records:q.analytics.records,total:q.analytics.total,verification:q.verification,groups:q.analytics.highlight?.groups.map(g=>g.column)}));
  assert.equal(q.analytics.records,n);assert.equal(q.analytics.total,total);
  assert.equal(q.verification.status,'verified',JSON.stringify(q.verification));
  assert.equal(q.analytics.highlight.rows.length,6);
  assert.equal(q.analytics.highlight.rows.filter(x=>x.matching).length,n);
  results.push({name,records:n,total,status:q.verification.status,checks:q.verification.checks});
 }
 await writeFile(new URL('./test-results.json',import.meta.url),JSON.stringify({tests:results,relationships:m.relationships.length},null,2)+'\n');
 console.log('PASS',results.length,'hybrid integration scenarios');
}finally{await rm(ctx.dir,{recursive:true,force:true})}
