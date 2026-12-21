import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { makeHtml } from '../src/components/reportExport.ts';
import { RELEASE_VERSION } from '../src/version.ts';

// Exercise the exact inline script emitted to offline HTML without any network or browser dependencies.
class Element {
  constructor(tag){this.tagName=tag;this.children=[];this._text='';this.attrs={};this.dataset={};this.style={setProperty(){}};this.className='';this.classList={toggle:()=>{}}}
  set textContent(v){this._text=String(v);this.children=[]}
  get textContent(){return this._text+this.children.map(x=>x.textContent).join('')}
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes;this._text=''}
  setAttribute(k,v){this.attrs[k]=String(v)}
  removeAttribute(k){delete this.attrs[k]}
  querySelectorAll(tag){return this.children.flatMap(c=>[...(c.tagName===tag?[c]:[]),...c.querySelectorAll(tag)])}
}
const row=(id,date,units=2000)=>({'Order ID':id,'Order Date':date,'Fiscal Year':2012,'Postal Code':'00123',Ticket:987654321,Units:units});
function fixture(rows,order='mdy'){
  return {created:'2026-12-20T00:00:00.000Z',tables:[{id:'sales',name:'500000-Sales-Records.7z / 500000 Sales Records.csv',headers:Object.keys(row(123456789,'9/5/2012')),rows,preview:true,total:500000,input:500000,blank:0,duplicates:0,missing:0,analytics:{schemaVersion:25,metric:'Units',dateColumn:'Order Date',dateOrder:order,fieldTypes:[{name:'Ticket',kind:'identifier'}],total:2499568055,records:500000,aggregationLabel:'Sum',scope:{records:500000,totalRows:500000},groups:[],trend:{labels:['2012-09-01','2013-10-01'],values:[2000,3000]}}}],relationships:[],connected:[],activeId:'sales',activeSlide:'sales',query:'',section:'Data explorer',rankMode:'top',rankCount:'10'};
}
function render(data,mode='interactive'){
  const html=typeof data==='string'?data:makeHtml(data,mode),main=new Element('main'),body=new Element('body');body.dataset={mode,release:/data-release="([^"]+)"/.exec(html)[1]};
  const match=/<script id="report-data"[^>]*>([\s\S]*?)<\/script><script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match,'expected self-contained data and inline report script');
  const payload=new Element('script');payload.textContent=match[1];
  const document={body,querySelector:s=>s==='main'?main:null,getElementById:()=>payload,createElement:t=>new Element(t),createElementNS:(_,t)=>new Element(t)};
  vm.runInNewContext(match[2],{document,window:{print(){}},console,Intl,Date});
  const labelInput=(name)=>main.querySelectorAll('label').find(e=>e._text===name)?.children.find(c=>c.tagName==='input');
  const click=(text)=>main.querySelectorAll('button').find(e=>e.textContent===text).onclick();
  const fill=(name,value)=>{const e=labelInput(name);assert.ok(e,name);e.value=value;e.oninput()};
  const explorer=()=>main.querySelectorAll('section').find(e=>e.children.some(c=>c.tagName==='h3'&&c.textContent.startsWith('Data explorer ·')));
  const dataRows=()=>explorer().querySelectorAll('tbody').at(-1)?.children.map(tr=>tr.children.map(td=>td.textContent))||[];
  return {html,main,fill,click,explorer,dataRows};
}
test('same-day US source dates and ISO timestamps do not shift in IST or negative-offset timezones',()=>{
 const rows=[row(123456789,'9/5/2012'),row(123456790,'9/4/2012'),row(123456791,'9/6/2012'),row(123456792,'2012-09-05T00:00:00+05:30'),row(123456793,'2012-09-05'),row(123456794,'9/31/2012'),row(123456795,'2/29/2012'),row(123456796,'2/29/2011')];
 const old=process.env.TZ;
 try{for(const tz of ['Asia/Kolkata','America/Los_Angeles','UTC']){
  process.env.TZ=tz;const r=render(fixture(rows));r.fill('Start date','05/09/2012');r.fill('End date','05/09/2012');
  assert.deepEqual(r.dataRows().map(r=>r[0]),['123456789','123456792','123456793'],tz);
  r.fill('Start date','');r.fill('End date','29/02/2012');assert.deepEqual(r.dataRows().map(r=>r[0]),['123456795']);
  r.fill('End date','31/09/2012');assert.match(r.explorer().textContent,/Enter valid dates/);
 }}finally{if(old===undefined)delete process.env.TZ;else process.env.TZ=old}
});
test('source order uses metadata, mixed ambiguous dates are excluded, and old captured US dates infer correctly',()=>{
 const indian=render(fixture([row(100,'5/9/2012'),row(101,'9/5/2012')],'dmy'));indian.fill('Start date','05/09/2012');indian.fill('End date','05/09/2012');assert.deepEqual(indian.dataRows().map(r=>r[0]),['100']);
 const mixed=render(fixture([row(100,'13/9/2012'),row(101,'9/13/2012'),row(102,'9/5/2012')],'mixed'));mixed.fill('Start date','13/09/2012');mixed.fill('End date','13/09/2012');assert.deepEqual(mixed.dataRows().map(r=>r[0]),['100','101']);
 const old=fixture([row(100,'9/13/2012'),row(101,'9/5/2012')]);delete old.tables[0].analytics.dateOrder;const inferred=render(old);inferred.fill('Start date','05/09/2012');inferred.fill('End date','05/09/2012');assert.deepEqual(inferred.dataRows().map(r=>r[0]),['101']);
});
test('raw identifiers, padded codes and year values remain unchanged; only measures are formatted',()=>{
 const data=fixture([row(123456789,'9/5/2012')]);for(const mode of ['interactive','static']){
  const r=render(data,mode);const actual=r.dataRows()[0];
  assert.deepEqual(actual,['123456789','9/5/2012','2012','00123','987654321','2,000']);
  assert.ok(r.main.querySelectorAll('strong').some(e=>e.textContent==='2,49,95,68,055'));
  assert.match(r.html,/\.kpi strong\{[^}]*white-space:nowrap[^}]*font-size:clamp\(16px,2\.4vw,24px\)/);
 }
});
test('clean titles, technical inventory, conditional tabs and SVG axes survive both export modes',()=>{
 const data=fixture([row(123456789,'9/5/2012')]);
 const r=render(data);const tabs=r.main.querySelectorAll('nav')[0].querySelectorAll('button').map(e=>e.textContent);
 assert.deepEqual(tabs,['Connected overview','Data quality','Sales Records Analysis']);
 const svg=r.main.querySelectorAll('svg')[0];assert.ok(svg);const labels=svg.querySelectorAll('text').map(e=>e.textContent);
 for(const v of ['2012-09-01','2013-10-01','2,000','3,000'])assert.ok(labels.includes(v),v);
 r.click('Connected overview');assert.match(r.main.textContent,/500000-Sales-Records\.7z \/ 500000 Sales Records\.csv/);
 const print=render(data,'static');assert.equal(print.main.querySelectorAll('h2').some(e=>['Business insights','Relationships'].includes(e.textContent)),false);
 assert.match(print.html,/@media print/);assert.ok(print.main.querySelectorAll('svg').length);
 const nonempty=fixture([row(1,'9/5/2012')]);nonempty.connected=[{name:'sales.zip',memberIds:['sales'],report:{kpis:[],charts:[],insights:[]}}];nonempty.relationships=[{a:{id:'sales',name:nonempty.tables[0].name},b:{id:'sales',name:nonempty.tables[0].name},ha:'Order ID',hb:'Order ID',matches:1,coverageA:1,coverageB:1,qualified:true,uniqueA:true,uniqueB:true}];
 const saved=render(nonempty).main.querySelectorAll('nav')[0].querySelectorAll('button').map(e=>e.textContent);assert.ok(saved.includes('Business insights'));assert.ok(saved.includes('Relationships'));
});
test('CSP, JSON escaping, release, original data and constant/single-point charts remain intact',()=>{
 const data=fixture([row('</script><img src=x onerror=alert(1)>','9/5/2012')]);data.tables[0].analytics.trend={labels:['2012-09-05'],values:[1.5]};
 const before=JSON.stringify(data),r=render(data);
 assert.equal(JSON.stringify(data),before);assert.match(r.html,/connect-src 'none'/);assert.match(r.html,/default-src 'none'/);assert.ok(r.html.includes('data-release="'+RELEASE_VERSION+'"'));
 assert.equal((r.html.match(/<script\b/g)||[]).length,2);assert.doesNotMatch(r.html,/<img src=x/);
 assert.equal(r.dataRows()[0][0],'</script><img src=x onerror=alert(1)>');assert.ok(r.main.querySelectorAll('svg')[0].querySelectorAll('text').some(e=>e.textContent==='1.5'));
});

