// What has to be rebuilt? A part is out of date when its zoom page differs from the one its receipt records.
// Usage: node plan.mjs DEFINITION SET_DIR   prints the parts to rebuild
import { execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
const [def, set] = process.argv.slice(2), here = import.meta.dirname, framing = fs.readFileSync(path.join(here, 'framing.txt'), 'utf8');
console.log(['store', 'tasks', 'queue', 'prompts', 'page', 'server', 'worker'].filter((p) => { const page = execFileSync(process.execPath, [path.join(here, '../../../canon/engine/lab.cjs'), 'zoom', def, p], { encoding: 'utf8' }); return JSON.parse(fs.readFileSync(path.join(set, p, 'receipt.json'))).promptSha256 !== createHash('sha256').update(framing + page).digest('hex'); }).join(' '));
