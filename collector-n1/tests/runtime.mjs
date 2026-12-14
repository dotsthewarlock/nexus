import worker,{NexusCollector} from '../worker.mjs';
import {Store} from '../storage.mjs';
import {claim,recover,finish,due} from '../state.mjs';
import {policy,keys} from '../policy.mjs';
export {NexusCollector};
function check(ok,reason){if(!ok)throw Error(reason)}
export class StorageHarness{
 constructor(ctx){this.ctx=ctx}
 async fetch(){
  const a=new Store(this.ctx.storage),now=Date.now(),l=a.change(s=>claim(s,due(s,now,'fixture'),now,'schedule','fixture'));await this.ctx.storage.sync();
  const b=new Store(this.ctx.storage);check(b.read().lease.id===l.id,'persisted claim');b.change(s=>recover(s,l.deadline));await this.ctx.storage.sync();
  const c=new Store(this.ctx.storage);check(c.read().completed===l.deadline,'recovered clock');check(c.read().groups.cbp>=l.deadline+3600000,'conservative crash cooldown');let rejected=false;try{c.change(s=>finish(s,l.id,{},l.deadline))}catch{rejected=true}check(rejected,'late completion fenced');
  check(c.read().snapshot===null,'no partial snapshot');return new Response('ok');
 }
}
export default {async test(_controller,env){
 const page=()=>worker.fetch(new Request('https://nexus.test/data/live.json'),env);
 const first=await Promise.all(Array.from({length:16},page));check(first.every(x=>[200,503].includes(x.status)),'first responses');
 let snapshot=null;
 for(let i=0;i<80;i++){await new Promise(r=>setTimeout(r,100));const res=await page();if(res.ok){snapshot=await res.json();break}}
 check(snapshot?.schema==='nexus-live-v2','actual scheduled collection');check(snapshot.sources.cbp.status==='ok'&&snapshot.sources.cbsa.status==='ok','actual adapter outputs');
 const again=await Promise.all(Array.from({length:16},page));const same=await Promise.all(again.map(r=>r.json()));check(same.every(r=>r.collection.run_id===snapshot.collection.run_id),'shared current snapshot');
 const h=await worker.fetch(new Request('https://nexus.test/evidence?limit=4'),env),data=await h.json();check(data.entries.length===1,'one shared execution and archive');check(data.entries[0].diagnostics.attempts.length===8,'exact synthetic attempts');check(data.entries[0].snapshot.collection.run_id===snapshot.collection.run_id,'evidence identity');
 const id=env.HARNESS.idFromName('crash'),result=await env.HARNESS.get(id).fetch('https://harness.test/');check(await result.text()==='ok','SQLite recovery harness');
 console.log('PASS pinned workerd: real SQLite, demand alarm, 32 requests coalesced, durable lease recovery and late-write rejection');
}};
