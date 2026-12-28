import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import JSZip from 'jszip';
import {runLargeAnalysis,queryLargeAnalytics} from '../large-engine.js';

async function analyze(files,fn){
 const dir=await mkdtemp(join(tmpdir(),'smartdata-relations-'));
 try {
  const zip=new JSZip();for(const [name,body] of Object.entries(files))zip.file('data/'+name,body);
  const path=join(dir,'fixture.zip');await writeFile(path,await zip.generateAsync({type:'nodebuffer'}));
  const r=await runLargeAnalysis({files:[{path,originalname:'fixture.zip',size:(await stat(path)).size}],dir,jobId:'relationship-test',token:'test',parseOne:()=>[]});
  assert.equal(r.errors.length,0,JSON.stringify(r.errors));await fn(r);
 }finally{await rm(dir,{recursive:true,force:true});}
}
const files={
 'olist_sellers_dataset.csv':'seller_id,seller_zip_code_prefix,seller_city,seller_state\ns1,01001,City A,SP\ns2,01001,City B,SP\ns3,01002,City C,RJ\n',
 'product_category_name_translation.csv':'product_category_name,product_category_name_english\na,Alpha\nb,Beta\n',
 'olist_orders_dataset.csv':'order_id,customer_id,order_status,order_purchase_timestamp\no1,c1,delivered,2025-01-01\no2,c2,delivered,2025-01-02\no3,c3,delivered,2025-01-03\n',
 'olist_order_items_dataset.csv':'order_id,order_item_id,product_id,seller_id,price,freight_value\no1,1,p1,s1,10,1\no1,2,p2,s2,20,2\no2,1,p1,s1,30,3\no2,2,p3,s3,40,4\no3,1,p3,s3,50,5\n',
 'olist_customers_dataset.csv':'customer_id,customer_unique_id,customer_zip_code_prefix,customer_city,customer_state\nc1,u1,01001,City A,SP\nc2,u2,01001,City B,SP\nc3,u3,01002,City C,RJ\n',
 'olist_geolocation_dataset.csv':'geolocation_zip_code_prefix,geolocation_lat,geolocation_lng,geolocation_city,geolocation_state\n01001,-23,-46,City A,SP\n01001,-23.1,-46.1,City B,SP\n01002,-22,-43,City C,RJ\n',
 'olist_order_payments_dataset.csv':'order_id,payment_sequential,payment_type,payment_value\no1,1,card,11\no1,2,card,19\no2,1,card,30\no2,2,voucher,40\no3,1,card,50\norphan,1,card,999\n',
 'olist_order_reviews_dataset.csv':'order_id,review_id,review_score\no1,r1,5\no1,r2,3\no2,r3,4\no2,r4,2\no3,r5,5\n',
 'olist_products_dataset.csv':'product_id,product_category_name\np1,a\np2,a\np3,b\n'
};
test('9-table commerce model: 7 lookups, 3 verified order bridges, 3 postal comparisons; no multiplied facts',async()=>{
 await analyze(files,async r=>{
  const direct=r.relationships.filter(l=>l.qualified),bridges=r.relationships.filter(l=>l.bridgeVia),geo=r.relationships.filter(l=>l.aggregateOnly);
  assert.equal(r.datasets.length,9);assert.equal(r.relationships.length,13);
  assert.equal(direct.length,7);assert.equal(bridges.length,3);assert.equal(geo.length,3);
  for(const l of bridges){assert.equal(l.qualified,false);assert.equal(l.uniqueA,false);assert.equal(l.uniqueB,false);assert.ok(l.bridgeVia.name.endsWith('olist_orders_dataset.csv'));assert.equal(l.previewKind,'key-counts');}
  for(const l of geo){assert.equal(l.qualified,false);assert.equal(l.bridgeVia,undefined);assert.equal(l.previewKind,'key-counts');assert.ok(l.reason.includes('not an identity match'));}
  const report=r.connectedReport,k=Object.fromEntries(report.kpis.map(k=>[k.label,k.value]));
  assert.equal(k.Orders,3);assert.equal(k['Item sales'],150);assert.equal(k['Line items'],5);assert.equal(k['Recorded payments'],150);assert.equal(k['Average review score'],3.8);assert.equal(k['Freight total'],15);
  // The orphan payment must not enter connected totals or get lost in its own table.
  const payments=r.datasets.find(d=>d.name.endsWith('olist_order_payments_dataset.csv'));assert.equal(payments.fullRowCount,6);
  const filtered=await queryLargeAnalytics(r.session,'__connected',{state:'SP'});
  const f=Object.fromEntries(filtered.kpis.map(k=>[k.label,k.value]));assert.equal(f.Orders,2);assert.equal(f['Item sales'],100);assert.equal(f['Recorded payments'],100);assert.equal(f['Average review score'],3.5);
  assert.ok(r.datasets.every(d=>d.fullRowCount===d.serverAnalytics.records));
 });
});
test('Postal code remains a comparison even when unique on both sides',async()=>{
 await analyze({'customers.csv':'customer_id,customer_zip_code_prefix,customer_city\nc1,00123,A\nc2,00456,B\n','sellers.csv':'seller_id,seller_zip_code_prefix,seller_name\ns1,00123,X\ns2,00456,Y\n'},async r=>{
  const l=r.relationships.find(l=>l.aggregateOnly);assert.ok(l);assert.equal(l.qualified,false);assert.equal(l.uniqueA,true);assert.equal(l.uniqueB,true);assert.equal(l.previewKind,'key-counts');
  const customer=r.datasets.find(d=>d.name.endsWith('customers.csv'));assert.equal(customer.fullRowCount,2);assert.ok(!customer.displayHeaders.some(x=>x.includes('seller_name')));
 });
});
test('Fact-to-fact relationship remains unresolved without a verified orders hub',async()=>{
 const subset=Object.fromEntries(Object.entries(files).filter(([name])=>name.includes('order_items')||name.includes('order_payments')||name.includes('order_reviews')));
 await analyze(subset,async r=>{assert.equal(r.connectedReport,null);assert.ok(r.relationships.some(l=>l.matches>0&&!l.qualified&&!l.uniqueA&&!l.uniqueB));assert.equal(r.relationships.filter(l=>l.bridgeVia).length,0);});
});

