// Adapt the existing VM fixtures to the actual native observation module.
const vm=require('node:vm');
const moduleApi=require('../modules/observations.mjs');
const importLine=/^import \{[^\n]+\} from '\.\/modules\/observations\.mjs\?v=pilot02';\n/;
function body(code){if(!importLine.test(code))throw Error('Expected versioned dashboard module import');return code.replace(importLine,'');}
exports.check=code=>new vm.Script(body(code));
exports.run=(code,context,options)=>vm.runInNewContext(body(code),Object.assign(context,moduleApi,{classifyObservation:moduleApi.classify}),options);
