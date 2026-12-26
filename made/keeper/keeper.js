// The Keeper: knows what lies in a project, and changes it. It starts no AI and asks nobody anything.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { load, overview, partNamed, inUse, answered, standing, lightOf, lineState, shared, changedSince } from './model.js'
import { Refusal, refuse, exists, readText, readJson, writeFile, toJson, Lock, Together, walk, lives } from './store.js'
import { sha, parse, changed, isPack } from './pages.js'
import { Folder, Repository, GitHub, Mapped } from './sources.js'
import { haveGit, address, git, scrub } from './git.js'
import { Shelf, CANON, ofProject } from './packs.js'
import { nextStep, happened } from './next.js'
import { holding, holds, foldersIn } from './folders.js'
import { versions, changes, ownLines } from './history.js'
import * as deeds from './deeds.js'
import * as work from './work.js'
import { since } from './since.js'
import { neighbours } from './parts.js'
import { review, compare } from './review.js'

const IGNORE = '# Written by the Canon app. This much goes into git, and nothing else from here.\n/*\n!/answers.json\n!/decided.json\n!/decide.json\n!/rounds.json\n!/light/\n!/builds/\n/builds/*/*\n!/builds/*/job.json\n!/builds/*/notes.md\n'
/** What earlier versions of the app wrote there. One that somebody has changed is theirs, and stays. */
const EARLIER = [IGNORE.replace('!/light/\n', '!/light/\n!/seen/\n')]
const NAMES = ['project', 'status', 'bench', 'decide', 'said', 'settings', 'jobs', 'job', 'rounds', 'versions', 'changes', 'packs', 'projects', 'folders', 'find', 'explained', 'review', 'compare']
const WORKS = ['offer', 'start', 'stop', 'open', 'close', 'share', 'visit', 'choose']
const hash = t => sha(t).slice(0, 10)

export async function keeper({ place = process.cwd(), branch, home = process.env.CANON_HOME || path.join(os.homedir(), '.canon-app'), shelf } = {}) {
  const k = new Keeper(path.resolve(home), shelf && path.resolve(shelf))
  await k.open(place, branch)
  const out = { ask: (n, i) => k.ask(n, i), do: (n, i) => k.do(n, i), news: f => k.news(f), end: () => k.end() }
  for (const n of ['begin', 'job', 'folder', 'goes', 'whole', 'keep', 'use', 'tried', 'lit', 'sorted', 'said', 'round', 'places', 'agreed', 'agree', 'data', 'file', 'since']) out[n] = (...a) => k.guard(async () => (n === 'since' ? since(k, await k.model(), ...a) : work[n](k, ...a)))
  return out
}

class Keeper {
  constructor(home, shelfAt) {
    this.home = home
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    try { fs.chmodSync(home, 0o700) } catch {}
    this.shelf = new Shelf(home, shelfAt)
    this.shelfAt = shelfAt
    this.homeLock = new Lock(path.join(home, 'lock'), 0o700)
    this.listeners = new Set()
    this.dirty = new Set()
    this.queue = Promise.resolve()
  }

  // ---- opening

