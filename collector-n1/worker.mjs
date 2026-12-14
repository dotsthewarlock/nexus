import {route,json} from './coordinator.mjs';
export {NexusCollector} from './coordinator.mjs';
function singleton(env){return env.NEXUS_COLLECTOR.get(env.NEXUS_COLLECTOR.idFromName('shared-v1'))}
export default {
 async fetch(request,env){
  if(!route(request))return json({error:'not_found'},404);
  try{const u=new URL(request.url);return await singleton(env).fetch('https://nexus.internal'+u.pathname+u.search,{method:'GET'})}
  catch{return json({error:'collector_unavailable'},503,{'Retry-After':'30'})}
 },
 async scheduled(_event,env){
  // Account-owned cron only. This fixed internal path is not publicly routed.
  const response=await singleton(env).fetch('https://nexus.internal/internal/tick',{method:'POST'});
  if(!response.ok)throw Error('collector_tick_rejected');
 }
};