test('city folding merges captured additive aliases but does not add averages or distinct counts',()=>{
 const data=fixture([row(1,'9/5/2012')]);
 data.tables[0].analytics.groups=[
   {column:'geolocation_city',labels:['sao paulo','são paulo','curitiba'],values:[79927,19718,11263],groupCount:8010,aggregationLabel:'Record count'},
   {column:'customer_city',labels:['sao paulo','são paulo'],values:[3,5],groupCount:2,aggregationLabel:'Average'},
   {column:'seller_city',labels:['sao paulo','são paulo'],values:[2,3],groupCount:2,aggregationLabel:'Distinct count'}
 ];
 const before=JSON.stringify(data),r=render(data);
 assert.equal(JSON.stringify(data),before);
 assert.match(r.main.textContent,/99,645/);assert.match(r.main.textContent,/duplicate embedded spellings merged/);
 assert.match(r.main.textContent,/Original variants kept separate/);
 assert.match(r.main.textContent,/Sao Paulo \[são paulo\]/);
 const bars=r.main.querySelectorAll('div').filter(e=>e.className==='barrow');
 assert.ok(bars.some(e=>e.children[0].textContent==='Sao Paulo'&&e.children[2].textContent==='99,645'));
 assert.ok(!bars.some(e=>e.children[2].textContent==='79,927'||e.children[2].textContent==='19,718'));
});
test('format money, percentages and category labels without changing embedded raw values',()=>{
 const data=fixture([{'Order ID':'00987654321','Order Date':'9/5/2012','product_category_name_english':'fashio_female_clothing','customer_city':'são paulo',freight_value:'2198275.640000228'}]);
 data.tables[0].headers=Object.keys(data.tables[0].rows[0]);
 data.tables[0].analytics.groups=[{column:'product_category_name_english',labels:['costruction_tools_garden','costruction_tools_tools','fashio_female_clothing'],values:[2198275.640000228,1234.5,99],aggregationLabel:'Sum · freight_value'}];
 data.connected=[{name:'Olist',memberIds:['sales'],report:{charts:[],insights:[],kpis:[{label:'Late deliveries (%)',value:6.773705377503212},{label:'Recorded payments',value:16008872.119999077}],scope:{records:1,totalRows:1}}}];
 const before=JSON.stringify(data);const r=render(data);
 assert.equal(JSON.stringify(data),before);
 assert.match(r.main.textContent,/Construction Tools Garden/);
 assert.match(r.main.textContent,/Construction Tools Tools/);
 assert.match(r.main.textContent,/Fashion Female Clothing/);
 assert.deepEqual(r.dataRows()[0],['00987654321','9/5/2012','Fashion Female Clothing','Sao Paulo','21,98,275.64']);
 assert.doesNotMatch(r.main.textContent,/2198275\.640000228/);
 r.click('Business insights');assert.match(r.main.textContent,/6\.77%/);assert.match(r.main.textContent,/1,60,08,872\.12/);
 assert.match(r.html,/fashio_female_clothing/);
});
test('missing or malformed report fields degrade gracefully, and no tab is blank',()=>{
 for(const data of [{},{tables:null,connected:null,relationships:[],advanced:null},{tables:[null,{id:'x',name:'Partial',headers:null,rows:[null,{'Column':'abc'}],analytics:{schemaVersion:25,scope:null,groups:[null,{column:'city',labels:['São Paulo'],values:null}],quality:null,statistics:null}}],relationships:[null,{a:null,b:null}],connected:[null,{report:{kpis:null,charts:[null,{labels:['test'],values:null}],keyInsights:null,insights:null}}],advanced:{},activeSlide:'x'}]){
  const r=render(data);
  assert.match(r.main.textContent,/SmartData AI/);
  const nav=r.main.querySelectorAll('nav')[0].querySelectorAll('button');
  for(const b of nav){b.onclick();assert.ok(r.main.querySelectorAll('h2').length);assert.doesNotMatch(r.main.textContent,/Some saved fields could not be displayed/)}
 }
 const r=render(null);assert.match(r.main.textContent,/Report data is missing or incomplete/);
});

