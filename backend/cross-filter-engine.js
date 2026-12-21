// Workspace filter resolver: server-owned tables/keys only, original row grain.
export const MAX_WORKSPACE_FILTERS=12;
export function verifiedGraph(tables,links,composites=[]){
 const byId=new Map(tables.map(t=>[t.id,t])),graph=new Map(tables.map(t=>[t.id,[]]));
 for(const l of [...links,...composites]){
  const a=byId.get(l.a.id),b=byId.get(l.b.id),left=l.leftKeys||[l.ha],right=l.rightKeys||[l.hb];
  if(!a||!b||!l.qualified||l.aggregateOnly||!left.length||left.length!==right.length||!left.every(h=>a.headers.includes(h))||!right.every(h=>b.headers.includes(h)))continue;
  const add=(from,to,fromKeys,toKeys)=>{const edge={to,fromKeys,toKeys};if(!graph.get(from).some(e=>e.to===to&&JSON.stringify(e.fromKeys)===JSON.stringify(fromKeys)&&JSON.stringify(e.toKeys)===JSON.stringify(toKeys)))graph.get(from).push(edge);};
  add(a.id,b.id,left,right);add(b.id,a.id,right,left);
 }
 return graph;
}
function shortest(graph,root){
 const distance=new Map([[root,0]]),paths=new Map([[root,1]]),parent=new Map(),queue=[root];
 for(let i=0;i<queue.length;i++){const id=queue[i],depth=distance.get(id);
  for(const edge of graph.get(id)||[]){
   if(!distance.has(edge.to)){distance.set(edge.to,depth+1);paths.set(edge.to,paths.get(id));parent.set(edge.to,{from:id,...edge});queue.push(edge.to);}
   else if(distance.get(edge.to)===depth+1)paths.set(edge.to,Math.min(2,paths.get(edge.to)+paths.get(id)));
  }
 }
 return {distance,paths,parent};
}
// Conjunctive conditions are merged on shared paths before existence tests.
// Example: Product and Seller must match the SAME order item, not different
// line items belonging to the same order. No raw fact joins or row multiplication.
export async function resolveWorkspaceRows(c,{tables,graph,seeds,qi,normalized}){
 const byId=new Map(tables.map(d=>[d.id,d])),scopes=new Map(),status=new Map(),evidence=new Map(),cache=new Map();let seq=0;
 const grouped=new Map();
 for(const seed of seeds){const list=grouped.get(seed.tableId)||[];list.push(seed);grouped.set(seed.tableId,list);}
 const equality=(edge,source)=>edge.fromKeys.map((h,i)=>normalized('x.'+qi(h))+'='+normalized('y.'+qi(edge.toKeys[i]))).join(' AND ');
 const materialize=async(node)=>{
  const d=byId.get(node.id),clauses=(grouped.get(node.id)||[]).map(s=>'('+s.predicate+')'),children=[];
  for(const child of [...node.children.values()].sort((a,b)=>a.id.localeCompare(b.id))){
   const view=await materialize(child);children.push([child.edge.fromKeys,child.edge.toKeys,view]);
   clauses.push('EXISTS (SELECT 1 FROM '+view+' y WHERE '+equality(child.edge,view)+')');
  }
  // Memoized views keep repeated branches of the target-specific trees small.
  const signature=JSON.stringify([node.id,clauses,children]);if(cache.has(signature))return cache.get(signature);
  const view='workspace_resolved_'+seq++;await c.run('CREATE TEMP VIEW '+view+' AS SELECT x.* FROM '+d.table+' x'+(clauses.length?' WHERE '+clauses.join(' AND '):''));
  cache.set(signature,view);return view;
 };
 for(const d of tables){
  if(!seeds.length){status.set(d.id,'all');continue;}
  const {distance,paths,parent}=shortest(graph,d.id);
  const roots=[...grouped.keys()],reachable=roots.filter(id=>distance.has(id)),ambiguous=reachable.filter(id=>paths.get(id)!==1),safe=reachable.filter(id=>paths.get(id)===1);
  evidence.set(d.id,{applied:safe,ambiguous,unreachable:roots.filter(id=>!distance.has(id))});
  // Apply only unambiguous paths; label partial scopes, never guess competing keys.
  if(!safe.length){status.set(d.id,ambiguous.length?'ambiguous':'unlinked');continue;}
  const tree={id:d.id,children:new Map()};
  for(const id of safe){
   const parts=[];let cursor=id;
   while(cursor!==d.id){const edge=parent.get(cursor);parts.unshift(edge);cursor=edge.from;}
   let current=tree;for(const edge of parts){if(!current.children.has(edge.to))current.children.set(edge.to,{id:edge.to,edge,children:new Map()});current=current.children.get(edge.to);}
  }
  scopes.set(d.id,await materialize(tree));
  status.set(d.id,ambiguous.length?'partial':grouped.has(d.id)?'selected':'linked');
 }
 return {scopes,status,evidence};
}

