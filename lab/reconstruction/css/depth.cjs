// Parse only: the original walker/stringifier also recurse. Do not conflate them.
const fs=require('node:fs'),path=require('node:path');const original=require('../../examples/05-css/lib'),recreated=require('./v3.cjs');
function observe(P,s){try{let nodes=P(s).nodes,depth=0;while(nodes[0]?.type==='function'){depth++;nodes=nodes[0].nodes;}return {depth};}catch(e){return {error:e.name,message:e.message};}}
const results=[100,1000,2000,5000,10000].map(depth=>{let s='('.repeat(depth)+'x'+')'.repeat(depth);return {depth,original:observe(original,s),recreated:observe(recreated,s)};});console.log(JSON.stringify(results,null,2));fs.writeFileSync(path.join(__dirname,'depth.json'),JSON.stringify({node:process.version,results},null,2)+'\n');
