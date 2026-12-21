import {test} from 'node:test';
import assert from 'node:assert/strict';
import {REPORT_SECTIONS,qualitySummary,importRelations,reportGroups} from '../src/components/advancedReportSections.ts';
test('exact completeness uses matching row denominator, not original source size',()=>{
 const r=qualitySummary(5,[{name:'category',present:4,missing:1},{name:'seller',present:2,missing:3}]);
 assert.deepEqual(r.fields.map(f=>[f.name,f.completeness]),[['seller',40],['category',80]]);
 assert.equal(r.cells,10);assert.equal(r.missing,4);assert.equal(r.completeness,60);assert.equal(r.affectedFields,2);
});
test('zero rows give undefined percentage; inconsistent or unavailable evidence cannot become a fabricated metric',()=>{
 const r=qualitySummary(0,[{name:'seller',present:0,missing:0}]);assert.equal(r.completeness,null);assert.equal(r.fields[0].completeness,null);
 assert.equal(qualitySummary(3,[{name:'seller',present:5,missing:0}]),null);assert.equal(qualitySummary(3,[]),null);
 assert.equal(qualitySummary(3,[{name:'seller',present:4,missing:-1}]),null);
});
test('relationship evidence excludes other imports and foreign bridge hubs',()=>{
 const relation=(a,b,hub)=>({a:{id:a},b:{id:b},...(hub?{bridgeVia:{id:hub}}:{}),key:a+b});
 const inScope=relation('a','b'),bridge=relation('a','b','orders');
 const links=[inScope,relation('a','x'),relation('x','y'),relation('a','b','foreign'),bridge];
 assert.deepEqual(importRelations(links,new Set(['a','b','orders'])),[inScope,bridge]);
 assert.deepEqual(importRelations(links,new Set()),[]);
});
test('entity charts preserve exact labels and values without duplicate ranking or invented groups',()=>{
 const a={column:'seller_id',labels:['0001','0002'],values:[2,5]},b={column:'city',labels:['são paulo'],values:[6]};
 assert.deepEqual(reportGroups([a,b,{column:'empty',labels:[],values:[]},{column:'bad',labels:['x'],values:[NaN]}],a),[a,b]);
 assert.equal(REPORT_SECTIONS.length,6);assert.equal(new Set(REPORT_SECTIONS.map(([id])=>id)).size,6);
});
