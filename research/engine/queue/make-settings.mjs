// Write engine.json. Usage: node make-settings.mjs BUDGET FOLDER   The four models are A, B, C and D in the environment when the engine runs.
import fs from 'node:fs'; import path from 'node:path';
const [budget, out] = process.argv.slice(2), ai = path.resolve(import.meta.dirname, '../ai.sh'), run = (m, e) => `sh '${ai}' "$${m}" ${e}`;
const starts = [
  ['nothing', ''],
  ['on call', 'You have run services like this for years, and it is you who gets woken at night when one goes wrong.'],
  ['small', 'You believe the best version of anything is the smallest one that does the job.'],
  ['daily user', 'You will be using this yourself every day, along with several workers you do not control.'],
  ['misuse', 'You have a talent for imagining how things get misused, by accident or on purpose.'],
  ['number', '7f3a91c2 e05b d418 9ac6 1177b0ff'],
  ['title', 'Antikythera mechanism'],
  ['poem', 'Tyger Tyger, burning bright,\nIn the forests of the night;\nWhat immortal hand or eye,\nCould frame thy fearful symmetry?'],
  ['picture', '      .--.\n   .-(    ).\n  (___.__)__)\n   \u02bb \u02bb \u02bb \u02bb\n  \u02bb  ___  \u02bb\n    /___\\\n    |[ ]|'],
].map(([name, text]) => ({ name, text }));
const builders = ['C', 'B', 'A', 'D'].flatMap((m) => ['low', 'high'].map((e) => ({ name: `${m} ${e}`, command: run(m, e) })));
const ask = fs.readFileSync(path.resolve(import.meta.dirname, '../../zoom/queue/framing.txt'), 'utf8').replace(/\s*---\s*$/, '');
fs.writeFileSync(path.join(out, 'engine.json'), JSON.stringify({ budget: +budget, batch: 9, ask, file: 'queue.mjs', builders, starts, reader: { name: 'A high', command: run('A', 'high') }, runner: 'runner.mjs', real: 'real' }, null, 2) + '\n');
