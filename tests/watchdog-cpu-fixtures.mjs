// Synthetic matched fixtures; never perform external fetches.
import {createScheduler as candidate} from '../ops/cloudflare/nexus-publish-watchdog.mjs';
import {createScheduler as baseline} from '../ops/cloudflare/watchdog-cpu-baseline.mjs';
const slot=Date.parse('2026-12-08T19:18:00Z'),now=slot+8000;
const old={id:47899952836,run_attempt:1,workflow_id:422950649,head_branch:'main',head_sha:'71192058f3264fec41a927af5f426c381b1ea744',event:'workflow_dispatch',status:'queued',conclusion:null,created_at:'2026-12-07T19:18:09Z',updated_at:'2026-12-07T19:18:09Z'};
const done=(id,age=3600000)=>({...old,id,status:'completed',conclusion:'success',created_at:new Date(now-age).toISOString(),updated_at:new Date(now-age+45000).toISOString(),unused:{head_commit:{message:'Synthetic payload '.repeat(40)},repository:{description:'Synthetic repository'}}});
const normal=Array.from({length:7},(_,i)=>done(900+i,3600000+i*1800000));
const json=x=>JSON.stringify(x);
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
const env={GITHUB_ACTIONS_TOKEN:'synthetic'};
const modes=['incident','terminal','cooldown','recent','active','duplicate','changed','bad_date','bad_updated','future','wrong_status','too_many_active','bad_count','no_success','job','incident_changed','late_active','second_changed','second_failure','cooldown_late_error','completion'];
function fixture(mode){
 let calls=0,posts=0,inspections=0;
 const r=mode==='terminal'||['cooldown','cooldown_late_error','completion'].includes(mode)?null:old;
 let rows=r?[...normal,r]:[...normal,done(1000,20000000)];
 if(mode==='cooldown'||mode==='cooldown_late_error')rows=[done(1001,100000),...rows.slice(1)];
 if(mode==='completion')rows=[{...done(1001,1800000),updated_at:new Date(now-100000).toISOString()},...rows.slice(1)];
 if(mode==='active')rows=[...normal,{...old,id:555}];
 if(mode==='duplicate')rows=[...normal.slice(0,6),normal[0],old];
 if(mode==='bad_date')rows=[...normal.slice(0,6),{...normal[6],created_at:'not a date'},old];
 if(mode==='bad_updated')rows=[...normal.slice(0,6),{...normal[6],updated_at:'not a date'},old];
 if(mode==='future')rows=[...normal.slice(0,6),{...normal[6],updated_at:new Date(now+120001).toISOString()},old];
 if(mode==='no_success')rows=rows.map(x=>x.status==='completed'?{...x,conclusion:'failure'}:x);
 const snapshot=json({schema:'nexus-live-v2',generated_at:new Date(now-(mode==='recent'?60000:3600000)).toISOString(),synthetic:Array.from({length:30},()=>({lane:'synthetic',age:900}))});
 const pages={recent:json({total_count:mode==='bad_count'?9:rows.length,workflow_runs:mode==='bad_count'?rows.slice(0,7):rows}),empty:json({total_count:0,workflow_runs:[]}),active:json({total_count:1,workflow_runs:[mode==='changed'?{...old,updated_at:'2026-12-07T19:19:09Z'}:mode==='active'?{...old,id:555}:old]}),late:json({total_count:1,workflow_runs:[{...old,id:556,status:'in_progress'}]}),wrong:json({total_count:1,workflow_runs:[{...old,status:'pending'}]}),many:json({total_count:9,workflow_runs:Array.from({length:8},(_,i)=>({...old,id:2000+i}))}),incident:json(mode==='incident_changed'?{...old,updated_at:'2026-12-07T19:19:09Z'}:old),jobs:json(mode==='job'?{total_count:1,jobs:[{}]}:{total_count:0,jobs:[]})};
 const reply=body=>new Response(body,{headers:{'Content-Type':'application/json'}});
 return {counts:()=>({calls,posts,inspections}),fetcher:async req=>{
  calls++;const u=new URL(req.url);
  assert(req.redirect==='manual','redirect');
  if(u.hostname==='dotsthewarlock.github.io'){inspections++;assert(!req.headers.has('Authorization'),'snapshot token');return reply(snapshot)}
  assert(u.hostname==='api.github.com'&&req.headers.get('Authorization')==='Bearer synthetic','unexpected outbound');
  if(req.method==='POST'){posts++;assert((await req.json()).ref==='main','dispatch ref');return new Response(null,{status:204})}
  if(u.pathname.endsWith('/jobs'))return reply(pages.jobs);
  if(u.pathname.endsWith('/'+old.id))return reply(pages.incident);
  if(mode==='cooldown_late_error'&&u.searchParams.has('status')||mode==='second_failure'&&inspections===2)return new Response(null,{status:403});
  const status=u.searchParams.get('status');
  if(!status)return reply(pages.recent);
  if(status==='in_progress'&&(mode==='late_active'||mode==='second_changed'&&inspections===2))return reply(pages.late);
  if(status==='queued'){
   if(mode==='wrong_status')return reply(pages.wrong);
   if(mode==='too_many_active')return reply(pages.many);
   if(r)return reply(pages.active);
  }
  return reply(pages.empty);
 }};
}
async function invoke(make,mode){const f=fixture(mode);const decision=await make()(env,now,()=>now,f.fetcher);return {decision,...f.counts()}}
export async function parity(){
 for(const m of modes){
  const a=await invoke(baseline,m),b=await invoke(candidate,m);
  assert(a.posts===b.posts&&b.calls<=a.calls,m+' post/call regression '+json({a,b}));
  assert(b.posts===0||b.inspections===2,m+' missing inspection');
  if(m==='cooldown_late_error'){assert(a.decision.reason==='history_unknown'&&b.decision.reason==='publisher_cooldown',m+' permitted fail-closed early exit');}
  else assert(json(a.decision)===json(b.decision),m+' decision mismatch '+json({a,b}));
  console.log('PARITY '+m+' '+a.calls+' -> '+b.calls+' '+b.decision.reason);
 }
}
export async function workload(which,mode,count){
 const make=which==='baseline'?baseline:candidate;
 let calls=0,posts=0;
 for(let i=0;i<count;i++){const r=await invoke(make,mode);calls+=r.calls;posts+=r.posts}
 assert(posts===(mode==='incident'||mode==='terminal'?count:0),'unexpected dispatch count');
 console.log('WORKLOAD '+which+' '+mode+' '+count+' calls='+calls+' posts='+posts);
}
