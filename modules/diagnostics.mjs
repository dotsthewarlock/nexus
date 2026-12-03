// Session-only, allowlisted diagnostics. No network, storage or arbitrary messages.
const DIAG_VERSION='0.3.1-alpha.1';
const DIAG_EVENTS=new Set(['module_ready','refresh_started','refresh_ok','refresh_older_ignored','refresh_timeout','refresh_failed','app_error','unhandled_rejection']);
const diagStamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const diagRun=v=>typeof v==='string'&&/^\d{1,20}$/.test(v)?v:null;
export function createClientDiagnostics(clock=()=>Date.now()){
 const start=clock(),events=[];
 return {
  add(code){if(!DIAG_EVENTS.has(code))return;const elapsed=clock()-start;events.push({code,elapsed_seconds:Number.isFinite(elapsed)?Math.max(0,Math.min(86400,Math.floor(elapsed/1000))):null});if(events.length>50)events.shift()},
  clear(){events.length=0},
  export(state,width){
   const vehicle=['passenger','commercial'].includes(state.vehicle)?state.vehicle:null;
   const lane=(vehicle==='passenger'?['regular','nexus','ready']:vehicle==='commercial'?['regular','fast']:[]).includes(state.lane)?state.lane:null;
   const body={schema:'nexus-client-diagnostics-v1',version:DIAG_VERSION,module_status:'loaded',snapshot:{assembled_at:diagStamp(state.data?.generated_at),run_id:diagRun(state.data?.collection?.run_id)},selection:{vehicle,lane},viewport:Number.isFinite(width)&&width>0?(width<600?'compact':width<840?'medium':'expanded'):'unknown',events:events.map(e=>({...e}))};
   return JSON.stringify(body,null,2);
  }
 };
}