test('recovered Olist export renders each of the 14 tabs and preserved totals',()=>{
 const file=new URL('../../smartdata-interactive-report (1) - v1.0.3.html',import.meta.url);
 if(!fs.existsSync(file))return;
 const html=fs.readFileSync(file,'utf8');
 const r=render(html),tabs=r.main.querySelectorAll('nav')[0].querySelectorAll('button');
 assert.equal(tabs.length,14);
 assert.match(r.main.textContent,/1,35,91,643\.70/);
 for(const b of tabs){
  b.onclick();
  assert.doesNotMatch(r.main.textContent,/Some saved fields could not be displayed/,b.textContent);
  assert.ok(r.main.querySelectorAll('h2').length,b.textContent);
  if(b.textContent.includes('Geolocation')){
   assert.match(r.main.textContent,/99,645/);
   assert.doesNotMatch(r.main.textContent,/79,927|19,718/);
  }
  if(b.textContent.includes('Order Items')){
   assert.match(r.main.textContent,/21,98,275\.64/);
   assert.doesNotMatch(r.main.textContent,/2198275\.640000228/);
  }
  if(b.textContent.endsWith('Analysis'))assert.ok(r.dataRows().length>0);
 }
 const embedded=JSON.parse(/<script id="report-data"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1]);
 assert.equal(embedded.tables.length,9);
 assert.equal(embedded.tables.reduce((s,t)=>s+t.rows.length,0),180);
 assert.equal(embedded.tables.reduce((s,t)=>s+t.total,0),1289091);
 const printed=render(embedded,'static');
 assert.doesNotMatch(printed.main.textContent,/Some saved fields could not be displayed/);
 assert.equal(printed.main.querySelectorAll('h2').length,14);
 // The archived report predates later renderer updates: keep checking its content,
 // but verify new output against the current renderer instead of requiring identical source.
 const regenerated=render(embedded);
 assert.equal(regenerated.main.querySelectorAll('nav')[0].querySelectorAll('button').length,14);
 assert.ok(regenerated.html.includes('data-release="'+RELEASE_VERSION+'"'));
 assert.deepEqual(JSON.parse(/<script id="report-data"[^>]*>([\s\S]*?)<\/script>/.exec(regenerated.html)[1]),embedded);
 for(const tab of regenerated.main.querySelectorAll('nav')[0].querySelectorAll('button')){tab.onclick();assert.doesNotMatch(regenerated.main.textContent,/Some saved fields could not be displayed/,tab.textContent);}

});

