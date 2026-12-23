// What the app says to its workers. The words are those of the page process/messages.md that comes with the app.
import fs from 'node:fs';
import path from 'node:path';
import { SHIPPED } from './home.js';
import { titleOf } from '../ui/text.js';

const page = fs.readFileSync(path.join(SHIPPED, 'process/messages.md'), 'utf8');
function words(heading) {
  const s = page.split(/^## /m).find(x => x.startsWith(heading));
  return s.split('\n').filter(l => l.startsWith('>')).map(l => l.replace(/^> ?/, '')).join('\n').trim();
}
const fill = (t, w) => t.replace(/HOW THE PARTS MEET|THE PART|THE THING|FIRST PAGE|PAGES|PAGE|FOLDER|PACKS|PLACE|LIMITS|HOW/g, k => w[k] ?? k);
const drop = (t, start) => t.split('\n\n').filter(p => !p.startsWith(start)).join('\n\n');
export const limits = (d, m) => `${+d.toFixed(2)} dollars and ${+m.toFixed(1)} minutes, for everything`;

export function toBuild(f, part, dollars, minutes) {
  let t = words('To a builder');
  if (!f.several) {
    t = drop(t, 'Other parts are being made');
    t = t.replace('Read FIRST PAGE first, to know what the whole is. Then read the page of your part, PAGE, every page that it leads to, and every other page and pack that says something about your part.', 'Read PAGE first, then every page that it leads to, and every pack that it names.')
      .replace('every page about your part', 'every page');
  } else if (!f.meet) t = t.replace('HOW THE PARTS MEET is firm: when', 'What the pages say about how the parts meet is firm: when');
  const title = titleOf(f.pages.get(part.page), part.page), whole = titleOf(f.pages.get(f.first), f.first);
  const data = f.several ? `${f.data}/${part.name}/` : `${f.data}/`;
  return fill(t, {
    'THE PART': f.several ? `the part "${part.name}" (${title}) of ${whole}` : `"${title}"`, PAGES: 'canon/', 'FIRST PAGE': 'canon/' + f.first, PAGE: 'canon/' + part.page,
    FOLDER: 'made/', PACKS: 'shelf/', 'HOW THE PARTS MEET': `canon/${f.meet}, which says how the parts meet,`, LIMITS: limits(dollars, minutes),
  }) + `

Work only in this folder, and don't look outside it. The list of the packs is shelf/packs.md. NOTES.md is made/NOTES.md. Its first line says how to start what you made, as \`Start: COMMAND\`, and the command runs inside made/. If it is a web page that needs no server, that line is \`Start: index.html\`. A server listens on 127.0.0.1, on the port in the environment variable PORT. The second line names the packs that you used, as \`Packs: node, storage\`.

What you make is thrown away when it is built again. So whatever it saves for the person using it goes into the folder that the environment variable DATA_DIR names (here that will be ${data}), and never among its own files.
${f.several ? `\nWhen the parts are put together, yours lies in ${part.folder}/. The others are beside it: ${f.parts.filter(p => !p.whole && p !== part).map(p => `"${p.name}" in ${p.folder}/`).join(', ') || 'none'}.\n` : ''}`;
}

export const numbered = lines => lines.map(l => `${l.number}. ${l.line.replace(/\n/g, '\n    ')}`).join('\n');

export function toCheck(f, part, lines, how, dollars, minutes, go, goes) {
  const title = titleOf(f.pages.get(part.page), part.page);
  const pages = [...new Set(lines.map(l => l.page))];
  return fill(words('To somebody who checks'), {
    'THE THING': `"${title}"${f.several && !part.whole ? `, the part "${part.name}" of ${titleOf(f.pages.get(f.first), f.first)},` : ''}`, PAGES: 'canon/', PLACE: 'made/', PAGE: 'canon/' + part.page, HOW: how,
  }) + `

Work only in this folder, and don't look outside it. Whatever you make yourself goes into tries/. Before you start something, set DATA_DIR to a folder in tries/, and PORT to a free port if it is a server.

The lines to try are listed below${goes > 1 ? ` (this is go ${go} of ${goes}, and others try the rest)` : ''}. Try these and no others. They are from ${pages.map(p => 'canon/' + p).join(', ')}, and other pages are there so that you understand them. A line that says something only about how it was made, or about something that isn't there to try, is a "can't tell".

Write each answer down as soon as you have it, as one line of the file tries/answers.jsonl: \`{ "line": 12, "answer": true, "saw": "what you did and what you saw" }\`. \`answer\` is \`true\`, \`false\`, or \`null\` for "can't tell". \`line\` is the number in front of the line. A line that isn't in that file counts as not tried.

Nobody can answer questions. Your limits are ${limits(dollars, minutes)}. You are stopped when the time is up, finished or not.

${numbered(lines)}
`;
}

export function toExplain(f, changes) {
  const t = fill(words('To somebody who explains'), { PAGES: 'canon/' });
  const said = changes.none ? changes.none : changes.list.slice(0, 30).map(c => `## ${c.when ? c.when.slice(0, 10) : 'Not in git yet'}: ${c.what.split('\n')[0]}\n\n` + c.pages.map(p => `${p.page}${p.kind === 'changed' ? '' : p.kind === 'new' ? ' (new)' : ' (removed)'}\n` + p.lines.slice(0, 40).map(l => (l.del ? `- ${l.del}\n` : '') + (l.add ? `+ ${l.add}\n` : '')).join('')).join('\n') + (c.made ? '\nWhat was built changed too.\n' : '')).join('\n');
  const state = f.unknown ? 'It isn\'t known what was built and what is true.' : f.parts.map(p => `- ${p.name}: ${p.why} ${p.lines.filter(l => l.answer === false && !l.accepted).slice(0, 10).map(l => `Not true: ${l.line.split('\n')[0]}`).join(' ')}`).join('\n');
  return `${t}\n\nWork only in this folder, and don't look outside it. The first page is canon/${f.first}. Answer with the sentences and nothing else.\n\n# How it stands\n\n${state}\n\n# The latest changes\n\n${(said || 'There are none.').slice(0, 60000)}\n`;
}
