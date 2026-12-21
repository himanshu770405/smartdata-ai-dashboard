import {test} from 'node:test';
import assert from 'node:assert/strict';
import {usableSmartMeasures,reportAlerts} from '../src/components/smartReportModel.ts';
const metric=(name,kind,aggregation,valid,negative,value)=>({name,kind,aggregation,aggregationLabel:aggregation+' · '+name,valid,negative,value});
test('report metrics require safe aggregation and exact matching-row counts',()=>{
 const good=metric('revenue','additive','sum',3,1,100),bad=metric('postal_code','identifier','sum',3,0,123),rate=metric('rate','nonadditive','sum',3,0,99),tooMany=metric('cost','additive','sum',4,0,10);
 assert.deepEqual(usableSmartMeasures({metrics:[good,bad,rate,tooMany]},3),[good]);
 assert.deepEqual(usableSmartMeasures(undefined,3),[]);
});
test('alerts communicate factual evidence, not invented risk or causal explanations',()=>{
 const data={metrics:[metric('profit','additive','sum',3,1,100)]};
 const alerts=reportAlerts(data,3,[{name:'seller',present:2,missing:1},{name:'bad',present:3,missing:5}],{labels:['Jan','Feb'],values:[100,70]});
 assert.deepEqual(alerts.map(a=>[a.kind,a.value]),[['missing',1],['negative',1],['decline',-30]]);
 assert.deepEqual(reportAlerts(undefined,0,[],{labels:[],values:[]}),[]);
});
