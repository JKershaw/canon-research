// Read each sampled module into a definition, then rebuild it from the definition alone.
// Usage: HARBOUR=dir WORK=dir node make.mjs read|build ARM   ARM is surface (no rules) or rules
import fs from 'node:fs'; import path from 'node:path'; import { execFile } from 'node:child_process'; import { promisify } from 'node:util';
import { HARBOUR, WORK, pool, here } from './lib.mjs'; const sh = promisify(execFile), [cmd, arm] = process.argv.slice(2), { modules } = JSON.parse(fs.readFileSync(path.join(here, 'sample.json')));
export const slug = (f) => f.replace(/^lib\//, '').replace(/\.js$/, '').replaceAll('/', '--'), split = (d) => { const i = d.search(/^## Rules\s*$/m); return i < 0 ? [d, ''] : [d.slice(0, i), d.slice(i)]; };
fs.mkdirSync(WORK, { recursive: true });
if (cmd) await pool(modules, 8, async (m) => { const id = slug(m.file), def = path.join(here, 'read', id, 'response.md'), out = cmd === 'read' ? path.join(here, 'read', id) : path.join(here, 'builds', arm, id); if (fs.existsSync(path.join(out, 'receipt.json'))) return;
  const input = path.join(WORK, `in-${cmd}-${arm ?? ''}-${id}.md`);
  if (cmd === 'read') fs.writeFileSync(input, fs.readFileSync(path.join(here, 'read.txt'), 'utf8').replace('FILE', m.file) + '```js\n' + fs.readFileSync(path.join(HARBOUR, m.file), 'utf8') + '```\n');
  else { const [s, r] = split(fs.readFileSync(def, 'utf8')); fs.writeFileSync(input, fs.readFileSync(path.join(here, 'build.txt'), 'utf8') + `# \`${m.file}\`\n\n` + s.trim() + '\n' + (arm === 'surface' ? '' : '\n' + r)); }
  await sh(path.join(here, '../../self/build.sh'), [out, input], { maxBuffer: 1e8 }); });