test('live workspace cross-filter propagates source selection across verified paths and preserves raw grain',async()=>{
 await analyze(files, async r=>{
  const full=await queryLargeAnalytics(r.session,'__workspace',{});
  assert.equal(full.cards.length,9);
  const table=(result,name)=>result.cards.find(c=>c.name.endsWith(name));
  const totals=x=>Object.fromEntries(x.connected.kpis.map(k=>[k.label,k.value]));
  const source=table(full,'product_category_name_translation.csv');
  const result=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'table',tableId:source.id,column:'product_category_name_english',value:'Alpha'}});
  assert.equal(result.linkedCount,8);assert.equal(result.comparisonCount,1);assert.equal(result.unlinkedCount,0);
  assert.equal(table(result,'olist_products_dataset.csv').records,2);
  assert.equal(table(result,'olist_order_items_dataset.csv').records,3);
  assert.equal(table(result,'olist_orders_dataset.csv').records,2);
  assert.equal(table(result,'olist_order_payments_dataset.csv').records,4);
  assert.equal(table(result,'olist_order_reviews_dataset.csv').records,4);
  assert.equal(table(result,'olist_geolocation_dataset.csv').records,2);
  assert.equal(table(result,'olist_geolocation_dataset.csv').scope,'geography');
  assert.equal(table(result,'olist_order_items_dataset.csv').value,6); // sum of freight for selected line items
  assert.equal(totals(result).Orders,2);assert.equal(totals(result)['Item sales'],100);assert.equal(totals(result)['Recorded payments'],100);
  assert.equal(totals(result)['Average review score'],3.5);
  assert.equal(result.connected.crossScope,'cohort');
  const connectedHighlight=result.connected.charts.find(x=>x.filterId==='category')?.highlight||result.connected.charts.find(x=>!x.trend)?.highlight;
  assert.ok(connectedHighlight);assert.ok(connectedHighlight.values.reduce((a,b)=>a+(b||0),0)>=connectedHighlight.selectedValues.reduce((a,b)=>a+(b||0),0));
  const scopedItems=await queryLargeAnalytics(r.session,table(full,'olist_order_items_dataset.csv').id,{highlightContext:true,filters:result.filters});
  assert.equal(scopedItems.records,3);assert.ok(scopedItems.highlight.baselineRecords>3);
  assert.equal(scopedItems.highlight.rows.filter(x=>x.matching).length,3);

  assert.ok(result.cards.every(c=>c.records<=c.totalRows&&c.preview.length<=5));
  const restored=await queryLargeAnalytics(r.session,'__workspace',{selection:null});
  assert.deepEqual(restored.cards.map(c=>c.records),full.cards.map(c=>c.records));
  assert.deepEqual(totals(restored),totals(full));
 });
});
test('commerce chart click filters whole order baskets and all linked table cards; repeated payments do not inflate totals',async()=>{
 await analyze(files,async r=>{
  const result=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'commerce',filterId:'payment',value:'voucher'}});
  const k=Object.fromEntries(result.connected.kpis.map(x=>[x.label,x.value]));
  assert.equal(k.Orders,1);assert.equal(k['Line items'],2);assert.equal(k['Item sales'],70);assert.equal(k['Recorded payments'],70);assert.equal(k['Average review score'],3);
  assert.equal(result.cards.find(x=>x.name.endsWith('olist_order_payments_dataset.csv')).records,2);
  assert.equal(result.cards.find(x=>x.name.endsWith('olist_products_dataset.csv')).records,2);
  assert.equal(result.connected.charts.find(x=>x.filterId==='payment').values.reduce((a,b)=>a+b,0),70);
  const empty=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'commerce',filterId:'payment',value:"x' OR 1=1 --"}});
  assert.equal(empty.connected.kpis.find(x=>x.label==='Orders').value,0);
 });
});
test('non-commerce workspace propagates through verified lookup chains; unrelated tables stay independent',async()=>{
 const generic={'customers.csv':'customer_id,customer_name\nc1,Alice\nc2,Bob\n','sales.csv':'customer_id,product_id,Revenue\nc1,p1,100\nc1,p2,50\nc2,p2,20\n','products.csv':'product_id,category\np1,Books\np2,Toys\n','other.csv':'region,amount\nNorth,7\nSouth,8\n'};
 await analyze(generic,async r=>{
  const full=await queryLargeAnalytics(r.session,'__workspace',{});
  assert.equal(full.connected,null);
  const products=full.cards.find(t=>t.name.endsWith('products.csv'));
  const result=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'table',tableId:products.id,column:'category',value:'Books'}});
  const sales=result.cards.find(t=>t.name.endsWith('sales.csv')),customers=result.cards.find(t=>t.name.endsWith('customers.csv')),other=result.cards.find(t=>t.name.endsWith('other.csv'));
  assert.equal(sales.value,100);assert.equal(sales.records,1);assert.equal(customers.records,1);assert.equal(other.records,2);assert.equal(other.scope,'unlinked');
  const emptyFilters=[{kind:'table',tableId:products.id,column:'category',value:'Not a category'}];
  const empty=await queryLargeAnalytics(r.session,'__workspace',{filters:emptyFilters});
  const salesCard=empty.cards.find(t=>t.id===sales.id);
  const detail=await queryLargeAnalytics(r.session,sales.id,{metric:'Revenue',filters:emptyFilters});
  assert.equal(salesCard.records,0);
  assert.equal(detail.total,0);
  assert.equal(salesCard.value,detail.total,'empty additive totals must agree across workspace and detail');
  await assert.rejects(queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'table',tableId:products.id,column:'fake',value:'Books'}}),/Invalid source/);
 });
});

