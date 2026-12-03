const assert=require('node:assert/strict');
const {createClientDiagnostics}=require('../modules/diagnostics.mjs');
let t=0;const d=createClientDiagnostics(()=>t);
d.add('SECRET_VALUE');for(let i=0;i<60;i++){t+=1000;d.add('refresh_ok')}
let x=JSON.parse(d.export({vehicle:'PRIVATE',lane:'PRIVATE',data:{generated_at:'PRIVATE',collection:{run_id:'PRIVATE'},sources:{api:'PRIVATE'}}},390));
assert.equal(x.events.length,50);assert.equal(x.events[0].elapsed_seconds,11);assert.equal(x.snapshot.assembled_at,null);assert.equal(x.snapshot.run_id,null);assert.equal(x.selection.vehicle,null);assert.equal(x.selection.lane,null);assert.equal(x.viewport,'compact');assert(!JSON.stringify(x).includes('PRIVATE'));assert(!JSON.stringify(x).includes('SECRET'));
x=JSON.parse(d.export({vehicle:'passenger',lane:'nexus',data:{generated_at:'2026-12-01T12:00:00Z',collection:{run_id:'123'}}},840));assert.equal(x.snapshot.run_id,'123');assert.equal(x.viewport,'expanded');assert.equal(x.selection.lane,'nexus');d.clear();assert.equal(JSON.parse(d.export({},390)).events.length,0);console.log('PASS bounded allowlisted client diagnostics');

// D5 bounded additive refresh records retain the v1 export envelope.
const clean=createClientDiagnostics(()=>t);
for(let i=0;i<60;i++)clean.recordRefresh({reason:'manual',transition:'newer',duration_ms:185,received_at:'2026-12-03T05:18:55Z',first_seen_at:'2026-12-03T05:18:55Z',snapshot:{assembled_at:'2026-12-03T05:18:23Z',run_id:'123'},snapshot_age_seconds:32,freshness:{ca_regular:{current:2,min_observation_age_seconds:120,max_observation_age_seconds:360},PRIVATE:{current:3}},operator_report_current:true,secret:'PRIVATE'});
clean.recordRefresh({reason:'PRIVATE',transition:'newer'});const out=clean.export({},390),report=JSON.parse(out);
assert(out.length<=16384);assert(report.events.length<=50&&report.events.length>0);assert.equal(report.events.at(-1).refresh.reason,'manual');assert.equal(report.events.at(-1).refresh.freshness.ca_regular.current,2);assert(!out.includes('PRIVATE'));
clean.clear();assert.equal(JSON.parse(clean.export({},390)).events.length,0);
console.log('PASS D5 bounded sanitized refresh evidence');

for(const reason of ['initial','manual','periodic','visible','resume'])clean.recordRefresh({reason,transition:'unchanged',duration_ms:1,selection:{vehicle:'passenger',lane:'nexus'}});
assert.deepEqual(JSON.parse(clean.export({},390)).events.map(e=>e.refresh.reason),['initial','manual','periodic','visible','resume']);
