import {createScheduler,readPolicy,isPhaseSlot,default as worker} from '../ops/cloudflare/nexus-publish-watchdog.mjs';
const MIN=60000,NOW=Date.parse('2026-12-10T18:00:50Z');
export const fixturePolicy=JSON.stringify({schema:'nexus-collection-policy-v1',collection:{minimum_minutes:6,target_minutes:11,overdue_minutes:12},watchdog:{enabled:true,check_minutes:1},phase_discovery:{enabled:false,rolling_attempt_limits:null,ledger_since:null,trial_start:null,trial_days:7,stop_latched:false}});
const old={id:47899952836,run_attempt:1,workflow_id:422950649,head_branch:'main',head_sha:'71192058f3264fec41a927af5f426c381b1ea744',event:'workflow_dispatch',status:'queued',conclusion:null,created_at:'2026-12-07T19:18:09Z',updated_at:'2026-12-07T19:18:09Z'};
const success={...old,id:999,status:'completed',conclusion:'success',created_at:new Date(NOW-80*MIN).toISOString(),updated_at:new Date(NOW-79*MIN).toISOString()};
const skip={...success,id:998,event:'push',conclusion:'skipped',created_at:new Date(NOW-2*MIN).toISOString(),updated_at:new Date(NOW-2*MIN).toISOString()};
const json=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}});
const expect=(a,b,mode='')=>{if(a!==b)throw Error(mode+': expected '+b+' got '+a)};
function completed(r,valid=true){return {total_count:1,jobs:[{name:'publish',run_id:r.id,run_attempt:r.run_attempt,head_sha:r.head_sha,status:'completed',conclusion:'success',steps:['Collect official data','Deploy Pages'].map(name=>({name,status:'completed',conclusion:valid?'success':'skipped',completed_at:r.updated_at}))}]}}
export async function exercise(raw=fixturePolicy){
 const p=JSON.parse(raw),env={GITHUB_ACTIONS_TOKEN:'synthetic',NEXUS_POLICY:raw};
 expect(readPolicy(raw).minimum,6*MIN);expect(readPolicy(raw).overdue,12*MIN);
 for(const [mode,expected] of [
 ['normal','dispatch_requested'],['skipped_push','dispatch_requested'],['recent','recent_public_snapshot'],
 ['boundary','dispatch_requested'],['unavailable','dispatch_requested'],['malformed_snapshot','dispatch_requested'],
 ['history_error','history_unknown'],['history_invalid','history_unknown'],['active','publisher_active'],
 ['new_queue','publisher_active'],['changed_queue','publisher_active'],['job','stranded_unverified'],
 ['detail_changed','stranded_unverified'],['no_success','stranded_unverified'],['skipped_success','stranded_unverified'],
 ['second_job','stranded_unverified'],['second_active','publisher_active'],['second_recent','recent_public_snapshot'],
 ['second_history','history_unknown'],['cross_page_changed','history_changed'],['permission','history_unknown'],
 ['retry','dispatch_retry_guard'],['timeout','dispatch_unconfirmed'],['redirect','dispatch_unconfirmed'],
 ['disabled','watchdog_disabled'],['invalid_policy','policy_invalid'],['future','stale_schedule'],
 ['late','stale_schedule'],['no_secret','secret_missing'],['cancelled','dispatch_requested'],
 ['unknown_old_identity','dispatch_requested'],['no_active','dispatch_requested']]){
  let calls=0,posts=0,reads=0;
  const record=mode==='unknown_old_identity'?{...old,id:1234}:mode==='active'?{...old,status:'in_progress'}:mode==='new_queue'?{...old,created_at:new Date(NOW-5*MIN).toISOString(),updated_at:new Date(NOW-5*MIN).toISOString()}:mode==='changed_queue'?{...old,updated_at:new Date(NOW-20*MIN).toISOString()}:old;
  const done=mode==='retry'?{...success,id:998,created_at:new Date(NOW-2*MIN).toISOString(),updated_at:new Date(NOW-MIN).toISOString()}:success;
  const fetcher=async req=>{
   calls++;expect(req.redirect,'manual',mode);const u=new URL(req.url),path=u.pathname;
   if(u.hostname==='dotsthewarlock.github.io'){
    reads++;expect(req.headers.has('Authorization'),false,mode);
    if(mode==='unavailable')return new Response(null,{status:503});
    const age=mode==='recent'||mode==='second_recent'&&reads===2?12*MIN-1:mode==='boundary'?12*MIN:60*MIN;
    return json({schema:mode==='malformed_snapshot'?'invalid':'nexus-live-v2',generated_at:new Date(NOW-age).toISOString(),collection:{run_id:String(done.id)}});
   }
   expect(u.hostname,'api.github.com',mode);expect(req.headers.get('Authorization'),'Bearer synthetic',mode);
   if(req.method==='POST'){
    posts++;expect((await req.json()).ref,'main',mode);
    if(mode==='timeout')throw new DOMException('fixture','TimeoutError');
    return new Response(null,{status:mode==='redirect'?302:204});
   }
   if(mode==='history_error'||mode==='second_history'&&reads===2)return new Response(null,{status:429});
   if(mode==='permission')return new Response(null,{status:403});
   if(path.endsWith('/jobs')){
    if(path.includes('/'+done.id+'/'))return json(completed(done,mode!=='skipped_success'));
    return json(mode==='job'||mode==='second_job'&&reads===2?{total_count:1,jobs:[{}]}:{total_count:0,jobs:[]});
   }
   if(path.endsWith('/'+record.id))return json(mode==='detail_changed'?{...record,updated_at:new Date(NOW-MIN).toISOString()}:record);
   if(path.endsWith('/'+done.id))return mode==='no_success'?new Response(null,{status:404}):json(done);
   if(mode==='history_invalid')return json({total_count:8,workflow_runs:[]});
   const s=u.searchParams.get('status');
   const queued=mode==='cancelled'?{...record,status:'completed',conclusion:'cancelled'}:record;
   let all=mode==='no_active'?[done]:mode==='no_success'?[queued]:mode==='skipped_push'?[skip,done,queued]:[done,queued];
   if(mode==='second_active'&&reads===2)all=[...all,{...old,id:5678,status:'in_progress'}];
   const rows=s?all.filter(x=>x.status===s):all;
   if(mode==='cross_page_changed'&&s==='queued')return json({total_count:1,workflow_runs:[{...record,updated_at:new Date(NOW-MIN).toISOString()}]});
   return json({total_count:rows.length,workflow_runs:rows});
  };
  const scheduler=createScheduler();
  const custom=mode==='disabled'?{...p,watchdog:{...p.watchdog,enabled:false}}:mode==='invalid_policy'?{...p,collection:{...p.collection,minimum_minutes:13}}:p;
  const res=await scheduler({...env,NEXUS_POLICY:JSON.stringify(custom),GITHUB_ACTIONS_TOKEN:mode==='no_secret'?'':'synthetic'},mode==='future'?NOW+1:mode==='late'?NOW-90001:NOW-1000,()=>NOW,fetcher);
  expect(res.reason,expected,mode);expect(posts,expected.startsWith('dispatch_requested')||expected==='dispatch_unconfirmed'?1:0,mode);
  if(['disabled','invalid_policy','future','late','no_secret'].includes(mode))expect(calls,0,mode);
  if(posts){expect((await scheduler(env,NOW-1000,()=>NOW,fetcher)).reason,'local_hold',mode);expect(posts,1,mode)}
  if(calls>50)throw Error('Subrequest ceiling '+mode+' '+calls);
 }
 // Different safe configuration requires no source change.
 const config={...p,collection:{...p.collection,minimum_minutes:7,target_minutes:11,overdue_minutes:13},watchdog:{...p.watchdog,check_minutes:2}};
 expect(readPolicy(JSON.stringify(config)).minimum,7*MIN);
 expect(readPolicy(JSON.stringify(config)).cron,'*/2 * * * *');
 expect((await worker.fetch()).status,404);
 console.log('PASS configurable timing, 12-minute exact boundary, skipped push, unavailable snapshot, generic stranded proof, second-inspection revocation, no-provider routing and bounded requests');
}

