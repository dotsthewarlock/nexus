import {collect} from '../collector.mjs';
import {keys,sources} from '../policy.mjs';
import {fixture} from './fixtures.mjs';
export const REV='a'.repeat(40);
export function configuration(now,age=26*3600000){
 return {legacy_drained_at:now-age,fence_verified:true,backoff_resolved:true,source_not_before:Object.fromEntries(keys.map(k=>[k,0])),group_not_before:Object.fromEntries([...new Set(keys.map(k=>sources[k].group))].map(k=>[k,0]))};
}
export async function legacy(now,age=60000){
 const at=now-age-60000;
 const {snapshot}=await collect({previous:null,planned:keys,run:String(at),trigger:'schedule',deadline:at+90000,secret:'synthetic-key-not-secret',fetcher:async u=>fixture(u),now:()=>at});
 return {snapshot};
}
