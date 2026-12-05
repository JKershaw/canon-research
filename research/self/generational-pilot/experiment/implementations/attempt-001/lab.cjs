const fs = require('node:fs'), path = require('node:path');
const {createHash} = require('node:crypto');
const acorn = require('./vendor/acorn.cjs');
const json = p => JSON.parse(fs.readFileSync(p,'utf8'));
const text = p => fs.readFileSync(p,'utf8');
const sha = s => createHash('sha256').update(s).digest('hex');
function fingerprint(source, span) {
  const [start,end] = span, lines = source.split('\n');
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start||end>lines.length) throw Error('invalid line span');
  return sha(lines.slice(start-1,end).join('\n'));
}
function pin(dir) {
  const p=path.join(dir,'map.json'), m=json(p);
  for(const a of Object.values(m.links).flat()) a.sha256=fingerprint(text(path.join(dir,a.file)),a.lines);
  fs.writeFileSync(p,JSON.stringify(m,null,2)+'\n');
}
function *sources(dir,rel='') {
  for(const item of fs.readdirSync(path.join(dir,rel),{withFileTypes:true})) {
    const name=path.posix.join(rel,item.name);
    if(item.isDirectory()) yield* sources(dir,name);
    else if(/\.(js|cjs|mjs)$/.test(name)&&name!=='cases.cjs') yield name;
  }
}
function audit(dir,{runTests=true}={}) {
  const spec=json(path.join(dir,'spec.json')), mapping=json(path.join(dir,'map.json'));
  const errors=[], warnings=[], evidence=[], index=new Map(), rules=new Set(), inputs=new Map();
  for(const n of spec.nodes) {
    if(index.has(n.id)) errors.push(`Duplicate ID: ${n.id}`);
    const rule=n.rule.trim().toLowerCase().replace(/\s+/g,' ');
    if(!rule||rules.has(rule)) errors.push(`Empty or duplicate rule: ${n.id}`);
    rules.add(rule); index.set(n.id,n);
  }
  for(const name of mapping.scope) {
    if(inputs.has(name)){errors.push(`Duplicate file: ${name}`);continue;}
    const source=text(path.join(dir,name));
    acorn.parse(source,{ecmaVersion:'latest',sourceType:'script'});
    const ts=Array.from(acorn.tokenizer(source,{ecmaVersion:'latest',locations:true}));
    inputs.set(name,{source,ts,owners:ts.map(()=>new Set())});
  }
  for(const name of sources(dir)) if(!inputs.has(name)) errors.push(`Unlisted implementation file: ${name}`);
  // Construct a closure independently for each origin, retaining encounter order.
  function reach(origin,report) {
    const seen=new Set(), trail=new Set();
    function walk(id){
      if(trail.has(id)){if(report)errors.push(`Cycle at ${id}`);return;}
      if(seen.has(id))return;
      if(!index.has(id)){if(report)errors.push(`Unknown spec: ${id}`);return;}
      seen.add(id);trail.add(id);
      for(const child of index.get(id).requires||[]) walk(child);
      trail.delete(id);
    }
    walk(origin);return [...seen];
  }
  const rootReach=reach(spec.root,true), closures=new Map();
  for(const id of index.keys()) {
    closures.set(id,reach(id,false));
    if(!rootReach.includes(id)){errors.push(`Unreachable spec: ${id}`);reach(id,true);}
  }
  const anchors=new Map(Array.from(index.keys(),id=>[id,[]]));
  for(const [id,list] of Object.entries(mapping.links)) {
    if(!index.has(id)){errors.push(`Mapping for unknown spec: ${id}`);continue;}
    for(const a of list) try {
      const input=inputs.get(a.file);if(!input)throw Error('file outside scope');
      if(fingerprint(input.source,a.lines)!==a.sha256)throw Error('stale fingerprint');
      const [lo,hi]=a.lines;
      let found=false;
      for(let i=0;i<input.ts.length;i++){
        const t=input.ts[i];if(t.loc.start.line<lo||t.loc.end.line>hi)continue;
        found=true;input.owners[i].add(id);
      }
      if(!found)throw Error('no complete tokens');
      anchors.get(id).push(a);
    }catch(e){errors.push(`${id} ${a.file}:${a.lines}: ${e.message}`);}
  }
  for(const [id,reachable] of closures)if(!reachable.some(k=>anchors.get(k).length))errors.push(`No implementation: ${id}`);
  const files=Array.from(inputs,([name,f])=>{
    const missing=[], covered=f.owners.filter(s=>s.size>0).length, shared=f.owners.filter(s=>s.size>1).length;
    f.ts.forEach((t,i)=>{if(!f.owners[i].size&&!missing.includes(t.loc.start.line))missing.push(t.loc.start.line);});
    if(missing.length)errors.push(`Unmapped tokens in ${name}, lines ${missing.join(', ')}`);
    return {name,source:f.source,tokens:f.ts.length,covered,shared,missing};
  });
  if(runTests){
    for(const [ids,name,fn] of require(path.resolve(dir,'cases.cjs'))){
      for(const id of ids)if(!index.has(id))errors.push(`Test for unknown spec: ${id}`);
      try{fn();evidence.push({ids,name,pass:true});}catch(e){evidence.push({ids,name,pass:false,error:e.message});errors.push(`Test failed: ${name}`);}
    }
    for(const [id,n] of index)if(!(n.requires||[]).length&&!evidence.some(e=>e.pass&&e.ids.includes(id)))warnings.push(`No directly linked passing test: ${id}`);
  }
  const total=k=>files.reduce((sum,f)=>sum+f[k],0);
  return {title:spec.title,root:spec.root,nodes:spec.nodes.map(n=>({...n,anchors:anchors.get(n.id),closure:closures.get(n.id)})),scope:mapping.scope,stats:{nodes:index.size,anchors:Array.from(anchors.values()).flat().length,tokens:total('tokens'),covered:total('covered'),shared:total('shared'),tests:evidence.length,passed:evidence.filter(e=>e.pass).length},files,evidence,errors,warnings};
}
module.exports={audit,pin};
function main([cmd,folder='.',...args]){
  const dir=path.resolve(folder);
  if(cmd==='pin'){pin(dir);console.log('Fingerprints updated; this is not semantic validation.');return;}
  if(!['audit','why','where'].includes(cmd)){console.error('Commands: audit DIR | pin DIR | why DIR FILE LINE | where DIR SPEC');process.exitCode=1;return;}
  const r=audit(dir,{runTests:cmd==='audit'});
  let output;
  if(cmd==='audit')output={...r,files:r.files.map(({source,...f})=>f)};
  if(cmd==='why'){
    const direct=r.nodes.filter(n=>n.anchors.some(a=>a.file===args[0]&&a.lines[0]<=Number(args[1])&&Number(args[1])<=a.lines[1]));
    const pair=n=>[n.id,n.rule];
    output={direct:direct.map(pair),dependent:r.nodes.filter(n=>direct.some(d=>n.closure.includes(d.id))).map(pair),errors:r.errors};
  }
  if(cmd==='where'){
    const n=r.nodes.find(n=>n.id===args[0]);if(!n)throw Error('unknown spec');
    output=n.closure.map(id=>r.nodes.find(k=>k.id===id)).map(({id,rule,anchors})=>({id,rule,anchors}));
  }
  console.log(JSON.stringify(output,null,2));if(r.errors.length)process.exitCode=1;
}
if(require.main===module)main(process.argv.slice(2));
