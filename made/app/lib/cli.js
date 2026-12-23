// The command. It does the same as the window, and in the same way.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { spawn } from 'node:child_process'
import { App, some } from './app.js'
import { Problem, mine, readJson, wait } from './store.js'
import { LIMITS, OWN, canonPage, count, list, measure, money, sentence } from './project.js'
import { fetch as fetchRepository, inBrowser } from './git.js'
import { Server, ask, openNow, planOf, running } from './server.js'
import { statusOf } from './view.js'
import { WARNING, share } from './share.js'
import * as packs from './packs.js'
import * as pages from './pages.js'
import * as projects from './projects.js'
import * as software from './software.js'
import * as workers from './workers/index.js'
import * as leave from './leave.js'

const HELP = `canon                      opens the window for this folder in the browser
canon new "SENTENCE"       makes a description out of one sentence
canon status               the next step, the parts, how each stands, what isn’t true
canon build [PART...]      has these parts built from nothing by an AI
canon check [PART...]      has their lines tried by an AI  (--again tries all of them)
canon light [PAGE...]      asks others what they would make of these pages  (--show)
canon notes [PART]         what the builder wrote down
canon open [PART]          starts what was made
canon use PART [NUMBER]    puts an earlier build in its place
canon accept PART LINE "WHY"   accepts a line as it is
canon pack [NAME]          shows a pack, or all  (--keep PART, --from ADDRESS, --update)
canon stop                 stops the work that is going on  (--everywhere ends the app for every project)
canon projects             the list of projects  (--forget NAME)
canon changes [PART]       what has changed  (--since DAY, --seen)
canon explain              has an AI explain what this is and what has been going on
canon share FOLDER         writes a copy to show
canon guide [PAGE]         how to work with Canon
canon remove               takes the app off this computer, after asking

For all of them:   --in FOLDER or ADDRESS, --branch NAME, --first PAGE, --json
For work:          --yes (to the cost), --trust (a command from this folder), --replace (files),
                   --model NAME, --worker COMMAND, --max DOLLARS, --minutes MINUTES`
class Wrong extends Error {}
const WORK = ['model', 'worker', 'max', 'minutes'], VALUE = new Set(['in', 'branch', 'first', 'model', 'worker', 'max', 'minutes', 'keep', 'from', 'forget', 'since'])
const ALWAYS = ['in', 'branch', 'first', 'json', 'yes', 'trust', 'replace', 'help']
const COMMANDS = { '': [[], 0, 0, ['child', 'no-browser']], new: [[], 1, 1], status: [[], 0, 0], build: [WORK, 0, 99], check: [[...WORK, 'again'], 0, 99], light: [[...WORK, 'show'], 0, 999], notes: [[], 0, 1], open: [[], 0, 1], use: [[], 1, 2], accept: [[], 3, 3], pack: [['keep', 'from', 'update'], 0, 1], stop: [['everywhere'], 0, 0], remove: [[], 0, 0], projects: [['forget'], 0, 0], changes: [['since', 'seen'], 0, 1], explain: [WORK, 0, 0], share: [[], 1, 1], guide: [[], 0, 1] }
const NEEDS = { new: 'Say in one sentence what you want: canon new "A page that tells my neighbours when the lemons are ripe."', use: 'Say which part: canon use PART [NUMBER]', accept: 'It needs a part, the number of a line and a reason: canon accept PART LINE "WHY"', share: 'Name a folder for the copy: canon share FOLDER' }

function parse(argv) {
  const words = [], o = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; let m
    if (a === '--') { words.push(...argv.slice(i + 1)); break }
    if (a === '-h') o.help = true
    else if ((m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(a))) {
      if (VALUE.has(m[1])) { const v = m[2] ?? argv[++i]; if (v === undefined || v === '') throw new Wrong(`--${m[1]} needs something after it.`); o[m[1]] = v } else { if (m[2] !== undefined) throw new Wrong(`--${m[1]} takes nothing after it.`); o[m[1]] = true }
    } else if (/^-./.test(a) && !/^-?\d/.test(a)) throw new Wrong(`There is no ${a}.`); else words.push(a)
  }
  if (o.version) return { version: true, o }
  const name = words.length ? words.shift() : ''
  if (name === 'help') return { name: '', o: { ...o, help: true }, words: [] }
  if (!Object.hasOwn(COMMANDS, name)) throw new Wrong(`There is no command “${name}”.`)
  const [own, least, most, hidden = []] = COMMANDS[name]
  for (const k of Object.keys(o)) if (!ALWAYS.includes(k) && !own.includes(k) && !hidden.includes(k)) throw new Wrong(`“canon${name ? ' ' + name : ''}” has no --${k}.`)
  if (!o.help && (words.length < least || words.length > most)) throw new Wrong(words.length < least ? NEEDS[name] : name === 'new' ? 'Put the whole sentence in quotation marks: canon new "SENTENCE"' : `“canon ${name}” takes ${most ? 'at most ' + most : 'nothing more'}. What is “${words[most]}”?`)
  for (const k of ['max', 'minutes']) if (o[k] !== undefined) { const n = Number(o[k]); if (!(n > 0 && isFinite(n))) throw new Wrong(`--${k} needs a number above nought.`); o[k] = n }
  if (name === 'use' && words[1] !== undefined && !/^\d+$/.test(words[1])) throw new Wrong('The number of a build is a whole number, as “canon status” shows it.')
  if (name === 'accept' && !/^\d+$/.test(words[1]) && !o.help) throw new Wrong('LINE is a number, as “canon status” shows it.')
  return { name, words, o }
}

