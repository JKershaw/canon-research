const assert=require('node:assert/strict'),b=require('./index.cjs'),{cents}=require('./money.cjs');
const items=[{price:125,quantity:2},{price:300,quantity:1}];
module.exports=[
 [['money'],'Reject unsafe or negative monetary/integer values',()=>{for(const x of [-1,1.5,Infinity,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>cents(x),RangeError);assert.equal(cents(0),0)}],
 [['subtotal','money'],'Sum products and guard invalid quantity/overflow',()=>{assert.equal(b.subtotal(items),550);assert.equal(b.subtotal([]),0);assert.throws(()=>b.subtotal([{price:3,quantity:-1}]),RangeError);assert.throws(()=>b.subtotal([{price:Number.MAX_SAFE_INTEGER,quantity:2}]),RangeError)}],
 [['total','money'],'Discount and zero floor',()=>{assert.equal(b.total(items,100),450);assert.equal(b.total(items,999),0);assert.equal(b.total(items),550);assert.throws(()=>b.total(items,-1),RangeError)}],
 [['receipt','subtotal','total'],'Receipt uses same totals and discount',()=>assert.deepEqual(b.receipt(items,100),{subtotal:550,discount:100,total:450})],
 [['interface'],'Exports available',()=>assert.deepEqual(Object.keys(b).sort(),['receipt','subtotal','total'])]
];
