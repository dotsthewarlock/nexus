import test from 'node:test';
import assert from 'node:assert/strict';
import {legacy,REV,configuration} from './lifecycle-fixture.mjs';
import {startup,initialize,latchStop,ready,status} from '../lifecycle.mjs';
import {initial} from '../storage.mjs';
import {due,claim,recover} from '../state.mjs';
import {keys,policy,MIN} from '../policy.mjs';
import {checkSnapshot,acceptSnapshot,feedback,followup,endpoint} from '../../modules/collector-transport.mjs';
import {capturePage,project} from '../export.mjs';
import {evidence} from '../diagnostics.mjs';
import {collect} from '../collector.mjs';
import {fixture} from './fixtures.mjs';
import worker from '../worker.mjs';
const now=Date.now(),base=configuration(now,MIN),env={NEXUS_COLLECT_ENABLED:'true',NEXUS_REVISION:REV,NEXUS_STARTUP:JSON.stringify(base)},off={...env,NEXUS_COLLECT_ENABLED:'false'};
test('cold configuration fails closed, per-source clocks and known group backoff',()=>{
 const s=initial();assert(!ready(s,env));assert.throws(()=>startup(off,now));assert.throws(()=>startup({...env,NEXUS_STARTUP:undefined},now));assert.throws(()=>startup({...env,NEXUS_REVISION:'bad'},now));
 for(const c of [{...base,fence_verified:false},{...base,backoff_resolved:false},{...base,legacy_drained_at:now+1},{...base,legacy_drained_at:now-49*60*MIN},{...base,source_not_before:{}},{...base,group_not_before:{}},{...base,extra:1}]){
  assert.throws(()=>startup({...env,NEXUS_STARTUP:JSON.stringify(c)},now));
 }
 const c=structuredClone(base);c.group_not_before.cbp=now+180*MIN;c.source_not_before.dwt=now+30*MIN;
 initialize(s,startup({...env,NEXUS_STARTUP:JSON.stringify(c)},now));
 assert(ready(s,env));assert(!ready(s,off));assert.equal(s.snapshot,null);
 assert.equal(s.attempts.cbp,base.legacy_drained_at+9*MIN);assert.equal(s.attempts.cbsa_hours,base.legacy_drained_at+1440*MIN);assert.equal(s.attempts.dwt,now+30*MIN);
 assert.equal(s.groups.cbp,now+180*MIN);assert.equal(due(s,now,'').length,0);assert(due(s,now+12*MIN,'').includes('cbsa'));assert(!due(s,now+12*MIN,'').includes('cbp'));assert(!due(s,now+12*MIN,'').includes('cbsa_hours'));assert(!due(s,now+12*MIN,'').includes('dwt'));
 assert.throws(()=>initialize(s,c));assert.throws(()=>initialize({...initial(),migration:{mode:'seeded'}},c));
 const l=claim(s,due(s,now+12*MIN,''),now+12*MIN,'schedule','');latchStop(s);assert(!ready(s,env));assert(!status(s,l.started,true,l.deadline,off).drained);assert(recover(s,l.deadline));const stopped=status(s,l.deadline,false,null,off);assert(stopped.drained);assert(stopped.legacy_not_before>=s.attempts.cbsa_hours);assert(!ready(s,env));
});
test('public write and internal tick rejected; account schedule only forwards fixed internal action',async()=>{
 let calls=[];const fake={NEXUS_COLLECTOR:{idFromName:n=>{assert.equal(n,'shared-v1');return 1},get:()=>({fetch:async(u,o)=>{calls.push([u,o]);return new Response('{}')}})}};
 for(const path of ['/migration','/internal/tick','/status?x=1'])assert.equal((await worker.fetch(new Request('https://public.invalid'+path),fake)).status,404);
 for(const path of ['/migration','/internal/tick','/status'])assert.equal((await worker.fetch(new Request('https://public.invalid'+path,{method:'POST'}),fake)).status,404);
 assert.equal(calls.length,0);await worker.scheduled({},fake);assert.deepEqual(calls,[['https://nexus.internal/internal/tick',{method:'POST'}]]);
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
