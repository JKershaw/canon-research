// What each command does. Each gets the project, and gives the answer for --json, or
// { answer, code } if the exit code isn't 0. What people read is printed on the way.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { Refusal, endApp, inBrowser, rows, NUMBER } from './project.js'
import { Unclear, number, day, helpText } from './options.js'
import { guide, page as canonPage } from './guide.js'
import { print, attended, yes } from './terminal.js'
import { begin, follow, agreeing, over, endedAs } from './working.js'
import { open, endAll, remove } from './everywhere.js'
import { text as reviewText, page as reviewPage, compareText, comparePage, sideOf, writePage } from './review.js'
import { STATES, ENDED, difference, doing, going, harbourText, indent, list, many, money, paid, plain, quote, stamp, table } from './show.js'

const all = {}
export { all }

// ---- What several of them need

/** Looks what is there, and has somebody choose the first page if that isn't clear. */
async function ready(project, { first } = {}, { empty = false } = {}) {
  let what = await project.ask('project')
  const id = text => what.choose?.map(one => one.id ?? one).concat(what.pages.map(page => page.id)).find(one => [text, `${text}.md`].includes(one)) ?? text
  if (first && what.first !== id(first)) { await project.do('first', { page: id(first) }); what = await project.ask('project'); print(`${what.first} is the page about the whole. That is written down.`, '') }
  if (what.kind === 'unclear') {
    const choose = what.choose.map(one => one.id ?? one)
    throw new Refusal('bad_input', `It isn't clear which page is about the whole. It can be one of these: ${list(choose)}.`, `Choose one, and it is written down: --first ${quote(choose[0])}`, { choose })
  }
  if (!empty && what.kind !== 'described') throw nothingHere(what)
  return what
}
const nothingHere = what => what.loose ? new Refusal('not_found', `${loosely(what)} ${what.loose.length === 1 ? 'It doesn\'t' : 'They don\'t'} lie in canon/ yet.`, 'If they are your description, `canon new --pages` copies them into canon/, and leaves the old ones where they are.')
  : what.kind === 'software' ? new Refusal('not_found', `There is software in ${what.place}, and no description of it yet. Nothing that is there will be touched.`, 'Say in one sentence what this software is for: canon new "SENTENCE"')
  : what.kind === 'elsewhere'
  ? new Refusal('not_found', `${what.place} has nothing to do with software.`, 'Go into the folder of a project, or name one with --in FOLDER. `canon projects` lists those that you have.')
  : new Refusal('not_found', `There is no description in ${what.place} yet.`, what.looking ? 'Look whether the address and the branch are right.' : 'Say in a sentence what you would like to make: canon new "SENTENCE"')

/** Which pages lie loose in the folder. */
const loosely = ({ loose }) => `There ${loose.length === 1 ? 'is a page' : 'are pages'} here: ${list(loose.length > 6 ? [...loose.slice(0, 5).map(one => one.title), `${loose.length - 5} more`] : loose.map(one => one.title))}.`
/** How something stands, in a few words. What somebody made another way isn't called "never built". */
const stands = (state, what) => state === 'never_built' && what.own ? 'your own stays as it is' : state === 'unknown' && !what.looking ? 'there already, and nobody has tried it' : STATES[state]

/** The names of parts, as people read and type them. The whole is called like the project. */
async function partsOf(project, what) {
  const status = await project.ask('status')
  const parts = status.parts, whole = parts.find(part => part.name === '*')
  const name = one => one === '*' ? what.name : one ?? what.name
  const find = text => {
    const same = one => one.toLowerCase() === text.toLowerCase()
    const found = parts.find(part => part.name === text) ?? parts.find(part => same(part.name) || same(part.page) || same(part.page.replace(/\.md$/, ''))) ?? (same(what.name) ? whole ?? (parts.length === 1 ? parts[0] : null) : null)
    if (!found) throw new Refusal('not_found', `There is no part called "${text}".`, `These are the parts: ${list(parts.map(part => name(part.name)))}.`)
    return found
  }
  return { status, parts, whole, name, find }
}

