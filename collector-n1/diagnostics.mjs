import {policy} from './policy.mjs';
import {size} from './snapshot.mjs';
import {iso} from './adapters/common.mjs';
export function evidence(lease,result,now,revision){
 const debug={schema:'nexus-n1-diagnostics-v1',engine:'nexus-n1',run_id:lease.run,revision:/^[a-f0-9]{40}$/.test(revision??'')?revision:null,trigger:lease.trigger,started_at:iso(lease.started),completed_at:iso(now),duration_ms:now-lease.started,attempts:result.events.map(({source,outcome,at})=>({source,outcome,at})),rates:Object.fromEntries(Object.entries(result.rates).map(([k,v])=>[k,iso(v)]))};
 return {snapshot:result.snapshot,diagnostics:size(debug)<=policy.diagnosticBytes?debug:null};
}
export function note(reason){try{console.log('Nexus N1: '+reason)}catch{}}
