// Writes maps/candidate.map.json: hand-chosen line ranges of candidate/autop.mjs per rule id,
// fingerprinted the way the Canon engine does (sha256 of the lines joined with "\n").
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const here = new URL('..', import.meta.url).pathname;
const file = 'candidate/autop.mjs';
const lines = readFileSync(here + file, 'utf8').split('\n');
const R = {
  'autop': [[10, 10], [87, 87], [194, 195]],
  'autop.ws': [[3, 3]],
  'autop.blocks': [[5, 8]],
  'autop.empty': [[50, 57], [88, 90]],
  'autop.pad': [[92, 93]],
  'autop.pre.extract': [[95, 111]],
  'autop.br.pairs': [[13, 13], [113, 114]],
  'autop.block.space': [[14, 16], [116, 119]],
  'autop.newline.normalise': [[121, 122]],
  'autop.tag.split': [[59, 79], [81, 85]],
  'autop.tag.newlines': [[48, 48], [80, 80], [124, 125]],
  'autop.collapse': [[18, 27], [127, 145]],
  'autop.paragraphs': [[29, 30], [147, 159]],
  'autop.p.repair': [[32, 38], [161, 169]],
  'autop.linebreaks': [[40, 42], [171, 177]],
  'autop.br.cleanup': [[44, 46], [179, 182]],
  'autop.pre.restore': [[184, 187]],
  'autop.tag.restore': [[189, 192]],
};
const sha = s => createHash('sha256').update(s, 'utf8').digest('hex');
const links = Object.fromEntries(Object.entries(R).map(([id, rs]) => [id, rs.map(([a, b]) => ({ file, lines: [a, b], sha256: sha(lines.slice(a - 1, b).join('\n')) }))]));
writeFileSync(here + 'maps/candidate.map.json', JSON.stringify({ scope: [file], sourceTypes: { [file]: 'module' }, links }, null, 2) + '\n');
