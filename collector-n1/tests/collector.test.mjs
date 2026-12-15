import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cbp,cbsaHtml,cbsaCsv,dwt,hours,htmlRows,csvRows} from '../adapters/border.mjs';
import {ontario} from '../adapters/ontario.mjs';
import {operatorTime} from '../adapters/common.mjs';
import {collect,request} from '../collector.mjs';
import {initial,Store} from '../storage.mjs';
import {claim,due,finish,rate,recover,nextWake} from '../state.mjs';
import {policy,sources,keys,MIN} from '../policy.mjs';
import {validate,size} from '../snapshot.mjs';
import worker,{NexusCollector} from '../worker.mjs';
import {route} from '../coordinator.mjs';
import {evidence} from '../diagnostics.mjs';
import {NOW,raws,fixture} from './fixtures.mjs';
const secret='synthetic-key-not-secret',revision='a'.repeat(40);
const fake=async url=>fixture(url);
const execute=(over={})=>collect({previous:null,planned:keys,run:'12345',trigger:'schedule',deadline:NOW+90000,secret,fetcher:fake,now:()=>NOW,...over});
test('policy projection and parser parity invariants',()=>{
 const p=JSON.parse(readFileSync(new URL('../../policy.json',import.meta.url),'utf8'));
 assert.equal(policy.minimum,p.collection.minimum_minutes*MIN);assert.equal(policy.target,p.collection.target_minutes*MIN);
 for(const k of keys){assert.equal(sources[k].cache,p.sources[k].cache_minutes);assert.equal(sources[k].limit,p.sources[k].max_attempts_per_collection)}
 const c=cbp(raws.cbp);assert.equal(c.ambassador.standard.minutes,0);assert.equal(c.ambassador.fast.status,'closed');assert.equal(c.ambassador.ready.status,'not_applicable');assert.equal(c.tunnel.standard.observation_at,'2026-12-14T04:00:00Z');
 assert.deepEqual(cbsaHtml(raws.cbsaHtml),cbsaCsv(raws.cbsaCsv));assert.equal(cbsaHtml(raws.cbsaHtml).ambassador.commercial.minutes,65);assert.equal(cbsaCsv(raws.cbsaCsv).gordie.nexus,null);
 assert.equal(operatorTime('11/01/2026 01:30:00 AM'),null);assert.equal(operatorTime('03/08/2026 02:30:00 AM'),null);
 assert.equal(dwt(raws.dwt).ca.lane_counts.car,3);assert.equal(hours(raws.cbsa_hours).tunnel.groups[0].rows[0].start,'07:00');
 assert.equal(ontario(raws.ontario511,'events',NOW).length,1);assert.equal(ontario(raws.ontario511_construction,'construction',NOW)[0].timing,'upcoming');assert.equal(ontario(raws.ontario511_road_conditions,'road_conditions',NOW)[0].is_adverse,true);assert.equal(ontario('[]','alerts',NOW).length,0);
 const ports=JSON.parse(raws.cbp);const altered=structuredClone(ports[0]);altered.passenger_vehicle_lanes.standard_lanes.delay_minutes='99';assert.equal(cbp(JSON.stringify([ports[0],altered,ports[1]])).ambassador,undefined);
 assert.throws(()=>cbp(JSON.stringify(Array(65).fill(ports[0]))));assert.throws(()=>htmlRows('<!-- broken'));assert.throws(()=>csvRows('"unterminated'));
});
test('valid v2 snapshot, original clocks and optional sources',async()=>{
 const first=await execute();validate(first.snapshot,NOW,secret);assert.equal(Object.keys(first.outcomes).length,8);assert.equal(first.events.length,8);assert.equal(first.snapshot.sources.ontario511.coverage,1);assert(!JSON.stringify(first).includes(secret));
 const second=await execute({previous:first.snapshot,planned:[],now:()=>NOW+MIN});assert.equal(second.events.length,0);assert.equal(second.snapshot.sources.cbp.retrieved_at,first.snapshot.sources.cbp.retrieved_at);assert.equal(second.snapshot.sources.cbp.cache_reused,true);
 assert.equal(second.snapshot.collection.observation_tracker.records['cbp.ambassador.standard'].first_seen_at,first.snapshot.collection.observation_tracker.records['cbp.ambassador.standard'].first_seen_at);
 const third=await execute({secret:'',planned:keys});assert.equal(third.snapshot.sources.ontario511.status,'not_configured');assert.equal(third.events.length,4);
 const deferred=await execute({previous:first.snapshot,planned:[],now:()=>NOW+20*MIN});assert.equal(deferred.snapshot.sources.cbp.status,'error');assert.equal(deferred.snapshot.sources.cbp.retained_previous,true);assert.equal(deferred.snapshot.sources.cbp.last_success_at,first.snapshot.sources.cbp.last_success_at);
 const expired=await execute({previous:first.snapshot,planned:[],now:()=>NOW+121*MIN});assert.equal(expired.snapshot.sources.cbp.retained_previous,undefined);assert.deepEqual(expired.snapshot.directions.us,{});
});
test('fallback and 429 are independent with group backoff, no raw secret',async()=>{
 const urls=[],limits=[];const r=await execute({fetcher:async url=>{urls.push(url);if(url.includes('menu-eng'))return new Response('bad');if(url.includes('/get/event'))return new Response('secret '+secret,{status:429,headers:{'Retry-After':'7200'}});return fixture(url)},onRateLimit:(g,t)=>limits.push([g,t])});
 assert.equal(r.outcomes.cbsa.attempts,2);assert.equal(r.snapshot.sources.cbsa.status,'ok');assert.equal(r.snapshot.sources.ontario511.error,'rate_limited');assert.equal(r.snapshot.sources.ontario511_construction.policy_deferred,true);assert.equal(urls.filter(u=>u.includes('511on.ca')).length,1);assert.deepEqual(limits,[['ontario',NOW+7200000]]);assert.equal(r.snapshot.sources.cbp.status,'ok');assert(!JSON.stringify(r).includes(secret));
 const blocked=await execute({fetcher:async url=>url.includes('menu-eng')?new Response('busy',{status:429}):fixture(url)});assert.equal(blocked.outcomes.cbsa.attempts,1);assert.equal(blocked.snapshot.sources.cbsa_hours.policy_deferred,true);
 const echo=await execute({fetcher:async url=>url.includes('waittimes')?new Response(raws.cbp.replace('Synthetic',secret)):fixture(url)});assert.equal(echo.snapshot.sources.cbp.status,'error');assert(!JSON.stringify(echo).includes(secret));
 await assert.rejects(request('https://fixture.invalid/',{fetcher:async()=>new Response('a',{headers:{'Content-Length':'8000001'}}),now:()=>NOW,deadline:NOW+1000}),/invalid_payload/);
 await assert.rejects(request('https://fixture.invalid/',{fetcher:async(_u,opts)=>{assert.equal(opts.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://untrusted.invalid'}})},now:()=>NOW,deadline:NOW+1000}),/http_other/);
 await assert.rejects(request('https://fixture.invalid/',{fetcher:async()=>{throw Error('must not call')},now:()=>NOW,deadline:NOW}),/deadline/);
});
test('serialized durable claim, completion clock, recovery and fenced late results',async()=>{
 const s=initial(),p=due(s,NOW,secret);assert.equal(p.length,8);const l=claim(s,p,NOW,'demand',secret);assert.deepEqual(due(s,NOW+1000,secret),[]);assert.throws(()=>claim(s,p,NOW,'schedule',secret));
 rate(s,l.id,'cbsa',NOW+2*60*MIN);const result=await execute();finish(s,l.id,result,NOW+1000);assert.equal(s.next,NOW+1000+11*MIN);assert.equal(due(s,NOW+1000+6*MIN,secret).length,0);assert(due(s,NOW+1000+9*MIN,secret).includes('cbp'));assert(!due(s,NOW+1000+9*MIN,secret).includes('cbsa'));
 const t=NOW+12*MIN,l2=claim(s,due(s,t,secret),t,'schedule',secret);assert.equal(recover(s,l2.deadline-1),false);assert.equal(recover(s,l2.deadline),true);assert.equal(s.completed,l2.deadline);assert.equal(due(s,l2.deadline+5*MIN,secret).length,0);assert.throws(()=>finish(s,l2.id,result,l2.deadline));assert(s.groups.cbp>=l2.deadline+60*MIN);
 assert(nextWake(s,l2.deadline,secret)>=l2.deadline+11*MIN);assert.equal(s.snapshot.schema,'nexus-live-v2');
});
test('strict public routes and fixed internal identity',async()=>{
 let calls=[];const env={NEXUS_COLLECTOR:{idFromName:n=>{assert.equal(n,'shared-v1');return 'id'},get:id=>({fetch:(url,opts)=>{calls.push([url,opts]);return new Response('ok')}})}};
 for(const u of ['/admin','/data/live.json?url=https://example.com','/evidence?limit=5','/evidence?limit=1&limit=2'])assert.equal((await worker.fetch(new Request('https://public.invalid'+u),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://public.invalid/data/live.json',{method:'POST'}),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://public.invalid/data/live.json?ts=1',{headers:{Authorization:'secret'}}),env)).status,200);
 assert.deepEqual(calls,[['https://nexus.internal/data/live.json?ts=1',{method:'GET'}]]);
 assert.equal(route(new Request('https://public.invalid/evidence?limit=4')).limit,4);
 const config=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));assert.equal(config.vars.NEXUS_COLLECT_ENABLED,'false');assert.equal(config.workers_dev,false);assert.deepEqual(config.migrations[0].new_sqlite_classes,['NexusCollector']);
});
test('oversize normalized source is isolated, no aggregate budget failure',async()=>{
 const large=JSON.parse(raws.cbsa_hours);large.offices[0].hours[0].officeHours=Array.from({length:200},()=>({labelEn:'x'.repeat(120),start:'07:00',end:'22:00',customEn:'y'.repeat(80)}));
 const result=await execute({fetcher:async url=>url.includes('cbsa-offices-services')?new Response(JSON.stringify(large)):fixture(url)});
 assert.equal(result.snapshot.sources.cbsa_hours.status,'error');assert.equal(result.snapshot.sources.cbp.status,'ok');assert.equal(result.snapshot.sources.cbsa.status,'ok');assert(size(result.snapshot)<policy.maxSnapshot);
});
test('bounded evidence failure cannot mutate current snapshot',async()=>{
 const result=await execute(),l=claim(initial(),keys,NOW,'demand',secret),record=evidence(l,result,NOW,revision);assert(size(record.diagnostics)<=32768);assert(!JSON.stringify(record).includes(secret));
 const bad={sql:{exec:(q)=>{if(q.startsWith('CREATE'))return;throw Error('unavailable')}},transactionSync:fn=>fn()};
 assert.equal(new Store(bad).evidence(l.id,NOW,record),false);
});
test('representative and adversarial synthetic CPU budget (host process, not Cloudflare billing)',async()=>{
 const workerSamples=[],env={NEXUS_COLLECTOR:{idFromName:()=>1,get:()=>({fetch:async()=>new Response('{}')})}};
 for(let i=0;i<128;i++){const start=process.cpuUsage();await worker.fetch(new Request('https://public.invalid/data/live.json'),env);const d=process.cpuUsage(start);workerSamples.push((d.user+d.system)/1000)}
 workerSamples.sort((a,b)=>a-b);const workerP95=workerSamples[Math.ceil(.95*workerSamples.length)-1];console.log('N1_HOST_WORKER_CPU_P95_MS='+workerP95.toFixed(3));assert(workerP95<=5);
 const samples=[];for(let i=0;i<24;i++){const begin=process.cpuUsage();await execute();const delta=process.cpuUsage(begin);samples.push((delta.user+delta.system)/1000)}
 samples.sort((a,b)=>a-b);const p95=samples[Math.ceil(.95*samples.length)-1];console.log('N1_HOST_CPU_P95_MS='+p95.toFixed(2)+' MAX_MS='+samples.at(-1).toFixed(2));assert(p95<=100);assert(samples.at(-1)<=1000);
 const begin=process.cpuUsage();const giant=JSON.stringify(Array.from({length:80000},()=>({port_name:'Elsewhere',crossing_name:'Other',padding:'x'.repeat(30)})));assert.throws(()=>cbp(giant));const used=process.cpuUsage(begin),ms=(used.user+used.system)/1000;console.log('N1_HOST_ADVERSARIAL_CPU_MS='+ms.toFixed(2));assert(ms<=1000);
});

import {prepareDiagnostic,captureEnabled,authorized,CAP} from '../cbp-diagnostics.mjs';
test('optional scheduled CBP capture parity, exact bytes, malformed, oversize, no demand, no secret exposure',async()=>{
 const token='fixture_only_abcdefghijklmnopqrstuvwxyz_123456789',env={NEXUS_CBP_DIAGNOSTICS_ENABLED:'true',NEXUS_CBP_DIAGNOSTICS_TOKEN:token};
 assert(captureEnabled(env));assert(!captureEnabled({...env,NEXUS_CBP_DIAGNOSTICS_TOKEN:'short'}));
 const baseline=await execute(),captured=await execute({captureCBP:true});
 const {cbpDiagnostic,...rest}=captured;assert.deepEqual(rest,baseline);
 const lease={id:1,run:'12345',trigger:'schedule'};
 const rec=await prepareDiagnostic(cbpDiagnostic,lease,revision,NOW,captured.snapshot,env,secret);
 assert.equal(rec.meta.capture,'complete');assert.equal(Buffer.from(rec.encoded,'base64').toString('utf8'),raws.cbp);
 assert.equal(rec.meta.bytes,Buffer.byteLength(raws.cbp));assert.equal(rec.meta.fingerprint.length,64);
 assert.equal((await execute({captureCBP:true,trigger:'demand'})).cbpDiagnostic,undefined);
 const bad=await execute({captureCBP:true,fetcher:async u=>u.includes('waittimes')?new Response('not json'):fixture(u)});
 assert.equal(bad.snapshot.sources.cbp.status,'error');assert.equal(bad.cbpDiagnostic.capture,'complete');
 const large=await execute({captureCBP:true,fetcher:async u=>u.includes('waittimes')?new Response('x'.repeat(CAP+1)):fixture(u)});
 assert.equal(large.cbpDiagnostic.capture,'oversize');assert.equal(large.cbpDiagnostic.body,null);
 const sensitive=await execute({captureCBP:true,fetcher:async u=>u.includes('waittimes')?new Response(token):fixture(u)});
 const omitted=await prepareDiagnostic(sensitive.cbpDiagnostic,lease,revision,NOW,sensitive.snapshot,env,secret);
 assert.equal(omitted.meta.capture,'sensitive_omitted');assert.equal(omitted.encoded,null);assert(!JSON.stringify(omitted).includes(token));
 const req=new Request('https://fixture.invalid/diagnostics/cbp',{headers:{Authorization:'Bearer '+token}});
 assert(await authorized(req,env));assert(!await authorized(req,{}));
 const before=process.cpuUsage();for(let i=0;i<8;i++){const z=await execute({captureCBP:true});await prepareDiagnostic(z.cbpDiagnostic,lease,revision,NOW,z.snapshot,env,secret)}
 const used=process.cpuUsage(before);console.log('CBP_DIAGNOSTIC_SYNTHETIC_CPU_MEAN_MS='+((used.user+used.system)/8000).toFixed(3));assert((used.user+used.system)/8000<=100);
});

import {captureSession,configuredTrial,BUFFER,discoveryRoute,discoveryAuth} from '../discovery-integration.mjs';
import {trialConfig,BODY_CAP} from '../source-discovery.mjs';
test('unified discovery tap preserves public parity, actual fallback and 429 accounting, and cumulative buffer',async()=>{
 const cfg={id:'b'.repeat(40),start:NOW-1000,sources:keys},trial=trialConfig(cfg),ds=captureSession(trial,()=>NOW);
 const calls=[],fetcher=async u=>{calls.push(u);if(u.includes('menu-eng'))return new Response('bad');if(u.includes('/get/event'))return new Response('unread error body',{status:429});return fixture(u)};
 const r=await execute({fetcher,discovery:ds}),baseline=await execute({fetcher});
 assert.deepEqual(r,baseline);assert.equal(ds.records.length,r.events.length);assert.deepEqual(ds.records.filter(x=>x.source==='cbsa').map(x=>[x.attempt,x.normalization,x.transport]),[[1,'invalid_payload','ok'],[2,'ok','ok']]);assert.equal(ds.records.find(x=>x.source==='ontario511').transport,'rate_limited');assert.equal(ds.records.find(x=>x.source==='ontario511').held,0);assert(!ds.records.some(x=>x.source==='ontario511_construction'));
 const demand=captureSession(trial,()=>NOW);await execute({discovery:demand,trigger:'demand'});assert.equal(demand.records.length,0);
 const full=captureSession(trial,()=>NOW),payload=new Uint8Array(BODY_CAP);for(const source of ['cbp','cbsa','dwt']){const tap=full.tap(source,1);tap.chunk(payload);tap.finish();tap.done('ok');tap.record('invalid_payload')}
 assert.equal(full.records.reduce((n,x)=>n+x.held,0),2*BODY_CAP);assert(2*BODY_CAP<=BUFFER);assert(full.records[2].capacity&&full.records[2].held===0);
 const denied=captureSession(trialConfig({...cfg,sources:['cbp']}),()=>NOW),tap=denied.tap('dwt',1);tap.chunk(payload);tap.finish();tap.done('ok');tap.record('ok');assert.equal(denied.records[0].held,0);
 const req=p=>new Request('https://fixture.invalid'+p);assert.equal(configuredTrial({}),null);assert.equal(discoveryRoute(req('/diagnostics/source?after=0&after=1')),null);assert.equal(discoveryRoute(req('/diagnostics/source/chunk?source=cbp&hash='+'a'.repeat(64)+'&part=8')),null);assert.equal(await discoveryAuth(req('/diagnostics/source'),{}),false);
});