test('chart item and value-table selection stays within the chart and leaves all groups visible',()=>{
 const data=fixture([row(1,'9/5/2012'),row(2,'9/6/2012')]);
 data.tables[0].analytics.groups=[{column:'Region',labels:['Central America','Sub-Saharan Africa','Europe'],values:[1200000000,2000000000,800000000],aggregationLabel:'Sum',groupCount:3}];
 const r=render(data);
 const card=r.main.querySelectorAll('section').find(e=>e.children.some(c=>c.tagName==='h3'&&c.textContent.includes('by Region')));
 const bars=card.querySelectorAll('div').filter(e=>e.className==='barrow');
 const values=card.querySelectorAll('tr').slice(1);
 assert.equal(bars.length,3);assert.equal(values.length,3);
 const selected=()=>bars.filter(b=>b.attrs['aria-pressed']==='true');
 const clear=card.querySelectorAll('button').find(b=>b.textContent==='Clear selection');
 assert.equal(clear.disabled,true);
 bars[1].onclick();
 assert.equal(selected().length,1);assert.match(bars[1].attrs.class,/is-selected/);
 assert.match(bars[0].attrs.class,/is-dimmed/);
 assert.match(values[1].attrs.class,/is-selected/);
 assert.match(card.textContent,/Selected:/);assert.equal(card.querySelectorAll('tr').length,4);
 assert.equal(clear.disabled,false);
 bars[1].onclick();assert.equal(selected().length,0);assert.equal(clear.disabled,true);
 const listButton=values[0].querySelectorAll('button')[0];listButton.onclick();
 assert.equal(bars[0].attrs['aria-pressed'],'true');
 clear.onclick();assert.equal(selected().length,0);
 assert.equal(r.dataRows().length,2,'chart selection must not filter explorer');
 assert.match(r.html,/table\{width:max-content;min-width:100%;table-layout:auto;white-space:nowrap\}/);
 assert.match(r.html,/grid-template-columns:minmax\(0,1fr\) max-content/);
});
test('donut, legend, line and range share accessible click/keyboard/reset behavior; print keeps visible lists',()=>{
 const data=fixture([row(1,'9/5/2012')]);data.tables[0].mode='donut';
 data.tables[0].analytics.groups=[{column:'Region',labels:['North','South'],values:[3200,1700],groupCount:2,aggregationLabel:'Sum'}];
 data.advanced={source:'Sales',scope:'Test scope',kpis:[],trend:{title:'Trend',scope:'Test scope',labels:['Jan','Feb'],values:[100,200],mode:'line',aggregationLabel:'Sum',insight:'Test'},category:{title:'Category',scope:'Test scope',labels:['A','B'],values:[100,200],mode:'bar',aggregationLabel:'Sum',insight:'Test'},share:{title:'Share',scope:'Test scope',labels:['A','B'],values:[100,200],mode:'donut',aggregationLabel:'Sum',insight:'Test'},range:{metric:'Units',scope:'Test scope',min:0,mean:3,max:10,insight:'Test'}};
 const r=render(data),card=r.main.querySelectorAll('section').find(e=>e.children.some(c=>c.tagName==='h3'&&c.textContent.includes('by Region')));
 const circles=card.querySelectorAll('circle').filter(e=>e.attrs.role==='button'),legend=card.querySelectorAll('div').filter(e=>e.className==='chart-hit legend-item');
 assert.equal(circles.length,2);assert.equal(legend.length,2);
 circles[0].onclick();assert.equal(legend[0].attrs['aria-pressed'],'true');
 legend[1].onclick();assert.equal(circles[1].attrs['aria-pressed'],'true');assert.match(circles[0].attrs.class,/is-dimmed/);
 let prevented=false;legend[1].onkeydown({key:' ',preventDefault(){prevented=true}});assert.ok(prevented);assert.equal(circles[1].attrs['aria-pressed'],'false');
 const points=r.main.querySelectorAll('g').filter(e=>e.attrs.role==='button');assert.ok(points.length>=2);points[0].onclick();assert.match(points[0].attrs.class,/is-selected/);assert.match(points[1].attrs.class,/is-dimmed/);
 r.click('Advanced Report');
 const range=r.main.querySelectorAll('section').find(e=>e.children.some(c=>c.tagName==='h3'&&c.textContent==='Data spread / range'));
 const markers=range.querySelectorAll('div').filter(e=>e.className==='range-select chart-mark');
 assert.equal(markers.length,3);markers[1].onclick();assert.equal(markers[1].attrs['aria-pressed'],'true');assert.equal(range.querySelectorAll('tr').length,4);
 const print=render(data,'static');assert.ok(print.main.textContent.includes('Chart values'));assert.ok(print.main.querySelectorAll('table').length>2);
 assert.equal(print.main.querySelectorAll('button').some(b=>b.textContent==='Clear selection'),false);
 assert.match(print.html,/connect-src 'none'/);
});


