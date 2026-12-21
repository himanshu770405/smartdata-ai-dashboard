import React from 'react';
import type { FilterTarget } from './analyticsScope';

export type HighlightSeries={
 column:string;labels:string[];values:(number|null)[];selectedValues:(number|null)[];matchingRows:number[];chartIndices:number[];groupCount:number;aggregationLabel?:string;rankMode?:'top'|'bottom';filterTarget?:FilterTarget|null;selectable?:boolean[];
};
export type HighlightContext<Row>={
 version:1;baselineRecords:number;groups:HighlightSeries[];ranking:HighlightSeries|null;oppositeRanking:HighlightSeries|null;trend:HighlightSeries|null;comparisonTrend:HighlightSeries|null;rows:{row:Row;matching:boolean}[];page:number;
};
const fmt=(n:number|null)=>n==null?'—':n.toLocaleString('en-IN',{maximumFractionDigits:2});
const label=(s:string)=>s==='(blank)'?'Unspecified':s;
const colors=['#ae98ff','#45c8ab','#f5aa68','#e98aad','#66b8f1','#c4d66f','#cf9aed','#eecb62'];

export function CrossHighlightChart({series:s,title,mode='bar',active,busy,onPick,onClear,activeLabels,canPick}:{series:HighlightSeries;title:string;mode?:'bar'|'line'|'donut';active:boolean;busy?:boolean;onPick?:(value:string)=>void;onClear?:()=>void;activeLabels?:string[];canPick?:(value:string,index:number)=>boolean}){
 const chart=s.chartIndices;
 const all=s.labels.map((_,i)=>i);
 const values=chart.flatMap(i=>[s.values[i],s.selectedValues[i]]).filter((v):v is number=>v!==null&&Number.isFinite(v));
 const magnitude=Math.max(1,...values.map(Math.abs)),low=Math.min(0,...values),high=Math.max(1,...values);
 const matches=(i:number)=>!active||s.matchingRows[i]>0;
 const selected=(i:number)=>activeLabels?.includes(s.labels[i])||false;
 const pickable=(i:number)=>!!onPick&&(!canPick||canPick(s.labels[i],i));
 const pick=(i:number)=>{if(!busy&&pickable(i))onPick?.(s.labels[i]);};
 const titleFor=(i:number)=>label(s.labels[i])+': '+fmt(s.selectedValues[i])+' selected / '+fmt(s.values[i])+' all';
 const button=(i:number,children:React.ReactNode,className:string)=> <button type="button" key={i} className={className+(matches(i)?' is-match':' is-context')+(selected(i)?' is-chosen':'')} disabled={busy||!pickable(i)} aria-pressed={selected(i)} title={titleFor(i)} onClick={()=>pick(i)}>{children}</button>;
 const total=chart.reduce((a,i)=>a+(s.values[i]??0),0),canDonut=mode==='donut'&&total>0&&chart.every(i=>(s.values[i]??0)>=0)&&/^(sum|record count|count of)/i.test(s.aggregationLabel||'');
 const times=chart.map(i=>Date.parse(s.labels[i]+'T00:00:00Z')), dated=mode==='line'&&times.every(Number.isFinite)&&times.length>1&&times[times.length-1]>times[0];
 const point=(i:number,v:number)=>[chart.length===1?200:27+(dated?(times[chart.indexOf(i)]-times[0])/(times[times.length-1]-times[0]):chart.indexOf(i)/Math.max(1,chart.length-1))*346,139-(v-low)/(high-low)*112];
 const line=(selectedLine:boolean)=>chart.map((i,j)=>{const v=selectedLine?s.selectedValues[i]:s.values[i];if(v==null||selectedLine&&!matches(i))return '';const p=point(i,v),prev=chart[j-1],prevValue=selectedLine?s.selectedValues[prev]:s.values[prev];return (j===0||prevValue==null||selectedLine&&!matches(prev)?'M':'L')+p.join(',');}).join(' ');
 let offset=0;
 return <section className="panel cross-highlight-chart" aria-label={title}>
  <div className="paneltitle"><div><b>{title}</b><small>{s.aggregationLabel||'Record count'} · {s.groupCount.toLocaleString('en-IN')} available groups</small></div>{activeLabels?.length&&onClear?<button className="btn" disabled={busy} onClick={onClear}>Clear selection</button>:null}</div>
  <div className="cross-highlight-legend"><span><i/>All data in report scope</span><span><i/>Matching data</span></div>
  {!chart.length?<p className="muted">No valid values in this source scope.</p>:mode==='line'?<><svg className="cross-trend" viewBox="0 0 400 165" role="img" aria-label={title+' — all and matching series'}><line x1="27" y1="139" x2="373" y2="139" stroke="#526173"/><path d={line(false)} fill="none" stroke="#6d8298" strokeWidth="2.5" strokeDasharray={active?'5 3':undefined}/><path d={line(true)} fill="none" stroke="#ac97ff" strokeWidth="3"/>{chart.map(i=>{const v=s.values[i],sv=s.selectedValues[i];if(v==null&&sv==null)return null;const p=point(i,v??sv!);const sp=sv==null?null:point(i,sv);return <g key={i} onClick={()=>pick(i)} role={pickable(i)?'button':undefined} tabIndex={pickable(i)?0:undefined} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(i);}}} style={{cursor:pickable(i)?'pointer':'default'}}><title>{titleFor(i)}</title><circle cx={p[0]} cy={p[1]} r="4.5" fill="#6d8298"/>{sp&&matches(i)&&<circle cx={sp[0]} cy={sp[1]} r="4.5" fill="#c0acff" stroke="#18243a" strokeWidth="1"/>}<circle cx={p[0]} cy={p[1]} r="12" fill="transparent"/></g>;})}<text x="27" y="12" fill="#b6c6d8" fontSize="10">{fmt(high)}</text><text x="27" y="155" fill="#b6c6d8" fontSize="10">{fmt(low)}</text></svg><div className="cross-trend-dates"><span>{s.labels[chart[0]]}</span><span>{s.labels[chart[chart.length-1]]}</span></div></>:canDonut?<div className="cross-donut"><svg viewBox="0 0 150 150" role="img" aria-label="Distribution of displayed all-data groups; matching groups highlighted">{chart.map((i,j)=>{let fraction=(s.values[i]??0)/total*100;const start=offset;offset+=fraction;return <circle key={i} cx="75" cy="75" r="55" pathLength="100" fill="none" stroke={matches(i)?colors[j%colors.length]:'#526477'} strokeWidth="24" strokeDasharray={fraction+' '+(100-fraction)} strokeDashoffset={-start} transform="rotate(-90 75 75)" onClick={()=>pick(i)} role={pickable(i)?'button':undefined} tabIndex={pickable(i)?0:undefined} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(i);}}} style={{cursor:pickable(i)?'pointer':'default'}}><title>{titleFor(i)}</title></circle>;})}<text x="75" y="72" textAnchor="middle" fill="#e0e8f4" fontSize="15" fontWeight="700">{fmt(total)}</text><text x="75" y="88" textAnchor="middle" fill="#a5b5c9" fontSize="8">Shown all data</text></svg></div>:<div className="cross-bars">{chart.map(i=>button(i,<><span>{label(s.labels[i])}</span><strong>{fmt(s.selectedValues[i])} / {fmt(s.values[i])}</strong><span className="cross-bar-tracks"><i style={{width:(Math.abs(s.values[i]??0)/magnitude*100)+'%'}}/>{matches(i)&&s.selectedValues[i]!=null&&<i className="match-bar" style={{width:(Math.abs(s.selectedValues[i]!)/magnitude*100)+'%'}}/>}</span></>,'cross-bar-row'))}</div>}
  <div className="cross-list-heading"><span>Group / period</span><span>Selected / All</span></div><div className="cross-value-list">{all.map(i=>button(i,<><span>{label(s.labels[i])}</span><strong>{fmt(s.selectedValues[i])} / {fmt(s.values[i])}</strong></>,'cross-list-row'))}</div>
  <small className="muted">Showing {all.length} of {s.groupCount} groups{all.length<s.groupCount?' · remaining records are available in the row explorer.':''}{mode==='bar'&&values.some(v=>v<0)?' · bar lengths show absolute magnitude; labels retain signs.':''}</small>
 </section>;
}
