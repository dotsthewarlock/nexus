// Offline only. Reads reviewed JSON files and emits commands/plans; never sends
// a request, reads credentials, enables a workflow, or changes infrastructure.
import {readFileSync} from 'node:fs';
import {canonical,digest,prepareSeed,LEGACY_REVISION} from '../migration.mjs';
import {policy,keys,sources} from '../policy.mjs';
import {validate} from '../snapshot.mjs';
const check=x=>{if(!x)throw Error('handoff_rejected')};
const parse=path=>{const data=readFileSync(path);check(data.length<=8*1024*1024);return JSON.parse(data)};
const groups=[...new Set(keys.map(k=>sources[k].group))];
const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export async function forward(snapshot,inventory,proof,now=Date.now()){
 check(inventory.schema==='nexus-legacy-inventory-v1'&&inventory.revision===LEGACY_REVISION&&inventory.complete===true&&Array.isArray(inventory.workflows)&&inventory.workflows.length>=3);
 const required=['.github/workflows/publish.yml','.github/workflows/probe-browser-access.yml','.github/workflows/tests.yml'];
 const paths=inventory.workflows.map(w=>w.path);check(new Set(paths).size===paths.length&&required.every(p=>paths.includes(p)));
 check(inventory.workflows.every(w=>typeof w.path==='string'&&/^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(w.path)&&Array.isArray(w.reviewed_revisions)&&w.reviewed_revisions.length&&w.reviewed_revisions.every(sha)));
 check(proof.schema==='nexus-legacy-retirement-v1'&&proof.revision===LEGACY_REVISION&&proof.inventory_digest===await digest(canonical(inventory))&&proof.watchdog_dispatch_disabled===true&&proof.manual_entrypoints_closed===true&&proof.rerun_paths_closed===true&&proof.pagination_complete===true&&proof.backoff_resolved===true);
 check(Array.isArray(proof.workflows)&&proof.workflows.length===paths.length&&new Set(proof.workflows.map(w=>w.path)).size===paths.length);
 check(proof.workflows.every(w=>paths.includes(w.path)&&Number.isSafeInteger(w.workflow_id)&&w.workflow_id>0&&['disabled_manually','disabled_inactivity','deleted_verified_nonrerunnable'].includes(w.state)&&Array.isArray(w.nonterminal_runs)&&w.nonterminal_runs.length===0&&Number.isSafeInteger(w.observed_at)&&w.observed_at>=proof.drained_at&&w.observed_at<=now));
 check(Number.isSafeInteger(proof.drained_at)&&Number.isSafeInteger(proof.last_completion_at)&&proof.drained_at<=now&&proof.last_completion_at<=proof.drained_at);
 const receipt={schema:'nexus-retirement-receipt-v1',legacy_revision:LEGACY_REVISION,inventory_digest:proof.inventory_digest,evidence_digest:await digest(canonical(proof)),drained_at:proof.drained_at,last_completion_at:proof.last_completion_at,source_not_before:proof.source_not_before,group_not_before:proof.group_not_before,legacy_retired:true,backoff_resolved:true};
 const command={action:'seed',snapshot,snapshot_digest:await digest(canonical(snapshot)),receipt};await prepareSeed(command,now);return command
}
export async function reverse(handoff,now=Date.now()){
 check(handoff.schema==='nexus-reverse-handoff-v1'&&handoff.status?.mode==='stopped'&&handoff.status.drained===true&&handoff.status.hard_enabled===false&&!handoff.status.lease&&!handoff.status.in_flight&&handoff.status.alarm===null&&sha(handoff.status.runtime_revision)&&hash(handoff.status.seed_digest)&&hash(handoff.status.receipt_digest));
 check(Number.isSafeInteger(handoff.status.at)&&handoff.status.at<=now&&now-handoff.status.at<=15*60000&&handoff.status.completed===handoff.completed&&Number.isSafeInteger(handoff.completed)&&handoff.completed<=now);
 const s=validate(handoff.snapshot,now);check(s.generated_at===handoff.status.snapshot_at);
 const a=handoff.source_not_before,g=handoff.group_not_before;check(a&&g&&keys.every(k=>Object.hasOwn(a,k))&&groups.every(k=>Object.hasOwn(g,k)));
 const clocks=[...Object.values(a),...Object.values(g)];check(clocks.every(x=>Number.isSafeInteger(x)&&x>=0));
 const until=Math.max(handoff.completed+policy.minimum,handoff.status.at,...clocks);check(handoff.legacy_not_before===until);
 return {schema:'nexus-guarded-reverse-plan-v1',legacy_revision:LEGACY_REVISION,replacement_revision:handoff.status.runtime_revision,snapshot:s,snapshot_digest:await digest(canonical(s)),legacy_not_before:until,eligible_by_clock:now>=until,requires:['verify replacement remains disabled and drained','publish frozen latest snapshot with exact identity before restoring legacy','verify legacy path and rollback revision','reenable only with explicit authority after cooldown']}
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 try{const [mode,...paths]=process.argv.slice(2);let output;if(mode==='forward'&&paths.length===3)output=await forward(...paths.map(parse));else if(mode==='reverse'&&paths.length===1)output=await reverse(parse(paths[0]));else throw Error('usage');console.log(JSON.stringify(output,null,2))}catch{console.error('Handoff rejected: review required inputs and retirement evidence.');process.exitCode=1}
}