test('offline relationship mappings distinguish a verified order bridge from geographic overlap and unresolved joins',()=>{
 const data=fixture([row(1,'9/5/2012')]);
 const base={a:{id:'a',name:'olist_order_items_dataset.csv'},b:{id:'b',name:'olist_order_payments_dataset.csv'},ha:'order_id',hb:'order_id',matches:2,coverageA:1,coverageB:1,qualified:false,uniqueA:false,uniqueB:false,reason:'Many-to-many: review required'};
 data.relationships=[{...base,bridgeVia:{id:'orders',name:'olist_orders_dataset.csv'}},{...base,ha:'seller_zip_code_prefix',hb:'customer_zip_code_prefix',qualified:true},{...base}];
 for(const mode of ['interactive','static']){
  const r=render(data,mode);if(mode==='interactive')r.click('Relationships');
  assert.match(r.main.textContent,/aggregated in Business insights/);
  assert.match(r.main.textContent,/Geographic overlap · comparison only/);
  assert.match(r.main.textContent,/Many-to-many: review required/);
 }
});
test('cross-filter snapshot captures every table scope; offline never promises new server joins',()=>{
 const data=fixture([row(1,'9/5/2012')]);
 data.crossWorkspace={description:'category = Books',selection:{kind:'table',tableId:'sales',column:'category',value:'Books'},cards:[{id:'sales',name:'Sales.csv',records:1,totalRows:4,value:100,aggregationLabel:'Sum · Revenue',scope:'linked',insight:'1 matched record',headers:['Order ID'],preview:[{'Order ID':'001'}],chart:{title:'Category',labels:['Books'],values:[100],aggregationLabel:'Sum'}},{id:'geo',name:'Geolocation.csv',records:2,totalRows:10,value:2,aggregationLabel:'Record count',scope:'geography',headers:[],preview:[]}]};
 data.activeSlide='cross';
 for(const mode of ['interactive','static']){
  const r=render(data,mode);assert.match(r.main.textContent,/category = Books/);assert.match(r.main.textContent,/verified key path/);assert.match(r.main.textContent,/postal comparison only/);assert.match(r.main.textContent,/requires the original server workspace/);assert.doesNotMatch(r.main.textContent,/Some saved fields could not be displayed/);
  assert.match(r.html,/connect-src 'none'/);
 }
});
test('scoped preview notes explicitly label captured rows while keeping whole-source inventory and offline security',()=>{
 const data=fixture([row(123456789,'9/5/2012')]);data.tables[0].scopeNote='1 / 500,000 source rows · Verified key path · captured workspace preview';
 const r=render(data);
 assert.match(r.main.textContent,/1 \/ 500,000 source rows · Verified key path/);
 assert.match(r.html,/connect-src 'none'/);
 r.click('Connected overview');assert.match(r.main.textContent,/captured workspace preview/);
});

