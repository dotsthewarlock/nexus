export const NOW=Date.parse('2026-12-14T04:30:00Z');
const lane=(delay,status='Lanes Open',count='2',update='At 11:00 pm EST')=>({delay_minutes:delay,operational_status:status,lanes_open:count,update_time:update});
const port=(name,delay)=>({port_name:'Detroit',crossing_name:name,date:'12/13/2026',time:'23:15:00',hours:'24 hrs/day',port_status:'Open',construction_notice:'Synthetic',passenger_vehicle_lanes:{standard_lanes:lane(delay),NEXUS_SENTRI_lanes:lane('0'),ready_lanes:lane('','N/A','')},commercial_vehicle_lanes:{standard_lanes:lane('12'),FAST_lanes:lane('','Lanes Closed','0')},pedestrian_lanes:{standard_lanes:lane('','Update Pending','')}});
const names=['Ambassador Bridge','Windsor-Detroit Tunnel','Gordie Howe International Bridge'];
const borderRows=names.map((name,i)=>[name,i===0?'1 hour 5 minutes':'35 minutes',i===0?'No Delay':'12 minutes','2026-12-13 23:00 EST']);
const t=NOW/1000;
const event={ID:1,Latitude:42.25,Longitude:-83.1,RoadwayName:'HWY 401',Description:'Lane closure',StartDate:t-60,PlannedEndDate:t+3600,IsFullClosure:true,Reported:t-120,LastUpdated:t-30};
export const raws={
 cbp:JSON.stringify([...names.map((n,i)=>port(n,i*5)),{...port('Other Bridge',2),port_name:'Elsewhere'}]),
 cbsaHtml:'<table><tr><th>Port</th><th>Commercial</th><th>Traveller</th><th>Updated</th></tr>'+borderRows.map(r=>'<tr>'+r.map(x=>'<td><span>'+x+'</span></td>').join('')+'</tr>').join('')+'</table>',
 cbsaCsv:borderRows.map(r=>r.map(x=>'"'+x+'"').join(',')).join('\r\n'),
 cbsa_hours:JSON.stringify({offices:names.map(name=>({name,hours:[{labelEn:'Dedicated NEXUS lanes towards Canada',officeHours:[{labelEn:'Weekdays',start:'07:00',end:'22:00'}]}]}))}),
 dwt:JSON.stringify([{Direction:'Detroit to Windsor',DetailsDate:'12/13/2026 11:00:00 PM',CarLaneCount:3,NexusLaneCount:1,TruckLaneCount:0,DetailsTravelTime:'Normal'},{Direction:'Windsor to Detroit',DetailsDate:'12/13/2026 11:05:00 PM',CarLaneCount:'4',NexusLaneCount:'2',TruckLaneCount:'1',DetailsTravelTime:'Slow'}]),
 ontario511:JSON.stringify([event,{...event,ID:2,Latitude:43.6,Longitude:-79.6},{...event,ID:3,RoadwayName:'Unrelated'}]),
 ontario511_construction:JSON.stringify([{...event,ID:4,StartDate:t+3600,PlannedEndDate:t+86400}]),
 ontario511_road_conditions:JSON.stringify([{RoadwayName:'HWY 401',LocationDescription:'Windsor to Essex',Condition:['Snow covered'],Visibility:'Poor',LastUpdated:t-60},{RoadwayName:'HWY 401',LocationDescription:'Southwestern',Condition:['Dry']}]),
 ontario511_alerts:JSON.stringify([{Id:5,Message:'Windsor HWY 401 alert',Notes:'Regional context',Regions:['Southwestern'],StartTime:t-10,EndTime:t+3600,LastUpdated:t-30,HighImportance:true}])
};
const map={
 '/api/waittimes':'cbp','/bwt-taf/menu-eng.html':'cbsaHtml','/bwt-taf/bwt-eng.csv':'cbsaCsv','/data/cbsa-offices-services-bureaux-asfc-en.json':'cbsa_hours','/api/traffic/conditionspublic':'dwt',
 '/api/v2/get/event':'ontario511','/api/v2/get/constructionprojects':'ontario511_construction','/api/v3/get/roadconditions':'ontario511_road_conditions','/api/v2/get/alerts':'ontario511_alerts'
};
export function fixture(url){const u=new URL(typeof url==='string'?url:url.url),key=map[u.pathname];if(!key)throw Error('Unexpected synthetic outbound path');return new Response(raws[key],{status:200,headers:{'Content-Type':'text/plain'}})}
