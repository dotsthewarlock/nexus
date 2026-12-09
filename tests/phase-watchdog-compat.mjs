// Run against exact recovered watchdog source with synthetic fetch only.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
const {createScheduler}=await import(pathToFileURL(process.argv[2]));
const plan=JSON.parse(readFileSync(process.argv[3],'utf8'));
let recent=0,off=0;
for(const min of plan.slots){
 const time=Date.UTC(2026,11,11,0,min),now=time+5000,expected=[18,38,58].includes(new Date(time).getUTCMinutes());
 let calls=0;
 const result=await createScheduler()({GITHUB_ACTIONS_TOKEN:'synthetic'},time,()=>now,async req=>{
  calls++;assert.equal(req.method,'GET');assert.equal(new URL(req.url).hostname,'dotsthewarlock.github.io');assert.equal(req.headers.has('Authorization'),false);
  return new Response(JSON.stringify({schema:'nexus-live-v2',generated_at:new Date(now-60000).toISOString()}));
 });
 assert.equal(result.reason,expected?'recent_public_snapshot':'outside_recovery_slot');
 assert.equal(calls,expected?1:0);
 if(expected)recent++;else off++;
}
assert.ok(recent>0&&off>0);
console.log('PASS exact recovery candidate suppresses recent native publication at collisions and rejects non-recovery slots',recent,off);
