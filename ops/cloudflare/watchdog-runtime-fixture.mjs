const old={id:47899952836,run_attempt:1,workflow_id:422950649,head_branch:'main',head_sha:'71192058f3264fec41a927af5f426c381b1ea744',event:'workflow_dispatch',status:'queued',conclusion:null,created_at:'2026-12-07T19:18:09Z',updated_at:'2026-12-07T19:18:09Z'};
const success={...old,id:999,status:'completed',conclusion:'success',created_at:'2026-12-08T17:52:20Z',updated_at:'2026-12-08T17:53:04Z'};
const json=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}});
export default {async fetch(req){
 const u=new URL(req.url),p=u.pathname;
 if(u.hostname==='dotsthewarlock.github.io'&&p==='/nexus/data/live.json'&&!req.headers.has('Authorization'))return json({schema:'nexus-live-v2',generated_at:'2026-12-08T18:00:00Z',collection:{run_id:'999'}});
 if(u.hostname!=='api.github.com'||req.headers.get('Authorization')!=='Bearer synthetic')return new Response(null,{status:403});
 if(p.endsWith('/dispatches')&&req.method==='POST'&&(await req.json()).ref==='main')return new Response(null,{status:204});
 if(p.endsWith('/jobs'))return p.includes('/999/')?json({total_count:1,jobs:[{name:'publish',run_id:999,run_attempt:1,head_sha:success.head_sha,status:'completed',conclusion:'success',steps:['Collect official data','Deploy Pages'].map(name=>({name,status:'completed',conclusion:'success',completed_at:success.updated_at}))}]}):json({total_count:0,jobs:[]});
 if(p.endsWith('/'+old.id))return json(old);
 if(p.endsWith('/999'))return json(success);
 if(p.endsWith('/runs')){const s=u.searchParams.get('status'),rows=s?s==='queued'?[old]:[]:[success,old];return json({total_count:rows.length,workflow_runs:rows})}
 return new Response(null,{status:404});
}};
