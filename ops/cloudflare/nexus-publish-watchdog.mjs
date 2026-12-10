// Sole recovery executor. No provider access or externally callable dispatch.
const ROOT='https://api.github.com/repos/dotsthewarlock/nexus/actions';
const RUNS=ROOT+'/workflows/publish.yml/runs?branch=main&per_page=8';
const SNAPSHOT='https://dotsthewarlock.github.io/nexus/data/live.json';
const ACTIVE=['queued','in_progress','waiting','pending','requested'];
const TERMINAL=['success','failure','cancelled','skipped','neutral','timed_out','action_required','stale','startup_failure'];
const MIN=60000, INCIDENT=47899952836;
const incidentTime='2026-12-07T19:18:09Z';
const incidentSha='71192058f3264fec41a927af5f426c381b1ea744';
const date=s=>typeof s==='string'?Date.parse(s):NaN;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const status=(reason,extra={})=>({reason,...extra});
// ScheduledController supplies epoch milliseconds, not necessarily minute-aligned.
const minute=at=>Math.floor(at/MIN)*MIN;
export const ROTATION_CRON='*/3 * * * *';
export const ROTATION_ANCHOR=Date.parse('2026-12-08T19:18:00Z');
export const ROTATION_MS=21*MIN;
export const GUARD_MS=20*MIN+28000;
export const isRotationSlot=slot=>Number.isSafeInteger(slot)&&(slot-ROTATION_ANCHOR)%ROTATION_MS===0;
const due=(slot,now)=>isRotationSlot(slot)&&now>=slot&&now-slot<=90000;
const timing=(elapsed,guard=GUARD_MS)=>({elapsed_ms:elapsed,guard_ms:guard,margin_ms:elapsed-guard});
function headers(token){return {Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Nexus-Watchdog/3',Authorization:'Bearer '+token}}
const IDENTITY_KEYS=['id','run_attempt','status','conclusion','event','created_at','updated_at','head_sha','head_branch','workflow_id'];
function normalizeRun(r,now){
 if(!positive(r?.id)||!positive(r.run_attempt)||r.workflow_id!==422950649||r.head_branch!=='main'||!/^[a-f0-9]{40}$/.test(r.head_sha??''))return null;
 const created=date(r.created_at),updated=date(r.updated_at),active=ACTIVE.includes(r.status);
 if(!Number.isFinite(created)||!Number.isFinite(updated)||created>updated||updated>now+2*MIN||!(active?r.conclusion===null:r.status==='completed'&&TERMINAL.includes(r.conclusion)))return null;
 return {raw:r,created,updated,active};
}
function sameRun(a,b){for(const k of IDENTITY_KEYS)if(a[k]!==b[k])return false;return true}
// Only the exact, immutable incident is eligible; independently reverify zero jobs twice per dispatch.
// Do not use a wall-clock expiry or generalize to other queued runs.
function incident(r){return r.id===INCIDENT&&r.run_attempt===1&&r.status==='queued'&&r.event==='workflow_dispatch'&&r.created_at===incidentTime&&r.updated_at===incidentTime&&r.head_sha===incidentSha}
async function request(fetcher,url,options={},timeout=6000){
 let response;
 try{
  // Construct inside Workers; manual redirects never forward authorization.
  response=await fetcher(new Request(url,{...options,redirect:'manual',signal:AbortSignal.timeout(timeout)}));
 }catch(e){return {error:e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':e?.name==='TypeError'?'request_type_or_transport':'transport_unknown'}}
 const code=response.status;
 if(code>=300&&code<400)return {error:'redirect_rejected',http_status:code};
 if(!response.ok)return {error:code===401||code===403?'auth_or_permission':code===429?'rate_limited':'http_error',http_status:code};
 if(options.method==='POST')return {code};
 try{return {data:await response.json()}}catch{return {error:'invalid_json'}}
}
async function history(fetcher,h,now){
 const runs=new Map();
 let creationAge=Infinity,completionAge=Infinity,latestSuccess=-Infinity;
 for(let i=0;i<=ACTIVE.length;i++){
  const filter=i?ACTIVE[i-1]:'';
  const a=await request(fetcher,RUNS+(filter?'&status='+filter:''),{headers:h,cache:'no-store'});
  if(a.error)return status('history_unknown',a);
  const n=a.data?.total_count,rows=a.data?.workflow_runs;
  if(!Number.isSafeInteger(n)||n<0||!Array.isArray(rows)||rows.length!==Math.min(n,8)||(filter&&n!==rows.length)||(!i&&!rows.length))return status('history_unknown');
  const ids=new Set();
  // Validate the entire page before comparing its identity with earlier pages.
  // A page-local invalid record retains precedence over cross-page drift.
  const normalized=[];
  let recentActive=false;
  for(const r of rows){
   if(ids.has(r?.id)||(filter&&r?.status!==filter))return status('history_unknown');
   const v=normalizeRun(r,now);if(!v)return status('history_unknown');
   ids.add(r.id);normalized.push(v);
   if(!i){
    creationAge=Math.min(creationAge,now-v.created);
    if(v.active)recentActive=true;
    else{
     completionAge=Math.min(completionAge,now-v.updated);
     if(r.conclusion==='success'&&v.updated<=now)latestSuccess=Math.max(latestSuccess,v.created);
    }
   }
  }
  for(const v of normalized){
   const r=v.raw,prior=runs.get(r.id);
   if(prior&&!sameRun(prior.raw,r))return status('history_changed');
   runs.set(r.id,v);
  }
  // The fully validated recent page already prohibits dispatch. Skip further
  // reads only when no active record in that page needs incident assessment.
  // This may report cooldown instead of a later history error; never allows POST.
  if(!i&&!recentActive){
   if(creationAge<GUARD_MS)return status('publisher_cooldown',{guard_type:'creation',...timing(creationAge)});
   if(completionAge<8*MIN)return status('publisher_cooldown',{guard_type:'completion',...timing(completionAge,8*MIN)});
  }
 }
 for(const v of runs.values()){
  if(!v.active)continue;
  const r=v.raw;
  if(!incident(r)||latestSuccess<=v.created)return status('publisher_active',{run_id:r.id});
  const a=await request(fetcher,ROOT+'/runs/'+INCIDENT,{headers:h,cache:'no-store'});
  const j=await request(fetcher,ROOT+'/runs/'+INCIDENT+'/attempts/1/jobs?per_page=1',{headers:h,cache:'no-store'});
  if(a.error||j.error||!normalizeRun(a.data,now)||!sameRun(r,a.data)||j.data?.total_count!==0||!Array.isArray(j.data.jobs)||j.data.jobs.length!==0)return status('incident_unverified',{run_id:r.id});
 }
 if(creationAge<GUARD_MS)return status('publisher_cooldown',{guard_type:'creation',...timing(creationAge)});
 if(completionAge<8*MIN)return status('publisher_cooldown',{guard_type:'completion',...timing(completionAge,8*MIN)});
 return status('eligible',{guard_type:'creation',...timing(creationAge)});
}
async function inspect(fetcher,h,now){
 const s=await request(fetcher,SNAPSHOT+'?watchdog='+Math.floor(now/MIN),{headers:{Accept:'application/json','Cache-Control':'no-cache'},cache:'no-store'});
 if(s.error)return status('snapshot_unknown',s);
 const at=date(s.data?.generated_at);
 if(s.data?.schema!=='nexus-live-v2'||!Number.isFinite(at)||at>now+2*MIN)return status('snapshot_unknown',{error:'invalid_snapshot'});
 if(now-at<=12*MIN)return status('recent_public_snapshot');
 return history(fetcher,h,now);
}
export function createScheduler(){
 let running=false,lastSlot=-Infinity,lastAttempt=-Infinity;
 return async function recover(env,scheduled,clock=Date.now,fetcher=fetch){
  const now=clock(),slot=minute(scheduled);
  const slotInfo={scheduled_slot_ms:Number.isFinite(slot)?slot:null,scheduled_offset_ms:Number.isFinite(scheduled)?scheduled-slot:null,invocation_offset_ms:Number.isFinite(slot)?now-slot:null};
  const decision=(reason,extra={})=>status(reason,{...slotInfo,...extra});
  if(!Number.isSafeInteger(scheduled)||scheduled>now||!due(slot,now))return decision('outside_recovery_slot');
  if(running||slot<=lastSlot)return decision('local_hold',{guard_type:running?'inflight':'slot'});
  if(now-lastAttempt<GUARD_MS)return decision('local_hold',{guard_type:'local',...timing(now-lastAttempt)});
  const token=env?.GITHUB_ACTIONS_TOKEN;
  if(typeof token!=='string'||!token.trim())return decision('secret_missing');
  running=true;
  try{
   const h=headers(token);
   let eligible;
   for(let i=0;i<2;i++){
    const checkedAt=clock();
    const d=await inspect(fetcher,h,checkedAt);
    if(d.reason!=='eligible')return {...slotInfo,checked_at_ms:checkedAt,inspection:i+1,...d};
    eligible={checked_at_ms:checkedAt,inspection:i+1,guard_type:d.guard_type,elapsed_ms:d.elapsed_ms,guard_ms:d.guard_ms,margin_ms:d.margin_ms};
   }
   const at=clock();
   if(!due(slot,at))return decision('local_hold',{guard_type:'slot_deadline'});
   if(at-lastAttempt<GUARD_MS)return decision('local_hold',{guard_type:'local',...timing(at-lastAttempt)});
   lastSlot=slot;lastAttempt=at;
   const r=await request(fetcher,ROOT+'/workflows/publish.yml/dispatches',{method:'POST',headers:{...h,'Content-Type':'application/json'},body:JSON.stringify({ref:'main'})},8000);
   return decision(r.code===200||r.code===204?'dispatch_requested':'dispatch_unconfirmed',{...eligible,dispatch_at_ms:at,...(r.code===200||r.code===204?{}:r)});
  }finally{running=false}
 };
}
const recover=createScheduler();
export default {
 async scheduled(controller,env){
  // A mismatched schedule is not authorized to dispatch during migration.
  if(controller.cron!==ROTATION_CRON){console.log('Nexus watchdog: '+JSON.stringify(status('schedule_mismatch')));return}
  console.log('Nexus watchdog: '+JSON.stringify(await recover(env,controller.scheduledTime)));
 },
 async fetch(){return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}})}
};