export async function phaseExercise(raw){
 const p=JSON.parse(raw);
 // Limits here are synthetic, not production authority or agency quotas.
 const sourceCache={cbp:9,cbsa:9,dwt:9,ontario511:10,ontario511_alerts:10,ontario511_road_conditions:30,ontario511_construction:60,cbsa_hours:1440};
 p.sources=Object.fromEntries(Object.entries(sourceCache).map(([k,cache_minutes])=>[k,{cache_minutes,max_attempts_per_collection:k==='cbsa'?2:1}]));
 const first=Math.ceil(Date.parse('2026-12-10T00:00:00Z')/(11*MIN))*11*MIN;
 p.phase_discovery={enabled:true,ledger_since:new Date(first-2*1440*MIN).toISOString(),trial_start:new Date(first).toISOString(),trial_days:7,stop_latched:false,
 rolling_attempt_limits:Object.fromEntries(Object.entries(p.sources).map(([k,v])=>[k,Math.min(132,Math.ceil(1440/v.cache_minutes)+1)*v.max_attempts_per_collection]))};
 const active=JSON.stringify(p),env={NEXUS_POLICY:active,GITHUB_ACTIONS_TOKEN:'synthetic'};
 if(!readPolicy(active)?.phase)throw Error('active synthetic policy rejected');
 let offsets=new Set(),slots=[];
 for(let t=first;t<first+7*1440*MIN;t+=MIN)if(isPhaseSlot(t,11)){slots.push(t);offsets.add(new Date(t).getUTCMinutes())}
 expect(slots.length,917);expect(offsets.size,60);
 for(let i=1;i<slots.length;i++)expect(slots[i]-slots[i-1],11*MIN);
 // Execute the real scheduler for a full day; publisher snapshot appears after
 // an admitted request, preserving actual clock and realistic runner latency.
 let last=first-10*MIN,requests=[],calls=0,now=first;
 const scheduler=createScheduler();
 const fetcher=async req=>{
  calls++;const u=new URL(req.url);
  if(u.hostname==='dotsthewarlock.github.io')return json({schema:'nexus-live-v2',generated_at:new Date(last).toISOString(),collection:{run_id:'999'}});
  if(u.hostname!=='api.github.com')throw Error('provider access');
  if(req.method==='POST'){
   const body=await req.json();expect(body.ref,'main');expect(body.inputs.phase_request,'rotation');
   const slot=Number(body.inputs.phase_slot);expect(isPhaseSlot(slot,11),true);
   requests.push(slot);last=now+20000;return new Response(null,{status:204});
  }
  const prior={...success,created_at:new Date(now-30*MIN).toISOString(),updated_at:new Date(now-29*MIN).toISOString()};
  const rows=u.searchParams.has('status')?[]:[prior];
  return json({total_count:rows.length,workflow_runs:rows});
 };
 for(let t=first;t<first+1440*MIN;t+=MIN){
  now=t+50000;const before=calls;
  const result=await scheduler(env,t+49000,()=>now,fetcher);
  if(isPhaseSlot(t,11))expect(result.reason,'dispatch_requested');
  else expect(['recent_public_snapshot','local_hold'].includes(result.reason),true);
  if(calls-before>50)throw Error('subrequest ceiling');
 }
 expect(requests.length,131);expect(new Set(requests.map(t=>new Date(t).getUTCMinutes())).size,60);
 // A missed slot is recovered on the first overdue check, not on the next rotation.
 const at=first+13*MIN,posts=[];
 const recover=async req=>{
  const u=new URL(req.url);
  if(u.hostname==='dotsthewarlock.github.io')return json({schema:'nexus-live-v2',generated_at:new Date(at-12*MIN).toISOString()});
  if(req.method==='POST'){posts.push(await req.json());return new Response(null,{status:204});}
  const rows=u.searchParams.has('status')?[]:[{...success,created_at:new Date(at-30*MIN).toISOString(),updated_at:new Date(at-29*MIN).toISOString()}];
  return json({total_count:rows.length,workflow_runs:rows});
 };
 const res=await createScheduler()(env,at,()=>at,recover);expect(res.reason,'dispatch_requested');expect(posts[0].inputs.phase_request,'recovery');expect(posts[0].inputs.phase_slot,'');
 let blocked=JSON.parse(active);blocked.phase_discovery.stop_latched=true;
 expect((await createScheduler()({...env,NEXUS_POLICY:JSON.stringify(blocked)},at,()=>at,async()=>{throw Error('latched network')})).reason,'phase_stop_latched');
 blocked.phase_discovery.stop_latched=false;blocked.phase_discovery.rolling_attempt_limits=null;
 expect(readPolicy(JSON.stringify(blocked)),null);
 console.log('PASS 917 continuous weekly slots, all 60 UTC minute offsets, 131 executed synthetic daily dispatches, overdue off-slot recovery, stop latch and unknown caps');
}
