import {cbp,cbsaHtml,cbsaCsv,dwt,hours} from '../adapters/border.mjs';
import {ontario} from '../adapters/ontario.mjs';
import {collect} from '../collector.mjs';
import {keys} from '../policy.mjs';
import {raws,NOW,fixture} from './fixtures.mjs';
const normalized={cbp:cbp(raws.cbp),cbsaHtml:cbsaHtml(raws.cbsaHtml),cbsaCsv:cbsaCsv(raws.cbsaCsv),cbsa_hours:hours(raws.cbsa_hours),dwt:dwt(raws.dwt)};
for(const [k,kind] of [['ontario511','events'],['ontario511_construction','construction'],['ontario511_road_conditions','road_conditions'],['ontario511_alerts','alerts']])normalized[k]=ontario(raws[k],kind,NOW);
const {snapshot}=await collect({previous:null,planned:keys,run:'12345',trigger:'schedule',deadline:NOW+90000,secret:'synthetic-key-not-secret',fetcher:async u=>fixture(u),now:()=>NOW});
console.log(JSON.stringify({raws,normalized,snapshot,now:NOW}));
