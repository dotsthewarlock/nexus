import { IDS, NAMES, sourceKey, classify as classifyObservation, availability, validSnapshot, loadSnapshot } from './modules/observations.mjs?v=031a1';
import { createPresentation } from './modules/presentation.mjs?v=031a1&a1=1';
import { createCamera } from './modules/media.mjs?v=031a1&zoom=2';
import { createClientDiagnostics } from './modules/diagnostics.mjs?v=031a1&d5=2';
(function(){
'use strict';
const D=window.NexusDecision;
const SHORT_NAMES={ambassador:'Ambassador',tunnel:'Tunnel',gordie:'Gordie Howe'};
const $=id=>document.getElementById(id);
const key='nexus-m1-sort';
const categories={passenger:[['regular','Regular'],['nexus','NEXUS'],['ready','Ready']],commercial:[['regular','Regular'],['fast','FAST']]};
const clientDiagnostics=createClientDiagnostics();
let diagnosticFirstSeen=null,diagnosticSeenKey=null,diagnosticSessionActive=true,diagnosticGeneration=0;
const diagnosticAgeSeconds=(value,now)=>{const n=D.age(value,now);return Number.isFinite(n)?Math.min(86400,Math.round(n*60)):null};
function recordRefreshEvidence(reason,transition,duration,completed,received){
 try{
  if(!diagnosticSessionActive)return;
  const data=store.data,now=completed.getTime(),key=data?.generated_at+'|'+data?.collection?.run_id;
  if(data&&received&&['initial','newer','unchanged','same_time_conflict'].includes(transition)&&key!==diagnosticSeenKey){diagnosticSeenKey=key;diagnosticFirstSeen=received.toISOString()}
  const groups={ca_regular:['ca','passenger','regular'],us_regular:['us','passenger','regular'],us_nexus:['us','passenger','nexus'],ca_selected:['ca',store.vehicle,store.vehicle==='passenger'&&store.lane==='nexus'?'regular':store.lane],us_selected:['us',store.vehicle,store.lane]};
  const freshness={};
  for(const [k,[dir,vehicle,lane]] of Object.entries(groups)){
   const cells=IDS.map(id=>classifyObservation(data,id,dir,vehicle,lane,D,now));
   const ages=cells.filter(v=>['current','stale'].includes(v.kind)).map(v=>diagnosticAgeSeconds(v.raw?.observation_at,now)).filter(x=>x!==null);
   freshness[k]={current:cells.filter(v=>v.kind==='current').length,states:cells.map(v=>v.kind),min_observation_age_seconds:ages.length?Math.min(...ages):null,max_observation_age_seconds:ages.length?Math.max(...ages):null};
  }
  const operator=D.dwtNexusLane?.(data,'tunnel','ca','passenger','nexus',now);
  clientDiagnostics.recordRefresh({reason,transition,duration_ms:duration,completed_at:completed.toISOString(),received_at:received?.toISOString()??null,first_seen_at:diagnosticFirstSeen,selection:{vehicle:store.vehicle,lane:store.lane},snapshot:{assembled_at:data?.generated_at,run_id:data?.collection?.run_id},snapshot_age_seconds:diagnosticAgeSeconds(data?.generated_at,now),freshness,operator_report_current:['current','reported_zero'].includes(operator?.kind)});
 }catch{} // Local diagnostics never change refresh or rendering outcome.
}
const store={data:null,sort:'fixed',vehicle:'passenger',lane:'nexus',selected:null,direction:'ca',lastFetch:null,error:null,busy:false,noticesExpanded:false};
try{const v=localStorage.getItem(key);if(['fixed','ca','us'].includes(v))store.sort=v}catch{}
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp=s=>s&&Number.isFinite(Date.parse(s))?new Date(s).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'Unavailable';
const age=s=>D.age(s,Date.now());
const primary=sourceKey;

const {source,classify,displayModel,sortIds,sortStatus,collectNotices,roadAdvisories,coverage}=createPresentation({store,D,IDS,NAMES,sourceKey,classifyObservation,availability});
const categoryLabel=c=>({regular:'Regular',nexus:'NEXUS',ready:'Ready',fast:'FAST'}[c]||c);
// Historical numerics may be shown only with an explicit old-report label.
 // Never use historical or unverified values to sort, rank or report lane counts.
const pairPiece=v=>['current','stale'].includes(v.kind)&&Number.isInteger(v.minutes)
  ?String(v.minutes):v.kind==='unsupported'?'N/A':'--';
const partAttr=v=>v.kind==='stale'?' data-age-state="old"':'';
const spokenValue=v=>v.kind==='current'?v.minutes+' minutes, recent official report':
 v.kind==='stale'?v.minutes+' minutes, historical report; not current; '+readingState(v):
 readingState(v);
const countFor=v=>v.kind==='current'&&Number.isInteger(v.raw?.lanes_open)&&
  v.raw.lanes_open>=0&&v.raw.lanes_open<=100?v.raw.lanes_open:null;
const countLabel=n=>n===null?'--':String(n);
function readingState(v){
 const sourceAge=v.raw?.observation_at&&Number.isFinite(age(v.raw.observation_at))?Math.round(age(v.raw.observation_at)):null;
 return v.kind==='current'?(sourceAge!==null?'recent report · '+sourceAge+'m':'recent report'):
  v.kind==='stale'?'old report'+(sourceAge!==null?' · '+sourceAge+'m':''):
  v.kind==='closed'?(v.undated?'source-reported closed · time unknown':'source-reported closed'):
  v.kind==='unsupported'?'agency N/A':
  v.kind==='unpublished'?'wait not published':'unavailable';
}
function pairIsPortClosed(model){
 return model.paired&&model.parts.every(p=>p.v.kind==='closed'&&p.v.portClosed===true);
}
function cell(id,dir){
 const m=displayModel(id,dir),v=m.parts[0].v;
 const dwt=id==='tunnel'&&dir==='ca'&&store.vehicle==='passenger'&&store.lane==='nexus'&&v.kind!=='closed'
   ?D.dwtNexusLane?.(store.data,id,dir,'passenger','nexus',Date.now()):null;
 const operatorCurrent=dwt?.kind==='current'||dwt?.kind==='reported_zero';
 const operatorLabel=operatorCurrent?', DWT reports '+dwt.count+' NEXUS '+(dwt.count===1?'lane':'lanes')+' open':'';
 let visual='',laneCount='',sub='',kind=v.kind,spoken='';
 const wrap=document.documentElement?.dataset?.largeText==='true'||m.parts.some(p=>['current','stale'].includes(p.v.kind)&&p.v.minutes>=100);
 if(pairIsPortClosed(m)){
  kind='closed';visual='Closed';sub='Source-reported port closure · time unknown';
  spoken='CBP reports this direction closed. ';
 }else if(m.paired){
  kind='pair';
  const [nx,reg]=m.parts.map(p=>p.v);
  const n=countFor(nx),r=countFor(reg);
  if(wrap){
   visual='<span class="pair-stacked">'+m.parts.map(p=>'<span class="pair-stacked-row"><span class="pair-category">'+categoryLabel(p.category)+'</span><span class="pair-amount"'+partAttr(p.v)+'>'+escape(pairPiece(p.v))+(Number.isInteger(p.v.minutes)&&['current','stale'].includes(p.v.kind)?'<span class="wait-unit"> min</span>':'')+'</span></span>').join('')+'</span>';
  }else{
   visual='<span class="pair-inline"><span class="pair-amount"'+partAttr(nx)+'>'+escape(pairPiece(nx))+'</span><span class="pair-separator"> / </span><span class="pair-amount"'+partAttr(reg)+'>'+escape(pairPiece(reg))+'</span><span class="wait-unit"> min</span></span>';
  }
  const oldBoth=nx.kind==='stale'&&reg.kind==='stale'&&
   Number.isFinite(age(nx.raw?.observation_at))&&Number.isFinite(age(reg.raw?.observation_at))&&
   Math.abs(age(nx.raw.observation_at)-age(reg.raw.observation_at))<1;
  const exceptions=m.parts.filter(p=>p.v.kind!=='current').map(p=>categoryLabel(p.category)+' '+readingState(p.v));
  sub=oldBoth?(source(dir)?.status==='ok'&&age(source(dir)?.retrieved_at)<=20?
    'Both old reports · '+Math.round(age(nx.raw.observation_at))+'m':
    'Both historical · source not current'):exceptions.length?exceptions.join(' · '):Math.abs(age(nx.raw?.observation_at)-age(reg.raw?.observation_at))<1?'Both observed '+Math.round(age(nx.raw?.observation_at))+'m ago':m.parts.map(p=>categoryLabel(p.category)+' '+readingState(p.v)).join(' · ');
  laneCount=n!==null||r!==null?'<span class="lanes">'+countLabel(n)+' / '+countLabel(r)+' lanes</span>':'';
  spoken=m.parts.map(p=>categoryLabel(p.category)+' '+spokenValue(p.v)+
    ', CBP observed '+stamp(p.v.raw?.observation_at)+
    ', '+(countFor(p.v)===null?'lane count unreported':countFor(p.v)+' lanes reported')).join('; ')+'. ';
 }else{
  const sourceAge=v.raw?.observation_at&&Number.isFinite(age(v.raw.observation_at))?Math.round(age(v.raw.observation_at)):null;
  laneCount=operatorCurrent?'<span class="lanes">'+dwt.count+' '+(dwt.count===1?'lane':'lanes')+' · DWT</span>'
    :v.kind==='current'&&dir==='us'&&Number.isInteger(v.raw?.lanes_open)&&v.raw.lanes_open>=0
     ?'<span class="lanes">'+v.raw.lanes_open+' '+(v.raw.lanes_open===1?'lane':'lanes')+'</span>':'';
  sub=v.kind==='current'?(sourceAge!==null?'Observed '+sourceAge+'m ago':'Recent report'):v.kind==='stale'?'Old report'+(sourceAge!==null?' · '+sourceAge+'m':''):
    v.kind==='closed'?(v.undated?'Source-reported closure · time unknown':'Source-reported closure'):v.kind==='unsupported'?'Not applicable':
    v.kind==='unpublished'?(operatorCurrent?'Wait not published':'Not published'):v.kind==='unavailable'?'Unavailable':'';
  visual=Number.isInteger(v.minutes)&&['current','stale'].includes(v.kind)
    ?'<span class="wait-number">'+escape(v.minutes)+'</span><span class="wait-unit"> min</span>'
    :escape(v.text);
  const declared=m.canadaGeneral?'CBSA general passenger':categoryLabel(m.parts[0].category);
  spoken=declared+' '+v.text+', '+readingState(v)+', '+(dir==='ca'?'CBSA':'CBP')+
    ' observed '+stamp(v.raw?.observation_at)+'. ';
  if(m.canadaGeneral)spoken+='No separate Canada-bound NEXUS inspection wait is published. ';
 }
 const label=NAMES[id]+', to '+(dir==='ca'?'Canada':'USA')+', '+spoken+operatorLabel+'. Open details.';
 return '<div class="wait-wrap" role="cell"><button class="wait-cell" type="button" data-crossing="'+id+'" data-direction="'+dir+'" aria-label="'+escape(label)+'"><span class="wait-value" data-kind="'+kind+'">'+visual+'</span>'+laneCount+(sub?'<span class="cell-note">'+escape(sub)+'</span>':'')+'</button></div>';
}
/* Selected D2-07: show all material agency notices without a permanent Alerts tab.
 * This uses recent source retrieval + snapshot timestamps, not an invented
 * agency observation time. Notice wording must remain "source reports".
 * NEXUS schedule countdown thresholds remain Proposed and are not enabled.
 */
function updateHTML(node,html){if(node.innerHTML!==html)node.innerHTML=html;}
function renderNotices(){
 const focused=document.activeElement?.closest?.('#noticesList button[data-crossing]')?.dataset;
 const all=collectNotices(store.data);
 const first=all[0]||null;
 $('notices').hidden=!first;
 if(!first){
  store.noticesExpanded=false;
  $('noticeText').textContent='';
  $('noticesMore').hidden=true;
  $('noticesList').hidden=true;
  $('noticesList').innerHTML='';
  if(focused)$('coverageTitle').focus?.({preventScroll:true});
  return;
 }
 $('noticeText').textContent=first.text;
 $('noticeOpen').dataset.crossing=first.id;
 $('noticeOpen').dataset.direction=first.dir;
 const remaining=all.slice(1);
 const more=$('noticesMore');
 more.hidden=!remaining.length;
 more.textContent=(store.noticesExpanded?'Hide':'Show')+' '+remaining.length+' more '+(remaining.length===1?'notice':'notices');
 more.setAttribute('aria-expanded',String(store.noticesExpanded&&!!remaining.length));
 $('noticesList').hidden=!store.noticesExpanded||!remaining.length;
 updateHTML($('noticesList'),remaining.length&&store.noticesExpanded?
  remaining.map(n=>'<button type="button" class="notice-list-button" data-crossing="'+n.id+
   '" data-direction="'+n.dir+'">'+escape(n.text)+' <span aria-hidden="true">›</span></button>').join('')
  :'');
 if(focused){const next=$('noticesList').querySelector?.(`button[data-crossing="${focused.crossing}"][data-direction="${focused.direction}"]`);(next||$('noticeOpen')).focus?.({preventScroll:true});}
}
function renderRoadAdvisories(){
 const panel=$('roadAdvisories'),summary=$('roadAdvisorySummary'),list=$('roadAdvisoryList');
 if(!panel||!summary||!list)return;
 const rows=roadAdvisories(store.data);
 const material=rows.filter(r=>r.material);
 panel.hidden=!rows.length;
 summary.textContent=material.length?material.length+' material Ontario road '+(material.length===1?'advisory':'advisories'):rows.length?'Ontario road information':'';
 if($('roadAdvisoryLead'))$('roadAdvisoryLead').textContent=material[0]?.text||'';
 updateHTML(list,rows.map(r=>'<li><strong>'+escape(r.text)+'</strong><p>'+escape(r.desc)+'</p><p class="detail-note">Ontario 511 · Updated '+escape(stamp(r.updated))+' · Retrieved '+escape(stamp(r.retrieved))+'</p></li>').join(''));
}
function render(){
 const sort=sortStatus();
 $('caHeading').innerHTML='<span class="country-flag" aria-hidden="true">🇨🇦</span><span>To Canada</span>'+(store.sort==='ca'&&!sort.paused?' <span class="sort-arrow" aria-hidden="true">↓</span>':'');
 $('caHeading').setAttribute('aria-sort',store.sort==='ca'&&!sort.paused?'ascending':'none');
 $('usHeading').setAttribute('aria-sort',store.sort==='us'&&!sort.paused?'ascending':'none');
 $('usHeading').innerHTML='<span class="country-flag" aria-hidden="true">🇺🇸</span><span>To USA</span>'+(store.sort==='us'&&!sort.paused?' <span class="sort-arrow" aria-hidden="true">↓</span>':'');
 const sortNames={fixed:'crossing order',ca:'lowest Canada wait',us:'lowest USA wait'};
 $('sortToggle').setAttribute('aria-label','Sort crossings; selected order: '+sortNames[store.sort]+(sort.paused?'; paused because no current qualifying waits':''));
 $('sortToggle').textContent='Sorting: '+({fixed:'Crossing order',ca:'Lowest Canada wait',us:'Lowest USA wait'}[store.sort])+(sort.paused?' (paused)':'')+' ▾';
 $('sortStatus').hidden=store.sort==='fixed'||sort.eligible===IDS.length;
 const sortMessage=sort.paused?'Sorting paused — no current '+sort.description+' waits. Old reports are not ranked.':sort.eligible===1?'Only 1 of 3 '+sort.description+' waits is current; comparison unavailable.':sort.eligible+' of 3 '+sort.description+' waits are eligible; other reports are not ranked.';
 if($('sortStatus').textContent!==sortMessage)$('sortStatus').textContent=sortMessage;
 $('pairLegend').hidden=!(store.vehicle==='passenger'&&store.lane==='nexus');
 $('sortHint').textContent='Whole crossing rows move together. '+(sort.paused?
   'Sorting is paused because there are no fresh eligible '+sort.description+' waits; current display stays in crossing order.':
   store.sort==='fixed'?'Fixed crossing order.':store.sort==='ca'?
   'Canada ranking uses '+sort.description+' inspection waits.':
   'USA ranking uses the selected '+categoryLabel(store.lane)+' category, not the faster Regular comparison.')+
   ' Historical reports are not ranked; this is not a full-trip ETA.';
 document.querySelectorAll('[data-sort]').forEach(b=>b.setAttribute('aria-current',String(b.dataset.sort===store.sort)));
 const active=document.activeElement;
 const focusKey=active?.closest?.('#crossingRows button[data-crossing][data-direction]')?.dataset;
 updateHTML($('crossingRows'),sortIds().map(id=>'<div class="crossing-row" role="row"><span class="crossing-name" role="rowheader" aria-label="'+escape(NAMES[id])+'">'+escape(SHORT_NAMES[id])+'</span>'+cell(id,'ca')+cell(id,'us')+'</div>').join(''));
 if(focusKey)$('crossingRows').querySelector(`button[data-crossing="${focusKey.crossing}"][data-direction="${focusKey.direction}"]`)?.focus({preventScroll:true});
 const s=store.data?.sources||{},snap=age(store.data?.generated_at);
 const sourceRecent=!!store.data&&['cbp','cbsa'].every(k=>D.sourceEvidence(s[k],store.data).fresh);
 const readings=IDS.flatMap(id=>['ca','us'].flatMap(dir=>displayModel(id,dir).parts.map(p=>p.v)));
 const historicalCount=readings.filter(v=>v.kind==='stale').length;
 const missingCount=readings.filter(v=>v.kind==='unavailable').length;
 const exceptions=readings.some(v=>['stale','closed','unavailable'].includes(v.kind));
 const counts=coverage();
 const coverageLabel=store.vehicle==='passenger'&&store.lane==='nexus'?'Canada general / USA NEXUS':'Canada / USA '+categoryLabel(store.lane);
 const msg=store.data?coverageLabel+': '+counts.ca+'/3 · '+counts.us+'/3 current.':store.error?'No qualifying snapshot. Try checking again.':'Waiting for official reports.';
 const title=store.data?(counts.ca<2&&counts.us<2?'No comparable current waits':counts.ca<2||counts.us<2?'Comparison limited to one direction':'Current comparison available'):(store.error?'Official snapshot unavailable':'Checking official reports');
 if($('coverageTitle').textContent!==title)$('coverageTitle').textContent=title;
 if($('coverageStatus').textContent!==msg)$('coverageStatus').textContent=msg;
 $('coverageStatus').hidden=false;
 $('availabilityPanel').dataset.state=store.error?'error':counts.ca<2||counts.us<2?'limited':'ready';
 const healthy=sourceRecent&&!exceptions&&!store.error;
 const noData=!store.data||!Number.isFinite(snap);
 $('statusDot').dataset.state=healthy?'ok':noData?'error':'warn';
 const ageLabel=(key,name)=>{
  const src=s[key],last=src?.status==='ok'?src?.retrieved_at:src?.last_success_at;
  const minutes=age(last);
  if(src?.status!=='ok')return name+' unavailable'+(Number.isFinite(minutes)?' (last success '+Math.round(minutes)+'m ago)':'');
  return Number.isFinite(minutes)?name+' checked '+Math.round(minutes)+'m ago':name+' check age unavailable';
 };
 const freshness=ageLabel('cbsa','CBSA')+' · '+ageLabel('cbp','CBP')+
   (snap>D.SNAPSHOT_RECENT_AGE?' · Snapshot overdue':'')+
   (historicalCount?' · '+historicalCount+' older '+(historicalCount===1?'report':'reports'):'')+
   (missingCount?' · '+missingCount+' unavailable':'');
 const summary=store.error?freshness+' · '+store.error:freshness;
 if($('summary').textContent!==summary)$('summary').textContent=summary;
 $('sourceDetails').setAttribute('aria-label','Official source freshness: '+freshness+'. Open diagnostics');
 renderNotices();
 renderRoadAdvisories();

 renderDiagnostics();
 if($('detailDialog').open&&store.selected)renderDetail();
}
function renderDiagnostics(){
 const s=store.data?.sources||{};
 updateHTML($('diagnosticBody'),'<p>Snapshot assembled: '+escape(stamp(store.data?.generated_at))+'</p><p>Browser retrieved: '+escape(stamp(store.lastFetch))+'</p>'+Object.entries(s).map(([k,v])=>'<p><strong>'+escape(k.toUpperCase())+'</strong>: '+escape(v.status||'unknown')+' · retrieval '+escape(stamp(v.retrieved_at))+' · last success '+escape(stamp(v.last_success_at||v.retrieved_at))+(v.cache_reused?' · cached':'')+'</p>').join('')+'<p>Source retrieval does not establish observation freshness. Missing data is never zero.</p>');
}

function renderDetail(){
 const id=store.selected,dir=store.direction,m=displayModel(id,dir),v=m.parts[0].v;
 $('detailTitle').textContent=NAMES[id];
 $('detailCa').setAttribute('aria-pressed',String(dir==='ca'));
 $('detailUs').setAttribute('aria-pressed',String(dir==='us'));
 $('detailCategory').textContent=(store.vehicle==='passenger'?'Passenger':'Commercial')+' · '+(m.paired?
    'CBP NEXUS first / Regular second':m.canadaGeneral?'CBSA general passenger (no separate NEXUS wait)':
    categories[store.vehicle].find(x=>x[0]===store.lane)[1])+' · Into '+(dir==='ca'?'Canada':'USA');
 $('detailWait').textContent=pairIsPortClosed(m)?'Closed':m.paired?
   m.parts.map(p=>pairPiece(p.v)).join(' / ')+' min':v.text;
 $('detailWait').dataset.kind=m.paired&&m.parts.some(p=>p.v.kind==='stale')?'stale':m.paired?'pair':v.kind;
 $('detailNote').textContent=(m.canadaGeneral?'This is the CBSA general passenger inspection wait, not a dedicated NEXUS wait. ':'')+
    m.parts.map(p=>categoryLabel(p.category)+': '+p.v.reason).join(' · ');
 const p=store.data?.directions?.[dir]?.[id];
 const freshNotice=D.sourceEvidence(v.src,store.data).fresh;
 const alerts=[];
 if(freshNotice&&/^\s*(temporarily\s+)?closed\b/i.test(p?.port_status||''))alerts.push('Official port status: '+p.port_status);
 if(freshNotice&&D.noticeKind(p?.notice)==='operational')alerts.push('Official advisory: '+p.notice);
 $('detailAlert').hidden=!alerts.length;
 $('detailAlert').textContent=alerts.join(' · ');
 $('detailProvenance').innerHTML='<p>Official source: '+escape(dir==='ca'?'CBSA':'CBP')+'</p>'+
   m.parts.map(p=>'<p><strong>'+escape(categoryLabel(p.category))+'</strong>: '+escape(readingState(p.v))+
     ' · observed '+escape(stamp(p.v.raw?.observation_at))+
     ' · source status '+escape(p.v.src?.status||'unavailable')+
     ' · source retrieved '+escape(stamp(p.v.src?.retrieved_at))+
     (countFor(p.v)!==null?' · '+countFor(p.v)+' category-specific lanes reported':'')+'</p>').join('')+
   '<p>Snapshot assembled: '+escape(stamp(store.data?.generated_at))+'</p>'+
   (m.paired?'<p>NEXUS and Regular counts are separate CBP category reports. Physical additivity is unverified.</p>':'');
 const sched=dir==='ca'&&store.vehicle==='passenger'&&store.lane==='nexus'&&D.nextNexusSchedule?D.nextNexusSchedule(store.data,id,'ca',Date.now()):null;
 $('detailSchedule').hidden=!sched;
 if(sched){
  const event=sched.event==='closes'?'scheduled closing':sched.event==='opens'?'scheduled opening':'next transition';
  const description=sched.kind==='unknown'
   ?'Canada-bound NEXUS hours are unavailable or ambiguous in the published CBSA schedule.'
   :'CBSA published Canada-bound NEXUS hours: '+(sched.kind==='within'?'within a possible service window':'outside published service windows')+
     (sched.next?' · next '+event+' '+sched.next+'.':'.');
  $('detailSchedule').textContent=description+' Published hours are not proof of live lane operation; exceptions may apply.';
 }
 const operator=D.dwtNexusLane?.(store.data,id,dir,store.vehicle,store.lane,Date.now());
 const operatorSection=$('detailDwt');
 operatorSection.hidden=!(id==='tunnel'&&dir==='ca'&&store.vehicle==='passenger'&&store.lane==='nexus');
 if(!operatorSection.hidden){
  const current=operator?.kind==='current'||operator?.kind==='reported_zero';
  const lead=current
   ?'DWT reports '+operator.count+' NEXUS '+(operator.count===1?'lane':'lanes')+
    ' open (operator-reported). This count is not a NEXUS inspection wait.'
   :'Current DWT NEXUS lane count unavailable. '+(operator?.reason||'No valid report.');
  $('detailDwtReport').textContent=lead+
   ' DWT observed: '+stamp(operator?.observationAt)+
   ' · DWT retrieved: '+stamp(operator?.retrievedAt)+
   ' · Nexus snapshot assembled: '+stamp(operator?.snapshotAt)+
   '. CBSA general passenger waits are separate; no Canada-bound NEXUS inspection wait is published by the current CBSA source.';
 }
 $('cameraViewer').href='./classic-board.html?direction='+encodeURIComponent(dir)+'&crossing='+encodeURIComponent(id);
 $('cameraViewer').textContent=id==='gordie'?'Camera not available':'View camera · '+SHORT_NAMES[id]+' · '+(dir==='ca'?'Canada':'USA');
 $('cameraViewer').hidden=id==='gordie';
 $('cameraUnavailable').hidden=id!=='gordie';
}
let media=null;
let restoring=false;
const expanded=()=>Number.isFinite(window.innerWidth)&&window.innerWidth>=840&&document.documentElement?.dataset?.largeText!=='true';
function recordSurface(surface){
 if(!restoring&&typeof history!=='undefined'&&history.pushState)history.pushState({...history.state,nexusSurface:surface,id:store.selected,dir:store.direction},'');
}
function rememberDetail(){if(!restoring&&typeof history!=='undefined'&&history.state?.nexusSurface==='detail')history.replaceState({...history.state,id:store.selected,dir:store.direction},'');}
function showDetail(){
 const el=$('detailDialog');
 const pane=expanded()&&typeof el.show==='function';
 el.dataset.pane=pane?'true':'false';
 if(!el.open){if(pane)el.show();else el.showModal();}
}
function adaptDetail(){
 const el=$('detailDialog');if(!el.open)return;
 const next=expanded()&&typeof el.show==='function'?'true':'false';
 if(el.dataset.pane!==next){const active=document.activeElement;el.close();showDetail();if(active&&el.contains?.(active))active.focus?.({preventScroll:true});}
}
function openDetail(id,dir='ca',trigger=null){
 const already=$('detailDialog').open;
 store.openedFrom={id,dir,trigger};store.selected=id;store.direction=dir;renderDetail();
 showDetail();$('detailTitle').focus();
 if(!already)recordSurface('detail');else rememberDetail();
}
function closeDialog(id,fromHistory=false){
 const el=$(id);if(el.open)el.close();
 if(id==='detailDialog'&&store.openedFrom){
  const {id:crossing,dir,trigger}=store.openedFrom;
  if(trigger?.isConnected&&trigger.closest?.('#notices'))trigger.focus();else $('crossingRows').querySelector?.('button[data-crossing="'+crossing+'"][data-direction="'+dir+'"]')?.focus();
 }
 if(id==='settingsDialog')store.settingsTrigger?.focus?.();
 if(id==='sourceDialog'){const field=$('diagnosticExport');if(field){field.value='';field.hidden=true;$('diagnosticExportStatus').textContent='';}store.sourceTrigger?.focus?.();}
 const surface={detailDialog:'detail',settingsDialog:'settings',sourceDialog:'source'}[id];
 if(!fromHistory&&typeof history!=='undefined'&&history.state?.nexusSurface===surface)history.back();
}
function openAux(id,title,trigger,surface){
 if(surface==='source')store.sourceTrigger=trigger;else store.settingsTrigger=trigger;
 if(!$(id).open){$(id).showModal();recordSurface(surface);}
 $(title).focus();
}
function restoreSurface(event){
 restoring=true;
 const target=event.state?.nexusSurface;
 if(media?.isOpen()&&target!=='camera')media.close(true);
 if(target!=='source'&&$('sourceDialog').open)closeDialog('sourceDialog',true);
 if(target!=='settings'&&target!=='source'&&$('settingsDialog').open)closeDialog('settingsDialog',true);
 if(!['detail','camera','settings','source'].includes(target)&&$('detailDialog').open)closeDialog('detailDialog',true);
 if(target==='detail'&&event.state.id&&IDS.includes(event.state.id)&&(!$('detailDialog').open||store.selected!==event.state.id||store.direction!==event.state.dir))openDetail(event.state.id,event.state.dir==='us'?'us':'ca');
 if(target==='settings'&&!$('settingsDialog').open)openAux('settingsDialog','settingsTitle',$('settingsOpen'),'settings');
 if(target==='source'&&!$('sourceDialog').open)openAux('sourceDialog','sourceTitle',$('sourceDetails'),'source');
 // Forward never starts an external media stream without an explicit action.
 if(target==='camera'&&event.state.id&&IDS.includes(event.state.id)){openDetail(event.state.id,event.state.dir==='us'?'us':'ca');history.replaceState({...event.state,nexusSurface:'detail'},'');}
 restoring=false;
}
function updateLanes(){
 const sel=$('laneSelect'),allowed=categories[store.vehicle];
 sel.innerHTML=allowed.map(([k,label])=>'<option value="'+k+'">'+label+'</option>').join('');
 if(!allowed.some(x=>x[0]===store.lane))store.lane='regular';
 sel.value=store.lane;
}
async function refresh(reason='initial'){
 if(store.busy)return;store.busy=true;
 // Periodic completions contain timing and outcome; omit their separate start
 // marker so equivalent adjacent unchanged checks can be compacted.
 const diagnosticEpoch=diagnosticGeneration;
 if(diagnosticSessionActive&&reason!=='periodic')clientDiagnostics.add('refresh_started');
 let transition='failed',received=null,started=null;
 try{started=performance.now()}catch{}
 $('refresh').setAttribute('aria-busy','true');if(store.manualRefresh||!store.data)$('refreshState').textContent='Checking latest snapshot…';
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),13000);
 try{
  const next=await loadSnapshot(fetch,controller.signal,D);
  const previous=store.data;
  if(!previous||Date.parse(next.generated_at)>=Date.parse(previous.generated_at)){
   transition=!previous?'initial':Date.parse(next.generated_at)>Date.parse(previous.generated_at)?'newer':next.collection?.run_id===previous.collection?.run_id?'unchanged':'same_time_conflict';store.data=next;
  }else transition='older';
  received=new Date();store.lastFetch=received.toISOString();store.error=null;
 }catch(e){transition=e.name==='AbortError'?'timeout':'failed';store.error=e.name==='AbortError'?'Request timed out':'Snapshot fetch failed';}
 finally{let duration=null;try{if(Number.isFinite(started))duration=Math.max(0,Math.min(600000,Math.round(performance.now()-started)))}catch{}if(diagnosticEpoch===diagnosticGeneration)recordRefreshEvidence(reason,transition,duration,received||new Date(),received);clearTimeout(timer);store.busy=false;$('refresh').setAttribute('aria-busy','false');if(store.manualRefresh||store.error)$('refreshState').textContent=store.error?'Check failed; previous evidence retained where available.':'Snapshot check complete.';else $('refreshState').textContent='';store.manualRefresh=false;render();}
}

