const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const lab=path.resolve(process.argv[2]||path.join(__dirname,'../spec-graph-lab-v2'));
process.env.CANON_LAB=lab;
const A=require('./implementations/generation-001.cjs'),B=require('./implementations/generation-002/lab.cjs');
const results=[];
for(const subject of ['A','B']){
  const dir=path.join(__dirname,'subjects',subject);
  assert.deepEqual(fs.readFileSync(path.join(dir,'spec.json')),fs.readFileSync(path.join(__dirname,'definition/v2.json')));
  assert.deepEqual(fs.readFileSync(path.join(dir,'lab.cjs')),fs.readFileSync(path.join(__dirname,subject==='A'?'implementations/generation-001.cjs':'implementations/generation-002/lab.cjs')));
  const a=A.audit(dir),b=B.audit(dir);assert.deepStrictEqual(a,b);assert.equal(a.errors.length,0);assert.equal(a.stats.tests,7);assert.equal(a.stats.passed,7);assert.equal(a.stats.tokens,a.stats.covered);
  results.push({subject,mutualReportsEqual:true,stats:a.stats});
  const cli=cp.spawnSync(process.execPath,[path.join(dir,'lab.cjs'),'audit',dir],{encoding:'utf8',timeout:30000});
  assert.equal(cli.status,subject==='A'?1:0);results.at(-1).directSelfCLI={status:cli.status,passed:JSON.parse(cli.stdout).stats.passed};
}
console.log(JSON.stringify(results,null,2));
