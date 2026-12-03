const assert=require('node:assert/strict');
const {createClientDiagnostics}=require('../modules/diagnostics.mjs');
let t=0;const d=createClientDiagnostics(()=>t);
d.add('SECRET_VALUE');for(let i=0;i<60;i++){t+=1000;d.add('refresh_ok')}
let x=JSON.parse(d.export({vehicle:'PRIVATE',lane:'PRIVATE',data:{generated_at:'PRIVATE',collection:{run_id:'PRIVATE'},sources:{api:'PRIVATE'}}},390));
assert.equal(x.events.length,60);assert.equal(x.events[0].elapsed_seconds,1);assert.equal(x.snapshot.assembled_at,null);assert.equal(x.snapshot.run_id,null);assert.equal(x.selection.vehicle,null);assert.equal(x.selection.lane,null);assert.equal(x.viewport,'compact');assert(!JSON.stringify(x).includes('PRIVATE'));assert(!JSON.stringify(x).includes('SECRET'));
x=JSON.parse(d.export({vehicle:'passenger',lane:'nexus',data:{generated_at:'2026-12-01T12:00:00Z',collection:{run_id:'123'}}},840));assert.equal(x.snapshot.run_id,'123');assert.equal(x.viewport,'expanded');assert.equal(x.selection.lane,'nexus');d.clear();assert.equal(JSON.parse(d.export({},390)).events.length,0);console.log('PASS bounded allowlisted client diagnostics');

// D5 bounded additive refresh records retain the v1 export envelope.
const clean=createClientDiagnostics(()=>t);
for(let i=0;i<60;i++)clean.recordRefresh({reason:'manual',transition:'newer',duration_ms:185,received_at:'2026-12-03T05:18:55Z',first_seen_at:'2026-12-03T05:18:55Z',snapshot:{assembled_at:'2026-12-03T05:18:23Z',run_id:'123'},snapshot_age_seconds:32,freshness:{ca_regular:{current:2,min_observation_age_seconds:120,max_observation_age_seconds:360},PRIVATE:{current:3}},operator_report_current:true,secret:'PRIVATE'});
clean.recordRefresh({reason:'PRIVATE',transition:'newer'});const out=clean.export({},390),report=JSON.parse(out);
assert(Buffer.byteLength(out)<=262144);assert(report.events.length<=720&&report.events.length>0);assert.equal(report.events.at(-1).refresh.reason,'manual');assert.equal(report.events.at(-1).refresh.freshness.ca_regular.current,2);assert(!out.includes('PRIVATE'));
clean.clear();assert.equal(JSON.parse(clean.export({},390)).events.length,0);
console.log('PASS D5 bounded sanitized refresh evidence');

for(const reason of ['initial','manual','periodic','visible','resume'])clean.recordRefresh({reason,transition:'unchanged',duration_ms:1,selection:{vehicle:'passenger',lane:'nexus'}});
assert.deepEqual(JSON.parse(clean.export({},390)).events.map(e=>e.refresh.reason),['initial','manual','periodic','visible','resume']);

