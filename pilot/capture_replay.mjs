// Read only the explicitly supplied archives. Assembly times are a proxy,
// not proof of actual publication or user visibility. Never bridge gaps.
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {IDS,classify} from '../modules/observations.mjs';
const D=createRequire(import.meta.url)('../decision.js');
const [dir,output]=process.argv.slice(2);if(!dir||!output)throw Error('Usage: capture_replay.mjs archive-directory report.json');
const byRun=new Map();for(const n of fs.readdirSync(dir).filter(n=>n.endsWith('.json'))){const d=JSON.parse(fs.readFileSync(path.join(dir,n)));const id=d.collection?.run_id;if(d.schema!=='nexus-live-v2'||!/^\d{1,20}$/.test(id)||!Number.isFinite(Date.parse(d.generated_at)))continue;if(byRun.has(id)&&JSON.stringify(byRun.get(id))!==JSON.stringify(d))throw Error('Conflicting archive');byRun.set(id,d)}
const docs=[...byRun.values()].sort((a,b)=>Date.parse(a.generated_at)-Date.parse(b.generated_at));
const configs=[['ca','passenger','regular'],['us','passenger','regular'],['us','passenger','nexus'],['us','passenger','ready'],['ca','commercial','regular'],['us','commercial','regular'],['us','commercial','fast']];
const coverage=Object.fromEntries(configs.map(c=>[c.join('.'),{comparable_ms:0,one_ms:0}]));const schedules={within:0,outside:0,unknown:0};let duration=0,intervals=0;
for(const d of docs)for(const id of IDS){const k=D.nextNexusSchedule(d,id,'ca',Date.parse(d.generated_at)).kind;schedules[k in schedules?k:'unknown']++}
for(let i=0;i<docs.length-1;i++){const d=docs[i],next=docs[i+1];if(next.collection?.previous_snapshot_at!==d.generated_at)continue;const start=Date.parse(d.generated_at),end=Date.parse(next.generated_at);if(end<=start)continue;intervals++;duration+=end-start;
 for(let now=start;now<end;now+=1000){const dt=Math.min(1000,end-now);for(const c of configs){const n=IDS.filter(id=>classify(d,id,...c,D,now,20).kind==='current').length;const v=coverage[c.join('.')];if(n>=2)v.comparable_ms+=dt;if(n>=1)v.one_ms+=dt;}}
}
const result={schema:'nexus-capture-replay-v1',snapshots:docs.length,linked_intervals:intervals,assembly_proxy_minutes:duration/60000,resolution_seconds:1,method:'Unchanged live classifier; assembly boundaries are not actual public visibility; excludes unlinked gaps; no counterfactual polling or freshness change.',published_schedule_snapshot_counts:schedules,availability:Object.fromEntries(Object.entries(coverage).map(([k,v])=>[k,{comparable_percent:duration?+(100*v.comparable_ms/duration).toFixed(2):null,one_percent:duration?+(100*v.one_ms/duration).toFixed(2):null}]))};fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
