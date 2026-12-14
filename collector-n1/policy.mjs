// Initial N1 projection of E2.1 policy; parity checked against policy.json in CI.
export const MIN=60000;
export const policy=Object.freeze({minimum:6*MIN,target:11*MIN,deadline:90000,timeout:20000,maxBody:8000000,maxSource:28672,maxSnapshot:262144,historyBytes:96*1024*1024,historyDays:30,historyRows:7200,diagnosticBytes:32768});
export const sources=Object.freeze({
 cbp:{group:'cbp',cache:9,limit:1,path:['directions','us'],urls:['https://bwt.cbp.gov/api/waittimes']},
 cbsa:{group:'cbsa',cache:9,limit:2,path:['directions','ca'],urls:['https://www.cbsa-asfc.gc.ca/bwt-taf/menu-eng.html','https://www.cbsa-asfc.gc.ca/bwt-taf/bwt-eng.csv']},
 dwt:{group:'dwt',cache:9,limit:1,path:['supplemental','dwt'],urls:['https://api.dwtunnel.com/api/traffic/conditionspublic']},
 cbsa_hours:{group:'cbsa',cache:1440,limit:1,path:['supplemental','cbsa_nexus_hours'],urls:['https://www.cbsa-asfc.gc.ca/data/cbsa-offices-services-bureaux-asfc-en.json']},
 ontario511:{group:'ontario',cache:10,limit:1,path:['supplemental','ontario511_events'],urls:['https://511on.ca/api/v2/get/event'],kind:'events'},
 ontario511_construction:{group:'ontario',cache:60,limit:1,path:['supplemental','ontario511_construction'],urls:['https://511on.ca/api/v2/get/constructionprojects'],kind:'construction'},
 ontario511_road_conditions:{group:'ontario',cache:30,limit:1,path:['supplemental','ontario511_road_conditions'],urls:['https://511on.ca/api/v3/get/roadconditions'],kind:'road_conditions'},
 ontario511_alerts:{group:'ontario',cache:10,limit:1,path:['supplemental','ontario511_alerts'],urls:['https://511on.ca/api/v2/get/alerts'],kind:'alerts'}
});
export const keys=Object.keys(sources);
export const configured=(k,key)=>sources[k].group!=='ontario'||!!key;
export const RETRY_MIN=60*MIN;
