// Bounded, schema-driven measure selection. Never sum identifiers, dates, rates
// or coordinates. The profiling policy is the authority for allowed aggregation.
const tokens=s=>String(s).replace(/([a-z0-9])([A-Z])/g,'$1_$2').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const has=(s,re)=>re.test(tokens(s));
export function selectReportMeasures(fields,primary,limit=4){
 const candidates=fields.filter(f=>['additive','nonadditive','numeric'].includes(f.kind)&&['sum','avg'].includes(f.defaultAggregation)&&f.allowed.includes(f.defaultAggregation));
 const score=f=> (f.name===primary?1000:0)+(has(f.name,/\b(sales|revenue|profit|income|expense|cost|payment|amount|quantity|qty|units|stock|inventory|balance|score|rating|duration|salary|patients|visits|attendance|marks|grade)\b/)?30:0)+(f.kind==='additive'?10:0);
 return candidates.sort((a,b)=>score(b)-score(a)).slice(0,limit).map(f=>({name:f.name,aggregation:f.defaultAggregation,kind:f.kind}));
}
export function reportDomain(fields){
 const names=fields.map(f=>tokens(f.name)).join(' ');
 const matches=patterns=>patterns.filter(p=>p.test(names)).length;
 const domains=[
 ['Sales & operations',[/\b(sales|revenue|profit|order|orders)\b/,/\b(product|seller|inventory|stock|quantity|customer)\b/]],
 ['Finance',[/\b(income|expense|expenses|balance|transaction|transactions)\b/,/\b(account|payment|debit|credit|amount|budget)\b/]],
 ['Healthcare operations',[/\b(patient|patients|admission|hospital|clinic)\b/,/\b(visit|visits|department|diagnosis|length|duration|treatment)\b/]],
 ['Education',[/\b(student|students|school|course|class)\b/,/\b(marks|grade|grades|score|attendance|exam)\b/]],
 ['People & workforce',[/\b(employee|employees|staff|workforce)\b/,/\b(salary|department|attendance|performance|tenure)\b/]]
 ];
 return domains.find(([,patterns])=>matches(patterns)===patterns.length)?.[0]||'Dataset analysis';
}
