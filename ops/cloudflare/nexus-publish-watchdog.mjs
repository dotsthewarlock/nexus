// Sole recovery executor. No provider access or externally callable dispatch.
const ROOT='https://api.github.com/repos/dotsthewarlock/nexus/actions';
const RUNS=ROOT+'/workflows/publish.yml/runs?branch=main&per_page=8';
const SNAPSHOT='https://dotsthewarlock.github.io/nexus/data/live.json';
const ACTIVE=['queued','in_progress','waiting','pending','requested'];
const TERMINAL=['success','failure','cancelled','skipped','neutral','timed_out','action_required','stale','startup_failure'];
const MIN=60000;
const date=s=>typeof s==='string'?Date.parse(s):NaN;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const status=(reason,extra={})=>({reason,...extra});
// Non-secret binding is the exact repository policy.json.
const minute=at=>Math.floor(at/MIN)*MIN;
export const isPhaseSlot=(slot,target)=>Number.isSafeInteger(slot)&&slot>=0&&slot%MIN===0&&(slot/MIN)%target===0;
export function readPolicy(value){
 let p;try{p=typeof value==='string'?JSON.parse(value):null}catch{return null}
 const c=p?.collection,w=p?.watchdog,d=p?.phase_discovery;
 const int=(n,lo,hi)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;
 if(p?.schema!=='nexus-collection-policy-v1'||![c?.minimum_minutes,c?.target_minutes,c?.overdue_minutes].every(n=>int(n,5,60))||
    c.minimum_minutes>c.target_minutes||c.target_minutes>c.overdue_minutes||typeof w?.enabled!=='boolean'||
    !int(w.check_minutes,1,60)||60%w.check_minutes||w.check_minutes>c.minimum_minutes||
    typeof d?.enabled!=='boolean'||typeof d.stop_latched!=='boolean'||![7,14].includes(d.trial_days))return null;
 let start=null,end=null;
 if(d.enabled){
  const names=['cbp','cbsa','dwt','ontario511','ontario511_alerts','ontario511_road_conditions','ontario511_construction','cbsa_hours'];
  const limits=d.rolling_attempt_limits,s=p.sources;
  const gcd=(a,b)=>b?gcd(b,a%b):a;
  const utc=v=>typeof v==='string'&&v.endsWith('Z')?date(v):NaN;
  start=utc(d.trial_start);const since=utc(d.ledger_since);
  if(!w.enabled||w.check_minutes!==1||gcd(c.target_minutes,60)!==1||c.target_minutes<=c.minimum_minutes||
     !Number.isFinite(start)||!Number.isFinite(since)||start-since<(1440+6)*MIN||
     !limits||Object.keys(limits).length!==names.length||!s||Object.keys(s).length!==names.length||
     names.some(k=>!int(s[k]?.cache_minutes,1,1440)||!int(s[k]?.max_attempts_per_collection,1,k==='cbsa'?2:1)||
       !int(limits[k],0,Math.min(Math.ceil(1440/c.target_minutes)+1,Math.ceil(1440/s[k].cache_minutes)+1)*s[k].max_attempts_per_collection)))return null;
  end=start+d.trial_days*1440*MIN;
 }else if(d.rolling_attempt_limits!==null||d.ledger_since!==null||d.trial_start!==null||d.stop_latched)return null;
 return {enabled:w.enabled,minimum:c.minimum_minutes*MIN,overdue:c.overdue_minutes*MIN,target:c.target_minutes,
         phase:d.enabled,stop:d.stop_latched,start,end,
         cron:w.check_minutes===1?'* * * * *':'*/'+w.check_minutes+' * * * *'};
}
function headers(token){return {Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Nexus-Watchdog/3',Authorization:'Bearer '+token}}
const IDENTITY_KEYS=['id','run_attempt','status','conclusion','event','created_at','updated_at','head_sha','head_branch','workflow_id'];
function normalizeRun(r,now){
 if(!positive(r?.id)||!positive(r.run_attempt)||r.workflow_id!==422950649||r.head_branch!=='main'||!/^[a-f0-9]{40}$/.test(r.head_sha??''))return null;
 const created=date(r.created_at),updated=date(r.updated_at),active=ACTIVE.includes(r.status);
 if(!Number.isFinite(created)||!Number.isFinite(updated)||created>updated||updated>now+2*MIN||!(active?r.conclusion===null:r.status==='completed'&&TERMINAL.includes(r.conclusion)))return null;
 return {raw:r,created,updated,active};
}
function sameRun(a,b){for(const k of IDENTITY_KEYS)if(a[k]!==b[k])return false;return true}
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
// A later successful publisher must actually have collected and deployed.
async function completedCollection(fetcher,h,v,now){
 const j=await request(fetcher,ROOT+'/runs/'+v.raw.id+'/attempts/'+v.raw.run_attempt+'/jobs?per_page=100',{headers:h,cache:'no-store'});
 const rows=j.data?.jobs;
 if(j.error||!Array.isArray(rows)||j.data.total_count!==rows.length||rows.length!==1)return false;
 const job=rows[0],steps=job.steps;
 return job.run_id===v.raw.id&&job.run_attempt===v.raw.run_attempt&&job.head_sha===v.raw.head_sha&&job.name==='publish'&&job.status==='completed'&&job.conclusion==='success'&&Array.isArray(steps)&&
  ['Collect official data','Deploy Pages'].every(name=>steps.some(s=>s.name===name&&s.status==='completed'&&s.conclusion==='success'&&Number.isFinite(date(s.completed_at))&&date(s.completed_at)<=now));
}
async function history(fetcher,h,now,policy,snapshotRun){
 const runs=new Map(),recent=[];
 for(let i=0;i<=ACTIVE.length;i++){
  const filter=i?ACTIVE[i-1]:'';
  const a=await request(fetcher,RUNS+(filter?'&status='+filter:''),{headers:h,cache:'no-store'});
  if(a.error)return status('history_unknown',a);
  const n=a.data?.total_count,rows=a.data?.workflow_runs;
  if(!Number.isSafeInteger(n)||n<0||!Array.isArray(rows)||rows.length!==Math.min(n,8)||(filter&&n!==rows.length)||(!i&&!rows.length))return status('history_unknown');
  const ids=new Set();
  for(const r of rows){
   if(ids.has(r?.id)||(filter&&r?.status!==filter))return status('history_unknown');
   const v=normalizeRun(r,now);if(!v)return status('history_unknown');
   ids.add(r.id);if(!i)recent.push(v);
   const prior=runs.get(r.id);
   if(prior&&!sameRun(prior.raw,r))return status('history_changed');
   runs.set(r.id,v);
  }
 }
 const active=[...runs.values()].filter(v=>v.active);
 // Never ignore a running job or ambiguous state. Bound API work.
 if(active.length>2)return status('active_history_review');
 for(const v of active){
  const r=v.raw;
  if(r.status!=='queued'||r.event!=='workflow_dispatch'||v.created!==v.updated||now-v.created<policy.overdue)
   return status('publisher_active',{run_id:r.id});
 }
 if(active.length){
  const newest=Math.max(...active.map(v=>v.created));
  let choices=recent.filter(v=>!v.active&&v.raw.conclusion==='success'&&v.created>newest&&v.updated<=now);
  if(snapshotRun&&!choices.some(v=>String(v.raw.id)===snapshotRun)){
   const a=await request(fetcher,ROOT+'/runs/'+snapshotRun,{headers:h,cache:'no-store'});
   const v=normalizeRun(a.data,now);
   if(!a.error&&v&&!v.active&&v.raw.conclusion==='success'&&v.created>newest&&v.updated<=now)choices.unshift(v);
  }
  choices.sort((a,b)=>(String(b.raw.id)===snapshotRun)-(String(a.raw.id)===snapshotRun)||b.created-a.created);
  let proven=false;
  for(const v of choices.slice(0,3))if(await completedCollection(fetcher,h,v,now)){proven=true;break}
  if(!proven)return status('stranded_unverified',{run_id:active[0].raw.id});
  for(const v of active){
   const r=v.raw;
   const a=await request(fetcher,ROOT+'/runs/'+r.id,{headers:h,cache:'no-store'});
   const j=await request(fetcher,ROOT+'/runs/'+r.id+'/attempts/'+r.run_attempt+'/jobs?per_page=1',{headers:h,cache:'no-store'});
   if(a.error||j.error||!normalizeRun(a.data,now)||!sameRun(r,a.data)||j.data?.total_count!==0||!Array.isArray(j.data.jobs)||j.data.jobs.length!==0)
    return status('stranded_unverified',{run_id:r.id});
  }
 }
 // Bounded retry suppression, not the collection timer. Release pushes do not reset it.
 const retry=recent.find(v=>!v.active&&v.raw.event==='workflow_dispatch'&&now-v.created<policy.minimum);
 if(retry)return status('dispatch_retry_guard',{run_id:retry.raw.id,remaining_ms:policy.minimum-(now-retry.created)});
 return status('eligible',{stranded_verified:active.length});
}
async function inspect(fetcher,h,now,policy,slot){
 const s=await request(fetcher,SNAPSHOT+'?watchdog='+Math.floor(now/MIN),{headers:{Accept:'application/json','Cache-Control':'no-cache'},cache:'no-store'});
 const at=date(s.data?.generated_at),valid=!s.error&&s.data?.schema==='nexus-live-v2'&&Number.isFinite(at)&&at<=now+2*MIN;
 const phase=policy.phase&&!policy.stop&&now>=policy.start&&now<policy.end&&isPhaseSlot(slot,policy.target);
 const threshold=phase?policy.minimum:policy.overdue;
 if(valid&&now-at<threshold)return status('recent_public_snapshot',{age_ms:now-at});
 const kind=phase&&valid&&now-at<policy.overdue?'rotation':'recovery';
 const id=s.data?.collection?.run_id;
 const d=await history(fetcher,h,now,policy,valid&&typeof id==='string'&&/^[1-9][0-9]{0,19}$/.test(id)?id:null);
 return {...d,dispatch_kind:kind,snapshot_state:valid?(now-at>=policy.overdue?'overdue':'rotation_due'):'unavailable'};
}
export function createScheduler(){
 let running=false,lastSlot=-Infinity,lastAttempt=-Infinity;
 return async function recover(env,scheduled,clock=Date.now,fetcher=fetch){
  const policy=readPolicy(env?.NEXUS_POLICY),now=clock(),slot=minute(scheduled);
  const info={scheduled_slot_ms:Number.isFinite(slot)?slot:null};
  const decision=(reason,extra={})=>status(reason,{...info,...extra});
  if(!policy)return decision('policy_invalid');
  if(!policy.enabled)return decision('watchdog_disabled');
  if(policy.phase&&policy.stop)return decision('phase_stop_latched');
  if(!Number.isSafeInteger(scheduled)||scheduled>now||now-scheduled>90000)return decision('stale_schedule');
  if(running||slot<=lastSlot||now-lastAttempt<policy.minimum)return decision('local_hold');
  const token=env?.GITHUB_ACTIONS_TOKEN;
  if(typeof token!=='string'||!token.trim())return decision('secret_missing');
  running=true;
  try{
   const h=headers(token);let proof;
   for(let i=0;i<2;i++){
    const checkedAt=clock(),d=await inspect(fetcher,h,checkedAt,policy,slot);
    if(d.reason!=='eligible')return {...info,inspection:i+1,...d};
    proof=d;
   }
   const at=clock();
   if(at-scheduled>90000||at-lastAttempt<policy.minimum)return decision('local_hold');
   lastSlot=slot;lastAttempt=at;
   const body={ref:'main'};
   if(policy.phase)body.inputs={phase_request:proof.dispatch_kind,phase_slot:proof.dispatch_kind==='rotation'?String(slot):''};
   const r=await request(fetcher,ROOT+'/workflows/publish.yml/dispatches',{method:'POST',headers:{...h,'Content-Type':'application/json'},body:JSON.stringify(body)},8000);
   return decision(r.code===200||r.code===204?'dispatch_requested':'dispatch_unconfirmed',{inspection:2,stranded_verified:proof.stranded_verified,snapshot_state:proof.snapshot_state,dispatch_kind:proof.dispatch_kind,dispatch_at_ms:at,...(r.code===200||r.code===204?{}:r)});
  }finally{running=false}
 };
}
const recover=createScheduler();
export default {
 async scheduled(controller,env){
  const p=readPolicy(env?.NEXUS_POLICY);
  if(p?.enabled&&controller.cron!==p.cron){console.log('Nexus watchdog: '+JSON.stringify(status('schedule_mismatch')));return}
  console.log('Nexus watchdog: '+JSON.stringify(await recover(env,controller.scheduledTime)));
 },
 async fetch(){return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}})}
};