const stem = id => id.replace(/^canon\//, '').replace(/\.md$/, '')
function pageOf(what, text) {
  const ids = what.pages.map(page => page.id), id = ids.find(one => one === text) ?? ids.find(one => stem(one) === stem(text))
  if (!id) throw new Refusal('not_found', `There is no page "${text}".`, 'A page is named by its file, such as shop/prices.md. `canon pages` lists them.')
  return id
}

/** The command that does the next step. */
function command(next, what, name) {
  const to = next?.to
  if (what.loose) return 'canon new --pages'
  if (what.kind === 'empty' || what.kind === 'software') return 'canon new "SENTENCE"'
  if (!to) return null
  if (to.offer?.kind === 'sort') return 'canon decide --again'
  if ('open' in to) return `canon open${to.open == null || to.open === '*' ? '' : ' ' + quote(to.open)}`
  if (to.offer) return to.offer.round != null ? 'canon round' : ['canon', to.offer.kind, ...(to.offer.parts ?? to.offer.pages ?? []).map(one => quote(name(one))), ...(to.offer.again ? ['--again'] : []), ...(to.offer.kind === 'say' ? [to.offer.text ? quote(to.offer.text) : '"TEXT"'] : [])].join(' ')
  if (to.show) return { decide: 'canon decide', changes: 'canon changes', projects: 'canon projects', jobs: 'canon use PART NUMBER', packs: 'canon pack' }[to.show] ?? null
  if (to.go) return /:\d+$/.test(to.go) ? 'canon status' : `canon light ${quote(to.go)} --show`
  return null
}

/** What the project's own tests found, for each part that it is about. */
const testRows = (parts, name) => parts.filter(part => part.tests).flatMap(part => ['', `The project's own tests found this in ${name(part.name)}:`, ...part.tests.map(one => `  ${plain(one)}`)])

/** What the owner has said about an earlier build, and nobody has looked at since. */
const CARRIED = { untried: 'You said that before the last build, and nobody has tried it since.', unsorted: 'What you said before was carried over. Nobody has compared what was seen then and now.' }
const carriedRows = (parts, name, about) => { const rows = parts.flatMap(part => part.lines.filter(line => line.carried === 'unsorted').flatMap(line => lineRows(line, name(part.name), about))); return rows.length ? ['', 'Carried over from before:', indent(rows.join('\n'))] : [] }

const lineRows = (line, part, what) => [`${what.parts?.length > 1 ? part + ' ' : ''}${line.number}  ${plain(line.text)}${line.firm ? '  (firm)' : ''}${line.before === true && line.answer !== true ? '  (it was true before)' : ''}`, ...(line.saw ? [indent(`Seen: ${line.saw}`, '    ')] : []), ...(line.carried ? [`    ${CARRIED[line.carried]}`] : []), ...(line.picture ? [`    Picture: ${picture(what, line.picture)}`] : [])]
const picture = (what, file) => what.place && path.isAbsolute(what.place) ? path.join(what.place, '.canon', file.includes('/') ? file : `seen/${file}`) : file

// ---- Getting in

function show(address) {
  const [program, ...args] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['cmd', '/c', 'start', ''] : ['xdg-open']
  return new Promise(done => {
    const child = spawn(program, [...args, address], { detached: !inBrowser(), stdio: 'ignore' })
    // Some of these stay for as long as the browser does.
    const timer = setTimeout(() => done(true), 1500), end = good => { clearTimeout(timer); done(good) }
    child.on('error', () => end(false)).on('exit', code => end(code === 0))
    child.unref()
  })
}

all.canon = async (project, { options, terminal }) => {
  let unclear = null
  try { await ready(project, options, { empty: true }) } catch (error) { if (!error.choose) throw error; unclear = error }
  await project.start()
  const { address } = project.app
  // With WebContainers, whoever shows the window learns the secret word only from what is handed to `xdg-open`.
  const opens = terminal || (inBrowser() && !options.json)
  print(project.says)
  print(opens ? 'The window opens by itself in your browser. If it doesn\'t, put this address into one:' : 'This is the window. Put this address into a browser:')
  print(address, 'If you are an AI, or want to stay in the terminal: canon guide')
  const seen = opens ? await show(address) : null
  if (seen === false) print('', 'No browser could be opened from here, so put the address into one yourself.')
  if (unclear) print('', `${unclear.message} Choose it in the window, or type: canon ${unclear.next.slice(unclear.next.indexOf('--first'))}`)
  const answer = await project.ask('status')
  return { answer, code: 0, stays: true }
}

all.version = async () => {
  print(NUMBER)
  return { version: NUMBER }
}
all.help = async (_, { args }) => {
  const text = helpText(args[0])
  print(text)
  return { text }
}
all.guide = async (_, { args }) => {
  const answer = args[0] ? canonPage(args[0]) : { text: guide() }
  print(answer.text.trimEnd())
  return answer
}

all.copy = async (project, { args }) => {
  const answer = await project.do('copy', args[0] ? { name: args[0] } : {})
  print(answer.says)
  print(`Next: canon --in ${quote(answer.place)}`)
  return answer
}

const EXISTING = 'How to go on from there: canon guide process/existing'
all.new = async (project, { args, options }) => {
  if (Boolean(args[0]) === Boolean(options.pages)) throw new Unclear('Say in a sentence what you would like to make, or `--pages` for the pages that lie in this folder.', 'new')
  if (options.pages) {
    const answer = await project.do('new', { pages: true })
    print(`These pages are in ${path.join(project.place, 'canon')} now: ${list(answer.pages)}.`, answer.says)
    if (answer.page) print('Next: canon build'); else await ready(project).catch(error => print(error.message, error.next))
    return answer
  }
  const answer = await project.do('new', { sentence: args[0] })
  print(`${path.join(project.place, 'canon', answer.page)} is the description. Read it, and change it with any editor.`)
  const { next } = await project.ask('status'), { own } = await project.ask('project')
  if (own) print(next.text, EXISTING)
  print('Next: canon build')
  return answer
}

// ---- Looking

all.status = async (project, { options }) => {
  const what = await ready(project, options, { empty: true })
  const { status, parts, name } = await partsOf(project, what)
  const next = command(status.next, what, name)
  print(`${what.name}${what.first ? `, ${what.looking ? what.first : path.join(what.place, 'canon', what.first)}` : ''}`, ...(what.looking ? [`Only for looking, from ${what.place}${what.as_of ? `, as of ${stamp(what.as_of, false)}` : ''}.`] : []), '')
  print(`Next: ${status.next?.text ?? 'Nothing is known.'}`, next && `  ${next}`, what.own && EXISTING)
  if (parts.length) print('', table(parts.map(part => {
    // Lines that a check tries again, because a neighbour is another one now, aren't called true. A Keeper before 1.4.0-c5.2 has no `stale`.
    const stale = part.stale ?? 0, open = part.lines.length - part.true - part.not_true - part.cannot_tell - part.accepted - stale
    return [name(part.name), stands(part.state, what) ?? part.state, [`${part.true} of ${part.lines.length} true`, part.accepted && `${part.accepted} accepted`, part.not_true && `${part.not_true} not true`, part.cannot_tell && `${part.cannot_tell} nobody could tell`, stale && `${stale} to be tried again`, open && `${open} not tried`].filter(Boolean).join(', '), part.built ? `built ${stamp(part.built, false)}` : '', part.cost != null ? money(part.cost) : '']
  })))
  const several = { parts }
  for (const part of parts) if (part.why && !['done', 'never_built'].includes(part.state)) print(`  ${name(part.name)}: ${plain(part.why)}`)
  print(carriedRows(parts, name, { ...several, place: what.place }), testRows(parts, name))
  for (const [title, answer] of [['Not true:', false], ['Nobody could tell:', null]]) {
    const found = parts.flatMap(part => part.lines.filter(line => line.answer === answer && !line.accepted).flatMap(line => lineRows(line, name(part.name), { ...several, place: what.place })))
    if (found.length) print('', title, indent(found.join('\n')))
  }
  if (status.working.length) print('', 'Going on now:', status.working.map(job => `  ${job.number}  ${doing(job, name)}, ${going(job)}${job.harbour ? `, ${harbourText(job)}` : ''}`), '  `canon wait` waits for it, and `canon stop` stops it.')
  if (status.decide) print('', `${many(status.decide, 'thing')} ${status.decide === 1 ? 'is' : 'are'} yours to decide: canon decide`)
  if (status.cost != null) print('', `It has cost ${paid(status.cost)}.`)
  if (status.left != null) print(`${status.cost == null ? '\n' : ''}${money(status.left)} may still be spent.`)
  return status
}

// The window, the text, the JSON and the page all show the one answer of `review`, and `compare` is shown the same way.
all.review = async (project, { options }) => {
  await ready(project, options, { empty: true })
  const review = await project.ask('review')
  if (options.page) { const file = writePage(options.page, reviewPage(review)); if (!options.json) print(`The snapshot ${String(review.snapshot?.id ?? '').slice(0, 12)} is in ${file}.`); return review }
  print(reviewText(review))
  return review
}

all.compare = async (project, { args, options }) => {
  await ready(project, options, { empty: true })
  const [from, to] = args.map(sideOf)
  const compared = await project.ask('compare', { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) })
  if (options.page) { const file = writePage(options.page, comparePage(compared)); if (!options.json) print(`The comparison is in ${file}.`); return compared }
  print(compareText(compared))
  return compared
}

all.pages = async (project, { options }) => {
  const what = await ready(project, options)
  const below = (parent, by) => { for (const page of what.pages.filter(page => (page.parent ?? null) === parent)) { print(`${by}${page.id}  ${page.title}: ${stands(page.state, what) ?? 'only its words'}${page.new ? ', new' : ''}${page.draft != null ? ', with a change that isn\'t saved' : ''}`); below(page.id, by + '  ') } }
  below(null, '')
  return what
}

all.find = async (project, { args, options }) => {
  await ready(project, options)
  const found = await project.ask('find', { words: args[0] })
  print(found.length ? found.map(one => `${one.page}, line ${one.line}: ${plain(one.text)}`) : `No line has ${/\s/.test(args[0].trim()) ? 'all of these words' : 'this word'}.`)
  return found
}

all.notes = async (project, { args, options }) => {
  const what = await ready(project, options), { find, parts, name } = await partsOf(project, what)
  const jobs = await project.ask('jobs')
  let old = jobs.at(-1)?.number ?? 0
  const built = part => job => job.kind === 'build' && job.in_use && (!part || job.part === part)
  const part = args[0] ? find(args[0]).name : null
  if (part === '*') throw new Refusal('bad_input', 'The whole has no build of its own.', `Name one of its parts: ${list(parts.filter(one => one.name !== '*').map(one => one.name))}.`)
  let job = jobs.find(built(part))
  // The list ends after a hundred, and a part may not have been built for longer than that.
  while (!job && --old > 0) { const one = (await project.ask('job', { number: old }).catch(() => null))?.job; if (one && built(part)(one)) job = one }
  if (!job) throw new Refusal('not_found', `${part ? name(part) : 'Nothing here'} was ${part ? 'never' : 'ever'} built.`, `Have it built first: canon build${part ? ' ' + quote(part) : ''}`)
  const answer = await project.ask('job', { number: job.number })
  const more = parts.filter(one => one.name !== '*' && one.name !== job.part && one.built)
  print(answer.notes ?? `The builder of ${name(job.part)} wrote nothing down.`)
  if (!part && more.length) print('', `These are the notes of ${job.part}, which was built last. There are others: ${list(more.map(one => `canon notes ${quote(one.name)}`))}.`)
  return answer
}

