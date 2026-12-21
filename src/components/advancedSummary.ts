import type { FilterTarget } from './analyticsScope';
/** Presentation-only derived model. Server datasets use aggregate results, never sampled preview rows. */
export type SummarySeries={column?:string;labels:string[];values:number[];groupCount?:number;aggregationLabel?:string;filterTarget?:FilterTarget|null;selectable?:boolean[]};
export type SummaryStats={metric:string;records:number;total:number|null;aggregationLabel?:string;aggregation?:string;scope?:{records:number;totalRows:number;filtered:boolean;rankMode?:string;trendGrain?:string;filters?:string[]};groups:SummarySeries[];ranking?:SummarySeries;trend:SummarySeries;statistics?:{count:number;mean:number|null;min:number|null;max:number|null;stddev:number|null}|null};
export type ReportTile={label:string;value:number|string|null;note:string};
export type ReportVisual={title:string;labels:string[];values:number[];mode:'line'|'bar'|'donut';aggregationLabel:string;scope:string;insight:string;empty?:string;exactLabels?:string[];filterTarget?:FilterTarget;selectable?:boolean[]};
export type AdvancedSummary={source:string;scope:string;kpis:ReportTile[];trend:ReportVisual;category:ReportVisual;share:ReportVisual;range:{metric:string;min:number|null;mean:number|null;max:number|null;count:number;stddev:number|null;insight:string;scope:string}|null};
const fmt=(v:number)=>v.toLocaleString('en-IN',{maximumFractionDigits:2});
const label=(v:string)=>v.trim()===''||v.trim()==='(blank)'?'Unspecified':v.replace(/\brefferal\b/gi,'Referral').replace(/_/g,' ');
const pairs=(s:SummarySeries|undefined)=>(s?.labels||[]).map((name,i)=>({name:label(name),raw:name,value:s!.values[i],index:i})).filter(x=>Number.isFinite(x.value));
export function deriveAdvancedSummary(source:string,s:SummaryStats,duplicates:number,scope:string):AdvancedSummary{
 const aggregation=s.aggregationLabel||'Record count',metric=label(s.metric&&s.metric!=='__count'?s.metric:'Records');
 const t=pairs(s.trend),g=s.ranking?.labels.length?s.ranking:s.groups.find(x=>x.labels.length),c=pairs(g);
 const peak=t.reduce<typeof t[number]|undefined>((a,b)=>!a||b.value>a.value?b:a,undefined);
 const top=c.reduce<typeof c[number]|undefined>((a,b)=>!a||b.value>a.value?b:a,undefined);
 const rank=s.scope?.rankMode==='bottom'?'Bottom':'Top',groupScope=scope+' · '+rank+' '+c.length+' of '+(g?.groupCount??c.length)+' source groups shown',dateScope=scope+' · valid dates · latest '+t.length+' of '+(s.trend.groupCount??t.length)+' periods';
 const stat=s.statistics;
 const chart=(title:string,points:typeof t,mode:ReportVisual['mode'],aggregationLabel:string,chartScope:string,insight:string,empty?:string,sourceSeries?:SummarySeries):ReportVisual=>({title,labels:points.map(p=>p.name),values:points.map(p=>p.value),mode,aggregationLabel,scope:chartScope,insight,empty,...(sourceSeries?.filterTarget?{filterTarget:sourceSeries.filterTarget,exactLabels:points.map(p=>p.raw),selectable:points.map(p=>sourceSeries.selectable?.[p.index]!==false&&p.raw.length>0&&p.raw.length<=500)}:{})});
 const trend=chart('Time trend',t,'line',aggregation,dateScope,peak?'Highest displayed period: '+peak.name+' — '+fmt(peak.value)+'.'+(t.length>1?' Latest period: '+fmt(t[t.length-1].value)+'; change from previous displayed period: '+fmt(t[t.length-1].value-t[t.length-2].value)+'.':''):'No dated periods are available.','Choose a dataset with a valid date field.',s.trend);
 const category=chart('Category comparison'+(g?.column?' · '+label(g.column):''),c,'bar',g?.aggregationLabel||aggregation,groupScope,top?top.name+' has the highest value among displayed groups ('+fmt(top.value)+').':'No grouped values are available.','Choose a group-by field with usable values.',g);
 const sum=c.reduce((n,p)=>n+p.value,0);
 const additive=['rows','count','sum'].includes(s.aggregation||'')||/^(sum|record count|count of non-empty values)/i.test(g?.aggregationLabel||aggregation);
 let share:ReportVisual;
 if(additive&&sum>0&&c.every(p=>p.value>=0)){
  share=chart('Share / distribution',c,'donut',g?.aggregationLabel||aggregation,groupScope+' · denominator: shown groups only ('+fmt(sum)+')',top?top.name+' accounts for '+fmt(top.value/sum*100)+'% of the shown group total.':'Share among displayed groups.',undefined,g);
 }else if(stat&&s.records>0&&stat.count>=0&&stat.count<=s.records){
  share=chart('Share / distribution · numeric coverage',[{name:'Valid numeric values',raw:'Valid numeric values',index:0,value:stat.count},{name:'Missing or non-numeric',raw:'Missing or non-numeric',index:1,value:s.records-stat.count}],'donut','Record count',scope+' · selected metric',fmt(stat.count/s.records*100)+'% of matching records have a valid numeric value. Non-additive or signed measures are not summed for share.');
 }else{
  share=chart('Share / distribution',[],'donut','Record count',scope,'A reliable share cannot be computed from the current summary.','Choose a non-negative additive measure or record count.');
 }
 const range=stat&&stat.count>0&&stat.min!=null&&stat.mean!=null&&stat.max!=null?{metric,min:stat.min,mean:stat.mean,max:stat.max,count:stat.count,stddev:stat.stddev,scope:scope+' · '+fmt(stat.count)+' valid numeric values',insight:'Values range from '+fmt(stat.min)+' to '+fmt(stat.max)+'; average '+fmt(stat.mean)+(stat.stddev!=null?', population standard deviation '+fmt(stat.stddev):'')+'.'}:null;
 return {source,scope,kpis:[{label:metric,value:s.total,note:aggregation+' · '+scope},{label:'Matching records',value:s.records,note:'Record count · '+scope},{label:'Average',value:stat?.mean??null,note:stat?'Mean of '+fmt(stat.count)+' valid numeric values':'No numeric statistics in current selection'},{label:'Peak period',value:peak?.name??null,note:peak?fmt(peak.value)+' · highest displayed dated period':'No valid dated periods'},{label:'Top category',value:top?.name??null,note:top?fmt(top.value)+' · highest of '+rank.toLowerCase()+' '+c.length+' shown groups':'No category summary'},{label:'Duplicates removed',value:duplicates,note:'Original source, before filters'}],trend,category,share,range};
}