test('geographic comparisons narrow by selected postal prefixes without becoming identity joins',async()=>{
 await analyze(files,async r=>{
  const result=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'commerce',filterId:'customer-state',value:'RJ'}});
  const geo=result.cards.find(c=>c.name.endsWith('olist_geolocation_dataset.csv'));
  assert.equal(geo.scope,'geography');assert.equal(geo.records,1);assert.equal(result.connected.kpis.find(x=>x.label==='Orders').value,1);
  const fromGeo=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'table',tableId:geo.id,column:'geolocation_state',value:'SP'}});
  assert.equal(fromGeo.connected.crossScope,'independent');assert.equal(fromGeo.connected.kpis.find(x=>x.label==='Orders').value,3);
  assert.equal(fromGeo.cards.find(c=>c.name.endsWith('olist_customers_dataset.csv')).scope,'geography');
  assert.equal(fromGeo.cards.find(c=>c.name.endsWith('olist_customers_dataset.csv')).records,2);
 });
});
test('cross-filter uses full rows rather than 100-row previews on 120,000 records',async()=>{
 const n=120000;
 const big='customer_id,transaction_id,Revenue\n'+Array.from({length:n},(_,i)=>'c'+(i%2+1)+',t'+i+',1').join('\n')+'\n';
 await analyze({'customers.csv':'customer_id,customer_name\nc1,Alice\nc2,Bob\n','transactions.csv':big},async r=>{
  const full=await queryLargeAnalytics(r.session,'__workspace',{});
  const customers=full.cards.find(t=>t.name.endsWith('customers.csv'));
  const result=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'table',tableId:customers.id,column:'customer_name',value:'Alice'}});
  const t=result.cards.find(t=>t.name.endsWith('transactions.csv'));assert.equal(t.records,n/2);assert.equal(t.value,n/2);assert.equal(t.preview.length,5);
 });
});
test('ambiguous competing lookup paths are not guessed',async()=>{
 const fixture={'customers.csv':'customer_id,customer_name\nc1,Alice\nc2,Bob\n','sales.csv':'customer_id,customer_name,Revenue\nc1,Alice,100\nc2,Bob,200\n'};
 await analyze(fixture,async r=>{
  const customers=r.datasets.find(t=>t.name.endsWith('customers.csv'));
  assert.equal(r.relationships.filter(l=>l.qualified).length,2);
  const result=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'table',tableId:customers.id,column:'customer_name',value:'Alice'}});
  const sales=result.cards.find(t=>t.name.endsWith('sales.csv'));
  assert.equal(sales.scope,'ambiguous');assert.equal(sales.records,2);assert.equal(sales.value,300);
 });
});
test('commerce time-trend click uses the displayed period and resets correctly',async()=>{
 await analyze(files,async r=>{
  const day=await queryLargeAnalytics(r.session,'__workspace',{trendGrain:'week',selection:{kind:'commerce',filterId:'trend',value:'2024-12-30',period:'week'}});
  assert.equal(day.connected.kpis.find(x=>x.label==='Orders').value,3);
  const none=await queryLargeAnalytics(r.session,'__workspace',{selection:{kind:'commerce',filterId:'trend',value:'2025-02-01',period:'month'}});
  assert.equal(none.connected.kpis.find(x=>x.label==='Orders').value,0);
 });
});

