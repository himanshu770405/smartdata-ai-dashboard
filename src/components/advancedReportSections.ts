/** Presentation helpers for Advanced Report modules; no new joins or preview-based estimates. */
export const REPORT_SECTIONS=[['summary','Executive summary'],['business','Business & revenue'],['quality','Data quality'],['entity','Entity & category'],['trends','Trends & statistics'],['relationships','Relationship health']] as const;
export type ReportSection=typeof REPORT_SECTIONS[number][0];
export type QualityField={name:string;present:number;missing:number};
export function qualitySummary(records:number,fields:readonly QualityField[]){
 const valid=Number.isSafeInteger(records)&&records>=0&&fields.length>0&&fields.every(f=>Number.isSafeInteger(f.present)&&Number.isSafeInteger(f.missing)&&f.present>=0&&f.missing>=0&&f.present+f.missing===records);
 if(!valid)return null;
 const ranked=fields.map(f=>({...f,completeness:records?100*f.present/records:null})).sort((a,b)=>b.missing-a.missing||a.name.localeCompare(b.name));
 const missing=ranked.reduce((n,f)=>n+f.missing,0),cells=records*ranked.length;
 return {fields:ranked,missing,cells,completeness:cells?100*(cells-missing)/cells:null,affectedFields:ranked.filter(f=>f.missing>0).length};
}
/** A bridge is not evidence for this import if its hub is outside the authorized set. */
export function importRelations<T extends {a:{id:string};b:{id:string};bridgeVia?:{id:string}}>(links:readonly T[],memberIds:ReadonlySet<string>):T[]{
 return links.filter(r=>memberIds.has(r.a.id)&&memberIds.has(r.b.id)&&(!r.bridgeVia||memberIds.has(r.bridgeVia.id)));
}
export function reportGroups<T extends {column?:string;labels:string[];values:number[]}>(groups:readonly T[],ranking?:T):T[]{
 const result:T[]=[],seen=new Set<string>();
 for(const group of [...(ranking?[ranking]:[]),...groups]){
  const key=group.column||'';
  if(!key||seen.has(key)||!group.labels.some((_,i)=>Number.isFinite(group.values[i])))continue;
  seen.add(key);result.push(group);
 }
 return result;
}

/** Only use a snapshot when its filter stack is the currently confirmed one. */
export function confirmedScoped<T>(candidate:T|undefined,compatible:(candidate:T)=>boolean):T|undefined{
 return candidate&&compatible(candidate)?candidate:undefined;
}
