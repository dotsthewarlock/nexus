// Sole recovery executor. No provider access or externally callable dispatch.
const ROOT='https://api.github.com/repos/dotsthewarlock/nexus/actions';
const RUNS=ROOT+'/workflows/publish.yml/runs?branch=main&per_page=8';
const SNAPSHOT='https://dotsthewarlock.github.io/nexus/data/live.json';
const ACTIVE=['queued','in_progress','waiting','pending','requested'];
const TERMINAL=['success','failure','cancelled','skipped','neutral','timed_out','action_required','stale','startup_failure'];
const MIN=60000, INCIDENT=47899952836, EXPIRES=Date.parse('2026-12-10T05:00:00Z');
const incidentTime='2026-12-07T19:18:09Z';
const incidentSha='71192058f3264fec41a927af5f426c381b1ea744';
const date=s=>typeof s==='string'?Date.parse(s):NaN;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const status=(reason,extra={})=>({reason,...extra});
// ScheduledController supplies epoch milliseconds, not necessarily minute-aligned.
const minute=at=>Math.floor(at/MIN)*MIN;
const due=(slot,now)=>Number.isFinite(slot)&&[18,38,58].includes(new Date(slot).getUTCMinutes())&&now>=slot&&now-slot<=90000;
function headers(token){return {Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Nexus-Watchdog/3',Authorization:'Bearer '+token}}
function validRun(r,now){
 return positive(r?.id)&&positive(r.run_attempt)&&r.workflow_id===422950649&&r.head_branch==='main'&&/^[a-f0-9]{40}$/.test(r.head_sha??'')&&Number.isFinite(date(r.created_at))&&date(r.created_at)<=date(r.updated_at)&&date(r.updated_at)<=now+2*MIN&&
 (ACTIVE.includes(r.status)?r.conclusion===null:r.status==='completed'&&TERMINAL.includes(r.conclusion));
}
function sameRun(a,b){return ['id','run_attempt','status','conclusion','event','created_at','updated_at','head_sha','head_branch','workflow_id'].every(k=>a[k]===b[k])}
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
 const runs=new Map();let recent=[];
 for(const filter of ['',...ACTIVE]){
  const a=await request(fetcher,RUNS+(filter?'&status='+filter:''),{headers:h,cache:'no-store'});
  if(a.error)return status('history_unknown',a);
  const n=a.data?.total_count,rows=a.data?.workflow_runs;
  if(!Number.isSafeInteger(n)||n<0||!Array.isArray(rows)||rows.length!==Math.min(n,8)||new Set(rows.map(r=>r?.id)).size!==rows.length||rows.some(r=>!validRun(r,now))||filter&&(n!==rows.length||rows.some(r=>r.status!==filter)))return status('history_unknown');
  if(!filter)recent=rows;
  for(const r of rows){if(runs.has(r.id)&&!sameRun(runs.get(r.id),r))return status('history_changed');runs.set(r.id,r)}
 }
 if(!recent.length)return status('history_unknown');
 for(const r of runs.values()){
  if(!ACTIVE.includes(r.status))continue;
  if(!incident(r)||now>=EXPIRES||!recent.some(x=>x.status==='completed'&&x.conclusion==='success'&&date(x.created_at)>date(r.created_at)&&date(x.updated_at)<=now))return status('publisher_active',{run_id:r.id});
  const a=await request(fetcher,ROOT+'/runs/'+INCIDENT,{headers:h,cache:'no-store'});
  const j=await request(fetcher,ROOT+'/runs/'+INCIDENT+'/attempts/1/jobs?per_page=1',{headers:h,cache:'no-store'});
  if(a.error||j.error||!validRun(a.data,now)||!sameRun(r,a.data)||j.data?.total_count!==0||!Array.isArray(j.data.jobs)||j.data.jobs.length!==0)return status('incident_unverified',{run_id:r.id});
 }
 if(recent.some(r=>now-date(r.created_at)<20*MIN||r.status==='completed'&&now-date(r.updated_at)<8*MIN))return status('publisher_cooldown');
 return status('eligible');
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
  if(!Number.isFinite(scheduled)||scheduled>now||!due(slot,now))return status('outside_recovery_slot',{scheduled_minute:Number.isFinite(slot)?new Date(slot).getUTCMinutes():null});
  if(running||slot<=lastSlot||now-lastAttempt<20*MIN)return status('local_hold');
  const token=env?.GITHUB_ACTIONS_TOKEN;
  if(typeof token!=='string'||!token.trim())return status('secret_missing');
  running=true;
  try{
   const h=headers(token);
   for(let i=0;i<2;i++){
    const d=await inspect(fetcher,h,clock());
    if(d.reason!=='eligible')return d;
   }
   const at=clock();
   if(!due(slot,at)||at-lastAttempt<20*MIN)return status('local_hold');
   lastSlot=slot;lastAttempt=at;
   const r=await request(fetcher,ROOT+'/workflows/publish.yml/dispatches',{method:'POST',headers:{...h,'Content-Type':'application/json'},body:JSON.stringify({ref:'main'})},8000);
   return r.code===200||r.code===204?status('dispatch_requested'):status('dispatch_unconfirmed',r);
  }finally{running=false}
 };
}

