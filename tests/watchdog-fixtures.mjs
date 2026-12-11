import {createScheduler,default as worker,ROTATION_ANCHOR,ROTATION_MS,GUARD_MS,isRotationSlot,ROTATION_CRON} from '../ops/cloudflare/nexus-publish-watchdog.mjs';
const SLOT=Date.parse('2026-12-08T19:18:00Z'),NOW=SLOT+7000;
const old={id:47899952836,run_attempt:1,workflow_id:422950649,head_branch:'main',head_sha:'71192058f3264fec41a927af5f426c381b1ea744',event:'workflow_dispatch',status:'queued',conclusion:null,created_at:'2026-12-07T19:18:09Z',updated_at:'2026-12-07T19:18:09Z'};
const success={...old,id:999,status:'completed',conclusion:'success',created_at:'2026-12-08T17:52:20Z',updated_at:'2026-12-08T17:53:04Z'};
const json=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}});
const expect=(a,b)=>{if(a!==b)throw Error('Expected '+b+' got '+a)};
export async function exercise(){
 for(const [mode,expected] of [['normal','dispatch_requested'],['offset','dispatch_requested'],['future','outside_recovery_slot'],['seconds','outside_recovery_slot'],['invalid_slot','outside_recovery_slot'],['recent','recent_public_snapshot'],['bad_snapshot','snapshot_unknown'],['redirect','snapshot_unknown'],['bad_json','snapshot_unknown'],['unknown_history','history_unknown'],['active','publisher_active'],['changed','history_changed'],['job','incident_unverified'],['incident_changed','incident_unverified'],['no_success','publisher_active'],['cooldown','publisher_cooldown'],['permission','history_unknown'],['rate','history_unknown'],['dispatch_redirect','dispatch_unconfirmed'],['dispatch_timeout','dispatch_unconfirmed'],['recheck','recent_public_snapshot'],['no_secret','secret_missing'],['late','outside_recovery_slot'],['offslot','outside_recovery_slot'],['post_expiry','dispatch_requested'],['post_expiry_job','incident_unverified'],['post_expiry_changed','incident_unverified'],['post_expiry_no_success','publisher_active'],['post_expiry_unknown','publisher_active'],['post_expiry_late_job','incident_unverified'],['post_expiry_late_active','publisher_active'],['post_expiry_detail_error','incident_unverified'],['post_expiry_cancelled','dispatch_requested'],['post_expiry_attempt_changed','publisher_active']]){
 let posts=0,reads=0;
 const expiry=Date.parse('2026-12-10T05:00:00Z');
 const time=mode.startsWith('post_expiry')?SLOT+Math.ceil((expiry-SLOT)/ROTATION_MS)*ROTATION_MS:SLOT;
 const now=time+8000;
 const fixture=async req=>{
  expect(req.redirect,'manual');const u=new URL(req.url),p=u.pathname;
  if(u.hostname==='dotsthewarlock.github.io'){
   expect(req.headers.has('Authorization'),false);reads++;
   if(mode==='redirect')return new Response(null,{status:302,headers:{Location:'https://example.invalid'}});
   if(mode==='bad_json')return new Response('bad');
   return json({schema:mode==='bad_snapshot'?'wrong':'nexus-live-v2',generated_at:new Date(now-(mode==='recent'||mode==='recheck'&&reads===2?60000:3600000)).toISOString()});
  }
  expect(u.hostname,'api.github.com');expect(req.headers.get('Authorization'),'Bearer synthetic');
  if(req.method==='POST'){
   posts++;expect((await req.json()).ref,'main');
   if(mode==='dispatch_redirect')return new Response(null,{status:302});
   if(mode==='dispatch_timeout')throw new DOMException('fixture','TimeoutError');
   return new Response(null,{status:204});
  }
  if(p.endsWith('/jobs'))return json(mode==='job'||mode==='post_expiry_job'||mode==='post_expiry_late_job'&&reads===2?{total_count:1,jobs:[{}]}:{total_count:0,jobs:[]});
  if(p.endsWith('/'+old.id)){if(mode==='post_expiry_detail_error')return new Response(null,{status:403});return json(mode==='incident_changed'||mode==='post_expiry_changed'?{...old,updated_at:'2026-12-07T19:19:09Z'}:old);}
  if(mode==='permission')return new Response(null,{status:403});
  if(mode==='rate')return new Response(null,{status:429});
  if(mode==='unknown_history')return json({total_count:10,workflow_runs:[]});
  const s=u.searchParams.get('status'),r=mode==='active'||mode==='post_expiry_unknown'?{...old,id:123}:mode==='post_expiry_attempt_changed'?{...old,run_attempt:2}:old;
  if(mode==='post_expiry_late_active'&&reads===2&&s==='in_progress')return json({total_count:1,workflow_runs:[{...old,id:456,status:'in_progress'}]});
  const done=mode==='cooldown'?{...success,created_at:new Date(now-60000).toISOString(),updated_at:new Date(now-30000).toISOString()}:success;
  const rows=mode==='post_expiry_cancelled'?(s?[]:[done,{...old,status:'completed',conclusion:'cancelled'}]):s?s==='queued'?[mode==='changed'?{...r,updated_at:'2026-12-07T19:19:09Z'}:r]:[]:mode==='no_success'||mode==='post_expiry_no_success'?[r]:[done,r];
  return json({total_count:rows.length,workflow_runs:rows});
 };
 const run=createScheduler(),slot=mode==='offslot'?time-10*60000:mode==='offset'?time+7434:mode==='future'?time+9000:mode==='seconds'?time/1000:mode==='invalid_slot'?NaN:time;
 const clock=()=>mode==='late'?now+100000:now;
 const result=await run({GITHUB_ACTIONS_TOKEN:mode==='no_secret'?'':'synthetic'},slot,clock,fixture);
 expect(result.reason,expected);expect(posts,['normal','offset','dispatch_redirect','dispatch_timeout','post_expiry','post_expiry_cancelled'].includes(mode)?1:0);
 if(posts){expect((await run({GITHUB_ACTIONS_TOKEN:'synthetic'},slot,clock,fixture)).reason,'local_hold');expect(posts,1)}
 if(mode==='normal'||mode==='offset'||mode==='post_expiry'||mode==='post_expiry_cancelled'){expect(reads,2);expect((await run({GITHUB_ACTIONS_TOKEN:'synthetic'},time+1000,clock,fixture)).reason,'local_hold');expect(posts,1)}
 }
 await rotationExercise();
 expect((await worker.fetch()).status,404);
 console.log('PASS 34 isolated recovery scenarios, including post-expiry incident eligibility, cancellation, identity drift, missing proof, authorization failure and second-inspection revocation, recheck, bounded dispatch, runtime request construction, no public route');
}

