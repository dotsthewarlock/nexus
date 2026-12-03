const assert=require('node:assert/strict');
const {createClientDiagnostics}=require('../modules/diagnostics.mjs');
let t=0;const d=createClientDiagnostics(()=>t);
d.add('SECRET_VALUE');for(let i=0;i<60;i++){t+=1000;d.add('refresh_ok')}
let x=JSON.parse(d.export({vehicle:'PRIVATE',lane:'PRIVATE',data:{generated_at:'PRIVATE',collection:{run_id:'PRIVATE'},sources:{api:'PRIVATE'}}},390));
assert.equal(x.events.length,50);assert.equal(x.events[0].elapsed_seconds,11);assert.equal(x.snapshot.assembled_at,null);assert.equal(x.snapshot.run_id,null);assert.equal(x.selection.vehicle,null);assert.equal(x.selection.lane,null);assert.equal(x.viewport,'compact');assert(!JSON.stringify(x).includes('PRIVATE'));assert(!JSON.stringify(x).includes('SECRET'));
x=JSON.parse(d.export({vehicle:'passenger',lane:'nexus',data:{generated_at:'2026-12-01T12:00:00Z',collection:{run_id:'123'}}},840));assert.equal(x.snapshot.run_id,'123');assert.equal(x.viewport,'expanded');assert.equal(x.selection.lane,'nexus');d.clear();assert.equal(JSON.parse(d.export({},390)).events.length,0);console.log('PASS bounded allowlisted client diagnostics');
