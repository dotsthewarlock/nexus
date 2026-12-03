// Nexus pilot v0.2: typed inspection observations and provenance-aware eligibility.
// Legacy decision.js retains its public API; this module uses its existing thresholds.
export const IDS=Object.freeze(['ambassador','tunnel','gordie']);
export const NAMES=Object.freeze({ambassador:'Ambassador Bridge',tunnel:'Detroit–Windsor Tunnel',gordie:'Gordie Howe International Bridge'});
export const sourceKey=dir=>dir==='ca'?'cbsa':'cbp';
export const categoryKey=(vehicle,lane)=>lane==='regular'?(vehicle==='passenger'?'standard':'commercial'):lane;
export const recordObject=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
export function validSnapshot(data,D,now=Date.now()){
 return recordObject(data)&&['nexus-live-v1','nexus-live-v2'].includes(data.schema)&&
  recordObject(data.sources)&&Object.values(data.sources).every(recordObject)&&recordObject(data.directions)&&
  ['ca','us'].every(dir=>recordObject(data.directions[dir])&&Object.values(data.directions[dir]).every(recordObject))&&
  Number.isFinite(D.age(data.generated_at,now));
}
export function observation(data,id,dir,vehicle,lane){
 const source=sourceKey(dir),category=categoryKey(vehicle,lane),port=data?.directions?.[dir]?.[id],raw=port?.[category],src=data?.sources?.[source];
 return {type:'inspection_wait',unit:'min',source,id,direction:dir,vehicle,category,
  value:raw?.minutes??null,status:raw?.status??'missing',observationAt:raw?.observation_at??null,
  retrievedAt:src?.retrieved_at??null,lastSuccessAt:src?.last_success_at??null,snapshotAt:data?.generated_at??null,
  sourceStatus:src?.status??'missing',retained:src?.retained_previous===true,
  firstSeenAt:data?.collection?.observation_tracker?.records?.[`${source}.${id}.${category}`]?.first_seen_at??null,raw,src,port};
}
export function classify(data,id,dir,vehicle,lane,D,now=Date.now(),threshold=D.READING_AGING_AGE){
 const o=observation(data,id,dir,vehicle,lane),{raw,src,port}=o;
 const age=s=>D.age(s,now),obsAge=age(o.observationAt),snapAge=age(o.snapshotAt),srcAge=age(o.retrievedAt);
 const evidence=D.sourceEvidence(src,data,now),{fresh,retained}=evidence;
 const result=(kind,text,reason,minutes=null,extra={})=>({kind,text,minutes,raw,src,reason,...extra});
 const unavailable=reason=>result('unavailable','--',reason);
 if(fresh&&/^\s*(temporarily\s+)?closed\b/i.test(port?.port_status||''))
  return result('closed','Closed','Official source reports this direction closed; observation time unknown. Verify before travel.',null,{undated:true,portClosed:true});
 if(dir==='ca'&&lane!=='regular')return result('unpublished','--','CBSA does not publish a separate Canada-bound '+lane.toUpperCase()+' inspection wait. Schedules do not prove live operation.');
 if(!raw)return unavailable('No category-specific official wait is published for this crossing and direction.');
 if((src?.status!=='ok'||o.retained)&&!retained)return unavailable('The official source is unavailable or its historical retention expired.');
 if(raw.status==='not_applicable')return fresh?result('unsupported','N/A','Agency field N/A; physical lane eligibility is not independently verified.'):unavailable('Category applicability cannot be checked from a current report.');
 if(raw.status==='closed'){
  if(fresh&&!o.observationAt)return result('closed','Closed','Source-reported category closure; observation time unknown. Verify before travel.',null,{undated:true});
  if(fresh&&obsAge<=D.READING_AGING_AGE)return result('closed','Closed','Recent source-reported category closure; verify before travel.');
  return unavailable('Earlier or invalid closure report; present category operation unverified.');
 }
 if(raw.status!=='reported'||!Number.isInteger(o.value)||o.value<0||o.value>720||obsAge>D.READING_EXPIRE_AGE||snapAge>D.READING_EXPIRE_AGE||(!retained&&srcAge>D.READING_EXPIRE_AGE))return unavailable('No valid unexpired timestamped wait for this category.');
 const current=fresh&&obsAge<=threshold;
 return result(current?'current':'stale',o.value+' min',current?'Recent official inspection report; not a full-trip ETA.':'Historical report, not a current wait.',o.value);
}
export function availability(data,vehicle,lane,D,now=Date.now()){
 return Object.fromEntries(['ca','us'].map(dir=>[dir,IDS.filter(id=>classify(data,id,dir,vehicle,dir==='ca'&&vehicle==='passenger'&&lane==='nexus'?'regular':lane,D,now).kind==='current').length]));
}

// Transport boundary; caller owns refresh scheduling, cancellation and state.
export async function loadSnapshot(fetcher,signal,D,now=Date.now()){
 const response=await fetcher('./data/live.json?ts='+now,{cache:'no-store',signal});
 if(!response.ok)throw Error('HTTP '+response.status);
 const next=await response.json();
 if(!validSnapshot(next,D))throw Error('Invalid published snapshot');
 return next;
}
