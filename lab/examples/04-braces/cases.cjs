const a=require('node:assert/strict'),b=require('./index.cjs'),m=require('balanced-match');
module.exports=[
 [['api','recursive'],'Empty input and leading empty braces',()=>{a.deepEqual(b(''),[]);a.deepEqual(b('{}x{a,b}'),['{}xa','{}xb'])}],
 [['escapes'],'Escaped punctuation is literal',()=>{a.deepEqual(b('x\\{a,b\\}'),['x{a,b}']);a.deepEqual(b('{a\\,b,c}'),['a,b','c']);a.deepEqual(b('a\\.b'),['a.b']);a.deepEqual(b('a\\\\b'),['a\\b'])}],
 [['literal'],'Literal and dollar-prefixed forms',()=>{a.deepEqual(b('a{b}c'),['a{b}c']);a.deepEqual(b('${a,b}{c,d}'),['${a,b}c','${a,b}d']);a.deepEqual(b('abc'),['abc'])}],
 [['alternatives','split','recursive'],'Nested comma alternatives and outer braces',()=>{a.deepEqual(b('{a,{b,c},d}'),['a','b','c','d']);a.deepEqual(b('x{{a,b}}y'),['x{a}y','x{b}y'])}],
 [['suffix','combine'],'Cartesian product and empty handling',()=>{a.deepEqual(b('{a,b}{1,2}'),['a1','a2','b1','b2']);a.deepEqual(b('{,}'),[])}],
 [['sequence','step','values'],'Increasing, decreasing, padded and alpha sequences',()=>{for(const [x,y] of [['{1..5..2}',['1','3','5']],['{5..1..-2}',['5','3','1']],['{01..03}',['01','02','03']],['{-02..0}',['-02','-01','000']],['{a..c}',['a','b','c']]])a.deepEqual(b(x),y)}],
 [['matcher','slices','range','nested'],'Balanced range with nested delimiters and suffix',()=>{a.deepEqual(m('{','}','a{b{c}d}e'),{start:1,end:7,pre:'a',body:'b{c}d',post:'e'});a.deepEqual(m.range('|','|','a|b|c'),[1,3]);a.equal(m('{','}','abc'),undefined);a.deepEqual(m.range('{','}','{{a}'),[1,3])}],
 [['regex'],'Regex delimiter matching',()=>a.deepEqual(m(/\[/,/\]/,'a[b]c'),{start:1,end:3,pre:'a',body:'b',post:'c'})]
];
