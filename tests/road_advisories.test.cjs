'use strict';
const assert=require('node:assert/strict');
const D=require('../decision.js');
const {createPresentation}=require('../modules/presentation.mjs');
const now=Date.parse('2026-12-03T06:00:00Z');
const stamp=m=>new Date(now+m*60000).toISOString();
const data={generated_at:stamp(-1),sources:{ontario511:{status:'ok',retrieved_at:stamp(-1)},ontario511_construction:{status:'ok',retrieved_at:stamp(-30)}},supplemental:{}};
const p=createPresentation({store:{data},D,IDS:[],NAMES:{},sourceKey:()=>'',classifyObservation:()=>{},availability:()=>{}});
const row={roadway:'Huron Church Road',description:'road work',direction:'Northbound',is_full_closure:true,last_updated:stamp(-3),start_at:stamp(-20),planned_end_at:stamp(20),schedule:{kind:'none'},organization:'MTO',source_id:'1',link_id:'2',latitude:42.29,longitude:-83.06};
data.supplemental.ontario511_events=[row];
let a=p.roadAdvisories(data,now);assert.equal(a.length,1);assert.equal(a[0].material,true);assert.match(a[0].text,/Reported road closure/);
data.supplemental.ontario511_construction=[{...row}];assert.equal(p.roadAdvisories(data,now).length,1);
data.supplemental.ontario511_construction=[{...row,direction:'Southbound'}];assert.equal(p.roadAdvisories(data,now).length,2);
data.supplemental.ontario511_construction=[];
for(const [change,timing,material] of [
 [{planned_end_at:stamp(-1)},null,false],[{start_at:stamp(1)},'Upcoming',false],
 [{schedule:undefined},'Schedule unverified',false],[{schedule:{kind:'unresolved'}},'Schedule unverified',false],
 [{schedule:{kind:'daily_local',start_minute:1380,end_minute:300}},'Reported active',true],
 [{schedule:{kind:'daily_local',start_minute:600,end_minute:700}},'Outside reported schedule',false],
 [{last_updated:null},'Update time unverified',false]
]){
 data.supplemental.ontario511_events=[{...row,...change}];a=p.roadAdvisories(data,now);
 if(timing===null)assert.equal(a.length,0);else{assert.equal(a[0].timing,timing);assert.equal(a[0].material,material);}
}
data.supplemental.ontario511_events=[row];data.sources.ontario511={status:'error',retained_previous:true,last_success_at:stamp(-5),retrieved_at:stamp(-1)};
assert.equal(p.roadAdvisories(data,now)[0].timing,'Historical context');
assert.equal(p.roadAdvisories(data,now)[0].material,false);
console.log('PASS A1 regional advice, source gates, expiry, recurrence, identity and direction');

data.sources.ontario511={status:'ok',retrieved_at:stamp(-1)};
data.supplemental.ontario511_events=[{...row,last_updated:stamp(-121)}];
assert.equal(p.roadAdvisories(data,now)[0].material,false);
const dst=Date.parse('2026-11-01T06:30:00Z');
data.generated_at=new Date(dst-60000).toISOString();
data.sources.ontario511.retrieved_at=data.generated_at;
data.supplemental.ontario511_events=[{...row,start_at:new Date(dst-3600000).toISOString(),planned_end_at:new Date(dst+3600000).toISOString(),last_updated:data.generated_at,schedule:{kind:'daily_local',start_minute:0,end_minute:300}}];
assert.equal(p.roadAdvisories(data,dst)[0].timing,'Schedule unverified');