// Discover verified two-column ID combinations ONLY if the pair has no existing
// safe single-column lookup. Both components must be non-unique ID candidates.
// Store separately from legacy single-column enrichments so no old SQL path
// can accidentally join on half a compound key.
export async function discoverCompositeLinks(c,tables,links,{qi,normalized,query,isId,postal,safeKey}){
 const byId=new Map(tables.map(t=>[t.id,t])),pairs=new Map(),result=[];let tested=0;
 for(const l of links){
  if(l.qualified||l.aggregateOnly||l.uniqueA||l.uniqueB||!l.matches||!isId(l.ha)||!isId(l.hb)||postal(l.ha)||postal(l.hb)||safeKey(l.ha)!==safeKey(l.hb))continue;
  const key=l.a.id+'|'+l.b.id;
  if(links.some(x=>x.qualified&&x.a.id===l.a.id&&x.b.id===l.b.id))continue;
  const list=pairs.get(key)||[];list.push(l);pairs.set(key,list);
 }
 for(const list of pairs.values())for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
  if(++tested>60)return result;
  const a=list[i],b=list[j],leftKeys=[a.ha,b.ha],rightKeys=[a.hb,b.hb];
  if(new Set(leftKeys).size!==2||new Set(rightKeys).size!==2)continue;
  const left=byId.get(a.a.id),right=byId.get(a.b.id);
  const group=(d,fields)=>{const cols=fields.map(h=>normalized(qi(h)));return 'SELECT '+cols.map((x,i)=>x+' k'+i).join(',')+',count(*) n FROM '+d.table+' WHERE '+cols.map(x=>x+" IS NOT NULL AND "+x+"<>''").join(' AND ')+' GROUP BY 1,2';};
  const r=(await query(c,'WITH a AS ('+group(left,leftKeys)+'),b AS ('+group(right,rightKeys)+'),m AS (SELECT a.n na,b.n nb FROM a JOIN b USING(k0,k1)) SELECT (SELECT count(*) FROM a) sa,(SELECT count(*) FROM b) sb,(SELECT coalesce(max(n),0) FROM a) ma,(SELECT coalesce(max(n),0) FROM b) mb,count(*) matches,coalesce(sum(na),0) ra,coalesce(sum(nb),0) rb FROM m'))[0];
  const matches=Number(r.matches),coverageA=matches/Math.max(1,Number(r.sa)),coverageB=matches/Math.max(1,Number(r.sb)),uniqueA=Number(r.ma)===1,uniqueB=Number(r.mb)===1;
  if(matches>=2&&Math.max(coverageA,coverageB)>=.8&&(uniqueA||uniqueB))result.push({a:a.a,b:a.b,leftKeys,rightKeys,matches,coverageA,coverageB,matchedRowsA:Number(r.ra),matchedRowsB:Number(r.rb),uniqueA,uniqueB,qualified:true,kind:'composite'});
 }
 return result;
}
