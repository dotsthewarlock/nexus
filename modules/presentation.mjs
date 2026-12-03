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
 function coverage(){return availability(store.data,store.vehicle,store.lane,D)}
 return {source,classify,displayModel,sortIds,sortStatus,collectNotices,coverage};
}
