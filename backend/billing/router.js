import express from 'express';
import {randomUUID} from 'node:crypto';
import {plan} from './credit-policy.js';
import {verifyCapture,verifyCheckoutSignature} from './verified-payment.js';

// Deliberately separate from the existing ingestion bridge. No live billing
// switch exists in this release. Do not use the production Supabase project.
export function billingRouter(env=process.env,request=fetch){
 const router=express.Router();
 const mode=env.BILLING_TEST_MODE==='1';
 const url=String(env.BILLING_SUPABASE_URL||'').replace(/\/$/,'');
 const clientKey=env.BILLING_SUPABASE_PUBLISHABLE_KEY;
 const serverKey=env.BILLING_SUPABASE_SERVICE_ROLE_KEY;
 const keyId=env.RAZORPAY_TEST_KEY_ID||'',keySecret=env.RAZORPAY_TEST_KEY_SECRET||'';
 const explicitlyCheckout=env.BILLING_ENABLE_TEST_CHECKOUT==='1';
 const safeStaging=()=>{try{return new URL(url).protocol==='https:'&&!new URL(url).hostname.includes('bxcypkedkkfuwexdthss')&&url!==String(env.SUPABASE_URL||'').replace(/\/$/,'');}catch{return false;}};
 const ready=mode&&safeStaging()&&Boolean(clientKey&&serverKey);
 const checkout=ready&&explicitlyCheckout&&keyId.startsWith('rzp_test_')&&Boolean(keySecret);
 const api=async(path,options={})=>{
  const r=await request(url+path,{...options,signal:AbortSignal.timeout(12000),headers:{apikey:serverKey,Authorization:'Bearer '+serverKey,'Content-Type':'application/json',...options.headers}});
  if(!r.ok)throw Error('Ledger operation unavailable');
  const raw=await r.text();return raw?JSON.parse(raw):null;
 };
 const rpc=(name,body)=>api('/rest/v1/rpc/sd_launch_'+name,{method:'POST',body:JSON.stringify(body)});
 async function merchant(path,options={}){
  const r=await request('https://api.razorpay.com/v1'+path,{...options,signal:AbortSignal.timeout(12000),headers:{Authorization:'Basic '+Buffer.from(keyId+':'+keySecret).toString('base64'),'Content-Type':'application/json'}});
  if(!r.ok)throw Error('Test payment provider unavailable');
  return r.json();
 }
 router.use((req,res,next)=>{
  res.set('Cache-Control','no-store');if(!ready)return res.status(503).json({error:'Test credit ledger is not enabled.'});next();
 });
 router.use(async(req,res,next)=>{
  const token=/^Bearer ([^\s]+)$/.exec(req.get('Authorization')||'')?.[1];
  if(!token)return res.status(401).json({error:'Sign in required.'});
  try{
   const r=await request(url+'/auth/v1/user',{headers:{apikey:clientKey,Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});
   if(!r.ok)return res.status(401).json({error:'Sign in required.'});
   const user=await r.json();
   if(!user.id||!user.email_confirmed_at||user.is_anonymous)return res.status(403).json({error:'Verified email required.'});
   req.billingUser=user.id;next();
  }catch{return res.status(503).json({error:'Account verification unavailable.'});}
 });
 router.get('/balance',async(req,res)=>{
  try{res.json(await rpc('balance',{p_user:req.billingUser}));}catch{res.status(503).json({error:'Credit ledger unavailable.'});}
 });
 router.post('/test/orders',async(req,res)=>{
  if(!checkout)return res.status(503).json({error:'Test checkout is disabled.'});
  let p;try{p=plan(req.body?.sku);}catch{return res.status(400).json({error:'Unknown plan.'});}
  try{
   const order=await merchant('/orders',{method:'POST',body:JSON.stringify({amount:p.amount,currency:'INR',receipt:'sd_'+randomUUID().replaceAll('-','')})});
   if(!/^order_[A-Za-z0-9]+$/.test(order.id)||order.amount!==p.amount||order.currency!=='INR')throw Error('Unexpected provider order');
   await rpc('record_order',{p_user:req.billingUser,p_order:order.id,p_sku:p.sku,p_amount:p.amount});
   res.json({testMode:true,orderId:order.id,amount:p.amount,currency:'INR',keyId});
  }catch{res.status(503).json({error:'Test order could not be created.'});}
 });
 router.post('/test/confirm',async(req,res)=>{
  if(!checkout)return res.status(503).json({error:'Test checkout is disabled.'});
  const {orderId,paymentId,signature}=req.body||{};
  if(!verifyCheckoutSignature(orderId,paymentId,signature,keySecret))return res.status(400).json({error:'Invalid checkout signature.'});
  try{
   const q=new URLSearchParams({order_id:'eq.'+orderId,user_id:'eq.'+req.billingUser,select:'order_id,amount_paise,payment_id'});
   const [order]=await api('/rest/v1/sd_launch_orders?'+q);
   if(!order)return res.status(404).json({error:'Order not found.'});
   const payment=await merchant('/payments/'+encodeURIComponent(paymentId));
   try{if(verifyCapture(order,payment)!==paymentId)throw Error();}catch{return res.status(422).json({error:'Payment has not been captured for this order.'});}
   const allocated=await rpc('allocate',{p_user:req.billingUser,p_order:orderId,p_payment:paymentId,p_amount:order.amount_paise});
   res.json({ok:true,testMode:true,newAllocation:allocated===true});
  }catch{res.status(503).json({error:'Test confirmation pending. Retry safely using the same receipt.'});}
 });
 return router;
}
