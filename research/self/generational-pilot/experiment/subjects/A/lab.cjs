const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const acorn = require('./vendor/acorn.cjs');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const tokens = s => {
  acorn.parse(s, {ecmaVersion:'latest', sourceType:'script'});
  return [...acorn.tokenizer(s, {ecmaVersion:'latest', locations:true})].filter(t=>t.type.label!=='eof');
};
function fragment(source, [a,b]) {
  const lines = source.split('\n');
  if (!Number.isInteger(a)||!Number.isInteger(b)||a<1||b<a||b>lines.length) throw Error('invalid line span');
  return lines.slice(a-1,b).join('\n');
}
function audit(dir, {runTests=true}={}) {
  const spec=read(path.join(dir,'spec.json')), map=read(path.join(dir,'map.json'));
  const errors=[], warnings=[], nodes=new Map(), definitions=new Set(), files=new Map(), evidence=[];
  for(const n of spec.nodes) {
    if(nodes.has(n.id)) errors.push(`Duplicate ID: ${n.id}`);
    const normalized=n.rule.trim().replace(/\s+/g,' ').toLowerCase();
    if(!normalized||definitions.has(normalized)) errors.push(`Empty or duplicate rule: ${n.id}`);
    definitions.add(normalized); nodes.set(n.id,n);
  }
  for(const f of map.scope) {
    if(files.has(f)) {errors.push(`Duplicate file: ${f}`);continue;}
    const source=fs.readFileSync(path.join(dir,f),'utf8');
    files.set(f,{source, tokens:tokens(source), owners:[]});
    files.get(f).owners=files.get(f).tokens.map(()=>new Set());
  }
  // Discover every implementation JS file in scope, independently of the map.
  function discover(base='') {
    return fs.readdirSync(path.join(dir,base),{withFileTypes:true}).flatMap(e=>{
      const rel=path.posix.join(base,e.name);
      return e.isDirectory()?discover(rel):/\.(?:js|cjs|mjs)$/.test(e.name)&&rel!=='cases.cjs'?[rel]:[];
    });
  }
  for(const f of discover()) if(!files.has(f)) errors.push(`Unlisted implementation file: ${f}`);
  const closure=new Map(), active=new Set();
  function visit(id) {
    if(active.has(id)) {errors.push(`Cycle at ${id}`);return new Set();}
    if(closure.has(id)) return closure.get(id);
    if(!nodes.has(id)) {errors.push(`Unknown spec: ${id}`);return new Set();}
    active.add(id);const result=new Set([id]);
    for(const dep of nodes.get(id).requires||[]) for(const child of visit(dep)) result.add(child);
    active.delete(id);closure.set(id,result);return result;
  }
  const reachable=visit(spec.root);
  for(const id of nodes.keys()) {visit(id);if(!reachable.has(id)) errors.push(`Unreachable spec: ${id}`);}
  const direct=new Map([...nodes.keys()].map(id=>[id,[]]));
  for(const [id,anchors] of Object.entries(map.links)) {
    if(!nodes.has(id)) {errors.push(`Mapping for unknown spec: ${id}`);continue;}
    for(const a of anchors) {
      try {
        const file=files.get(a.file);if(!file)throw Error('file outside scope');
        if(hash(fragment(file.source,a.lines))!==a.sha256)throw Error('stale fingerprint');
        const [lo,hi]=a.lines;
        const covered=file.tokens.map((t,i)=>[t,i]).filter(([t])=>t.loc.start.line>=lo&&t.loc.end.line<=hi);
        if(!covered.length)throw Error('no complete tokens');
        direct.get(id).push(a);
        for(const [,i] of covered)file.owners[i].add(id);
      }catch(e){errors.push(`${id} ${a.file}:${a.lines}: ${e.message}`);}
    }
  }
  for(const [id,n] of nodes) if(![...closure.get(id)].some(k=>direct.get(k)?.length)) errors.push(`No implementation: ${id}`);
  let count=0, covered=0, shared=0;const fileReports=[];
  for(const [name,f] of files) {
    const missing=new Set();let c=0,s=0;
    f.tokens.forEach((t,i)=>{if(f.owners[i].size)c++;else missing.add(t.loc.start.line);if(f.owners[i].size>1)s++;});
    count+=f.tokens.length;covered+=c;shared+=s;
    if(missing.size)errors.push(`Unmapped tokens in ${name}, lines ${[...missing].join(', ')}`);
    fileReports.push({name,source:f.source,tokens:f.tokens.length,covered:c,shared:s,missing:[...missing]});
  }
  if(runTests) {
    const cases=require(path.resolve(dir,'cases.cjs'));
    for(const [ids,name,fn] of cases) {
      for(const id of ids)if(!nodes.has(id))errors.push(`Test for unknown spec: ${id}`);
      try{fn();evidence.push({ids,name,pass:true});}catch(e){evidence.push({ids,name,pass:false,error:e.message});errors.push(`Test failed: ${name}`);}
    }
    for(const [id,n] of nodes) if(!(n.requires||[]).length&&!evidence.some(e=>e.ids.includes(id)&&e.pass)) warnings.push(`No directly linked passing test: ${id}`);
  }
  return {title:spec.title,root:spec.root,nodes:spec.nodes.map(n=>({...n,anchors:direct.get(n.id),closure:[...closure.get(n.id)]})),scope:map.scope,stats:{nodes:nodes.size,anchors:[...direct.values()].flat().length,tokens:count,covered,shared,tests:evidence.length,passed:evidence.filter(e=>e.pass).length},files:fileReports,evidence,errors,warnings};
}
function pin(dir) {
  const p=path.join(dir,'map.json'),m=read(p);
  for(const anchors of Object.values(m.links))for(const a of anchors)a.sha256=hash(fragment(fs.readFileSync(path.join(dir,a.file),'utf8'),a.lines));
  fs.writeFileSync(p,JSON.stringify(m,null,2)+'\n');
}
if(require.main===module){
  const args=process.argv.slice(2),cmd=args.shift(),dir=path.resolve(args.shift()||'.');
  if(cmd==='pin'){pin(dir);console.log('Fingerprints updated; this is not semantic validation.');}
  else if(cmd==='audit'){const r=audit(dir);console.log(JSON.stringify({...r,files:r.files.map(({source,...f})=>f)},null,2));if(r.errors.length)process.exitCode=1;}
  else if(cmd==='why'){const f=args[0],line=Number(args[1]),r=audit(dir,{runTests:false});const owners=r.nodes.filter(n=>n.anchors.some(a=>a.file===f&&a.lines[0]<=line&&a.lines[1]>=line));console.log(JSON.stringify({direct:owners.map(n=>[n.id,n.rule]),dependent:r.nodes.filter(n=>n.closure.some(id=>owners.some(o=>o.id===id))).map(n=>[n.id,n.rule]),errors:r.errors},null,2));if(r.errors.length)process.exitCode=1;}
  else if(cmd==='where'){const r=audit(dir,{runTests:false}),n=r.nodes.find(n=>n.id===args[0]);if(!n)throw Error('unknown spec');console.log(JSON.stringify(r.nodes.filter(k=>n.closure.includes(k.id)).map(k=>({id:k.id,rule:k.rule,anchors:k.anchors})),null,2));if(r.errors.length)process.exitCode=1;}
  else {console.error('Commands: audit DIR | pin DIR | why DIR FILE LINE | where DIR SPEC');process.exitCode=1;}
}
module.exports={audit,pin};
