import {COLLECTOR_ENDPOINT} from './collector-endpoint.mjs?v=n21';
import {validSnapshot,loadSnapshot} from './observations.mjs?v=031a1';
const states=new Set(['cached','requested','in_progress','recovery_pending','disabled','unavailable']);
export function endpoint(value){if(value===null)return null;const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/data/live.json'||u.port||!u.hostname.endsWith('.workers.dev'))throw Error('Invalid release collector endpoint');return u.href}
export async function checkSnapshot(fetcher,signal,D,now=Date.now(),configured=COLLECTOR_ENDPOINT){
 const url=endpoint(configured);if(!url)return {snapshot:await loadSnapshot(fetcher,signal,D,now),state:'legacy'};
 const controller=new AbortController(),relay=()=>controller.abort(),timer=setTimeout(relay,5000);if(signal?.aborted)relay();else signal?.addEventListener('abort',relay,{once:true});
 try{
  const response=await fetcher(url+'?ts='+now,{cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
  if(!response.ok)throw Error('Collector unavailable');
  const snapshot=await response.json();if(snapshot.schema!=='nexus-live-v2'||!validSnapshot(snapshot,D,now))throw Error('Invalid collector snapshot');
  const state=response.headers.get('X-Nexus-Refresh');return {snapshot,state:states.has(state)?state:'unavailable'}
 }catch(e){if(signal?.aborted)throw e;return {snapshot:await loadSnapshot(fetcher,signal,D,now),state:'fallback'}}finally{clearTimeout(timer);signal?.removeEventListener('abort',relay)}
}
export function acceptSnapshot(previous,incoming){
 const a=Date.parse(previous?.generated_at),b=Date.parse(incoming?.generated_at);if(!Number.isFinite(b))throw Error('Invalid snapshot clock');
 if(!previous||b>a)return {snapshot:incoming,transition:previous?'newer':'initial'};
 if(b<a)return {snapshot:previous,transition:'older'};
 if(JSON.stringify(previous)!==JSON.stringify(incoming))return {snapshot:previous,transition:'same_time_conflict'};
 return {snapshot:previous,transition:'unchanged'}
}
export const feedback=(state,transition)=>transition==='older'||transition==='same_time_conflict'?'Previous validated snapshot retained.':state==='fallback'?'Collector unavailable; dated backup checked.':state==='requested'?'Shared refresh requested. Showing last report.':state==='in_progress'||state==='recovery_pending'?'Shared refresh pending. Showing last report.':state==='disabled'?'Collection paused. Showing last report.':state==='unavailable'?'Refresh unavailable. Showing last report.':transition==='newer'?'New snapshot received.':'Snapshot check complete.';
export const followup=state=>['requested','in_progress','recovery_pending'].includes(state);