test('offline connected snapshot explicitly labels partial and independent order scope',()=>{
 const data=fixture([row(1,'9/5/2012')]);
 const connected={scope:{records:2,totalRows:3,filtered:true,workspace:{status:'partial'}},crossScope:'cohort',kpis:[{label:'Orders',value:2}],charts:[],insights:[],notes:'Test'};
 data.crossWorkspace={description:'City A AND independent store',cards:[{id:'sales',name:'Sales.csv',scope:'partial',records:2,totalRows:3,headers:[],preview:[]}],connected};
 data.connected=[{name:'Sales',memberIds:['sales'],report:connected}];data.activeSlide='cross';
 const r=render(data);assert.match(r.main.textContent,/Partial verified order scope/);
 connected.crossScope='independent';connected.scope.workspace.status='unlinked';
 const restored=render(data);assert.match(restored.main.textContent,/Independent order model/);
});
test('captured smart report measures and secondary charts render in HTML and print',()=>{
 const data=fixture([row(1,'9/5/2012')]);data.section='Advanced Report';data.activeSlide='advanced';
 data.advanced={source:'Sales',scope:'Filtered 2 of 500000 clean records',kpis:[{label:'Matching records',value:2,note:'Record count'}],trend:{title:'Sales trend',labels:['Jan','Feb'],values:[50,100],mode:'line',scope:'Filtered',aggregationLabel:'Sum',insight:'Growth'},category:{title:'Region',labels:['North'],values:[150],mode:'bar',scope:'Filtered',aggregationLabel:'Sum',insight:'North'},share:{title:'Share',labels:['North'],values:[150],mode:'donut',scope:'Filtered',aggregationLabel:'Sum',insight:'North'},range:null};
 data.tables[0].analytics.records=2;data.tables[0].analytics.smartReport={domain:'Sales & operations',metrics:[{name:'profit',kind:'additive',aggregation:'sum',aggregationLabel:'Sum · profit',value:23,valid:2,negative:1},{name:'postal_code',kind:'identifier',aggregation:'sum',aggregationLabel:'Sum · postal_code',value:99999,valid:2,negative:0}],comparisonTrend:{column:'profit',labels:['Jan','Feb'],values:[10,13],groupCount:2,aggregationLabel:'Sum · profit'},oppositeRanking:{column:'Region',labels:['West','North'],values:[10,150],groupCount:2,aggregationLabel:'Sum · sales',rankMode:'bottom'}};
 for(const mode of ['interactive','static']){const r=render(data,mode);assert.match(r.main.textContent,/smart measures/i);assert.match(r.main.textContent,/comparison trend/i);assert.match(r.main.textContent,/Lowest Region/);assert.match(r.main.textContent,/Negative numeric values/);assert.ok(r.main.querySelectorAll('strong').some(e=>e.textContent==='23.00'));assert.ok(!r.main.querySelectorAll('strong').some(e=>e.textContent==='99,999'));assert.doesNotMatch(r.main.textContent,/Some saved fields could not be displayed/);}
});
