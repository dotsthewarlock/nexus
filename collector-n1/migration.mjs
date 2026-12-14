// One-shot, authenticated migration; no remote workflow operations or provider I/O.
import {policy,keys,sources,MIN} from './policy.mjs';
import {validate,size,valueAt} from './snapshot.mjs';
import {object,time} from './adapters/common.mjs';
export const MIGRATION_PATH='/migration';
export const LEGACY_REVISION='37bdd3d70f30c39c245da2973c7792bf84c1d10a';
const groups=[...new Set(keys.map(k=>sources[k].group))];
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
function require(x){if(!x)throw Error('migration_rejected')}
const ownKeys=(x,ks)=>object(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
export function canonical(x){if(x===null||typeof x!=='object')return JSON.stringify(x);if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}'}
export async function digest(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('')}
export function adminRoute(request){const u=new URL(request.url);return u.pathname===MIGRATION_PATH&&!u.search&&request.method==='POST'&&!request.headers.has('Origin')&&/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type')??'')}
export async function authenticated(request,secret){
 if(!adminRoute(request)||typeof secret!=='string'||secret.length<32||secret.length>256)return false;
 const h=request.headers.get('Authorization')??'';if(!h.startsWith('Bearer ')||h.length>263)return false;
 const a=await digest(h.slice(7)),b=await digest(secret);let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0
}
export async function readCommand(request){
 const limit=policy.maxSnapshot+16384;require(request.body&&!(Number(request.headers.get('Content-Length'))>limit));const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,raw='';
 try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;require(n<=limit);raw+=decoder.decode(value,{stream:true})}raw+=decoder.decode();const x=JSON.parse(raw);require(object(x));return x}finally{try{await reader.cancel()}catch{}}
}
export const mode=s=>s.migration?.mode??'uninitialized';
export const ready=(s,env)=>env.NEXUS_COLLECT_ENABLED==='true'&&mode(s)==='active';
export function status(s,now,active,alarm,env){
 const m=s.migration;return {schema:'nexus-migration-status-v1',mode:mode(s),hard_enabled:env.NEXUS_COLLECT_ENABLED==='true',runtime_revision:/^[a-f0-9]{40}$/.test(env.NEXUS_REVISION??'')?env.NEXUS_REVISION:null,seed_digest:m?.digest??null,receipt_digest:m?.receipt_digest??null,sequence:s.sequence,lease:s.lease?{id:s.lease.id,deadline:s.lease.deadline}:null,in_flight:active,alarm,drained:!ready(s,env)&&!s.lease&&!active&&alarm===null,completed:s.completed,next:s.next,at:now,snapshot_at:s.snapshot?.generated_at??null}
}
// Explicitly attested external evidence: this function cannot verify GitHub or
// Cloudflare retirement by itself. Unknown unbounded backoff blocks the receipt.
export async function prepareSeed(command,now,secret='',adminSecret=''){
 require(ownKeys(command,['action','snapshot','snapshot_digest','receipt'])&&command.action==='seed');
 const p=command.receipt;
 require(ownKeys(p,['schema','legacy_revision','inventory_digest','evidence_digest','drained_at','last_completion_at','source_not_before','group_not_before','legacy_retired','backoff_resolved']));
 require(p.schema==='nexus-retirement-receipt-v1'&&p.legacy_revision===LEGACY_REVISION&&sha(p.inventory_digest)&&sha(p.evidence_digest)&&p.legacy_retired===true&&p.backoff_resolved===true);
 require(clock(p.drained_at)&&clock(p.last_completion_at)&&p.last_completion_at<=p.drained_at&&p.drained_at<=now&&now-p.drained_at<=48*60*MIN);
 require(ownKeys(p.source_not_before,keys)&&ownKeys(p.group_not_before,groups)&&[...Object.values(p.source_not_before),...Object.values(p.group_not_before)].every(clock));
 const snapshot=validate(command.snapshot,now,secret),generated=time(snapshot.generated_at);
 require(generated!==null&&generated<=p.drained_at&&now-generated<=48*60*MIN&&object(snapshot.collection)&&typeof snapshot.collection.run_id==='string'&&/^\d{1,20}$/.test(snapshot.collection.run_id));
 require(snapshot.collection.engine!=='nexus-n1');
 const raw=canonical(snapshot);require(sha(command.snapshot_digest)&&await digest(raw)===command.snapshot_digest&&(!adminSecret||!raw.includes(adminSecret)&&!raw.includes(encodeURIComponent(adminSecret))));
 require(Object.keys(snapshot.sources).length===keys.length&&keys.every(k=>Object.hasOwn(snapshot.sources,k)));
 // Only official source URLs, never an imported arbitrary link or a request URL with credentials.
 for(const k of keys){const m=snapshot.sources[k];require(m.url==null||sources[k].urls.includes(m.url));require(size(valueAt(snapshot,k))<=policy.maxSource);for(const field of ['retrieved_at','last_success_at'])if(m[field]!=null)require(time(m[field])!==null&&time(m[field])<=p.drained_at)}
 const receipt_digest=await digest(canonical(p)),attempts={},backoff={};
 // Unknown individual attempt clocks are conservatively charged at drain
 // time, including slow sources. A proven successful cache is not sufficient.
 for(const k of keys)attempts[k]=Math.max(p.source_not_before[k],p.drained_at+sources[k].cache*MIN);
 for(const g of groups)backoff[g]=Math.max(p.group_not_before[g],p.drained_at);
 return {snapshot,attempts,groups:backoff,completed:p.drained_at,next:p.drained_at+policy.target,migration:{mode:'seeded',digest:command.snapshot_digest,receipt_digest,drained_at:p.drained_at}}
}
export function installSeed(s,prepared){
 if(mode(s)==='seeded'&&s.migration.digest===prepared.migration.digest&&s.migration.receipt_digest===prepared.migration.receipt_digest)return false;
 require(mode(s)==='uninitialized'&&!s.lease&&!s.snapshot&&!s.sequence);Object.assign(s,prepared,{demand:null});return true
}
export function arm(s,command,env){
 require(ownKeys(command,['action','seed_digest','receipt_digest'])&&command.action==='activate'&&env.NEXUS_COLLECT_ENABLED==='true'&&mode(s)==='seeded'&&!s.lease&&s.snapshot&&command.seed_digest===s.migration.digest&&command.receipt_digest===s.migration.receipt_digest);
 s.migration.mode='active';return true
}
export function stop(s){s.migration={...s.migration,mode:'stopped'};s.demand=null}
export function rollbackExport(s,now,active,alarm,env){
 require(mode(s)==='stopped'&&!s.lease&&!active&&alarm===null&&s.snapshot);
 const receipt=status(s,now,active,alarm,env);return {schema:'nexus-reverse-handoff-v1',status:receipt,snapshot:s.snapshot,completed:s.completed,source_not_before:{...s.attempts},group_not_before:{...s.groups},legacy_not_before:Math.max(s.completed+policy.minimum,now,...Object.values(s.attempts),...Object.values(s.groups))}
}
