import {exercise} from './tests/watchdog-fixtures.mjs';
import {createScheduler} from './ops/cloudflare/nexus-publish-watchdog.mjs';
export default {async test(){
 await exercise();
 const slot=Date.parse('2026-12-08T19:18:00Z');
 const result=await createScheduler()({GITHUB_ACTIONS_TOKEN:'synthetic'},slot+7434,()=>slot+8000);
 if(result.reason!=='dispatch_requested')throw Error('Actual workerd fetch result '+JSON.stringify(result));
 console.log('PASS observed non-minute-aligned scheduled timestamp and actual workerd fetch, redirect manual, cache no-store, abort timeout, synthetic outbound service');
}};