// Temporary credential-context preflight: one existing off-slot, GETs only.
// No provider requests, no dispatch, no new route or trigger.
const PREFLIGHT_MINUTE=Date.parse('2026-12-08T19:48:00Z');
export async function credentialPreflight(env,clock=Date.now,fetcher=fetch){
 const token=env?.GITHUB_ACTIONS_TOKEN;if(typeof token!=='string'||!token.trim())return {reason:'secret_missing'};
 const safeNumber=n=>Number.isSafeInteger(n)?n:null;
 const safeDate=v=>Number.isFinite(date(v))?new Date(date(v)).toISOString():null;
 const safeRun=r=>({id:safeNumber(r?.id),attempt:safeNumber(r?.run_attempt),workflow:safeNumber(r?.workflow_id),branch:r?.head_branch==='main'?'main':'other',sha_ok:/^[a-f0-9]{40}$/.test(r?.head_sha??''),status:ACTIVE.includes(r?.status)||r?.status==='completed'?r.status:'other',conclusion:r?.conclusion===null?null:TERMINAL.includes(r?.conclusion)?r.conclusion:'other',created:safeDate(r?.created_at),updated:safeDate(r?.updated_at),valid:validRun(r,clock())});
 const trace=async req=>{
  const u=new URL(req.url);
  if(req.method!=='GET'||!(u.hostname==='api.github.com'&&u.pathname.startsWith('/repos/dotsthewarlock/nexus/actions/')||u.hostname==='dotsthewarlock.github.io'&&u.pathname==='/nexus/data/live.json'))throw Error('preflight read boundary');
  const response=await fetcher(req);let v;try{v=await response.clone().json()}catch{}
  const e={endpoint:u.hostname==='api.github.com'?(u.pathname.endsWith('/runs')?'runs':u.pathname.endsWith('/jobs')?'jobs':'incident'):'snapshot',filter:u.searchParams.get('status')??'recent',http:response.status,total:safeNumber(v?.total_count),total_type:typeof v?.total_count,rows_type:Array.isArray(v?.workflow_runs)?'array':typeof v?.workflow_runs,count:Array.isArray(v?.workflow_runs)?v.workflow_runs.length:Array.isArray(v?.jobs)?v.jobs.length:null};
  if(Array.isArray(v?.workflow_runs))e.rows=v.workflow_runs.slice(0,8).map(safeRun);
  else if(v?.id)e.run=safeRun(v);
  if(e.endpoint==='snapshot')e.generated_at=safeDate(v?.generated_at);
  console.log('Nexus credential preflight read: '+JSON.stringify(e));return response;
 };
 const h=headers(token),first=await inspect(trace,h,clock());
 const second=first.reason==='eligible'?await inspect(trace,h,clock()):null;
 return {first,second};
}

const recover=createScheduler();
export default {
 async scheduled(controller,env){const now=Date.now();if(minute(controller.scheduledTime)===PREFLIGHT_MINUTE&&now>=PREFLIGHT_MINUTE&&now-PREFLIGHT_MINUTE<=90000){console.log('Nexus credential preflight: '+JSON.stringify(await credentialPreflight(env)));return}console.log('Nexus watchdog: '+JSON.stringify(await recover(env,controller.scheduledTime)))},
 async fetch(){return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}})}
};
