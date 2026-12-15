import {DiscoveryStore,prepareResponse,trialConfig,phase,ACQUIRE,REVIEW,COMPACT_TTL,BODY_CAP,CHUNK,MIB,allocations} from '../source-discovery.mjs';
import worker,{NexusCollector as Collector} from '../worker.mjs';
import {Store} from '../storage.mjs';
import {CbpDiagnosticStore,prepareDiagnostic,CAP,BUDGET,ROWS,TTL} from '../cbp-diagnostics.mjs';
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
export class IntegratedCollector extends Collector{constructor(ctx,env){super(ctx,{...env,NEXUS_STARTUP:JSON.stringify(configuration(Date.now())),NEXUS_DISCOVERY_ENABLED:'true',NEXUS_DISCOVERY_TOKEN:'fixture_only_abcdefghijklmnopqrstuvwxyz_123456789',NEXUS_DISCOVERY_TRIAL:JSON.stringify({id:'d'.repeat(40),start:Date.now()-1000,sources:['cbp','cbsa','cbsa_hours']})})}}
export class DisabledCollector extends Collector{constructor(ctx,env){super(ctx,{...env,NEXUS_COLLECT_ENABLED:'false'})}}
export class InvalidCollector extends Collector{constructor(ctx,env){super(ctx,{...env,NEXUS_STARTUP:'{}'})}}
export class DiscoveryHarness{
 constructor(ctx){this.ctx=ctx}
 async fetch(){
 const now=Date.now(),start=now-1000,config={id:'b'.repeat(40),start,sources:['cbp','cbsa','dwt']},t=trialConfig(config),ds=new DiscoveryStore(this.ctx.storage);
 ds.initialize(config);ds.initialize(config);let refused=false;try{ds.initialize({...config,start:now})}catch{refused=true}check(refused,'immutable trial');
 check(phase(t,t.end)==='frozen'&&phase(t,t.expires)==='expired','absolute lifecycle');
 const fixture=(source,sequence,body,attempt=1)=>({source,sequence,attempt,revision:'a'.repeat(40),run:String(sequence),started:start,received:now,bytes:body.length,body,complete:true,http:200,transport:'ok',normalization:'ok',parser:'a'.repeat(40),headers:{age:'5','set-cookie':'private','etag':'fixture'}});
 const large=new Uint8Array(BODY_CAP).fill(97);large[0]=42;large[large.length-1]=43;
 const a=await prepareResponse(fixture('cbp',1,large),config,now);
 check((await ds.add(a,now)).reason==='complete','max body accepted');
 check(ds.usage('cbp').bytes===BODY_CAP,'binary exact accounting');
 check(ds.chunk('cbp',a.meta.hash,0,now).byteLength===CHUNK&&ds.chunk('cbp',a.meta.hash,7,now).byteLength===BODY_CAP-7*CHUNK,'bounded chunk read');
 const b=await prepareResponse(fixture('cbp',2,large),config,now);check((await ds.add(b,now)).status==='retained','distinct reference');check(ds.usage('cbp').bytes===BODY_CAP,'dedup exact');
 check((await ds.add(b,now)).status==='duplicate','idempotent reference');
 const s=await prepareResponse(fixture('ontario511',1,new Uint8Array([1])),config,now);check(s.meta.reason==='permission_omitted'&&!s.body,'permission gate');check((await ds.add(s,now)).status==='compact_only','permission metadata only');
 const secret=await prepareResponse(fixture('cbsa',1,new TextEncoder().encode('synthetic-token')),config,now,['synthetic-token']);check(secret.meta.reason==='sensitive_omitted'&&!secret.body,'sensitive omitted');await ds.add(secret,now);
 const malformed=await prepareResponse({...fixture('cbsa',2,new Uint8Array([33]),2),normalization:'invalid_payload'},config,now);check(malformed.meta.reason==='complete','normalization failure body retained');await ds.add(malformed,now);
 const d=await prepareResponse(fixture('dwt',1,large),config,now);await ds.add(d,now);large[0]=44;const e=await prepareResponse(fixture('dwt',2,large),config,now);await ds.add(e,now);large[0]=45;const overflow=await prepareResponse(fixture('dwt',3,large),config,now);check((await ds.add(overflow,now)).reason==='capacity_omitted','protected provider cap');check(ds.usage('dwt').bytes===2*BODY_CAP&&ds.usage('cbp').bytes===BODY_CAP,'no cross-provider borrowing');
 check(ds.manifest(0,t.end).length===7,'frozen manifest');check(ds.chunk('cbp',a.meta.hash,0,t.expires)===null&&ds.manifest(0,t.expires).length===0,'expired private read denied');check(ds.prune(t.expires),'bounded cleanup');check(ds.usage('cbp').bytes===0&&ds.usage('dwt').bytes===0&&ds.usage('raw').refs===0,'cleanup accounting');check(ds.compactPage(0,t.expires).length===8,'compact history retained');ds.prune(now+COMPACT_TTL);check(ds.compactPage(0,now+COMPACT_TTL).length===0&&ds.usage('metadata').bytes===0,'compact expiry');
 check(a.meta.headers.age==='5'&&!('set-cookie' in a.meta.headers),'header allowlist');
 console.log('PASS 084 independent discovery storage: fixed lifecycle, full 8 MB body, binary chunks, exact dedup, permission, secret omission, fallback evidence, source quota, freeze, expiry and compact history');return new Response('ok');
 }
}
export class StorageHarness{
 constructor(ctx){this.ctx=ctx}
 async fetch(){
  const a=new Store(this.ctx.storage),now=Date.now(),l=a.change(s=>claim(s,due(s,now,'fixture'),now,'schedule','fixture'));await this.ctx.storage.sync();
  const b=new Store(this.ctx.storage);check(b.read().lease.id===l.id,'persisted claim');b.change(s=>recover(s,l.deadline));await this.ctx.storage.sync();
  const c=new Store(this.ctx.storage);check(c.read().completed===l.deadline,'recovered clock');let rejected=false;try{c.change(s=>finish(s,l.id,{},l.deadline))}catch{rejected=true}check(rejected,'late completion fenced');
  check(c.read().snapshot===null,'no partial snapshot');check(c.archive(l.id,now,{diagnostics:{reason:'synthetic'}}),'SQLite archive');check(c.page(0,1).length===1,'archive readback');check(c.archive(l.id+1,now+31*86400000,{diagnostics:{reason:'synthetic'}}),'second archive');check(c.page(0,4).length===1&&c.page(0,4)[0].id===l.id+1,'30 day retention');check(!c.archive(l.id+2,now,{data:'x'.repeat(policy.maxSnapshot+policy.diagnosticBytes+1)}),'archive byte bound');check(c.read().snapshot===null,'archive cannot mutate current');const ds=new CbpDiagnosticStore(this.ctx.storage),meta={sequence:1,fingerprint:'a'.repeat(64)};check(ds.add({meta,encoded:'YQ=='},now),'raw first');check(ds.add({meta:{...meta,sequence:2},encoded:'YQ=='},now),'raw duplicate reference');check(ds.sql.exec('SELECT count(*) AS n FROM cbp_sample').toArray()[0].n===1,'dedup');check(ds.page(0,now).body==='YQ==','private body read');check(ds.page(0,now+TTL)===null,'expired invisible');ds.prune(now+TTL);check(ds.sql.exec('SELECT count(*) AS n FROM cbp_sample').toArray()[0].n===0,'expired physical cleanup');for(let i=1;i<=ROWS+1;i++)check(ds.add({meta:{sequence:i,fingerprint:null},encoded:null},now),'metadata bounds');check(ds.page(0,now).meta.sequence===2,'oldest evicted');ds.purge();check(ds.page(0,now)===null,'purge');check(c.read().snapshot===null,'raw store independent');return new Response('ok');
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
 check((await call(new Request(url('/diagnostics/cbp')))).status===404,'private route denied');check((await call(new Request(url('/diagnostics/cbp'),{headers:{Authorization:'Bearer wrong'}}))).status===404,'wrong token denied');const auth={Authorization:'Bearer fixture_only_abcdefghijklmnopqrstuvwxyz_123456789'};const privatePage=await poll(async()=>{const r=await call(new Request(url('/diagnostics/cbp'),{headers:auth}));check(r.ok&&!r.headers.has('Access-Control-Allow-Origin'),'private no CORS');return r.json()},v=>v.entries.length===1);check(privatePage.entries[0].meta.fingerprint.length===64&&privatePage.entries[0].body&&privatePage.entries[0].normalized.snapshot_at===snapshot.generated_at,'complete private joined evidence');check(!JSON.stringify(data).includes(privatePage.entries[0].body),'no public raw');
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
 const integrated=env.INTEGRATED.get(env.INTEGRATED.idFromName('synthetic-only')),ic=req=>integrated.fetch(req);check((await tick(ic)).ok,'integrated start');await poll(()=>stat(ic),v=>v.sequence===1&&v.snapshot_at&&!v.in_flight&&!v.lease);
 const ipath='/diagnostics/source',iauth={Authorization:'Bearer fixture_only_abcdefghijklmnopqrstuvwxyz_123456789'};
 check((await ic(new Request(url(ipath)))).status===404,'v2 private denied');
 const manifest=await (await ic(new Request(url(ipath),{headers:iauth}))).json(),compact=await (await ic(new Request(url(ipath+'/compact'),{headers:iauth}))).json();
 check(manifest.schema==='nexus-source-manifest-v2'&&manifest.entries.length===3,'permission gated actual scheduled capture');
 check(compact.entries.length===8&&compact.entries.filter(e=>e.meta.reason==='permission_omitted').length===5,'all eight attempt dispositions');
 check(manifest.entries.every(e=>e.meta.hash&&e.association?.snapshot_at&&e.association.projection),'exact normalized association and projection');
 const m=manifest.entries.find(e=>e.meta.source==='cbp').meta,chunk=await ic(new Request(url(ipath+'/chunk?source=cbp&hash='+m.hash+'&part=0'),{headers:iauth}));
 check(chunk.ok&&!chunk.headers.has('Access-Control-Allow-Origin')&&(await chunk.arrayBuffer()).byteLength===m.bytes,'bounded private binary export');
 const publicEvidence=await (await ic(new Request(url('/evidence')))).json();check(!JSON.stringify(publicEvidence).includes(m.hash),'raw hash not public');
 console.log('PASS 084 integrated scheduled capture, permission omissions, secure manifest, joined evidence and chunk export');
 const discovery=await env.DISCOVERY.get(env.DISCOVERY.idFromName('synthetic-only')).fetch('https://harness.test/');check(await discovery.text()==='ok','discovery harness');
 console.log('PASS pinned workerd SQLite: configuration cold start, internal-only bootstrap, unattended alarm, terminal stop/drain, exact public evidence and recovery');
}};
