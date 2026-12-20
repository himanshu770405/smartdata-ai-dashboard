import test from 'node:test';
import assert from 'node:assert/strict';
import {packageQuote,SERVICES,SERVICE_IDS,TIER_NAMES,JOBS_PER_PAYMENT} from '../src/pricingCatalog.ts';
test('Single-service launch price and the two-job allowance matches each approved package',()=>{
 assert.equal(JOBS_PER_PAYMENT,2);
 assert.deepEqual(TIER_NAMES,['Basic','Advanced','Pro']);
 const expected={pdf:[323,599,999],cleaning:[323,649,1199],analytics:[323,799,1499]};
 for (const service of SERVICE_IDS) for(let tier=0;tier<3;tier++){
  const p=packageQuote(service,tier);
  assert.equal(p.priceINR,expected[service][tier]);
  assert.equal(p.jobs,2);assert.equal(p.pricePerJob,p.priceINR/2);
  assert.deepEqual(p.valueByService,[{service,jobs:2,limits:SERVICES[service].tiers[tier].limits}]);
 }
});
test('Combos include two jobs in each service, six total and honest package savings',()=>{
 for(const [tier,price,saving] of [[0,799,170],[1,1599,448],[2,2799,898]]){
  const p=packageQuote('combo',tier);assert.equal(p.jobs,6);assert.equal(p.priceINR,price);assert.equal(p.separatePriceINR-price,saving);
  assert.deepEqual(p.valueByService.map(s=>s.jobs),[2,2,2]);
 }
});
test('All feature lists are shared across tiers and allowance increases; invalid tiers rejected',()=>{
 for(const service of SERVICE_IDS){
  assert.ok(SERVICES[service].features.length>=4);
  for(let i=1;i<3;i++) for(let j=0;j<SERVICES[service].tiers[i].limits.length;j++)assert.ok(SERVICES[service].tiers[i].limits[j].value>SERVICES[service].tiers[i-1].limits[j].value);
 }
 assert.throws(()=>packageQuote('pdf',-1));
 assert.throws(()=>packageQuote('combo',3));
});
