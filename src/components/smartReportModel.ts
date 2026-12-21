import type { SummarySeries } from './advancedSummary';
export type SmartMeasure={name:string;kind:string;aggregation:string;aggregationLabel:string;value:number|null;valid:number;negative:number};
export type SmartReportData={domain:string;metrics:SmartMeasure[];comparisonTrend?:(SummarySeries&{column:string})|null;oppositeRanking?:(SummarySeries&{column:string;rankMode:'top'|'bottom'})|null};
export function usableSmartMeasures(data:SmartReportData|undefined,records:number){
 return (data?.metrics||[]).filter(m=>['sum','avg'].includes(m.aggregation)&&['additive','numeric','nonadditive'].includes(m.kind)&&(m.aggregation!=='sum'||m.kind==='additive')&&Number.isInteger(m.valid)&&m.valid>=0&&m.valid<=records&&Number.isInteger(m.negative)&&m.negative>=0&&m.negative<=m.valid&&(m.value===null||Number.isFinite(m.value)));
}
export function reportAlerts(data:SmartReportData|undefined,records:number,quality:{name:string;present:number;missing:number}[],trend:SummarySeries){
 const result:{label:string;detail:string;value:number;kind:'missing'|'negative'|'decline'}[]=[];
 const missing=quality.filter(f=>f.missing>0&&f.missing+f.present===records).sort((a,b)=>b.missing-a.missing).slice(0,3);
 for(const f of missing)result.push({label:f.name,detail:'Missing cells in matching rows',value:f.missing,kind:'missing'});
 for(const m of usableSmartMeasures(data,records))if(m.negative>0)result.push({label:m.name,detail:'Negative numeric values · review in context',value:m.negative,kind:'negative'});
 if(trend.values.length>1){const a=trend.values[trend.values.length-2]!,b=trend.values[trend.values.length-1]!;if(Number.isFinite(a)&&Number.isFinite(b)&&b<a)result.push({label:'Latest displayed period',detail:'Decrease vs previous displayed period · not a forecast',value:b-a,kind:'decline'});}
 return result.slice(0,8);
}
