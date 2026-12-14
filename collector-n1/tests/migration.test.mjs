import test from 'node:test';
import assert from 'node:assert/strict';
import {legacy,TOKEN,REV} from './migration-fixture.mjs';
import {prepareSeed,installSeed,arm,stop,ready,status,rollbackExport,canonical,digest,authenticated,readCommand} from '../migration.mjs';
import {initial} from '../storage.mjs';
import {due,claim,finish,recover} from '../state.mjs';
import {keys,policy,MIN} from '../policy.mjs';
import {forward,reverse} from '../tools/handoff.mjs';
import {checkSnapshot,acceptSnapshot,feedback,followup,endpoint} from '../../modules/collector-transport.mjs';
import {capturePage,project} from '../export.mjs';
import {evidence} from '../diagnostics.mjs';
import {collect} from '../collector.mjs';
import {fixture} from './fixtures.mjs';
const now=Date.now(),env={NEXUS_COLLECT_ENABLED:'true',NEXUS_REVISION:REV},off={...env,NEXUS_COLLECT_ENABLED:'false'};
const command=(body,auth=TOKEN,extra={})=>new Request('https://synthetic.invalid/migration',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth,...extra},body:JSON.stringify(body)});
test('authenticated bounded command route and no browser origin',async()=>{
 assert(await authenticated(command({action:'status'}),TOKEN));assert(!await authenticated(command({action:'status'},'wrong'),TOKEN));assert(!await authenticated(command({action:'status'},TOKEN,{Origin:'null'}),TOKEN));assert(!await authenticated(command({action:'status'}),'short'));assert.deepEqual(await readCommand(command({action:'status'})),{action:'status'});await assert.rejects(readCommand(command({x:'a'.repeat(policy.maxSnapshot+16384)})));
});
test('strict seed receipt, complete evidence, exact snapshot and conservative clocks',async()=>{
 const {seed,snapshot,inventory,proof}=await legacy(now,MIN);
 const prepared=await prepareSeed(seed,now);const s=initial();assert(!ready(s,env));assert(installSeed(s,prepared));assert(!ready(s,env));assert(!installSeed(s,prepared));assert.deepEqual(s.snapshot,snapshot);
 assert.equal(s.attempts.cbp,proof.drained_at+9*MIN);assert.equal(s.attempts.cbsa_hours,proof.drained_at+1440*MIN);assert.equal(s.completed,proof.drained_at);
 assert.deepEqual(await forward(snapshot,inventory,proof,now),seed);
 for(const changed of [
  {...proof,backoff_resolved:false},{...proof,watchdog_dispatch_disabled:false},{...proof,pagination_complete:false},
  {...proof,workflows:proof.workflows.slice(0,2)},
  {...proof,workflows:proof.workflows.map((w,i)=>i===0?{...w,nonterminal_runs:[123]}:w)}
 ])await assert.rejects(forward(snapshot,inventory,changed,now));
 const missing=structuredClone(inventory);missing.workflows.pop();await assert.rejects(forward(snapshot,missing,proof,now));
 for(const changed of [{...seed,snapshot_digest:'0'.repeat(64)},{...seed,receipt:{...seed.receipt,backoff_resolved:false}},{...seed,receipt:{...seed.receipt,source_not_before:{}}}])await assert.rejects(prepareSeed(changed,now));
 const bad=structuredClone(seed);bad.snapshot.sources.cbp.url='https://untrusted.invalid';bad.snapshot_digest=await digest(canonical(bad.snapshot));await assert.rejects(prepareSeed(bad,now));
 const changed=structuredClone(prepared);changed.migration.receipt_digest='b'.repeat(64);assert.throws(()=>installSeed(s,changed));
 const a={action:'activate',seed_digest:prepared.migration.digest,receipt_digest:prepared.migration.receipt_digest};assert.throws(()=>arm(s,a,off));assert.throws(()=>arm(s,{...a,seed_digest:'bad'},env));assert(arm(s,a,env));assert(ready(s,env));assert(!ready(s,off));assert.equal(due(s,now,'synthetic').length,0);
 const p=due(s,now+10*MIN,'synthetic');assert(p.includes('cbp'));assert(!p.includes('cbsa_hours'));const l=claim(s,p,now+10*MIN,'demand','synthetic');stop(s);assert(!ready(s,env));assert.throws(()=>rollbackExport(s,l.started,false,null,off));assert(!status(s,l.started,true,l.deadline,off).drained);
 assert(recover(s,l.deadline));assert(status(s,l.deadline,false,null,off).drained);assert.throws(()=>arm(s,a,env));const x=rollbackExport(s,l.deadline,false,null,off);const plan=await reverse(x,l.deadline);assert.equal(plan.eligible_by_clock,false);assert(plan.legacy_not_before>=s.attempts.cbsa_hours);await assert.rejects(reverse({...x,status:{...x.status,hard_enabled:true}},l.deadline));await assert.rejects(reverse({...x,legacy_not_before:0},l.deadline));await assert.rejects(reverse(x,l.deadline+16*MIN));
});
test('known Retry-After preserved and unknown backoff refuses import',async()=>{
 const {seed}=await legacy(now,MIN);seed.receipt.group_not_before.cbp=now+180*MIN;const s=initial();installSeed(s,await prepareSeed(seed,now));assert.equal(s.groups.cbp,now+180*MIN);assert(!due(s,now+20*MIN,'key').includes('cbp'));
});
test('dashboard fixed endpoint, fallback, timeout relay and monotonic display',async()=>{
 const {snapshot}=await legacy(now,MIN),D={age:t=>Number.isFinite(Date.parse(t))?0:Infinity},url='https://nexus.fixture.workers.dev/data/live.json';let calls=[];
 const fetcher=async(u,o)=>{calls.push([u,o]);return new Response(JSON.stringify(snapshot),{headers:{'X-Nexus-Refresh':'requested'}})};
 const a=await checkSnapshot(fetcher,undefined,D,now,null);assert.equal(a.state,'legacy');assert.match(calls[0][0],/^\.\/data\/live.json/);
 calls=[];const b=await checkSnapshot(fetcher,undefined,D,now,url);assert.equal(b.state,'requested');assert.equal(calls.length,1);assert.equal(calls[0][1].credentials,'omit');assert.equal(calls[0][1].referrerPolicy,'no-referrer');assert(followup(b.state));assert(!followup('cached'));assert.match(feedback('requested','unchanged'),/last report/);
 let n=0;const f=await checkSnapshot(async(u,o)=>{n++;if(u.startsWith('https:'))throw new DOMException('synthetic timeout','AbortError');return new Response(JSON.stringify(snapshot))},undefined,D,now,url);assert.equal(f.state,'fallback');assert.equal(n,2);
 const controller=new AbortController();controller.abort();await assert.rejects(checkSnapshot(async()=>{throw new DOMException('cancel','AbortError')},controller.signal,D,now,url));
 for(const bad of ['http://nexus.fixture.workers.dev/data/live.json','https://evil.example/data/live.json','https://nexus.fixture.workers.dev/other','https://nexus.fixture.workers.dev/data/live.json?key=x'])assert.throws(()=>endpoint(bad));
 const conflict=structuredClone(snapshot);conflict.directions.ca.tunnel.standard.minutes=99;assert.equal(acceptSnapshot(snapshot,conflict).transition,'same_time_conflict');assert.equal(acceptSnapshot(snapshot,conflict).snapshot,snapshot);
 const older={...snapshot,generated_at:new Date(Date.parse(snapshot.generated_at)-1000).toISOString()};assert.equal(acceptSnapshot(snapshot,older).snapshot,snapshot);const newer={...snapshot,generated_at:new Date(Date.parse(snapshot.generated_at)+1000).toISOString()};assert.equal(acceptSnapshot(snapshot,newer).snapshot,newer);
});
test('capture projection only known identity; no fabricated publication or durations',async()=>{
 const {snapshot}=await legacy(now,MIN);const result=await collect({previous:snapshot,planned:keys,run:String(now),trigger:'demand',deadline:now+90000,secret:'synthetic-key-not-secret',fetcher:async u=>fixture(u),now:()=>now});result.snapshot.collection.engine='nexus-n1';result.snapshot.collection.revision=REV;
 const raw=evidence({run:String(now),trigger:'demand',started:now-100},result,now,REV),row=project(raw);assert.equal(row.collection.run_id,String(now));assert.equal(row.publication,null);assert.equal(row.collection.sources.cbp.request_count,1);assert.equal(row.collection.sources.cbp.attempts[0].duration_ms,null);assert.equal(project({...raw,diagnostics:{...raw.diagnostics,revision:'bad'}}),null);
 const page=capturePage([raw,{snapshot}],now);assert.equal(page.schema,'nexus-capture-history-v1');assert.equal(page.entries.length,1);assert.equal(page.truncated,1);
});