const dayRows = (one, part) => [`${stamp(one.when, false)}  ${plain(one.what ?? 'Saved')}${one.made ? '  (what was built changed as well)' : ''}`, ...(one.later ? [`  ${one.later}`] : []), ...one.pages.flatMap(page => [`  ${page.page}`, ...page.lines.map(line => indent(difference(line), '    '))]), '']
all.changes = async (project, { args, options }) => {
  const what = await ready(project, options), { find } = await partsOf(project, what)
  if (options.since) day(options.since, 'changes')
  const found = await project.ask('changes', { ...(options.since ? { since: options.since } : {}), ...(args[0] ? { part: find(args[0]).name } : {}) })
  const fresh = what.pages.flatMap(page => { const lines = page.lines.filter(line => line.new); return lines.length ? [`  ${page.id}: ${lines.length === page.lines.length ? 'all of it' : `line ${list(lines.map(line => String(line.number)))}`}`] : page.new ? [`  ${page.id}: all of it`] : [] })
  print(found.length ? found.flatMap(dayRows) : 'Nothing has changed that the app or git has seen.')
  if (options.seen) { await project.do('seen'); print('The marks of what is new are taken away.') }
  else if (fresh.length) print('New since you last looked:', fresh, '`canon changes --seen` takes the marks away.')
  return found
}

all.projects = async (project, { options }) => {
  if (options.forget) {
    const known = await project.ask('projects'), want = options.forget
    let found = known.filter(one => one.place === want || one.place === path.resolve(want))
    if (!found.length) found = known.filter(one => one.name.toLowerCase() === want.toLowerCase())
    if (!found.length) throw new Refusal('not_found', `"${want}" isn't on the list.`, 'Look at the names with `canon projects`.')
    if (new Set(found.map(one => one.place)).size > 1) throw new Refusal('bad_input', `Several projects are called "${want}".`, `Name its place instead: ${list(found.map(one => one.place))}.`)
    const answer = await project.do('forget', { place: found[0].place })
    print(`${found[0].name} is off the list. Nothing was deleted.`)
    return answer
  }
  const found = await project.ask('projects')
  print(found.flatMap(one => [`${one.name}${one.looking ? ', only for looking' : ''}${one.open ? ', open now' : ''}`, `  ${one.place}${one.branch ? `, branch ${one.branch}` : ''}`, `  ${one.how}${one.when ? `. Last changed ${stamp(one.when, false)}` : ''}`]))
  if (!found.length) print('No project was opened yet.')
  const near = ((await project.ask('folders')).near ?? []).filter(one => !found.some(other => other.place === one.at))
  if (near.length) print('', 'Nearby, and not opened yet:', near.map(one => `  ${one.name}: ${one.at}`))
  return found
}

// ---- Work

/** What goes with every kind of work. */
function ordered(kind, options, more = {}) {
  let { worker } = options
  // A file is named from where somebody is, and the app is somewhere else.
  if (worker && worker !== 'claude' && fs.statSync(path.resolve(worker), { throwIfNoEntry: false })?.isFile()) worker = path.resolve(worker)
  return { kind, ...more, ...(options.max ? { dollars: options.max } : {}), ...(options.minutes ? { minutes: options.minutes } : {}), ...(worker ? { worker } : {}), ...(options.model ? { model: options.model } : {}) }
}
/** Work and Keeper say in their own words that there is nothing left to do. That isn't a mistake. */
const nothingToDo = error => error.code === 'bad_input' && /^(Nothing needs building|Every line has an answer|Nobody has called a line true|Nothing was found that|Everything is built and tried|Somebody has looked at every page)/.test(error.message)

/** Starts work and waits for it: { jobs, round, code } or, with --no-wait, only what was started. */
async function works(project, input, options, name) {
  let begun
  try { begun = await begin(project, input, options, name) } catch (error) {
    if (!nothingToDo(error)) throw error
    print(error.message, error.next)
    return { jobs: [], round: null, code: 0, nothing: true }
  }
  if (begun.shown) return { jobs: [], round: null, code: 0, nothing: true, shown: true }
  const number = begun.round != null ? `Round ${begun.round}` : begun.jobs.length === 1 ? `Job ${begun.jobs[0]}` : `Jobs ${list(begun.jobs.map(String))}`
  print('', `${number} ${begun.round == null && begun.jobs.length > 1 ? 'have' : 'has'} begun.`)
  const waits = begun.round != null || begun.jobs.length !== 1 ? 'canon wait' : `canon wait ${begun.jobs[0]}`
  if (options['no-wait']) {
    const jobs = []
    for (const one of begun.jobs) jobs.push((await project.ask('job', { number: one })).job)
    print(`\`${waits}\` waits for it.`)
    return { jobs, round: begun.round != null ? (await project.ask('rounds')).find(one => one.round === begun.round) : null, code: 0, left: true, stays: true }
  }
  const { jobs, round, how, gone } = await follow(project, begun, { name })
  if (how === 'left') { print('', `It goes on. \`${waits}\` waits for it, and \`canon stop\` stops it.`); return { jobs, round, code: 1, left: true } }
  const wrong = jobs.filter(job => job.state !== 'done')
  return { jobs, round, code: (round ? round.state !== 'done' : wrong.length > 0) ? 1 : 0, gone }
}
const failed = result => { for (const job of result.jobs.filter(one => over(one) && one.state !== 'done')) if (/not logged in|\/login/i.test(job.why ?? '')) { print('', 'Start `claude` once by hand and sign in. Then type the same again.'); return } if (result.jobs.some(one => over(one) && one.state !== 'done')) print('', 'Type the same again to try it once more. `canon status` says how everything stands.') }
/** The sentence below the list about what builders decided for the owner and isn't on it. */
const moreDecided = n => (n ? `${n === 1 ? 'One more thing was' : `${n} more things were`} decided for you. \`canon decide --all\` shows ${n === 1 ? 'it' : 'them'}.` : null)
/** What still has answers to choose and didn't fit on the list. It is never called decided for the owner. A Keeper before 1.4.0-c5.3 has no `waits`. */
const moreWaiting = n => (n ? `${n === 1 ? 'One more thing waits' : `${n} more wait`} for you. \`canon decide --all\` shows ${n === 1 ? 'it' : 'them'}.` : null)
const below = decide => [decide.waits?.length && moreWaiting(decide.waits.length), decide.more?.length && moreDecided(decide.more.length)].filter(Boolean)
const decided = async (project, result) => {
  const decide = await project.ask('decide')
  if (!result.left && decide.list.length) print('', `${many(decide.list.length, 'thing')} ${decide.list.length === 1 ? 'is' : 'are'} yours to decide:`, decide.list.flatMap(one => thingRows(one, {}, true)), ...(below(decide).length ? ['', ...below(decide)] : []), '', '`canon decide` shows what was seen, and `canon decide NUMBER LETTER` answers.')
  else if (!result.left && below(decide).length) print('', ...below(decide))
  return decide
}

/** Whether somebody has chosen to have it changed or made anew. */
function wayOf(options, command) {
  if (options.new && options.change) throw new Unclear('--new and --change don\'t go together.', command)
  return { ...(options.new ? { new: true } : {}), ...(options.change ? { change: true } : {}) }
}

all.build = async (project, { args, options }) => {
  const what = await ready(project, options), { find, name } = await partsOf(project, what)
  const parts = args.map(one => find(one).name)
  const result = await works(project, ordered('build', options, { ...(parts.length ? { parts } : {}), ...wayOf(options, 'build') }), options, name)
  if (!result.left && !result.nothing) {
    for (const job of result.jobs) {
      if (job.state !== 'done') continue
      if (!job.in_use) print('', `Build ${job.number} of ${name(job.part)} is kept, but it isn't in use. \`canon use ${quote(job.part)} ${job.number}\` puts it in use.`)
      if (job.tests?.not_ok?.length) print('', 'The project\'s own tests found this:', job.tests.not_ok.map(one => `  ${plain(one)}`))
      if (job.packs?.length) print(`Made with ${list(job.packs.map(pack => pack.name + (pack.chosen ? ' (the builder chose it)' : '')))}.`)
    }
    const good = result.jobs.filter(job => job.state === 'done' && job.in_use)
    if (good.length) print('', 'In use now. Next:', good.map(job => `  canon open${good.length > 1 || args.length ? ' ' + quote(job.part) : ''}`), `  canon check${args.length ? ' ' + parts.map(quote).join(' ') : ''}`)
    failed(result)
  }
  return { answer: { jobs: result.jobs }, code: result.code, stays: result.stays }
}

