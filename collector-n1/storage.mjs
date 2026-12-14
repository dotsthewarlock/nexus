import {policy,keys,MIN} from './policy.mjs';
import {size} from './snapshot.mjs';
export function initial(){return {version:1,sequence:0,completed:0,next:0,lease:null,attempts:{},groups:{},snapshot:null}}
export class Store{
 constructor(storage){this.storage=storage;this.sql=storage.sql;this.sql.exec('CREATE TABLE IF NOT EXISTS current (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS evidence (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, bytes INTEGER NOT NULL, body TEXT NOT NULL)')}
 read(){const row=this.sql.exec('SELECT body FROM current WHERE id=1').toArray()[0];return row?JSON.parse(row.body):initial()}
 write(state){this.sql.exec('INSERT INTO current(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',JSON.stringify(state))}
 change(fn){return this.storage.transactionSync(()=>{const s=this.read(),value=fn(s);this.write(s);return value})}
 archive(run,at,value){
  const body=JSON.stringify(value),bytes=size(body);if(bytes>policy.maxSnapshot+policy.diagnosticBytes)return false;
   this.storage.transactionSync(()=>{this.sql.exec('DELETE FROM evidence WHERE at < ?',at-policy.historyDays*86400000);this.sql.exec('INSERT OR IGNORE INTO evidence(id,at,bytes,body) VALUES(?,?,?,?)',run,at,bytes,body);
   // Bound the stored payloads independently of the atomic current snapshot.
   const totals=this.sql.exec('SELECT count(*) AS n, coalesce(sum(bytes),0) AS b FROM evidence').toArray()[0];let n=totals.n,b=totals.b;if(n>policy.historyRows||b>policy.historyBytes){for(const row of this.sql.exec('SELECT id,bytes FROM evidence ORDER BY id LIMIT 128').toArray()){if(n<=policy.historyRows&&b<=policy.historyBytes)break;this.sql.exec('DELETE FROM evidence WHERE id=?',row.id);n--;b-=row.bytes}if(n>policy.historyRows||b>policy.historyBytes)this.sql.exec('DELETE FROM evidence WHERE id=?',run)}});return true
 }
 evidence(run,at,value){try{return this.archive(run,at,value)}catch{return false}}
 page(after=0,limit=20){return this.sql.exec('SELECT id,at,body FROM evidence WHERE id>? ORDER BY id LIMIT ?',after,limit).toArray().map(r=>({id:r.id,at:r.at,...JSON.parse(r.body)}))}
}
