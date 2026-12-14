// Account-configured cold start. External execution fencing/backoff evidence is
// a release prerequisite, not something the collector can independently attest.
import {policy,keys,sources,MIN} from './policy.mjs';
const groups=[...new Set(keys.map(k=>sources[k].group))];
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(x,ks)=>object(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
export const enabled=env=>env.NEXUS_COLLECT_ENABLED==='true';
export const revision=env=>/^[a-f0-9]{40}$/.test(env.NEXUS_REVISION??'')?env.NEXUS_REVISION:null;
export const ready=(s,env)=>enabled(env)&&!!revision(env)&&s.cold_start?.stopped===false&&!s.migration;
export function startup(env,now){
 const raw=env.NEXUS_STARTUP;
 if(!enabled(env)||!revision(env)||typeof raw!=='string'||raw.length>4096)throw Error('startup_configuration_required');
 const c=JSON.parse(raw),d=c?.legacy_drained_at;
 if(!own(c,['legacy_drained_at','fence_verified','backoff_resolved','source_not_before','group_not_before'])||c.fence_verified!==true||c.backoff_resolved!==true||!clock(d)||d===0||d>now||now-d>48*60*MIN||!own(c.source_not_before,keys)||!own(c.group_not_before,groups)||![...Object.values(c.source_not_before),...Object.values(c.group_not_before)].every(clock))throw Error('startup_configuration_invalid');
 return c;
}
export function initialize(s,c){
 if(s.cold_start||s.migration||s.sequence||s.lease||s.snapshot||s.completed||s.next||Object.keys(s.attempts).length||Object.keys(s.groups).length)throw Error('existing_state_not_cold');
 const d=c.legacy_drained_at;
 s.attempts=Object.fromEntries(keys.map(k=>[k,Math.max(c.source_not_before[k],d+sources[k].cache*MIN)]));
 s.groups=Object.fromEntries(groups.map(g=>[g,Math.max(c.group_not_before[g],d)]));
 s.completed=d;s.next=d+policy.target;s.demand=null;
 s.cold_start={legacy_drained_at:d,stopped:false};
}
export function latchStop(s){if(s.cold_start)s.cold_start.stopped=true;s.demand=null}
export function status(s,now,active,alarm,env){
 const hard=enabled(env),stopped=s.cold_start?.stopped===true;
 const mode=s.migration?'blocked':stopped?'stopped':s.cold_start?ready(s,env)?'active':'stopping':hard?'awaiting_startup':'uninitialized';
 const drained=!hard&&!s.migration&&(!s.cold_start||stopped)&&!s.lease&&!active&&alarm===null;
 return {schema:'nexus-cold-status-v1',mode,hard_enabled:hard,runtime_revision:revision(env),sequence:s.sequence,lease:s.lease?{id:s.lease.id,deadline:s.lease.deadline}:null,in_flight:active,alarm,drained,completed:s.completed,next:s.next,at:now,snapshot_at:s.snapshot?.generated_at??null,source_not_before:{...s.attempts},group_not_before:{...s.groups},legacy_not_before:Math.max(now,s.completed+policy.minimum,...Object.values(s.attempts),...Object.values(s.groups))};
}