  async open(place, branch) {
    const text = String(place)
    const full = path.resolve(text)
    if (exists(full)) {
      if (!fs.statSync(full).isDirectory()) refuse('bad_input', `${text} is a file.`, 'Give the folder that it is in.')
      if (branch) refuse('bad_input', `${text} is a folder, and is shown as it is there.`, 'A branch can only be given with the address of a repository.')
      this.root = fs.realpathSync(full)
      this.source = new Folder(this.root)
      this.lock = new Lock(path.join(this.root, '.canon', 'lock'))
    } else {
      const at = address(text)
      if (!at) refuse('not_found', /^[a-z]+:\/\//i.test(text) ? `${scrub(text)} can't be opened: only addresses that begin with https:// or git@ are taken.` : `There is no folder ${text}.`, 'Give a folder on this computer, or an address such as https://github.com/NAME/PROJECT.')
      this.at = at
      this.branch = branch
      this.source = await this.remote(at, branch)
      if (this.source.fetch) try { await this.source.fetch() } catch (e) {
        this.failed = Date.now()
        if (!this.source.has()) { if (at.address === CANON && this.shelfAt && !branch) this.source = Object.assign(new Mapped(this.shelfAt), { place: CANON, first: 'canon.md', problem: e }); else throw e }
      }
      this.fetched = Date.now()
      // What is remembered here about somebody else's project, such as an explanation.
      this.root = path.join(this.home, 'repositories', 'own-' + sha(at.address + ' ' + (branch ?? '')).slice(0, 16))
      this.lock = new Lock(path.join(this.root, '.canon', 'lock'), 0o700)
    }
    this.place = this.source.place
    this.looking = this.source.looking
    this.canon = path.join(this.root, '.canon')
    this.temp = path.join(this.canon, 'tmp')
    this.together = new Together(this.root, this.temp)
    if (exists(this.temp) && fs.readdirSync(this.temp).length && (!exists(this.lock.file) || this.lock.old())) await this.locked(async () => {})
    let m
    try { m = await this.model() } catch (e) { if (!(e instanceof Refusal)) throw e }   // said again whenever somebody asks
    if (m) {
      if (!this.looking) await this.notice(m).catch(() => {})
      // What an earlier version left: pictures that nothing refers to, and its .gitignore.
      if (!this.looking && (work.leftPictures(this, m).length || EARLIER.includes(readText(path.join(this.canon, '.gitignore'))))) await this.locked(async () => work.sweep(this, await this.model())).catch(() => {})
      await this.list(m).catch(() => {})
    }
    work.tidy(this)
    this.state = await this.signature().catch(() => ({}))
    this.watch()
  }

  async remote(at, branch) {
    if (await haveGit()) return new Repository(this.home, at, branch)
    if (GitHub.fits(at.address)) return new GitHub(this.home, at, branch)
    refuse('failed', `There is no git here, and without it only projects on GitHub can be fetched.`, 'Install git, or get the project in another way and open its folder.')
  }

  /** Puts the project on the person's list. */
  async list(m) {
    if (!(['described', 'unclear', 'software'].includes(m.kind) || m.loose.length) || exists(path.join(this.root, '.canon-worker'))) return
    this.isListed = true
    await this.personal('projects.json', this.start(), all => {
      const now = new Date().toISOString()
      let e = all.find(p => this.mine(p))
      if (!e) all.push(e = { name: '', place: this.place })
      e.name = this.name(m)
      if (this.branch) e.branch = this.branch
      e.opened = now
      if (!e.seen && m.kind === 'described') e.seen = this.sight(m, now)
      return all
    })
  }
  start() { return [{ name: 'Canon', place: CANON }] }
  mine(p) { return p.place === this.place && (p.branch ?? null) === (this.branch ?? null) }
  entry() { try { return readJson(path.join(this.home, 'projects.json'), this.start()).find(p => this.mine(p)) ?? null } catch { return null } }   // whoever asks for the list hears that it is damaged
  /** Canon's own project comes with the app, and nobody should take it for one of theirs. */
  listed(p) { return p.place === CANON ? 'Canon itself' : p.name }
  titled(m, place) { return (m.first && m.pages.get(m.first).title) || path.basename(place) }
  name(m) { return this.titled(m, this.place) }
  sight(m, when) { return { when, pages: Object.fromEntries([...m.pages].map(([id, p]) => [id, p.lines.map(l => hash(l.text)).join(' ')])) } }

  // ---- reading

  async model() {
    const m = await load(this.source, { first: this.looking || !this.source ? this.entry()?.first : undefined })
    this.madeAt = this.looking ? null : path.join(this.root, m.made)
    for (const j of m.jobs) if (j.in_use && !j.made_from) {
      const at = path.join(this.canon, 'builds', String(j.number), 'pages'), found = {}
      for (const p of walk(at).keys()) if (p.endsWith('.md')) found[p] = sha(fs.readFileSync(path.join(at, p)))
      Object.defineProperty(j, 'pages_at', { value: found, enumerable: false })
    }
    return m
  }
  packs(m) { return this.shelf.all(m) }

  /** What is new to the person: Map of page to { page: true, lines: Set of numbers }. */
  async fresh(m) {
    const seen = this.entry()?.seen, out = new Map()
    out.lines = 0
    if (!seen?.pages || m.kind !== 'described') return out
    const lately = new Map()
    for (const [id, p] of m.pages) {
      const old = seen.pages[id] === undefined ? null : new Set(seen.pages[id].split(' '))
      const lines = m.lineOf.get(id).filter(l => !old?.has(hash(l.text)))
      if (old === null || lines.length) lately.set(id, { page: old === null, lines })
    }
    if (!lately.size) return out
    const own = await ownLines(this.source, m).catch(() => null)
    for (const [id, f] of lately) {
      const mine = own?.get(id)
      const lines = mine ? f.lines.filter(l => !mine.has(l.text)) : f.lines
      if (!lines.length && (mine || !f.page)) continue
      out.set(id, { page: f.page, lines: new Set(lines.map(l => l.number)) })
      out.lines += lines.length || 1
    }
    return out
  }

  budget(m) {
    const b = readJson(path.join(this.home, 'places.json'), {})[this.key()]?.budget
    if (!b) return null
    const spent = m.jobs.filter(j => (j.started ?? '') >= b.since || j.state === 'waiting').reduce((a, j) => a + (typeof j.cost === 'number' ? j.cost : ['waiting', 'running'].includes(j.state) || j.worker ? j.dollars ?? 0 : 0), 0)
    return Math.max(0, Math.round((b.dollars - spent) * 100) / 100)
  }
  key() { return this.place + (this.branch ? '#' + this.branch : '') }
  build(n) { return path.join(this.canon, 'builds', String(n)) }
  hasMade(n) { return exists(path.join(this.build(n), 'made')) }
  /** The build that was in use before the one that is. */
  previous(m, part) {
    return m.jobs.filter(j => j.kind === 'build' && j.part === part && !j.in_use && j.was_in_use && this.hasMade(j.number)).sort((a, b) => (a.was_in_use < b.was_in_use ? 1 : -1))[0] ?? null
  }

  // ---- asking

  async guard(f) {
    try { return await f() } catch (e) {
      if (e instanceof Refusal) throw e
      const known = { EACCES: 'This person may not write there.', EPERM: 'This person may not write there.', EROFS: 'Nothing can be written there.', ENOSPC: 'The disk is full.' }[e.code]
      throw Object.defineProperty(new Refusal('failed', known ? `${known} (${e.path ?? e.message})` : `It didn't work: ${scrub(e.said ?? e.message)}`, known ? 'Nothing was changed. Mend that and try again.' : 'Try it again. If that doesn\'t help, tell whoever makes the app.'), 'cause', { value: e })
    }
  }

  ask(name, input = {}) {
    return this.guard(async () => {
      if (WORKS.includes(name)) refuse('bad_input', `"${name}" needs the app, which hands out work.`, 'Ask the part Work for it.')
      if (!NAMES.includes(name)) refuse('bad_input', `Nobody knows what "${name}" is.`, 'It can be one of these: ' + NAMES.join(', '))
      if (input === null || typeof input !== 'object') refuse('bad_input', 'What goes with a question is an object.', 'Leave it out if there is nothing to say.')
      return this['ask_' + name](input)
    })
  }

  pageOf(m, id) {
    const p = m.pages.get(id) ?? m.pages.get(id + '.md')
    if (!p) refuse('not_found', id ? `There is no page ${id}.` : 'It isn\'t said which page.', 'A page is named by its file, such as shop/prices.md.')
    return p
  }

  async ask_project() {
    const m = await this.model()
    const base = { name: this.name(m), first: m.first, pages: [], place: this.place, looking: m.looking, as_of: m.looking ? this.source.asOf ?? null : null, kind: m.kind }
    if (m.kind !== 'described') return { ...base, ...(m.kind === 'unclear' ? { choose: m.choose } : {}), ...(m.loose.length ? { loose: m.loose.map(({ file, title }) => ({ file, title })) } : {}) }
    if (m.own) base.own = true
    if (m.looking && this.source.problem) base.problem = this.source.problem.message
    const view = readJson(path.join(this.home, 'views.json'), {})[this.place]; if (view) base.view = view
    const o = overview(m), fresh = await this.fresh(m), open = deeds.openThings(m, o)
    const known = new Map(o.list.flatMap(s => s.lines).map(l => [l.page + ':' + l.number, l]))
    base.pages = m.order.map(id => {
      const p = m.pages.get(id), f = fresh.get(id), part = m.partOf.get(id), light = lightOf(m, id)
      const parent = m.parent.get(id)
      const lines = m.lineOf.get(id).map(l => {
        const a = known.get(id + ':' + l.number), s = a && lineState(a)
        const answer = a?.accepted ? 'true' : a?.answer === undefined ? undefined : { done: 'true', not_true: 'not_true', to_look_at: 'cannot_tell' }[s]
        const saw = a?.accepted ? `Accepted: ${a.accepted}${a.saw ? ' What was seen: ' + a.saw : ''}` : a?.saw
        return { number: l.number, row: l.row, text: l.text, firm: l.firm, ...(answer ? { answer } : {}), ...(answer && saw ? { saw } : {}), ...(f?.lines.has(l.number) ? { new: true } : {}) }
      })
      // Each thing that waits for the owner stands on one page, until it is answered. A line that isn't true has a sign of its own.
      const waits = open.filter(i => i.kind !== 'not_true' && (i.about?.map(a => a.page).find(p => m.pages.has(p)) ?? m.first) === id), asked = new Set(waits.map(i => i.asked).filter(Boolean))
      const questions = [...Object.values(m.decided).flat().filter(d => d.page === id && !d.answer && !asked.has(d.asked)).map(d => ({ text: d.asked, decided: d.decided })), ...waits.map(i => ({ text: i.text }))]
      const draft = m.looking ? null : readText(path.join(this.canon, 'drafts', id))
      return {
        id, title: p.title, parent, text: p.text, links: m.led(id).filter(t => m.parent.get(t) !== id && t !== parent), lines, questions,
        ...(f?.page ? { new: true } : {}), ...(light ? { light: { by: light.by, loose: light.loose, ...(light.red === undefined ? {} : { red: light.red }) } } : {}),
        state: o.pages.get(id) ?? null, part: part?.name ?? (m.whole && m.wholePages.includes(id) ? '*' : null), ...(draft !== null && draft !== p.text ? { draft } : {}),
      }
    })
    return base
  }

  async ask_status({ page } = {}) {
    const m = await this.model()
    const left = this.budget(m)
    const cost = jobs => { const paid = jobs.filter(j => typeof j.cost === 'number'); return paid.length ? Math.round(paid.reduce((a, j) => a + j.cost, 0) * 10000) / 10000 : null }
    const more = { cost: cost(m.jobs), ...(left === null ? {} : { left }), stays: !process.versions.webcontainer }
    if (m.kind !== 'described') return { first: m.first, next: nextStep(m, null), parts: [], working: [], decide: 0, ...more }
    const o = overview(m)
    if (page) page = this.pageOf(m, page).id
    const open = deeds.openThings(m, o)
    // Lines that aren't true wait for the owner if they are on the list. All others are clear, and only have to be built.
    const waits = new Set(m.decide.filter(i => ['open', 'later'].includes(i.state)).flatMap(i => (i.about ?? []).map(a => a.page + '\n' + a.line)))
    const needsBuild = s => !!s.use && (s.state === 'changed' || s.lines.some(l => lineState(l) === 'not_true' && (l.mend || !waits.has(l.page + '\n' + l.text))))
    // Which lines are others than when it was built. Whoever only wants to know how it stands doesn't wait for more than that.
    const others = new Map()
    for (const s of o.list) if (s.state === 'changed' && !s.part.whole && s.use?.worker) { const d = await since(this, m, s.part.name).catch(() => null); if (d && !d.adopt) others.set(s.part.name, d.rows.filter(r => !r.wrong)) }
    const changes = (part, l) => others.get(part)?.some(r => r.page === l.page && r.number === l.number)
    const there = await this.pictures(m, o.list.flatMap(s => s.lines).map(l => l.picture))
    const parts = o.list.map(s => {
      const n = f => s.lines.filter(f).length
      const old = l => !!l.stale && (l.answer !== undefined || !!l.accepted)
      const back = s.part.whole ? null : this.previous(m, s.part.name)
      const files = s.part.whole || m.looking || s.state === 'unknown' ? [] : work.foreign(this, m, s.part).map(f => s.part.at + '/' + f)
      return {
        name: s.part.name, page: s.part.page, state: s.state, why: s.why + (files.length ? ` Something was saved or changed in ${s.part.at}/, and the next build won't have it: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ' and more' : ''}. The pack Storage says how to keep such things outside.` : ''), lines: s.lines.map(({ row, check, ...l }) => (changes(s.part.name, l) ? { ...l, changed: true } : l)).map(l => (l.picture ? { ...l, picture: there.has(l.picture) ? 'seen/' + l.picture : undefined } : l)),
        // A line that a check tries again, because a neighbour is another one now, counts only as that, and nothing calls it true until then.
        // A line that nobody has tried is not tried, and not stale, whatever lies beside it.
        true: n(l => !old(l) && l.answer === true && !l.accepted), not_true: n(l => !old(l) && l.answer === false && !l.accepted), cannot_tell: n(l => !old(l) && l.answer === null && !l.accepted), accepted: n(l => !old(l) && l.accepted), stale: n(old),
        cost: cost(m.jobs.filter(j => j.part === s.part.name)), built: s.use ? s.use.ended ?? s.use.started ?? null : null, back: back ? back.ended ?? back.started ?? null : null,
        uses: s.part.whole ? [] : neighbours(m, s.part), ...(needsBuild(s) ? { again: true } : {}), ...(files.length ? { files } : {}), ...(s.tests ? { tests: s.tests } : {}), ...(s.replaced.length ? { replaced: s.replaced } : {}),
      }
    })
    return { first: m.first, next: nextStep(m, o, { page, fresh: await this.fresh(m), open, problem: this.source.problem, others }), parts, working: m.jobs.filter(j => ['waiting', 'running'].includes(j.state)), decide: open.length, ...more }
  }

  async ask_bench({ page }) {
    const m = await this.model(), p = this.pageOf(m, page)
    const numbers = new Map(m.lineOf.get(p.id).map(l => [l.text, l.number]))
    const file = f => (f ? 'light/' + f : f)
    const rounds = m.light.rounds.filter(r => Object.hasOwn(r.pages ?? {}, p.id)).map(r => ({
      ...r, things: r.things.filter(t => t.page === p.id).map(t => ({
        ...t, lines: (t.lines ?? []).map(l => numbers.get(l)).filter(Boolean),
        now: t.now ? { ...t.now, ...(t.now.picture ? { picture: file(t.now.picture) } : {}) } : null,
        sheets: t.sheets.map(s => ({ ...s, ...(s.picture ? { picture: file(s.picture) } : {}) })),
      })),
    }))
    return { name: p.title, lines: m.lineOf.get(p.id).map(l => ({ number: l.number, text: l.text })), rounds }
  }

  async ask_decide({ old } = {}) {
    const m = await this.model()
    if (m.kind !== 'described') return { happened: [], list: [], more: [], waits: [] }
    const o = overview(m), open = deeds.openThings(m, o), now = new Set(open.slice(0, 10))
    const list = [...[...now, ...m.decide.filter(i => i.state === 'later' && deeds.stands(m, o, i))].slice(0, 10), ...(old ? m.decide.filter(i => ['settled', 'dropped'].includes(i.state)) : [])]
    const there = await this.pictures(m, list.map(i => i.picture)), shown = i => (i.picture ? { ...i, picture: there.has(path.basename(i.picture)) ? path.basename(i.picture) : null } : i)
    // What builders decided and didn't fit among the ten is below the list as well, and not lost.
    // Only what a builder decided by itself, and nobody put to the owner, was decided for them. What still has answers to choose waits.
    const on = new Set(list), left = [...open.filter(i => !on.has(i)), ...deeds.decidedForThem(m, o)], own = i => i.kind === 'decided' && !i.job
    const more = left.filter(own), waits = left.filter(i => !own(i))
    return { happened: happened(m, o, this.entry()?.looked), list: list.map(shown), more: more.map(shown), waits: waits.map(shown) }
  }
  /** Which of these pictures are here. They stay on the computer on which they were taken, so in a clone, or in somebody else's project, most are missing and aren't named. */
  async pictures(m, names) {
    const all = [...new Set(names.filter(Boolean).map(n => path.basename(n)))]
    if (!m.looking) return new Set(all.filter(n => exists(path.join(this.canon, 'seen', n))))
    const here = await m.source.holds(all.map(n => '.canon/seen/' + n))
    return new Set(all.filter((n, i) => here[i]))
  }
  async ask_said() { return (await this.model()).said }
  async ask_rounds() { return (await this.model()).rounds }

  async ask_settings() {
    const own = readJson(path.join(this.home, 'settings.json'), {})
    this.claude ??= new Promise(done => execFile('claude', ['--version'], { timeout: 10000, env: { ...process.env, DISABLE_AUTOUPDATER: '1' } }, (e, out) => done(e ? null : /\d+\.\d+[\w.-]*/.exec(out)?.[0] ?? null)))
    return { workers: own.workers ?? null, messages: own.messages ?? false, found: await this.claude }
  }

  /** The jobs of this project, with those that were done here about somebody else's. */
  async jobs(m) {
    if (!m.looking) return m.jobs
    const own = work.ownJobs(this)
    return [...m.jobs, ...own].sort((a, b) => a.number - b.number)
  }
  async ask_jobs() { return (await this.jobs(await this.model())).slice(-100).reverse() }
  /** What was written about a job, in the project itself or, about somebody else's, by this app. */
  async beside(m, number) {
    const name = f => `.canon/builds/${number}/${f}`, names = ['answer.md', 'notes.md'].map(name).filter(p => m.index.has(p))
    const theirs = m.looking && names.length ? await m.source.many(names) : new Map()
    return f => theirs.get(name(f))?.toString('utf8') ?? readText(path.join(this.build(number), f))
  }
  async ask_job({ number }) {
    const m = await this.model(), job = (await this.jobs(m)).find(j => j.number === Number(number))
    if (!job) refuse('not_found', `There is no job with the number ${number}.`, 'The list of jobs has all numbers.')
    const at = this.build(job.number), there = await this.beside(m, job.number)
    return { job, message: readText(path.join(at, 'message.md')), answer: there('answer.md'), notes: there('notes.md'), files: work.written(this, job) }
  }
  async ask_explained() {
    const m = await this.model(), job = (await this.jobs(m)).findLast(j => j.kind === 'explain' && j.state === 'done')
    if (!job) return null
    const text = (await this.beside(m, job.number))('answer.md')
    return text ? { when: job.ended ?? job.started, text } : null
  }

  async ask_versions({ page }) {
    const m = await this.model()
    const list = await versions(this, m, String(page ?? ''))
    if (!list.length && !m.pages.has(page)) refuse('not_found', `There is no page ${page}, and there never was one that the app or git has seen.`, 'A page is named by its file, such as shop/prices.md.')
    return list
  }
  async ask_changes({ since, part } = {}) { const m = await this.model(); return changes(this, m, { since, part: part == null ? null : partNamed(m, part) }) }

  async ask_packs({ name } = {}) {
    const m = await this.model(), all = this.packs(m), own = ofProject(m)
    if (name !== undefined && !all.has(name)) refuse('not_found', `There is no pack called ${name}.`, 'These are there: ' + [...all.keys()].join(', '))
    deeds.refreshPacks(this, m)
    const parts = [...m.parts], elsewhere = name ? await this.others(name) : []
    return [...all.values()].filter(p => name === undefined || p.name === name).map(p => {
      const used = [...m.pages].filter(([id, g]) => id !== 'packs/' + p.name + '.md' && id !== 'packs.md' && deeds.names(id, g, p)).map(([id]) => id)
      const by = parts.filter(x => inUse(m, x.name)?.packs?.some(q => q.name === p.name))
      const origin = own.has(p.name) ? this.shelf.origin(m, p.name) : null, base = m.packBase[p.name]
      let newer = !!origin && origin.hash !== p.hash && origin.hash !== base?.hash, was = p.text
      if (!own.has(p.name)) { // made with it, and only on the shelf: a new version of the app can have brought another one
        const old = by.map(x => inUse(m, x.name)).find(j => j.made_from?.['packs/' + p.name + '.md'] && j.made_from['packs/' + p.name + '.md'] !== p.hash)
        if (old) { newer = true; was = null }
      }
      return {
        name: p.name, title: p.title, about: p.about, from: p.from ?? null, used_by: [...used, ...elsewhere], chosen: !used.length && by.length > 0, newer, made_with: p.made_with, text: p.text,
        ...(by.length ? { parts: by.map(x => x.name) } : {}), ...(newer && was !== null ? { different: changed(p.text, origin.text) } : {}),
      }
    })
  }
  /** The pages of the other projects on the list that name a pack. */
  async others(name) {
    const out = []
    for (const p of readJson(path.join(this.home, 'projects.json'), this.start())) if (!this.mine(p)) try {
      const m = await this.look(p)
      const pack = m && this.shelf.all(m).get(name)
      if (pack) for (const [id, g] of m.pages) if (!isPack(id) && id !== 'packs.md' && deeds.names(id, g, pack)) out.push(`${this.listed(p)}: ${id}`)
    } catch {}
    return out
  }
  /** Reads another project on the list, without fetching anything, or gives null. */
  async look(p) {
    let source
    if (path.isAbsolute(p.place)) { if (!exists(p.place)) return null; source = new Folder(p.place) }
    else { const at = address(p.place); if (!at) return null; source = await this.remote(at, p.branch).catch(() => null); if (!source?.has()) { if (p.place === CANON && this.shelfAt) source = Object.assign(new Mapped(this.shelfAt), { place: CANON, first: 'canon.md' }); else return null } }
    return load(source, { first: p.first })
  }

  async ask_projects() {
    const out = [], open = this.running()
    for (const p of readJson(path.join(this.home, 'projects.json'), this.start())) {
      const looking = !path.isAbsolute(p.place)
      let when = null, how = looking ? 'Not fetched yet' : 'The folder isn\'t there any more'
      try {
        const m = await this.look(p)
        if (m) {
          const times = [...m.index.values()].map(f => f.when).filter(Boolean)
          if (looking && m.source.log) when = (await m.source.log(['canon', '.canon'], { max: 1 }).catch(() => []))[0]?.when ?? m.source.asOf ?? null
          else if (times.length && !looking) when = new Date(times.reduce((a, b) => Math.max(a, b))).toISOString()
          how = m.kind === 'described' ? standsHow(m) : m.kind === 'unclear' ? 'Nobody has said which page is the first' : m.loose.length ? 'Its pages don\'t lie in canon/ yet' : 'No description yet'
        }
      } catch (e) { how = e.message }
      out.push({ name: this.listed(p), place: p.place, looking, when, how, ...(p.branch ? { branch: p.branch } : {}), ...(open.some(o => o.place === p.place && (o.branch ?? null) === (p.branch ?? null)) ? { open: true } : {}) })
    }
    return out
  }
  /** The projects that have an app of their own at the moment. */
  running() {
    const dir = path.join(this.home, 'running')
    let names = []
    try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')) } catch {}
    return names.map(n => { try { return readJson(path.join(dir, n), null) } catch { return null } }).filter(o => !!o?.address && lives(o.pid))
  }

  /** Projects that the app finds by itself: around where it was started, and around the person's home. The newest first. */
  async near() {
    if (this.found && Date.now() - this.found.when < 10000) return this.found.list
    const places = new Set()
    for (const from of [this.looking ? null : this.root, os.homedir()].filter(Boolean)) for (const p of holding(from, 2)) try { places.add(fs.realpathSync(p)) } catch {}
    places.delete(this.looking ? null : this.root)
    const list = []
    for (const at of [...places].slice(0, 60)) try {
      const m = await load(new Folder(at)), times = [...m.index].filter(([p]) => p.startsWith('canon/')).map(([, f]) => f.when)
      list.push({ name: this.titled(m, at), at, changed: times.length ? new Date(Math.max(...times)).toISOString() : null })
    } catch { list.push({ name: path.basename(at), at, changed: null }) }     // one with something damaged in it can still be opened
    list.sort((a, b) => ((a.changed ?? '') < (b.changed ?? '') ? 1 : -1))
    this.found = { when: Date.now(), list }
    return list
  }

  async ask_folders({ at } = {}) {
    if (at != null && typeof at !== 'string') refuse('bad_input', 'Where to look isn\'t a folder.', 'Give its path as text.')
    const here = path.resolve(at || os.homedir())
    let list
    try { list = foldersIn(here) } catch (e) { refuse(e.code === 'EACCES' ? 'failed' : 'not_found', e.code === 'EACCES' ? `This person may not look into ${here}.` : `There is no folder ${here}.`, 'Choose another one.') }
    const most = { left: 4000 }
    const folders = list.map(name => {
      const at = path.join(here, name), has = holds(at)
      return { name, has, ...(!has && holding(at, 2, most).length ? { leads: true } : {}) }
    }).sort((a, b) => b.has - a.has || !!b.leads - !!a.leads || a.name.localeCompare(b.name))
    return { at: here, up: path.dirname(here) === here ? null : path.dirname(here), has: holds(here), folders, near: await this.near() }
  }

  /** One snapshot of how the project stands, and two versions side by side, as Review says. Neither writes anything. */
  async ask_review() { return review(this) }
  async ask_compare({ from, to } = {}) { return compare(this, { from, to }) }

  async ask_find({ words } = {}) {
    const want = (Array.isArray(words) ? words : String(words ?? '').split(/\s+/)).map(w => String(w).toLowerCase()).filter(Boolean)
    if (!want.length) return []
    const m = await this.model(), out = []
    for (const id of m.order) for (const l of m.lineOf.get(id)) { const t = l.text.toLowerCase(); if (want.every(w => t.includes(w))) out.push({ page: id, line: l.number, text: l.text }) }
    return out
  }

  // ---- doing

  do(name, input = {}) {
    return this.guard(() => {
      if (WORKS.includes(name)) refuse('bad_input', `"${name}" needs the app, which hands out work.`, 'Ask the part Work for it.')
      if (!Object.hasOwn(deeds.all, name)) refuse('bad_input', `Nobody knows how to do "${name}".`, 'It can be one of these: ' + Object.keys(deeds.all).join(', '))
      if (input === null || typeof input !== 'object') refuse('bad_input', 'What goes with it is an object.', 'Leave it out if there is nothing to say.')
      if (this.looking && !['first', 'seen', 'looked', 'fetch', 'forget', 'settings', 'looks', 'budget', 'folder', 'copy'].includes(name)) this.onlyLooking()
      if (['fetch', 'settings', 'forget', 'folder', 'copy'].includes(name)) return this.inTurn(() => deeds.all[name](this, input))
      return this.locked(async () => deeds.all[name](this, input, await this.model()))
    })
  }
  onlyLooking() { refuse('looking', 'This project was opened by its address, so it is only for looking.', `To work on it, make a copy of your own: with "Make my own copy" in the window, or with \`canon copy --in ${this.place}\`.`) }

  /** One change after another, also among several programs. */
  inTurn(f) { const run = this.queue.then(f); this.queue = run.then(() => {}, () => {}); return run.finally(() => this.scan()) }
  locked(f) {
    return this.inTurn(async () => {
      const free = await this.lock.take()
      try {
        this.together.recover()
        const ignore = path.join(this.canon, '.gitignore')
        const there = this.looking ? null : readText(ignore)
        if (!this.looking && (there === null || EARLIER.includes(there))) writeFile(ignore, IGNORE, { temp: this.temp })
        if (!this.looking) { const m = await this.model().catch(() => null); if (m) await deeds.notice(this, m) }
        return await f()
      } finally { free() }
    })
  }
  commit(list) { this.together.commit(list) }
  /** What somebody changed with another program is kept as a version. */
  async notice(m) {
    if (m.kind !== 'described' && m.kind !== 'unclear') return
    if (!deeds.unseen(this, m).length) return
    await this.locked(async () => {})
  }
  async personal(file, empty, f) {
    const free = await this.homeLock.take()
    try { const at = path.join(this.home, file), v = f(readJson(at, empty)); writeFile(at, toJson(v), { mode: 0o600 }); return v } finally { free() }
  }

  // ---- news

  news(f) {
    if (typeof f !== 'function') refuse('bad_input', 'News are given to a function.', 'Call news(f).')
    const own = { f }
    this.listeners.add(own)
    return () => this.listeners.delete(own)
  }
  tell(names) {
    for (const n of names) this.dirty.add(n)
    if (!this.dirty.size || this.telling || this.ended) return
    const wait = Math.max(0, (this.told ?? 0) + 260 - Date.now())
    this.telling = setTimeout(() => {
      this.telling = null
      this.told = Date.now()
      const list = [...this.dirty]
      this.dirty.clear()
      for (const l of [...this.listeners]) try { l.f(list) } catch (e) { queueMicrotask(() => { throw e }) }
    }, wait)
    this.telling.unref?.()
  }
  /** The files that were built, as they are now. Where there are very many, it doesn't look at all of them each time. */
  built() {
    if (this.madeSeen && !this.madeWoken && Date.now() - this.madeSeen.when < this.madeSeen.took * 20) return this.madeSeen.sig
    this.madeWoken = false
    const from = Date.now(), sig = sha([...walk(this.madeAt, { skip: p => /(^|\/)(node_modules|\.git)$/.test(p) })].map(([p, f]) => p + f.sig).join())
    this.madeSeen = { sig, when: Date.now(), took: Date.now() - from }
    return sig
  }
  async signature() {
    const index = await this.source.index(), out = { canon: '', jobs: '' }
    for (const [p, f] of index) {
      const key = p.startsWith('canon/') ? 'canon' : p.startsWith('.canon/builds/') ? 'jobs' : p.replace(/^\.canon\/(light\/)?/, '')
      out[key] = (out[key] ?? '') + p + f.sig
    }
    if (this.looking) out.jobs += work.ownJobs(this).map(j => j.number + j.state).join()
    const stat = p => { try { const s = fs.statSync(p, { bigint: true }); return `${s.mtimeNs}.${s.size}` } catch { return '' } }
    for (const f of ['projects.json', 'settings.json', 'places.json']) out[f] = stat(path.join(this.home, f))
    if (this.madeAt) out.made = this.built()
    out.running = stat(path.join(this.home, 'running'))
    out.packs = stat(path.join(this.home, 'packs', 'from.json'))
    out.drafts = [...walk(path.join(this.canon, 'drafts'))].map(([p, f]) => p + f.sig).join()
    if (!this.looking) {
      if (this.gitAt === undefined) { this.gitAt = null; for (let d = this.root; ; d = path.dirname(d)) { if (exists(path.join(d, '.git'))) { this.gitAt = path.join(d, '.git'); break } if (d === path.dirname(d)) break } }
      if (this.gitAt) out.git = stat(path.join(this.gitAt, 'logs', 'HEAD')) + stat(path.join(this.gitAt, 'HEAD'))
    }
    return out
  }
  scan() {
    this.scanning ??= (async () => {
      await null
      try {
        const now = await this.signature(), was = this.state ?? {}, names = new Set()
        this.state = now
        const say = {
          canon: ['project', 'status', 'bench', 'decide', 'find', 'versions', 'changes', 'packs', 'projects', 'review', 'compare'], drafts: ['project'],
          made: ['changes', 'project', 'status', 'projects', 'review', 'compare'],
          jobs: ['project', 'status', 'jobs', 'job', 'decide', 'packs', 'changes', 'explained', 'projects', 'review', 'compare'], git: ['changes', 'versions', 'project', 'status', 'review', 'compare'],
          'answers.json': ['project', 'status', 'decide', 'projects', 'review', 'compare'], 'decided.json': ['project', 'decide', 'review', 'compare'], 'decide.json': ['decide', 'status', 'project', 'review', 'compare'], 'said.json': ['said', 'decide'], 'rounds.json': ['rounds', 'status'],
          'light.json': ['project', 'status', 'bench'], 'packs.json': ['packs'], 'uses.json': [], running: ['projects'], 'projects.json': ['projects', 'project', 'status', 'decide'], 'settings.json': ['settings'], 'places.json': ['status', 'review'], packs: ['packs'],
        }
        for (const key of new Set([...Object.keys(now), ...Object.keys(was)])) if (now[key] !== was[key]) for (const n of say[key] ?? []) names.add(n)
        if (names.size) this.tell(names)
        this.follow?.()
        if (now.canon !== was.canon && !this.looking && !this.ended) { const m = await this.model(); if (!this.isListed) await this.list(m); await deeds.noticeSoon(this, m) }
      } catch {} finally { this.scanning = null }
    })()
    return this.scanning
  }
  watch() {
    this.watchers = new Map()
    let soon
    const wake = () => { soon ??= setTimeout(() => { soon = null; if (!this.ended) this.scan() }, 60); soon.unref?.() }
    this.follow = () => {     // every folder by itself, because a file that is replaced can't be followed
      if (this.looking || this.ended) return
      const now = new Set([this.root, this.canon])
      const into = dir => { now.add(dir); try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules' && now.size < 2000) into(path.join(dir, e.name)) } catch {} }
      into(path.join(this.root, 'canon'))
      const read = now.size
      if (this.madeAt && exists(this.madeAt)) into(this.madeAt)
      this.madeDirs = new Set([...now].slice(read))
      for (const [dir, w] of this.watchers) if (!now.has(dir) || !exists(dir)) { w.close(); this.watchers.delete(dir) }
      for (const dir of now) if (!this.watchers.has(dir) && exists(dir)) try {
        const w = fs.watch(dir, { persistent: false }, () => { if (this.madeDirs?.has(dir) || dir === this.root) this.madeWoken = true; wake() })
        w.on('error', () => { w.close(); this.watchers.delete(dir) })
        this.watchers.set(dir, w)
      } catch {}
    }
    this.follow()
    // Not every disk tells of changes, so it also looks by itself.
    this.timer = setInterval(() => { if (!this.scanning) this.scan() }, 2000)
    this.timer.unref?.()
    if (this.looking) {
      // Every five minutes. After it has failed, only when somebody presses, or after an hour.
      this.fetching = setInterval(() => { if (this.listeners.size && (this.failed ? Date.now() - this.failed > 3600000 : Date.now() - this.fetched > 290000)) this.do('fetch').catch(() => {}) }, 20000)
      this.fetching.unref?.()
    }
  }
  async end() {
    this.ended = true
    clearInterval(this.timer); clearInterval(this.fetching); clearTimeout(this.telling)
    for (const w of this.watchers?.values() ?? []) w.close()
    this.listeners.clear()
    for (const dir of this.wholes ?? []) fs.rmSync(dir, { recursive: true, force: true })
    await this.queue
  }
}

function standsHow(m) {
  const o = overview(m), n = f => o.list.reduce((a, s) => a + s.lines.filter(f).length, 0)
  const busy = m.jobs.find(j => j.state === 'running')
  if (busy) return 'Work is going on'
  if (o.list.every(s => s.state === 'unknown')) return m.looking ? 'It isn\'t known what was built' : 'There already, and nobody has tried it yet'
  if (o.list.every(s => s.state === 'never_built')) return m.own ? 'Your own software, with a description' : 'Not built yet'
  const bad = n(l => lineState(l) === 'not_true'), open = n(l => lineState(l) === 'not_checked')
  if (bad) return bad === 1 ? 'One line isn\'t true' : `${bad} lines aren't true`
  const again = o.list.filter(s => s.state === 'changed').length
  if (again) return again === 1 ? 'One part has changed since it was built' : `${again} parts have changed since they were built`
  if (open) return open === 1 ? 'One line isn\'t checked' : `${open} lines aren't checked`
  return 'Everything is true'
}
