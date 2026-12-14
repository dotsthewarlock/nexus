// Pure durable admission state transitions; tests use deterministic clocks.
import {policy,sources,keys,configured,MIN,RETRY_MIN} from './policy.mjs';
import {time} from './adapters/common.mjs';
export function earliest(s,k){const cache=time(s.snapshot?.sources?.[k]?.last_success_at??s.snapshot?.sources?.[k]?.retrieved_at);return Math.max(s.completed? s.completed+policy.minimum:0,s.attempts[k]??0,s.groups[sources[k].group]??0,cache===null?0:cache+sources[k].cache*MIN)}
export function due(s,now,key){return !s.lease&&now>=s.completed+(s.completed?policy.minimum:0)?keys.filter(k=>configured(k,key)&&now>=earliest(s,k)):[]}
export function nextWake(s,now,key){if(s.lease)return Math.max(now+1000,s.lease.deadline);return Math.max(now+1000,s.next||0,Math.min(...keys.filter(k=>configured(k,key)).map(k=>earliest(s,k))))}
export function recover(s,now){if(!s.lease||now<s.lease.deadline)return false;s.completed=Math.max(s.completed,s.lease.deadline);s.next=s.completed+policy.target;s.lease=null;s.demand=null;return true}
export function claim(s,planned,now,trigger,key){
 if(s.lease||!planned.length||planned.some(k=>!due(s,now,key).includes(k))||new Set(planned).size!==planned.length)throw Error('invalid_claim');
 const id=++s.sequence,deadline=now+policy.deadline;
 const lease={id,run:String(now),started:now,deadline,trigger,planned:[...planned],priorAttempts:{...s.attempts},priorGroups:{...s.groups},rates:{}};
 for(const k of planned){const spec=sources[k];s.attempts[k]=deadline+spec.cache*MIN;s.groups[spec.group]=Math.max(s.groups[spec.group]??0,deadline+RETRY_MIN)}
 s.lease=lease;s.demand=null;return lease;
}
export function rate(s,id,group,until){if(s.lease?.id!==id||!Number.isSafeInteger(until)||!s.lease.planned.some(k=>sources[k].group===group))throw Error('invalid_rate');s.lease.rates[group]=Math.max(s.lease.rates[group]??0,until);s.groups[group]=Math.max(s.groups[group]??0,until)}
export function finish(s,id,result,now){
 const l=s.lease;if(l?.id!==id||now>l.deadline||now<l.started)throw Error('lease_expired');
 for(const [k,o] of Object.entries(result.outcomes)){if(!l.planned.includes(k)||!Number.isInteger(o.attempts)||o.attempts<1||o.attempts>sources[k].limit||!Number.isSafeInteger(o.completed)||o.completed<l.started||o.completed>now)throw Error('invalid_outcome')}
 if(!Object.keys(result.outcomes).length)throw Error('no_collection');
 const attempts={...l.priorAttempts};for(const [k,o] of Object.entries(result.outcomes))attempts[k]=Math.max(attempts[k]??0,o.completed+sources[k].cache*MIN);
 const groups={...l.priorGroups};for(const [g,v] of Object.entries(l.rates))groups[g]=Math.max(groups[g]??0,v);
 s.attempts=attempts;s.groups=groups;s.snapshot=result.snapshot;s.completed=now;s.next=now+policy.target;s.lease=null;s.demand=null;return s.next;
}