test('filter stack ORs values within one field, ANDs fields, removes one filter and resets',async()=>{
 await analyze(files,async r=>{
  const all=await queryLargeAnalytics(r.session,'__workspace',{}),get=n=>all.cards.find(x=>x.name.endsWith(n));
  const customer=get('olist_customers_dataset.csv'),table=(column,value)=>({kind:'table',tableId:customer.id,column,value});
  const a=table('customer_state','SP'),b=table('customer_state','RJ'),c=table('customer_city','City A');
  const both=await queryLargeAnalytics(r.session,'__workspace',{filters:[a,b,c,a]});
  assert.equal(both.filters.length,3);assert.equal(both.selectedEntity.value,'City A');
  assert.equal(both.connected.kpis.find(x=>x.label==='Orders').value,1);
  assert.equal(both.cards.find(x=>x.id===customer.id).records,1);
  const removed=await queryLargeAnalytics(r.session,'__workspace',{filters:[a,b]});assert.equal(removed.connected.kpis.find(x=>x.label==='Orders').value,3);
  const none=await queryLargeAnalytics(r.session,'__workspace',{filters:[a,table('customer_city','City C')]});
  assert.equal(none.connected.kpis.find(x=>x.label==='Orders').value,0);
  const reset=await queryLargeAnalytics(r.session,'__workspace',{filters:[]});assert.deepEqual(reset.cards.map(x=>x.records),all.cards.map(x=>x.records));assert.equal(reset.selectedEntity,null);
  await assert.rejects(queryLargeAnalytics(r.session,'__workspace',{filters:Array(13).fill(a)}),/up to 12/);
 });
});
test('shared path combines seller and product restrictions on the same line before reaching orders',async()=>{
 await analyze(files,async r=>{
  const all=await queryLargeAnalytics(r.session,'__workspace',{}),get=n=>all.cards.find(x=>x.name.endsWith(n));
  const product=get('olist_products_dataset.csv'),seller=get('olist_sellers_dataset.csv');
  const match=await queryLargeAnalytics(r.session,'__workspace',{filters:[{kind:'table',tableId:product.id,column:'product_id',value:'p1'},{kind:'table',tableId:seller.id,column:'seller_id',value:'s1'}]});
  assert.equal(match.connected.kpis.find(x=>x.label==='Orders').value,2);
  const conflict=await queryLargeAnalytics(r.session,'__workspace',{filters:[{kind:'table',tableId:product.id,column:'product_id',value:'p1'},{kind:'table',tableId:seller.id,column:'seller_id',value:'s3'}]});
  assert.equal(conflict.connected.kpis.find(x=>x.label==='Orders').value,0);
  assert.equal(conflict.cards.find(x=>x.name.endsWith('olist_order_items_dataset.csv')).records,0);
  const commerce=await queryLargeAnalytics(r.session,'__workspace',{filters:[{kind:'commerce',filterId:'category',value:'Alpha'},{kind:'commerce',filterId:'seller',value:'s3'}]});
  assert.equal(commerce.connected.kpis.find(x=>x.label==='Orders').value,0);
 });
});
test('explicit geolocation role produces a customer postal cohort without identity inference',async()=>{
 await analyze(files,async r=>{
  const full=await queryLargeAnalytics(r.session,'__workspace',{}),geo=full.cards.find(x=>x.name.endsWith('olist_geolocation_dataset.csv')),customer=full.cards.find(x=>x.name.endsWith('olist_customers_dataset.csv'));
  assert.ok(geo.geoTargets.some(x=>x.id===customer.id));
  const result=await queryLargeAnalytics(r.session,'__workspace',{filters:[{kind:'table',tableId:geo.id,column:'geolocation_city',value:'City C',postalTargetId:customer.id}]});
  assert.equal(result.connected.kpis.find(x=>x.label==='Orders').value,1);
  assert.equal(result.cards.find(x=>x.id===customer.id).records,1);
  assert.equal(result.cards.find(x=>x.id===geo.id).records,1);
  assert.match(result.filters[0].label,/postal cohort/);
  await assert.rejects(queryLargeAnalytics(r.session,'__workspace',{filters:[{kind:'table',tableId:geo.id,column:'geolocation_city',value:'City C',postalTargetId:'unverified'}]}),/verified, unambiguous/);
 });
});
test('compound key lookup uses complete tuples, not mistaken component-wise joins',async()=>{
 await analyze({'orderlines.csv':'order_id,line_id,category\no1,1,Books\no1,2,Toys\no2,1,Toys\no2,2,Books\n','events.csv':'order_id,line_id,event_id,amount\no1,1,e1,10\no1,1,e2,20\no1,2,e3,40\no2,1,e4,90\no2,2,e5,8\n'},async r=>{
  const full=await queryLargeAnalytics(r.session,'__workspace',{}),source=full.cards.find(x=>x.name.endsWith('orderlines.csv'));
  assert.equal(full.compositeRelationships.length,1);
  const result=await queryLargeAnalytics(r.session,'__workspace',{filters:[{kind:'table',tableId:source.id,column:'category',value:'Books'}]});
  const event=result.cards.find(x=>x.name.endsWith('events.csv'));assert.equal(event.records,3);assert.equal(event.value,38);assert.equal(event.scope,'linked');
  const exact=await queryLargeAnalytics(r.session,'__workspace',{filters:[{kind:'table',tableId:source.id,column:'order_id',value:'o1'},{kind:'table',tableId:source.id,column:'line_id',value:'1'}]});
  assert.equal(exact.cards.find(x=>x.name.endsWith('events.csv')).value,30);
 });
});

