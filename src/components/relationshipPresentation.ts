/** Presentation-only classification. Never turn a comparison or bridge into a raw join. */
export type RelationshipLike={a:{id:string;name:string};b:{id:string;name:string};ha:string;hb:string;matches:number;uniqueA:boolean;uniqueB:boolean;qualified:boolean;aggregateOnly?:boolean;bridgeVia?:{id:string;name:string}};
export type RelationshipKind='lookup'|'bridge'|'geography'|'review'|'rejected';
const postal=(s:string)=>/(?:zip|postal)(?:_code)?(?:_prefix)?$/.test(s.toLowerCase().replace(/[^a-z0-9]+/g,'_'));
export function relationshipKind(r:RelationshipLike):RelationshipKind{
 if(r.matches>0&&(r.aggregateOnly||(postal(r.ha)&&postal(r.hb))))return 'geography';
 if(r.qualified)return 'lookup';
 if(r.matches>0&&!r.uniqueA&&!r.uniqueB&&r.bridgeVia?.id)return 'bridge';
 if(r.matches>0&&!r.uniqueA&&!r.uniqueB)return 'review';
 return 'rejected';
}
export function relationshipLabel(r:RelationshipLike):string{
 const kind=relationshipKind(r);
 return kind==='lookup'?(r.uniqueA&&r.uniqueB?'One-to-one':r.uniqueA?'One-to-many':'Many-to-one'):kind==='bridge'?'Via orders · aggregated':kind==='geography'?'Geographic overlap · comparison only':kind==='review'?'Many-to-many · direct join blocked':'Not applied';
}
export function relationshipTableName(value:string):string{
 return value.split(' / ').pop()!.split(/[\\/]/).pop()!.replace(/\.(csv|tsv|xlsx?|xlsm|jsonl?|txt|ods|parquet)$/i,'').replace(/^olist_/i,'').replace(/_dataset$/i,'').replace(/_/g,' ').trim()||value;
}
export function relationshipCounts<T extends RelationshipLike>(links:T[]){
 const counts:Record<RelationshipKind,number>={lookup:0,bridge:0,geography:0,review:0,rejected:0};
 for(const r of links)counts[relationshipKind(r)]++;
 return counts;
}