export async function main(argv) {
  let c; const json = argv.includes('--json')
  const print = v => { if (json) process.stdout.write(JSON.stringify(v, null, 1) + '\n') }
  try { c = parse(argv) } catch (e) { if (!(e instanceof Wrong)) throw e; if (json) print({ error: e.message }); else process.stderr.write(e.message + ' Type “canon --help” to see all commands.\n'); return 2 }
  if (c.version) { process.stdout.write(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version + '\n'); return 0 }
  if (c.o.help) { process.stdout.write(HELP + '\n'); return 0 }
  leave.watchProgram()
  try { return await new Cli(c, json, print)[c.name || 'window']() } catch (e) {
    if (!(e instanceof Problem) && !(e instanceof Wrong)) { if (json) print({ error: e.message }); else console.error(e); return 1 }
    if (json) print({ error: e.message }); else process.stderr.write(e.message + '\n')
    return e instanceof Wrong ? 2 : 1
  }
}

class Cli {
  constructor({ name, words, o }, json, print) { Object.assign(this, { name, words, o, json, print }) }
  out(...l) { if (!this.json) process.stdout.write(l.join('\n') + '\n') }
  err(...l) { process.stderr.write(l.join('\n') + '\n') }
  async project({ fresh = true, list = true } = {}) {
    const P = this.P = this.o.in ? projects.which(this.o.in, this.o.branch) : new (await import('./project.js')).Project({ folder: process.cwd() })
    if (!this.o.in && this.o.branch) throw new Problem('--branch goes together with --in and the address of a repository.')
    if (P.look && fresh) try { if (!this.json && process.stderr.isTTY) this.err(`Fetching ${P.address} ...`); await fetchRepository(P.address); this.fetched = new Date().toISOString() } catch (e) { this.trouble = e.message; if (P.load().missing || P.last.src?.shipped) { if (!P.last.src?.shipped) throw e; this.err(e.message, 'Until then, these are the pages that came with the app.') } else this.err(e.message, 'This is as it was fetched the last time.') }
    if (this.name !== 'stop' && (P.look || projects.described(P.folder))) projects.remember(P)
    this.app = new App(P); if (this.o.first) this.app.choose(this.o.first); if (this.app.took) this.err('The pages are copied into canon/. From now on the ones there are the ones that count. The old ones stay where they are.')
    if (!P.look && this.name !== 'stop' && fs.existsSync(P.known('builds')) && !(await running(P)) && this.app.load().jobs.some(j => ['waiting', 'running'].includes(j.state)) && !workers.amWorker(P.folder)) await this.does('recover', {}, async () => ({})) // it went off in the middle of something
    if (list) this.s = this.ready(); return P
  }
  ready() { const s = this.app.ready(); projects.remember(this.P, s.name); this.P.news(s); return s }
  part(name) { return this.app.part(this.s, name) }
  hint(p) { return this.s.single ? '' : ` "${p.name}"` }

