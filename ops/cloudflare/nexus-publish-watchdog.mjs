// Nexus incident remediation candidate. Production deployment requires separate authority.
// No provider calls, public dispatch route, new bindings or automatic cancellation.
export const SNAPSHOT_URL='https://dotsthewarlock.github.io/nexus/data/live.json';
const API='https://api.github.com/repos/dotsthewarlock/nexus/actions';
export const PUBLISH_RUNS_URL=API+'/workflows/publish.yml/runs?branch=main&per_page=8';
export const PUBLISH_DISPATCH_URL=API+'/workflows/publish.yml/dispatches';
export const SNAPSHOT_RECENT_MS=12*60000, RECENT_RUN_MS=8*60000;
export const COOLDOWN_MS=20*60000, STRANDED_MS=30*60000;
export const EXCEPTION_ID=47899952836, EXPIRES=Date.parse('2026-12-10T05:00:00Z');
const INCIDENT_TIME='2026-12-07T19:18:09Z';
const INCIDENT_SHA='71192058f3264fec41a927af5f426c381b1ea744';
const WORKFLOW_ID=422950649;
const ACTIVE=['queued','in_progress','waiting','pending','requested'];
const TERMINAL=new Set(['success','failure','cancelled','skipped','neutral','timed_out','action_required','stale','startup_failure']);
const SKEW=120000;
const result=(reason,details={})=>({reason,...details});
const t=v=>typeof v==='string'?Date.parse(v):NaN;
const id=v=>Number.isSafeInteger(v)&&v>0;
const validTime=(v,now)=>Number.isFinite(v)&&v<=now+SKEW;
const minutes=(v,now)=>Math.max(0,Math.floor((now-v)/60000));
export function snapshotState(v,now){
 const at=t(v?.generated_at);
 return v?.schema!=='nexus-live-v2'||!validTime(at,now)?'unknown':now-at<=SNAPSHOT_RECENT_MS?'recent':'overdue';
}
export const snapshotIsRecent=(v,now=Date.now())=>snapshotState(v,now)==='recent';
function auth(secret){return {Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Nexus-Publication-Watchdog/2.1',Authorization:'Bearer '+secret};}
function statusCode(r){return Number.isInteger(r?.status)&&r.status>=100&&r.status<=599?r.status:0;}
async function read(fetcher,url,headers){
 try{
  const r=await fetcher(url,{method:'GET',headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)});
  if(!r.ok)return {error:[401,403].includes(r.status)?'auth_or_permission':r.status===429?'rate_limited':'http_error',http_status:statusCode(r)};
  return {data:await r.json()};
 }catch{return {error:'read_unknown'};}
}
function validRun(r,now){
 const c=t(r?.created_at),u=t(r?.updated_at);
 return id(r?.id)&&id(r.run_attempt)&&r.workflow_id===WORKFLOW_ID&&r.head_branch==='main'&&/^[0-9a-f]{40}$/.test(r.head_sha??'')&&validTime(c,now)&&validTime(u,now)&&u>=c&&
  (ACTIVE.includes(r.status)?r.conclusion===null:r.status==='completed'&&TERMINAL.has(r.conclusion));
}
function parseRuns(v,now){
 const rs=v?.workflow_runs,n=v?.total_count;
 if(!Array.isArray(rs)||!Number.isSafeInteger(n)||n<0||rs.length!==Math.min(n,8)||new Set(rs.map(r=>r?.id)).size!==rs.length||rs.some(r=>!validRun(r,now)))return null;
 return rs;
}
const exactIncident=r=>r.id===EXCEPTION_ID&&r.run_attempt===1&&r.status==='queued'&&r.conclusion===null&&r.event==='workflow_dispatch'&&r.head_sha===INCIDENT_SHA&&r.created_at===INCIDENT_TIME&&r.updated_at===INCIDENT_TIME;
async function queueEvidence(r,fetcher,h,now){
 const details={run_id:r.id,queue_age_min:minutes(t(r.created_at),now)};
 if(r.status!=='queued'||now-t(r.created_at)<STRANDED_MS||now-t(r.updated_at)<STRANDED_MS)return result('publisher_active',details);
 const j=await read(fetcher,API+'/runs/'+r.id+'/attempts/'+r.run_attempt+'/jobs?per_page=1',h);
 if(j.error)return result('queue_jobs_unknown',{...details,...j});
 const n=j.data?.total_count,js=j.data?.jobs;
 if(!Number.isSafeInteger(n)||n<0||!Array.isArray(js)||js.length!==Math.min(n,1))return result('queue_jobs_unknown',details);
 return result(n===0?'suspected_stranded':'publisher_active',details);
}
async function evaluateActive(r,runs,fetcher,h,now){
 const q=await queueEvidence(r,fetcher,h,now);
 if(q.reason!=='suspected_stranded')return q;
 if(!exactIncident(r)||now>=EXPIRES||!runs.some(x=>x.status==='completed'&&x.conclusion==='success'&&t(x.created_at)>t(r.created_at)&&t(x.updated_at)<=now))return q;
 // Verify exact run independently, not just cached list state.
 const a=await read(fetcher,API+'/runs/'+EXCEPTION_ID,h);
 if(a.error||!validRun(a.data,now)||!exactIncident(a.data))return result('incident_changed_or_unknown',{run_id:r.id});
 return result('incident_exception',q.run_id?{run_id:q.run_id,queue_age_min:q.queue_age_min}:{});
}
async function inspect(env,fetcher,now){
 const secret=env?.GITHUB_ACTIONS_TOKEN;
 if(typeof secret!=='string'||!secret.trim())return result('secret_missing');
 if(!Number.isFinite(now))return result('clock_unknown');
 const p=await read(fetcher,SNAPSHOT_URL+'?watchdog='+Math.floor(now/60000),{Accept:'application/json','Cache-Control':'no-cache'});
 if(p.error)return result('snapshot_unknown',p);
 const s=snapshotState(p.data,now);
 if(s==='recent')return result('recent_public_snapshot');
 if(s!=='overdue')return result('snapshot_unknown');
 const snapshot_age_min=minutes(t(p.data.generated_at),now),h=auth(secret);
 const q=await read(fetcher,PUBLISH_RUNS_URL,h);
 if(q.error)return result('history_unknown',q);
 const runs=parseRuns(q.data,now);
 if(!runs||!runs.length)return result('history_unknown');
 // Enumerate ALL active statuses, including old runs outside latest eight.
 const active=new Map(runs.filter(r=>ACTIVE.includes(r.status)).map(r=>[r.id,r]));
 for(const status of ACTIVE){
  const a=await read(fetcher,PUBLISH_RUNS_URL+'&status='+status,h);
  if(a.error)return result('active_history_unknown',a);
  const rs=parseRuns(a.data,now);
  if(!rs||a.data.total_count!==rs.length||rs.some(r=>r.status!==status))return result('active_history_unknown');
  for(const r of rs){
   const prior=active.get(r.id);
   if(prior&&(prior.status!==r.status||prior.run_attempt!==r.run_attempt||prior.updated_at!==r.updated_at||prior.created_at!==r.created_at||prior.head_sha!==r.head_sha||prior.event!==r.event))return result('history_changed');
   active.set(r.id,r);
  }
 }
 let exception=false;
 for(const r of active.values()){
  const d=await evaluateActive(r,runs,fetcher,h,now);
  if(d.reason!=='incident_exception')return {...d,snapshot_age_min};
  exception=true;
 }
 if(runs.some(r=>now-t(r.created_at)<COOLDOWN_MS||(r.status==='completed'&&now-t(r.updated_at)<RECENT_RUN_MS)))return result('publisher_cooldown',{snapshot_age_min});
 return result('recovery_eligible',{snapshot_age_min,incident_exception:exception});
}
// Best-effort stateless mitigation: only fixed 20-minute recovery slots,
// reject late delivery; per-isolate mutual exclusion and cooldown.
// GitHub history supplies cross-invocation evidence, NOT an atomic lock.
// An ambiguous POST may remain invisible across isolates. Release acceptance
// must explicitly account for this and the immutable old queued workflow.
export function eligibleSlot(scheduled,now){
 return Number.isFinite(scheduled)&&scheduled%60000===0&&[18,38,58].includes(new Date(scheduled).getUTCMinutes())&&now>=scheduled&&now-scheduled<=90000;
}
export function createSupervisor(){
 let busy=false,lastAttempt=-Infinity,lastSlot=-Infinity;
 return async function supervise(env,fetcher=fetch,now=Date.now(),scheduled=NaN,clock=()=>now){
  if(busy)return result('local_busy');
  busy=true;
  try{
   const d=await inspect(env,fetcher,now);
   if(d.reason!=='recovery_eligible')return d;
   if(!eligibleSlot(scheduled,now))return result('recovery_slot_hold',d.incident_exception?{run_id:EXCEPTION_ID,snapshot_age_min:d.snapshot_age_min}:{snapshot_age_min:d.snapshot_age_min});
   if(scheduled<=lastSlot||now-lastAttempt<COOLDOWN_MS)return result('local_cooldown');
   // Re-read snapshot, all active statuses and exact incident evidence.
   const recheck=await inspect(env,fetcher,clock());
   if(recheck.reason!=='recovery_eligible')return recheck;
   const at=clock();
   if(!eligibleSlot(scheduled,at)||recheck.incident_exception&&at>=EXPIRES)return result('recovery_slot_hold');
   lastSlot=scheduled;lastAttempt=at;
   const details={snapshot_age_min:recheck.snapshot_age_min,incident_exception:recheck.incident_exception};
   try{
    const r=await fetcher(PUBLISH_DISPATCH_URL,{method:'POST',headers:{...auth(env.GITHUB_ACTIONS_TOKEN),'Content-Type':'application/json'},body:JSON.stringify({ref:'main'}),redirect:'error',signal:AbortSignal.timeout(8000)});
    if(r.status===200||r.status===204)return result('dispatch_requested',details);
    return result('dispatch_unconfirmed',{...details,http_status:statusCode(r)});
   }catch{return result('dispatch_unconfirmed',details);}
  }finally{busy=false;}
 };
}
const supervise=createSupervisor();
export default {
 async scheduled(controller,env){
  const d=await supervise(env,fetch,Date.now(),controller.scheduledTime,Date.now);
  console.log('Nexus watchdog: '+JSON.stringify(d));
 },
 async fetch(){return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});}
};
