import worker,{NexusCollector as Collector} from '../worker.mjs';
import {Store} from '../storage.mjs';
import {claim,recover,finish,due} from '../state.mjs';
import {policy,keys,MIN} from '../policy.mjs';
import {configuration} from './lifecycle-fixture.mjs';
function check(ok,reason){if(!ok)throw Error(reason)}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
// Only the isolated hosted harness can switch its test environment.
export class NexusCollector extends Collector{
 constructor(ctx,env){super(ctx,{...env,NEXUS_STARTUP:JSON.stringify(configuration(Date.now()))})}
 async fetch(req){
  const u=new URL(req.url);
  if(u.pathname==='/fixture/disable'){this.env={...this.env,NEXUS_COLLECT_ENABLED:'false'};return this.tick()}
  if(u.pathname==='/fixture/reenable'){this.env={...this.env,NEXUS_COLLECT_ENABLED:'true'};return this.tick()}
  return super.fetch(req)
 }
}
export class DisabledCollector extends Collector{constructor(ctx,env){super(ctx,{...env,NEXUS_COLLECT_ENABLED:'false'})}}
export class InvalidCollector extends Collector{constructor(ctx,env){super(ctx,{...env,NEXUS_STARTUP:'{}'})}}
export class StorageHarness{
 constructor(ctx){this.ctx=ctx}
 async fetch(){
  const a=new Store(this.ctx.storage),now=Date.now(),l=a.change(s=>claim(s,due(s,now,'fixture'),now,'schedule','fixture'));await this.ctx.storage.sync();
  const b=new Store(this.ctx.storage);check(b.read().lease.id===l.id,'persisted claim');b.change(s=>recover(s,l.deadline));await this.ctx.storage.sync();
  const c=new Store(this.ctx.storage);check(c.read().completed===l.deadline,'recovered clock');let rejected=false;try{c.change(s=>finish(s,l.id,{},l.deadline))}catch{rejected=true}check(rejected,'late completion fenced');
  check(c.read().snapshot===null,'no partial snapshot');check(c.archive(l.id,now,{diagnostics:{reason:'synthetic'}}),'SQLite archive');check(c.page(0,1).length===1,'archive readback');check(c.archive(l.id+1,now+31*86400000,{diagnostics:{reason:'synthetic'}}),'second archive');check(c.page(0,4).length===1&&c.page(0,4)[0].id===l.id+1,'30 day retention');check(!c.archive(l.id+2,now,{data:'x'.repeat(policy.maxSnapshot+policy.diagnosticBytes+1)}),'archive byte bound');check(c.read().snapshot===null,'archive cannot mutate current');return new Response('ok');
 }
}
async function poll(fn,condition){for(let i=0;i<160;i++){const v=await fn();if(condition(v))return v;await wait(50)}throw Error('condition not reached')}
const url=p=>'https://nexus.test'+p;
const stat=async call=>(await call(new Request(url('/status')))).json();
const tick=call=>call(new Request(url('/internal/tick'),{method:'POST'}));
export default {async test(_controller,env){
 const call=req=>worker.fetch(req,env),page=()=>call(new Request(url('/data/live.json'))),s=()=>stat(call);
 check((await call(new Request(url('/migration'),{method:'POST'}))).status===404,'migration gone');
 check((await call(new Request(url('/internal/tick'),{method:'POST'}))).status===404,'internal tick fenced');
 check((await page()).status===503,'cold snapshot unavailable');check((await s()).mode==='awaiting_startup','no public bootstrap');
 await worker.scheduled({},env);
 const complete=await poll(s,v=>v.sequence===1&&v.snapshot_at&&!v.in_flight&&!v.lease);
 check(complete.mode==='active','unattended collection');check(complete.alarm!==null,'durable next alarm');
 const all=await Promise.all(Array.from({length:16},page)),snapshots=await Promise.all(all.map(r=>r.json()));const snapshot=snapshots[0];
 check(snapshot.collection.trigger==='schedule','real unattended alarm');check(snapshot.sources.cbp.status==='ok'&&snapshot.sources.cbsa.status==='ok','actual adapter outputs');check(snapshots.every(r=>r.collection.run_id===snapshot.collection.run_id),'shared current snapshot');
 const data=await (await call(new Request(url('/evidence?limit=4')))).json();check(data.entries.length===1&&data.entries[0].diagnostics.attempts.length===8,'one archive and exact attempts');
 const capture=await (await call(new Request(url('/data/capture-history.json?limit=4')))).json();check(capture.entries.length===1&&capture.entries[0].publication===null&&capture.entries[0].collection.run_id===snapshot.collection.run_id,'compatible capture projection');
 await worker.scheduled({},env);check((await s()).sequence===1,'repeated tick coalesced');
 const singleton=env.NEXUS_COLLECTOR.get(env.NEXUS_COLLECTOR.idFromName('shared-v1')),direct=req=>singleton.fetch(req);
 check((await direct(new Request(url('/fixture/disable')))).ok,'hard stop');const stopped=await poll(()=>stat(direct),v=>v.drained);
 check(stopped.mode==='stopped'&&stopped.alarm===null&&!stopped.hard_enabled,'idle stop drained');
 check((await page()).headers.get('X-Nexus-Refresh')==='disabled','stopped serves latest');
 check((await direct(new Request(url('/fixture/reenable')))).status===409,'terminal stop no rearm');
 const stub=env.NEXUS_COLLECTOR.get(env.NEXUS_COLLECTOR.idFromName('drain-fixture-only')),busyCall=req=>stub.fetch(req);
 check((await tick(busyCall)).ok,'second cold start');const busy=await poll(()=>stat(busyCall),v=>v.in_flight&&v.lease!==null);check(busy.sequence===1,'outstanding lease');
 check((await busyCall(new Request(url('/fixture/disable')))).ok,'stop during collection');const drained=await poll(()=>stat(busyCall),v=>v.drained);
 check(drained.sequence===1&&drained.alarm===null,'drain no alarm');await wait(200);check((await stat(busyCall)).sequence===1,'no further collection');
 for(const [binding,expected] of [[env.DISABLED,200],[env.INVALID,409]]){const st=binding.get(binding.idFromName('fixture')),dc=req=>st.fetch(req);check((await tick(dc)).status===expected,'disabled or invalid configuration');const v=await stat(dc);check(v.sequence===0&&v.alarm===null,'no collection or alarm')}
 const result=await env.HARNESS.get(env.HARNESS.idFromName('crash')).fetch('https://harness.test/');check(await result.text()==='ok','SQLite recovery harness');
 console.log('PASS pinned workerd SQLite: configuration cold start, internal-only bootstrap, unattended alarm, terminal stop/drain, exact public evidence and recovery');
}};
