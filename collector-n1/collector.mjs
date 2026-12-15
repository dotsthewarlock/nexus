import {collectorTap} from './cbp-diagnostics.mjs';
import {policy,sources,keys,configured,MIN,RETRY_MIN} from './policy.mjs';
import {cbp,cbsaHtml,cbsaCsv,hours,dwt} from './adapters/border.mjs';
import {ontario} from './adapters/ontario.mjs';
import {iso} from './adapters/common.mjs';
import {empty,assign,reuse,retain,trackers,validate,size} from './snapshot.mjs';
const attribution='Ontario 511 · Ontario Ministry of Transportation';
const parsers={cbp:[cbp],cbsa:[cbsaHtml,cbsaCsv],cbsa_hours:[hours],dwt:[dwt]};
const known=new Set(['rate_limited','http_4xx','http_5xx','http_other','timeout','transport','invalid_payload','deadline']);
class Failure extends Error{constructor(reason,until=0){super(reason);this.reason=reason;this.until=until}}
function retryAfter(h,now){if(!h)return now+RETRY_MIN;const v=/^\d+$/.test(h)?now+Number(h)*1000:Date.parse(h);return Number.isSafeInteger(v)?Math.max(now+RETRY_MIN,v):now+RETRY_MIN}
export async function request(url,{fetcher,now,deadline,onDiagnostic,discoveryTap}){
 const remaining=Math.min(policy.timeout,deadline-now());if(remaining<=0)throw new Failure('deadline');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),remaining);let reader,tap=null,tapOutcome='transport';try{tap=discoveryTap||collectorTap(onDiagnostic,now)}catch{}
 try{const r=await fetcher(url,{redirect:'manual',signal:controller.signal,headers:{Accept:'application/json,text/csv,text/html,*/*','User-Agent':'NexusCommuter/1 (public border wait feeds; no user identifiers)'}});
 try{tap?.response(r)}catch{tap=null}
 if(r.status===429)throw new Failure('rate_limited',retryAfter(r.headers.get('Retry-After'),now()));
 if(!r.ok)throw new Failure(r.status>=500?'http_5xx':r.status>=400?'http_4xx':'http_other');
 if(Number(r.headers.get('Content-Length'))>policy.maxBody||!r.body)throw new Failure('invalid_payload');
 reader=r.body.getReader();const decoder=new TextDecoder(),parts=[];let bytes=0;
 while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;try{tap?.chunk(value)}catch{tap=null}if(bytes>policy.maxBody)throw new Failure('invalid_payload');parts.push(decoder.decode(value,{stream:true}))}parts.push(decoder.decode());try{tap?.finish()}catch{tap=null}tapOutcome='ok';return parts.join('');
 }catch(e){tapOutcome=e instanceof Failure?e.reason:controller.signal.aborted?'timeout':'transport';if(e instanceof Failure)throw e;throw new Failure(tapOutcome)}finally{try{tap?.done(tapOutcome)}catch{}clearTimeout(timer);if(reader){try{await reader.cancel()}catch{}}}
}
export async function collect({previous,planned,run,trigger,deadline,secret='',fetcher=fetch,now=Date.now,onRateLimit=()=>{},captureCBP=false,discovery=null}){
 const snapshot=empty(now(),run,trigger,previous),events=[],outcomes={},rates={};let cbpDiagnostic=null;
 const add=(k,outcome,at)=>{if(events.length<64)events.push({source:k,outcome,at:iso(at)})};
 const meta=k=>({url:sources[k].urls[0],...(sources[k].group==='ontario'?{attribution}:{})});
 function deferred(k){if(reuse(snapshot,previous,k,now()))return;snapshot.sources[k]={...meta(k),status:'error',policy_deferred:true,error:'PolicyDeferred'};const t=previous?.sources?.[k]?.retrieved_at;if(t)snapshot.sources[k].retrieved_at=t;retain(snapshot,previous,k,now())}
 async function source(k){
  if(!configured(k,secret)){snapshot.sources[k]={...meta(k),status:'not_configured'};return}
  if(!planned.includes(k)||rates[sources[k].group]){deferred(k);return}
  const s=sources[k];let reason='deadline',attempts=0;
  for(let i=0;i<s.limit&&now()<deadline;i++){
   let url=s.urls[i];if(s.group==='ontario')url+='?'+new URLSearchParams({key:secret,format:'json',lang:'en'});
   attempts++;const start=now();let dt=null;try{if(discovery&&trigger==='schedule')dt=discovery.tap(k,i+1)}catch{}
   try{const raw=await request(url,{fetcher,now,deadline,discoveryTap:dt,onDiagnostic:captureCBP&&trigger==='schedule'&&k==='cbp'?d=>{cbpDiagnostic=d}:undefined});if(now()>=deadline)throw new Failure('deadline');let value,parseAt;try{parseAt=s.kind?now():null;value=s.kind?ontario(raw,s.kind,parseAt):parsers[k][i](raw);const serial=JSON.stringify(value);if(size(serial)>policy.maxSource||/(?:[?&]|\\u0026)(?:key|api_key|apikey|access_token|token|signature)=/i.test(serial)||secret&&(serial.includes(secret)||serial.includes(encodeURIComponent(secret))))throw Error('invalid_payload')}catch{throw new Failure('invalid_payload')}
   const at=now();assign(snapshot,k,value);snapshot.sources[k]={...meta(k),url:s.urls[i],status:'ok',retrieved_at:iso(at),last_success_at:iso(at),coverage:Object.keys(value).length};outcomes[k]={attempts,completed:at,ok:true};add(k,'ok',at);try{dt?.record('ok',parseAt)}catch{}return;
   }catch(e){reason=known.has(e.reason)?e.reason:'invalid_payload';add(k,reason,now());try{dt?.record(reason==='invalid_payload'?'invalid_payload':reason==='deadline'?'deadline':'not_attempted')}catch{}if(reason==='rate_limited'){rates[s.group]=e.until;await onRateLimit(s.group,e.until);break}if(reason==='deadline')break}
  }
  if(!attempts){deferred(k);return}
  const at=now();snapshot.sources[k]={...meta(k),status:'error',retrieved_at:iso(at),error:reason};outcomes[k]={attempts,completed:at,ok:false};retain(snapshot,previous,k,at)
 }
 // Independent provider groups run concurrently; endpoints in a group are
 // sequential so an observed 429 stops any remaining calls to that provider.
 const groups=Object.groupBy(keys,k=>sources[k].group);
 const settled=await Promise.allSettled(Object.values(groups).map(async ks=>{for(const k of ks)await source(k)}));
 if(settled.some(x=>x.status==='rejected'))throw Error('collection_unconfirmed');
 snapshot.generated_at=iso(now());await trackers(snapshot,previous);validate(snapshot,now(),secret);
 return {snapshot,outcomes,rates,events,...(cbpDiagnostic?{cbpDiagnostic}:{})};
}
