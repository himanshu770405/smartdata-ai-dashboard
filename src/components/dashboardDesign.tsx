import React from 'react';
import type { ToolKind } from './ClientTools';

const icons:Record<string,string[]>={
 Overview:['M3 3h7v7H3z','M14 3h7v7h-7z','M3 14h7v7H3z','M14 14h7v7h-7z'],
 Analytics:['M4 19V9','M10 19V5','M16 19v-7','M22 19H2'],
 'Data explorer':['M3 5h18v14H3z','M3 10h18','M9 5v14'],
 'Data relationships':['M4 12h6','M14 12h6','M12 12v7','M3 9h3v6H3z','M18 9h3v6h-3z','M10 17h4v4h-4z','M10 10h4v4h-4z'],
 'Data quality':['M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z','m8 12 3 3 5-5'],
 'Advanced Report':['M5 3h10l4 4v14H5z','M9 11h6','M9 15h6','M15 3v5h4'],
 'Plans & pricing':['M3 4h9l9 9-9 9-9-9z','M7 8h.01'],
 'Data Cleaning':['m3 15 10-10 6 6-10 10H3z','m7 11 6 6','M5 21h15'],
 'Excel / CSV to PDF':['M5 3h10l4 4v14H5z','M15 3v5h4','M8 12h8','M8 16h8'],
 arrow:['M4 12h15','m13 6 6 6-6 6'],upload:['M12 16V4','m7 9 5-5 5 5','M4 16v4h16v-4'],
 chevron:['m9 6 6 6-6 6'],user:['M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8','M4 21c0-10 16-10 16 0'],
 search:['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14','m16 16 5 5']
};
export function DesignIcon({name,size=18}:{name:string;size?:number}){return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{(icons[name]||icons.Overview).map((d,i)=><path d={d} key={i}/>)}</svg>;}
export function WorkspaceBrand(){return <div className="brand design-brand"><div className="design-logo"><svg width="24" height="24" viewBox="0 0 30 30" fill="none" aria-hidden="true"><path d="M5 22V15h4v7H5zm8 0V9h4v13h-4zm8 0V4h4v18h-4z" fill="currentColor"/><path d="m4 10 6-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg></div><span>SmartData<i> AI</i><small>Analytics workspace</small></span></div>;}
const serviceInfo:[string,string,string,string,ToolKind|null][]=[
 ['Data Analytics','Analytics','Connect datasets, uncover trends and turn numbers into clear insights.','Open analytics',null],
 ['Data Cleaning','Data Cleaning','Remove duplicates, review missing values and clean messy spreadsheets.','Clean a file','cleaning'],
 ['Excel / CSV to PDF','Excel / CSV to PDF','Choose columns, filter rows and export a client-ready document.','Convert to PDF','pdf']
];
const integer=new Intl.NumberFormat('en-IN');
export function WorkspaceWelcome({tableRows,busy,onStart,onAnalytics,onTool,scopeLabel}:{tableRows:number[];scopeLabel?:string;busy:boolean;onStart:()=>void;onAnalytics:()=>void;onTool:(t:ToolKind)=>void}){
 const hasData=tableRows.length>0;
 const total=tableRows.reduce((a,b)=>a+b,0);
 const chartRows=tableRows.slice(0,12);
 const max=Math.max(1,...chartRows);
 return <div className="design-welcome"><section className={'design-hero'+(hasData?' design-hero-loaded':'')} aria-label="SmartData AI workspace">
 <div className="design-hero-copy"><div className="design-hero-tag"><span className="design-dot"/>YOUR DATA WORKSPACE</div><h1>Make your data<br/>work for <em>you.</em></h1><p>Clean spreadsheets, discover meaningful insights and create polished reports — all in one workspace.</p><button className="btn primary design-start" onClick={onStart} disabled={busy}><DesignIcon name="upload"/> {hasData?'Continue analysis':'Start an analysis'} <DesignIcon name="arrow"/></button></div>
 <div className="design-hero-visual"><div className="design-hero-card"><div className="design-hero-card-top"><span>{hasData?'Your workspace':'Connected data'}</span><span className="design-ready"><i/>{hasData?'Imported':'Ready'}</span></div>{hasData?<><strong className="design-hero-number" title={integer.format(total)}>{integer.format(total)}</strong><span className="design-hero-small">{scopeLabel||'Clean rows across imported tables'} · {tableRows.length} tables</span><div className="design-mini-bars" role="img" aria-label={'Clean row counts in '+chartRows.length+' imported tables'}>{chartRows.map((v,i)=><i key={i} title={'Table '+(i+1)+': '+integer.format(v)+' rows'} style={{height:v?Math.max(4,v/max*100)+'%':'0%'}}/>)}</div><div className="design-mini-axis"><span>Rows by table</span><span>{chartRows.length}{tableRows.length>12?' of '+tableRows.length:''} tables</span></div></>:<><strong className="design-hero-number">Ready for your data</strong><span className="design-hero-small">Import multiple files in one workspace</span><div className="design-file-formats">{['CSV','Excel','ZIP','7z'].map(label=><div key={label}><DesignIcon name="Excel / CSV to PDF" size={23}/><span>{label}</span></div>)}</div><span className="design-hero-small">Clean · Connect · Analyze</span></>}</div></div></section>
 <div className="design-section-heading"><h2>Choose your workspace</h2><span>Three tools, one platform</span></div><div className="design-services">{serviceInfo.map(([title,icon,desc,action,tool],i)=><button className={'design-service '+['violet','mint','blue'][i]} key={title} onClick={()=>tool?onTool(tool):onAnalytics()}><div className="design-service-icon"><DesignIcon name={icon} size={24}/></div><h3>{title}</h3><p>{desc}</p><span className="design-service-cta">{action}<DesignIcon name="arrow" size={17}/></span></button>)}</div></div>;
}
