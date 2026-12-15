// One bounded, permission-gated diagnostic tap, using only bytes already read.
import {DiscoveryStore,trialConfig,phase,prepareResponse,BODY_CAP,CHUNK,MIB} from './source-discovery.mjs';
import {sources} from './policy.mjs';
import {privateJSON,tokenValid} from './cbp-diagnostics.mjs';
const HEADER=['content-type','content-length','content-encoding','last-modified','date','etag','cache-control','age','expires','vary','retry-after'];
const PARSER_BORDER='7c0465bda1ee554623bb24add5c2c2aac06f518c:ec10c20277bc2284468de1b21238e6438e0a75c1';
const PARSER_ONTARIO='4ae6ee393b763f7cc4d64153a036a9aa35cc55c5:ec10c20277bc2284468de1b21238e6438e0a75c1';
export const BUFFER=16*MIB;
export function configuredTrial(env){try{return env.NEXUS_DISCOVERY_ENABLED==='true'&&tokenValid(env.NEXUS_DISCOVERY_TOKEN)?trialConfig(JSON.parse(env.NEXUS_DISCOVERY_TRIAL)):null}catch{return null}}
export async function discoveryAuth(req,env){const t=env.NEXUS_DISCOVERY_TOKEN,h=req.headers.get('Authorization')||'';if(!tokenValid(t)||!h.startsWith('Bearer ')||h.length>135)return false;const e=new TextEncoder(),a=new Uint8Array(await crypto.subtle.digest('SHA-256',e.encode(t))),b=new Uint8Array(await crypto.subtle.digest('SHA-256',e.encode(h.slice(7))));let d=0;for(let i=0;i<a.length;i++)d|=a[i]^b[i];return d===0}
export function discoveryRoute(req){const u=new URL(req.url),p=u.searchParams;if(req.method!=='GET')return null;const only=ks=>[...p.keys()].every(k=>ks.includes(k)&&p.getAll(k).length===1);
 if(['/diagnostics/source','/diagnostics/source/compact'].includes(u.pathname)&&only(['after'])){const a=p.get('after')??'0';return /^\d{1,15}$/.test(a)?{kind:'discovery_private',view:u.pathname.endsWith('compact')?'compact':'manifest',after:Number(a)}:null}
 if(u.pathname==='/diagnostics/source/chunk'&&only(['source','hash','part'])&&/^[a-z0-9_]{1,40}$/.test(p.get('source')||'')&&/^[a-f0-9]{64}$/.test(p.get('hash')||'')&&/^[0-7]$/.test(p.get('part')||''))return {kind:'discovery_private',view:'chunk',source:p.get('source'),hash:p.get('hash'),part:Number(p.get('part'))};
 return null}
export function discoveryStore(storage,env){const config=configuredTrial(env),exists=storage.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='sd_trial'").toArray().length;if(!config&&!exists)return null;const ds=new DiscoveryStore(storage);if(config)ds.initialize(config);return ds}
export function captureSession(trial,now){
 let used=0;const records=[];
 return {records, tap(source,attempt){
 const started=now(),permitted=trial.sources.includes(source)&&phase(trial,started)==='active';let parts=[],held=0,bytes=0,http=null,headers={},capacity=false,complete=false,received=started,transport='transport',parse_at=null;
 const drop=()=>{used-=held;held=0;parts=[]};
 return {response(r){http=r.status;for(const k of HEADER){const v=r.headers.get(k);if(v&&v.length<=256)headers[k]=v}},chunk(v){bytes+=v.byteLength;if(!permitted||capacity)return;if(bytes>BODY_CAP){drop();return}if(used+v.byteLength>BUFFER){capacity=true;drop();return}parts.push(v.slice());held+=v.byteLength;used+=v.byteLength},finish(){complete=true},done(outcome){received=now();transport=outcome;if(!complete||bytes>BODY_CAP)drop()},record(normalization,parsedAt){parse_at=Number.isSafeInteger(parsedAt)?parsedAt:null;records.push({source,attempt,started,received,bytes,http,headers,capacity,complete,transport,normalization,parts,held,parse_at});parts=[];held=0}};
 }};
}
export async function persistDiscovery(ds,session,lease,revision,committed,snapshot,env,secret){
 const trial=ds.getTrial(),counts={attempts:0,complete:0,omitted:0,unavailable:0};if(!trial)return counts;
 for(const r of session.records){counts.attempts++;try{let body=null;if(r.complete&&!r.capacity&&r.held===r.bytes&&trial.sources.includes(r.source)&&phase(trial,r.started)==='active'&&r.bytes<=BODY_CAP){body=new Uint8Array(r.bytes);let offset=0;for(const p of r.parts){body.set(p,offset);offset+=p.length}}r.parts=[];const now=Date.now(),rec=await prepareResponse({...r,body,sequence:lease.id,run:lease.run,revision,parser:r.source.startsWith('ontario')?PARSER_ONTARIO:PARSER_BORDER},trial,now,[secret,env.NEXUS_DISCOVERY_TOKEN,env.NEXUS_CBP_DIAGNOSTICS_TOKEN,env.NEXUS_MIGRATION_TOKEN]);rec.meta.committed=committed;rec.meta.snapshot_at=snapshot.generated_at;rec.meta.parse_at=r.parse_at;const added=await ds.add(rec,now);if(added.status==='retained'&&added.reason==='complete')counts.complete++;else if(added.status==='metadata_capacity')counts.unavailable++;else counts.omitted++;}catch{counts.unavailable++}finally{r.parts=[]}}
 return counts
}
export function privateEvidence(ds,r,now,store){
 if(!ds)return privateJSON({error:'not_found'},404);
 if(r.view==='chunk'){const b=ds.chunk(r.source,r.hash,r.part,now);return b===null?privateJSON({error:'not_found'},404):new Response(b,{headers:{'Content-Type':'application/octet-stream','Cache-Control':'private, no-store','Content-Disposition':'attachment; filename="'+r.source+'-'+r.hash+'-'+r.part+'.bin"','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}})}
 const entries=r.view==='compact'?ds.compactPage(r.after,now):ds.manifest(r.after,now);
 if(r.view==='manifest')for(const e of entries){const m=e.meta,x=store.page(m.sequence-1,1)[0];if(x?.id===m.sequence&&x.snapshot?.collection?.run_id===m.run&&x.snapshot?.collection?.revision===m.revision&&x.snapshot.generated_at===m.snapshot_at){const s=x.snapshot.sources[m.source];e.association={snapshot_at:m.snapshot_at,source:s?.status??null,retrieved_at:s?.retrieved_at??null,coverage:s?.coverage??null};if(m.normalization==='ok'&&s?.status==='ok'&&!s.cache_reused&&!s.retained_previous){const p=sources[m.source].path;const value=x.snapshot[p[0]]?.[p[1]];if(value!==undefined)e.association.projection=value}}}
 return privateJSON({schema:r.view==='compact'?'nexus-source-compact-v2':'nexus-source-manifest-v2',trial:ds.getTrial(),entries,next_after:entries.at(-1)?.id??null})
}
