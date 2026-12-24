// What an AI has to know that has never heard of Canon, and Canon's own pages.
import fs from 'node:fs'
import path from 'node:path'
import { Refusal, shelf } from './project.js'
import { commandRows } from './options.js'
import { list } from './show.js'

export const guide = () => `# How to work with Canon

Canon is a way to make software by describing it in plain words. The description is a folder of text
files, \`canon/\`. An AI, the builder, writes the software from it into \`made/\`, and another one tries
every line of the description and says whether it is true. The app keeps what it knows in \`.canon/\`.

## The steps

1. Write the shortest description that says what is wanted: \`canon new "SENTENCE"\`. One sentence is fine.
2. Have it built with \`canon build\`, and have it checked with \`canon check\`. \`canon round\` does both, and
   again, until it is right or the money is used.
3. If something is wrong or missing, don't mend what was built, because the next build takes its place.
   Faults go onto the pages and not into the code: find the line in \`canon/\` that it belongs to, and add
   the detail there with any editor. If there is no such line, add one.
4. Have it built again. Only the parts whose pages changed, or that came out wrong, need that. Where that is
   only a few lines, another AI changes what is there, which costs less. \`canon build --new\` makes it from nothing.

Before something large is built, \`canon read\` finds most of the gaps for little money. \`canon status\`
always says what the next step is. Look at what was built, and use it: \`canon open\`.

## What a person decides

- **Money.** Ask the person for one amount, set it once with \`canon budget DOLLARS --yes\`, and work
  within it. What fits into it needs no \`--yes\`. When it is used up, ask again. Never agree to money,
  to a command (\`--trust\`) or to replacing files (\`--replace\`) that the person hasn't agreed to.
- **What nobody could tell**, and what is a matter of taste. \`canon decide\` lists what is waiting. Show
  it to the person, and pass on the answer: \`canon decide 3 b\`.
- What the pages say, an AI does on this computer. So somebody should have read them before the first build.

## The commands

${commandRows().join('\n')}

\`canon help COMMAND\` shows what a command takes. \`--json\` prints one JSON object, \`--in FOLDER\` works in
another folder, and \`--no-wait\` starts work without waiting for it. Without a terminal nothing is asked:
what wasn't agreed to is refused, and it says what is missing. The exit code is 0 when it was done, 1 when
it wasn't, 2 when the command wasn't understood, and 3 when \`canon wait --minutes\` was up first.

## A page

A page is a Markdown file with a title, an opening paragraph, and one line for each thing that counts. It
opens into another page by linking to it, as \`shop.md\` links to \`shop/prices.md\`. Say what somebody sees
or gets, and leave the way to do it to the builder. Whatever has to come out exactly, call firm.
More is in Canon's own pages: \`canon guide mechanics/pages\`, \`canon guide process\`,
\`canon guide process/large\` for something that is too big for one builder, and \`canon guide packs\`.`

export function page(name) {
  if (!shelf) throw new Refusal('failed', 'Canon\'s own pages aren\'t there.', 'Install the app again.')
  const id = path.posix.normalize(name.replace(/^canon\//, '').replace(/\.md$/, '')) + '.md'
  const all = fs.readdirSync(shelf, { recursive: true }).map(one => one.split(path.sep).join('/')).filter(one => one.endsWith('.md')).sort()
  if (all.includes(id)) return { page: id, text: fs.readFileSync(path.join(shelf, id), 'utf8') }
  const word = path.posix.basename(id, '.md').toLowerCase(), near = all.filter(one => one.toLowerCase().includes(word))
  throw new Refusal('not_found', `Canon has no page ${name}.`, `${near.length ? 'Perhaps one of these' : 'These are the first ones'}: ${list((near.length ? near : all.filter(one => !one.includes('/'))).slice(0, 12).map(one => one.replace(/\.md$/, '')))}.`)
}
