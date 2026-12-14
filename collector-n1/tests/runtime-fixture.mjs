import {fixture} from './fixtures.mjs';
export default {async fetch(req){try{await new Promise(r=>setTimeout(r,120));return fixture(req)}catch{return new Response('Unexpected synthetic endpoint',{status:502})}}};
