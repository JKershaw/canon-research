const fs=require('node:fs'),path=require('node:path'),{isDeepStrictEqual:eq}=require('node:util');
const ref=require('../../examples/05-css/lib');
function gen(seed){let x=seed>>>0;return n=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return Math.floor(x/4294967296*n);};}
function corpus(seed,development){const rand=gen(seed),s=new Set();if(development){const a=['a',' ','(',')',',',':','/','*','"',"'",'\\'];let prev=[''];for(let i=0;i<=4;i++){prev.forEach(v=>s.add(v));prev=prev.flatMap(v=>a.map(c=>v+c));}}
 const chunks=['a','url','calc','URL','a\\','U+00??',' ', '\t','\n','(',')',',',':','/','*','"',"'",'\\','/*','*/','1.2','%','💡','\\)', '"a\\"b"','url( x )','calc(1 / 2)','url( x  ','(  ','/*/'];
 for(let j=0;j<10000;j++){let str='';for(let i=0,n=1+rand(12);i<n;i++)str+=chunks[rand(chunks.length)];s.add(str);}
 return [...s];}
const development=corpus(41,true), devSet=new Set(development), holdout=corpus(8319,false).filter(x=>!devSet.has(x)); // disjoint; fixed seeds
const units=['','-','+','1','1.e2','-.5e+2px','1e-','01','2E+2em','1e2e3','💡',' 1',...Array.from({length:3000},(_,i)=>{let r=gen(i+551),a='0123eE+-.px ';return Array.from({length:1+r(14)},()=>a[r(a.length)]).join('');})];
function observe(P,s){try{let p=P(s),pre=[],post=[],pruned=[],custom=[];p.walk((n,i)=>{pre.push([n.type,n.value,i]);});p.walk((n,i)=>{post.push([n.type,n.value,i]);},true);p.walk(n=>{pruned.push(n.value);return n.type==='function'?false:undefined;});let output=P.stringify(p.nodes,n=>{custom.push(n.value);});return {nodes:p.nodes,text:p.toString(),pre,post,pruned,output,custom};}catch(e){return {error:e.name,message:e.message};}}
function classify(a,b){return Object.keys({...a,...b}).filter(k=>!eq(a[k],b[k]));}
function run(P,inputs,examples){let categories={},mismatches=0,samples=[];for(const s of inputs){const a=observe(ref,s),b=observe(P,s);if(!eq(a,b)){mismatches++;let keys=classify(a,b);for(let k of keys)categories[k]=(categories[k]||0)+1;if(samples.length<examples)samples.push({input:s,fields:keys,original:a,recreated:b});}}return {cases:inputs.length,mismatches,categories,samples};}
const args=process.argv.slice(2);let out={};for(let name of args){let P=require(path.resolve(__dirname,name+'.cjs'));let d=run(P,development,30);let u=units.filter(s=>!eq(ref.unit(s),P.unit(s)));out[name]={development:d,unit:{cases:units.length,mismatches:u.length,examples:u.slice(0,20)}};if(process.env.HOLDOUT==='1')out[name].holdout=run(P,holdout,12);console.log(name,d.cases,d.mismatches,d.categories,'unit',u.length,out[name].holdout?.mismatches);}
fs.writeFileSync(path.join(__dirname,process.env.HOLDOUT==='1'?'results.json':'development.json'),JSON.stringify(out,null,2)+'\n');
