import {useEffect,useState} from 'react';
import {authClient} from '../authClient';
import {SERVICE_IDS,SERVICES,type Service} from '../pricingCatalog';
type Balance={service:Service;remaining:number;reserved:number};
type Summary={balances:Balance[];demo:'available'|'reserved'|'used'};
const testMode=import.meta.env.VITE_BILLING_TEST_MODE==='1';
const backend=String(import.meta.env.VITE_API_BASE_URL||'').replace(/\/$/,'');
export default function CreditBalance({accountEmail,onAccount}:{accountEmail?:string|null;onAccount?:()=>void}){
 const [summary,setSummary]=useState<Summary|null>(null),[status,setStatus]=useState(''),[refresh,setRefresh]=useState(0);
 useEffect(()=>{let active=true;setSummary(null);if(!accountEmail||!testMode)return;setStatus('Loading test balances…');
 (async()=>{try{const {data:{session}}=await authClient.auth.getSession();if(!session)throw Error();const res=await fetch(backend+'/api/billing/balance',{headers:{Authorization:'Bearer '+session.access_token},cache:'no-store'});if(!res.ok)throw Error();const data=await res.json() as Summary;if(!Array.isArray(data.balances)||!['available','reserved','used'].includes(data.demo)||!SERVICE_IDS.every(s=>data.balances.some(x=>x.service===s&&Number.isSafeInteger(x.remaining)&&x.remaining>=0&&Number.isSafeInteger(x.reserved)&&x.reserved>=0)))throw Error();if(active){setSummary(data);setStatus('Test credit ledger · no real purchases');}}catch{if(active)setStatus('Credit ledger unavailable. No balance is assumed.');}})();
 return()=>{active=false;};},[accountEmail,refresh]);
 return <section className="credit-strip" aria-label="Service credit balances"><h3>Service credits</h3><div className="credit-grid">{SERVICE_IDS.map(s=>{const balance=summary?.balances.find(b=>b.service===s);return <div className="credit-cell" key={s}><span>{SERVICES[s].title}</span><strong>{balance?balance.remaining:'—'}</strong><span>{balance?balance.reserved+' reserved · not deducted':'Not activated'}</span></div>;})}</div><p className="launch-note" role="status">{!accountEmail?'Sign in to review your account.':testMode?status:'Launch credits are not active in this preview.'}{summary?' · Free demo: '+summary.demo:''}</p>{!accountEmail&&onAccount?<button className="btn" onClick={onAccount}>Sign in</button>:testMode?<button className="btn" onClick={()=>setRefresh(v=>v+1)}>Refresh credits</button>:null}</section>;
}
