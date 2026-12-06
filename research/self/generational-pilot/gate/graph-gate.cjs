// Frozen small-graph contract gate, no dependency on the reference engine.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const {audit} = require(path.resolve(process.argv[2]));
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'canon-graph-gate-'));
const ids = ['a','b','c'];
const write = (name,obj) => fs.writeFileSync(path.join(dir,name),JSON.stringify(obj));
const anchor = {file:'subject.cjs',lines:[1,1],sha256:createHash('sha256').update('const x = 1;').digest('hex')};
const failures = [], byKind = {valid:0,cycle:0,unreachable:0,both:0};
try {
  fs.writeFileSync(path.join(dir,'subject.cjs'),'const x = 1;\n');
  // No cases.cjs: disabling evidence must not attempt to load it.
  write('map.json',{scope:['subject.cjs'],links:Object.fromEntries(ids.map(id=>[id,[anchor]]))});
  for(let mask=0;mask<512;mask++){
    const edge = ids.map((_,i)=>ids.map((_,j)=>Boolean(mask & (1<<(i*3+j)))));
    // Floyd-Warshall on non-reflexive adjacency, independent of the engine's graph walk.
    const reachable=edge.map(row=>row.slice());
    for(let k=0;k<3;k++)for(let i=0;i<3;i++)for(let j=0;j<3;j++)reachable[i][j] ||= reachable[i][k] && reachable[k][j];
    const cyclic=ids.some((_,i)=>reachable[i][i]);
    const orphan=ids.some((_,j)=>j!==0&&!reachable[0][j]);
    const kind=cyclic?(orphan?'both':'cycle'):(orphan?'unreachable':'valid');byKind[kind]++;
    write('spec.json',{title:'Graph gate',root:'a',nodes:ids.map((id,i)=>({id,rule:`Definition ${id}`,requires:ids.filter((_,j)=>edge[i][j])}))});
    try {
      const r=audit(dir,{runTests:false});
      assert.equal(r.errors.length>0,cyclic||orphan,'accept/reject');
      assert.deepEqual(r.nodes.map(n=>n.id),ids,'node declaration order');
      for(let i=0;i<3;i++)assert.deepEqual([...r.nodes[i].closure].sort(),ids.filter((_,j)=>i===j||reachable[i][j]),`closure ${ids[i]}`);
      assert.deepEqual(r.stats,{nodes:3,anchors:3,tokens:5,covered:5,shared:5,tests:0,passed:0},'coverage and evidence disabled');
      assert.deepEqual(r.evidence,[],'evidence disabled');
    }catch(e){failures.push({mask,kind,message:e.message});}
  }
  console.log(JSON.stringify({node:process.version,graphs:512,byKind,passed:512-failures.length,failed:failures.length,failures},null,2));
  if(failures.length)process.exitCode=1;
}finally{fs.rmSync(dir,{recursive:true,force:true});}