test('Task 2: source analytics, workspace cards and commerce detail share verified scope without multiplying rows',async()=>{
 await analyze(files,async r=>{
  const source=name=>r.datasets.find(d=>d.name.endsWith(name));
  const items=source('olist_order_items_dataset.csv'),translation=source('product_category_name_translation.csv'),customers=source('olist_customers_dataset.csv'),orders=source('olist_orders_dataset.csv'),payments=source('olist_order_payments_dataset.csv');
  const linkedColumn=Object.entries(items.serverAnalytics.previewFilterTargets).find(([,t])=>t.tableId===translation.id&&t.column==='product_category_name_english')?.[0];
  assert.ok(linkedColumn,'translated category has a verified original source');
  const byCategory=await queryLargeAnalytics(r.session,items.id,{metric:'__count',dimension:linkedColumn});
  const category=byCategory.groups.find(g=>g.filterTarget?.tableId===translation.id&&g.filterTarget.column==='product_category_name_english');
  // The displayed enriched label is mapped to its actual source column.
  assert.ok(category,JSON.stringify(items.serverAnalytics.groups.map(g=>[g.column,g.filterTarget])));
  assert.ok(category.labels.includes('Alpha'));
  const pick={kind:'table',...category.filterTarget,value:'Alpha'},filters=[pick];
  const workspace=await queryLargeAnalytics(r.session,'__workspace',{filters});
  const stats=await queryLargeAnalytics(r.session,items.id,{metric:'freight_value',filters});
  assert.equal(stats.records,3);assert.equal(stats.total,6);assert.equal(stats.scope.totalRows,5);assert.equal(stats.scope.filtered,true);
  assert.equal(stats.scope.workspace.status,'linked');assert.equal(stats.scope.workspace.filters.length,1);
  assert.equal(stats.records,workspace.cards.find(c=>c.id===items.id).records);
  assert.equal(stats.preview.length,3);assert.ok(stats.preview.every(x=>['p1','p2'].includes(x.product_id)));
  assert.equal(stats.quality.find(x=>x.name==='product_id').present,3);
  const detailed=await queryLargeAnalytics(r.session,'__connected',{filters});
  assert.equal(detailed.crossScope,'cohort');assert.equal(detailed.kpis.find(k=>k.label==='Item sales').value,100);
  assert.deepEqual(detailed.kpis,workspace.connected.kpis);
  assert.deepEqual(workspace.connected.workspaceFilters,detailed.workspaceFilters);
  assert.deepEqual(workspace.connected.scope.workspace,detailed.scope.workspace);
  assert.ok(workspace.connected.scope.workspace.applied);
  const paymentStats=await queryLargeAnalytics(r.session,payments.id,{metric:'payment_value',filters});
  assert.equal(paymentStats.records,4);assert.equal(paymentStats.total,100);
  const local=await queryLargeAnalytics(r.session,items.id,{metric:'freight_value',filters,dimension:'seller_id',dimensionValue:'s1'});
  assert.equal(local.records,2);assert.equal(local.total,4);assert.equal(local.scope.totalRows,5);assert.ok(local.scope.filters.some(x=>x.includes('seller_id')));
  const city={kind:'table',tableId:customers.id,column:'customer_city',value:'City C',period:'month'};
  const empty=await queryLargeAnalytics(r.session,items.id,{metric:'freight_value',filters:[pick,city]});
  assert.equal(empty.records,0);assert.equal(empty.total,0);assert.deepEqual(empty.preview,[]);assert.ok(empty.quality.every(q=>q.present===0&&q.missing===0));
  const trend=await queryLargeAnalytics(r.session,orders.id,{metric:'__count',trendGrain:'week'});
  assert.equal(trend.trend.filterTarget.tableId,orders.id);assert.equal(trend.trend.filterTarget.period,'week');
  const period=await queryLargeAnalytics(r.session,orders.id,{metric:'__count',filters:[{kind:'table',...trend.trend.filterTarget,value:trend.trend.labels[0]}]});
  assert.equal(period.records,3);
  const reset=await queryLargeAnalytics(r.session,items.id,{metric:'freight_value',filters:[]});
  assert.equal(reset.records,5);assert.equal(reset.total,15);assert.equal(reset.scope.filtered,false);assert.equal(items.serverAnalytics.records,5);
 });
});

