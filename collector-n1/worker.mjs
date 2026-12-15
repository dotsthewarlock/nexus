import {authorized,privateJSON} from './cbp-diagnostics.mjs';
import {discoveryAuth} from './discovery-integration.mjs';
import {route,json} from './coordinator.mjs';
export {NexusCollector} from './coordinator.mjs';
function singleton(env){return env.NEXUS_COLLECTOR.get(env.NEXUS_COLLECTOR.idFromName('shared-v1'))}
export default {
 async fetch(request,env){
  const r=route(request);if(!r)return json({error:'not_found'},404);
  try{const u=new URL(request.url);if(r.kind==='cbp_private'||r.kind==='discovery_private'){if(!await (r.kind==='discovery_private'?discoveryAuth(request,env):authorized(request,env)))return privateJSON({error:'not_found'},404);return await singleton(env).fetch('https://nexus.internal'+u.pathname+u.search,{method:'GET',headers:{Authorization:request.headers.get('Authorization')}})}return await singleton(env).fetch('https://nexus.internal'+u.pathname+u.search,{method:'GET'})}
  catch{return (r.kind==='cbp_private'||r.kind==='discovery_private')?privateJSON({error:'diagnostics_unavailable'},503):json({error:'collector_unavailable'},503,{'Retry-After':'30'})}
 },
 async scheduled(_event,env){
  // Account-owned cron only. This fixed internal path is not publicly routed.
  const response=await singleton(env).fetch('https://nexus.internal/internal/tick',{method:'POST'});
  if(!response.ok)throw Error('collector_tick_rejected');
 }
};
