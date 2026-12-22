// Add up what was recorded. Usage: node cost.mjs
import fs from 'node:fs'; import path from 'node:path';
const here = import.meta.dirname, sum = {}, add = (k, x) => { sum[k] = (sum[k] ?? 0) + x; };
for (const f of ['queue', 'arguments', 'second/queue', 'second/arguments', 'third/queue', 'third/arguments']) { const l = path.join(here, f, 'log.json'); if (fs.existsSync(l)) add('engine: ' + f, JSON.parse(fs.readFileSync(l)).spent); }
for (const f of fs.readdirSync(here, { recursive: true })) if (f.endsWith('cost.json')) add('fresh builds: ' + f.split('/').slice(0, 2).join('/'), JSON.parse(fs.readFileSync(path.join(here, f))).cost);
for (const [k, v] of Object.entries(sum)) console.log(k, '$' + v.toFixed(2)); console.log('recorded in all $' + Object.values(sum).reduce((a, b) => a + b, 0).toFixed(2));
