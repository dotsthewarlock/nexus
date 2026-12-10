(async()=>{const {exercise}=await import('./watchdog-fixtures.mjs');await exercise()})().catch(e=>{console.error(e);process.exitCode=1});
