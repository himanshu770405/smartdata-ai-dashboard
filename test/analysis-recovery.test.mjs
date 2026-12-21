import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completeRecoveryTables,recoveryCsv,validateRecoveredTables,translateAnalysisIds,sameVerifiedRelationships,createAnalysisRecovery} from '../src/components/analysisRecovery.ts';
const t={id:'old',name:'Inventory.csv',headers:['Product Name','Product ID','Units Sold'],rows:[{'Product Name':'Power Bank','Product ID':'001','Units Sold':'300'},{'Product Name':'Power Bank','Product ID':'002','Units Sold':'72'},{'Product Name':'Eye Mask','Product ID':'003','Units Sold':'100'}],fullRowCount:3,large:false,analysisJob:{id:'job',token:'old-token'},serverRelations:[]};
test('only complete saved rows can restore; never infer full totals from a preview',()=>{
 assert.equal(completeRecoveryTables([t]),true);
 assert.equal(completeRecoveryTables([{...t,fullRowCount:1000}]),false);
 assert.equal(completeRecoveryTables([{...t,large:true}]),false);
 assert.equal(completeRecoveryTables([{...t,headers:[...t.headers,'missing']}]),false);
 assert.match(recoveryCsv(t),/"Power Bank","001","300"/);
 const restored={...t,id:'new',sourceIndex:0,rows:[...t.rows].reverse()};
 assert.equal(validateRecoveredTables([t],[restored]).toServer.get('old'),'new');
 assert.equal(validateRecoveredTables([t],[{...restored,rows:[{...t.rows[0],'Units Sold':999},...t.rows.slice(1)]}]),null);
});
test('structural IDs translate while exact row values and chart labels are untouched',()=>{
 const obj={filters:[{kind:'table',tableId:'old',value:'old',period:'month'}],dimensions:{old:'Product Name'},cards:[{id:'old',preview:[{id:'old',tableId:'old'}],chart:{labels:['old'],filterTarget:{tableId:'old'}}}]};
 const x=translateAnalysisIds(obj,new Map([['old','new']]));
 assert.deepEqual(x.filters,[{kind:'table',tableId:'new',value:'old',period:'month'}]);
 assert.deepEqual(x.dimensions,{new:'Product Name'});assert.equal(x.cards[0].id,'new');
 assert.deepEqual(x.cards[0].preview,obj.cards[0].preview);assert.deepEqual(x.cards[0].chart.labels,['old']);assert.equal(x.cards[0].chart.filterTarget.tableId,'new');
});
test('reject restoration if any verified relationship changed',()=>{
 const r={a:{id:'old'},b:{id:'other'},ha:'Product ID',hb:'ID',matches:3,qualified:true};
 assert.equal(sameVerifiedRelationships([{...t,serverRelations:[r]}],[{...r,a:{id:'new'},b:{id:'new-other'}}],new Map([['old','new'],['other','new-other']])),true);
 assert.equal(sameVerifiedRelationships([{...t,serverRelations:[r]}],[],new Map()),false);
});
test('expired server session replays exact clicked product on the restored session',async()=>{
 let requests=[],uploads=0;
 const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
 const fetcher=async(url,init)=>{
  if(url.endsWith('/api/upload')){uploads++;assert.equal(init.body.get('temporary'),'true');return json({pending:true,temporary:true,jobId:'live',token:'new-token'},202);}
  if(url.includes('/api/jobs/live'))return json({ok:true,temporary:true,datasets:[{...t,id:'new',sourceIndex:0}],relationships:[]});
  const p=JSON.parse(init.body);requests.push(p);
  if(p.jobId==='job')return json({error:'Expired'},410);
  assert.equal(init.headers['X-SmartData-Job-Token'],'new-token');
  return json({analytics:{records:2,total:372,scope:{workspace:{filters:p.options.filters}},preview:t.rows.slice(0,2)}});
 };
 const manager=createAnalysisRecovery('https://test.invalid',fetcher);manager.register([t]);
 const options={filters:[{kind:'table',tableId:'old',column:'Product Name',value:'Power Bank',period:'month'}]};
 const r=await manager.request(t.analysisJob,'old',options,AbortSignal.timeout(10000));
 assert.equal(r.records,2);assert.equal(r.total,372);assert.equal(r.scope.workspace.filters[0].tableId,'old');assert.equal(requests[1].datasetId,'new');assert.equal(requests[1].options.filters[0].tableId,'new');
 await manager.request(t.analysisJob,'old',options,AbortSignal.timeout(10000));assert.equal(uploads,1);assert.equal(manager.activeJob(t.analysisJob).id,'live');
});
test('preview-only expired session fails closed and never uploads incomplete dataset',async()=>{
 let calls=0;const manager=createAnalysisRecovery('https://test.invalid',async()=>{calls++;return new Response('{}',{status:410})});manager.register([{...t,fullRowCount:1000,large:true}]);
 await assert.rejects(manager.request(t.analysisJob,'old',{},AbortSignal.timeout(1000)),/Re-upload/);assert.equal(calls,1);
});
