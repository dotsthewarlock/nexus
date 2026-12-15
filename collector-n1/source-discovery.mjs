// Bounded private evidence storage; no network or scheduling dependency.
// Explicit source permission and fixed trial clock are required before storage.
export const MIB=1048576, BODY_CAP=8000000, CHUNK=MIB, REF_CAP=4096, META_CAP=16*MIB;
export const ACQUIRE=48*3600000, REVIEW=7*86400000, COMPACT_TTL=30*86400000, COMPACT_ROWS=40000;
export const allocations=Object.freeze({cbp:96*MIB,cbsa:48*MIB,dwt:16*MIB,cbsa_hours:16*MIB,ontario:64*MIB});
export const budget=256*MIB;
const groups=Object.freeze({cbp:'cbp',cbsa:'cbsa',dwt:'dwt',cbsa_hours:'cbsa_hours',ontario511:'ontario',ontario511_construction:'ontario',ontario511_road_conditions:'ontario',ontario511_alerts:'ontario'});
const own=(o,k)=>Object.hasOwn(o,k), enc=new TextEncoder(), dec=new TextDecoder(), size=x=>enc.encode(x).length;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x), revision=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const outcomes=new Set(['ok','rate_limited','http_4xx','http_5xx','http_other','timeout','transport','invalid_payload','deadline','incomplete']);
const headers=['content-type','content-length','content-encoding','last-modified','date','etag','cache-control','age','expires','vary','retry-after'];
const reasons=new Set(['complete','not_read','incomplete','oversize','sensitive_omitted','capacity_omitted','permission_omitted','inactive','storage_unavailable']);
export function trialConfig(t){
 if(!t||!revision(t.id)||!integer(t.start)||!integer(t.start+ACQUIRE+REVIEW)||!Array.isArray(t.sources)||!t.sources.length||t.sources.length>8||new Set(t.sources).size!==t.sources.length||t.sources.some(s=>!own(groups,s)))throw Error('invalid trial');
 return {id:t.id,start:t.start,end:t.start+ACQUIRE,expires:t.start+ACQUIRE+REVIEW,sources:[...t.sources].sort()};
}
export function phase(t,now){return !t||!integer(now)||now<t.start?'inactive':now<t.end?'active':now<t.expires?'frozen':'expired'}
export async function fingerprint(body){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',body)),v=>v.toString(16).padStart(2,'0')).join('')}
// Body is a single bounded decoded response, never a list of concurrent provider bodies.
export async function prepareResponse(input,trial,now,secrets=[]){
 if(!input||!own(groups,input.source)||!integer(input.sequence)||input.sequence===0||!integer(input.attempt)||input.attempt<1||input.attempt>(input.source==='cbsa'?2:1)||!revision(input.revision)||typeof input.run!=='string'||!/^\d{1,20}$/.test(input.run)||!integer(input.started)||!integer(input.received)||input.received<input.started||input.received>now||!integer(input.bytes)||!outcomes.has(input.transport))throw Error('invalid response identity');
 const config=trialConfig(trial),sensitive=x=>secrets.some(s=>typeof s==='string'&&s.length>0&&(x.includes(s)||x.includes(encodeURIComponent(s))))||/(?:[?&]|\\u0026)(?:api_?key|access_token|token|signature)=/i.test(x);
 const safe={};for(const k of headers){const v=input.headers?.[k];if(typeof v==='string'&&v.length<=256&&!sensitive(v))safe[k]=v}
 const m={schema:'nexus-source-capture-v2',trial:config.id,source:input.source,sequence:input.sequence,attempt:input.attempt,revision:input.revision,run:input.run,started:input.started,received:input.received,bytes:input.bytes,http:Number.isInteger(input.http)&&input.http>=100&&input.http<=599?input.http:null,transport:input.transport,headers:safe,normalization:['ok','invalid_payload','deadline','not_attempted'].includes(input.normalization)?input.normalization:'not_attempted',parser:typeof input.parser==='string'&&/^[a-f0-9]{40}:[a-f0-9]{40}$/.test(input.parser)?input.parser:null,hash:null,reason:'not_read'};
 let body=input.body instanceof Uint8Array?input.body:null;
 if(phase(config,now)!=='active'||phase(config,input.started)!=='active'||input.received>=config.end){m.reason='inactive';body=null}
 else if(!config.sources.includes(input.source)){m.reason='permission_omitted';body=null}
 else if(input.capacity){m.reason='capacity_omitted';body=null}
 else if(input.bytes>BODY_CAP){m.reason='oversize';body=null}
 else if(input.transport!=='ok'||!input.complete||!body||body.byteLength!==input.bytes){m.reason=input.bytes?'incomplete':'not_read';body=null}
 else if(sensitive(dec.decode(body))){m.reason='sensitive_omitted';body=null}
 else{m.hash=await fingerprint(body);m.reason='complete'}
 return {meta:m,body};
}
export class DiscoveryStore{
 constructor(storage){this.storage=storage;this.sql=storage.sql;const q=this.sql;
  q.exec('CREATE TABLE IF NOT EXISTS sd_trial (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL)');
  q.exec('CREATE TABLE IF NOT EXISTS sd_usage (bucket TEXT PRIMARY KEY, bytes INTEGER NOT NULL, refs INTEGER NOT NULL)');
  q.exec('CREATE TABLE IF NOT EXISTS sd_sample (source TEXT NOT NULL, hash TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(source,hash))');
  q.exec('CREATE TABLE IF NOT EXISTS sd_chunk (source TEXT NOT NULL, hash TEXT NOT NULL, part INTEGER NOT NULL, body BLOB NOT NULL, PRIMARY KEY(source,hash,part))');
  q.exec('CREATE TABLE IF NOT EXISTS sd_capture (id INTEGER PRIMARY KEY, source TEXT NOT NULL, sequence INTEGER NOT NULL, attempt INTEGER NOT NULL, bytes INTEGER NOT NULL, meta TEXT NOT NULL, UNIQUE(source,sequence,attempt))');
  q.exec('CREATE TABLE IF NOT EXISTS sd_compact (id INTEGER PRIMARY KEY, source TEXT NOT NULL, sequence INTEGER NOT NULL, attempt INTEGER NOT NULL, at INTEGER NOT NULL, bytes INTEGER NOT NULL, meta TEXT NOT NULL, UNIQUE(source,sequence,attempt))');
  q.exec('CREATE INDEX IF NOT EXISTS sd_compact_at ON sd_compact(at,id)');
 }
 getTrial(){const r=this.sql.exec('SELECT body FROM sd_trial WHERE id=1').toArray()[0];return r?JSON.parse(r.body):null}
 initialize(config){const t=trialConfig(config),body=JSON.stringify(t);return this.storage.transactionSync(()=>{const old=this.getTrial();if(old&&JSON.stringify(old)!==body)throw Error('trial already fixed');if(!old)this.sql.exec('INSERT INTO sd_trial(id,body) VALUES(1,?)',body);return t})}
 usage(k){return this.sql.exec('SELECT bytes,refs FROM sd_usage WHERE bucket=?',k).toArray()[0]??{bytes:0,refs:0}}
 adjust(k,b,r){this.sql.exec('INSERT INTO sd_usage(bucket,bytes,refs) VALUES(?,?,?) ON CONFLICT(bucket) DO UPDATE SET bytes=bytes+excluded.bytes,refs=refs+excluded.refs',k,b,r)}
 compact(meta,now){
  const c={source:meta.source,sequence:meta.sequence,attempt:meta.attempt,at:meta.received,bytes:meta.bytes,transport:meta.transport,normalization:meta.normalization,reason:meta.reason,hash:meta.hash,run:meta.run,revision:meta.revision,trial:meta.trial,http:meta.http,started:meta.started,received:meta.received,parser:meta.parser,committed:meta.committed??null,snapshot_at:meta.snapshot_at??null,parse_at:meta.parse_at??null},json=JSON.stringify(c),b=size(json),u=this.usage('metadata'),r=this.usage('compact');
  if(r.refs>=COMPACT_ROWS||u.bytes+b>META_CAP)return false;
  this.sql.exec('INSERT INTO sd_compact(source,sequence,attempt,at,bytes,meta) VALUES(?,?,?,?,?,?)',meta.source,meta.sequence,meta.attempt,now,b,json);
  this.adjust('metadata',b,0);this.adjust('compact',b,1);return true
 }
 // Caller supplies only prepareResponse output. Await hash outside transaction.
 async add(record,now){
  const m={...record?.meta};let body=record?.body??null,t=this.getTrial();
  if(!t||m.trial!==t.id||!own(groups,m.source)||!integer(m.sequence)||m.sequence===0||!integer(m.attempt)||m.attempt<1||m.attempt>(m.source==='cbsa'?2:1)||!integer(now)||!integer(m.started)||!integer(m.received)||m.received<m.started||m.received>now||!integer(m.bytes)||!reasons.has(m.reason)||!outcomes.has(m.transport))throw Error('invalid record');
  if(phase(t,now)!=='active'||phase(t,m.started)!=='active'||m.received>=t.end){body=null;m.hash=null;m.reason='inactive'}
  else if(!t.sources.includes(m.source)){body=null;m.hash=null;m.reason='permission_omitted'}
  if(body!==null&&(!(body instanceof Uint8Array)||body.byteLength!==m.bytes||body.byteLength>BODY_CAP||m.reason!=='complete'||!hex(m.hash)||await fingerprint(body)!==m.hash))throw Error('invalid body identity');
  if(body===null&&(m.hash!==null||m.reason==='complete'))throw Error('missing body');
  return this.storage.transactionSync(()=>{
   if(this.sql.exec('SELECT id FROM sd_compact WHERE source=? AND sequence=? AND attempt=?',m.source,m.sequence,m.attempt).toArray().length||this.sql.exec('SELECT id FROM sd_capture WHERE source=? AND sequence=? AND attempt=?',m.source,m.sequence,m.attempt).toArray().length)return {status:'duplicate'};
   const active=phase(t,now)==='active'&&m.reason!=='inactive'&&m.reason!=='permission_omitted';
   const ref=this.usage('raw'),group=groups[m.source],u=this.usage(group);
   let sample=body?this.sql.exec('SELECT bytes FROM sd_sample WHERE source=? AND hash=?',m.source,m.hash).toArray()[0]:null;
   if(sample&&sample.bytes!==m.bytes)throw Error('sample conflict');
   if(body&&(!active||ref.refs>=REF_CAP||!sample&&u.bytes+body.byteLength>allocations[group])){body=null;m.hash=null;m.reason='capacity_omitted';sample=null}
   let json=JSON.stringify(m),b=size(json),mu=this.usage('metadata');
   // Reserve room for compact accounting even if reference/body admission fails.
   if(active&&(ref.refs>=REF_CAP||b>8192||mu.bytes+b+1024>META_CAP)){body=null;m.hash=null;m.reason='capacity_omitted'}
   json=JSON.stringify(m);b=size(json);
   const retain=active&&ref.refs<REF_CAP&&b<=8192&&mu.bytes+b+1024<=META_CAP;
   if(!this.compact(m,now))return {status:'metadata_capacity',reason:m.reason};
   if(!retain)return {status:'compact_only',reason:m.reason};
   if(body&&!sample){
    this.sql.exec('INSERT INTO sd_sample(source,hash,bytes) VALUES(?,?,?)',m.source,m.hash,body.byteLength);
    for(let off=0,part=0;off<Math.max(1,body.byteLength);off+=CHUNK,part++){const chunk=body.slice(off,off+CHUNK);this.sql.exec('INSERT INTO sd_chunk(source,hash,part,body) VALUES(?,?,?,?)',m.source,m.hash,part,chunk.buffer)}
    this.adjust(group,body.byteLength,0);
   }
   this.sql.exec('INSERT INTO sd_capture(source,sequence,attempt,bytes,meta) VALUES(?,?,?,?,?)',m.source,m.sequence,m.attempt,b,json);
   this.adjust('raw',b,1);this.adjust('metadata',b,0);return {status:'retained',reason:m.reason};
  })
 }
 manifest(after,now,limit=16){const t=this.getTrial();if(!t||!['active','frozen'].includes(phase(t,now)))return [];if(!integer(after)||!integer(limit)||limit<1||limit>32)throw Error('page bound');return this.sql.exec('SELECT id,meta FROM sd_capture WHERE id>? ORDER BY id LIMIT ?',after,limit).toArray().map(r=>({id:r.id,meta:JSON.parse(r.meta)}))}
 chunk(source,hash,part,now){const t=this.getTrial();if(!t||!['active','frozen'].includes(phase(t,now))||!t.sources.includes(source)||!hex(hash)||!integer(part)||part>=Math.ceil(BODY_CAP/CHUNK))return null;return this.sql.exec('SELECT body FROM sd_chunk WHERE source=? AND hash=? AND part=?',source,hash,part).toArray()[0]?.body??null}
 compactPage(after,now,limit=32){if(!integer(after)||!integer(limit)||limit<1||limit>64)throw Error('page bound');return this.sql.exec('SELECT id,meta FROM sd_compact WHERE id>? AND at>? ORDER BY id LIMIT ?',after,now-COMPACT_TTL,limit).toArray().map(r=>({id:r.id,meta:JSON.parse(r.meta)}))}
 // Fixed trial expires logically at deadline even if bounded physical cleanup requires later passes.
 prune(now){const t=this.getTrial();return this.storage.transactionSync(()=>{
  for(const r of this.sql.exec('SELECT id,bytes FROM sd_compact WHERE at<=? ORDER BY at,id LIMIT 128',now-COMPACT_TTL).toArray()){this.sql.exec('DELETE FROM sd_compact WHERE id=?',r.id);this.adjust('metadata',-r.bytes,0);this.adjust('compact',-r.bytes,-1)}
  if(!t||phase(t,now)!=='expired')return false;
  for(const r of this.sql.exec('SELECT id,bytes FROM sd_capture ORDER BY id LIMIT 128').toArray()){this.sql.exec('DELETE FROM sd_capture WHERE id=?',r.id);this.adjust('metadata',-r.bytes,0);this.adjust('raw',-r.bytes,-1)}
  for(const r of this.sql.exec('SELECT source,hash,bytes FROM sd_sample LIMIT 16').toArray()){this.sql.exec('DELETE FROM sd_chunk WHERE source=? AND hash=?',r.source,r.hash);this.sql.exec('DELETE FROM sd_sample WHERE source=? AND hash=?',r.source,r.hash);this.adjust(groups[r.source],-r.bytes,0)}
  return !this.sql.exec('SELECT id FROM sd_capture LIMIT 1').toArray().length&&!this.sql.exec('SELECT hash FROM sd_sample LIMIT 1').toArray().length;
 })}
}