test('Task 2: exact full-data paginated results, original date anchor and independent tables',async()=>{
 const n=120000;
 const records='customer_id,transaction_id,Revenue,event_date,Region\n'+Array.from({length:n},(_,i)=>'c'+(i%2+1)+',t'+i+',1,'+(i%2===0?'2024-01-01':'2025-01-01')+','+(i%4===0?'':'North')).join('\n')+'\n';
 await analyze({'customers.csv':'customer_id,customer_name\nc1,Alice\nc2,Bob\n','transactions.csv':records,'unrelated.csv':'warehouse_id,location\nw1,East\nw2,West\n'},async r=>{
  const customer=r.datasets.find(d=>d.name.endsWith('customers.csv')),tx=r.datasets.find(d=>d.name.endsWith('transactions.csv')),independent=r.datasets.find(d=>d.name.endsWith('unrelated.csv'));
  const filters=[{kind:'table',tableId:customer.id,column:'customer_name',value:'Alice'}];
  const page=await queryLargeAnalytics(r.session,tx.id,{metric:'Revenue',filters,page:599});
  assert.equal(page.records,60000);assert.equal(page.total,60000);assert.equal(page.page,599);assert.equal(page.preview.length,100);assert.ok(page.preview.every(row=>row.customer_id==='c1'));
  assert.equal(page.quality.find(q=>q.name==='Region').missing,30000);
  const relative=await queryLargeAnalytics(r.session,tx.id,{metric:'Revenue',filters,grain:'month'});
  assert.equal(relative.records,0,'relative time window stays anchored to latest original source date');
  const alone=await queryLargeAnalytics(r.session,independent.id,{metric:'__count',filters});
  assert.equal(alone.records,2);assert.equal(alone.scope.filtered,false);assert.equal(alone.scope.workspace.status,'unlinked');
  assert.equal(alone.scope.workspace.filters.length,1);assert.ok(alone.keyInsights.some(i=>i.includes('unchanged')));
  const reset=await queryLargeAnalytics(r.session,tx.id,{metric:'Revenue',filters:[]});
  assert.equal(reset.records,n);assert.equal(reset.total,n);
 });
});

