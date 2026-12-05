const assert=require('node:assert/strict'),clamp=require('./index.cjs');
module.exports=[
 [['valid'],'Reject reversed or nonfinite bounds and values',()=>{for(const a of [[1,3,2],[NaN,0,1],[1,0,Infinity],[1,-Infinity,2]])assert.throws(()=>clamp(...a),RangeError)}],
 [['lower'],'Below lower bound',()=>assert.equal(clamp(-2,0,3),0)],
 [['upper'],'Above upper bound',()=>assert.equal(clamp(9,0,3),3)],
 [['inside'],'Within bounds including endpoints',()=>{for(const x of [0,1,3])assert.equal(clamp(x,0,3),x)}],
 [['interface'],'Callable export',()=>assert.equal(typeof clamp,'function')],
 [['lower','upper','inside'],'Exhaustive small integer domain',()=>{for(let lo=-5;lo<=5;lo++)for(let hi=lo;hi<=5;hi++)for(let x=-8;x<=8;x++)assert.equal(clamp(x,lo,hi),Math.min(hi,Math.max(lo,x)))}]
];
