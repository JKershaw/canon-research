const assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), cp=require('node:child_process');
const {audit,pin}=require('./lab.cjs');
const original=path.join(process.env.CANON_LAB || path.resolve(__dirname,'../../../spec-graph-lab-v2'),'examples/01-clamp');
function fixture(fn){ const dir=fs.mkdtempSync(path.join(os.tmpdir(),'canon-fixture-'));try{fs.cpSync(original,dir,{recursive:true});fn(dir);}finally{fs.rmSync(dir,{recursive:true,force:true});}}
function edit(dir,name,fn){const p=path.join(dir,name+'.json'), obj=JSON.parse(fs.readFileSync(p,'utf8'));fn(obj);fs.writeFileSync(p,JSON.stringify(obj));}
function cli(...args){return cp.spawnSync(process.execPath,[path.join(__dirname,'lab.cjs'),...args],{encoding:'utf8'});}
module.exports=[
 [['engine','audit','coverage','report','evidence','scope'],'valid clamp report',()=>{const r=audit(original);assert.equal(r.errors.length,0);assert.equal(r.stats.tokens,66);assert.equal(r.stats.covered,66);assert.equal(r.stats.passed,6);assert.equal(audit(original,{runTests:false}).stats.tests,0);}],
 [['definitions','closure'],'duplicate and unreachable',()=>fixture(d=>{edit(d,'spec',s=>s.nodes.push({id:'extra',rule:s.nodes[1].rule.toUpperCase(),requires:[]}));const r=audit(d);assert(r.errors.some(x=>x.includes('duplicate rule')));assert(r.errors.includes('Unreachable spec: extra'));})],
 [['anchors','fingerprint','pin','coverage'],'stale anchor and repin',()=>fixture(d=>{edit(d,'map',m=>m.links.lower[0].sha256='invalid');assert(audit(d).errors.some(x=>x.includes('stale fingerprint')));pin(d);assert.equal(audit(d).errors.length,0);})],
 [['scope'],'unlisted file',()=>fixture(d=>{fs.writeFileSync(path.join(d,'extra.js'),'let x=1;');assert(audit(d).errors.includes('Unlisted implementation file: extra.js'));})],
 [['closure'],'unknown dependency and cycle',()=>fixture(d=>{edit(d,'spec',s=>s.nodes[0].requires.push('clamp','nonexistent'));const r=audit(d);assert(r.errors.includes('Cycle at clamp'));assert(r.errors.includes('Unknown spec: nonexistent'));})],
 [['cli','why','where'],'query and exit behaviour',()=>{let r=cli('why',original,'index.cjs','3');assert.equal(r.status,0);assert(JSON.parse(r.stdout).direct.some(x=>x[0]==='lower'));r=cli('where',original,'clamp');assert.equal(r.status,0);assert.equal(JSON.parse(r.stdout).length,6);assert.equal(cli('bogus',original).status,1);}],
 [['evidence'],'test failure and warning',()=>fixture(d=>{fs.writeFileSync(path.join(d,'cases.cjs'),`module.exports=[[['lower'],'broken',()=>{throw Error('oops')}]]`);const r=audit(d);assert(r.errors.includes('Test failed: broken'));assert(r.warnings.includes('No directly linked passing test: lower'));})]
];
