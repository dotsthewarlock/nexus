import {authorized,privateJSON,privateRoute,captureEnabled,prepareDiagnostic,CbpDiagnosticStore} from './cbp-diagnostics.mjs';
import {configuredTrial,discoveryAuth,discoveryRoute,discoveryStore,captureSession,persistDiscovery,privateEvidence} from './discovery-integration.mjs';
import {phase} from './source-discovery.mjs';
import {policy,MIN} from './policy.mjs';
import {Store} from './storage.mjs';
import {claim,due,recover,finish,rate,nextWake} from './state.mjs';
import {collect} from './collector.mjs';
import {evidence,note} from './diagnostics.mjs';
import {validate} from './snapshot.mjs';
import {enabled,ready,startup,initialize,latchStop,status} from './lifecycle.mjs';
import {capturePage} from './export.mjs';

const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'X-Nexus-Refresh, Retry-After','X-Content-Type-Options':'nosniff'};
export function json(value,status=200,extra={}){return new Response(JSON.stringify(value),{status,headers:{...headers,...extra}})}
export function route(request){const u=new URL(request.url);if(request.method!=='GET')return null;const privateResult=discoveryRoute(request)||privateRoute(request);if(privateResult)return privateResult;if(u.pathname==='/status'&&!u.search)return {kind:'status'};if(u.pathname==='/data/live.json'&&[...u.searchParams.keys()].every(k=>k==='ts'))return {kind:'snapshot'};if((u.pathname==='/evidence'||u.pathname==='/data/capture-history.json')&&[...u.searchParams.keys()].every(k=>k==='after'||k==='limit')){const a=u.searchParams.get('after')??'0',l=u.searchParams.get('limit')??'4';if(!/^\d{1,15}$/.test(a)||!/^[1-4]$/.test(l)||u.searchParams.getAll('after').length>1||u.searchParams.getAll('limit').length>1)return null;return {kind:u.pathname==='/evidence'?'evidence':'capture',after:Number(a),limit:Number(l)}}return null}
export class NexusCollector {
 constructor(ctx,env){this.ctx=ctx;this.env=env;this.store=new Store(ctx.storage);this.active=false}
 get secret(){return String(this.env.ONTARIO_511_API_KEY??'').trim()}
 async ensureAlarm(at,earlier=false){const old=await this.ctx.storage.getAlarm();if(old===null||earlier&&old>at||!earlier&&old!==at)await this.ctx.storage.setAlarm(at)}
 async settleStopped(){
  let s=this.store.read(),now=Date.now();
  if(!enabled(this.env)&&s.cold_start&&!s.cold_start.stopped){this.store.change(latchStop);await this.ctx.storage.sync();s=this.store.read()}
  if(!ready(s,this.env)&&!this.active){
   if(s.lease&&now>=s.lease.deadline){this.store.change(x=>recover(x,now));s=this.store.read()}
   if(!s.lease)await this.ctx.storage.deleteAlarm();
   else await this.ensureAlarm(s.lease.deadline);
  }
  return s;
 }
 async tick(){
  return await this.ctx.blockConcurrencyWhile(async()=>{try{
   let s=this.store.read();
   try{discoveryStore(this.ctx.storage,this.env)?.prune(Date.now())}catch{note('source_discovery_cleanup_unavailable')}
   if(!enabled(this.env)){await this.settleStopped();return json({ok:true})}
   if(!s.cold_start){
    const c=startup(this.env,Date.now()),trial=structuredClone(s);
    initialize(trial,c);
    // Pre-arm before committing initial clocks; cron retries a failed bootstrap.
    await this.ensureAlarm(nextWake(trial,Date.now(),this.secret),true);
    this.store.change(x=>initialize(x,c));await this.ctx.storage.sync();s=this.store.read();
   }
   if(!ready(s,this.env)){await this.settleStopped();return json({error:'collection_not_enabled'},409)}
   if(!this.active)await this.ensureAlarm(nextWake(s,Date.now(),this.secret),true);
   return json({ok:true})
  }catch{return json({error:'startup_or_schedule_rejected'},409)}})
 }
 async fetch(request){
  const u=new URL(request.url);if(request.method==='POST'&&u.pathname==='/internal/tick'&&!u.search)return this.tick();
  const r=route(request);if(!r)return json({error:'not_found'},404);
  if(r.kind==='discovery_private'){try{if(!await discoveryAuth(request,this.env))return privateJSON({error:'not_found'},404);return privateEvidence(discoveryStore(this.ctx.storage,{}),r,Date.now(),this.store)}catch{return privateJSON({error:'diagnostics_unavailable'},503)}}
  if(r.kind==='cbp_private'){try{if(!await authorized(request,this.env))return privateJSON({error:'not_found'},404);const rec=new CbpDiagnosticStore(this.ctx.storage).page(r.after,Date.now());let normalized=null;if(rec){const x=this.store.page(rec.meta.sequence-1,1)[0];if(x?.id===rec.meta.sequence&&x.snapshot?.collection?.run_id===rec.meta.run)normalized={snapshot_at:x.snapshot.generated_at,source:x.snapshot.sources.cbp,directions:x.snapshot.directions.us}}return privateJSON({schema:'nexus-source-evidence-v1',source:'cbp',entries:rec?[{...rec,normalized}]:[],next_after:rec?.meta.sequence??null})}catch{return privateJSON({error:'diagnostics_unavailable'},503)}}
  if(r.kind==='status')return json(status(this.store.read(),Date.now(),this.active,await this.ctx.storage.getAlarm(),this.env));
  if(r.kind==='evidence'||r.kind==='capture'){try{const entries=this.store.page(r.after,r.limit),next=entries.at(-1)?.id??null;return json(r.kind==='capture'?{...capturePage(entries,Date.now()),next_after:next}:{schema:'nexus-n1-evidence-v1',entries,next_after:next})}catch{return json({error:'evidence_unavailable'},503)}}
  let s=this.store.read(),refresh='disabled';
  if(ready(s,this.env)){
   refresh='cached';
   try{await this.ctx.blockConcurrencyWhile(async()=>{
    s=this.store.read();const now=Date.now();
    if(!ready(s,this.env)){refresh='disabled';return}
    if(this.active||s.lease&&now<s.lease.deadline){refresh='in_progress';return}
    if(s.lease){await this.ensureAlarm(now+1000,true);refresh='recovery_pending';return}
    if(due(s,now,this.secret).length){if(!s.demand){await this.ensureAlarm(now+100,true);this.store.change(x=>{if(!x.lease)x.demand=now})}refresh='requested'}
    else await this.ensureAlarm(nextWake(s,now,this.secret),true);
   })}catch{refresh='unavailable';note('demand_schedule_unavailable')}
  }
  return s.snapshot?json(s.snapshot,200,{'X-Nexus-Refresh':refresh}):json({error:'snapshot_unavailable'},503,{'X-Nexus-Refresh':refresh,'Retry-After':'5'});
 }
 async alarm(){
  let lease=null,previous=null;
  await this.ctx.blockConcurrencyWhile(async()=>{
   let s=this.store.read();const now=Date.now();
   if(!ready(s,this.env)){await this.settleStopped();return}
   if(this.active){await this.ensureAlarm(Math.max(now+1000,s.lease?.deadline??now+1000));return}
   if(s.lease){if(now<s.lease.deadline){await this.ensureAlarm(nextWake(s,now,this.secret));return}
    this.store.change(x=>recover(x,now));s=this.store.read();note('interrupted_collection_recovered')}
   const planned=due(s,now,this.secret);
   if(!planned.length||!s.demand&&now<s.next){await this.ensureAlarm(nextWake(s,now,this.secret));return}
   // Arm recovery before claiming. If the process stops between these writes,
   // an alarm may run but no request has been made. Persist claim before I/O.
   await this.ensureAlarm(now+policy.deadline);
   lease=this.store.change(x=>claim(x,planned,now,s.demand?'demand':'schedule',this.secret));
   previous=s.snapshot;this.active=true;
  });
  if(!lease)return;
  try{
   await this.ctx.storage.sync();
   let ds=null,discovery=null;try{ds=discoveryStore(this.ctx.storage,this.env);const t=ds?.getTrial(),config=configuredTrial(this.env);if(config&&t&&lease.trigger==='schedule'&&phase(t,Date.now())!=='inactive')discovery=captureSession(t,Date.now)}catch{note('source_discovery_unavailable')}
   const result=await collect({previous,planned:lease.planned,run:lease.run,trigger:lease.trigger,deadline:lease.deadline,secret:this.secret,captureCBP:!this.env.NEXUS_DISCOVERY_TRIAL&&captureEnabled(this.env),discovery,onRateLimit:(g,t)=>{this.store.change(s=>rate(s,lease.id,g,t));return this.ctx.storage.sync()}});
   const now=Date.now();result.snapshot.collection.engine='nexus-n1';
   if(/^[a-f0-9]{40}$/.test(this.env.NEXUS_REVISION??''))result.snapshot.collection.revision=this.env.NEXUS_REVISION;
   validate(result.snapshot,now,this.secret);
   const next=this.store.change(s=>finish(s,lease.id,result,now));
   // Publication is the atomic commit; optional evidence cannot roll it back.
   await this.ctx.storage.sync();
   try{if(!this.store.evidence(lease.id,now,evidence(lease,result,now,this.env.NEXUS_REVISION)))note('evidence_unavailable')}catch{note('evidence_unavailable')}
   try{await this.ctx.blockConcurrencyWhile(async()=>{if(ready(this.store.read(),this.env))await this.ensureAlarm(next);else await this.ctx.storage.deleteAlarm()})}catch{note('next_alarm_unconfirmed');throw Error('alarm_unconfirmed')}
   // Optional capture after the normal commit and next-alarm confirmation.
   // Never let diagnostic errors affect lease, current state or provider policy.
   if(ds&&discovery){try{const counts=await persistDiscovery(ds,discovery,lease,this.env.NEXUS_REVISION,now,result.snapshot,this.env,this.secret);if(counts.unavailable)note('source_discovery_omitted')}catch{note('source_discovery_unavailable')}}
   if(!this.env.NEXUS_DISCOVERY_TRIAL&&captureEnabled(this.env)){try{const ds=new CbpDiagnosticStore(this.ctx.storage);const rec=await prepareDiagnostic(result.cbpDiagnostic,lease,this.env.NEXUS_REVISION,now,result.snapshot,this.env,this.secret);if(rec){if(!ds.add(rec,now))note('cbp_diagnostic_omitted')}else ds.prune(now)}catch{note('cbp_diagnostic_unavailable')}}
  }catch{
   // Keep the lease and provisional attempt clocks on any uncertain execution.
   // The pre-armed recovery alarm safely restores eligibility later.
   note('collection_or_schedule_unconfirmed');
   await this.ctx.blockConcurrencyWhile(async()=>{const s=this.store.read();if(ready(s,this.env)||s.lease)await this.ensureAlarm(nextWake(s,Date.now(),this.secret));else await this.ctx.storage.deleteAlarm()});
  }finally{this.active=false}
 }
}
