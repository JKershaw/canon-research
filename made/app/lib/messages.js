// What the workers are told. The words are those of Canon's page process/messages.md, which comes with the app.
import fs from 'node:fs'
import path from 'node:path'
import { OWN } from './project.js'

const page = () => fs.readFileSync(path.join(OWN, 'process', 'messages.md'), 'utf8')
function quotes(heading) { // the quoted messages under a heading
  const out = [], at = page().split(/^## /m).find(s => s.startsWith(heading))
  if (!at) throw new Error('process/messages.md has no part called ' + heading)
  let now = null
  for (const l of at.split('\n')) { if (l.startsWith('>')) { if (!now) out.push(now = []); now.push(l.replace(/^> ?/, '')) } else if (!l.trim()) now = null }
  return out.map(l => l.join('\n'))
}
const fill = (text, words) => text.replace(new RegExp('\\b(' + Object.keys(words).sort((a, b) => b.length - a.length).join('|') + ')\\b', 'g'), (m, k) => words[k])
const limits = (dollars, minutes) => `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} and $${dollars}`
const FOLDERS = 'Everything you need is in the folder you were started in. Don’t look outside of it, and don’t change anything outside of it. If you need a folder for temporary files, use the one that TMPDIR names. Don’t start other AIs.'

export function build({ part, page, first, single, meet, others, finished, code, dollars, minutes }) {
  let text = quotes('To a builder')[0]
  const meets = meet ? `What canon/${meet} says` : 'What the pages say about how the parts meet'
  if (single) text = text.split('\n\n').filter(p => !p.startsWith('Other parts are being made')).join('\n\n')
  text = fill(text, { 'THE PART': part, 'FIRST PAGE': 'canon/' + first, 'HOW THE PARTS MEET': meets, 'FINISHED PARTS': finished.length ? finished.map(n => `parts/${n}/`).join(', ') : 'parts/ (there are none yet)', PAGES: 'canon/', PAGE: 'canon/' + page, FOLDER: 'made/', PACKS: 'shelf/', LIMITS: limits(dollars, minutes) })
  return [text, FOLDERS,
    others.length ? `The other parts are: ${others.join(', ')}.` : '',
    `NOTES.md belongs in made/, as made/NOTES.md. Write it early and add to it, because your work can be cut off. Its first line says how to start what you made, from inside of made/, as “Start: COMMAND”. If it is a web page that needs no server, that line is “Start: index.html”. If it can’t be started, it is “Start: nothing”. The second line names the packs that you used, as “Packs: node, storage”, or “Packs: none”. The list of the packs is shelf/packs.md.${code.length ? ` These packs come with finished code, which lies beside them: ${code.join(', ')}.` : ''}`,
    'When it is started, it finds in PORT the port that it should listen on at 127.0.0.1, if it is a server, and in DATA_DIR the folder for everything that it saves. Everything in made/ is thrown away with the next build, so it saves nothing there.',
  ].filter(Boolean).join('\n\n') + '\n'
}
export function check({ part, page, how, lines, dollars, minutes, whole }) {
  let text = fill(quotes('To somebody who checks')[0], { 'THE THING': part, PAGES: 'canon/', PLACE: 'made/', HOW: how, PAGE: 'canon/' + page })
  text = text.replace(/Answer with a table that starts[^.]*\./, 'Answer with how using it was, in at most five sentences.')
  const where = []; for (const l of lines) { const w = where.at(-1); if (w && w.page === l.page) w.to = l.number; else where.push({ page: l.page, from: l.number, to: l.number }) }
  return [text, FOLDERS + ` When you start something, give it a port of its own in PORT and a folder inside of tries/ in DATA_DIR, and stop it when you are done. Whatever you make for trying belongs in tries/. Your limits are ${limits(dollars, minutes)}.`,
    'Write each answer down as soon as you have it, as one line of the file tries/answers.jsonl, because your work can be cut off. Use the number of the line, true or false or null for “can’t tell”, and what you did and saw:',
    '{ "line": 12, "answer": false, "saw": "I pressed Save and closed the window. After opening it again, the text was gone." }',
    `Say in “saw” what somebody else would see too, in one to three plain sentences. Try only the lines below${whole ? ', which are about the whole' : ''}. ${where.map(w => `${w.from === w.to ? 'Line ' + w.from + ' is' : `Lines ${w.from} to ${w.to} are`} on canon/${w.page}.`).join(' ')} These are the lines to try:`,
    lines.map(l => `${l.number}. ${l.line.replace(/\s+/g, ' ')}`).join('\n')].join('\n\n') + '\n'
}
const THING = '{ "id": "the-button", "page": "shop.md", "kind": "sees", "name": "Where the button stands", "ask": "Where on the page is the button for buying?", "now": { "text": "At the bottom right." } }'
export function reader({ name, pages, built, old, dollars, minutes }) {
  const text = fill(quotes('For the light')[0], { 'THE THING AS IT IS NOW': built ? 'What was made from it is in made/' + (built === true ? '' : `, and ${built}`) : 'Nothing was made from these pages, or it isn’t here', 'THE THING': name, PAGES: 'canon/', LIST: pages.map(p => 'canon/' + p).join(', '), 'OLD THINGS': old.length ? 'those in old.json' : 'nothing yet' })
  return [text, FOLDERS + ` Whatever you make for trying belongs in tries/. Your limits are ${limits(dollars, minutes)}.`,
    'Write the things into the file tries/things.json, as a list. Each looks like this:', THING,
    '“id” is a short word of your own that no other thing has. “page” is the path without canon/. “kind” is sees, happens, says, keeps, promises or means. “name” has a few words. “now” is null if it can’t be found out. For “happens”, write each step in “text” in a line of its own. If it is something that one sees, and you can take pictures, you can add to “now” a “picture”, the name of a PNG or WebP file in tries/ that shows only this thing on a transparent background, and a “place”, [left, top, width, height] on a page that is 1000 wide.',
  ].join('\n\n') + '\n'
}
export function other({ name, dollars, minutes }) {
  return [fill(quotes('For the light')[1], { 'THE THING': name, PAGES: 'canon/', QUESTIONS: 'questions.json' }), FOLDERS + ` You don’t have to make anything. Your limits are ${limits(dollars, minutes)}.`,
    'Write your answers into the file tries/answers.json, as a list with one for every question:',
    '{ "id": "the-button", "text": "At the bottom right, under the price.", "lines": ["The words of the line that you followed."], "own": false }',
    '“own” is true if you chose for yourself. If you would make nothing of the kind, “text” is null.'].join('\n\n') + '\n'
}
export function sorter({ dollars, minutes }) {
  return [fill(quotes('For the light')[2], { ANSWERS: 'answers.json', PAGES: 'canon/' }), FOLDERS + ` Your limits are ${limits(dollars, minutes)}.`,
    'Write the result into the file tries/groups.json, as a list with one for every question:',
    '{ "id": "the-button", "lines": ["The words of a line on the page that decides it."], "of": [0, 1, 0, 1], "groups": [{ "group": 0, "sentence": "The button stands at the bottom right." }, { "group": 1, "sentence": "The button stands at the top." }] }',
    '“of” says for each of the others, in the order in which they stand in answers.json, which group the answer belongs to. If “now” is null, nobody is in group 0, and the groups begin with 1. Otherwise there is a group 0, also if nobody is in it.'].join('\n\n') + '\n'
}
export function explain({ changes, name }) {
  return [fill(quotes('To somebody who explains')[0], { PAGES: 'canon/' }), FOLDERS + ' Your answer is what you print at the end, and nothing else.', `The project is called ${name}. The latest changes, the newest first:`, changes || 'There is no history here, so only the pages can be read.'].join('\n\n') + '\n'
}