function syncLargeText(){
 if(!Number.isFinite(window.innerWidth)||typeof getComputedStyle!=='function')return;
 const rootSize=parseFloat(getComputedStyle(document.documentElement).fontSize)||16;
 document.documentElement.dataset.largeText=window.innerWidth/rootSize<17?'true':'false';
}


function init(){
 clientDiagnostics.add('module_ready');
 window.addEventListener('error',()=>{if(diagnosticSessionActive)clientDiagnostics.add('app_error')});
 window.addEventListener('unhandledrejection',()=>{if(diagnosticSessionActive)clientDiagnostics.add('unhandled_rejection')});
 window.addEventListener('pagehide',()=>{diagnosticSessionActive=false;diagnosticGeneration++;diagnosticFirstSeen=null;diagnosticSeenKey=null;clientDiagnostics.clear();const field=$('diagnosticExport'),status=$('diagnosticExportStatus');if(field){field.value='';field.hidden=true}if(status)status.textContent=''});
 window.addEventListener('pageshow',()=>{diagnosticSessionActive=true});
 // Export is entirely local and explicit; clipboard denial exposes a manual copy field.
 $('copyDiagnostics')?.addEventListener('click',async()=>{
  if(!diagnosticSessionActive)return;
  const epoch=diagnosticGeneration,field=$('diagnosticExport'),status=$('diagnosticExportStatus');
  let text;try{text=clientDiagnostics.export(store,window.innerWidth)}catch{status.textContent='Diagnostics unavailable.';return}
  try{await navigator.clipboard.writeText(text);if(epoch!==diagnosticGeneration)return;field.hidden=true;field.value='';status.textContent='Sanitized diagnostics copied.';}
  catch{if(epoch!==diagnosticGeneration)return;field.value=text;field.hidden=false;field.focus();field.select();status.textContent='Clipboard unavailable. Select and copy the diagnostic text.';}
 });
 if(typeof history!=='undefined'&&history.state?.nexusSurface)history.replaceState({...history.state,nexusSurface:null},'');
 syncLargeText();
 window.addEventListener('resize',()=>{syncLargeText();adaptDetail();render()});
 window.addEventListener('resize',syncLargeText);
 window.addEventListener('popstate',restoreSurface);
 media=createCamera({document,window,onOpen:()=>recordSurface('camera'),onClose:fromHistory=>{if(!fromHistory&&typeof history!=='undefined'&&history.state?.nexusSurface==='camera')history.back();}});
 $('cameraViewer').addEventListener('click',e=>{e.preventDefault();if(store.selected!=='gordie')media.open(store.selected,store.direction,$('cameraViewer'));});
 updateLanes();
 let appearance='system';
 try{const t=localStorage.getItem('nexus-theme');if(t==='dark'||t==='light')appearance=t;}catch{}
 const scheme=window.matchMedia?.('(prefers-color-scheme: dark)');
 function applyTheme(choice,persist=false){
  appearance=choice;
  if(choice==='system')document.documentElement.removeAttribute('data-theme');else document.documentElement.dataset.theme=choice;
  if(persist)try{if(choice==='system')localStorage.removeItem('nexus-theme');else localStorage.setItem('nexus-theme',choice)}catch{}
  const dark=choice==='dark'||(choice==='system'&&scheme?.matches);
  $('themeToggle').setAttribute('aria-label','Switch to '+(dark?'light':'dark')+' mode');
  $('themeToggle').innerHTML=dark?'<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/></svg>':'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9Z"/></svg>';
  document.querySelectorAll('[data-theme-choice]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.themeChoice===choice)));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#111923':'#f7f9fc');
 }
 applyTheme(appearance);
 scheme?.addEventListener?.('change',()=>{if(appearance==='system')applyTheme('system')});
 $('themeToggle').addEventListener('click',()=>applyTheme(appearance==='dark'||(appearance==='system'&&scheme?.matches)?'light':'dark',true));
 document.querySelectorAll('[data-theme-choice]').forEach(b=>b.addEventListener('click',()=>applyTheme(b.dataset.themeChoice,true)));
 $('sortToggle').addEventListener('click',()=>{$('sortMenu').hidden=!$('sortMenu').hidden;$('sortToggle').setAttribute('aria-expanded',String(!$('sortMenu').hidden))});
 $('sortMenu').addEventListener('click',e=>{
  const b=e.target.closest('[data-sort]');if(!b)return;
  store.sort=b.dataset.sort;try{localStorage.setItem(key,store.sort)}catch{}
  $('sortMenu').hidden=true;$('sortToggle').setAttribute('aria-expanded','false');render();$('sortToggle').focus();
 });
 $('vehicleSelect').addEventListener('change',e=>{store.vehicle=e.target.value;store.lane='regular';updateLanes();render()});
 $('laneSelect').addEventListener('change',e=>{store.lane=e.target.value;render()});
 $('crossingRows').addEventListener('click',e=>{const b=e.target.closest('[data-crossing]');if(b)openDetail(b.dataset.crossing,b.dataset.direction||'ca')});
 $('noticeOpen').addEventListener('click',e=>{const {crossing:id,direction:dir}=e.currentTarget.dataset;if(id)openDetail(id,dir||'ca',e.currentTarget)});
 $('noticesMore').addEventListener('click',()=>{store.noticesExpanded=!store.noticesExpanded;renderNotices()});
 $('noticesList').addEventListener('click',e=>{const b=e.target.closest('button[data-crossing][data-direction]');if(b)openDetail(b.dataset.crossing,b.dataset.direction,b)});
 $('sourceDetails').addEventListener('click',e=>openAux('sourceDialog','sourceTitle',e.currentTarget,'source'));
 $('settingsSources').addEventListener('click',e=>openAux('sourceDialog','sourceTitle',e.currentTarget,'source'));
 $('sourceClose').addEventListener('click',()=>closeDialog('sourceDialog'));
 ['detailDialog','settingsDialog','sourceDialog'].forEach(id=>$(id).addEventListener('cancel',e=>{e.preventDefault();closeDialog(id)}));
 $('settingsOpen').addEventListener('click',e=>openAux('settingsDialog','settingsTitle',e.currentTarget,'settings'));
 $('detailClose').addEventListener('click',()=>closeDialog('detailDialog'));
 $('settingsClose').addEventListener('click',()=>closeDialog('settingsDialog'));
 $('detailCa').addEventListener('click',()=>{store.direction='ca';renderDetail();rememberDetail()});
 $('detailUs').addEventListener('click',()=>{store.direction='us';renderDetail();rememberDetail()});
 $('resetSort').addEventListener('click',()=>{store.sort='fixed';try{localStorage.removeItem(key)}catch{}render()});
 $('refresh').addEventListener('click',()=>{store.manualRefresh=true;refresh('manual')});
 document.addEventListener('click',e=>{if(!e.target.closest('.sort-wrap')){$('sortMenu').hidden=true;$('sortToggle').setAttribute('aria-expanded','false')}});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('sortMenu').hidden){e.preventDefault();$('sortMenu').hidden=true;$('sortToggle').setAttribute('aria-expanded','false');$('sortToggle').focus();return;}if(e.key==='Escape'&&$('detailDialog').open&&$('detailDialog').dataset.pane==='true'&&!$('settingsDialog').open&&!$('sourceDialog').open&&!media?.isOpen()){e.preventDefault();closeDialog('detailDialog')}});
 $('pauseUpdates').addEventListener('click',()=>{store.paused=!store.paused;$('pauseUpdates').setAttribute('aria-pressed',String(!!store.paused));$('pauseUpdates').textContent=store.paused?'Resume automatic updates':'Pause automatic updates';$('refreshState').textContent=store.paused?'Automatic snapshot checks paused. Observation ages still expire.':'';if(!store.paused)refresh('resume')});
 render();refresh();
 setInterval(()=>{if(!document.hidden&&!store.paused)refresh('periodic')},60000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!store.paused)refresh('visible')});
 setInterval(()=>{if(!document.hidden)render()},60000);
}
init();
})();