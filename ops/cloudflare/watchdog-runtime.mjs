import {exercise,phaseExercise,fixturePolicy} from './tests/watchdog-fixtures.mjs';
import {createScheduler} from './ops/cloudflare/nexus-publish-watchdog.mjs';
export default {async test(){
 await exercise();
 await phaseExercise(fixturePolicy);
 const at=Date.parse('2026-12-08T19:18:00Z');
 const result=await createScheduler()({GITHUB_ACTIONS_TOKEN:'synthetic',NEXUS_POLICY:fixturePolicy},at+7434,()=>at+8000);
 if(result.reason!=='dispatch_requested')throw Error('Actual workerd fetch '+JSON.stringify(result));
 console.log('PASS actual pinned workerd synthetic outbound service');
}};
