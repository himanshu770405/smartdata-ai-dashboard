import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deriveAdvancedSummary} from '../src/components/advancedSummary.ts';

const sample={
 metric:'Units Sold',records:500000,total:2499568055,aggregation:'sum',aggregationLabel:'Sum · Units Sold',
 scope:{filtered:false,records:500000,totalRows:500000,rankMode:'top',trendGrain:'month'},
 groups:[{column:'Item Type',labels:['Fruits','Clothes'],values:[220,180],groupCount:12}],
 trend:{labels:['2016-01-01','2016-02-01'],values:[42,50],groupCount:91},
 statistics:{count:500000,min:1,mean:4999.13611,max:10000,stddev:200}
};
test('full-data executive summary preserves exact totals and labels bounded chart scope',()=>{
 const r=deriveAdvancedSummary('Sales',sample,123,'All 5,00,000 clean records');
 assert.equal(r.kpis[0].value,2499568055);
 assert.equal(r.kpis[3].value,'2016-02-01');
 assert.equal(r.kpis[4].value,'Fruits');
 assert.equal(r.kpis[5].value,123);
 assert.match(r.trend.scope,/latest 2 of 91 periods/);
 assert.match(r.share.scope,/shown groups only \(400\)/);
 assert.match(r.share.insight,/55%/);
 assert.equal(r.range.max,10000);
 assert.equal(r.range.count,500000);
});
test('non-additive and signed values cannot create misleading share totals',()=>{
 for(const stats of [{...sample,aggregation:'avg',aggregationLabel:'Average · Units Sold'},{...sample,groups:[{column:'Item Type',labels:['A','B'],values:[-10,20]}]}]){
  const r=deriveAdvancedSummary('Sales',{...stats,records:8,statistics:{count:6,min:-10,mean:5,max:20,stddev:3}},0,'Filtered 8 of 500,000 clean records');
  assert.equal(r.share.title,'Share / distribution · numeric coverage');
  assert.deepEqual(r.share.values,[6,2]);
  assert.match(r.share.insight,/75%/);
 }
});
test('missing summaries and empty filters have no invented category, trend, or numeric range',()=>{
 const r=deriveAdvancedSummary('Empty',{...sample,records:0,total:0,groups:[],trend:{labels:[],values:[]},statistics:null},0,'Filtered 0 records');
 assert.equal(r.kpis[3].value,null);
 assert.equal(r.kpis[4].value,null);
 assert.deepEqual(r.share.values,[]);
 assert.equal(r.range,null);
});
test('bottom ranking does not claim an overall top category',()=>{
 const r=deriveAdvancedSummary('Sales',{...sample,scope:{...sample.scope,rankMode:'bottom'}},0,'All records');
 assert.match(r.kpis[4].note,/highest of bottom 2 shown groups/);
});

test('advanced chart filter provenance survives display formatting and dropped invalid values',()=>{
 const target={tableId:'customers',column:'customer_city',period:'month'};
 const labels=['são_paulo','bad value','0001','(blank)','x'.repeat(501)],values=[10,NaN,20,5,7];
 const group={column:'city',labels,values,filterTarget:target,selectable:[true,true,true,false,true]};
 const r=deriveAdvancedSummary('Sales',{...sample,groups:[group],trend:{...sample.trend,filterTarget:{tableId:'orders',column:'created_at',period:'week'}}},0,'Confirmed full data');
 assert.deepEqual(r.category.labels,['são paulo','0001','Unspecified','x'.repeat(501)]);
 assert.deepEqual(r.category.exactLabels,[labels[0],labels[2],labels[3],labels[4]]);
 assert.deepEqual(r.category.selectable,[true,true,false,false]);
 assert.deepEqual(r.category.filterTarget,target);assert.deepEqual(r.share.exactLabels,r.category.exactLabels);
 assert.equal(r.trend.filterTarget.period,'week');assert.deepEqual(r.trend.exactLabels,sample.trend.labels);
});
test('synthetic numeric coverage and range do not invent filter targets',()=>{
 const group={...sample.groups[0],filterTarget:{tableId:'sales',column:'region',period:'month'}};
 const r=deriveAdvancedSummary('Sales',{...sample,aggregation:'avg',aggregationLabel:'Average',groups:[group]},0,'Scope');
 assert.ok(r.category.filterTarget);assert.equal(r.share.filterTarget,undefined);assert.equal(r.share.exactLabels,undefined);
 assert.equal(r.range.filterTarget,undefined);
});
