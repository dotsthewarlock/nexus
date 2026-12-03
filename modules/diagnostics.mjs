// Session-only, allowlisted diagnostics. No network, storage or arbitrary messages.
const DIAG_VERSION='0.3.3-alpha.1';
const DIAG_LIMIT=262144;
const RECORD_LIMIT=720;
// Reserve a fixed allowance for the small sanitized envelope, commas and counters.
const EVENT_BUDGET=DIAG_LIMIT-2048;
const GROUPS=['ca_regular','us_regular','us_nexus','ca_selected','us_selected'];
const CELL_STATES=new Set(['current','stale','closed','unavailable','unsupported','unpublished']);
const MAX_AGGREGATE_CHECKS=60;
const MAX_GAP_MS=120000;
const MAX_AGGREGATE_MS=3600000;
const REASONS=new Set(['initial','manual','periodic','visible','resume']);
const TRANSITIONS=new Set(['initial','newer','unchanged','older','failed','timeout','same_time_conflict']);
const bounded=(v,max)=>Number.isInteger(v)&&v>=0&&v<=max?v:null;
const safeAge=v=>bounded(v,86400);
const safeCount=v=>bounded(v,3);
const safeStamp=v=>diagStamp(v);
function snapshotIdentity(data){return {assembled_at:diagStamp(data?.generated_at),run_id:diagRun(data?.collection?.run_id)};}
function cleanRefresh(r){
 if(!r||!REASONS.has(r.reason)||!TRANSITIONS.has(r.transition))return null;
 const freshness={};
 for(const k of GROUPS){
  const x=r.freshness?.[k];if(x)freshness[k]={current:safeCount(x.current),min_observation_age_seconds:safeAge(x.min_observation_age_seconds),max_observation_age_seconds:safeAge(x.max_observation_age_seconds),states:Array.isArray(x.states)&&x.states.length===3&&x.states.every(v=>CELL_STATES.has(v))?[...x.states]:null};
 }
 const vehicle=['passenger','commercial'].includes(r.selection?.vehicle)?r.selection.vehicle:null;
 const lane=(vehicle==='passenger'?['regular','nexus','ready']:vehicle==='commercial'?['regular','fast']:[]).includes(r.selection?.lane)?r.selection.lane:null;
 return {reason:r.reason,transition:r.transition,duration_ms:bounded(r.duration_ms,600000),completed_at:safeStamp(r.completed_at),received_at:safeStamp(r.received_at),first_seen_at:safeStamp(r.first_seen_at),selection:{vehicle,lane},snapshot:{assembled_at:safeStamp(r.snapshot?.assembled_at),run_id:diagRun(r.snapshot?.run_id)},snapshot_age_seconds:safeAge(r.snapshot_age_seconds),freshness,operator_report_current:typeof r.operator_report_current==='boolean'?r.operator_report_current:null};
}
const DIAG_EVENTS=new Set(['module_ready','refresh_started','refresh_ok','refresh_older_ignored','refresh_timeout','refresh_failed','app_error','unhandled_rejection']);
const diagStamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const diagRun=v=>typeof v==='string'&&/^\d{1,20}$/.test(v)?v:null;
// Only adjacent, fully evidenced automatic unchanged checks may merge.
// Keep the latest sample in refresh; aggregate contains the first sample's clocks
// and age ranges, exact check count and bounded latency statistics.
const ageProgress=(a,b,dt)=>a===null?b===null:b!==null&&b>=a&&b-a<=Math.ceil(dt/1000)+2;
function equivalent(last,event){
 const a=last?.refresh,b=event.refresh;
 if(!a||!b||a.reason!=='periodic'||b.reason!=='periodic'||a.transition!=='unchanged'||b.transition!=='unchanged')return false;
 if(!a.snapshot.run_id||!a.snapshot.assembled_at||!a.first_seen_at||!a.completed_at||!b.completed_at||!a.received_at||!b.received_at)return false;
 if(a.snapshot.run_id!==b.snapshot.run_id||a.snapshot.assembled_at!==b.snapshot.assembled_at||a.first_seen_at!==b.first_seen_at||!a.selection.vehicle||!a.selection.lane||a.selection.vehicle!==b.selection.vehicle||a.selection.lane!==b.selection.lane||a.operator_report_current===null||a.operator_report_current!==b.operator_report_current)return false;
 const dt=Date.parse(b.completed_at)-Date.parse(a.completed_at),span=Date.parse(b.completed_at)-Date.parse(last.aggregate?.first_completed_at??a.completed_at);
 if(!Number.isFinite(dt)||dt<0||dt>MAX_GAP_MS||span<0||span>MAX_AGGREGATE_MS||(last.aggregate?.check_count??1)>=MAX_AGGREGATE_CHECKS||event.elapsed_seconds===null||last.elapsed_seconds===null||event.elapsed_seconds<last.elapsed_seconds||event.elapsed_seconds>=86400||Date.parse(b.received_at)<Date.parse(a.received_at)||!ageProgress(a.snapshot_age_seconds,b.snapshot_age_seconds,dt))return false;
 return GROUPS.every(k=>{
  const x=a.freshness[k],y=b.freshness[k];
  return x&&y&&x.current!==null&&x.current===y.current&&x.states&&y.states&&x.states.every((s,i)=>s===y.states[i])&&ageProgress(x.min_observation_age_seconds,y.min_observation_age_seconds,dt)&&ageProgress(x.max_observation_age_seconds,y.max_observation_age_seconds,dt);
 });
}
const latency=v=>({sample_count:v===null?0:1,missing_count:v===null?1:0,min_ms:v,max_ms:v,sum_ms:v??0});
function merged(last,event){
 const a=last.refresh,b=event.refresh;
 const first=last.aggregate??{check_count:1,first_elapsed_seconds:last.elapsed_seconds,first_completed_at:a.completed_at,first_received_at:a.received_at,first_snapshot_age_seconds:a.snapshot_age_seconds,first_freshness:a.freshness,latency:latency(a.duration_ms)};
 const l=first.latency,v=b.duration_ms;
 const next=v===null?{...l,missing_count:l.missing_count+1}:{sample_count:l.sample_count+1,missing_count:l.missing_count,min_ms:l.min_ms===null?v:Math.min(l.min_ms,v),max_ms:l.max_ms===null?v:Math.max(l.max_ms,v),sum_ms:l.sum_ms+v};
 return {...event,aggregate:{...first,check_count:first.check_count+1,latency:next}};
}
const checkCount=e=>e.refresh?(e.aggregate?.check_count??1):0;
const saturatingAdd=(a,b)=>Math.min(Number.MAX_SAFE_INTEGER,a+b);
export function createClientDiagnostics(clock=()=>Date.now()){
 let start=clock(),events=[],bytes=0,droppedRecords=0,droppedChecks=0;
 const elapsed=()=>{const delta=clock()-start;return Number.isFinite(delta)?Math.max(0,Math.min(86400,Math.floor(delta/1000))):null};
 const removeOldest=()=>{const old=events.shift();if(!old)return;bytes-=old.bytes;droppedRecords=saturatingAdd(droppedRecords,1);droppedChecks=saturatingAdd(droppedChecks,checkCount(old.event))};
 const size=e=>JSON.stringify(e).length+1; // Fixed ASCII allowlist; includes separator.
 const storeEvent=(event,replace=false)=>{
  const n=size(event);
  if(n>EVENT_BUDGET){droppedRecords=saturatingAdd(droppedRecords,1);droppedChecks=saturatingAdd(droppedChecks,checkCount(event));return}
  if(replace){const old=events.pop();bytes-=old.bytes}
  events.push({event,bytes:n});bytes+=n;
  while(events.length>RECORD_LIMIT||bytes>EVENT_BUDGET)removeOldest();
 };
 return {
  add(code){try{if(DIAG_EVENTS.has(code))storeEvent({code,elapsed_seconds:elapsed()})}catch{}},
  recordRefresh(row){try{
   const clean=cleanRefresh(row);if(!clean)return;
   const event={code:clean.transition==='older'?'refresh_older_ignored':clean.transition==='failed'?'refresh_failed':clean.transition==='timeout'?'refresh_timeout':'refresh_ok',elapsed_seconds:elapsed(),refresh:clean};
   const last=events.at(-1)?.event;
   if(equivalent(last,event))storeEvent(merged(last,event),true);
   else storeEvent(event);
  }catch{}},
  clear(){events=[];bytes=0;droppedRecords=0;droppedChecks=0;try{start=clock()}catch{start=NaN}},
  export(state,width){
   const vehicle=['passenger','commercial'].includes(state.vehicle)?state.vehicle:null;
   const lane=(vehicle==='passenger'?['regular','nexus','ready']:vehicle==='commercial'?['regular','fast']:[]).includes(state.lane)?state.lane:null;
   const body={schema:'nexus-client-diagnostics-v1',version:DIAG_VERSION,module_status:'loaded',snapshot:snapshotIdentity(state.data),selection:{vehicle,lane},viewport:Number.isFinite(width)&&width>0?(width<600?'compact':width<840?'medium':'expanded'):'unknown',retention:{record_limit:RECORD_LIMIT,byte_limit:DIAG_LIMIT,retained_records:events.length,retained_checks:events.reduce((n,e)=>n+checkCount(e.event),0),dropped_records:droppedRecords,dropped_checks:droppedChecks,truncated:droppedRecords>0,counter_saturated:droppedRecords===Number.MAX_SAFE_INTEGER||droppedChecks===Number.MAX_SAFE_INTEGER},events:events.map(e=>e.event)};
   // The reserve makes this defensive fallback unreachable for the fixed schema;
   // it still enforces the exact exported byte limit if the envelope grows.
   let result=JSON.stringify(body);
   while(result.length>DIAG_LIMIT&&body.events.length){
    const old=body.events.shift();body.retention.retained_records--;body.retention.retained_checks-=checkCount(old);body.retention.dropped_records=saturatingAdd(body.retention.dropped_records,1);body.retention.dropped_checks=saturatingAdd(body.retention.dropped_checks,checkCount(old));body.retention.truncated=true;body.retention.counter_saturated=body.retention.dropped_records===Number.MAX_SAFE_INTEGER||body.retention.dropped_checks===Number.MAX_SAFE_INTEGER;result=JSON.stringify(body);
   }
   return result;
  }
 };
}
