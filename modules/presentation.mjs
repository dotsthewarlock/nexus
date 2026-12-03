// Presentation policy only. The protected observation and decision APIs own trust and eligibility.
export function createPresentation({store,D,IDS,NAMES,sourceKey,classifyObservation,availability}) {
 const primary=sourceKey;
const source=dir=>store.data?.sources?.[primary(dir)];
function classify(id,dir,lane=store.lane){return classifyObservation(store.data,id,dir,store.vehicle,lane,D);}
function displayModel(id,dir){
 if(store.vehicle==='passenger'&&store.lane==='nexus'){
  if(dir==='us')return {paired:true,canadaGeneral:false,
    parts:[{category:'nexus',v:classify(id,dir,'nexus')},{category:'regular',v:classify(id,dir,'regular')}]};
  // A published CBSA passenger reading is *general*, never a NEXUS inspection wait.
  const selected=classify(id,dir,'nexus'),portClosed=selected.kind==='closed';
  return {paired:false,canadaGeneral:!portClosed,
    parts:[{category:portClosed?'nexus':'regular',v:portClosed?selected:classify(id,dir,'regular')}]};
 }
 return {paired:false,canadaGeneral:false,parts:[{category:store.lane,v:classify(id,dir)}]};
}
function sortIds(){
 if(store.sort==='fixed')return [...IDS];
 const dir=store.sort,category=dir==='ca'&&store.vehicle==='passenger'&&store.lane==='nexus'?'regular':store.lane;
 return [...IDS].sort((a,b)=>{
   const x=classify(a,dir,category),y=classify(b,dir,category);
   const good=z=>z.kind==='current';
   if(good(x)!==good(y))return good(x)?-1:1;
   if(good(x)&&x.minutes!==y.minutes)return x.minutes-y.minutes;
   return IDS.indexOf(a)-IDS.indexOf(b);
 });
}
function sortStatus(){
 if(store.sort==='fixed')return {paused:false,eligible:0,description:''};
 const dir=store.sort,category=dir==='ca'&&store.vehicle==='passenger'&&store.lane==='nexus'?'regular':store.lane;
 const eligible=IDS.filter(id=>classify(id,dir,category).kind==='current').length;
 const description=(dir==='ca'?'Canada ':'USA ')+
   (dir==='ca'&&store.vehicle==='passenger'&&store.lane==='nexus'?'general passenger':
     (store.vehicle==='commercial'?'commercial ':'')+({regular:'Regular',nexus:'NEXUS',ready:'Ready',fast:'FAST'}[category]||category));
 return {paused:eligible===0,eligible,description};
}
function collectNotices(data,now=Date.now()){
 if(!data||D.age(data.generated_at,now)>D.SNAPSHOT_RECENT_AGE)return [];
 const notices=[];
 for(const id of IDS)for(const dir of ['ca','us']){
  const agency=dir==='ca'?'CBSA':'CBP',src=data.sources?.[dir==='ca'?'cbsa':'cbp'];
  const port=data.directions?.[dir]?.[id];
  if(!port||!D.sourceEvidence(src,data,now).fresh)continue;
  const prefix=NAMES[id]+' · '+(dir==='ca'?'Canada':'USA');
  if(/^\s*(temporarily\s+)?closed\b/i.test(port.port_status||'')){
   notices.push({id,dir,type:'closure',priority:0,
    text:prefix+' · '+agency+' reports port closed (time unknown)'});
  }else if(D.noticeKind(port.notice)==='operational'){
   notices.push({id,dir,type:'advisory',priority:1,
    text:prefix+' · '+agency+' operational advisory'});
  }
 }
 notices.sort((a,b)=>a.priority-b.priority||
  IDS.indexOf(a.id)-IDS.indexOf(b.id)||
  (a.dir===b.dir?0:a.dir==='ca'?-1:1));
 return notices;
}
// Ontario-only context. Never enters inspection classification or ranking.
const ROAD_FEEDS=[
 ['ontario511','ontario511_events',20],['ontario511_alerts','ontario511_alerts',20],
 ['ontario511_road_conditions','ontario511_road_conditions',60],
 ['ontario511_construction','ontario511_construction',120]];
function scheduleState(row,now){
 const start=Date.parse(row.start_at),end=Date.parse(row.planned_end_at);
 if(Number.isFinite(start)&&Number.isFinite(end)&&start>=end)return 'Timing unverified';
 if(Number.isFinite(end)&&now>=end)return 'ended';
 if(Number.isFinite(start)&&now<start)return 'Upcoming';
 if(!Number.isFinite(start)||!Number.isFinite(end))return 'Timing unverified';
 const s=row.schedule;
 if(!s||s.kind==='unresolved')return 'Schedule unverified'; // older records lack recurrence evidence
 if(s.kind==='none')return 'Reported active';
 if(s.kind!=='daily_local'||!Number.isInteger(s.start_minute)||!Number.isInteger(s.end_minute)||s.start_minute<0||s.end_minute<0||s.start_minute>=1440||s.end_minute>=1440||s.start_minute===s.end_minute)return 'Schedule unverified';
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',hourCycle:'h23',hour:'2-digit',minute:'2-digit',timeZoneName:'shortOffset'});
 const local=t=>Object.fromEntries(fmt.formatToParts(new Date(t)).map(p=>[p.type,p.value]));
 const p=local(now);
 // Abstain around clock transitions instead of guessing which repeated hour.
 if(local(now-86400000).timeZoneName!==local(now+86400000).timeZoneName)return 'Schedule unverified';
 const m=Number(p.hour)*60+Number(p.minute),a=s.start_minute,b=s.end_minute;
 return (a<b?m>=a&&m<b:m>=a||m<b)?'Reported active':'Outside reported schedule';
}
function roadAdvisories(data,now=Date.now()){
 const out=[];
 if(!data||D.age(data.generated_at,now)>120)return out;
 for(const [key,field,limit] of ROAD_FEEDS){
  const src=data.sources?.[key],rows=data.supplemental?.[field];
  if(!src||!Array.isArray(rows))continue;
  const age=D.age(src.last_success_at||src.retrieved_at,now);
  const fresh=src.status==='ok'&&!src.retained_previous&&D.age(src.retrieved_at,now)<=limit&&D.age(data.generated_at,now)<=20;
  if(!fresh&&(!(src.status==='ok'||(src.status==='error'&&src.retained_previous===true))||age>Math.min(120,limit*2)))continue;
  for(const r of rows.slice(0,60)){
   if(!r||typeof r!=='object')continue;
   const road=typeof r.roadway==='string'?r.roadway.slice(0,80):'';
   if(!road)continue;
   const updated=D.age(r.last_updated,now);
   let timing=key==='ontario511_road_conditions'?(updated<=60?'Reported conditions':'Timing unverified'):scheduleState(r,now);
   if(timing==='ended')continue;
   if(!fresh)timing='Historical context';
   // Provider update age is independent of retrieval; no undated active assertion.
   if(timing==='Reported active'&&updated>120)timing='Update time unverified';
   const lane=typeof r.lanes_affected==='string'?r.lanes_affected:'';
   const material=r.is_full_closure===true||r.high_importance===true||r.is_adverse===true||/\b(closed|blocked|alternating|reduced)\b/i.test(lane)||/^(major|severe|high)$/i.test(r.severity||'')||r.type==='accidentsAndIncidents';
   const active=timing==='Reported active'||timing==='Reported conditions';
   const label=r.is_full_closure===true?(active?'Reported road closure':'Road closure report'):r.is_adverse===true?'Adverse road conditions':material?'Road advisory':'Road information';
   const desc=typeof r.description==='string'?r.description.slice(0,450):'';
   const direction=typeof r.direction==='string'?r.direction.slice(0,40):'';
   const text=[label,road,direction,timing].filter(Boolean).join(' · ');
   const identity=[r.organization,r.source_id,r.link_id,r.latitude,r.longitude,road,direction,r.is_full_closure===true,timing];
   // Exact shared provider identity and location only; retain divergent status/details.
   const dedup=r.organization&&r.source_id&&r.link_id&&Number.isFinite(r.latitude)&&Number.isFinite(r.longitude)&&direction?JSON.stringify([...identity,desc,lane]):null;
   out.push({text,desc,timing,updated:r.last_updated||null,retrieved:src.retrieved_at||null,material:material&&active,priority:material&&active?(r.is_full_closure===true?0:1):2,dedup,key});
  }
 }
 out.sort((a,b)=>a.priority-b.priority||D.age(a.updated,now)-D.age(b.updated,now)||a.text.localeCompare(b.text)||a.desc.localeCompare(b.desc)||a.key.localeCompare(b.key));
 const seen=new Set();
 return out.filter(x=>{if(!x.dedup)return true;if(seen.has(x.dedup))return false;seen.add(x.dedup);return true;});
}
 function coverage(){return availability(store.data,store.vehicle,store.lane,D)}
 return {source,classify,displayModel,sortIds,sortStatus,collectNotices,roadAdvisories,coverage};
}
