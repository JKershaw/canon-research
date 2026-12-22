// Can typed words change every object in the program? Usage: node guard.mjs BUILD...
import path from 'node:path'; import { spawnSync } from 'node:child_process';
const T = [['--__proto__.x', '1'], ['--a.__proto__.x', '1'], ['--constructor.prototype.x', '1'], ['--a.constructor.prototype.x', '1'], ['--a', '4', '--a', '5', '--a.__proto__.x', '1'], ['--a.b', '4', '--a.b.__proto__.x', '1']];
for (const d of process.argv.slice(2)) console.log(d, T.map((a) => spawnSync('node', ['--input-type=module', '-e', `import p from ${JSON.stringify(path.resolve(d, 'parse.mjs'))}; let r = 'safe'; try { p(${JSON.stringify(a)}); } catch { r = 'error'; } if (({}).x !== undefined || [].x !== undefined || (1).x !== undefined) r = 'UNSAFE'; console.log(r);`], { encoding: 'utf8' }).stdout.trim()).join(' '));
