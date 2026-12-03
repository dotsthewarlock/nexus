// Verify numeric parity against the actual pinned Pages baseline classifier.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {IDS,classify} from '../../modules/observations.mjs';
const D=createRequire(import.meta.url)('../../decision.js');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const baseline=process.argv[2];
const text=fs.readFileSync(baseline?path.join(baseline,'dashboard.js'):path.join(root,'pilot/evidence/baseline-dashboard.js'),'utf8');
const part=text.slice(text.indexOf('const rawKey='),text.indexOf('function displayModel'));
const configs=[['ca','passenger','regular'],['us','passenger','regular'],['us','passenger','nexus'],['us','passenger','ready'],['ca','commercial','regular'],['us','commercial','regular'],['us','commercial','fast']];
let n=0,delta=[];for(const f of fs.readdirSync(path.join(root,'pilot/evidence')).filter(n=>/^snapshot-\d+\.json$/.test(n))){const data=JSON.parse(fs.readFileSync(path.join(root,'pilot/evidence',f)));for(const m of [0,10,20,60,120,121]){const now=Date.parse(data.generated_at)+m*60000;for(const c of configs)for(const id of IDS){const [dir,vehicle,lane]=c;const old=vm.runInNewContext(part+'\nclassify(id,dir,lane)',{D,store:{data,vehicle,lane},primary:d=>d==='ca'?'cbsa':'cbp',age:s=>D.age(s,now),Date:{now:()=>now},id,dir,lane});const next=classify(data,id,dir,vehicle,lane,D,now);n++;if(old.kind!==next.kind||old.minutes!==next.minutes)delta.push({f,m,id,c,old:old.kind,next:next.kind});}}}
const result={cases:n,numeric_or_kind_differences:delta};fs.writeFileSync(path.join(root,'pilot/evidence/parity-results.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));assert.equal(delta.length,0);
