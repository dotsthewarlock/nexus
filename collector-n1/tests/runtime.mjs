import worker,{NexusCollector} from '../worker.mjs';
import {Store} from '../storage.mjs';
import {claim,recover,finish,due} from '../state.mjs';
import {policy,keys} from '../policy.mjs';
import {legacy,TOKEN,REV} from './migration-fixture.mjs';
export {NexusCollector};
function check(ok,reason){if(!ok)throw Error(reason)}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
export class DisabledCollector extends NexusCollector{constructor(ctx,env){super(ctx,{...env,NEXUS_COLLECT_ENABLED:'false'})}}
export class StorageHarness{
 constructor(ctx){this.ctx=ctx}
 async fetch(){
  const a=new Store(this.ctx.storage),now=Date.now(),l=a.change(s=>claim(s,due(s,now,'fixture'),now,'schedule','fixture'));await this.ctx.storage.sync();
  const b=new Store(this.ctx.storage);check(b.read().lease.id===l.id,'persisted claim');b.change(s=>recover(s,l.deadline));await this.ctx.storage.sync();
  const c=new Store(this.ctx.storage);check(c.read().completed===l.deadline,'recovered clock');let rejected=false;try{c.change(s=>finish(s,l.id,{},l.deadline))}catch{rejected=true}check(rejected,'late completion fenced');
  check(c.read().snapshot===null,'no partial snapshot');check(c.archive(l.id,now,{diagnostics:{reason:'synthetic'}}),'SQLite archive');check(c.page(0,1).length===1,'archive readback');check(c.archive(l.id+1,now+31*86400000,{diagnostics:{reason:'synthetic'}}),'second archive');check(c.page(0,4).length===1&&c.page(0,4)[0].id===l.id+1,'30 day retention');check(!c.archive(l.id+2,now,{data:'x'.repeat(policy.maxSnapshot+policy.diagnosticBytes+1)}),'archive byte bound');check(c.read().snapshot===null,'archive cannot mutate current');return new Response('ok');
 }
}
function request(body,token=TOKEN,extra={}){return new Request('https://nexus.test/migration',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...extra},body:JSON.stringify(body)})}
async function ok(call,command){const r=await call(request(command));const data=await r.json();check(r.ok,'migration '+command.action+' status '+r.status);check(!r.headers.has('Access-Control-Allow-Origin'),'private control no CORS');return data}
async function activate(call,seed){const seeded=await ok(call,seed);check(seeded.mode==='seeded'&&seeded.drained&&seeded.alarm===null,'seeded no alarm');const repeat=await ok(call,seed);check(repeat.seed_digest===seeded.seed_digest,'seed idempotent');return await ok(call,{action:'activate',seed_digest:seeded.seed_digest,receipt_digest:seeded.receipt_digest})}
async function poll(fn,condition){for(let i=0;i<160;i++){const v=await fn();if(condition(v))return v;await wait(50)}throw Error('condition not reached')}
export default {async test(_controller,env){
 const call=req=>worker.fetch(req,env),page=()=>call(new Request('https://nexus.test/data/live.json')),s=()=>ok(call,{action:'status'});
 check((await call(request({action:'status'},'bad'))).status===404,'bad token');check((await call(request({action:'status'},TOKEN,{Origin:'null'}))).status===404,'no browser control');check((await page()).status===503,'uninitialized unavailable');check((await s()).mode==='uninitialized','uninitialized no active');
 const {seed}=await legacy(Date.now());const seeded=await ok(call,seed);check(seeded.mode==='seeded'&&seeded.drained&&seeded.alarm===null,'seed disabled despite hard enabled');const cached=await page();check(cached.ok&&cached.headers.get('X-Nexus-Refresh')==='disabled','disabled serves seed');check((await cached.json()).generated_at===seed.snapshot.generated_at,'unchanged provenance');
 const bad={...seed,snapshot_digest:'0'.repeat(64)};check((await call(request(bad))).status===400,'wrong digest');
 check((await ok(call,seed)).seed_digest===seeded.seed_digest,'idempotent seed');const active=await ok(call,{action:'activate',seed_digest:seeded.seed_digest,receipt_digest:seeded.receipt_digest});check(active.mode==='active'&&active.alarm!==null,'activated scheduled');
 // No page demand after activation: authenticated status only, until alarm commits.
 const complete=await poll(s,v=>v.sequence===1&&v.snapshot_at!==seed.snapshot.generated_at&&!v.in_flight&&!v.lease);check(complete.mode==='active','unattended collection');
 const all=await Promise.all(Array.from({length:16},page)),snapshots=await Promise.all(all.map(r=>r.json()));const snapshot=snapshots[0];check(snapshot.collection.trigger==='schedule','real unattended alarm');check(snapshot.sources.cbp.status==='ok'&&snapshot.sources.cbsa.status==='ok','actual adapter outputs');check(snapshots.every(r=>r.collection.run_id===snapshot.collection.run_id),'shared current snapshot');
 const h=await call(new Request('https://nexus.test/evidence?limit=4')),data=await h.json();check(data.entries.length===1&&data.entries[0].diagnostics.attempts.length===8,'one archive and exact attempts');
 const capture=await (await call(new Request('https://nexus.test/data/capture-history.json?limit=4'))).json();check(capture.entries.length===1&&capture.entries[0].publication===null&&capture.entries[0].collection.run_id===snapshot.collection.run_id,'compatible capture projection');
 const stopped=await ok(call,{action:'stop'});check(stopped.drained&&stopped.mode==='stopped','stop idle');check((await call(request({action:'activate',seed_digest:seeded.seed_digest,receipt_digest:seeded.receipt_digest}))).status===409,'terminal stop cannot rearm');check((await page()).headers.get('X-Nexus-Refresh')==='disabled','stopped serves latest');const x=await ok(call,{action:'export'});check(x.snapshot.collection.run_id===snapshot.collection.run_id,'reverse exact snapshot');
 // Second isolated fixture object exercises stop DURING a real outstanding lease.
 const stub=env.NEXUS_COLLECTOR.get(env.NEXUS_COLLECTOR.idFromName('drain-fixture-only')),direct=req=>stub.fetch(req);
 const seed2=(await legacy(Date.now())).seed;await activate(direct,seed2);
 const busy=await poll(()=>ok(direct,{action:'status'}),v=>v.in_flight&&v.lease!==null);check(busy.sequence===1,'live outstanding lease');
 const stopping=await ok(direct,{action:'stop'});check(stopping.mode==='stopped','persistent stop');const drained=await poll(()=>ok(direct,{action:'status'}),v=>v.drained);check(drained.sequence===1&&drained.alarm===null,'drained no alarm');
 await wait(200);check((await ok(direct,{action:'status'})).sequence===1,'no further collection');
 const disabled=env.DISABLED.get(env.DISABLED.idFromName('disabled-fixture')),dcall=req=>disabled.fetch(req);
 const ds=await ok(dcall,(await legacy(Date.now())).seed);check(!ds.hard_enabled&&ds.mode==='seeded','actual disabled hard gate');check((await dcall(request({action:'activate',seed_digest:ds.seed_digest,receipt_digest:ds.receipt_digest}))).status===409,'hard gate blocks activation');await ok(dcall,{action:'stop'});const rev=await ok(dcall,{action:'export'});check(rev.status.drained&&!rev.status.hard_enabled,'reverse proof');
 const id=env.HARNESS.idFromName('crash'),result=await env.HARNESS.get(id).fetch('https://harness.test/');check(await result.text()==='ok','SQLite recovery harness');
 console.log('PASS pinned workerd SQLite: authenticated one-shot seed, hard gate, unattended alarm, shared data, terminal stop during live lease, reverse export, compatible evidence and recovery');
}};