all.check = async (project, { args, options }) => {
  const what = await ready(project, options), before = await partsOf(project, what), { find, name } = before
  const parts = args.map(one => find(one).name)
  if (!parts.length && before.parts.every(part => part.state === 'never_built' || (part.state === 'unknown' && (what.looking || part.name === '*')))) throw new Refusal('bad_input', what.own ? `There is no second one yet that could be tried. ${before.parts[0].why}` : 'Nothing is built yet, so there is nothing to try.', 'Have it built first: canon build')
  let lines
  if (options.lines) lines = options.lines.split(',').map(one => one.trim()).filter(Boolean).map(one => number(one, '--lines', 'check', { whole: true }))
  const input = ordered('check', options, { ...(parts.length ? { parts } : {}), ...(options.again ? { again: true } : {}), ...(options.missed ? { missed: true } : {}), ...(lines ? { lines } : {}) })
  const result = await works(project, input, options, name)
  // Only shown: nothing was tried, so there is nothing to say about it.
  if (result.shown) return { answer: { jobs: [] }, code: 0 }
  if (result.left) return { answer: { jobs: result.jobs, decide: await decided(project, result) }, code: result.code, stays: result.stays }
  const { parts: now } = await partsOf(project, what)
  // What was tried just now, or, if there was nothing left to try, what is known.
  const from = result.jobs.map(job => job.started).filter(Boolean).sort()[0], checked = new Set(result.jobs.map(job => job.part))
  const tried = now.map(part => ({ part, lines: part.lines.filter(line => result.nothing ? !parts.length || parts.includes(part.name) : checked.has(part.name) && (!lines || lines.includes(line.number)) && line.when >= from) }))
  const wrong = tried.flatMap(({ part, lines }) => lines.filter(line => line.answer === false && !line.accepted).map(line => ({ part, line })))
  const open = tried.flatMap(({ part, lines }) => lines.filter(line => line.answer === null && !line.accepted).map(line => ({ part, line })))
  const count = tried.reduce((sum, one) => sum + one.lines.filter(line => line.answer !== undefined || line.accepted).length, 0), good = tried.reduce((sum, one) => sum + one.lines.filter(line => line.answer === true || line.accepted).length, 0)
  const about = { parts: now, place: what.place }
  if (wrong.length) print('', 'Not true:', indent(wrong.flatMap(({ part, line }) => lineRows(line, name(part.name), about)).join('\n')))
  if (open.length) print('', 'Nobody could tell:', indent(open.flatMap(({ part, line }) => lineRows(line, name(part.name), about)).join('\n')))
  print('', `${good} of ${many(count, 'line')} ${good === 1 || count === 1 ? 'is' : 'are'} true.`)
  print(carriedRows(now, name, about), testRows(now, name))
  const decide = await decided(project, result)
  failed(result)
  return { answer: { jobs: result.jobs, decide }, code: wrong.length || now.some(part => part.tests) ? 1 : result.code }
}

all.read = async (project, { options }) => {
  const what = await ready(project, options), { name } = await partsOf(project, what)
  const result = await works(project, ordered('read', options), options, name)
  if (!result.left) await said(project, result)
  const decide = await decided(project, result)
  failed(result)
  return { answer: { jobs: result.jobs, decide }, code: result.code, stays: result.stays }
}
const said = async (project, result) => { const job = result.jobs.at(-1); if (job?.state !== 'done') return; const { answer } = await project.ask('job', { number: job.number }); if (answer) print('', answer.trim()) }

const PICTURES = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif' }
all.say = async (project, { args, options }) => {
  let picture
  if (options.picture) {
    const kind = PICTURES[path.extname(options.picture).toLowerCase()]
    if (!kind) throw new Refusal('bad_input', `${options.picture} isn't a picture that can be added.`, 'It can be PNG, JPEG, WebP or GIF.')
    let data
    try { data = fs.readFileSync(options.picture) } catch { throw new Refusal('not_found', `The picture ${options.picture} can't be read.`, 'Look whether the file is there.') }
    picture = `data:image/${kind};base64,${data.toString('base64')}`
  }
  const what = await ready(project, options), { name } = await partsOf(project, what)
  const result = await works(project, ordered('say', options, { text: args[0], ...(picture ? { picture } : {}) }), options, name)
  if (!result.left) await said(project, result)
  const decide = await decided(project, result)
  if (!result.left && result.code === 0 && !decide.list.length) { const next = (await project.ask('status')).next; print('', `Next: ${next.text}`, command(next, what, name) && `  ${command(next, what, name)}`) }
  failed(result)
  return { answer: { jobs: result.jobs, decide }, code: result.code, stays: result.stays }
}

all.explain = async (project, { options }) => {
  const what = await ready(project, options), { name } = await partsOf(project, what)
  const result = await works(project, ordered('explain', options), options, name)
  if (!result.left) { await said(project, result); failed(result) }
  return { answer: { jobs: result.jobs }, code: result.code, stays: result.stays }
}

all.round = async (project, { args, options }) => {
  const what = await ready(project, options), { find, name } = await partsOf(project, what)
  const parts = args.map(one => find(one).name)
  let input = ordered('round', options, { ...(parts.length ? { parts } : {}), ...(options.everything ? { everything: true } : {}), ...(options.builders ? { builders: options.builders } : {}), ...wayOf(options, 'round') })
  // One that waited for an answer is gone on with, unless somebody orders another one.
  const waiting = !parts.length && !options.max && !options.everything && !options.builders && !options.new && !options.change ? (await project.ask('rounds')).at(-1) : null
  if (waiting && (waiting.state === 'asking' || waiting.asking)) {
    // What came of reading the pages has no job beside it, but it is the only thing of that kind.
    const jobs = new Set((await project.ask('jobs')).filter(job => job.round === waiting.round).map(job => job.number))
    const open = (await project.ask('decide')).list.filter(one => ['open', 'later'].includes(one.state) && one.must !== false && one.kind !== 'round' && (one.job == null ? one.kind === 'contradiction' : jobs.has(one.job)))
    if (open.length) throw new Refusal('bad_input', `Round ${waiting.round} waits for ${many(open.length, 'answer')} from you: ${list(open.map(one => String(one.number)))}.`, 'Look at them with `canon decide`. After the last answer, `canon round` goes on with what is left of the money. `canon round --max DOLLARS` begins another one.')
    input = { ...input, round: waiting.round }
    // Somebody agreed to the money for one worker, and another one isn't put in its place without a word.
    const before = (await project.ask('jobs')).find(job => job.round === waiting.round), them = job => [job.worker, job.model].filter(Boolean).join(', ')
    if (!options.worker && before) {
      await project.start()
      const next = (await project.ask('offer', input)).jobs.find(job => job.kind !== 'build')
      if (next && them(next) !== them(before)) {
        const text = `Round ${waiting.round} was begun with ${them(before)}, and would go on with ${them(next)}.`
        if (!attended()) throw new Refusal('cost', text, 'Name the one that you want with `--worker COMMAND`, or `--worker claude`.')
        print(text)
        if (!await yes('Go on with that one?')) throw new Refusal('cost', 'Nothing was started.', 'Name the one that you want with `--worker COMMAND`, or `--worker claude`.')
      }
    }
    print(`Round ${waiting.round} goes on.`)
  }
  const result = await works(project, input, options, name)
  if (!result.left && result.round) {
    const { round } = result
    print('', `Round ${round.round}: ${ENDED[round.state] ?? round.state}, ${paid(round.spent)}, of at most ${money(round.dollars)}.`, round.why && plain(round.why))
    await decided(project, result)
    if (round.state === 'done') print('', `\`canon use --round ${round.round} --before\` puts back everything that was in use before it.`)
    else if (round.state !== 'asking') failed(result)
  }
  return { answer: { jobs: result.jobs, round: result.round }, code: result.code, stays: result.stays }
}

