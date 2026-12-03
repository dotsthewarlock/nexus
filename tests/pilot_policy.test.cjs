'use strict';
const assert=require('node:assert/strict'),D=require('../decision.js');
const fixtures=require('../pilot/evidence/policy-fixtures.json');
for(const row of fixtures.cases){const actual=D.sourceEvidence(row.source,{generated_at:row.snapshot},Date.parse(fixtures.now));for(const [key,value] of Object.entries(row.expected))assert.equal(actual[key],value,`${row.id} ${key}`);}
console.log(`${fixtures.cases.length} shared Python/JS freshness fixtures passed`);
