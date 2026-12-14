import {route,json,adminJson} from './coordinator.mjs';
import {adminRoute,authenticated} from './migration.mjs';
export {NexusCollector} from './coordinator.mjs';
export default {async fetch(request,env){
 const admin=adminRoute(request);const r=route(request);if(!r&&!admin)return json({error:'not_found'},404);
 if(admin&&!await authenticated(request,env.NEXUS_MIGRATION_TOKEN))return adminJson({error:'not_found'},404);
 // Fixed singleton and fixed read routes; never forward client headers, URLs
 // or bodies to official providers. No admin or arbitrary dispatch endpoint.
 try{const id=env.NEXUS_COLLECTOR.idFromName('shared-v1'),stub=env.NEXUS_COLLECTOR.get(id),u=new URL(request.url);
 if(admin)return await stub.fetch(new Request('https://nexus.internal/migration',{method:'POST',headers:{Authorization:request.headers.get('Authorization'),'Content-Type':'application/json'},body:request.body}));
 return await stub.fetch('https://nexus.internal'+u.pathname+u.search,{method:'GET'})}catch{return admin?adminJson({error:'collector_unavailable'},503):json({error:'collector_unavailable'},503,{'Retry-After':'30'})}
}};