// Extended retention: use a deterministic clock; same snapshot and exact
// per-crossing classification, monotonically advancing ages.
const epoch=Date.parse('2026-12-03T12:00:00Z');
let now=epoch;const history=createClientDiagnostics(()=>now);
const stamp=ms=>new Date(ms).toISOString();
const make=(at,extra={})=>{
 const age=Math.round((at-epoch)/1000);
 const freshness=Object.fromEntries(['ca_regular','us_regular','us_nexus','ca_selected','us_selected'].map(k=>[k,{current:0,states:['stale','stale','unavailable'],min_observation_age_seconds:1200+age,max_observation_age_seconds:1800+age}]));
 return {reason:'periodic',transition:'unchanged',duration_ms:100,completed_at:stamp(at),received_at:stamp(at),first_seen_at:stamp(epoch),selection:{vehicle:'passenger',lane:'nexus'},snapshot:{assembled_at:stamp(epoch-1200000),run_id:'123'},snapshot_age_seconds:1200+age,freshness,operator_report_current:false,...extra};
};
const read=d=>JSON.parse(d.export({},390));
for(let i=0;i<12;i++){now=epoch+i*60000;history.recordRefresh(make(now,{duration_ms:i===3?null:100+i}));}
let h=read(history);assert.equal(h.events.length,1);assert.equal(h.retention.retained_checks,12);let aggregate=h.events[0].aggregate;
assert.equal(aggregate.check_count,12);assert.equal(aggregate.first_completed_at,stamp(epoch));assert.equal(h.events[0].refresh.completed_at,stamp(now));assert.equal(aggregate.latency.sample_count,11);assert.equal(aggregate.latency.missing_count,1);assert.equal(aggregate.latency.min_ms,100);assert.equal(aggregate.latency.max_ms,111);assert.equal(aggregate.latency.sum_ms,1163);
assert.equal(aggregate.first_freshness.ca_regular.min_observation_age_seconds,1200);
now+=60000;let row=make(now);row.freshness.ca_regular.states=['stale','unavailable','stale'];history.recordRefresh(row);assert.equal(read(history).events.length,2); // identity of per-crossing state changes, equal current count
now+=60000;history.recordRefresh(make(now,{reason:'manual'}));
now+=60000;history.recordRefresh(make(now,{transition:'newer',snapshot:{assembled_at:stamp(now),run_id:'124'}}));
now+=60000;history.recordRefresh(make(now,{transition:'failed',received_at:null}));
now+=60000;history.recordRefresh(make(now));assert.equal(read(history).events.length,6);
now+=180000;history.recordRefresh(make(now));assert.equal(read(history).events.length,7); // no merge across observation gap
now-=60000;history.recordRefresh(make(now));assert.equal(read(history).events.length,8); // no merge across backward clock
history.clear();assert.equal(read(history).retention.retained_records,0);assert.equal(read(history).retention.dropped_records,0);
now=epoch;const limit=createClientDiagnostics(()=>now);
for(let i=0;i<121;i++){now=epoch+i*60000;limit.recordRefresh(make(now));}
h=read(limit);assert.deepEqual(h.events.map(e=>e.aggregate?.check_count??1),[60,60,1]);assert.equal(h.retention.retained_checks,121);
const recordLimit=createClientDiagnostics(()=>now);
for(let i=0;i<725;i++){now+=1000;recordLimit.add('app_error')}
h=read(recordLimit);assert.equal(h.events.length,720);assert.equal(h.retention.dropped_records,5);assert.equal(h.retention.dropped_checks,0);assert.equal(h.retention.truncated,true);
const byteLimit=createClientDiagnostics(()=>now);
for(let i=0;i<800;i++){now=epoch+i*1000;byteLimit.recordRefresh(make(now,{reason:'manual',duration_ms:600000,snapshot:{assembled_at:stamp(epoch),run_id:'12345678901234567890'}}));}
const full=byteLimit.export({},390);h=JSON.parse(full);
assert(Buffer.byteLength(full,'utf8')<=262144);assert(h.events.length<720);assert(h.retention.dropped_records>0);assert.equal(h.retention.dropped_checks+h.retention.retained_checks,800);assert.equal(h.retention.retained_records,h.events.length);assert(h.events.every(e=>!e.aggregate&&e.refresh.reason==='manual'));assert.equal(h.events.at(-1).refresh.completed_at,stamp(now));
assert.equal(byteLimit.export({},390),full);byteLimit.clear();h=read(byteLimit);assert.equal(h.retention.retained_checks,0);assert.equal(h.retention.dropped_checks,0);assert.equal(h.retention.truncated,false);
console.log('PASS D5 extended retention: bounded records/bytes, exact check and latency counts, state/gap/clock boundaries, material records and reset');
