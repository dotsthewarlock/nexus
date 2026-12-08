'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const w=await import('../ops/cloudflare/nexus-publish-watchdog.mjs');
 const now=Date.parse('2026-12-08T18:18:10Z'),slot=now-10000;
 const at=(m,n=now)=>new Date(n-m*60000).toISOString();
 const sha='71192058f3264fec41a927af5f426c381b1ea744';
 const env={GITHUB_ACTIONS_TOKEN:'TEST_SECRET_NOT_REAL'};
 const run=(over={})=>({id:100,run_attempt:1,workflow_id:422950649,head_branch:'main',head_sha:sha,event:'schedule',status:'completed',conclusion:'success',created_at:at(45),updated_at:at(44),...over});
 const old=run({id:w.EXCEPTION_ID,event:'workflow_dispatch',status:'queued',conclusion:null,created_at:'2026-12-07T19:18:09Z',updated_at:'2026-12-07T19:18:09Z'});
 const payload=(rs,total=rs.length)=>({total_count:total,workflow_runs:rs});
 const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
 function harness(o={}){
  const calls=[];
  const rs=o.runs??[run(),old];
  async function fake(url,opts){
   calls.push({url,opts});
   if(url.startsWith(w.SNAPSHOT_URL)){
    if(o.pageThrows)throw Error(env.GITHUB_ACTIONS_TOKEN);
    return response(o.snapshot??{schema:'nexus-live-v2',generated_at:at(25)},o.pageStatus??200);
   }
   if(url===w.PUBLISH_DISPATCH_URL){
    if(o.postThrows)throw Error(env.GITHUB_ACTIONS_TOKEN);
    return response(null,o.postStatus??204);
   }
   if(url.includes('/jobs?'))return response(o.jobs??{total_count:0,jobs:[]},o.jobsStatus??200);
   if(url.endsWith('/runs/'+w.EXCEPTION_ID))return response(o.direct??old,o.directStatus??200);
   if(url===w.PUBLISH_RUNS_URL)return response(o.history??payload(rs),o.historyStatus??200);
   if(url.startsWith(w.PUBLISH_RUNS_URL+'&status=')){
    const status=url.split('status=').at(-1);
    const list=o.filtered?.[status]??payload(rs.filter(r=>r.status===status));
    return response(list,o.filterStatus??200);
   }
   throw Error('Unexpected outbound URL');
  }
  return {fake,calls,posts:()=>calls.filter(c=>c.opts.method==='POST')};
 }
 let count=0;
 async function check(o,reason,{clock=now,scheduled=slot,secret=env,supervise=w.createSupervisor(),posts=0}={}){
  const h=harness(o),d=await supervise(secret,h.fake,clock,scheduled);
  assert.equal(d.reason,reason,JSON.stringify(d));
  assert.equal(h.posts().length,posts);
  assert.ok(!JSON.stringify(d).includes(env.GITHUB_ACTIONS_TOKEN));
  assert.ok(h.calls.every(c=>!c.url.includes(env.GITHUB_ACTIONS_TOKEN)&&c.opts.redirect==='error'));
  assert.ok(h.calls.filter(c=>c.url.startsWith(w.SNAPSHOT_URL)).every(c=>!c.opts.headers.Authorization));
  if(posts)assert.deepEqual(JSON.parse(h.posts()[0].opts.body),{ref:'main'});
  count++;return {h,d};
 }
 assert.equal(w.snapshotIsRecent({schema:'nexus-live-v2',generated_at:at(12)},now),true);
 assert.equal(w.snapshotIsRecent({schema:'nexus-live-v2',generated_at:at(12.01)},now),false);
 assert.equal(w.snapshotState({schema:'nexus-live-v2',generated_at:at(-3)},now),'unknown');
 assert.equal(w.eligibleSlot(slot,now),true);
 assert.equal(w.eligibleSlot(slot,slot+90000),true);
 assert.equal(w.eligibleSlot(slot,slot+90001),false);
 assert.equal(w.eligibleSlot(slot+600000,now+600000),false);
 assert.equal((await check({snapshot:{schema:'nexus-live-v2',generated_at:at(1)}},'recent_public_snapshot')).h.calls.length,1);
 await check({runs:[run()]},'dispatch_requested',{posts:1});
 const {d}=await check({},'dispatch_requested',{posts:1});assert.equal(d.incident_exception,true);
 await check({postStatus:200},'dispatch_requested',{posts:1});
 await check({runs:[run(),old],direct:{...old,status:'completed',conclusion:'cancelled'}},'incident_changed_or_unknown');
 await check({directStatus:404},'incident_changed_or_unknown');
 await check({jobs:{total_count:1,jobs:[{}]}},'publisher_active');
 await check({jobs:{total_count:1,jobs:[]}},'queue_jobs_unknown');
 await check({jobsStatus:403},'queue_jobs_unknown');
 await check({runs:[run(),{...old,updated_at:at(40)}]},'suspected_stranded');
 await check({runs:[run(),{...old,run_attempt:2}]},'suspected_stranded');
 await check({runs:[run(),{...old,head_sha:'a'.repeat(40)}]},'suspected_stranded');
 await check({runs:[{...run(),conclusion:'failure'},old]},'suspected_stranded');
 for(const status of ['queued','in_progress','waiting','pending','requested']){
  await check({runs:[run(),old,run({id:101,status,conclusion:null,created_at:at(10),updated_at:at(10)})]},'publisher_active');
 }
 for(const m of [29.99,30,31]){
  const r=run({id:101,status:'queued',conclusion:null,created_at:at(m),updated_at:at(m)});
  await check({runs:[run(),r]},m<30?'publisher_active':'suspected_stranded');
 }
 await check({runs:[run()],filtered:{queued:payload([old])}},'dispatch_requested',{posts:1});
 await check({runs:[run()],filtered:{queued:payload([run({id:103,status:'queued',conclusion:null})])}},'suspected_stranded');
 await check({filtered:{queued:payload([old],9)}},'active_history_unknown');
 await check({filtered:{queued:payload([{...old,updated_at:at(40)}])}},'history_changed');
 await check({runs:[run({status:'mystery'})]},'history_unknown');
 await check({runs:[run({head_branch:'other'})]},'history_unknown');
 await check({runs:[run({created_at:'bad'})]},'history_unknown');
 await check({runs:[run(),run()]},'history_unknown');
 await check({runs:[]},'history_unknown');
 await check({historyStatus:401},'history_unknown');
 await check({filterStatus:429},'active_history_unknown');
 await check({pageStatus:503},'snapshot_unknown');
 await check({pageThrows:true},'snapshot_unknown');
 await check({snapshot:{schema:'nexus-live-v2',generated_at:'bad'}},'snapshot_unknown');
 assert.equal((await check({},'secret_missing',{secret:{}})).h.calls.length,0);
 await check({runs:[run({created_at:at(19.99),updated_at:at(19)}),old]},'publisher_cooldown');
 await check({runs:[run({created_at:at(20),updated_at:at(19)}),old]},'dispatch_requested',{posts:1});
 await check({runs:[run({updated_at:at(7.99)}),old]},'publisher_cooldown');
 await check({},'recovery_slot_hold',{scheduled:slot-600000});
 await check({},'recovery_slot_hold',{clock:now+90000});
 await check({},'suspected_stranded',{clock:w.EXPIRES,scheduled:w.EXPIRES});
 await check({runs:[run(),{...old,status:'completed',conclusion:'cancelled'}]},'dispatch_requested',{posts:1});
 for(const postStatus of [401,403,409,429,500])await check({postStatus},'dispatch_unconfirmed',{posts:1});
 await check({postThrows:true},'dispatch_unconfirmed',{posts:1});
 const supervisor=w.createSupervisor(),a=harness({postThrows:true}),b=harness();
 const outcomes=await Promise.all([supervisor(env,a.fake,now,slot),supervisor(env,b.fake,now,slot)]);
 assert.equal(a.posts().length+b.posts().length,1);
 assert.ok(outcomes.some(x=>x.reason==='local_busy'));
 await check({},'local_cooldown',{supervise:supervisor});
 // A second inspection must catch a newly visible active publisher.
 const fresh=harness(),blocked=harness({runs:[run(),old,run({id:777,status:'in_progress',conclusion:null,created_at:at(1),updated_at:at(1)})]});
 let snapshots=0;
 const changed=(url,opts)=>{if(url.startsWith(w.SNAPSHOT_URL))snapshots++;return (snapshots===1?fresh:blocked).fake(url,opts);};
 assert.equal((await w.createSupervisor()(env,changed,now,slot)).reason,'publisher_active');
 assert.equal(fresh.posts().length+blocked.posts().length,0);
 assert.equal((await w.default.fetch()).status,404);
 const pub=fs.readFileSync('.github/workflows/publish.yml','utf8');
 assert.match(pub,/workflow_dispatch:/);assert.match(pub,/concurrency:\s*\n\s*group: pages/);
 assert.doesNotMatch(pub,/GITHUB_ACTIONS_TOKEN/);
 assert.doesNotMatch(fs.readFileSync('index.html','utf8'),/GITHUB_ACTIONS_TOKEN/);
 console.log('Watchdog synthetic policy: '+count+' decision scenarios plus concurrency, recheck, identity and privacy assertions passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
