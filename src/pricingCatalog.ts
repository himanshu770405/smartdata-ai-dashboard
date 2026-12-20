// Shared, owner-approved launch catalog. Amounts are INR; backend multiplies by 100.
// Limits are release targets, not an assertion that today's processing engine meets them.
import catalog from '../backend/billing/catalog.json' with {type:'json'};
export const TIER_NAMES=['Basic','Advanced','Pro'] as const;
export type Tier=typeof TIER_NAMES[number];
export type Service='pdf'|'cleaning'|'analytics';
export type PlanGroup=Service|'combo';
type Limit={label:string;value:number};
type ServicePlan={priceINR:number;limits:readonly Limit[]};
type ServiceInfo={title:string;description:string;features:readonly string[];pending:readonly string[];tiers:readonly ServicePlan[]};
export const JOBS_PER_PAYMENT=catalog.usesPerService;
export const DEMO_LIMITS=catalog.demo;
export const SERVICE_IDS=['pdf','cleaning','analytics'] as const;
const descriptions={
 pdf:'Filter spreadsheets and produce a professional, printable report.',
 cleaning:'Clean spreadsheets and download reusable data.',
 analytics:'Explore connected datasets, charts, insights and reports.'
};
const features={
 pdf:['Advanced data filtering','Custom column and row selection','Page layout customization (orientation and title)','Multiple file support (individual sheet exports)'],
 cleaning:['Duplicate removal','Missing value handling','Data standardization (whitespace trimming)','Cleaning report','Excel and CSV download'],
 analytics:['Automatic data cleaning','Multi-file data matching','CSV, Excel and ZIP support','Interactive dashboard','Weekly, monthly and yearly filters','Top 10, Top 20 and custom filters','Highest and lowest filters','Detailed automated insights','KPI cards','Dashboard download (interactive HTML)']
};
// Explicitly separate promises not yet verified in the current engine from working features.
const pending={
 pdf:['Full custom formatting','Logo and branding','High quality direct PDF download with enforced page count','All premium features unlocked'],
 cleaning:['Advanced data standardization','Cross-file matching inside the cleaning tool','Header correction','Data type correction','All premium features unlocked'],
 analytics:['Branded PDF report','All premium features unlocked']
};
export const SERVICES=SERVICE_IDS.reduce<Record<Service,ServiceInfo>>((out,id)=>{
 const data=catalog.services[id];
 out[id]={title:data.title,description:descriptions[id],features:features[id],pending:pending[id],tiers:TIER_NAMES.map((_,i)=>({priceINR:data.prices[i],limits:[
 {label:'Files',value:data.files[i]},
 ...('rows' in data?[{label:'Rows',value:data.rows[i]}]:[]),
 ...('pages' in data?[{label:'PDF pages',value:data.pages[i]}]:[]),
 ...('charts' in data?[{label:'Charts',value:data.charts[i]}]:[])
 ]}))};return out;
},{} as Record<Service,ServiceInfo>);
export const COMBO_PRICES=catalog.comboPrices;
export function packageQuote(group:PlanGroup,tierIndex:number){
 if(!Number.isInteger(tierIndex)||tierIndex<0||tierIndex>=TIER_NAMES.length||(!SERVICE_IDS.includes(group as Service)&&group!=='combo'))throw new Error('Invalid plan');
 const services:readonly Service[]=group==='combo'?SERVICE_IDS:[group as Service];
 const priceINR=group==='combo'?COMBO_PRICES[tierIndex]:SERVICES[group as Service].tiers[tierIndex].priceINR;
 const jobs=services.length*JOBS_PER_PAYMENT;
 return {tier:TIER_NAMES[tierIndex],priceINR,jobs,pricePerJob:priceINR/jobs,
  valueByService:services.map(service=>({service,jobs:JOBS_PER_PAYMENT,limits:SERVICES[service].tiers[tierIndex].limits})),
  separatePriceINR:services.reduce<number>((sum,service)=>sum+SERVICES[service].tiers[tierIndex].priceINR,0),
 };
}
