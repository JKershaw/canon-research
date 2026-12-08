// Run every corpus case through the unmodified upstream wpautop() and write corpus/expected.json.
// Usage: node oracle/run.mjs <php-binary> <path/to/wp-includes/formatting.php>
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { buildCases } from '../corpus/gen.mjs';
const [php, formatting] = process.argv.slice(2);
const here = new URL('.', import.meta.url).pathname;
const cases = buildCases();
const raw = execFileSync(php, ['-n', here + 'oracle.php', formatting], { input: JSON.stringify(cases), maxBuffer: 1 << 28 });
const outs = JSON.parse(raw);
if (outs.length !== cases.length || outs.some((o, i) => o.id !== cases[i].id)) throw new Error('oracle output misaligned');
const phpVersion = execFileSync(php, ['-n', '-r', 'echo PHP_VERSION;']).toString();
const expected = { phpVersion, wordpress: '7.2', cases: cases.map((c, i) => ({ ...c, expected: outs[i].out })) };
writeFileSync(here + '../corpus/expected.json', JSON.stringify(expected, null, 1) + '\n');
console.log(`wrote ${cases.length} cases with PHP ${phpVersion}`);
