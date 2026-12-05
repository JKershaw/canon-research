const assert=require('node:assert/strict'), P=require('./index.cjs');
module.exports=[
[['api','parse','offsets','scan'],'entry and offsets',()=>{let p=P('abc 12');assert.equal(p.nodes[2].sourceIndex,4);assert.equal(p.nodes[2].sourceEndIndex,6);assert.equal(p.toString(),'abc 12');assert.ok(p instanceof P);}],
[['space','divider'],'attached whitespace',()=>{assert.deepEqual(P('a , b').nodes[1],{type:'div',sourceIndex:1,sourceEndIndex:4,value:',',before:' ',after:' '});}],
[['quoted','comment','incomplete'],'incomplete lexical constructs',()=>{assert.equal(P('"abc').nodes[0].unclosed,true);assert.equal(P('/*abc').nodes[0].unclosed,true);assert.equal(P('a(b').nodes[0].unclosed,true);}],
[['calc','function','word','url'],'nested function and lexical rules',()=>{let p=P('calc(2 * 3) url(a/b) U+00??');assert.equal(p.nodes[0].nodes[2].type,'word');assert.equal(p.nodes[2].nodes[0].value,'a/b');assert.equal(p.nodes[4].type,'unicode-range');}],
[['walk'],'walk pruning and bubble',()=>{let p=P('a(b(c))'),seen=[];p.walk(n=>{seen.push(n.value);return false;});assert.deepEqual(seen,['a']);seen=[];p.walk(n=>seen.push(n.value),true);assert.deepEqual(seen,['c','b','a']);}],
[['stringify','string-leaf','string-tree'],'roundtrip and custom',()=>{let s='a( x, "y" /*z*/ )';assert.equal(P(s).toString(),s);assert.equal(P.stringify(P('a(b)').nodes,n=>n.value==='b'?'X':undefined),'a(X)');}],
[['unit','number-start','decimal','exponent'],'numeric grammar',()=>{assert.deepEqual(P.unit('-.5e+2px'),{number:'-.5e+2',unit:'px'});assert.equal(P.unit('abc'),false);assert.deepEqual(P.unit('1.e2'),{number:'1',unit:'.e2'});}],
];
