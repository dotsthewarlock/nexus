// Session-only, allowlisted diagnostics. No network, storage or arbitrary messages.
const DIAG_VERSION='0.3.3-alpha.1';
const DIAG_LIMIT=16384;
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
 for(const k of ['ca_regular','us_regular','us_nexus','ca_selected','us_selected']){
  const x=r.freshness?.[k];if(x)freshness[k]={current:safeCount(x.current),min_observation_age_seconds:safeAge(x.min_observation_age_seconds),max_observation_age_seconds:safeAge(x.max_observation_age_seconds)};
 }
 const vehicle=['passenger','commercial'].includes(r.selection?.vehicle)?r.selection.vehicle:null;
 const lane=(vehicle==='passenger'?['regular','nexus','ready']:vehicle==='commercial'?['regular','fast']:[]).includes(r.selection?.lane)?r.selection.lane:null;
 return {reason:r.reason,transition:r.transition,duration_ms:bounded(r.duration_ms,600000),completed_at:safeStamp(r.completed_at),received_at:safeStamp(r.received_at),first_seen_at:safeStamp(r.first_seen_at),selection:{vehicle,lane},snapshot:{assembled_at:safeStamp(r.snapshot?.assembled_at),run_id:diagRun(r.snapshot?.run_id)},snapshot_age_seconds:safeAge(r.snapshot_age_seconds),freshness,operator_report_current:typeof r.operator_report_current==='boolean'?r.operator_report_current:null};
}
const DIAG_EVENTS=new Set(['module_ready','refresh_started','refresh_ok','refresh_older_ignored','refresh_timeout','refresh_failed','app_error','unhandled_rejection']);
const diagStamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const diagRun=v=>typeof v==='string'&&/^\d{1,20}$/.test(v)?v:null;
export function createClientDiagnostics(clock=()=>Date.now()){
 const start=clock(),events=[];
 const push=event=>{events.push(event);if(events.length>50)events.shift()};
 return {
  add(code){if(!DIAG_EVENTS.has(code))return;const elapsed=clock()-start;push({code,elapsed_seconds:Number.isFinite(elapsed)?Math.max(0,Math.min(86400,Math.floor(elapsed/1000))):null})},
  recordRefresh(row){try{const clean=cleanRefresh(row);if(!clean)return;const elapsed=clock()-start;push({code:row.transition==='older'?'refresh_older_ignored':row.transition==='failed'?'refresh_failed':row.transition==='timeout'?'refresh_timeout':'refresh_ok',elapsed_seconds:Number.isFinite(elapsed)?Math.max(0,Math.min(86400,Math.floor(elapsed/1000))):null,refresh:clean});}catch{}},
  clear(){events.length=0},
  export(state,width){
   const vehicle=['passenger','commercial'].includes(state.vehicle)?state.vehicle:null;
   const lane=(vehicle==='passenger'?['regular','nexus','ready']:vehicle==='commercial'?['regular','fast']:[]).includes(state.lane)?state.lane:null;
   const body={schema:'nexus-client-diagnostics-v1',version:DIAG_VERSION,module_status:'loaded',snapshot:snapshotIdentity(state.data),selection:{vehicle,lane},viewport:Number.isFinite(width)&&width>0?(width<600?'compact':width<840?'medium':'expanded'):'unknown',events:events.map(e=>({...e}))};
   // Compact ASCII allowlist ensures the character limit is also a byte limit.
   let result=JSON.stringify(body);while(result.length>DIAG_LIMIT&&body.events.length){body.events.shift();result=JSON.stringify(body)}return result;
  }
 };
}
