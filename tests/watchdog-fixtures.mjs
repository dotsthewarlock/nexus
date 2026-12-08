import {createScheduler,default as worker} from '../ops/cloudflare/nexus-publish-watchdog.mjs';
const SLOT=Date.parse('2026-12-08T19:18:00Z'),NOW=SLOT+7000;
const old={id:47899952836,run_attempt:1,workflow_id:422950649,head_branch:'main',head_sha:'71192058f3264fec41a927af5f426c381b1ea744',event:'workflow_dispatch',status:'queued',conclusion:null,created_at:'2026-12-07T19:18:09Z',updated_at:'2026-12-07T19:18:09Z'};
const success={...old,id:999,status:'completed',conclusion:'success',created_at:'2026-12-08T17:52:20Z',updated_at:'2026-12-08T17:53:04Z'};
const json=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}});
const expect=(a,b)=>{if(a!==b)throw Error('Expected '+b+' got '+a)};
export async function exercise(){
 for(const [mode,expected] of [['normal','dispatch_requested'],['offset','dispatch_requested'],['future','outside_recovery_slot'],['seconds','outside_recovery_slot'],['invalid_slot','outside_recovery_slot'],['recent','recent_public_snapshot'],['bad_snapshot','snapshot_unknown'],['redirect','snapshot_unknown'],['bad_json','snapshot_unknown'],['unknown_history','history_unknown'],['active','publisher_active'],['changed','history_changed'],['job','incident_unverified'],['incident_changed','incident_unverified'],['no_success','publisher_active'],['cooldown','publisher_cooldown'],['permission','history_unknown'],['rate','history_unknown'],['dispatch_redirect','dispatch_unconfirmed'],['dispatch_timeout','dispatch_unconfirmed'],['recheck','recent_public_snapshot'],['no_secret','secret_missing'],['late','outside_recovery_slot'],['offslot','outside_recovery_slot'],['expired','publisher_active']]){
 let posts=0,reads=0;
 const time=mode==='expired'?Date.parse('2026-12-10T05:18:00Z'):SLOT;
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
  if(p.endsWith('/jobs'))return json(mode==='job'?{total_count:1,jobs:[{}]}:{total_count:0,jobs:[]});
  if(p.endsWith('/'+old.id))return json(mode==='incident_changed'?{...old,updated_at:'2026-12-07T19:19:09Z'}:old);
  if(mode==='permission')return new Response(null,{status:403});
  if(mode==='rate')return new Response(null,{status:429});
  if(mode==='unknown_history')return json({total_count:10,workflow_runs:[]});
  const s=u.searchParams.get('status'),r=mode==='active'?{...old,id:123}:old;
  const done=mode==='cooldown'?{...success,created_at:new Date(now-60000).toISOString(),updated_at:new Date(now-30000).toISOString()}:success;
  const rows=s?s==='queued'?[mode==='changed'?{...r,updated_at:'2026-12-07T19:19:09Z'}:r]:[]:mode==='no_success'?[r]:[done,r];
  return json({total_count:rows.length,workflow_runs:rows});
 };
 const run=createScheduler(),slot=mode==='offslot'?time-10*60000:mode==='offset'?time+7434:mode==='future'?time+9000:mode==='seconds'?time/1000:mode==='invalid_slot'?NaN:time;
 const clock=()=>mode==='late'?now+100000:now;
 const result=await run({GITHUB_ACTIONS_TOKEN:mode==='no_secret'?'':'synthetic'},slot,clock,fixture);
 expect(result.reason,expected);expect(posts,['normal','offset','dispatch_redirect','dispatch_timeout'].includes(mode)?1:0);
 if(posts){expect((await run({GITHUB_ACTIONS_TOKEN:'synthetic'},slot,clock,fixture)).reason,'local_hold');expect(posts,1)}
 if(mode==='normal'||mode==='offset'){expect(reads,2);expect((await run({GITHUB_ACTIONS_TOKEN:'synthetic'},time+1000,clock,fixture)).reason,'local_hold');expect(posts,1)}
 }
 expect((await worker.fetch()).status,404);
 console.log('PASS 25 isolated recovery scenarios, recheck, bounded dispatch, runtime request construction, no public route');
}
