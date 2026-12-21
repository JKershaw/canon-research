// Read each sampled module into a definition, then rebuild it from the definition alone.
// Usage: HARBOUR=dir WORK=dir node make.mjs read | build ARM | edit   ARM is surface (no rules), rules, again (a second build
// from the same definitions) or revised (from the definitions `edit` improves after seeing which of rules' tests failed).
// edit-2 and revised-2 repeat that for what revised still misses.
import fs from 'node:fs'; import path from 'node:path'; import { execFile } from 'node:child_process'; import { promisify } from 'node:util';
import { HARBOUR, WORK, pool, here } from './lib.mjs'; const sh = promisify(execFile), [cmd, arm] = process.argv.slice(2), { modules } = JSON.parse(fs.readFileSync(path.join(here, 'sample.json')));
export const defOf = (arm, id) => { const e = path.join(here, 'edit', id, 'response.md'); const e2 = path.join(here, 'edit-2', id, 'response.md'); if (arm === 'revised-2') return fs.readFileSync(e2, 'utf8').split(/^## Causes\s*$/m)[0]; return arm === 'revised' ? fs.readFileSync(e, 'utf8').split(/^## Causes\s*$/m)[0] : fs.readFileSync(path.join(here, 'read', id, 'response.md'), 'utf8'); };
export const slug = (f) => f.replace(/^lib\//, '').replace(/\.js$/, '').replaceAll('/', '--'), split = (d) => { const i = d.search(/^## Rules\s*$/m); return i < 0 ? [d, ''] : [d.slice(0, i), d.slice(i)]; };
const late = cmd === 'edit-2' || arm === 'revised-2', failed = (m) => (JSON.parse(fs.readFileSync(path.join(here, late ? 'revised.json' : 'rules.json'))).rows.find((r) => r.file === m.file)?.failed ?? []); fs.mkdirSync(WORK, { recursive: true });
if (process.argv[1].endsWith('make.mjs')) await pool(/^edit/.test(cmd) || /^revised/.test(arm) ? modules.filter((m) => failed(m).length) : modules, 8, async (m) => { const id = slug(m.file), out = cmd !== 'build' ? path.join(here, cmd, id) : path.join(here, 'builds', arm, id); if (fs.existsSync(path.join(out, 'receipt.json'))) return;
  const input = path.join(WORK, `in-${cmd}-${arm ?? ''}-${id}.md`);
  if (cmd === 'read') fs.writeFileSync(input, fs.readFileSync(path.join(here, 'read.txt'), 'utf8').replace('FILE', m.file) + '```js\n' + fs.readFileSync(path.join(HARBOUR, m.file), 'utf8') + '```\n');
  else if (/^edit/.test(cmd)) fs.writeFileSync(input, fs.readFileSync(path.join(here, 'edit.txt'), 'utf8').replace('FILE', m.file) + '# Source\n\n```js\n' + fs.readFileSync(path.join(HARBOUR, m.file), 'utf8') + '```\n\n# Definition\n\n' + defOf(late ? 'revised' : 'rules', id) + '\n\n# Failures\n\n' + failed(m).map((f) => `- ${f.test.split(' ').slice(2).join(' ')}\n\n  ${f.error.replace(/\n/g, '\n  ')}`).join('\n') + '\n');
  else { const [s, r] = split(defOf(arm, id)); fs.writeFileSync(input, fs.readFileSync(path.join(here, 'build.txt'), 'utf8') + `# \`${m.file}\`\n\n` + s.trim() + '\n' + (arm === 'surface' ? '' : '\n' + r)); }
  await sh(path.join(here, '../../self/build.sh'), [out, input], { maxBuffer: 1e8 }); });
