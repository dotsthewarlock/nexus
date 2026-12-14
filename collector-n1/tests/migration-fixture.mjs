import {collect} from '../collector.mjs';
import {keys,sources} from '../policy.mjs';
import {canonical,digest,LEGACY_REVISION} from '../migration.mjs';
import {fixture} from './fixtures.mjs';
export const TOKEN='synthetic-migration-token-0123456789abcdef';
export const REV='a'.repeat(40);
export async function legacy(now,age=26*3600000){
 const drained=now-age,at=drained-60000;
 const {snapshot}=await collect({previous:null,planned:keys,run:String(at),trigger:'schedule',deadline:at+90000,secret:'synthetic-key-not-secret',fetcher:async u=>fixture(u),now:()=>at});
 const workflowPaths=['.github/workflows/publish.yml','.github/workflows/probe-browser-access.yml','.github/workflows/tests.yml'];
 const inventory={schema:'nexus-legacy-inventory-v1',revision:LEGACY_REVISION,complete:true,workflows:workflowPaths.map(path=>({path,reviewed_revisions:[LEGACY_REVISION]}))};
 const proof={schema:'nexus-legacy-retirement-v1',revision:LEGACY_REVISION,inventory_digest:await digest(canonical(inventory)),watchdog_dispatch_disabled:true,manual_entrypoints_closed:true,rerun_paths_closed:true,pagination_complete:true,backoff_resolved:true,drained_at:drained,last_completion_at:at,workflows:workflowPaths.map((path,i)=>({path,workflow_id:i+1,state:'disabled_manually',nonterminal_runs:[],observed_at:now})),source_not_before:Object.fromEntries(keys.map(k=>[k,0])),group_not_before:Object.fromEntries([...new Set(keys.map(k=>sources[k].group))].map(k=>[k,0]))};
 const receipt={schema:'nexus-retirement-receipt-v1',legacy_revision:LEGACY_REVISION,inventory_digest:proof.inventory_digest,evidence_digest:await digest(canonical(proof)),drained_at:drained,last_completion_at:at,source_not_before:proof.source_not_before,group_not_before:proof.group_not_before,legacy_retired:true,backoff_resolved:true};
 const seed={action:'seed',snapshot,snapshot_digest:await digest(canonical(snapshot)),receipt};
 return {snapshot,inventory,proof,seed}
}
