// The same settings as the queue, for another project. Usage: node make-settings.mjs BUDGET FOLDER
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [budget, out] = process.argv.slice(2); spawnSync('node', [path.resolve(import.meta.dirname, '../queue/make-settings.mjs'), budget, out], { stdio: 'inherit' });
const f = path.join(out, 'engine.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f)), file: 'parse.mjs' }, null, 2) + '\n');
