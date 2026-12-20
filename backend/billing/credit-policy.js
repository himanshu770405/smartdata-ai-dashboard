import catalog from './catalog.json' with {type:'json'};
export {catalog};
export const services=Object.keys(catalog.services);
export function plan(sku){
 const match=/^(pdf|cleaning|analytics|combo)-(basic|advanced|pro)$/.exec(String(sku));
 if(!match)throw Error('Invalid plan');
 const group=match[1],tier=['basic','advanced','pro'].indexOf(match[2]);
 return {sku,group,tier,amount:(group==='combo'?catalog.comboPrices[tier]:catalog.services[group].prices[tier])*100,grants:(group==='combo'?services:[group]).map(service=>({service,tier,units:catalog.usesPerService}))};
}
export function limits(service,tier,demo=false){
 if(!services.includes(service)||(!demo&&(!Number.isInteger(tier)||tier<0||tier>2))||(demo&&tier!==null))throw Error('Invalid service/tier');
 if(demo)return {...catalog.demo};
 const s=catalog.services[service];return {files:s.files[tier],rows:s.rows?.[tier]??null,pages:s.pages?.[tier]??null,charts:s.charts?.[tier]??null};
}
const natural=x=>Number.isSafeInteger(x)&&x>=0;
// Metrics are derived by the trusted parser/renderer; this is not a browser-facing endpoint.
export function validateInput(service,tier,demo,{files,rows}){
 const cap=limits(service,tier,demo);
 if(!natural(files)||!natural(rows)||files<1||rows<1||files>cap.files||(cap.rows!==null&&rows>cap.rows))throw Error('Input exceeds plan allowance or is empty');
}
export function validateOutput(service,tier,demo,{pages,charts}){
 const cap=limits(service,tier,demo);
 if(!natural(pages)||!natural(charts)||(cap.pages!==null&&pages>cap.pages)||(cap.charts!==null&&charts>cap.charts)||(service==='pdf'&&(!pages||charts))||(service==='analytics'&&!charts)||(service==='cleaning'&&(pages||charts)))throw Error('Output exceeds plan allowance or is invalid');
}
