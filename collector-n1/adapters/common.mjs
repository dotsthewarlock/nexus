// Pure, bounded normalization helpers; no network or runtime bindings.
export const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export const clean=(x,n=280)=>String(x??'').trim().slice(0,n);
export const words=x=>clean(x,2000).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export const ids=['ambassador','tunnel','gordie'];
export const crossing=x=>{const s=words(x);return s.includes('ambassador bridge')?'ambassador':s.includes('gordie howe international bridge')?'gordie':['windsor detroit tunnel','detroit windsor tunnel','windsor tunnel'].some(a=>s.includes(a))?'tunnel':null};
export const integer=x=>{if(typeof x!=='number'&&(typeof x!=='string'||!/^[-+]?\d+$/.test(x.trim())))return null;const n=Number(x);return Number.isSafeInteger(n)&&n>=0?n:null};
export const iso=n=>new Date(n).toISOString().replace('.000Z','Z');
export const time=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
export const list=x=>{const a=JSON.parse(x);if(!Array.isArray(a)||a.length>100000)throw Error('invalid_payload');return a};
const zones={EST:-5,EDT:-4,CST:-6,CDT:-5,MST:-7,MDT:-6,PST:-8,PDT:-7,AST:-4,ADT:-3};
const eastern=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function wall(y,m,d,h,min,sec=0,zone='',strict=false){
 const t=Date.UTC(y,m-1,d,h,min,sec),date=new Date(t);
 if(y<2000||y>2099||date.getUTCFullYear()!==y||date.getUTCMonth()!==m-1||date.getUTCDate()!==d||date.getUTCHours()!==h||date.getUTCMinutes()!==min||date.getUTCSeconds()!==sec)return null;
 if(zone)return Object.hasOwn(zones,zone.toUpperCase())?iso(t-zones[zone.toUpperCase()]*3600000):null;
 const candidates=[-4,-5].map(off=>t-off*3600000).filter(n=>{const p=Object.fromEntries(eastern.formatToParts(n).map(x=>[x.type,Number(x.value)]));return p.year===y&&p.month===m&&p.day===d&&p.hour===h&&p.minute===min&&p.second===sec});
 return candidates.length===1||!strict&&candidates.length===2?iso(Math.min(...candidates)):null;
}
export function cbsaTime(x){const m=clean(x).match(/(20\d\d)[-/](\d{1,2})[-/](\d{1,2})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([A-Za-z]{2,4})?/);return m?wall(...m.slice(1,6).map(Number),0,m[6]||''):null}
export function operatorTime(x){const m=clean(x).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/i);return m&&+m[4]>=1&&+m[4]<=12?wall(+m[3],+m[1],+m[2],+m[4]%12+(m[7].toUpperCase()==='PM'?12:0),+m[5],+m[6],'',true):null}
export const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function choose(rows,cats){
 if(!rows.length)return null;if(rows.every(r=>equal(r,rows[0])))return rows[0];
 const winners=rows.filter(a=>rows.every(b=>{if(equal(a,b))return true;let newer=false;for(const k of cats){const x=time(a[k]?.observation_at),y=time(b[k]?.observation_at);if(x===null&&y!==null||x!==null&&y!==null&&x<y||x===y&&!equal(a[k],b[k]))return false;if(x!==null&&(y===null||x>y))newer=true}return newer}));
 return winners.length&&winners.every(r=>equal(r,winners[0]))?winners[0]:null;
}
export function grouped(rows,cats){const out={};for(const [k,v] of Object.entries(rows)){const r=choose(v,cats);if(r)out[k]=r}if(!Object.keys(out).length)throw Error('invalid_payload');return out}
export function push(groups,k,r){const rows=groups[k]??=[];if(rows.length>=64)throw Error('invalid_payload');rows.push(r)}
