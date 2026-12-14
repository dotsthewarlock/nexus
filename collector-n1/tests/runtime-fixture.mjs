import {fixture} from './fixtures.mjs';
export default {fetch(req){try{return fixture(req)}catch{return new Response('Unexpected synthetic endpoint',{status:502})}}};
