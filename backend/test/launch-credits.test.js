import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import express from 'express';
import {plan,limits,validateInput,validateOutput,services,catalog} from '../billing/credit-policy.js';
import {validSignature,verifyCheckoutSignature,verifyCapture} from '../billing/verified-payment.js';
import {runCreditJob} from '../billing/worker-credit.js';
import {billingRouter} from '../billing/router.js';
const tiers=['basic','advanced','pro'];
test('12 exact plan SKUs, INR paise, two grants per service; schema prices agree with catalog',()=>{
 const prices={pdf:[323,599,999],cleaning:[323,649,1199],analytics:[323,799,1499],combo:[799,1599,2799]};
 const sql=readFileSync(new URL('../billing/schema.sql',import.meta.url),'utf8');
 for(const [group, amounts] of Object.entries(prices))for(const [i,price] of amounts.entries()){
   const p=plan(group+'-'+tiers[i]);assert.equal(p.amount,price*100);assert.equal(p.grants.length,group==='combo'?3:1);assert.equal(p.grants.reduce((a,b)=>a+b.units,0),group==='combo'?6:2);
   assert.ok(sql.includes("('"+p.sku+"','"+group+"',"+i+","+p.amount+")"));
 }
 assert.throws(()=>plan('pdf-free'));assert.throws(()=>plan('combo-pro;'));
});
test('exact boundary inputs for every paid tier and service, rejecting files/rows one above cap',()=>{
 for(const service of services)for(let tier=0;tier<3;tier++){
  const cap=limits(service,tier,false), rows=cap.rows??1000;
  assert.equal(cap.files,[3,10,25][tier]);if(service!=='pdf')assert.equal(cap.rows,[5000,25000,100000][tier]);
  validateInput(service,tier,false,{files:cap.files,rows});
  assert.throws(()=>validateInput(service,tier,false,{files:cap.files+1,rows}));
  if(cap.rows!==null)assert.throws(()=>validateInput(service,tier,false,{files:1,rows:cap.rows+1}));
  for(const bad of [-1,0,1.5,NaN,Infinity])assert.throws(()=>validateInput(service,tier,false,{files:1,rows:bad}));
  if(service==='pdf'){assert.equal(cap.pages,[100,500,1000][tier]);validateOutput(service,tier,false,{pages:cap.pages,charts:0});assert.throws(()=>validateOutput(service,tier,false,{pages:cap.pages+1,charts:0}));}
  if(service==='analytics'){assert.equal(cap.charts,[5,15,30][tier]);validateOutput(service,tier,false,{pages:0,charts:cap.charts});assert.throws(()=>validateOutput(service,tier,false,{pages:0,charts:cap.charts+1}));}
 }
});
test('demo limits 1 file / 100 rows / 3 charts / 5 PDF pages; invalid metrics fail closed',()=>{
 assert.deepEqual(catalog.demo,{uses:1,files:1,rows:100,charts:3,pages:5});
 for(const service of services){
   validateInput(service,null,true,{files:1,rows:100});
   assert.throws(()=>validateInput(service,null,true,{files:2,rows:100}));
   assert.throws(()=>validateInput(service,null,true,{files:1,rows:101}));
 }
 validateOutput('pdf',null,true,{pages:5,charts:0});
 validateOutput('analytics',null,true,{pages:5,charts:3});
 validateOutput('cleaning',null,true,{pages:0,charts:0});
 assert.throws(()=>validateOutput('pdf',null,true,{pages:6,charts:0}));
 assert.throws(()=>validateOutput('analytics',null,true,{pages:0,charts:4}));
 assert.throws(()=>validateOutput('analytics',null,true,{pages:6,charts:3}));
 assert.throws(()=>validateOutput('pdf',null,true,{pages:0,charts:0}));
 assert.throws(()=>validateOutput('cleaning',null,true,{pages:0,charts:1}));
 assert.throws(()=>validateInput('pdf',null,true,{files:'1',rows:100}));
});
test('valid HMAC only, captured exact amount and order only, no refunded/authorized payment',()=>{
 const secret='fake-test-only',order={order_id:'order_abc',amount_paise:32300};
 const payment={id:'pay_xyz',order_id:order.order_id,currency:'INR',amount:32300,captured:true,status:'captured',amount_refunded:0};
 const sig=createHmac('sha256',secret).update('order_abc|pay_xyz').digest('hex');
 assert.equal(verifyCheckoutSignature(order.order_id,payment.id,sig,secret),true);
 assert.equal(verifyCheckoutSignature(order.order_id,'pay_other',sig,secret),false);
 assert.equal(validSignature('x','a',secret),false);
 assert.equal(verifyCapture(order,payment),'pay_xyz');
 for(const bad of [{amount:32299},{currency:'USD'},{order_id:'order_other'},{status:'authorized'},{captured:false},{amount_refunded:1},{amount:'32300'}])assert.throws(()=>verifyCapture(order,{...payment,...bad}));
});
const receipt={ref:'private/test/object',sha256:'a'.repeat(64),pages:0,charts:0};
function worker(override={},ledgerOverride={}){
 const calls=[];const ledger=Object.fromEntries(['reserve','finish','fail'].map(k=>[k,async data=>{calls.push(k);return ledgerOverride[k]?.(data);}]));
 return {calls,run:()=>runCreditJob({ledger,owner:'test-owner',jobId:'test-job',service:'cleaning',tier:0,demo:false,measure:async()=>({files:1,rows:4}),generateAndStore:async()=>{calls.push('generate');return receipt;},...override})};
}
test('worker only deducts after valid stored output; invalid upload never reserves',async()=>{
 const ok=worker();assert.deepEqual(await ok.run(),receipt);assert.deepEqual(ok.calls,['reserve','generate','finish']);
 const invalid=worker({measure:async()=>({files:4,rows:5001})});await assert.rejects(invalid.run());assert.deepEqual(invalid.calls,[]);
 const failed=worker({generateAndStore:async()=>{throw Error('storage failure');}});await assert.rejects(failed.run());assert.deepEqual(failed.calls,['reserve','fail']);
 const malformed=worker({generateAndStore:async()=>({...receipt,sha256:''})});await assert.rejects(malformed.run());assert.deepEqual(malformed.calls,['reserve','fail']);
 const ambiguous=worker({}, {finish:()=>{throw Error('database response lost');}});await assert.rejects(ambiguous.run());assert.deepEqual(ambiguous.calls,['reserve','generate','finish']);
});
const testEnv={BILLING_TEST_MODE:'1',BILLING_SUPABASE_URL:'https://test-staging.supabase.co',BILLING_SUPABASE_PUBLISHABLE_KEY:'test-publishable',BILLING_SUPABASE_SERVICE_ROLE_KEY:'fake-server-secret',BILLING_ENABLE_TEST_CHECKOUT:'1',RAZORPAY_TEST_KEY_ID:'rzp_test_fake',RAZORPAY_TEST_KEY_SECRET:'fake-merchant-secret'};
async function withRouter(env,upstream,fn){
 const app=express();app.use(express.json());app.use('/api/billing',billingRouter(env,upstream));
 const server=app.listen(0,'127.0.0.1');await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
 try{const base='http://127.0.0.1:'+server.address().port+'/api/billing';await fn((path,options={})=>fetch(base+path,options));}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
test('default disabled and production project or live merchant key never permits checkout',async()=>{
 const never=async()=>{throw Error('No upstream call allowed');};
 for(const env of [{},{...testEnv,BILLING_SUPABASE_URL:'https://bxcypkedkkfuwexdthss.supabase.co'},{...testEnv,SUPABASE_URL:testEnv.BILLING_SUPABASE_URL}]){
  await withRouter(env,never,async request=>assert.equal((await request('/balance')).status,503));
 }
 await withRouter({...testEnv,RAZORPAY_TEST_KEY_ID:'rzp_live_fake'},async url=>{assert.ok(url.endsWith('/auth/v1/user'));return Response.json({id:'owner-A',email_confirmed_at:'2025-01-01'});},async request=>{
  const r=await request('/test/orders',{method:'POST',headers:{Authorization:'Bearer user-token','Content-Type':'application/json'},body:JSON.stringify({sku:'pdf-basic'})});assert.equal(r.status,503);
 });
});
test('verified owner balance endpoint, rejected unverified user and no browser identity override',async()=>{
 let auth={id:'owner-A',email_confirmed_at:'2025-01-01'},calls=[];
 await withRouter(testEnv,async(url,options)=>{
  calls.push([url,options]);
  if(url.endsWith('/auth/v1/user'))return Response.json(auth);
  assert.ok(url.endsWith('/rpc/sd_launch_balance'));assert.deepEqual(JSON.parse(options.body),{p_user:'owner-A'});
  return Response.json({balances:services.map(service=>({service,remaining:2,reserved:0})),demo:'available'});
 },async request=>{
  assert.equal((await request('/balance')).status,401);assert.equal(calls.length,0);
  const headers={Authorization:'Bearer valid-user'};assert.equal((await request('/balance?user_id=owner-B',{headers})).status,200);
  auth={id:'owner-B',email_confirmed_at:null};assert.equal((await request('/balance',{headers})).status,403);
 });
});
test('test checkout ignores browser amount, verifies capture from provider, retries allocation with identical receipt',async()=>{
 const recorded=[];let allocated=false;const sig=createHmac('sha256',testEnv.RAZORPAY_TEST_KEY_SECRET).update('order_abc|pay_xyz').digest('hex');
 await withRouter(testEnv,async(url,options)=>{
  if(url.endsWith('/auth/v1/user'))return Response.json({id:'owner-A',email_confirmed_at:'2025-01-01'});
  if(url==='https://api.razorpay.com/v1/orders'){assert.equal(JSON.parse(options.body).amount,79900);return Response.json({id:'order_abc',amount:79900,currency:'INR'});}
  if(url.endsWith('/rpc/sd_launch_record_order')){recorded.push(JSON.parse(options.body));return new Response(null,{status:204});}
  if(url.includes('/rest/v1/sd_launch_orders?')){assert.equal(new URL(url).searchParams.get('user_id'),'eq.owner-A');return Response.json([{order_id:'order_abc',amount_paise:79900}]);}
  if(url==='https://api.razorpay.com/v1/payments/pay_xyz')return Response.json({id:'pay_xyz',order_id:'order_abc',currency:'INR',amount:79900,captured:true,status:'captured',amount_refunded:0});
  if(url.endsWith('/rpc/sd_launch_allocate')){const p=JSON.parse(options.body);assert.deepEqual(p,{p_user:'owner-A',p_order:'order_abc',p_payment:'pay_xyz',p_amount:79900});const result=!allocated;allocated=true;return Response.json(result);}
  throw Error('Unexpected endpoint '+url);
 },async request=>{
  const headers={Authorization:'Bearer user-token','Content-Type':'application/json'};
  const order=await request('/test/orders',{method:'POST',headers,body:JSON.stringify({sku:'combo-basic',amount:1,user_id:'owner-B'})});assert.equal(order.status,200);assert.equal((await order.json()).amount,79900);assert.equal(recorded[0].p_user,'owner-A');
  const confirm=signature=>request('/test/confirm',{method:'POST',headers,body:JSON.stringify({orderId:'order_abc',paymentId:'pay_xyz',signature})});
  assert.equal((await confirm('invalid')).status,400);
  assert.equal((await (await confirm(sig)).json()).newAllocation,true);
  assert.equal((await (await confirm(sig)).json()).newAllocation,false);
 });
});
