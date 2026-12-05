const fs=require('node:fs'),path=require('node:path'),{audit}=require('./lab.cjs');
const dirs=fs.readdirSync(path.join(__dirname,'examples')).sort();const reports=dirs.map(d=>({...audit(path.join(__dirname,'examples',d)),example:d}));
if(reports.some(r=>r.errors.length))throw Error('Audit failed');
const html=fs.readFileSync(path.join(__dirname,'explorer-template.html'),'utf8').replace('__DATA__',()=>JSON.stringify(reports).replace(/</g,'\\u003c'));
fs.writeFileSync(path.join(__dirname,'explorer.html'),html);
fs.writeFileSync(path.join(__dirname,'results.json'),JSON.stringify(reports.map(r=>({...r,files:r.files.map(({source,...f})=>f)})),null,2));
