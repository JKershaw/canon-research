import U from './upstream/dist/priority-queue.js';
import C from './candidate/queue.mjs';
const run=(Q,f)=>{const q=new Q();f(q);const o=[];while(q.size)o.push(q.dequeue());return o.join(',')};
const probes={
 'infinite-equal':q=>{q.enqueue('a',{priority:Infinity});q.enqueue('b',{priority:Infinity});q.enqueue('z');q.enqueue('c',{priority:Infinity})},
 'priority-undefined':q=>{q.enqueue('a',{priority:undefined});q.enqueue('b',{priority:1})},
 'inherited-priority':q=>{q.enqueue('a');q.enqueue('b',Object.create({priority:5}))},
 'setPriority-undefined-id':q=>{q.enqueue('a');q.enqueue('b',{priority:2});q.setPriority(undefined,9)},
};
const out={};for(const[k,f]of Object.entries(probes)){let u,c;try{u=run(U,f)}catch(e){u='throw '+e.name}try{c=run(C,f)}catch(e){c='throw '+e.name}out[k]={upstream:u,candidate:c,agree:u===c}}
console.log(JSON.stringify(out,null,1));
