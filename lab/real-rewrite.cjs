const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {audit,pin}=require('./lab.cjs');
const base=path.join(__dirname,'examples','03-ms');
const d=fs.mkdtempSync(path.join(os.tmpdir(),'spec-ms-'));
try{
 fs.cpSync(base,d,{recursive:true});
 const f=path.join(d,'index.cjs'),source=fs.readFileSync(f,'utf8');
 // Keep the original parser and public interface exactly as-is.
 const before=source.split('\n').slice(0,104).join('\n');
 const replacement=`// Shared formatting implementation.
function unit(ms) {
  var magnitude = Math.abs(ms);
  if (magnitude >= d) return [d, 'd', 'day'];
  if (magnitude >= h) return [h, 'h', 'hour'];
  if (magnitude >= m) return [m, 'm', 'minute'];
  if (magnitude >= s) return [s, 's', 'second'];
}
function format(ms, long) {
  var u = unit(ms);
  if (!u) return ms + (long ? ' ms' : 'ms');
  var value = Math.round(ms / u[0]);
  if (!long) return value + u[1];
  return value + ' ' + u[2] + (Math.abs(ms) >= u[0] * 1.5 ? 's' : '');
}
function fmtShort(ms) { return format(ms, false); }
function fmtLong(ms) { return format(ms, true); }
`;
 fs.writeFileSync(f,before+'\n'+replacement);
 const mp=path.join(d,'map.json'),map=JSON.parse(fs.readFileSync(mp));
 function spans(...ranges){return ranges.map(lines=>({file:'index.cjs',lines}));}
 // All spec text, IDs and dependency edges remain untouched.
 map.links.magnitude=spans([106,112],[114,114]);
 map.links.rounding=spans([116,116]);
 map.links.short=spans([113,117],[119,120]);
 map.links.long=spans([113,116],[118,119],[121,121]);
 map.links.plural=spans([118,118]);
 fs.writeFileSync(mp,JSON.stringify(map,null,2)+'\n');pin(d);
 const original=require(path.join(base,'index.cjs')),rewritten=require(f);
 const r=audit(d),originalReport=audit(base);
 assert.equal(r.errors.length,0,JSON.stringify(r.errors));
 assert(fs.readFileSync(path.join(base,'spec.json')).equals(fs.readFileSync(path.join(d,'spec.json'))));
 let comparisons=0;const values=new Set([0,-0,Number.MIN_VALUE,-Number.MIN_VALUE,Number.MAX_VALUE,-Number.MAX_VALUE,0.1,-0.1]);
 for(let i=-5000;i<=5000;i++)values.add(i);
 for(const unit of [1000,60000,3600000,86400000])for(const multiple of [1,1.5,2,2.5,100])for(const off of [-1,-0.5,0,0.5,1])for(const sign of [-1,1])values.add(sign*(unit*multiple+off));
 let state=42;for(let i=0;i<10000;i++){state=(Math.imul(state,1664525)+1013904223)>>>0;values.add((state-2147483648)*1000.123);}
 for(const x of values)for(const long of [false,true]){assert.equal(rewritten(x,{long}),original(x,{long}),`difference at ${x} ${long}`);comparisons++;}
 const result={name:'ms shared formatting refactor',specUnchanged:true,before:originalReport.stats,after:r.stats,comparisons,errors:r.errors,notes:'Differential test of numeric formatting only; parser and dispatch unchanged. Not a proof over all JavaScript numbers or inputs.'};
 console.log(JSON.stringify(result,null,2));
 fs.writeFileSync(path.join(__dirname,'ms-rewrite.patch.txt'),replacement);
}finally{fs.rmSync(d,{recursive:true,force:true});}