  /* ---------- the window ---------- */
  async window() {
    const cwd = process.cwd(), home = !this.o.in && projects.general(cwd)
    await this.project({ list: false }); const P = this.P
    if (!home) { const s = this.app.load(); projects.remember(P, s.name); if (s.first) { /* it is clear */ } else if (s.choices) this.err(`It isn’t clear which page is about the whole. Choose one in the window, or with --first: ${s.choices.join(', ')}`) }
    let told = false
    const tell = (address, more) => { if (told) return; told = true; this.out(more ? `${more} ${address}` : address); this.print({ address, folder: P.folder, project: P.address || undefined, name: this.app.state?.name || P.name }); if (!this.json && !this.o.child && !this.o['no-browser']) show(address) }
    for (;;) {
      const sv = new Server(P, { child: !!this.o.child, home }), other = await sv.start()
      if (!other) {
        if (P.look) { sv.fetched = this.fetched || null; sv.trouble = this.trouble || null } sv.watch(); tell(sv.address, 'The window is at')
        if (!this.json && !this.o.child) this.out('Leave this running while you use it. Ctrl+C closes it.')
        await new Promise(r => { for (const g of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(g, r) }); if (sv.app.running.size) this.err('Stopping the work first ...'); await sv.stop(); if (!this.o.child) await this.still(); return 0
      }
      if (other.kind !== 'command') { if (P.look && P.branch) await ask(other.address, '/api/do', { what: 'branch', branch: P.branch }, other.secret); tell(other.address, 'The window for this folder is open already:'); return 0 }
      tell(other.address, 'Another command is at work here. The window is at'); while (await running(P)) await wait(500) // then this one goes on in its place
    }
  }
  async new() {
    await this.project({ list: false }); const page = await this.does('begin', { text: this.words[0] }, app => ({ page: app.begin(this.words[0]) })); const s = this.app.load(); if (s.first) projects.remember(this.P, s.name)
    const file = path.join('canon', page.page); this.out(`${file} is written. Read it, and add what matters to you. Then type: canon build`); this.print({ page: page.page, file }); return 0
  }
  // Does something with the app that is at work here, or as the app itself for a moment.
  async does(what, body, here) {
    const r = await running(this.P); if (r) return ask(r.address, '/api/do', { what, ...body }, r.secret)
    const sv = new Server(this.P, { kind: 'command' }), other = await sv.start(); if (other) return ask(other.address, '/api/do', { what, ...body }, other.secret)
    try { if (this.o.first) sv.app.choose(this.o.first); return await here(sv.app) } finally { await sv.stop() }
  }

  /* ---------- how it stands ---------- */
  async status() {
    await this.project(); const s = this.s; if (this.json) { this.print({ ...statusOf(this.app, s) }); return 0 }
    if (this.P.look) this.out(this.P.about(s), this.P.looking()); this.out(this.P.next(s).text, ...(s.beside && s.parts.some(p => p.beside) ? ['How to go on from there: canon guide process/existing'] : []))
    if (s.working.length) this.out('', 'Being done now:', ...s.working.map(j => `  ${j.kind} ${j.part || (j.pages || []).join(', ')}, number ${j.number}, ${j.state === 'waiting' ? 'waiting' : 'since ' + clock(j.started)}`))
    this.out('')
    for (const p of s.parts) {
      this.out(`${p.name} (${p.page}): ${p.why}`, `  ${p.lines.length} ${p.lines.length === 1 ? 'line' : 'lines'}${tally(p)}${p.inUse ? `. Build ${p.inUse.number} is in use` : ''}${p.jobs.length ? `. Cost so far: ${cost(p.cost)}` : ''}`)
      for (const l of p.lines) if (!l.accepted && (l.answer === false || l.answer === null)) this.out(`  ${l.answer === false ? '✗ isn’t true' : '? nobody could tell'}: ${l.number}. ${pages.plain(l.line)}`, ...(l.saw ? [`      ${l.saw}`] : []))
        else if (l.accepted) this.out(`  ~ accepted: ${l.number}. ${pages.plain(l.line)}`, `      ${l.accepted}`)
    }
    if (s.jobs.length) this.out('', `Everything together cost ${cost(s.cost)}${unknown(s.jobs)}, ${REPORTS}`); return 0
  }

  /* ---------- work ---------- */
  async build() { return this.work({ kind: 'build', parts: this.words }) }
  async check() { return this.work({ kind: 'check', parts: this.words, again: !!this.o.again }) }
  async light() {
    if (!this.o.show) return this.work({ kind: 'light', pages: this.words })
    await this.project(); const ids = this.words.length ? this.app.plan ? this.words.map(w => this.page(w)) : [] : null; return this.lights(ids, [])
  }
  page(n) { const s = this.s, x = String(n).replace(/^canon\//, ''), id = [x, x + '.md'].find(k => s.pages.has(k)) || s.order.find(k => s.pages.get(k).title.toLowerCase() === x.toLowerCase()); if (!id) throw new Problem(`There is no page “${n}”. The pages are: ${s.order.slice(0, 40).join(', ')}.`); return id }
  async explain() { return this.work({ kind: 'explain' }) }
  async work(o) {
    await this.project(); for (const k of WORK) if (this.o[k] !== undefined) o[k] = this.o[k]
    const app = this.app, plan = app.plan(o), agreed = { yes: !!this.o.yes, trust: !!this.o.trust, replace: !!this.o.replace }
    if (!plan.items.length) return this.nothing(o, plan)
    if (plan.worker.problem) throw new Problem(plan.worker.problem)
    this.told(plan)
    if (!(await this.agree(app.missing(plan, agreed), agreed))) { this.print({ error: 'Nothing was started.' }); this.err('Nothing was started.'); return 1 }
    let r = await running(this.P), sv = null, jobs
    if (!r) { sv = new Server(this.P, { kind: 'command' }); r = await sv.start(); if (r) sv = null }
    if (sv) app.state = null
    let stopped = false
    const stop = async () => { if (stopped) return; stopped = true; this.err('Stopping ...'); if (sv) { sv.app.closed = true; await sv.app.stop() } else await ask(r.address, '/api/do', { what: 'stop', numbers: jobs?.map(j => j.number) || [] }, r.secret).catch(() => {}) }
    for (const g of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(g, stop)
    try {
      jobs = sv ? sv.app.start(o, agreed) : (await ask(r.address, '/api/do', { what: 'start', work: o, ...agreed }, r.secret)).jobs
      const done = await this.follow(jobs.map(j => j.number), sv)
      const code = await this.told_after(o, plan, done)
      if (sv && !stopped && (sv.app.running.size || sv.app.waiting.length)) { this.err('Something that was started from elsewhere is still going on here, so this waits for it.'); while (!stopped && (sv.app.running.size || sv.app.waiting.length)) await wait(300) }
      return code
    } finally { if (sv) await sv.stop() }
  }
  nothing(o, plan) {
    const left = plan.left_out, s = this.s
    if (o.kind === 'light') return this.lights(null, [], 'No page has changed since somebody looked.')
    this.out({ build: left.length && left.every(l => l.old) ? `No part has to be built. ${left.map(l => l.why).join(' ')} Check it with: canon check. To build it again all the same: canon build ${left.map(l => `"${l.part}"`).join(' ')}` : left.length ? `No part has to be built. But the page about the whole has changed, and you decide whether that matters for ${list(left.map(l => l.part))}: canon build ${left.map(l => `"${l.part}"`).join(' ')}` : 'Nothing has to be built.', check: s.parts.every(p => !(p.whole ? p.number : p.inUse)) ? s.beside ? 'What is checked is a second one, built from these pages. Your own stays as it is. Build it first: canon build' : 'Nothing is built yet, so there is nothing to check. Build it first: canon build' : 'Every line has an answer. To try all of them again, add --again.' }[o.kind])
    this.print({ jobs: [], ...(left.length ? { left_out: left.map(l => l.part) } : {}) })
    const looked = o.kind === 'check' ? (o.parts?.length ? o.parts.map(n => this.part(n)) : s.parts) : []
    if (o.kind === 'check' && s.parts.every(p => !(p.whole ? p.number : p.inUse))) return 1
    for (const p of looked) this.untrue(p); return looked.some(p => p.not_true) ? 1 : 0
  }
  told(plan) {
    const w = plan.worker, p = planOf(this.app, { kind: plan.kind, ...{} }) && plan, say = this.json ? (...l) => this.err(...l) : (...l) => this.out(...l), kind = plan.kind
    const what = { build: 'will be built from nothing', check: 'will be tried', light: 'will be read by others', explain: 'will be explained' }[kind]
    for (const i of p.items) say(`${i.part || (i.pages ? list(i.pages) : this.s.name)} ${what}${i.lines ? `: ${i.lines} ${i.lines === 1 ? 'line' : 'lines'}${i.goes > 1 ? `, in ${i.goes} goes` : ''}` : ''}. ${i.last ? `The last time it cost ${cost(i.last.cost)}.` : 'There is no earlier one to compare the cost with.'}`)
    if (plan.left_out.length) say(...plan.left_out.map(l => `Not ${l.part}: ${l.why} You decide: canon build "${l.part}"`))
    say(`By ${workers.nameOf(w)}${w.model ? ', model ' + w.model : ''}${plan.others ? ` and ${plan.others.length} others` : ''}. At most ${money(plan.most)}${plan.items.length > 1 ? ` together, ${money(plan.dollars)} for each` : ''}, and ${plan.minutes} minutes for each.`, COSTS + ' ' + REPORTS_LONG)
    if (kind === 'build' && plan.first) say(`An AI does on this computer what the pages in canon/ say. So read them before the first build.`)
    for (const r of plan.replace) say(`In ${r.folder}/ there is something that the app didn’t put there, or that has changed since: ${some(r.files.map(f => f.file))}. The next build won’t have it, and it is kept with the earlier builds.${r.saved && r.storage ? ` If the software saved it, the pack Storage helps, because it tells builders to save things where they stay: canon pack storage --keep "${r.part}"` : ''}`)
  }
  async agree(missing, agreed) {
    if (!missing.length) return true
    if (!process.stdin.isTTY || this.json) throw new Problem(`${missing.map(m => m.text).join(' ')} Nobody has agreed to that yet. If it is fine, add ${list(missing.map(m => m.flag))}.`)
    for (const m of missing) { if (!(await yes(m.flag === '--yes' ? 'Start?' : m.flag === '--trust' ? `${m.text}\nMay it run here?` : `${m.text}\nIt is kept with the earlier builds. Replace it?`))) return false; agreed[m.flag.slice(2)] = true }
    return true
  }
  async follow(numbers, sv) { // what is written in .canon/ decides
    const app = this.app, seen = new Map(), say = t => this.err(t); let last = 0
    for (;;) {
      const jobs = numbers.map(n => readJson(app.dir(n, 'job.json'), null)).filter(Boolean)
      for (const j of jobs) if (seen.get(j.number) !== j.state) { seen.set(j.number, j.state); const what = `${j.kind} ${j.number}${j.part ? ' of ' + j.part : ''}`; if (j.state === 'running') say(`Started: ${what}.`); else if (j.state === 'waiting') say(`Waiting: ${what}.`) }
      const open = jobs.filter(j => ['waiting', 'running'].includes(j.state)); if (!open.length) return jobs
      const r = sv ? null : await running(this.P)
      if (!sv && !r) { await wait(300); if (!(await running(this.P))) { const x = new Server(this.P, { kind: 'command' }), o = await x.start(); if (!o) await x.stop(); continue } } // the other one has gone: find out what is left
      if (Date.now() - last > 15000) { last = Date.now(); const now = sv ? sv.app.progress() : r?.working || []; for (const j of now) if (numbers.includes(j.number) && j.state === 'running') say(`  ${j.part || j.kind}: ${ago(j.started)}${j.kind === 'check' && j.lines ? `, ${j.answered || 0} of ${j.lines} lines tried` : j.files ? `, ${j.files} files, the last one ${ago(j.last)} ago` : ''}`) }
      await wait(300)
    }
  }
  untrue(p) { for (const l of p.lines) if (!l.accepted && (l.answer === false || l.answer === null)) this.out(`  ${l.answer === false ? '✗ isn’t true' : '? nobody could tell'}: ${l.number}. ${pages.plain(l.line)}`, ...(l.saw ? ['      ' + l.saw] : [])) }
  async told_after(o, plan, jobs) {
    const s = this.s = this.app.ready(), good = jobs.length && jobs.every(j => j.state === 'done')
    for (const j of jobs) {
      const name = j.part || (j.kind === 'light' ? list(j.pages || []) : s.name), did = { done: { build: 'is built', check: 'was tried', light: 'was looked at', explain: 'is explained' }[j.kind], failed: 'failed', stopped: 'was stopped', cut_off: 'was cut off' }[j.state]
      this.out(`${name} ${did}${j.state === 'done' ? '' : /^It was stopped\.$/.test(j.why) ? '.' : `: ${sentence(j.why)}`} Cost: ${cost(j.cost)}.`.replace(/([a-z]) Cost/, '$1. Cost')); if (j.state === 'done' && j.why) this.out('  ' + sentence(j.why))
      if (j.state !== 'done') this.out(`  ${j.kind === 'build' && hasMore(this.app.dir(j.number, 'made')) ? `What there is can be used with: canon use "${j.part}" ${j.number}. ` : ''}What was said is in ${path.relative(process.cwd(), this.app.dir(j.number))}/. To try again: canon ${j.kind}${j.part ? ` "${j.part}"` : ''}`)
      if (j.kind === 'check' && j.part) { const p = s.parts.find(p => p.name === j.part); if (p) { this.out(`  ${p.lines.length} ${p.lines.length === 1 ? 'line' : 'lines'}${tally(p)}`); this.untrue(p) } }
      if (j.kind === 'build' && j.state === 'done' && j.in_use) { const near = this.beside(s, j.part), chosen = (j.packs || []).filter(k => k.chosen).map(k => k.name); this.out(`  Read what the builder wrote down: canon notes "${j.part}"`, `  Then have it checked: canon check "${j.part}"${near.length ? `\n  Something in ${list(near)} may have stopped working, because it works together with this. To try that again: canon check ${near.map(n => `"${n}"`).join(' ')} --again` : ''}`); if (chosen.length) this.out(`  The builder chose ${list(chosen)} by itself. To keep one: canon pack ${chosen[0]} --keep "${j.part}"`) }
      if (j.kind === 'explain' && j.state === 'done') this.out('', fs.readFileSync(this.app.dir(j.number, 'answer.md'), 'utf8').trim())
    }
    if (jobs.length) this.out(REPORTS_LONG)
    if (o.kind === 'light') return this.lights(plan.items.flatMap(i => i.pages), jobs) || (good ? 0 : 1)
    if (o.kind === 'explain') this.print(good ? { jobs, text: fs.readFileSync(this.app.dir(jobs[0].number, 'answer.md'), 'utf8').trim() } : { jobs }); else this.print({ jobs })
    if (!good) return 1; return o.kind === 'check' ? (jobs.some(j => s.parts.find(p => p.name === j.part)?.not_true) ? 1 : 0) : jobs.every(j => j.kind !== 'build' || j.in_use) ? 0 : 1
  }
  beside(s, name) { const p = s.parts.find(p => p.name === name); if (!p) return []; return s.parts.filter(q => q !== p && !q.whole && q.inUse && (q.pages.some(id => s.pages.get(id).leads.some(t => s.owner.get(t) === p)) || p.pages.some(id => s.pages.get(id).leads.some(t => s.owner.get(t) === q)))).map(q => q.name) }
  lights(ids, jobs, note) {
    const s = this.s, l = this.P.lights(s).filter(x => !ids || ids.includes(x.page)).sort((a, b) => b.loose - a.loose), things = l.flatMap(x => s.light.rounds.find(r => r.number === x.round).things.filter(t => t.page === x.page))
    this.print({ jobs, pages: l.map(({ page, by, loose, red }) => ({ page, by, loose, ...(red !== undefined ? { red } : {}) })), things }); if (this.json) return 0
    if (note) this.out(note); if (!l.length) { this.out(ids ? 'Nobody has looked at these pages yet. Ask others with: canon light PAGE' : 'Nobody has looked at any page yet. Ask others with: canon light PAGE'); return 0 }
    for (const x of l) {
      this.out('', `${s.pages.get(x.page).title} (${x.page}), read by ${x.by}${x.old ? '. The page has changed since' : ''}`)
      const r = s.light.rounds.find(r => r.number === x.round); let quiet = 0
      for (const t of r.things.filter(t => t.page === x.page)) {
        const m = measure(r, [t]); if (!m.loose && !m.red) { if (!t.lines.length) this.out(`  ${t.name}: all did the same, but no line says it.`); else quiet++; continue }
        this.out(`  ${t.name}: ${[m.loose ? 'loose, they differ' : 'they agree', m.red ? 'it doesn’t match what is there' : ''].filter(Boolean).join(', and ')}`, `    ${t.ask}`, ...(t.now ? [`    Now: ${t.now.text}`] : []), ...[...new Set(t.sheets.map(h => h.group))].map(g => `    ${t.sheets.filter(h => h.group === g).length} of ${t.sheets.length}: ${t.sheets.find(h => h.group === g).text ?? 'nothing of the kind'}${t.groups.find(k => k.group === g) ? `\n      To have it like this, write: ${t.groups.find(k => k.group === g).sentence}` : ''}`))
      }
      if (quiet) this.out(`  ${count(quiet, 'thing is', 'things are')} clear.`)
    }
    return 0
  }
  async still() { // the app was ended here, and may run on for others
    const l = await leave.everywhere(); if (l.length) this.out(`The app still runs for ${list(l.map(x => `${x.name} (${x.place})`))}. To end it there too, type: canon stop --everywhere`)
  }
  async stop() {
    if (this.o.everywhere) {
      const { ended, left } = await leave.end(await leave.everywhere()), names = l => list(l.map(x => `${x.name} (${x.place})`))
      if (left.length) throw new Problem(`The app didn’t end for ${names(left)}. End it with: kill -9 ${left.map(x => x.pid).join(' ')}`)
      this.out(ended.length ? `The app was ended for ${names(ended)}.` : 'The app isn’t open for any project.'); this.print({ ended: ended.map(({ name, place }) => ({ name, place })) }); return 0
    }
    await this.project({ fresh: false, list: false }); this.s = this.app.load(); const r = await running(this.P), open = this.s.working || []
    const code = await this.halt(r, open); await this.still(); return code
  }
  async halt(r, open) {
    if (!r) { if (open.length) await this.does('recover', {}, async () => ({})); this.out(open.length ? 'Nothing is going on any more. What was cut off is kept.' : 'Nothing is going on.'); this.print({ jobs: [] }); return 0 }
    let jobs; try { jobs = (await ask(r.address, '/api/do', { what: 'stop' }, r.secret)).jobs } catch (e) { jobs = await this.stopped(open, e); if (!jobs.length) { this.out('Nothing is going on any more.'); this.print({ jobs }); return 0 } }
    this.out(jobs.length ? jobs.map(j => `Stopped: ${j.kind}${j.part ? ' of ' + j.part : ''}, number ${j.number}.`).join('\n') : 'Nothing is going on.'); this.print({ jobs }); return 0
  }

  // No answer came. The other one may have ended before it could give one, so what is written in .canon/ decides.
  async stopped(open, e) {
    const last = Math.max(0, ...(this.s.jobs || []).map(j => j.number)), was = new Set(open.map(j => j.number))
    for (const until = Date.now() + 10000; ;) {
      const jobs = this.app.load().jobs.filter(j => was.has(j.number) || j.number > last), left = jobs.filter(j => ['waiting', 'running'].includes(j.state))
      if (!left.length) return jobs.filter(j => ['stopped', 'cut_off'].includes(j.state))
      if (!(await running(this.P))) await this.does('recover', {}, async () => ({})) // it went off in the middle: ends what is left
      else if (Date.now() > until) throw new Problem(`It isn’t stopped: ${list(left.map(j => `${j.kind} ${j.number}${j.part ? ' of ' + j.part : ''}`))} ${left.length === 1 ? 'is' : 'are'} still going on. The app that is at work here gave no answer (${e.cause?.message || e.message}). Try again, or press Ctrl+C where it was started.`)
      await wait(200)
    }
  }

  /* ---------- what was made ---------- */
  async notes() {
    await this.project(); const s = this.s, l = (this.words[0] ? [this.part(this.words[0])] : s.parts.filter(p => !p.whole)).map(p => { const n = p.inUse?.number || p.builds?.filter(j => s.src.has(`.canon/builds/${j.number}/notes.md`)).at(-1)?.number, t = n && s.src.read(`.canon/builds/${n}/notes.md`)?.toString(); return { part: p.name, number: n || null, notes: t || null } })
    if (l.every(x => !x.notes)) throw new Problem('There are no notes yet. A builder writes them while it builds: canon build')
    this.print(this.words[0] ? l[0] : { notes: l }); for (const x of l) if (x.notes) this.out(...(l.length > 1 ? [`── ${x.part}, build ${x.number}`] : []), x.notes.trim(), ''); return 0
  }
  async open() {
    await this.project(); this.P.must(); const name = this.words[0], one = software.how(this.app, name), agreed = { trust: !!this.o.trust }
    if (!one.known && !agreed.trust) { if (!process.stdin.isTTY || this.json) throw new Problem(`To start ${one.part}, the builder has named this command, and an AI wrote it: ${one.command}  If it is fine, add --trust.`); if (!(await yes(`The builder of ${one.part} has named this command, and an AI wrote it:\n  ${one.command}\nMay it run here?`))) return 1; agreed.trust = true }
    const r = await running(this.P)
    if (r) { const x = await ask(r.address, '/api/do', { what: 'made', part: name, trust: true }, r.secret); this.print({ part: x.part, address: x.address }); this.out(x.address ? `${x.part} is at ${x.address}` : `${x.part} was started and has no address.${x.said ? '\n' + x.said.trim() : ''}`); return x.problem ? (this.err(x.problem), 1) : 0 }
    const x = await software.open(this.app, name, agreed, { inherit: !this.json }); if (x.problem) { if (this.json) throw new Problem(x.problem); return 1 }
    this.print({ part: x.part, address: x.address }); if (x.address) this.out(`${x.part} is at ${x.address}`, 'Ctrl+C ends it.')
    if (x.ended) return 0; let over; const gone = new Promise(ok => { over = ok }); for (const g of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(g, () => over(0))
    const code = await Promise.race([gone, x.over]); await x.stop(); return code ? 1 : 0
  }
  async use() {
    await this.project(); this.P.must(); const number = this.words[1] === undefined ? undefined : Number(this.words[1]), p = this.part(this.words[0]), job = this.app.earlier(p, number); let replace = !!this.o.replace
    const { foreign } = await import('./project.js'), f = foreign(this.P, p)
    if (f.length && !replace) { await this.agree([{ flag: '--replace', text: `In ${p.rel}/ there is something that the app didn’t put there, or that has changed since: ${list(f.slice(0, 5).map(x => x.file))}${f.length > 5 ? ' and more' : ''}.` }], {}).then(ok => { replace = ok }); if (!replace) return 1 }
    const r = await this.does('use', { part: p.name, number: job.number, replace }, app => app.use(p.name, job.number, { replace }))
    this.out(`Build ${r.number} of ${r.part} is in use now.${r.kept ? ` What was there is kept as build ${r.kept}. To go back: canon use "${r.part}" ${r.kept}` : ''}`); this.print(r); return 0
  }
  async accept() { await this.project(); const [part, line, why] = this.words, p = this.part(part), r = await this.does('accept', { part: p.name, line: Number(line), why }, app => app.accept(p.name, Number(line), why)); this.out(`Accepted: ${r.number}. ${pages.plain(r.line)}`); this.print(r); return 0 }

  /* ---------- packs, projects, changes ---------- */
  async pack() {
    await this.project({ list: !this.o.from || true }); const name = this.words[0], app = this.app, shown = l => l.map(d => `    ${{ came: '+', went: '-', different: '~' }[d.is]} ${d.text}`)
    if ([this.o.keep, this.o.from, this.o.update].filter(Boolean).length > 1) throw new Wrong('Use only one of --keep, --from and --update.')
    if (this.o.keep) { if (!name) throw new Wrong('Say which pack: canon pack NAME --keep PART'); const p = this.part(this.o.keep), k = packs.find(app, name), r = await this.does('keep', { pack: k.name, part: p.name }, a => packs.keep(a, k.name, p.name)); this.out(`${k.title} is on canon/${r.page} now${r.copied.length ? `, and a copy is in canon/packs/: ${list(r.copied)}` : ''}. Every builder will use it.`); this.print(r); return 0 }
    if (this.o.from) { const l = await packs.look(app, name, this.o.from); if (!name && l.packs.length > 1) { this.out(`There are ${l.packs.length} packs in ${this.o.from}:`, ...l.packs.map(k => `  ${k.name}: ${k.opening}`), `Take one with: canon pack NAME --from ${this.o.from}`); this.print({ source: l.source, packs: l.packs }); return 0 } const n = name || l.packs[0].name; this.out('A pack tells an AI what to do on this computer. So read it before you build with it:', ...l.packs.flatMap(k => ['', `── ${k.name}`, k.text.trim()]), ''); const r = await this.does('take_pack', { pack: n, from: path.isAbsolute(this.o.from) || !fs.existsSync(this.o.from) ? this.o.from : path.resolve(this.o.from) }, a => packs.take(a, n, this.o.from)); this.out(r.copied.length ? `Copied into canon/packs/: ${list(r.copied)}. To use it in a part: canon pack ${n} --keep PART` : 'It is here already, and it is the same.'); this.print({ copied: r.copied, source: r.source }); return 0 }
    if (this.o.update) { const r = await this.does('update_pack', { pack: name }, a => packs.update(a, name)); this.out(...r.taken.flatMap(k => [`${k.name} is as new as where it came from:`, ...shown(k.lines)]), ...r.left.flatMap(k => [`${k.name}: ${k.why} This is different there:`, ...shown(k.lines)]), ...r.failed.map(k => `${k.name}: ${k.why}`)); if (!r.taken.length && !r.left.length && !r.failed.length) this.out('Nothing has changed where the packs came from.'); this.print(r); return r.failed.length ? 1 : 0 }
    if (name) { const k = packs.describe(app, packs.find(app, name)); this.print(k); this.out(k.text.trim(), '', `Where it is from: ${{ canon: 'Canon', project: 'this project' + (k.source ? ', copied from ' + k.source : ''), elsewhere: 'another project' }[k.from]}`, `It leads to: ${list(k.leads) || 'no other pack'}`, `It is used by: ${list([...k.pages.map(p => p.title), ...k.elsewhere.map(e => `${e.page} in ${e.project}`)]) || 'no page'}${k.chosen.length ? `. The builder of ${list(k.chosen)} chose it by itself` : ''}`, ...(k.again ? [`After a change to it, ${count(k.again, 'part has', 'parts have').toLowerCase()} to be built again.`] : []), ...(k.newer ? ['Where it came from, it has changed. Take that over with: canon pack ' + k.name + ' --update', ...shown(k.newer.lines)] : [])); return 0 }
    const l = packs.all(app); this.print({ packs: l.map(({ text, ...k }) => k) }); for (const k of l) this.out(`${k.name}: ${k.opening}${k.parts.length ? ` [${list(k.parts)}${k.chosen.length ? ', chosen by the builder' : ''}]` : ''}${k.newer ? ' [has changed where it came from]' : ''}`); return 0
  }
  async projects() {
    if (this.o.forget) { const e = projects.forget(this.o.forget); this.out(`${e.name} isn’t on the list any more. Nothing was deleted.`); this.print({ forgotten: e.name }); return 0 }
    const l = await Promise.all(projects.all().map(openNow)); this.print({ projects: l.map(({ colours, ...e }) => e) }); for (const e of l) this.out(`${e.name}: ${e.open ? 'Open now. ' : ''}${sentence(e.stands)}`, `  ${e.folder || e.address}${e.branch ? ', branch ' + e.branch : ''}`); return 0
  }
  async changes() {
    await this.project(); const part = this.words[0] && this.part(this.words[0]).name; let since; if (this.o.since) since = dayOf(this.o.since)
    if (this.o.seen) { this.P.see(this.s); this.out('Nothing is marked as new any more.'); this.print({ seen: true }); return 0 }
    const c = this.app.changes({ part, since, full: true }), news = this.P.news(this.s)
    this.print({ git: c.git, new: { since: news.since || null, pages: [...news.pages], lines: [...news.lines].map(([page, l]) => ({ page, lines: [...l] })) }, changes: c.list.map(({ parent, ...x }) => x) }); if (this.json) return 0
    if (!c.git) { this.out('There is no git here, so nobody kept what has changed. To keep it from now on, type: git init'); return 0 }
    if (!c.list.length) this.out(since ? 'Nothing has changed since then.' : 'Nothing has changed yet.'); if (news.count) this.out(`${count(news.count, 'page has', 'pages have')} something new since ${clock(news.since)}. Take the marks away with: canon changes --seen`, '')
    for (const x of c.list) { this.out(`${x.id === 'now' ? 'Not in git yet' : `${clock(x.when)}  ${x.message.split('\n')[0]}`}`); for (const p of x.pages) this.out(`  ${p.page}${p.how === 'A' ? ', a new page' : p.how === 'D' ? ', taken away' : ''}`, ...(p.how === 'A' && p.lines.length > 6 ? [] : p.lines.slice(0, 40).map(d => `    ${{ came: '+', went: '-', different: '~' }[d.is]} ${d.words ? d.words.map(w => w.is === 'went' ? `[-${w.text}-]` : w.is === 'came' ? `{+${w.text}+}` : w.text).join('') : d.text}`))); if (x.built) this.out('  What was built has changed.') }
    return 0
  }
  async share() { await this.project(); this.err(WARNING); const r = share(this.app, this.words[0], { replace: !!this.o.replace }); this.out(`The copy is in ${r.folder}. Any web host can serve it. To renew it, run this again.`); this.print(r); return 0 }
  async remove() { // only somebody at a terminal can agree to this
    if (!process.stdin.isTTY || this.json) throw new Problem('Nothing was removed. “canon remove” asks before it deletes anything, so somebody has to type it in a terminal.')
    const { ended, left } = await leave.end(await leave.everywhere()), name = x => `${x.name} (${x.place})`
    if (left.length) throw new Problem(`The app didn’t end for ${list(left.map(name))}, so nothing was removed. End it with: kill -9 ${left.map(x => x.pid).join(' ')}  Then type canon remove again.`)
    if (ended.length) this.out(`The app was ended for ${list(ended.map(name))}.`)
    const had = leave.memories(), k = leave.kept()
    if (!k.list.length) { leave.forgetAll(); this.out('The app keeps nothing for itself on this computer.') } else {
      this.out(`For itself, the app keeps this in ${k.folder}, ${leave.room(k.size)} together:`, ...k.list.map(x => `  ${x.file}: ${x.what}, ${leave.room(x.size)}`))
      if (!(await yes('Delete it?'))) { this.out('Nothing was deleted. To take the app off all the same, type the command below. What is named above then stays.'); this.program(); return 1 }
      this.out(leave.forgetAll() ? 'It is deleted.' : `It is deleted. Something else is in ${k.folder}, and was left there.`)
    }
    if (had.length) this.out('', `${count(had.length, 'project has', 'projects have')} a folder .canon/ with what the app remembers of ${had.length === 1 ? 'it' : 'them'}: the answers, the earlier builds and what they cost.`, 'The descriptions, and what was built and is in use, stay in any case.')
    for (const p of had) if (await yes(`Delete .canon/ of ${p.name}, in ${p.place}, ${leave.room(p.size)}? Earlier builds go with it, also what the software had saved in them.`)) { fs.rmSync(path.join(p.folder, '.canon'), { recursive: true, force: true }); this.out(`It is deleted in ${p.place}.`) } else this.out(`It stays in ${p.place}.`)
    this.program(); return 0
  }
  program() { const u = leave.uninstall(); this.out('', ...(u.command ? ['Last, this takes away the program itself. Type:', `  ${u.command}`] : ['Last, the program itself is this folder. Delete it if you don’t need it:', `  ${u.folder}`])) }
  async guide() {
    const n = this.words[0]; if (n) { const c = canonPage(n); if (!c) throw new Problem(`Canon has no page “${n}”. Some that it has: process, process/large, process/checking, process/faults, process/messages, mechanics/pages, packs, app/command.`); this.out(c.text.trim()); this.print(c); return 0 }
    const read = f => fs.readFileSync(path.join(OWN, f), 'utf8'), steps = read('process.md').split('\n').filter(l => /^\d+\. /.test(l)).map(l => l.replace(/\]\([^)]*\)/g, '').replace(/\[/g, '')), first = read('canon.md').split('\n').find(l => l.trim() && !l.startsWith('#'))
    const t = [`Canon is ${first[0].toLowerCase()}${first.slice(1)} The description is a folder of text files, canon/, whose pages link to each other. An AI builds from it into made/, and another one tries every line.`, '', 'How to work with it:', ...steps, '', 'Faults go onto the pages and not into the code. Nobody mends what is in made/ by hand, because the next build replaces it. Find the line that the fault belongs to, and say there what should be so.', 'A person decides about money and about what nobody could tell. So ask before you add --yes, --trust or --replace, and don’t accept a line in somebody’s place.', '', 'How a page is written: a title, an opening paragraph, and lines that can be tried one by one. A line that links to another page opens into it. Change pages with any editor. A page says so when something is firm, which means exactly as written.', '', 'The commands:', HELP, '', 'Begin with: canon status --json. To read more: canon guide process/large, or any other page of Canon, such as process/checking, process/faults or mechanics/pages.'].join('\n')
    this.out(t); this.print({ text: t }); return 0
  }
}
const REPORTS = 'as the AI reports it. With a subscription it counts towards that, and isn’t charged.'
const COSTS = 'This costs money, or counts towards your subscription if you have one.'
const REPORTS_LONG = 'Amounts are what the AI reports. With a subscription they count towards that, and aren’t charged.'
const cost = n => typeof n === 'number' ? money(n) : 'not known'
const hasMore = dir => { try { return fs.readdirSync(dir).some(f => !/^notes\.(md|txt)$/i.test(f)) } catch { return false } }
const unknown = jobs => { const n = jobs.filter(j => j.worker !== null && j.cost === null && !['waiting', 'running'].includes(j.state)).length; return n && jobs.some(j => typeof j.cost === 'number') ? `, and ${n === 1 ? 'once' : n + ' times'} it isn’t known` : '' }
const tally = p => [[p.true, 'true'], [p.not_true, 'not true'], [p.cannot_tell, 'nobody could tell'], [p.accepted, 'accepted'], [p.untried, 'not tried']].filter(e => e[0]).map((e, i) => (i ? ', ' : ': ') + e[0] + ' ' + e[1]).join('')
const clock = iso => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
const ago = iso => { const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)); return s < 90 ? s + ' seconds' : Math.round(s / 60) + ' minutes' }
const yes = q => new Promise(ok => { const r = readline.createInterface({ input: process.stdin, output: process.stderr }); r.question(q + ' (y/n) ', a => { ok(/^y(es)?$/i.test(a.trim())); r.close() }); r.on('close', () => ok(false)) }) // the answer counts before the end, because closing is a no
function dayOf(t) {
  const x = t.trim().toLowerCase(), d = new Date(), week = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']; d.setHours(0, 0, 0, 0)
  if (x === 'today') return d; if (x === 'yesterday') { d.setDate(d.getDate() - 1); return d } if (week.includes(x)) { do d.setDate(d.getDate() - 1); while (d.getDay() !== week.indexOf(x)); return d }
  const v = /^\d{4}-\d{2}-\d{2}$/.test(x) ? new Date(x + 'T00:00:00') : new Date(t); if (isNaN(v)) throw new Wrong(`“${t}” isn’t a day. Write it like 2026-12-01, yesterday or Monday.`); return v
}
function show(address) { if (process.env.BROWSER === 'none' || inBrowser) return; const c = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'; try { const p = spawn(c, [address], { stdio: 'ignore', detached: true, shell: process.platform === 'win32' }); p.on('error', () => {}); p.unref() } catch { /* the address is printed */ } }
