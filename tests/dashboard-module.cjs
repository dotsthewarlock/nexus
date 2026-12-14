// VM harness executes the actual presentation and observation modules.
const vm=require('node:vm');
const moduleApi=require('../modules/observations.mjs');
const presentation=require('../modules/presentation.mjs');
const media=require('../modules/media.mjs');
const diagnostics=require('../modules/diagnostics.mjs');
const transport=require('../modules/collector-transport.mjs');
function body(code){if(!code.includes("./modules/observations.mjs?v=031a1"))throw Error('Expected versioned dashboard imports');return code.replace(/^import [^\n]+\n/gm,'');}
exports.check=code=>new vm.Script(body(code));
exports.run=(code,context,options)=>vm.runInNewContext(body(code),Object.assign(context,moduleApi,presentation,media,diagnostics,transport,{classifyObservation:moduleApi.classify}),options);
