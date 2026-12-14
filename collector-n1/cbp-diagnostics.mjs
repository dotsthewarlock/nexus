// Private, optional CBP evidence; never included in public snapshot or history.
export const CBP_PARSER='7c0465bda1ee554623bb24add5c2c2aac06f518c:ec10c20277bc2284468de1b21238e6438e0a75c1';
export const CAP=1048576, BUDGET=8*1048576, ROWS=512, TTL=48*3600000;
export const tokenValid=t=>typeof t==='string'&&/^[A-Za-z0-9_-]{43,128}$/.test(t);
export const captureEnabled=env=>env.NEXUS_CBP_DIAGNOSTICS_ENABLED==='true'&&tokenValid(env.NEXUS_CBP_DIAGNOSTICS_TOKEN);
const enc=new TextEncoder(),size=x=>enc.encode(x).length;
export async function authorized(request,env){
 const token=env.NEXUS_CBP_DIAGNOSTICS_TOKEN,header=request.headers.get('Authorization')||'';
 if(!captureEnabled(env)||header.length>135||!header.startsWith('Bearer '))return false;
 const a=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(header.slice(7)))),b=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(token)));
 let mismatch=0;for(let i=0;i<a.length;i++)mismatch|=a[i]^b[i];return mismatch===0;
}
export function privateJSON(value,status=200){return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','Content-Disposition':'attachment; filename="nexus-cbp-source-evidence.json"','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'}})}
export function privateRoute(request){const u=new URL(request.url),a=u.searchParams.get('after')??'0';return request.method==='GET'&&u.pathname==='/diagnostics/cbp'&&[...u.searchParams.keys()].every(k=>k==='after')&&u.searchParams.getAll('after').length<=1&&/^\d{1,15}$/.test(a)?{kind:'cbp_private',after:Number(a)}:null}
export function collectorTap(onRecord,now){
 if(!onRecord)return null;
 let chunks=[],bytes=0,status=null,headers={},reason='incomplete',started=now();
 return {response(r){status=r.status;for(const k of ['content-type','content-length','content-encoding','last-modified','date','etag','cache-control']){const v=r.headers.get(k);if(v&&v.length<=256)headers[k]=v}},
  chunk(v){bytes+=v.byteLength;if(bytes>CAP){chunks=[];reason='oversize'}else if(reason!=='oversize')chunks.push(v.slice())},
  finish(){if(reason!=='oversize')reason='complete'},
  done(outcome){let body=null;if(reason==='complete'){body=new Uint8Array(bytes);let at=0;for(const p of chunks){body.set(p,at);at+=p.length}}
   onRecord({body,bytes,status,headers,started_at:new Date(started).toISOString(),received_at:new Date(now()).toISOString(),duration_ms:Math.max(0,now()-started),capture:reason==='complete'?'complete':reason==='oversize'?'oversize':outcome==='ok'?'incomplete':'not_read',transport:outcome});chunks=[];
  }
 };
}
export async function prepareDiagnostic(d,lease,revision,completed,snapshot,env,secret){
 if(!d||!Number.isSafeInteger(lease.id)||!/^[a-f0-9]{40}$/.test(revision||'')||lease.trigger!=='schedule')return null;
 const {body,...fields}=d;const m={...fields,schema:'nexus-cbp-capture-v1',sequence:lease.id,run:lease.run,revision,parser:CBP_PARSER,committed_at:new Date(completed).toISOString(),snapshot_at:snapshot.generated_at,normalized_state:snapshot.sources.cbp?.status??null,normalized_retrieved_at:snapshot.sources.cbp?.retrieved_at??null,fingerprint:null,encoding:null};
 const secrets=[secret,env.NEXUS_CBP_DIAGNOSTICS_TOKEN].filter(x=>typeof x==='string'&&x.length>0);
 const leaks=x=>secrets.some(s=>x.includes(s)||x.includes(encodeURIComponent(s)));
 if(leaks(JSON.stringify(m.headers)))m.headers={};
 let encoded=null;
 if(body){if(body.byteLength!==d.bytes||body.byteLength>CAP){m.capture='oversize'}
  else if(leaks(new TextDecoder().decode(body))){m.capture='sensitive_omitted'}
  else{const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',body));m.fingerprint=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');m.encoding='base64';let binary='';for(let i=0;i<body.length;i+=8192)binary+=String.fromCharCode(...body.subarray(i,i+8192));encoded=btoa(binary)}}
 return {meta:m,encoded};
}
export class CbpDiagnosticStore{
 constructor(storage){this.storage=storage;this.sql=storage.sql;this.sql.exec('CREATE TABLE IF NOT EXISTS cbp_sample (hash TEXT PRIMARY KEY, body TEXT NOT NULL, bytes INTEGER NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS cbp_capture (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, hash TEXT, meta TEXT NOT NULL, bytes INTEGER NOT NULL)')}
 prune(now){this.sql.exec('DELETE FROM cbp_capture WHERE at <= ?',now-TTL);this.orphans()}
 orphans(){this.sql.exec('DELETE FROM cbp_sample WHERE NOT EXISTS (SELECT 1 FROM cbp_capture WHERE cbp_capture.hash=cbp_sample.hash)')}
 add(record,now){
  const m=record?.meta;if(!m||!Number.isSafeInteger(m.sequence)||m.sequence<1||!Number.isFinite(now))return false;
  const json=JSON.stringify(m),bytes=size(json);if(bytes>8192||record.encoded!==null&&(typeof record.encoded!=='string'||record.encoded.length>Math.ceil(CAP/3)*4||!m.fingerprint||!/^[a-f0-9]{64}$/.test(m.fingerprint)))return false;
  return this.storage.transactionSync(()=>{this.prune(now);
   const old=this.sql.exec('SELECT id FROM cbp_capture WHERE id=?',m.sequence).toArray();if(old.length)return false;
   if(record.encoded!==null)this.sql.exec('INSERT OR IGNORE INTO cbp_sample(hash,body,bytes) VALUES(?,?,?)',m.fingerprint,record.encoded,size(record.encoded));
   this.sql.exec('INSERT INTO cbp_capture(id,at,hash,meta,bytes) VALUES(?,?,?,?,?)',m.sequence,now,m.fingerprint,json,bytes);
   // At most 513 rows exist before pruning. Delete oldest references first.
   for(let i=0;i<=ROWS;i++){const counts=this.sql.exec('SELECT count(*) AS n,coalesce(sum(bytes),0) AS b FROM cbp_capture').toArray()[0],samples=this.sql.exec('SELECT coalesce(sum(bytes),0) AS b FROM cbp_sample').toArray()[0];if(counts.n<=ROWS&&counts.b+samples.b<=BUDGET)break;this.sql.exec('DELETE FROM cbp_capture WHERE id=(SELECT min(id) FROM cbp_capture)');this.orphans()}
   return !!this.sql.exec('SELECT id FROM cbp_capture WHERE id=?',m.sequence).toArray().length;
  })
 }
 page(after,now){const r=this.sql.exec('SELECT c.id,c.meta,s.body FROM cbp_capture c LEFT JOIN cbp_sample s ON c.hash=s.hash WHERE c.id>? AND c.at>? ORDER BY c.id LIMIT 1',after,now-TTL).toArray()[0];return r?{meta:JSON.parse(r.meta),body:r.body??null}:null}
 purge(){this.storage.transactionSync(()=>{this.sql.exec('DELETE FROM cbp_capture');this.sql.exec('DELETE FROM cbp_sample')})}
}
