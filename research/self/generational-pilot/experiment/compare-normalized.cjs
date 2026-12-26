const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=__dirname, lab=path.resolve(process.argv[2]||path.join(root,'../spec-graph-lab-v2'));
const old=path.join(root,'implementations/generation-001.cjs'), next=path.resolve(process.argv[3]||path.join(root,'implementations/generation-002/lab.cjs'));
const A=require(old), B=require(next);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'canon-compare-'));
const outcomes=[];
const observe=fn=>{try{return {value:fn()}}catch(e){return {exception:e.name,message:e.message.split("\nRequire stack:")[0]}}};
function comparison(name,a,b){let match=true;try{assert.deepStrictEqual(a,b)}catch{match=false};const differences=[];if(!match){for(const k of new Set([...Object.keys(a.value||a),...Object.keys(b.value||b)])){const x=(a.value||a)[k],y=(b.value||b)[k];try{assert.deepStrictEqual(x,y)}catch{differences.push(k)}}}outcomes.push({name,match,differences,...(!match?{a:diff(a,differences),b:diff(b,differences)}:{})});}
function diff(r,keys){return Object.fromEntries(keys.map(k=>[k,(r.value||r)[k]]));}
function edit(d,f,fn){const p=path.join(d,f+'.json'),o=JSON.parse(fs.readFileSync(p));fn(o);fs.writeFileSync(p,JSON.stringify(o));}
function cli(engine,...args){const r=cp.spawnSync(process.execPath,[engine,...args],{encoding:'utf8',timeout:10000});let stdout;try{stdout=JSON.parse(r.stdout)}catch{stdout=r.stdout};return {status:r.status,signal:r.signal,stdout,stderr:r.stderr.replaceAll(engine,'<engine>').replace(/\n\s+at .*?(?=\n|$)/g,'').replace(/<engine>:\d+[^\n]*\n[^\n]*\n[^\n]*\n/g,'<engine>\n')};}
const fixture=path.join(lab,'examples/01-clamp');
const variants={
  'duplicate ID':d=>edit(d,'spec',s=>s.nodes.push({...s.nodes[1]})),
  'empty rule':d=>edit(d,'spec',s=>s.nodes[1].rule=' '),
  'duplicate normalized rule':d=>edit(d,'spec',s=>s.nodes[1].rule=s.nodes[2].rule.toUpperCase()+' '),
  'duplicate scope':d=>edit(d,'map',m=>m.scope.push(m.scope[0])),
  'unknown root':d=>edit(d,'spec',s=>s.root='not-here'),
  'unknown dependency':d=>edit(d,'spec',s=>s.nodes[0].requires.push('unknown')),
  'repeated unknown dependency':d=>edit(d,'spec',s=>{s.nodes[1].requires.push('unknown');s.nodes[2].requires.push('unknown')}),
  'unreachable definition':d=>edit(d,'spec',s=>s.nodes.push({id:'orphan',rule:'Orphaned.',requires:[]})),
  'self cycle':d=>edit(d,'spec',s=>s.nodes[0].requires.push('clamp')),
  'mutual cycle':d=>edit(d,'spec',s=>{s.nodes[1].requires.push('valid');s.nodes[2].requires.push('interface')}),
  'unreachable cycle':d=>edit(d,'spec',s=>s.nodes.push({id:'a',rule:'Orphan A',requires:['b']},{id:'b',rule:'Orphan B',requires:['a']})),
  'stale anchor':d=>edit(d,'map',m=>m.links.lower[0].sha256='bad'),
  'repeated anchor':d=>edit(d,'map',m=>m.links.lower.push(m.links.lower[0])),
  'overlapping anchor':d=>edit(d,'map',m=>m.links.upper.push(m.links.lower[0])),
  'unknown mapping':d=>edit(d,'map',m=>m.links.unknown=m.links.lower),
  'outside scope':d=>edit(d,'map',m=>m.links.lower[0].file='absent.js'),
  'bad line range':d=>edit(d,'map',m=>m.links.lower[0].lines=[0,999]),
  'missing anchor':d=>edit(d,'map',m=>delete m.links.lower),
  'unlisted nested file':d=>{fs.mkdirSync(path.join(d,'nested'));fs.writeFileSync(path.join(d,'nested/a.mjs'),'let a=1;')},
  'unmapped appended code':d=>fs.appendFileSync(path.join(d,'index.cjs'),'\nlet a=1;\n'),
  'comment only anchor':d=>{fs.appendFileSync(path.join(d,'index.cjs'),'// comment\n');edit(d,'map',m=>m.links.lower[0].lines=[7,7]);A.pin(d)},
  'evidence fails':d=>fs.writeFileSync(path.join(d,'cases.cjs'),`module.exports=[[['lower'],'failure',()=>{throw Error('oops')}]]`),
  'unknown test ID':d=>fs.writeFileSync(path.join(d,'cases.cjs'),`module.exports=[[['unknown'],'unknown',()=>{}]]`),
  'empty evidence':d=>fs.writeFileSync(path.join(d,'cases.cjs'),'module.exports=[]'),
  'missing evidence':d=>fs.unlinkSync(path.join(d,'cases.cjs')),
  'invalid JS':d=>fs.writeFileSync(path.join(d,'index.cjs'),'let = ;'),
  'missing source':d=>fs.unlinkSync(path.join(d,'index.cjs')),
  'multiline token':d=>{fs.writeFileSync(path.join(d,'index.cjs'),'const value = `one\ntwo`;\n');edit(d,'map',m=>{m.links={interface:[{file:'index.cjs',lines:[1,1]}],lower:[{file:'index.cjs',lines:[2,2]}]}});A.pin(d)},
};
try{
 for(const name of fs.readdirSync(path.join(lab,'examples'))){const dir=path.join(lab,'examples',name);comparison('historical '+name,observe(()=>A.audit(dir)),observe(()=>B.audit(dir)));comparison('where root '+name,cli(old,'where',dir,JSON.parse(fs.readFileSync(path.join(dir,'spec.json'))).root),cli(next,'where',dir,JSON.parse(fs.readFileSync(path.join(dir,'spec.json'))).root));}
 for(const [name,mutate] of Object.entries(variants)){const dir=path.join(tmp,name);fs.cpSync(fixture,dir,{recursive:true});mutate(dir);comparison(name,observe(()=>A.audit(dir)),observe(()=>B.audit(dir)));}
 const d=path.join(tmp,'pin');fs.cpSync(fixture,d,{recursive:true});edit(d,'map',m=>m.links.lower[0].sha256='wrong');A.pin(d);const a=fs.readFileSync(path.join(d,'map.json'),'utf8');edit(d,'map',m=>m.links.lower[0].sha256='wrong');B.pin(d);comparison('pin identical bytes',{value:a},{value:fs.readFileSync(path.join(d,'map.json'),'utf8')});
 comparison('why lower',cli(old,'why',fixture,'index.cjs','3'),cli(next,'why',fixture,'index.cjs','3'));
 comparison('CLI audit',cli(old,'audit',fixture),cli(next,'audit',fixture));
 comparison('unknown CLI',cli(old,'unknown',fixture),cli(next,'unknown',fixture));
 console.log(JSON.stringify({node:process.version,compared:outcomes.length,matched:outcomes.filter(x=>x.match).length,outcomes},null,2));
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