all.light = async (project, { args, options }) => {
  let what = await ready(project, options)
  const { name } = await partsOf(project, what)
  const wanted = args.map(one => pageOf(what, one))
  let result = { jobs: [], code: 0 }
  if (!options.show) result = await works(project, ordered('light', options, wanted.length ? { pages: wanted } : {}), options, name)
  if (result.left) return { answer: { jobs: result.jobs, pages: [], things: [] }, code: result.code, stays: result.stays }
  what = await project.ask('project')
  const asked = new Set(result.jobs.flatMap(job => job.pages ?? []))
  const shown = what.pages.filter(page => page.light && (wanted.length ? wanted.includes(page.id) : options.show || !asked.size || asked.has(page.id)))
  const pages = shown.map(page => ({ page: page.id, by: page.light.by, loose: page.light.loose, red: page.light.red ?? null })), things = []
  const share = n => `${Math.round(n * 100)}%`
  for (const page of shown) {
    const round = (await project.ask('bench', { page: page.id })).rounds.at(-1), own = round?.things ?? []
    things.push(...own)
    print('', `${page.id}  ${page.title}: ${share(page.light.loose)} loose${page.light.red == null ? '' : `, ${share(page.light.red)} doesn't match what is there`}, asked ${many(page.light.by, 'other')}`)
    for (const thing of own) {
      const groups = new Map()
      for (const sheet of thing.sheets) groups.set(sheet.group, [...groups.get(sheet.group) ?? [], sheet])
      const sizes = [...groups].sort((a, b) => b[1].length - a[1].length), n = thing.sheets.length
      const loose = 1 - (sizes[0]?.[1].length ?? n) / (n || 1), red = thing.now ? 1 - (groups.get(0)?.length ?? 0) / (n || 1) : 0
      if (!loose && !red) { print(`  ${plain(thing.name)}: clear`); continue }
      print(`  ${plain(thing.name)}: ${[loose && `${share(loose)} loose`, red && `${share(red)} doesn't match`].filter(Boolean).join(', ')}`, `    ${plain(thing.ask)}`)
      if (thing.now) print(`    Now it is: ${plain(thing.now.text)}`)
      if (thing.lines.length) print(`    Decided by line ${list(thing.lines.map(String))}.`); else print('    No line speaks of it.')
      for (const [group, sheets] of sizes) { print(`    ${sheets.length} of ${n}${group === 0 ? ', as it is now' : ''}: ${plain(sheets[0].text ?? 'nothing of the kind')}`); const to = thing.groups.find(one => one.group === group); if (to) print(`      For that, the page would say: ${plain(to.sentence)}`) }
    }
  }
  if (!shown.length) print('Nobody has looked at this yet.', `  canon light${wanted.length ? ' ' + wanted.map(quote).join(' ') : ''}`)
  failed(result)
  return { answer: { jobs: result.jobs, pages, things }, code: result.code, stays: result.stays }
}

all.wait = async (project, { args, options }) => {
  const what = await ready(project, options), { status, name } = await partsOf(project, what)
  const until = options.minutes ? Date.now() + options.minutes * 60000 : Infinity
  const finish = results => {
    const jobs = results.flatMap(one => one.jobs), late = results.some(one => one.how === 'time'), left = results.some(one => one.how === 'left')
    if (late) print('The time was up, and it isn\'t finished. `canon wait` waits on.')
    for (const { round } of results) if (round && over(round)) print(`Round ${round.round}: ${ENDED[round.state] ?? round.state}, ${paid(round.spent)}.`, round.why && plain(round.why))
    const good = results.every(one => one.round ? one.round.state === 'done' : one.jobs.every(job => job.state === 'done'))
    return { answer: { jobs }, code: late ? 3 : left || !good ? 1 : 0 }
  }
  if (args[0]) {
    const one = number(args[0], 'The number of a job', 'wait', { whole: true })
    return finish([await follow(project, { jobs: [one] }, { until, name })])
  }
  // Everything that is going on, also what begins while this waits.
  const results = [], seen = new Set(), rounds = new Set()
  let working = status.working
  for (let quiet = 0; quiet < 3;) {
    const going = (await project.ask('rounds')).filter(one => ['running', 'waiting'].includes(one.state) && !one.asking && !rounds.has(one.round))
    const jobs = working.filter(job => job.round == null && !seen.has(job.number)).map(job => job.number)
    if (!going.length && !jobs.length) { if (!results.length) break; quiet++; await new Promise(done => setTimeout(done, 300)) }
    else {
      quiet = 0
      for (const round of going) { rounds.add(round.round); results.push(await follow(project, { jobs: [], round: round.round }, { until, name })) }
      if (jobs.length) { jobs.forEach(one => seen.add(one)); results.push(await follow(project, { jobs }, { until, name })) }
      if (results.some(one => one.how !== 'over')) break
    }
    working = (await project.ask('status')).working
  }
  if (!results.length) print('Nothing is going on.')
  return finish(results)
}

all.remove = (_, { options }) => remove(options)

all.stop = async (project, { args, options }) => {
  // With a number only that job is stopped, in the same way as Stop in the window, also for Harbour.
  const one = args?.[0] != null ? number(args[0], 'The number of a job', 'stop', { whole: true }) : null
  const answer = project.app ? await project.do('stop', one != null ? { number: one } : {}) : { stopped: [] }
  if (one != null && !answer.stopped.includes(one)) {
    const job = await project.ask('job', { number: one }).then(found => found?.job, () => null)
    if (!job) throw new Refusal('not_found', `There is no job ${one}.`, 'Look at the numbers with `canon status`.')
    print(`Job ${one} isn't going on, so nothing was stopped: ${endedAs(job, name => name).replace(/^\d+\s+/, '')}`)
    return { ...answer, code: 0 }
  }
  // Work somewhere else that hasn't confirmed it was only asked, and is never called stopped.
  const asked = answer.asked ?? [], done = answer.stopped.filter(one => !asked.includes(one)), jobs = some => `${some.length === 1 ? 'job' : 'jobs'} ${list(some.map(String))}`
  if (done.length) print(`Stopped: ${jobs(done)}. What was in use stays in use.`)
  if (asked.length) print(`Stop was asked for: ${jobs(asked)}. ${asked.length === 1 ? 'It goes' : 'They go'} on somewhere else, and nobody has confirmed yet that ${asked.length === 1 ? 'it has' : 'they have'} stopped. Whatever comes back is not used, and what was in use stays in use.`)
  if (!answer.stopped.length && one == null) print('Nothing was going on.')
  if (options.all || options.everywhere) {
    if (project.app) { const { app } = project; await endApp(app); await project.alone(); print('The app for this project has ended. `canon` starts it again, with a new address.') }
    else print('The app wasn\'t running for this project.')
  }
  if (options.everywhere) {
    const others = await endAll()
    print(others.length ? `The app has ended for ${list(others.map(one => one.name))} as well.` : 'It was running for no other project.')
    return { ...answer, ended: others.map(({ name, place }) => ({ name, place })) }
  }
  const others = options.all ? open() : []
  if (others.length) print(`It still runs for ${list(others.map(one => `${one.name} (${one.place})`))}. \`canon stop --everywhere\` ends it for all.`)
  return options.all ? { ...answer, running: others.map(({ name, place }) => ({ name, place })) } : answer
}

/** Which Harbour dispatch each job is linked to, or one job's. `--refuse` refuses a wrong link while nothing that came back has been taken in. */
all.link = async (project, { args, options }) => {
  await ready(project, options)
  const one = args?.[0] != null ? number(args[0], 'The number of a job', 'link', { whole: true }) : null
  if (options.refuse) {
    if (one == null) throw new Refusal('bad_input', 'It isn\'t said whose link to refuse.', 'Give the number of the job: canon link NUMBER --refuse')
    if (!project.app) throw new Refusal('bad_input', `Job ${one} isn't going on, so its link can't be refused.`, 'Look at it with `canon wait ' + one + '`.')
    const answer = await project.do('refuse', { number: one })
    print(`The link of job ${one} to Harbour dispatch ${answer.refused} was refused. Nothing that names it is used, and the job waits until the driver names the right dispatch in dispatch.json.`)
    return answer
  }
  const jobs = one != null ? [await project.ask('job', { number: one }).then(found => found?.job, () => null)].filter(Boolean) : ((await project.ask('status'))?.working ?? [])
  if (one != null && !jobs.length) throw new Refusal('not_found', `There is no job ${one}.`, 'Look at the numbers with `canon status`.')
  const harbour = jobs.filter(job => job.harbour)
  if (!harbour.length) print(one != null ? `Job ${one} isn't a Harbour job, so it has no link.` : 'No Harbour job is going on.')
  for (const job of harbour) print(`${job.number}  ${doing(job)}, ${ENDED[job.state] ?? job.state}: ${harbourText(job)}`)
  if (harbour.some(job => !over(job) && job.harbour.dispatch_id)) print('', '`canon link NUMBER --refuse` refuses a wrong link, while nothing that came back has been taken in.')
  return { jobs: harbour.map(job => ({ number: job.number, ...job.harbour })) }
}

// ---- What was made

all.open = async (project, { args, options }) => {
  const what = await ready(project, options), { find, name } = await partsOf(project, what)
  const part = args[0] ? find(args[0]).name : undefined
  const input = { ...(part ? { part } : {}), ...(args[1] ? { number: number(args[1], 'The number of a build', 'open', { whole: true }) } : {}) }
  await project.start()
  const answer = await agreeing(options, agreed => project.do('open', { ...input, ...(agreed.length ? { agreed } : {}) }))
  if (answer.address) print(answer.address)
  if (answer.printed) print(answer.printed.trimEnd())
  if (!answer.address) print(answer.printed ? '' : null, 'It has no address. The line in its notes that begins with `Start:` says how to use it: canon notes' + (part ? ' ' + quote(name(part)) : ''))
  else print(`\`canon close${part ? ' ' + quote(name(part)) : ''}${args[1] ? ' ' + args[1] : ''}\` ends it.`)
  return { answer, code: 0, stays: true }
}

all.close = async (project, { args, options }) => {
  const what = await ready(project, options), { find, name } = await partsOf(project, what)
  const part = args[0] ? find(args[0]).name : undefined
  if (!project.app) throw new Refusal('not_found', `${name(part)} isn't open, because the app isn't running.`, `Open it with \`canon open${part ? ' ' + quote(name(part)) : ''}\`.`)
  const answer = await project.do('close', { ...(part ? { part } : {}), ...(args[1] ? { number: number(args[1], 'The number of a build', 'close', { whole: true }) } : {}) })
  print(`${list((answer.closed ?? [part]).map(name))} has ended.`)
  return answer
}

/** Shows the old words and the new ones, and asks if somebody is there. */
async function words(project, name, input) {
  const changes = await project.preview(name, input)
  for (const { page, was, is } of changes) print(`${page}${was === null ? ', a new page' : is === null ? ', which goes away' : ''}`, was === null && is.length > 3000 ? indent(`+ ${is.split('\n')[0]}\n+ … ${many(is.split('\n').length, 'row')}`) : rows(was, is).map(row => indent(row)), '')
  if (changes.length && attended() && !await yes('Change it like that?')) throw new Refusal('failed', 'Nothing was changed.', 'When you want it, type the same again.')
  return changes
}

all.use = async (project, { args, options }) => {
  const what = await ready(project, options), { find, name } = await partsOf(project, what)
  const { round, before, day: when, pages } = options
  if ([args.length > 0, round != null, when != null].filter(Boolean).length !== 1) throw new Unclear('Name a PART, or --round NUMBER, or --day DAY.', 'use')
  if (before && round == null) throw new Unclear('--before belongs to --round NUMBER.', 'use')
  if (when) day(when, 'use')
  const input = { ...(round != null ? { round, ...(before ? { before: true } : {}) } : {}), ...(when ? { day: when } : {}), ...(pages ? { pages: true } : {}) }
  if (args.length) {
    input.part = find(args[0]).name
    if (args[1]) input.number = number(args[1], 'The number of a build', 'use', { whole: true })
    // Trying it on a copy needs to know which one was before.
    else if (pages) { const old = (await project.ask('jobs')).filter(job => job.kind === 'build' && job.part === input.part && !job.in_use && job.was_in_use && fs.existsSync(path.join(project.place, '.canon', 'builds', String(job.number), 'made'))).sort((a, b) => a.was_in_use < b.was_in_use ? 1 : -1)[0]; if (old) input.number = old.number }
  }
  if (pages && !what.looking && (input.number != null || !input.part)) await words(project, 'use', input)
  const answer = await agreeing(options, agreed => project.do('use', { ...input, ...(agreed.length ? { agreed } : {}) }))
  for (const one of answer.used ?? []) print(`Build ${one.number} of ${name(one.part)} is in use now.`)
  if (answer.out?.length) print(`${list(answer.out)} ${answer.out.length === 1 ? 'wasn\'t' : 'weren\'t'} there before, so ${answer.out.length === 1 ? 'it isn\'t' : 'they aren\'t'} in use any more.`)
  if (answer.why) print(plain(answer.why))
  if (pages) print(answer.pages?.length ? `These pages are as they were then: ${list(answer.pages)}.` : 'The pages were like that already.')
  print('What was there is kept, and can be put back in the same way.')
  return answer
}

const BY = { app: 'saved with the app', git: 'from git', elsewhere: 'changed with another program' }
all.back = async (project, { args, options }) => {
  const what = await ready(project, options)
  const text = args[0].replace(/^canon\//, ''), page = what.pages.find(one => one.id === text || stem(one.id) === stem(text))?.id ?? (text.endsWith('.md') ? text : text + '.md')
  const found = (await project.ask('versions', { page })).sort((a, b) => a.when < b.when ? 1 : -1), now = what.pages.find(one => one.id === page)?.text ?? null
  if (!args[1]) {
    print(found.map(one => { const n = rows(one.text, now).length; return `${stamp(one.when)}  ${BY[one.by] ?? one.by}${one.text === now ? ', as it is now' : now === null ? '' : `, ${many(n, 'row')} different from now`}` }))
    print(found.length ? `\`canon back ${quote(page)} DAY\` puts back the last one of that day, and with a time after the day, that one.` : 'No version of it is known.')
    return found
  }
  const when = args[1].trim().replace('T', ' ')
  if (!/^\d{4}-\d\d-\d\d( \d\d(:\d\d){1,2}(\.\d+)?Z?)?$/.test(when)) throw new Unclear(`"${args[1]}" isn't a day, or a day and a time. Write it like 2026-12-24 or 2026-12-24 15:30.`, 'back')
  const one = found.find(one => one.when === args[1].trim()) ?? found.find(one => stamp(one.when).startsWith(when))
  if (!one) throw new Refusal('not_found', `There is no version of ${page} from ${when}.`, found.length ? `These are there: ${list(found.slice(0, 12).map(one => stamp(one.when)))}.` : 'Neither the app nor git has seen one.')
  if (one.text === now) { print(`${page} is as it was on ${stamp(one.when)} already.`); return { page, when: one.when } }
  print(`${page}, as it was on ${stamp(one.when)}:`, rows(now, one.text).map(row => indent(row)), '')
  if (attended() && !await yes('Put this one back?')) throw new Refusal('failed', 'Nothing was changed.', 'When you want it, type the same again.')
  const answer = await project.do('back', { page, when: one.when })
  print(`${page} is as it was then. What was there is kept.`)
  return answer
}

all.adopt = async (project, { args, options }) => {
  const what = await ready(project, options), { whole } = await partsOf(project, what)
  const { parts } = await project.do('adopt')
  let chosen = args
  if (!args.length && whole) chosen = parts.map(part => part.name)
  else if (!args.length && !(parts.length === 1 && !parts[0].folder)) {
    print('These could be the parts:', table(parts.map(part => [part.name, `canon/${part.page}`, `made/${part.folder}/`])), '')
    if (!attended()) throw new Refusal('bad_input', `The parts aren't known yet. From the pages and the folders, they could be these: ${list(parts.map(part => part.name))}.`, `If that is right, name them: canon adopt ${parts.map(part => quote(part.name)).join(' ')}`, { parts })
    if (!await yes('Was each of these made from its page, as the pages are now?')) throw new Refusal('failed', 'Nothing was written down.', 'Name the parts that are right: canon adopt PART...')
    chosen = parts.map(part => part.name)
  } else if (!args.length) chosen = []
  const answer = await project.do('adopt', { parts: chosen })
  print(`It is written down that ${chosen.length ? list(chosen) : what.name} ${chosen.length > 1 ? 'were' : 'was'} built from the pages as they are now.`, answer.empty?.length && `There is nothing in ${list(answer.empty)}, so that was left out.`, 'Next: canon check')
  return answer
}

// ---- What is somebody's own to say

function thingRows(one, what, brief) {
  const out = ['', `${one.number}. ${plain(one.text)}${one.state === 'later' ? '  (left for later)' : ['settled', 'dropped'].includes(one.state) ? `  (${one.state === 'settled' ? `decided: ${plain(one.answer)}` : 'thrown away'})` : ''}`]
  if (brief) return out.concat((one.answers ?? []).map(answer => `   ${answer.letter}) ${plain(answer.text)}`)).slice(1)
  for (const about of one.about ?? []) out.push(`   ${about.page}${about.line ? `: "${plain(about.line)}"` : ''}`)
  if (one.seen) out.push(indent(`Seen: ${one.seen}`, '   '))
  if (one.picture) out.push(`   Picture: ${picture(what, one.picture)}`)
  for (const answer of one.answers ?? []) out.push(`   ${answer.letter}) ${plain(answer.text)}`, ...(answer.changes ?? []).map(change => `      ${change.page}\n${indent(difference(change), '        ')}`), !answer.changes && '      This changes no page.')
  return out
}

all.decide = async (project, { args, options, terminal }) => {
  const what = await ready(project, options), { status, parts, name } = await partsOf(project, what)
  if (options.again) {
    if (args.length) throw new Unclear('--again makes the list once more, so no number goes with it.', 'decide')
    const result = await works(project, ordered('sort', options), options, name)
    const decide = await decided(project, result)
    failed(result)
    return { answer: { jobs: result.jobs, decide }, code: result.code, stays: result.stays }
  }
  if (!args.length) {
    const answer = await project.ask('decide', options.old ? { old: true } : {})
    if (answer.happened.length) print('What has happened:', answer.happened.map(one => `  ${plain(one)}`))
    const more = answer.more ?? [], n = more.length
    print(answer.list.flatMap(one => thingRows(one, what)))
    const waits = answer.waits ?? []
    if (options.all && waits.length) print('', 'Also yours to decide:', waits.flatMap(one => thingRows(one, what)))
    if (options.all && n) print('', 'Decided for you:', more.flatMap(one => thingRows(one, what)))
    if (!options.all && below(answer).length) print('', ...below(answer))
    if (!answer.list.length) print(answer.happened.length ? '' : null, 'Nothing is waiting for you.')
    else print('', 'Answer with `canon decide NUMBER LETTER`, `later`, `drop`, or words of your own in quotes.')
    const again = parts.filter(part => part.again || (part.state === 'never_built' && !what.own)).filter(part => part.name !== '*' && !status.working.some(job => job.kind === 'build' && job.part === part.name))
    if (again.length) print('', `${again.length > 3 ? `${again.length} parts` : list(again.map(part => name(part.name)))} only ${again.length === 1 ? 'has' : 'have'} to be built: canon build ${again.map(part => quote(part.name)).join(' ')}`)
    // A person has read it now. An AI that reads it for them hasn't told them yet.
    if (terminal && answer.happened.length) await project.do('looked')
    return answer
  }
  if (args.length < 2) throw new Unclear('An answer is missing: a letter, later, drop, or words of your own.', 'decide')
  const all = await project.ask('decide', { old: true })
  const one = [...all.list, ...(all.waits ?? []), ...(all.more ?? [])].find(one => one.number === number(args[0], 'The number of a thing to decide', 'decide', { whole: true }))
  const chosen = one?.answers?.find(answer => answer.letter.toLowerCase() === args[1].trim().toLowerCase())
  const changes = chosen?.changes ?? []
  if (one && !['settled', 'dropped'].includes(one.state) && changes.length) print(changes.flatMap(change => [change.page, indent(difference(change))]), '')
  const answer = await project.do('decide', { number: Number(args[0]), answer: args[1] })
  if (args[1] === 'later') print(`${answer.number} is left for later.`)
  else if (args[1] === 'drop') print(`${answer.number} is thrown away.`)
  else print(chosen ? `${answer.number} is decided: ${plain(chosen.text)}` : `${answer.number} is answered in your own words. They wait for the next AI that goes through what is to be decided.`)
  if (chosen && !changes.length) print('No page was changed.')
  else if (answer.already) print(`These words are on the page already, so nothing had to be changed.${answer.needs ? ' It has changed since it was built.' : ''}`)
  else if (answer.besides) print('The software does that already, but something else on the page has changed, so it has to be built.')
  else if (changes.length && answer.needs) print(answer.needs === 'check' ? 'The software does that already, so it only has to be checked.' : 'That is something new for the software, so it has to be built.')
  if (chosen?.does === 'build') { const its = parts.filter(part => part.name !== '*' && part.lines.some(line => one.about?.some(about => about.page === line.page && about.line === line.text))).map(part => quote(part.name)); print(`Nothing was started. Next: canon build${its.length ? ' ' + its.join(' ') : ''}`) }
  else { const next = (await project.ask('status')).next; print(`Next: ${next.text}`, command(next, what, name) && `  ${command(next, what, name)}`) }
  return answer
}

/** One line of a part, named by its number. */
async function lineOf(project, args, options, command) {
  const what = await ready(project, options), known = await partsOf(project, what)
  const line = number(args[1], 'The number of a line', command, { whole: true })
  return { ...known, part: known.find(args[0]).name, line }
}
all.accept = async (project, { args, options }) => {
  const { part, line } = await lineOf(project, args, options, 'accept')
  const answer = await project.do('answer', { part, line, accept: args[2] })
  print(`Accepted: ${answer.number}  ${plain(answer.text)}`, `Why: ${args[2]}`)
  return answer
}
all.answer = async (project, { args, options }) => {
  const said = args[2].toLowerCase()
  if (!['yes', 'no', 'mend'].includes(said)) throw new Unclear(`"${args[2]}" is no answer. It is yes, no or mend.`, 'answer')
  const { part, line, name } = await lineOf(project, args, options, 'answer')
  const answer = await project.do('answer', { part, line, ...(said === 'mend' ? { mend: true } : { is: said === 'yes' }), ...(args[3] ? { saw: args[3] } : {}) })
  print(`${{ yes: 'It is so', no: 'It isn\'t so', mend: 'It isn\'t so, and the software is wrong' }[said]}: ${answer.number}  ${plain(answer.text)}`)
  if (said === 'mend') print(part === '*' ? 'Next: build the part again that is wrong, with canon build PART' : `Next: canon build ${quote(name(part))}`)
  if (said === 'no') print('If the words are wrong, change them on the page. If the software is, say `mend` instead of `no`.')
  return answer
}

all.pack = async (project, { args, options }) => {
  const [name] = args, { keep, without, update } = options
  if (!name && (keep || without || update || options.from)) throw new Unclear('Name the pack as well.', 'pack')
  if ([keep, without, update].filter(Boolean).length > 1) throw new Unclear('--keep, --without and --update don\'t go together.', 'pack')
  const what = await ready(project, options, { empty: true })
  if (!name) {
    const found = await project.ask('packs'), used = found.filter(one => one.used_by.length || one.chosen), more = one => [one.used_by.length && `on ${list(one.used_by)}`, one.chosen && 'the builder chose it, and no page names it', one.newer && 'it has changed where it came from'].filter(Boolean).join('; ')
    if (used.length) print('Used here:', used.flatMap(one => [`  ${one.name}: ${plain(one.about)}`, `    ${more(one)}`]), '')
    print('On the shelf:', found.filter(one => !used.includes(one)).map(one => `  ${one.name}: ${plain(one.about)}`), '', '`canon pack NAME` shows one.')
    return found
  }
  let from = options.from
  if (from) { if (fs.existsSync(path.resolve(from))) from = path.resolve(from); await project.do('pack', { name, from }) }
  const all = await project.ask('packs'), id = all.find(one => one.name.toLowerCase() === name.toLowerCase() || one.title.toLowerCase() === name.toLowerCase())?.name
  if (!id) throw new Refusal('not_found', `There is no pack called ${name}.`, `These are there: ${list(all.map(one => one.name))}. \`--from ADDRESS\` gets one from another project.`)
  const answer = await project.ask('packs', { name: id }), pack = answer[0]
  const shown = () => {
    print(pack.text.trimEnd(), '', `Leads to: ${pack.made_with.length ? list(pack.made_with) : 'no other pack'}.`, `Used by: ${pack.used_by.length ? list(pack.used_by) : pack.chosen ? `no page. The builder of ${list(pack.parts ?? [])} chose it` : 'no page'}.`, pack.from && `It came from ${pack.from}.`)
    if (pack.newer) print('', 'It has changed where it came from:', (pack.different ?? []).map(one => indent(difference(one))), pack.different && `\`canon pack ${id} --update\` takes that over.`)
  }
  if (!keep && !without && !update) { shown(); return answer }
  const known = await partsOf(project, what), part = keep || without
  const input = update ? { name: id, update: true } : { name: id, parts: [known.find(part).name], keep: Boolean(keep) }
  // What an AI will be told to do on this computer is shown before it is used for the first time.
  if (keep && !pack.used_by.length) { shown(); print('') }
  const changed = await words(project, 'pack', input)
  if (!changed.length) print(update ? 'It is as it is there already.' : 'The page says so already.')
  const done = await project.do('pack', input)
  if (update) { print(`${pack.title} is as it is where it came from.${done.kept?.length ? ' What was changed here as well was left as it is here.' : ''}`); if (pack.parts?.length) print(`${list(pack.parts)} ${pack.parts.length === 1 ? 'was' : 'were'} made with it, and can be built again: canon build`) }
  else print(keep ? `${pack.title} is on the page of ${known.name(input.parts[0])} now, and there is a copy in canon/packs/.` : `The page of ${known.name(input.parts[0])} says now that ${pack.title} isn't wanted.`)
  return done
}

// ---- Money, settings and copies

all.budget = async (project, { args, options }) => {
  if (!args.length) {
    const { left } = await project.ask('status')
    print(left == null ? 'There is no budget for this project, so each cost is agreed to by itself. `canon budget DOLLARS` sets one.' : `${money(left)} may still be spent on this project.`)
    return { left: left ?? null }
  }
  const dollars = args[0] === 'none' ? null : number(args[0], 'A budget', 'budget', { zero: true })
  const answer = await agreeing(options, agreed => project.do('budget', { dollars, ...(agreed.length ? { agreed } : {}) }))
  print(dollars === null ? 'There is no budget any more. Each cost is agreed to by itself.' : `${money(dollars)} may be spent on this project from now on. What doesn't fit any more is refused.`)
  return answer
}

const ROLES = ['build', 'check', 'others'], THINGS = ['model', 'effort', 'name']
all.settings = async (project, { args }) => {
  const now = await project.ask('settings')
  if (!args.length) {
    const say = one => one ? [one.command ?? (one.kind === 'claude' || !one.kind ? 'Claude Code' : one.kind), one.model && `model ${one.model}`, one.effort && `effort ${one.effort}`].filter(Boolean).join(', ') : null
    const w = now.workers ?? {}
    print(table([['build', say(w.build) ?? 'not chosen: what the project says, or Claude Code'], ['check', say(w.check) ?? 'not chosen: what the project says, or Claude Code'], ['others', w.others ? w.others.map(say).join('; ') : 'not chosen: four, as the app picks them'], ['messages', now.messages ? 'on' : 'off']]))
    print('', now.found ? `Claude Code ${now.found} is on this computer.` : 'Claude Code isn\'t on this computer. https://code.claude.com says how to get it, and any other command will do.')
    print('', 'To change one:', '  canon settings build claude              or a command of your own, or none', '  canon settings build.model NAME          also build.effort, check.model and check.effort', '  canon settings others \'[{"model":"…"},{"model":"…"}]\'', '  canon settings messages on')
    return now
  }
  const [name, value] = args
  if (value === undefined) throw new Unclear('What it should be is missing.', 'settings')
  const [role, thing] = name.split('.'), none = value === 'none'
  if (name === 'messages') {
    if (!['on', 'off'].includes(value)) throw new Unclear('Messages from the computer are on or off.', 'settings')
    const answer = await project.do('settings', { messages: value === 'on' })
    print(`Messages from the computer are ${value}.`)
    return answer
  }
  if (!ROLES.includes(role) || (thing !== undefined && (role === 'others' || !THINGS.includes(thing)))) throw new Unclear(`There is no setting "${name}". These can be chosen: build, check, others, messages, and build.model, build.effort, check.model and check.effort.`, 'settings')
  const workers = structuredClone(now.workers ?? {})
  if (thing) { const one = { ...workers[role] }; if (none) delete one[thing]; else one[thing] = value; if (Object.keys(one).length) workers[role] = one; else delete workers[role] }
  else if (none) delete workers[role]
  else if (role === 'others') {
    try { workers.others = JSON.parse(value) } catch { workers.others = null }
    if (!Array.isArray(workers.others) || workers.others.length < 2 || workers.others.length > 6 || workers.others.some(one => !one || typeof one !== 'object')) throw new Unclear('`others` is a list of two to six, in JSON: [{ "model": "…" }, { "command": "…" }].', 'settings')
  } else {
    const file = fs.statSync(path.resolve(value), { throwIfNoEntry: false })?.isFile() && value !== 'claude'
    workers[role] = value === 'claude' ? { kind: 'claude' } : { kind: 'command', command: file ? path.resolve(value) : value }
  }
  const answer = await project.do('settings', { workers: Object.keys(workers).length ? workers : null })
  print(none ? `${name} isn't chosen any more.` : `${name} is ${role === 'others' && !thing ? many(workers.others.length, 'other') : value} from now on, in all of your projects.`)
  return answer
}

all.share = async (project, { args, options }) => {
  const what = await ready(project, options)
  const folder = path.resolve(args[0].replace(/^~(?=\/|$)/, os.homedir()))
  print('The pages, the notes, the answers and what was seen go into the copy word for word. Read them before you show it to anybody.')
  const answer = await agreeing(options, agreed => project.briefly(service => service.do('share', { folder, ...(agreed.length ? { agreed } : {}), ...(options.compare ? { compare: sideOf(options.compare) } : {}) })))
  print('', `The copy of ${what.name} is in ${answer.folder}. Put that folder on any web host.`, 'Opened as a file it doesn\'t work, because browsers don\'t load it that way.')
  return answer
}
