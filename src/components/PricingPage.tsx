import React,{useState} from 'react';
import {SERVICES,TIER_NAMES,SERVICE_IDS,DEMO_LIMITS,packageQuote,type PlanGroup,type Service} from '../pricingCatalog';
import {DesignIcon} from './dashboardDesign';
import CreditBalance from './CreditBalance';

const number=new Intl.NumberFormat('en-IN');
const currency=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0});
const precise=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2});
const groups:{id:PlanGroup;title:string;icon:string}[]=[
 {id:'pdf',title:SERVICES.pdf.title,icon:'Excel / CSV to PDF'},
 {id:'cleaning',title:SERVICES.cleaning.title,icon:'Data Cleaning'},
 {id:'analytics',title:SERVICES.analytics.title,icon:'Analytics'},
 {id:'combo',title:'All-in-One Combo',icon:'Overview'},
];
export default function PricingPage({onFree,onBack,onAccount,accountEmail}:{onFree:(service:Service)=>void;onBack:()=>void;onAccount?:()=>void;accountEmail?:string|null}){
 const [group,setGroup]=useState<PlanGroup>('pdf'),[selected,setSelected]=useState<number|null>(null),[demoService,setDemoService]=useState<Service>('pdf');
 const [compare,setCompare]=useState(false),[features,setFeatures]=useState(false);
 const quote=selected===null?null:packageQuote(group,selected);
 const service=group==='combo'?null:SERVICES[group];
 const money=currency.format;
 const launch=['First demo absolutely free','Pay once, use twice','Starting at ₹161.50 per job','All premium features included in paid plans','No monthly subscription','No automatic renewal','No hidden charges','No credit deduction on failed jobs','Combo packs include 6 successful uses','Save up to ₹898 with combo packs'];
 return <div className="pricing-page">
  <div className="pricing-heading"><div><div className="pricing-kicker"><span/>LAUNCH OFFER · TESTING PREVIEW</div><h1>PAY ONCE, GET TWICE!</h1><p>Get 2 complete jobs starting at just ₹323.</p></div><button className="btn pricing-back" onClick={onBack}>Back to workspace</button></div>
  <div className="pricing-status" role="status"><b>Owner review · no payment or demo entitlement is activated.</b><span>These are the proposed launch packages. Limits and features marked planned need end-to-end verification. Existing tools remain available separately; they do not grant or consume launch credits.</span></div>
  <section className="pricing-free"><div className="pricing-free-text"><div className="pricing-free-icon"><DesignIcon name="Overview" size={28}/></div><div><h2>Free demo · ₹0</h2><p>One successful demo per new verified account, choose any one service. No card required. Optional feedback after completion.</p></div></div>
   <div className="launch-demo-limits">{[['File',DEMO_LIMITS.files],['Rows',DEMO_LIMITS.rows],['Interactive charts',DEMO_LIMITS.charts],['PDF pages',DEMO_LIMITS.pages]].map(([label,value])=><span key={label}>{value} {label}</span>)}</div>
   <div className="launch-demo-actions"><label>Choose service<select className="select" value={demoService} onChange={e=>setDemoService(e.target.value as Service)}>{SERVICE_IDS.map(s=><option key={s} value={s}>{SERVICES[s].title}</option>)}</select></label><button className="btn primary" disabled={!accountEmail&&!onAccount} onClick={()=>accountEmail?onFree(demoService):onAccount?.()}>{accountEmail?'Try Free Demo (tool preview)':'Try Free Demo · sign in'}</button></div>
   <p className="launch-note">The verified-account demo ledger is in testing. Opening a tool preview does not claim a free demo or enforce these launch limits.</p>
  </section>
  <CreditBalance accountEmail={accountEmail} onAccount={onAccount}/>
  <details className="launch-highlights"><summary>Special launch offer — planned benefits</summary><ul className="pricing-features">{launch.map(x=><li key={x}><span className="pricing-check">✓</span>{x}</li>)}</ul></details>
  <div className="pricing-groups" aria-label="Choose a service">{groups.map(g=><button key={g.id} className={'pricing-group'+(group===g.id?' active':'')} aria-pressed={group===g.id} onClick={()=>{setGroup(g.id);setSelected(null);setCompare(false);setFeatures(false);if(g.id!=='combo')setDemoService(g.id);}}><DesignIcon name={g.icon} size={19}/>{g.title}</button>)}</div>
  <div className="pricing-section-label"><div><h2>{service?.title||'All-in-One Combo'}</h2><p>{service?.description||'Two uses for each service — six successful uses in total.'}</p></div>{group==='combo'&&<span className="pricing-included">Best Value</span>}</div>
  <div className="pricing-grid">{TIER_NAMES.map((tier,i)=>{
   const q=packageQuote(group,i);const allLimits=group==='combo'?Array.from(new Map(q.valueByService.flatMap(x=>x.limits).map(l=>[l.label,l])).values()):q.valueByService[0].limits;
   return <article key={tier} className={'pricing-plan tier-'+tier.toLowerCase()+(i===1?' featured':'')+(selected===i?' selected':'')} aria-label={tier+' package'}>
    <div className="pricing-plan-head"><h3>{tier}{group==='combo'?' Combo':''}</h3>{i===1&&<span className="pricing-plan-note">Recommended</span>}</div>
    <div className="pricing-value">{money(q.priceINR)}<small> / package</small></div>
    {group==='combo'&&<div className="launch-savings"><s>{money(q.separatePriceINR)}</s><span>Save {money(q.separatePriceINR-q.priceINR)}</span></div>}
    <div className="pricing-unit">{precise.format(q.pricePerJob)} per successful use · {q.jobs} uses</div>
    <div className="pricing-jobs"><span>✓</span>{group==='combo'?'6 successful uses · 2 per service':'2 successful uses'}</div>
    <div className="pricing-limits"><h4>Planned limits per use</h4><div className="pricing-limits-group">{allLimits.map(l=><div className="pricing-limit" key={l.label}><span>{l.label}{l.label==='Rows'&&group==='combo'?' (where applicable)':''}</span><strong>{number.format(l.value)}</strong></div>)}</div></div>
    <ul className="pricing-features">{(service?.features||['All three services','2 PDF conversion uses','2 cleaning uses','2 analytics uses']).map(f=><li key={f}><span className="pricing-check" aria-hidden="true">✓</span>{f}</li>)}</ul>
    <div className="pricing-plan-actions"><button className="btn primary" disabled title="Purchases are disabled until launch verification">Buy Now</button><button className="btn pricing-view" aria-pressed={selected===i} onClick={()=>setSelected(i)}>{selected===i?'Plan selected':'Get Started'}<DesignIcon name="arrow" size={16}/></button></div>
   </article>;
  })}</div>
  {quote&&<section className="pricing-review" aria-live="polite"><div><h3>{quote.tier} · {service?.title||'All-in-One Combo'}</h3><p>{quote.jobs} successful uses · {money(quote.priceINR)} proposed one-time price. Nothing has been charged. Checkout is locked until owner approval and verification.</p></div><button className="btn" onClick={()=>setSelected(null)}>Clear selection</button></section>}
  <div className="actions launch-controls"><button className="btn" aria-expanded={features} onClick={()=>setFeatures(v=>!v)}>{features?'Hide features':'View All Features'}</button><button className="btn" aria-expanded={compare} onClick={()=>setCompare(v=>!v)}>{compare?'Hide comparison':'Compare Plans'}</button></div>
  {features&&<section className="pricing-promise" aria-label="All features"><h3>Included features &amp; verification roadmap</h3>{(service?[group as Service]:SERVICE_IDS).map(s=><div key={s} className="launch-feature-block"><h4>{SERVICES[s].title}</h4><ul>{SERVICES[s].features.map(f=><li key={f}><span className="pricing-check">✓</span>{f}</li>)}</ul><p className="launch-note">Planned · needs verification before purchase:</p><ul>{SERVICES[s].pending.map(f=><li key={f}>{f}</li>)}</ul></div>)}{group==='combo'&&<p className="launch-note">All premium features, separate service credits, error protection, no monthly subscription — launch requirements.</p>}</section>}
  {compare&&<section className="pricing-promise"><h3>Compare planned allowances</h3><div className="launch-compare"><table><thead><tr><th>Per package / use</th>{TIER_NAMES.map(t=><th key={t}>{t}</th>)}</tr></thead><tbody><tr><th>One-time price</th>{TIER_NAMES.map((t,i)=><td key={t}>{money(packageQuote(group,i).priceINR)}</td>)}</tr><tr><th>Successful uses</th>{TIER_NAMES.map((t,i)=><td key={t}>{packageQuote(group,i).jobs}</td>)}</tr>{(service?[group as Service]:SERVICE_IDS).flatMap(s=>SERVICES[s].tiers[0].limits.map((l,k)=><tr key={s+l.label}><th>{group==='combo'?SERVICES[s].title+' · ':''}{l.label}</th>{TIER_NAMES.map((t,i)=><td key={t}>{number.format(SERVICES[s].tiers[i].limits[k].value)}</td>)}</tr>))}</tbody></table></div></section>}
  <div className="pricing-bottom"><section className="pricing-promise"><h3>Credit protection — launch rules</h3><ul>{['One credit only after successful processing and confirmed output generation.','No credits deducted for failed uploads, invalid files or server errors.','Re-download the same generated output without another deduction.','Separate service balances; buy additional packages when checkout opens.','No monthly subscription or automatic renewal.'].map(s=><li key={s}><span className="pricing-check">✓</span>{s}</li>)}</ul></section><section className="pricing-disclosure"><h3>Review before we launch</h3><p>Payments and paid processing are not available yet. The testing branch keeps existing analytics, tools and datasets unchanged. Do not enter card details.</p><button className="btn" onClick={onBack}>Return to workspace</button></section></div>
 </div>;
}