test('Task 4: connected report distinguishes verified partial order scope and independent filters',async()=>{
 await analyze({...files,'warehouses.csv':'warehouse_id,warehouse_name\nw1,East\nw2,West\n'},async r=>{
  const warehouse=r.datasets.find(d=>d.name.endsWith('warehouses.csv')),customer=r.datasets.find(d=>d.name.endsWith('olist_customers_dataset.csv'));
  const unlinked={kind:'table',tableId:warehouse.id,column:'warehouse_name',value:'East',period:'month'};
  const linked={kind:'table',tableId:customer.id,column:'customer_city',value:'City A',period:'month'};
  const a=await queryLargeAnalytics(r.session,'__workspace',{filters:[unlinked]});
  assert.equal(a.connected.crossScope,'independent');assert.equal(a.connected.scope.workspace.status,'unlinked');
  assert.equal(a.connected.kpis.find(k=>k.label==='Item sales').value,150);
  const b=await queryLargeAnalytics(r.session,'__workspace',{filters:[linked,unlinked]});
  assert.equal(b.connected.crossScope,'cohort');assert.equal(b.connected.scope.workspace.status,'partial');
  assert.equal(b.connected.kpis.find(k=>k.label==='Item sales').value,30);
  assert.equal(b.connected.workspaceFilters.length,2);assert.ok(b.connected.scope.workspace.evidence.unreachable.length);
  const c=await queryLargeAnalytics(r.session,'__connected',{filters:[linked,unlinked]});
  assert.deepEqual(c.scope.workspace,b.connected.scope.workspace);
  const reset=await queryLargeAnalytics(r.session,'__workspace',{filters:[]});
  assert.equal(reset.connected.crossScope,'all');assert.equal(reset.connected.scope.workspace.status,'all');assert.equal(reset.connected.kpis.find(k=>k.label==='Item sales').value,150);
 });
});