async function rotationExercise(){
 expect(ROTATION_CRON,'*/3 * * * *');expect(ROTATION_MS,1260000);expect(GUARD_MS,1228000);
 const week=7*24*60*60000,first=ROTATION_ANCHOR-ROTATION_MS*100;
 let eligible=0,off=0,prior=null;const phases=new Set();
 for(let t=first;t<first+week;t+=180000){
  if(isRotationSlot(t)){eligible++;phases.add(new Date(t).getUTCMinutes());if(prior!==null)expect(t-prior,ROTATION_MS);prior=t}
  else{off++;let calls=0;const r=await createScheduler()({GITHUB_ACTIONS_TOKEN:'synthetic'},t+7000,()=>t+7000,async()=>{calls++;throw Error('off-slot network')});expect(r.reason,'outside_recovery_slot');expect(calls,0)}
 }
 expect(eligible,480);expect(off,2880);expect(phases.size,20);expect(isRotationSlot(first+week),true);
 function responses(now,age=7200000,completionAge=age-50000){
  let posts=0;
  const done={...success,created_at:new Date(now-age).toISOString(),updated_at:new Date(now-completionAge).toISOString()};
  const fetcher=async req=>{
   const u=new URL(req.url);
   if(u.hostname==='dotsthewarlock.github.io')return json({schema:'nexus-live-v2',generated_at:new Date(now-3600000).toISOString()});
   expect(u.hostname,'api.github.com');
   if(req.method==='POST'){posts++;return new Response(null,{status:204})}
   const s=u.searchParams.get('status'),rows=s?[]:[done];
   return json({total_count:rows.length,workflow_runs:rows});
  };return {fetcher,posts:()=>posts};
 }
 const env={GITHUB_ACTIONS_TOKEN:'synthetic'},now=SLOT+7000;
 for(const age of [1227000,1227999,1228000,1228001,1229000]){
  const x=responses(now,age),r=await createScheduler()(env,now,()=>now,x.fetcher);
  expect(r.reason,age<GUARD_MS?'publisher_cooldown':'dispatch_requested');
  expect(r.elapsed_ms,age);expect(r.margin_ms,age-GUARD_MS);expect(r.scheduled_slot_ms,SLOT);expect(x.posts(),age<GUARD_MS?0:1);
 }
 for(const completionAge of [479999,480000]){
  const x=responses(now,2000000,completionAge),r=await createScheduler()(env,now,()=>now,x.fetcher);
  expect(r.reason,completionAge<480000?'publisher_cooldown':'dispatch_requested');
  if(completionAge<480000){expect(r.guard_type,'completion');expect(r.margin_ms,-1)}
 }
 for(const age of [1227000,1227999,1228000,1228001,1229000]){
  const run=createScheduler(),second=SLOT+ROTATION_MS+7000,first=second-age;
  const a=responses(first);expect((await run(env,SLOT+7000,()=>first,a.fetcher)).reason,'dispatch_requested');
  const b=responses(second),r=await run(env,SLOT+ROTATION_MS+7000,()=>second,b.fetcher);
  expect(r.reason,age<GUARD_MS?'local_hold':'dispatch_requested');expect(b.posts(),age<GUARD_MS?0:1);
  if(age<GUARD_MS){expect(r.guard_type,'local');expect(r.margin_ms,age-GUARD_MS)}
 }
 // Concurrent invocation in a warm isolate, plus duplicate slot after dispatch.
 const run=createScheduler(),x=responses(now);let release;
 const block=new Promise(r=>release=r);let firstRead=true;
 const fetcher=async req=>{if(firstRead){firstRead=false;await block}return x.fetcher(req)};
 const pending=run(env,now,()=>now,fetcher);
 expect((await run(env,now,()=>now,fetcher)).reason,'local_hold');release();
 expect((await pending).reason,'dispatch_requested');expect((await run(env,now,()=>now,fetcher)).reason,'local_hold');expect(x.posts(),1);
 // Historical aggregate-derived synthetic timing envelope, no production payloads.
 // Old trace: 125 invocations, 62 off-slot, 31 dispatch, 30 cooldown
 // (29 boundary + 1 native), 1 recent snapshot, 1 local hold.
 // Rotation changes eligible slots: replay the observed offset envelope at the
 // new target instead of claiming literal dispatch equivalence.
 for(let lag=5000;lag<=8000;lag+=1000){
  const age=ROTATION_MS-lag,x=responses(now,age);
  const r=await createScheduler()(env,now,()=>now,x.fetcher);expect(r.reason,'dispatch_requested');expect(r.margin_ms,32000-lag);
 }
 const native=responses(now,981000);expect((await createScheduler()(env,now,()=>now,native.fetcher)).reason,'publisher_cooldown');expect(native.posts(),0);
 console.log('PASS 480 weekly slots / 2880 off-slot no-network decisions, 20 phases, 1ms creation/local/completion boundaries, concurrent duplicate prevention, observed offset envelope and native cooldown');
}
