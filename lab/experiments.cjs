const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {audit,pin}=require('./lab.cjs');
const baseline=path.join(__dirname,'examples','01-clamp');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'spec-lab-'));
const report=[];
const digest=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const change=(d,f,fn)=>fs.writeFileSync(path.join(d,f),fn(fs.readFileSync(path.join(d,f),'utf8')));
const updateMap=(d,fn)=>change(d,'map.json',s=>JSON.stringify(fn(JSON.parse(s)),null,2)+'\n');
function trial(name,action,expected){
 const d=path.join(root,String(report.length));fs.cpSync(baseline,d,{recursive:true});action(d);
 const r=audit(d),result={name,expected,specUnchanged:digest(path.join(d,'spec.json'))===digest(path.join(baseline,'spec.json')),stats:r.stats,errors:r.errors,warnings:r.warnings};
 report.push(result);
}
try{
 trial('Rewrite with Math.min/Math.max',d=>{
  change(d,'index.cjs',s=>s.replace('  if (x < lo) return lo;\n  if (x > hi) return hi;\n  return x;','  return Math.min(hi, Math.max(lo, x));'));
  updateMap(d,m=>{m.links.interface[1].lines=[4,4];for(const id of ['lower','upper','inside'])m.links[id][0].lines=[3,3];return m});pin(d);
 },'Full coverage and all tests pass; spec unchanged.');
 trial('Unmapped implementation appended',d=>change(d,'index.cjs',s=>s+'const unused = 42;\n'),'Coverage fails even though tests pass.');
 trial('Edit implementation without updating its fingerprint',d=>change(d,'index.cjs',s=>s.replace('return lo;','return lo + 1;')),'Fingerprint and tests fail.');
 trial('Incorrect implementation with fresh fingerprint',d=>{change(d,'index.cjs',s=>s.replace('return lo;','return lo + 1;'));pin(d)},'Coverage passes, tests fail.');
 trial('Swap two valid but semantically wrong code references',d=>updateMap(d,m=>{[m.links.lower,m.links.upper]=[m.links.upper,m.links.lower];return m}),'Coverage and tests both pass, despite false traceability.');
 trial('Remove an implementation link',d=>updateMap(d,m=>{delete m.links.lower;return m}),'Coverage and missing implementation checks fail.');
 trial('Add a disconnected source file',d=>fs.writeFileSync(path.join(d,'extra.cjs'),'module.exports = 42;\n'),'Scope discovery rejects the unlisted implementation file.');
 trial('Create a specification dependency cycle',d=>change(d,'spec.json',s=>{const m=JSON.parse(s);m.nodes.find(n=>n.id==='lower').requires=['clamp'];return JSON.stringify(m,null,2)}),'Dependency cycle rejected.');
 // A separate, previously untested edge case: signed zero is observable in JS.
 const oldClamp=require(path.join(baseline,'index.cjs'));
 const newClamp=require(path.join(root,'0','index.cjs'));
 const sameSignedZero=Object.is(oldClamp(-0,0,1),newClamp(-0,0,1));
 report[0].signedZeroCounterexample={input:'(-0, +0, 1)',original:Object.is(oldClamp(-0,0,1),-0)?'-0':'+0',rewritten:Object.is(newClamp(-0,0,1),-0)?'-0':'+0',equivalent:sameSignedZero};
 if(sameSignedZero)throw Error('Expected signed-zero counterexample');
 console.log(JSON.stringify(report,null,2));
 const [rewrite,unmapped,stale,wrong,swap,missing,extra,cycle]=report;
 const assert=require('node:assert/strict');
 assert.equal(rewrite.errors.length,0);assert.equal(rewrite.specUnchanged,true);assert.equal(rewrite.stats.covered,rewrite.stats.tokens);
 assert(unmapped.errors.some(x=>x.includes('Unmapped')));assert.equal(unmapped.stats.passed,unmapped.stats.tests);
 assert(stale.errors.some(x=>x.includes('stale fingerprint')));assert(wrong.errors.every(x=>x.startsWith('Test failed')));assert(wrong.stats.passed<wrong.stats.tests);assert.equal(wrong.stats.covered,wrong.stats.tokens);
 assert.equal(swap.errors.length,0);assert(missing.errors.some(x=>x.includes('No implementation')));assert(extra.errors.some(x=>x.includes('Unlisted implementation')));assert(cycle.errors.some(x=>x.includes('Cycle')));
}finally{fs.rmSync(root,{recursive:true,force:true});}
