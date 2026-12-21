import type { AdvancedSummary } from './advancedSummary';
import { RELEASE_VERSION } from '../version.ts';
/** Self-contained, private report export. Only explicitly selected report data is serialized. */
type Value = string | number | boolean | null;
export type ReportRow = Record<string, Value>;
export type ExportTable = {
 id:string; name:string; headers:string[]; rows:ReportRow[]; preview:boolean;
 total:number; input:number; duplicates:number; missing:number; blank:number;
 analytics?:any; mode?:string; scopeNote?:string;
};
export type ReportSnapshot = {
 created:string; sourceNote?:string; reportTitle?:string; tables:ExportTable[]; relationships:any[]; connected:{name:string;memberIds:string[];report:any;mode?:string}[];
 crossWorkspace?:any; advanced?:AdvancedSummary; activeId:string; activeSlide:string; query:string; section:string; rankMode:string; rankCount:string;
};
export function downloadCsv(headers:string[],rows:ReportRow[],name:string) {
 const quote=(v:Value|undefined)=>{let s=String(v??'');if(typeof v==='string'&&/^[\s]*[=+\-@\t\r]/.test(s)&&!/^[-+]?\d+(?:\.\d+)?$/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 saveFile(new Blob(['\uFEFF'+[headers.map(quote).join(','),...rows.map(r=>headers.map(h=>quote(r[h])).join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'}),name);
}
function saveFile(blob:Blob,name:string) {
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
const safeJson=(x:unknown)=>JSON.stringify(x).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const reportCss=`
:root{color-scheme:dark;--bg:#090e19;--panel:#121b2c;--border:#28354d;--text:#eef2ff;--muted:#a1adc5;--accent:#9a82ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px system-ui,sans-serif}main{max-width:1240px;margin:auto;padding:clamp(14px,3vw,32px)}h1{font-size:clamp(23px,3vw,34px);margin:0 0 7px}h2{font-size:21px;margin:24px 0 10px}h3{font-size:15px;margin:0 0 6px}.muted,small{color:var(--muted);line-height:1.55}small{display:block}p{line-height:1.55;overflow-wrap:anywhere}button,input,select{color:var(--text);background:#172237;border:1px solid var(--border);border-radius:8px;padding:10px 12px;font:inherit;min-width:0}button{cursor:pointer}button:hover,button.active{border-color:var(--accent);background:#39305d}button:disabled{opacity:.45;cursor:default}.primary{background:#5741b1;border-color:#8e78f1}.controls,nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0}nav{padding:10px 0;border-block:1px solid var(--border)}.controls label{display:grid;gap:4px;font-size:12px;flex:1 1 135px;min-width:0}.controls button{align-self:end}.panel,.kpi{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:16px;min-width:0;margin-bottom:12px;overflow-wrap:anywhere}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(155px,100%),1fr));gap:10px}.kpi{container-type:inline-size}.kpi strong{display:block;white-space:nowrap;overflow-wrap:normal;word-break:normal;font-size:clamp(16px,2.4vw,24px);font-size:min(clamp(16px,2.4vw,24px),max(11px,calc(100cqi / var(--kpi-width,8))));margin:7px 0;max-width:100%;overflow-x:auto;scrollbar-width:none;font-variant-numeric:tabular-nums}.kpi strong.text-value{font-size:17px;white-space:normal;overflow-wrap:anywhere}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:12px}.grid .panel{margin:0}.tablewrap{overflow:auto;max-width:100%;border:1px solid var(--border);border-radius:8px}table{width:100%;border-collapse:collapse;text-align:left;font-size:12px}th,td{padding:10px;border-bottom:1px solid var(--border);max-width:320px;overflow-wrap:anywhere;vertical-align:top}th{background:#1c2941;white-space:normal}td{min-width:65px}th button{padding:0;background:none;border:0;text-align:left;font-weight:bold}.barrow{display:grid;grid-template-columns:minmax(60px,1.2fr) minmax(55px,2fr) minmax(42px,auto);align-items:center;gap:8px;margin:9px 0;font-size:12px}.barrow span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.track{height:13px;border-radius:3px;background:#23304a;overflow:hidden}.fill{height:100%;background:#9275ef;border-radius:3px}.negative{background:#e38391}.notice{border-left:3px solid var(--accent);padding:10px 13px;background:#1a2038;margin:12px 0}.page{margin-top:22px}svg{width:100%;height:auto}.line-chart{display:block;margin:12px 0;overflow:visible}.line-axis{stroke:var(--muted);stroke-width:1;opacity:.65}.line-grid{stroke:var(--border);stroke-width:1;stroke-dasharray:3 3}.line-label{fill:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}.line-series{fill:none;stroke:var(--accent);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}.line-dot{fill:var(--accent)}.raw-cell{white-space:nowrap;overflow-wrap:normal}.source-path{overflow-wrap:anywhere} .legend{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px;font-size:12px}.legend span{overflow-wrap:anywhere}.no-print{display:block}
@media(max-width:500px){main{padding:12px}.panel{padding:12px}th,td{padding:7px}.controls label{flex-basis:130px}.barrow{gap:5px}}

.panel h3,.panel>small{max-width:100%;min-width:0;white-space:normal;word-break:normal;overflow-wrap:break-word}.chart-selection{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:10px 0;color:var(--muted);font-size:12px}.chart-selection span{flex:1 1 135px;min-width:0;overflow-wrap:break-word}.chart-selection strong{color:var(--text)}.chart-clear{padding:6px 9px;font-size:11px;white-space:nowrap}
.chart-hit{padding:5px;border:1px solid transparent;border-radius:7px;cursor:pointer;min-width:0;transition:opacity .12s,background .12s,border-color .12s}.chart-hit:hover{background:#1e2a41;border-color:#43516f}.chart-hit.is-selected{background:#393052;border-color:#b8a7ff;box-shadow:inset 0 0 0 1px #9a82ff}.chart-hit.is-dimmed,.chart-mark.is-dimmed{opacity:.48}.chart-hit.is-dimmed:hover,.chart-mark.is-dimmed:hover{opacity:.85}.chart-mark{cursor:pointer;transition:opacity .12s,stroke-width .12s}.chart-mark.is-selected{filter:brightness(1.24)}.donut-segment.is-selected{stroke-width:33}.line-point.is-selected .line-dot{stroke:#fff;stroke-width:1.5}.line-series.trend-dimmed{opacity:.42}.chart-hit:focus-visible,.chart-mark:focus-visible,.chart-value-button:focus-visible,.tablewrap:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.chart-panel{container-type:inline-size;min-width:0;max-width:100%}
.barrow{grid-template-columns:minmax(0,1.15fr) minmax(24px,1.6fr) max-content;gap:8px;margin:6px 0;align-items:center}.barrow span,.legend-item span{min-width:0;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:break-word;word-break:normal;line-height:1.4}.barrow b,.legend-item b{white-space:nowrap;overflow-wrap:normal;word-break:normal;min-width:0;text-align:right;font-size:clamp(10px,3cqi,12px);font-variant-numeric:tabular-nums}.track{min-width:0;width:100%}.donut-layout{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:12px}.selectable-donut{width:150px;height:150px;position:relative;flex:0 0 150px}.selectable-donut svg{display:block;width:100%;height:100%;overflow:visible}.donut-total{position:absolute;inset:34px;display:flex;justify-content:center;align-items:center;flex-direction:column;text-align:center;pointer-events:none}.donut-total strong{font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}.donut-total small{font-size:9px;line-height:1.3}.chart-legend{display:grid;gap:4px;flex:1 1 190px;min-width:0;max-width:100%}.legend-item{display:grid;grid-template-columns:8px minmax(0,1fr) max-content;gap:7px;align-items:center;background:transparent;color:inherit;text-align:left;width:100%;font-size:11px}.legend-item i{height:8px;width:8px;border-radius:50%}
.chart-list{border-top:1px solid var(--border);padding-top:10px;margin-top:14px;min-width:0;max-width:100%}.chart-list-title{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}.chart-list-title b{font-size:12px}.chart-list-title small{font-size:10px}.chart-values-scroll{max-height:320px}.chart-values thead th{position:sticky;top:0;z-index:1}.chart-values td:last-child,.chart-values th:last-child,.numeric-cell{text-align:right;font-variant-numeric:tabular-nums}.chart-value-button{background:none;border:0;padding:0;color:inherit;white-space:nowrap;font:inherit;text-align:left;cursor:pointer}.chart-values tr.is-selected td{background:#393052;color:#f2eaff}.chart-values tr.is-selected td:first-child{box-shadow:inset 3px 0 #ac99ff}
.tablewrap{width:100%;min-width:0;max-width:100%;overflow-x:auto;overscroll-behavior-x:contain;touch-action:pan-x pan-y;scrollbar-width:thin;scrollbar-color:#665594 #202a3e}table{width:max-content;min-width:100%;table-layout:auto;white-space:nowrap}th,td{min-width:84px;max-width:none;white-space:nowrap;overflow-wrap:normal;word-break:normal;vertical-align:top;font-variant-numeric:tabular-nums}th button{white-space:nowrap}.text-cell{white-space:normal;min-width:240px;max-width:420px;overflow-wrap:normal;word-break:normal}.raw-cell{white-space:nowrap;overflow-wrap:normal;word-break:normal}
.range-track{position:relative;height:10px;margin:30px 16px 24px;border-radius:10px;background:linear-gradient(90deg,#43c4a0,#9275ef,#edac65)}.range-select{position:absolute;transform:translateX(-50%);width:18px;height:22px;padding:0;border:2px solid #e6eafe;background:#9a82ff;border-radius:7px}.range-select.is-selected{background:#d3bfff;border-color:#fff;box-shadow:0 0 0 3px #6552a3}
@container(max-width:420px){.barrow{grid-template-columns:minmax(0,1fr) max-content;gap:5px 8px}.barrow span{grid-row:1;grid-column:1}.barrow b{grid-row:1;grid-column:2}.barrow .track{grid-row:2;grid-column:1/-1}.chart-legend{flex-basis:100%}}
@media(max-width:680px){.barrow{grid-template-columns:minmax(0,1fr) max-content;gap:5px 8px}.barrow span{grid-row:1;grid-column:1}.barrow b{grid-row:1;grid-column:2}.barrow .track{grid-row:2;grid-column:1/-1}.chart-legend{flex-basis:100%}}@media(prefers-reduced-motion:reduce){.chart-hit,.chart-mark{transition:none}}

@media print{ :root{color-scheme:light;--bg:#fff;--panel:#fff;--border:#ccd2e0;--text:#152036;--muted:#465169;--accent:#5741b1}body,main{background:white;color:var(--text);padding:0;max-width:none}.no-print,nav,.controls,button,input,select{display:none!important}.panel,.kpi{break-inside:avoid;box-shadow:none}.grid{display:block}.grid .panel{margin:0 0 12px}h2,h3{break-after:avoid}table{font-size:9px}thead{display:table-header-group}tr{break-inside:avoid}th{background:#e9eef8}td,th{max-width:120px;min-width:0;padding:5px}.raw-cell{white-space:normal;overflow-wrap:anywhere}.tablewrap{overflow:visible}.track,.fill{print-color-adjust:exact;-webkit-print-color-adjust:exact}.page{break-before:auto}.kpis{grid-template-columns:repeat(3,1fr)}.notice{background:#f0f2fc}.chart-selection{display:none!important}.chart-hit,.chart-mark{opacity:1!important;filter:none!important;box-shadow:none!important;border-color:transparent!important;background:transparent!important}.chart-values tr.is-selected td{background:transparent;color:var(--text);box-shadow:none}.chart-value-button{display:inline!important;color:inherit;background:transparent;border:none;padding:0;white-space:normal}.chart-values-scroll{max-height:none;overflow:visible}.line-series.trend-dimmed{opacity:1}.chart-values th,.chart-values td,table th,table td{white-space:normal;overflow-wrap:anywhere;min-width:0;max-width:120px}table{width:100%;min-width:0;table-layout:auto}.legend-item{display:grid!important;grid-template-columns:8px minmax(0,1fr) max-content}.range-select{display:block!important;background:#5741b1!important;border:1px solid #fff!important;print-color-adjust:exact}.track,.fill,.donut-segment{print-color-adjust:exact;-webkit-print-color-adjust:exact} }
`;
/** This function is embedded as source. Keep it independent of module imports and closures. */
function standaloneReport() {
 const staticMode=document.body.dataset.mode==='static';
 const root=document.querySelector('main')!;
 if(!root)return;
 const isRecord=(x:unknown):x is Record<string,any>=>typeof x==='object'&&x!==null&&!Array.isArray(x);
 const obj=(x:unknown):Record<string,any>=>isRecord(x)?x:{};
 const list=(x:unknown):any[]=>Array.isArray(x)?x:[];
 const records=(x:unknown)=>list(x).filter(isRecord);
 const strings=(x:unknown)=>list(x).filter(v=>typeof v==='string') as string[];
 const text=(x:unknown,fallback='')=>typeof x==='string'?x:typeof x==='number'&&Number.isFinite(x)?String(x):fallback;
 const num=(x:unknown):number|null=>typeof x==='number'&&Number.isFinite(x)?x:typeof x==='string'&&x.trim()!==''&&Number.isFinite(Number(x))?Number(x):null;
 let source:Record<string,any>;
 try{const raw=document.getElementById('report-data')?.textContent;const parsed=JSON.parse(raw||'null');if(!isRecord(parsed))throw Error('Missing snapshot');source=parsed;}
 catch{root.textContent='SmartData AI · Report data is missing or incomplete. Please export the report again from the original workspace.';return;}
 const tables=records(source.tables).map((t,i)=>{
  const rows=records(t.rows),headers=strings(t.headers);if(!headers.length&&rows.length)headers.push(...Object.keys(rows[0]));
  const a=obj(t.analytics);const analytics=t.analytics&&isRecord(t.analytics)?{...a,scope:obj(a.scope),groups:records(a.groups),quality:records(a.quality),fieldTypes:records(a.fieldTypes),keyInsights:strings(a.keyInsights),trend:obj(a.trend),ranking:obj(a.ranking),statistics:isRecord(a.statistics)?a.statistics:null}:undefined;
  return {...t,id:text(t.id,'table-'+(i+1)),name:text(t.name,'Dataset '+(i+1)),headers,rows,preview:t.preview===true||num(t.total)!==rows.length,total:num(t.total),input:num(t.input),duplicates:num(t.duplicates),blank:num(t.blank),missing:num(t.missing),analytics};
 });
 const connected=records(source.connected).filter(c=>isRecord(c.report)).map(c=>({...c,name:text(c.name,'Connected model'),memberIds:strings(c.memberIds),report:{...c.report,kpis:records(c.report.kpis),charts:records(c.report.charts),keyInsights:strings(c.report.keyInsights),insights:records(c.report.insights),scope:obj(c.report.scope)}}));
 const relationships=records(source.relationships).map(r=>({...r,a:obj(r.a),b:obj(r.b),joinPreview:records(r.joinPreview),coverageA:num(r.coverageA),coverageB:num(r.coverageB)}));
 const data={...source,tables,connected,relationships,advanced:isRecord(source.advanced)?source.advanced:undefined,activeId:text(source.activeId),activeSlide:text(source.activeSlide,'summary'),query:text(source.query),rankMode:text(source.rankMode),rankCount:text(source.rankCount,'10')} as unknown as ReportSnapshot;
 root.replaceChildren();
 const el=(tag:string,text?:unknown,cls?:string)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;};
 const add=(parent:Element,tag:string,text?:unknown,cls?:string)=>{const e=el(tag,text,cls);parent.append(e);return e;};
 const moneyField=(hint:string)=>/\b(price|freight|payment value|payments|sales|revenue|profit|cost|amount|currency|unit price|total payment)\b/i.test(hint.replace(/_/g,' '));
 const pctField=(hint:string)=>/%|\b(percent|percentage)\b/i.test(hint)&&!(/coverage a \/ b/i.test(hint));
 const coordField=(hint:string)=>/(^|[_ ])(lat|lng|lon|latitude|longitude)([_ ]|$)/i.test(hint);
 const fmt=(v:unknown,hint='')=>{
  if(v==null||v===''||typeof v==='number'&&!Number.isFinite(v))return '—';
  const n=typeof v==='number'?v:(moneyField(hint)||pctField(hint)||coordField(hint))?num(v):null;
  if(n===null)return typeof v==='string'||typeof v==='boolean'?String(v):'—';
  const pct=pctField(hint),money=moneyField(hint),digits=coordField(hint)?6:2;
  return n.toLocaleString('en-IN',{minimumFractionDigits:(money||pct)?2:0,maximumFractionDigits:digits})+(pct?'%':'');
 };
 const label=(x:unknown)=>{const s=text(x).trim();return !s||/^(\(blank\)|null|undefined)$/i.test(s)?'Unspecified':s.replace(/\brefferal\b/gi,'Referral');};
 const human=(x:unknown)=>label(x).replace(/_/g,' ').replace(/\blenght\b/gi,'length');
 const fold=(x:unknown)=>label(x).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/g,' ').trim();
 const cityField=(hint:string)=>/\bcity\b/i.test(hint.replace(/_/g,' '));
 const categoryField=(hint:string)=>/\bcategory\b/i.test(hint.replace(/_/g,' '));
 const categoryLabel=(x:unknown)=>{const raw=label(x),fix:Record<string,string>={fashio_female_clothing:'fashion_female_clothing',costruction_tools_garden:'construction_tools_garden',costruction_tools_tools:'construction_tools_tools',costruction_tools_construction:'construction_tools_construction',costruction_tools_lights:'construction_tools_lights',costruction_tools_safety:'construction_tools_safety',fashion_childrens_clothes:'fashion_childrens_clothes',arts_and_craftmanship:'arts_and_craftsmanship'};return (fix[raw.toLowerCase()]||raw).replace(/_/g,' ').replace(/\b\p{L}/gu,c=>c.toUpperCase());};
 const displayLabel=(v:unknown,hint:string)=>cityField(hint)?fold(v).replace(/\b\p{L}/gu,c=>c.toUpperCase()):categoryField(hint)?categoryLabel(v):label(v);
 const isAdditive=(x:unknown)=>/^(sum\b|record count\b|count of(?! distinct)\b|count$)/i.test(text(x))&&!/distinct/i.test(text(x));
 // Calendar comparison only: no Date construction or conversion to UTC.
 const isoDay=(y:number,m:number,d:number):string|null=>{
  if(!Number.isInteger(y)||y<1||y>9999||!Number.isInteger(m)||m<1||m>12||!Number.isInteger(d)||d<1)return null;
  const leap=y%4===0&&(y%100!==0||y%400===0),days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  return d<=days[m-1]?String(y).padStart(4,'0')+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0'):null;
 };
 const parseInputDate=(raw:string):string|null=>{
  const v=raw.trim();if(!v)return '';
  if(!/^\d{2}\/\d{2}\/\d{4}$/.test(v))return null;
  const [d,m,y]=v.split('/').map(Number);return isoDay(y,m,d);
 };
 const sourceParts=(raw:unknown)=>{
  const v=String(raw??'').trim();
  const match=/^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(v);
  if(!match)return null;const [a,b,y]=v.split(match[2]).map(Number);return [a,b,y] as const;
 };
 const sourceOrder=(t:ExportTable,col:string):'mdy'|'dmy'|'mixed'=>{
  const order=t.analytics?.dateColumn===col?t.analytics?.dateOrder:null;
  if(order==='mdy'||order==='dmy'||order==='mixed')return order;
  let mdy=false,dmy=false;
  for(const r of t.rows){const p=sourceParts(r[col]);if(!p)continue;const [a,b,y]=p;if(a>12&&isoDay(y,b,a))dmy=true;if(b>12&&isoDay(y,a,b))mdy=true;if(mdy&&dmy)return 'mixed';}
  // For an older capture without date metadata or decisive examples, use the expected M/D/YYYY format.
  return dmy?'dmy':'mdy';
 };
 const parseSourceDate=(raw:unknown,order:'mdy'|'dmy'|'mixed'):string|null=>{
  const v=String(raw??'').trim();
  const ymd=/^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(v);
  if(ymd)return isoDay(Number(ymd[1]),Number(ymd[3]),Number(ymd[4]));
  const p=sourceParts(v);if(!p)return null;const [a,b,y]=p;
  if(order==='mixed'){if(a>12&&b<=12)return isoDay(y,b,a);if(b>12&&a<=12)return isoDay(y,a,b);return null;}
  return order==='mdy'?isoDay(y,a,b):isoDay(y,b,a);
 };
 const rawColumn=(header:string)=>{
  const h=header.normalize('NFKC').replace(/([a-z0-9])([A-Z])/g,'$1_$2').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
  return /(^|_)(id|ids|identifier|code|codes|sku|uuid|guid|vid|zip|postal|postalcode|zipcode|postcode|pincode|year|years|date|datetime|timestamp|serial|ean|upc|isbn|vin|phone|mobile|key|index|sequence)(_|$)/.test(h)||/(?:^|_)(account|order|customer|product|item|seller|user|employee|invoice|transaction|record|row)_(number|no)$/.test(h)||/^(customer|product|order|seller|user|employee|account|invoice|transaction|item|record)(id|code|number|no)$/.test(h);
 };
 const cleanTitle=(name:unknown)=>{
  const raw=text(name).trim().split(/[/\\]/).pop()?.trim()||'Dataset';
  const normalized=raw.replace(/\.(csv|tsv|txt|xlsx?|xlsm|ods|jsonl?|parquet|zip|7z)$/i,'').replace(/^\d{5,}[\s_-]+(?=\D)/,'').replace(/^olist[_-]/i,'').replace(/[_-]dataset$/i,'').replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim()||'Dataset';
  const title=normalized.replace(/\b[a-z]/g,c=>c.toUpperCase());
  return /\b(analysis|report)$/i.test(title)?title:title+' Analysis';
 };
 const nameCounts=new Map<string,number>(),tableTitles=new Map<string,string>();
 for(const t of data.tables){const base=cleanTitle(t.name),n=(nameCounts.get(base)||0)+1;nameCounts.set(base,n);tableTitles.set(t.id,base+(n>1?' ('+n+')':''));}
 const displayTitle=(t:{id:string;name:string})=>tableTitles.get(t?.id)||cleanTitle(t?.name);
 const scope=(s:any)=>s&&num(s.records)!==null&&num(s.totalRows)!==null?(s.filtered?'Filtered ':'All ')+fmt(s.records)+' of '+fmt(s.totalRows)+' clean records'+(strings(s.filters).length?' · '+strings(s.filters).map(human).join(' · '):''):'Saved report scope';
 const panel=(p:Element,title:string,sub?:string)=>{const e=add(p,'section',undefined,'panel');add(e,'h3',title);if(sub)add(e,'small',sub);return e;};
 const button=(p:Element,t:string,fn:()=>void,cls='')=>{const b=add(p,'button',t,cls) as HTMLButtonElement;b.type='button';b.onclick=fn;return b;};
 const field=(p:Element,t:string,opts:[string,string][],val:string,fn:(v:string)=>void)=>{const l=add(p,'label',t),s=add(l,'select') as HTMLSelectElement;for(const [value,text] of opts){const o=add(s,'option',text) as HTMLOptionElement;o.value=value;}s.value=val;s.onchange=()=>fn(s.value);return s;};
 const input=(p:Element,t:string,val:string,ph:string,fn:(v:string)=>void)=>{const l=add(p,'label',t),i=add(l,'input') as HTMLInputElement;i.value=val;i.placeholder=ph;i.oninput=()=>fn(i.value);return i;};
 const kpis=(p:Element,items:any[])=>{const grid=add(p,'div',undefined,'kpis');for(const k of records(items)){const card=add(grid,'div',undefined,'kpi');add(card,'small',human(k.label));const hint=[k.label,k.aggregationLabel,k.note].filter(Boolean).join(' '),formatted=fmt(k.value,hint);const value=add(card,'strong',formatted);value.title=formatted;if(typeof k.value==='string'&&num(k.value)===null)value.className='text-value';else value.style.setProperty('--kpi-width',String(Math.max(1,formatted.length*.68)));add(card,'small',[k.aggregationLabel,k.scope,k.note].filter(Boolean).join(' · '));}};
 const table=(p:Element,headers:string[],rows:unknown[][],sort?:(i:number)=>void,rawFields:Set<string>=new Set(),valueHint='')=>{const wrapper=add(p,'div',undefined,'tablewrap'),t=add(wrapper,'table'),head=add(add(t,'thead'),'tr');wrapper.setAttribute('tabindex','0');wrapper.setAttribute('aria-label','Scrollable data table');headers.forEach((h,i)=>{const th=add(head,'th');if(sort)button(th,h,()=>sort(i));else th.textContent=human(h);});const body=add(t,'tbody');list(rows).filter(Array.isArray).forEach(r=>{const tr=add(body,'tr');headers.forEach((header,i)=>{const v=r[i],raw=rawFields.has(header)||rawColumn(header);const pretty=raw?(v==null?'—':String(v)):(cityField(header)||categoryField(header))?displayLabel(v,header):fmt(v,header==='Value'?valueHint:header);const cell=add(tr,'td',pretty,raw?'raw-cell':num(v)!==null?'numeric-cell':typeof v==='string'&&v.length>110?'text-cell':undefined);if(v!=null&&String(v)!==pretty&&(cityField(header)||categoryField(header)))cell.title=String(v);});});if(!rows.length)add(p,'p','No matching rows.','muted');};
 let rank=data.rankMode==='bottom'?'bottom':'top',limit=Number(data.rankCount)||10,style='bar',groupQuery='',slide=data.activeSlide||'summary';
 const tabs=[['summary','Connected overview'],...(data.connected.some(c=>c.report)?[['business','Business insights']]:[]),...(isRecord(data.crossWorkspace)&&list(data.crossWorkspace.cards).length?[['cross','Cross-filter snapshot']]:[]),...(data.relationships.length?[['links','Relationships']]:[]),...(data.tables.length?[['quality','Data quality']]:[]),...data.tables.map(t=>[t.id,displayTitle(t)]),...(data.advanced?[['advanced','Advanced Report']]:[])];
 if(!tabs.some(t=>t[0]===slide))slide=tabs.some(t=>t[0]===data.activeId)?data.activeId:'summary';
 const chart=(p:Element,ch:any,defaultScope:string,preferred?:string)=>{
  ch=obj(ch);
  const e=panel(p,human(ch.title||'Saved chart'),[ch.aggregationLabel||'Saved calculation',ch.scope||defaultScope].join(' · '));e.className+=' chart-panel';
  const groupHint=text(ch.column)||text(ch.title),valueHint=[ch.title,ch.aggregationLabel].filter(Boolean).join(' ');
  const labels=list(ch.labels),values=list(ch.values),original=labels.map((l:unknown,i:number)=>({raw:label(l),name:displayLabel(l,groupHint),value:num(values[i])})).filter((x):x is {raw:string;name:string;value:number}=>x.value!==null);
  // Fold only geographic/category display labels, never identifier keys. Additive values
  // may be merged; averages/distinct counts must retain their separate original groups.
  const normalizeGroups=cityField(groupHint)||categoryField(groupHint),merged=new Map<string,{raw:string;name:string;value:number}>();
  let points=original,collisions=0;
  if(normalizeGroups){
   if(isAdditive(ch.aggregationLabel)){
    for(const point of original){const key=fold(point.name),prior=merged.get(key);if(prior){prior.value+=point.value;collisions++;}else merged.set(key,{...point});}
    points=[...merged.values()];
   }else{
    const frequencies=new Map<string,number>();for(const point of original){const key=fold(point.name);frequencies.set(key,(frequencies.get(key)||0)+1);}
    points=original.map(point=>(frequencies.get(fold(point.name))||0)>1?{...point,name:point.name+' ['+point.raw+']'}:point);
    if(points.some((p,i)=>p.name!==original[i].name))add(e,'small','Original variants kept separate: non-additive values cannot be merged without their weights.');
   }
   if(cityField(groupHint))add(e,'small','City spellings normalized (diacritics removed).'+(collisions?' '+collisions+' duplicate embedded spellings merged; values cover only the saved groups.':' Only captured groups are represented.'));
  }
  const formatValue=(v:unknown)=>fmt(v,valueHint);
  let shown=points;
  if(!staticMode&&!ch.captured){shown=points.filter((x:any)=>(!groupQuery.trim()||fold(x.name).includes(fold(groupQuery))));if(!ch.trend)shown=shown.sort((a:any,b:any)=>rank==='bottom'?a.value-b.value:b.value-a.value).slice(0,limit);}
  add(e,'small',(staticMode?'Captured '+points.length+' groups':'Showing '+shown.length+' of '+points.length+' embedded groups')+(ch.groupCount!=null?' ('+fmt(ch.groupCount)+' original source groups)':'')+(collisions?' · normalized sums of captured groups; unseen groups not included':' · saved values, not recomputed'));
  const chartStyle=ch.captured?ch.mode:staticMode?(ch.mode|| (ch.trend?'line':'bar')):style==='saved'?(ch.trend?'line':preferred||'bar'):style;
  if(!shown.length){add(e,'p','No matching groups.','muted');return;}
  let selected:number|null=null;
  const bindings:{node:Element;index:number;base:string;dim:boolean;press:boolean}[]=[];
  const refresh=()=>{for(const b of bindings){const mark=selected===b.index?' is-selected':selected!==null&&b.dim?' is-dimmed':'';b.node.setAttribute('class',b.base+mark);if(b.press)b.node.setAttribute('aria-pressed',String(selected===b.index));}if(status)status.textContent=selected===null?'Select a chart item or table row to highlight it.':'Selected: '+shown[selected].name+' · '+formatValue(shown[selected].value);if(clear)clear.disabled=selected===null;if(lineSeries)lineSeries.setAttribute('class','line-series'+(selected!==null?' trend-dimmed':''));};
  const toggle=(index:number)=>{selected=selected===index?null:index;refresh();};
  const bind=(node:Element,index:number,base:string,dim=true,press=true)=>{
   if(staticMode)return;
   bindings.push({node,index,base,dim,press});node.setAttribute('class',base);
   if(!press)return;
   const target=node as HTMLElement;target.onclick=()=>toggle(index);target.setAttribute('aria-pressed','false');target.setAttribute('aria-label',shown[index].name+': '+formatValue(shown[index].value));
   if(node.tagName.toLowerCase()!=='button'){target.setAttribute('role','button');target.setAttribute('tabindex','0');target.onkeydown=(ev:KeyboardEvent)=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();toggle(index);}};}
  };
  let status:HTMLElement|undefined,clear:HTMLButtonElement|undefined,lineSeries:Element|undefined;
  if(!staticMode){const controls=add(e,'div',undefined,'chart-selection no-print');status=add(controls,'span','Select a chart item or table row to highlight it.');status.setAttribute('aria-live','polite');clear=button(controls,'Clear selection',()=>{selected=null;refresh();},'chart-clear');clear.disabled=true;}
  const valuesTable=()=>{
   const box=add(e,'div',undefined,'chart-list'),heading=add(box,'div',undefined,'chart-list-title');add(heading,'b','Chart values');add(heading,'small',shown.length+' displayed groups · all shown below');
   const wrap=add(box,'div',undefined,'tablewrap chart-values-scroll');wrap.setAttribute('tabindex','0');wrap.setAttribute('aria-label',human(ch.title)+' values');
   const t=add(wrap,'table',undefined,'chart-values'),head=add(add(t,'thead'),'tr');add(head,'th','Group').setAttribute('scope','col');add(head,'th','Value').setAttribute('scope','col');
   const body=add(t,'tbody');shown.forEach((point,i)=>{const tr=add(body,'tr'),cell=add(tr,'td');if(staticMode)cell.textContent=point.name;else{const item=button(cell,point.name,()=>toggle(i),'chart-value-button');bind(item,i,'chart-value-button',false);bind(tr,i,'chart-value-row',false,false);}add(tr,'td',formatValue(point.value),'numeric-cell');});
  };
  if(chartStyle==='table'){valuesTable();return;}
  if(chartStyle==='range'){
   const range=add(e,'div',undefined,'range-track'),lo=Math.min(...shown.map(x=>x.value)),hi=Math.max(...shown.map(x=>x.value));shown.forEach((x,i)=>{const marker=add(range,'div',undefined,'range-select chart-mark');marker.style.left=(hi===lo?50:100*(x.value-lo)/(hi-lo))+'%';marker.style.top=((i-1)*14-6)+'px';marker.title=x.name+': '+formatValue(x.value);bind(marker,i,'range-select chart-mark');});add(e,'small','Min–mean–max summary, not a quartile box plot.');valuesTable();return;
  }
  if(chartStyle==='donut'&&isAdditive(ch.aggregationLabel)&&shown.every((x:any)=>x.value>=0)&&shown.some((x:any)=>x.value>0)){
   const colors=['#9275ef','#43c4a0','#edac65','#79a8f5','#e875a1','#d5cf65','#a8a4e6','#69c8d0'],sum=shown.reduce((a,b)=>a+b.value,0);let offset=0;
   const layout=add(e,'div',undefined,'donut-layout'),ring=add(layout,'div',undefined,'selectable-donut'),ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
   svg.setAttribute('viewBox','0 0 160 160');svg.setAttribute('role','group');svg.setAttribute('aria-label',human(ch.title)+' distribution');
   const circle=(attrs:Record<string,string|number>)=>{const c=document.createElementNS(ns,'circle');for(const [key,value] of Object.entries(attrs))c.setAttribute(key,String(value));svg.append(c);return c;};
   circle({cx:80,cy:80,r:59,fill:'none',stroke:'#263248','stroke-width':27});
   shown.forEach((point,i)=>{const len=100*point.value/sum,start=offset;offset+=len;if(len>0){const segment=circle({cx:80,cy:80,r:59,fill:'none',stroke:colors[i%colors.length],'stroke-width':27,pathLength:100,'stroke-dasharray':len+' '+(100-len),'stroke-dashoffset':-start,transform:'rotate(-90 80 80)',class:'chart-mark donut-segment'});bind(segment,i,'chart-mark donut-segment');const title=document.createElementNS(ns,'title');title.textContent=point.name+': '+formatValue(point.value);segment.append(title);}});
   ring.append(svg);const center=add(ring,'div',undefined,'donut-total');const value=add(center,'strong',formatValue(sum));value.style.fontSize=Math.min(14,Math.max(8,84/(formatValue(sum).length*.64)))+'px';add(center,'small','Sum of shown groups');
   const legend=add(layout,'div',undefined,'chart-legend');shown.forEach((point,i)=>{const item=add(legend,'div',undefined,'chart-hit legend-item');const dot=add(item,'i');dot.style.background=colors[i%colors.length];add(item,'span',point.name);add(item,'b',formatValue(point.value));bind(item,i,'chart-hit legend-item');});valuesTable();return;
  }
  if(chartStyle==='line'){
   const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
   const lo=Math.min(...shown.map((x:any)=>x.value)),hi=Math.max(...shown.map((x:any)=>x.value)),lowLabel=formatValue(lo),highLabel=formatValue(hi),left=Math.max(62,Math.max(lowLabel.length,highLabel.length)*7.4+16),width=Math.max(400,left+235),right=width-14,top=18,bottom=132;
   svg.setAttribute('viewBox','0 0 '+width+' 168');svg.setAttribute('class','line-chart');svg.setAttribute('role',staticMode?'img':'group');svg.setAttribute('aria-label','Line chart: '+human(ch.title)+'; '+shown[0].name+' to '+shown[shown.length-1].name+'; minimum '+lowLabel+', maximum '+highLabel);
   const graphic=(tag:string,attrs:Record<string,string|number>,text?:string)=>{const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=text;svg.append(e);return e;};
   const x=(i:number)=>shown.length===1?(left+right)/2:left+i*(right-left)/(shown.length-1),y=(v:number)=>hi===lo?(top+bottom)/2:bottom-(v-lo)/(hi-lo)*(bottom-top);
   graphic('line',{x1:left,y1:top,x2:left,y2:bottom,class:'line-axis'});graphic('line',{x1:left,y1:bottom,x2:right,y2:bottom,class:'line-axis'});
   const ticks=hi===lo?[lo]:[hi,lo];
   for(const value of ticks){const yy=y(value);graphic('line',{x1:left,y1:yy,x2:right,y2:yy,class:'line-grid'});graphic('text',{x:left-7,y:yy+4,'text-anchor':'end',class:'line-label'},formatValue(value));}
   const axisText=(point:any,px:number,anchor:string)=>{const full=point.name,display=full.length>22?full.slice(0,20)+'…':full;const e=graphic('text',{x:px,y:153,'text-anchor':anchor,class:'line-label'},display);if(display!==full){const title=document.createElementNS(ns,'title');title.textContent=full;e.append(title);}};
   if(shown.length===1)axisText(shown[0],x(0),'middle');else {axisText(shown[0],left,'start');axisText(shown[shown.length-1],right,'end');}
   if(shown.length>1)lineSeries=graphic('polyline',{points:shown.map((p:any,i:number)=>x(i)+','+y(p.value)).join(' '),class:'line-series'});
   shown.forEach((p:any,i:number)=>{const point=graphic('g',{class:'chart-mark line-point'});const dot=(r:number,cls:string,fill?:string)=>{const part=document.createElementNS(ns,'circle');part.setAttribute('cx',String(x(i)));part.setAttribute('cy',String(y(p.value)));part.setAttribute('r',String(r));part.setAttribute('class',cls);if(fill)part.setAttribute('fill',fill);point.append(part);};dot(9,'line-hit-area','transparent');dot(shown.length>24?2.3:3.5,'line-dot');const title=document.createElementNS(ns,'title');title.textContent=p.name+': '+formatValue(p.value);point.append(title);bind(point,i,'chart-mark line-point');});
   e.append(svg);valuesTable();return;
  }
  if(chartStyle==='donut')add(e,'small','Bars used for non-additive or signed values.');
  const max=Math.max(1,...shown.map((x:any)=>Math.abs(x.value)));shown.forEach((x:any,i:number)=>{const row=add(e,'div',undefined,'barrow'),name=add(row,'span',x.name);name.title=x.name;const track=add(row,'div',undefined,'track');const fill=add(track,'div',undefined,'fill'+(x.value<0?' negative':''));fill.style.width=Math.abs(x.value)/max*100+'%';add(row,'b',formatValue(x.value));bind(row,i,'barrow chart-hit');});valuesTable();
 };
 const inventory=(p:Element)=>{const sumKnown=(key:'total'|'duplicates')=>data.tables.every(t=>num(t[key])!==null)?data.tables.reduce((s,t)=>s+(num(t[key])||0),0):null;const count=sumKnown('total'),dupes=sumKnown('duplicates');kpis(p,[{label:'Tables',value:data.tables.length,scope:'All embedded sources'},{label:'Clean source rows',value:count,scope:'Source rows, not unique entities'},{label:'Verified relationships',value:data.relationships.filter(r=>r.qualified).length,scope:'All embedded sources'},{label:'Duplicates removed',value:dupes,scope:'Original sources'}]);const e=panel(p,'Dataset inventory','Full source counts; row inclusion is declared per table.');table(e,['Table','Source filename / path','Clean source rows','Embedded rows','Scope'],data.tables.map(t=>[displayTitle(t),t.name,t.total,t.rows.length,t.scopeNote|| (t.preview?'Preview only':'Complete cleaned rows')]));};
 const insightBox=(p:Element,items:string[]|undefined,sub:string)=>{const valid=strings(items);if(!valid.length)return;const e=panel(p,'Automated Key Insights',sub);const ul=add(e,'ul');valid.slice(0,5).forEach(i=>add(ul,'li',cityField(i)&&/highest|lowest|top|rank/i.test(i)?'City rankings use normalized spellings in the charts below; the source scope remains unchanged.':label(i)));};
 const analytics=(p:Element,t:ExportTable)=>{const a=t.analytics;if(!a||a.schemaVersion!==25){kpis(p,[{label:'Clean source rows',value:t.total,scope:'Entire source'},{label:'Duplicate rows removed',value:t.duplicates,scope:'Original source'}]);return;}const s=scope(a.scope);insightBox(p,a.keyInsights,s);kpis(p,[{label:human(a.metric&&a.metric!=='__count'?a.metric:'Records'),value:a.total,aggregationLabel:a.aggregationLabel,scope:s},{label:'Matching records',value:a.records,aggregationLabel:'Record count',scope:s},{label:'All clean rows',value:t.total,scope:'Entire source before filters'}]);if(a.statistics)kpis(p,[{label:'Average',value:a.statistics.mean,scope:s,aggregationLabel:a.aggregationLabel},{label:'Minimum',value:a.statistics.min,scope:s,aggregationLabel:a.aggregationLabel},{label:'Maximum',value:a.statistics.max,scope:s,aggregationLabel:a.aggregationLabel}]);const g=add(p,'div',undefined,'grid');if(list(a.trend?.labels).length)chart(g,{...a.trend,title:human(a.metric||'Records')+' · time trend',trend:true,aggregationLabel:a.aggregationLabel+' per '+(a.scope?.trendGrain||'period')},s,t.mode);for(const c of a.groups||[])chart(g,{...c,title:human(a.metric||'Records')+' by '+human(c.column),aggregationLabel:c.aggregationLabel||a.aggregationLabel},s,t.mode);if(list(a.ranking?.labels).length)chart(g,{...a.ranking,title:'Ranking · '+human(a.ranking.column||'displayed groups'),aggregationLabel:a.aggregationLabel},s,'table');};
 const connectedScopeNote=(r:any)=>r?.crossScope==='independent'?'Independent order model · no verified path to orders.':r?.scope?.workspace?.status==='partial'?'Partial verified order scope · not all active filters reach orders. Whole matching orders, not allocated category revenue.':r?.crossScope==='cohort'?'Whole matching orders · not allocated category revenue.':'All connected orders · captured scope.';
 const business=(p:Element)=>{if(!data.connected.length){add(p,'p','No verified connected business model was saved. Per-table analyses remain available; unrelated metrics are not combined.','muted');return;}for(const c of data.connected){const r=c.report;add(p,'h3',cleanTitle(c.name));add(p,'p',connectedScopeNote(r),'muted');insightBox(p,r.keyInsights,scope(r.scope));kpis(p,r.kpis.map((k:any)=>({...k,scope:k.scope||scope(r.scope)})));const g=add(p,'div',undefined,'grid');for(const ch of r.charts||[])chart(g,ch,scope(r.scope),c.mode);const e=panel(p,'Connected insights',r.notes);for(const i of r.insights||[]){add(e,'h3',i.title);add(e,'p',i.detail);}}};
 const crossWorkspace=(p:Element)=>{const r=data.crossWorkspace,e=panel(p,'Captured cross-filter scope','Point-in-time full-server calculation. Chart highlights are interactive offline; changing the live cross-filter requires the original server workspace. Source tabs include their captured filtered preview and any refreshed full-data analytics. Offline filters affect embedded rows only.');
 add(e,'p',text(r?.description,'All source rows')||'All source rows');
 if(r?.connected){const b=r.connected;add(p,'h3','Connected business insights');add(p,'p',connectedScopeNote(b),'muted');insightBox(p,b.keyInsights,scope(b.scope));kpis(p,list(b.kpis));const g=add(p,'div',undefined,'grid');for(const ch of list(b.charts))chart(g,ch,scope(b.scope),ch.trend?'line':'bar');}
 for(const c of list(r?.cards)){if(!isRecord(c))continue;const s=fmt(c.records)+' / '+fmt(c.totalRows)+' source rows · '+(c.scope==='geography'?'postal comparison only':c.scope==='linked'?'verified key path':c.scope==='selected'?'selected group':c.scope==='partial'?'partial scope · unavailable verified paths excluded':c.scope==='all'?'all data':'unchanged');const card=panel(p,cleanTitle(c.name),s);kpis(card,[{label:'Matching rows',value:c.records,scope:s},{label:text(c.aggregationLabel,'Record count'),value:c.value,scope:s}]);add(card,'p',text(c.insight),'muted');if(isRecord(c.chart))chart(card,c.chart,s,'bar');const h=list(c.headers).map(String);if(h.length)table(card,h,list(c.preview).map(row=>h.map(k=>row?.[k]??'')));add(card,'small','Captured preview · up to 5 rows and 12 original columns; long text shortened.');}
 };
 const relations=(p:Element)=>{const e=panel(p,'Relationship mappings','Exact row coverage and distinct-key coverage are different. Direct many-to-many joins are disabled; verified order bridges aggregate facts separately, while postal comparisons only show geographic overlap.');table(e,['Source / key','Target / key','Shared keys','Key coverage A / B','Unmatched rows A / B','Type / reason'],data.relationships.map(r=>[displayTitle(r.a)+' · '+r.ha,displayTitle(r.b)+' · '+r.hb,r.matches,(num(r.coverageA)===null?'—':fmt(r.coverageA*100,'percentage'))+' / '+(num(r.coverageB)===null?'—':fmt(r.coverageB*100,'percentage')),(r.unmatchedRowsA??'Not computed')+' / '+(r.unmatchedRowsB??'Not computed'),(r.matches>0&&(r.aggregateOnly||[r.ha,r.hb].every(h=>/(zip|postal)(?:_code)?(?:_prefix)?$/.test(String(h??'').toLowerCase().replace(/[^a-z0-9]+/g,'_')))))?'Geographic overlap · comparison only':r.bridgeVia?.id&&!r.qualified?'Via '+displayTitle(r.bridgeVia)+' · aggregated in Business insights':r.qualified?(r.uniqueA&&r.uniqueB?'One-to-one':'Safe lookup'):r.reason]));for(const r of data.relationships.filter(r=>r.joinPreview?.length)){const preview=panel(p,'Join preview · '+r.ha+' ↔ '+r.hb,r.previewKind==='key-counts'?'Shared key frequencies; source rows are not merged':'Saved sample of safe lookup matches');const cols=Object.keys(r.joinPreview[0]);table(preview,cols,r.joinPreview.map((row:any)=>cols.map(c=>row[c]??'')));}};
 const quality=(p:Element)=>{const e=panel(p,'Source cleaning summary','Counts before and after cleaning, across all embedded sources.');table(e,['Table','Input rows','Clean rows','Blank rows removed','Duplicates','Missing cells'],data.tables.map(t=>[displayTitle(t),t.input,t.total,t.blank,t.duplicates,t.missing]));for(const t of data.tables){if(t.analytics?.quality?.length){const e=panel(p,displayTitle(t)+' · field completeness',t.scopeNote||'Saved server quality counts');table(e,['Field','Present','Missing'],t.analytics.quality.map((q:any)=>[human(q.name),q.present,q.missing]));}}};
 const tableView=(p:Element,t:ExportTable)=>{
  analytics(p,t);
  if(t.scopeNote)add(p,'p',t.scopeNote,'muted');
  const rawFields=new Set<string>((t.analytics?.fieldTypes||[]).filter((f:any)=>['identifier','date','code'].includes(f.kind)).map((f:any)=>f.name));
  const e=panel(p,'Data explorer · '+displayTitle(t),staticMode?'Static point-in-time source sample · '+fmt(t.rows.length)+' embedded rows of '+fmt(t.total)+' cleaned source rows.':t.preview?'Embedded preview: only '+fmt(t.rows.length)+' of '+fmt(t.total)+' source rows. Search and filters below affect these embedded rows only.':'Complete cleaned dataset embedded · '+fmt(t.rows.length)+' rows. Local filters below apply to these rows, not saved server charts.');
  if(staticMode){table(e,t.headers,t.rows.slice(0,10).map(r=>t.headers.map(h=>r[h]??'')),undefined,rawFields);add(e,'small','Static record sample · first '+Math.min(t.rows.length,10)+' embedded rows');return;}
  const controls=add(e,'div',undefined,'controls');let q=data.activeId===t.id?data.query:'',column='',exact='',dateCol=t.analytics?.dateColumn||'',start='',end='',page=0,sortKey='',desc=false;
  if(!t.headers.includes(dateCol))dateCol=t.headers.find(h=>/date|timestamp/i.test(h))||'';
  const dateOrder=dateCol?sourceOrder(t,dateCol):'mdy';
  input(controls,'Search embedded rows',q,'Search values…',v=>{q=v;page=0;draw();});
  field(controls,'Filter column',[['','All columns'],...t.headers.map(h=>[h,h] as [string,string])],column,v=>{column=v;page=0;draw();});
  input(controls,'Exact value',exact,'Optional exact match',v=>{exact=v;page=0;draw();});
  if(dateCol){input(controls,'Start date',start,'dd/mm/yyyy',v=>{start=v;page=0;draw();});input(controls,'End date',end,'dd/mm/yyyy',v=>{end=v;page=0;draw();});add(e,'small','Date filter: '+human(dateCol)+' · input dd/mm/yyyy · '+(dateOrder==='mixed'?'mixed source dates; ambiguous dates excluded':dateOrder==='mdy'?'source M/D/YYYY or ISO':'source D/M/YYYY or ISO'));}
  const local=add(e,'div'),meta=add(e,'p',undefined,'muted'),wrap=add(e,'div'),pager=add(e,'div',undefined,'controls');
  let result=t.rows.slice();

  const download=()=>{const quote=(v:unknown)=>{let s=String(v??'');if(typeof v==='string'&&/^[\s]*[=+\-@\t\r]/.test(s)&&!/^[-+]?\d+(?:\.\d+)?$/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const blob=new Blob(['\uFEFF'+[t.headers.map(quote).join(','),...result.map(r=>t.headers.map(h=>quote(r[h])).join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=t.name.replace(/[^a-z0-9]+/gi,'-')+(t.preview?'-preview':'-clean')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
  function draw(){const a=parseInputDate(start),b=parseInputDate(end);local.replaceChildren();wrap.replaceChildren();pager.replaceChildren();if(a===null||b===null||(a&&b&&a>b)){meta.textContent='Enter valid dates as dd/mm/yyyy, with start on or before end.';return;}
   result=t.rows.filter(r=>{if(q&&!t.headers.some(h=>cityField(h)?fold(r[h]).includes(fold(q)):String(r[h]??'').toLowerCase().includes(q.toLowerCase())||String(displayLabel(r[h],h)).toLowerCase().includes(q.toLowerCase())))return false;if(column&&exact&&(cityField(column)?fold(r[column])!==fold(exact):categoryField(column)?fold(displayLabel(r[column],column))!==fold(categoryLabel(exact)):String(r[column]??'').toLowerCase()!==exact.toLowerCase()))return false;if(dateCol&&(a||b)){const iso=parseSourceDate(r[dateCol],dateOrder);if(!iso||(a&&iso<a)||(b&&iso>b))return false;}return true;});
   if(sortKey)result.sort((x,y)=>String(x[sortKey]??'').localeCompare(String(y[sortKey]??''),undefined,{numeric:true})*(desc?-1:1));
   kpis(local,[{label:'Locally matching rows',value:result.length,aggregationLabel:'Record count',scope:t.preview?'Embedded preview only':'Complete embedded dataset'}]);
   if(column){const groups=new Map<string,number>();result.forEach(r=>{const key=displayLabel(r[column],column);groups.set(key,(groups.get(key)||0)+1);});chart(local,{title:'Local record count by '+human(column),column,labels:[...groups.keys()],values:[...groups.values()],groupCount:groups.size,aggregationLabel:'Record count',scope:'Locally filtered '+(t.preview?'embedded preview':'complete embedded dataset')},'Local rows');}
   page=Math.min(page,Math.max(0,Math.ceil(result.length/50)-1));meta.textContent='Rows '+(result.length?page*50+1:0)+'–'+Math.min(result.length,(page+1)*50)+' of '+fmt(result.length)+' locally matching embedded rows.';
   table(wrap,t.headers,result.slice(page*50,(page+1)*50).map(r=>t.headers.map(h=>r[h]??'')),i=>{const h=t.headers[i];desc=sortKey===h?!desc:false;sortKey=h;page=0;draw();},rawFields);
   const prev=button(pager,'Previous page',()=>{page--;draw();});prev.disabled=page===0;const next=button(pager,'Next page',()=>{page++;draw();});next.disabled=(page+1)*50>=result.length;button(pager,t.preview?'Export filtered preview CSV':'Export filtered clean CSV',download,'primary');
  }
  draw();
 };
 add(root,'h1',data.reportTitle||('SmartData AI · '+(staticMode?'Summary snapshot':'Interactive report')));
 add(root,'small','Release '+(document.body.dataset.release||'Unspecified')+' · Offline HTML');
 const captured=new Date(data.created);add(root,'p','Captured '+(Number.isFinite(captured.getTime())?captured.toLocaleString():'date unavailable')+' · '+data.tables.length+' source tables · View-only report','muted');if(data.sourceNote)add(root,'p',data.sourceNote,'notice');
 add(root,'p',staticMode?'Static point-in-time record. Saved calculations and source counts reflect the captured report; there are no live filters.':'Offline report: saved full-data summaries retain their original scope. Re-rank and search embedded chart groups, select chart items to highlight their values, navigate slides, change chart style, and filter embedded rows locally. Server-only data and live cross-table filters are not included. The HTML contains data: share only with authorized recipients.','notice');
 const content=el('div');
 const advanced=(p:Element)=>{const a=data.advanced;if(!a){add(p,'p','No advanced summary was saved.','muted');return;}add(p,'h3',tableTitles.get(data.activeId)||cleanTitle(a.source));add(p,'small',a.scope+' · captured report; saved measures preserve their applied scope. Other slides have interactive filters.');kpis(p,a.kpis);const saved=obj(data.tables.find(t=>t.id===data.activeId)?.analytics),smart=obj(saved.smartReport),measures=records(smart.metrics).filter(m=>['sum','avg'].includes(m.aggregation)&&['additive','nonadditive','numeric'].includes(m.kind)&&(m.aggregation!=='sum'||m.kind==='additive'));if(measures.length){add(p,'h3',text(smart.domain,'Dataset analysis')+' · smart measures');kpis(p,measures.map(m=>({label:text(m.name),value:(num(m.valid)??0)>0?num(m.value):null,note:text(m.aggregationLabel)+' · '+text(m.valid)+' valid values'})));}const grid=add(p,'div',undefined,'grid');for(const extra of records([smart.comparisonTrend,smart.oppositeRanking])){if(!list(extra.values).length)continue;const isTrend=extra===smart.comparisonTrend;const title=isTrend?text(extra.column)+' · comparison trend':(extra.rankMode==='bottom'?'Lowest ':'Highest ')+text(extra.column)+' · ranked groups';chart(grid,{...extra,title,captured:true,trend:isTrend},a.scope+' · captured '+(isTrend?'dated periods':'ranked groups')+' · '+list(extra.labels).length+' of '+text(extra.groupCount,list(extra.labels).length.toString()),isTrend?'line':'bar');}for(const visual of records([a.trend,a.category,a.share])){const wrapper=add(grid,'div');if(list(visual.values).length)chart(wrapper,{...visual,captured:true,trend:visual.mode==='line'},visual.scope,visual.mode);else {const empty=panel(wrapper,visual.title);add(empty,'p',visual.empty||'No values');}add(wrapper,'p','Key insight: '+visual.insight,'muted');}const range=a.range;if(range&&num(range.min)!==null&&num(range.mean)!==null&&num(range.max)!==null){const wrapper=add(grid,'div');chart(wrapper,{title:'Data spread / range',labels:['Minimum','Average','Maximum'],values:[range.min,range.mean,range.max],scope:range.scope,aggregationLabel:range.metric+' · min–mean–max',captured:true,mode:'range'},range.scope,'range');add(wrapper,'p','Key insight: '+range.insight,'muted');}else {const r=panel(grid,'Data spread / range',range?.scope);add(r,'p','No numeric range was computed.','muted');}};
 const renderSection=(id:string,p:Element)=>{try{if(id==='advanced')advanced(p);else if(id==='summary'){inventory(p);if(!data.tables.length)add(p,'p','No datasets were included in the snapshot.','muted');}else if(id==='business')business(p);else if(id==='cross')crossWorkspace(p);else if(id==='links')relations(p);else if(id==='quality')quality(p);else {const t=data.tables.find(t=>t.id===id);if(t)tableView(p,t);else add(p,'p','This source was not captured.','muted');}}catch{add(p,'p','Some saved fields could not be displayed. The remaining report and original embedded data are available.','notice');}};
 if(staticMode){button(root,'Print / Save as PDF',()=>window.print(),'no-print primary');root.append(content);for(const [id,name] of tabs){const page=add(content,'section',undefined,'page');add(page,'h2',name);renderSection(id,page);}return;}
 style='saved';const controls=add(root,'div',undefined,'controls');button(controls,'Print current slide',()=>window.print(),'no-print');let nav:HTMLElement;
 const draw=()=>{content.replaceChildren();nav.querySelectorAll('button').forEach((b,i)=>{b.classList.toggle('active',tabs[i][0]===slide);if(tabs[i][0]===slide)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});const title=tabs.find(t=>t[0]===slide)![1];add(content,'h2',title);renderSection(slide,content);};
 input(controls,'Search chart groups',groupQuery,'Group label…',v=>{groupQuery=v;draw();});field(controls,'Rank shown groups',[['top','Highest'],['bottom','Lowest']],rank,v=>{rank=v;draw();});field(controls,'Rank size',[['10','10'],['20','20'],['50','50']],String(limit),v=>{limit=Number(v);draw();});field(controls,'Chart style',[['saved','Saved style'],['bar','Bars'],['donut','Donut'],['line','Line'],['table','Table']],style,v=>{style=v;draw();});
 nav=add(root,'nav');tabs.forEach(([id,name])=>button(nav,name,()=>{slide=id;draw();}));const step=add(root,'div',undefined,'controls');button(step,'‹ Previous slide',()=>{slide=tabs[Math.max(0,tabs.findIndex(t=>t[0]===slide)-1)][0];draw();});button(step,'Next slide ›',()=>{slide=tabs[Math.min(tabs.length-1,tabs.findIndex(t=>t[0]===slide)+1)][0];draw();});root.append(content);draw();
}
export function makeHtml(snapshot:ReportSnapshot,mode:'interactive'|'static') {
 // JSON cannot close the script element; all dataset text is rendered using textContent.
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; connect-src \'none\'; base-uri \'none\'; form-action \'none\'"><title>SmartData AI '+RELEASE_VERSION+' report</title><style>'+reportCss+'</style></head><body data-mode="'+mode+'" data-release="'+RELEASE_VERSION+'"><main><h1>SmartData AI · Offline report</h1><p class="notice">Loading the embedded report. If this message remains, enable JavaScript or re-export the complete HTML file.</p><noscript><p>JavaScript is required to display the saved charts and tables.</p></noscript></main><script id="report-data" type="application/json">'+safeJson(snapshot)+'</script><script>('+standaloneReport.toString()+')();</script></body></html>';
}
export function exportInteractive(snapshot:ReportSnapshot) {
 saveFile(new Blob([makeHtml(snapshot,'interactive')],{type:'text/html;charset=utf-8'}),'smartdata-interactive-report.html');
}
export function openPrintSnapshot(snapshot:ReportSnapshot):boolean {
 const w=window.open('','_blank');if(!w)return false;w.opener=null;
 // Print needs only the first ten embedded rows per table, minimising exported data.
 w.document.open();w.document.write(makeHtml({...snapshot,tables:snapshot.tables.map(t=>({...t,rows:t.rows.slice(0,10),preview:t.preview||t.rows.length>10}))},'static'));w.document.close();return true;
}
