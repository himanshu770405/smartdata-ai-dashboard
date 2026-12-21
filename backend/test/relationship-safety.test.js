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
