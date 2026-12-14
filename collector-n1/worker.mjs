import {route,json} from './coordinator.mjs';
export {NexusCollector} from './coordinator.mjs';
export default {async fetch(request,env){
 const r=route(request);if(!r)return json({error:'not_found'},404);
 // Fixed singleton and fixed read routes; never forward client headers, URLs
 // or bodies to official providers. No admin or arbitrary dispatch endpoint.
 try{const id=env.NEXUS_COLLECTOR.idFromName('shared-v1'),stub=env.NEXUS_COLLECTOR.get(id),u=new URL(request.url);
 return await stub.fetch('https://nexus.internal'+u.pathname+u.search,{method:'GET'})}catch{return json({error:'collector_unavailable'},503,{'Retry-After':'30'})}
}};
