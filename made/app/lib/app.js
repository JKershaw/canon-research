// The app at work in one folder: building, checking, asking, and putting what was made in its place.
import fs from 'node:fs'
import path from 'node:path'
import { Problem, alive, copy, empty, files, inside, manifest, mine, readJson, sha, short, slashes, write, writeJson } from './store.js'
import { LIGHT, LIMITS, OWN, count, foreign, list, measure, money, sentence } from './project.js'
import * as pages from './pages.js'
import * as say from './messages.js'
import * as workers from './workers/index.js'
import { blobs, log } from './git.js'
import { loose, software } from './projects.js'

const now = () => new Date().toISOString()
const MOST = 60 // lines for one who checks
const LEADING = /^\s*(?:[-*]\s*)?\**start\**:\**\s*(.*?)\s*$/i, PACKS = /^\s*(?:[-*]\s*)?\**packs\**:\**\s*(.*?)\s*$/i
const unquote = s => s.replace(/^[`"“]+|[`"”]+$/g, '').trim()

export function notesIn(dir) { let l = []; try { l = fs.readdirSync(dir) } catch { /* nothing */ } const n = l.find(f => f === 'NOTES.md') || l.find(f => /^notes\.(md|txt)$/i.test(f)); return n ? path.join(dir, n) : null }
export function startLine(notes) { for (const l of String(notes || '').split('\n').slice(0, 12)) { const m = LEADING.exec(l); if (m) { const c = unquote(m[1]); return /^(nothing|none|-)?\.?$/i.test(c) ? '' : c } } return null }
export function packLine(notes) { for (const l of String(notes || '').split('\n').slice(0, 14)) { const m = PACKS.exec(l); if (m) return /^(none|nothing|-)?\.?$/i.test(unquote(m[1])) ? [] : m[1].replace(/\(.*?\)/g, '').split(/[,;]| and /).map(x => unquote(x.trim()).replace(/\.$/, '').replace(/^.*\/|\.md$/g, '').toLowerCase().replace(/\s+/g, '-')).filter(Boolean) } return [] }

export class App {
  constructor(project, { say = () => {} } = {}) {
    this.project = project; this.tell = say
    this.waiting = []; this.running = new Map(); this.software = new Map(); this.closed = false
  }
  load() { return this.state = this.project.load() }
  part(s, name) {
    const n = String(name).toLowerCase().trim(), all = s.parts || []
    const p = all.find(p => p.name.toLowerCase() === n) || all.find(p => [p.page.toLowerCase(), p.page.toLowerCase().replace(/\.md$/, ''), p.title.toLowerCase()].includes(n.replace(/^canon\//, '')))
    if (!p) throw new Problem(`There is no part called “${name}”. ${all.length === 1 ? 'There is only' : 'There are'} ${list(all.map(p => p.name))}.`)
    return p
  }
  ready(s = this.load()) {
    if (s.missing) throw new Problem('This project hasn’t been fetched yet.')
    const l = s.empty && !this.project.look ? loose(this.project.folder) : []
    if (l.length) throw new Problem(`There are pages here that aren’t in canon/ yet: ${some(l.map(x => x.id))}. If they are your description, type: canon --first ${l[0].id}  It copies them into canon/ and leaves the old ones where they are.`, { empty: true })
    if (s.empty) throw new Problem('There is no description here yet. Write one with: canon new "WHAT YOU WANT"', { empty: true })
    if (!s.first) throw new Problem(`${s.wrong ? `canon/canon.json names ${s.wrong} as the first page, and there is no such page. ` : ''}It isn’t clear which page is about the whole. Choose one with --first: ${s.choices.join(', ')}`, { choices: s.choices })
    return s
  }
  choose(first) {
    let s = this.load(); const named = s2 => [first, first + '.md', String(first).replace(/^canon\//, ''), path.posix.normalize(slashes(first))].find(x => s2.texts.has(x))
    if (s.empty && !this.project.look && loose(this.project.folder).some(x => [x.id, x.id.slice(0, -3)].includes(path.posix.normalize(slashes(first))))) { this.take(); s = this.load() } // somebody has said that these are the pages
    const id = named(s)
    if (!id) throw new Problem(`There is no page “${first}”. ${s.texts.size ? 'There are: ' + [...s.texts.keys()].slice(0, 30).join(', ') : 'There are no pages here yet.'}`)
    if (this.project.look) { const f = this.project.own('settings.json'); writeJson(f, { ...readJson(f, {}), first: id }) } else this.config(c => { c.first = id })
    return this.load()
  }
  config(change) { this.project.must(); const f = this.project.path('canon', 'canon.json'), c = readJson(f, {}); change(c); write(f, JSON.stringify(c, null, 2) + '\n') }
  take() { // pages that lie loose become the description. The old ones stay where they are.
    this.project.must(); const s = this.load(), dir = this.project.folder, l = loose(dir), done = []
    if (!s.empty) throw new Problem('There is a description here already, in canon/.'); if (!l.length) throw new Problem('There are no pages here any more.')
    const put = id => { const to = this.project.path(s.dir, id); if (!fs.existsSync(to)) { write(to, fs.readFileSync(path.join(dir, id))); done.push(id) } }
    for (const { id } of l) {
      put(id)
      for (const m of fs.readFileSync(path.join(dir, id), 'utf8').matchAll(/\]\(\s*<?([^)\s>]+\.(?:png|jpe?g|webp|gif|svg))>?/gi)) { const p = pages.resolve(id, m[1]); if (p && fs.existsSync(path.join(dir, p)) && fs.statSync(path.join(dir, p)).isFile()) put(p) } // the pictures that they show
    }
    this.project.prepare(); this.took = true; return done
  }
  begin(sentence_, title) { // a description out of one sentence
    this.project.must()
    const text = String(sentence_ || '').trim(), s = this.load()
    if (!text) throw new Problem('Say in a sentence what you would like to make.')
    if (!s.empty) throw new Problem('There is a description here already. Change it in canon/ instead, or make a new folder for something else.')
    const base = path.basename(this.project.folder).replace(/[-_]+/g, ' ').trim(), name = title || (/[\p{L}]/u.test(base) ? base[0].toUpperCase() + base.slice(1) : 'My project'), id = (pages.slug(name) || 'project') + '.md'
    if (software(this.project.folder).length && !loose(this.project.folder).length) { const f = this.project.own('settings.json'); writeJson(f, { ...readJson(f, {}), beside: true }) }
    write(this.project.path(s.dir, id), `# ${name}\n\n${text}\n`)
    this.project.prepare()
    return id
  }

  /* ---------- what would be done, and what somebody has to agree to ---------- */
  limits(s, o) {
    const l = { ...LIMITS }; for (const k of Object.keys(l)) if (typeof s.config.limits?.[k] === 'number' && s.config.limits[k] > 0) l[k] = s.config.limits[k]
    if (o.minutes) l.minutes = o.minutes
    if (o.kind === 'light') { l.dollars = Math.min(l.dollars, LIGHT.dollars); l.minutes = Math.min(l.minutes, o.minutes || LIGHT.minutes) }
    if (o.max && o.max < l.dollars) l.dollars = o.max
    l.at_once = Math.max(1, Math.floor(l.at_once)); return l
  }
  agreedTo(command) { const a = readJson(mine('agreed.json'), {}); return !!a[this.project.key]?.[short(command)] }
  agree(command) { const f = mine('agreed.json'), a = readJson(f, {}); (a[this.project.key] ||= {})[short(command)] = { command, when: now() }; writeJson(f, a, 0o600) }
  person() { return readJson(mine('settings.json'), {}).worker || null }
  plan(o) {
    if (workers.amWorker(this.project.folder)) throw new Problem('You are working for the Canon app, so you can’t start other workers. Do the work yourself.', { worker: true })
    const s = this.ready(), P = this.project, kind = o.kind
    if (kind !== 'explain') P.must()
    const l = this.limits(s, o), role = kind === 'build' ? 'build' : 'check'
    const w = workers.choose({ role, setting: s.config.workers?.[role], typed: o.worker, model: o.model, person: this.person(), look: P.look })
    const out = { kind, worker: w, dollars: l.dollars, minutes: l.minutes, at_once: l.at_once, max: o.max || null, items: [], left_out: [], notes: [], trust: [], replace: [], again: !!o.again }
    if (w.from === 'project' && w.kind === 'command' && !this.agreedTo(w.command)) out.trust.push(w.command)
    const last = f => { const j = s.jobs.filter(j => j.kind === kind && j.state === 'done' && j.worker !== null && f(j)).at(-1); return j ? { cost: j.cost ?? null, when: j.ended } : null }
    if (kind === 'build') {
      const named = (o.parts || []).map(n => this.part(s, n)), real = s.parts.filter(p => !p.whole)
      for (const p of named) if (p.whole) throw new Problem(`${p.name} is made of parts, and only those are built: ${list(real.map(p => p.name))}.`)
      const chosen = named.length ? [...new Set(named)] : real.filter(p => !p.old && ['never_built', 'changed'].includes(p.state))
      if (!named.length) out.left_out = real.filter(p => p.old || p.state === 'perhaps_changed').map(p => ({ part: p.name, why: p.old ? `${p.name} was there before the app, so it is checked and not built.` : p.why, old: p.old }))
      for (const p of chosen) {
        const f = foreign(P, p); out.items.push({ part: p.name, last: last(j => j.part === p.name) })
        if (f.length) out.replace.push({ part: p.name, folder: p.rel, files: f, saved: !!p.inUse && !p.old, storage: !p.named.includes('storage') })
      }
      out.first = !s.jobs.some(j => j.kind === 'build' && j.worker !== null)
    } else if (kind === 'check') {
      const named = (o.parts || []).map(n => this.part(s, n))
      const chosen = named.length ? [...new Set(named)] : s.parts.filter(p => there(p) && (p.untried || o.again))
      for (const p of chosen) {
        if (!there(p) && p.beside) throw new Problem(`What is checked is a second ${p.name}, built from these pages. Your own stays as it is. Build it first: canon build${s.single ? '' : ` "${p.name}"`}`)
        if (!there(p)) throw new Problem(`${p.name} isn’t built, so it can’t be checked. Build it first: canon build${s.single ? '' : ` "${p.name}"`}`)
        const lines = p.lines.filter(l => o.again || l.answer === undefined)
        if (lines.length) out.items.push({ part: p.name, lines: lines.length, goes: Math.ceil(lines.length / MOST), numbers: lines.map(l => l.number), last: last(j => j.part === p.name) })
      }
    } else if (kind === 'light') {
      const known = this.project.lights(s), all = s.order.filter(id => !id.startsWith('packs/'))
      const find = n => { const x = String(n).replace(/^canon\//, ''), id = [x, x + '.md'].find(k => s.pages.has(k)) || s.order.find(k => s.pages.get(k).title.toLowerCase() === x.toLowerCase()); if (!id) throw new Problem(`There is no page “${n}”. The pages are: ${s.order.slice(0, 40).join(', ')}.`); return id }
      const chosen = o.pages?.length ? [...new Set(o.pages.map(find))] : all.filter(id => { const k = known.find(k => k.page === id); return !k || k.old })
      for (let i = 0; i < chosen.length; i += LIGHT.pages) out.items.push({ pages: chosen.slice(i, i + LIGHT.pages), last: last(() => true) })
      const set = Array.isArray(s.config.workers?.others) ? s.config.workers.others.slice(0, 6) : []
      if (set.length === 1) throw new Problem('“others” in canon/canon.json has only one worker, and two are needed to compare them.')
      out.others = set.length && !o.worker && !P.look ? set.map(x => workers.choose({ role: 'others', setting: x })) : w.kind === 'claude' ? workers.CLAUDE_MODELS.slice(0, 2).flatMap(m => ['low', 'high'].map(effort => ({ ...w, model: m, effort }))) : Array.from({ length: 4 }, () => ({ ...w }))
      for (const x of out.others) { if (x.problem) out.worker = x; if (x.from === 'project' && x.kind === 'command' && !this.agreedTo(x.command) && !out.trust.includes(x.command)) out.trust.push(x.command) }
    } else out.items.push({ last: last(() => true) })
    out.most = Math.min(out.items.length * l.dollars, o.max || Infinity)
    return out
  }
  // What hasn't been agreed to yet, as [{ flag, text }].
  missing(plan, agreed = {}) {
    const out = []
    if (plan.items.length && !agreed.yes) out.push({ flag: '--yes', text: `It can cost up to ${money(plan.most)}.` })
    if (plan.trust.length && !agreed.trust) out.push({ flag: '--trust', text: `canon/canon.json of this folder names a command that has never run here: ${plan.trust.join(' and ')}` })
    if (plan.replace.length && !agreed.replace) out.push({ flag: '--replace', text: plan.replace.map(r => `In ${r.folder}/ there is something that the app didn’t put there, or that has changed since: ${some(r.files.map(f => f.file))}.`).join(' ') })
    return out
  }
  start(o, agreed = {}) {
    const plan = this.plan(o)
    if (plan.worker.problem) throw new Problem(plan.worker.problem, { no_worker: true })
    const miss = this.missing(plan, agreed)
    if (miss.length) throw new Problem(miss.map(m => m.text).join(' ') + ` Not agreed to yet: ${list(miss.map(m => m.flag))}.`, { missing: miss.map(m => m.flag), plan })
    if (this.closed) throw new Problem('The app is closing.')
    for (const c of plan.trust) this.agree(c)
    if (!this.project.look) this.project.prepare()
    if (o.kind === 'check') this.know()
    const s = this.state, batch = { max: o.max || Infinity, spent: 0, reserved: 0 }, jobs = []
    for (const i of plan.items) {
      // What is being done already is joined, so that nothing is paid for twice.
      const same = [...this.running.values(), ...this.waiting].find(r => r.job.kind === o.kind && (o.kind === 'explain' || (o.kind === 'light' ? JSON.stringify(r.job.pages) === JSON.stringify(i.pages) : r.job.part === i.part)))
      if (same) { jobs.push(same.job); continue }
      const p = i.part ? this.part(s, i.part) : null, r = { batch, plan, item: i, at_once: plan.at_once, worker: plan.worker, others: plan.others }
      if (o.kind === 'build') { r.foreign = foreign(this.project, p); if (!p.inUse && r.foreign.length) r.before = this.number() }
      const job = { number: this.number(), kind: o.kind, part: i.part || null, worker: workers.nameOf(plan.worker), model: plan.worker.model || null, started: now(), ended: null, state: 'waiting', why: '', cost: null, dollars: plan.dollars, minutes: plan.minutes, in_use: false, made_from: {}, packs: [], ...(i.pages ? { pages: i.pages } : {}) }
      r.job = job; r.done = new Promise(ok => { r.finish = ok }); this.keep(job); this.waiting.push(r); jobs.push(job)
    }
    this.pump()
    return jobs
  }
  // Software that was there before the app gets a number when it is checked, so that the answers belong to something. The app
  // didn't put its files there, so files.json is empty, and nobody knows from which pages it was made.
  know() {
    const l = this.state.parts.filter(p => !p.whole && p.before); if (!l.length) return
    for (const p of l) { const n = this.number(); writeJson(this.dir(n, 'files.json'), {}); writeJson(this.dir(n, 'job.json'), wasThere(n, p.name, { in_use: true })) }
    this.load()
  }
  dir(n, ...more) { return path.join(this.project.look ? this.project.own('builds') : this.project.known('builds'), String(n), ...more) }
  keep(job) { writeJson(this.dir(job.number, 'job.json'), job); this.version = (this.version || 0) + 1 }
  number() { // never used twice
    const at = path.dirname(this.dir(1)); fs.mkdirSync(at, { recursive: true })
    let n = Math.max(0, ...fs.readdirSync(at).filter(x => /^\d+$/.test(x)).map(Number), ...(this.state?.jobs || []).map(j => j.number), ...Object.values(this.state?.answers || {}).flat().map(a => Math.max(a?.build || 0, a?.check || 0))) + 1
    for (;; n++) try { fs.mkdirSync(path.join(at, String(n))); return n } catch (e) { if (e.code !== 'EEXIST') throw new Problem(`Nothing can be written in ${at}: ${e.message}`) }
  }
  pump() {
    for (const r of [...this.waiting]) {
      if (this.running.size >= r.at_once) break
      const b = r.batch
      if (b.spent + b.reserved + r.job.dollars > b.max + 1e-9) { if (b.reserved > 0) continue; this.waiting.splice(this.waiting.indexOf(r), 1); this.finish(r, 'stopped', `Of the ${money(b.max)} that this may cost together, ${money(Math.max(0, b.max - b.spent))} are left, and its limit is ${money(r.job.dollars)}. Start it again with more.`); continue }
      this.waiting.splice(this.waiting.indexOf(r), 1); b.reserved += r.job.dollars; this.running.set(r.job.number, r)
      r.job.state = 'running'; r.job.started = now(); this.keep(r.job)
      this.work(r).catch(e => { if (!r.over) this.finish(r, 'failed', e instanceof Problem ? e.message : 'The app itself made a mistake: ' + e.message); if (!(e instanceof Problem)) console.error(e) }).finally(() => {
        b.reserved -= r.job.dollars; b.spent += r.job.cost ?? r.job.dollars; this.running.delete(r.job.number); r.finish(r.job); if (!this.closed) this.pump()
      })
    }
  }
  finish(r, state, why, more = {}) { Object.assign(r.job, { state, why: why || '', ended: now() }, more); r.over = true; this.keep(r.job); this.tell(r.job); if (!this.running.has(r.job.number)) r.finish?.(r.job) }
  async stop(numbers) {
    const want = r => !numbers || numbers.includes(r.job.number), w = this.waiting.filter(want), l = [...this.running.values()].filter(want)
    this.waiting = this.waiting.filter(r => !want(r)); for (const r of w) this.finish(r, 'stopped', this.closed ? 'The app was closed before it began.' : 'It was stopped before it began.')
    await Promise.all(l.map(r => { r.stopping = true; return Promise.all([...(r.hands || [])].map(h => h.stop())).then(() => r.done) }))
    return [...w, ...l].map(r => r.job)
  }
  async close() { this.closed = true; await this.stop(); await Promise.all([...this.software.values()].map(x => x.stop())) }
  progress() { return [...[...this.running.values()].map(r => { const looks = [...(r.hands || [])].map(h => h.look()), last = looks.map(l => l.last).filter(Boolean).sort().at(-1) || null; return { ...r.job, files: looks.reduce((t, l) => t + l.files, 0), names: looks.flatMap(l => l.names).slice(0, 8), last, spent: r.spent ?? null, answered: r.answered ?? null, lines: r.item.lines ?? null } }), ...this.waiting.map(r => ({ ...r.job }))] }

  /* ---------- a folder for a worker, and its work ---------- */
  room(r, name = '') { // a new folder somewhere else on the computer
    const at = mine('work', `${this.project.key}-${r.job.number}${name ? '-' + name : ''}`)
    fs.rmSync(at, { recursive: true, force: true }); fs.mkdirSync(path.join(at, 'folder'), { recursive: true }); fs.mkdirSync(path.join(at, 'tmp')); fs.writeFileSync(path.join(at, '.canon-worker'), 'This folder belongs to a worker of the Canon app.\n')
    return { at, folder: path.join(at, 'folder'), tmp: path.join(at, 'tmp') }
  }
  pagesInto(dir) { // the description as it is now, with its pictures, but without canon.json
    const s = this.state, src = s.src
    for (const [p, b] of src.many(src.list(s.dir))) { const id = p.slice(s.dir.length + 1); if (id === 'canon.json') continue; const f = path.join(dir, id); if (!inside(dir, f)) continue; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b) }
  }
  keepPages(n) { for (const [id, b] of this.state.bytes) { const f = this.dir(n, 'pages', id); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b) } }
  shelfInto(dir) {
    const s = this.state, shelf = this.project.shelf(s), code = []; fs.mkdirSync(dir, { recursive: true })
    for (const k of shelf.values()) { fs.writeFileSync(path.join(dir, k.name + '.md'), k.bytes); const extra = k.root && path.join(k.root, 'packs', k.name); if (extra && fs.existsSync(extra)) { copy(extra, path.join(dir, k.name)); if (files(extra).some(f => !/\.(md|jpg|png|webp)$/.test(f))) code.push(`shelf/${k.name}/`) } }
    fs.writeFileSync(path.join(dir, 'packs.md'), shelfList(shelf, s))
    return code
  }
  async hand(r, worker, room, message, { dollars, minutes }) {
    const env = { ...process.env, TMPDIR: room.tmp }, mark = path.basename(room.at)
    const h = workers.kindOf(worker).start({ ...worker, folder: room.folder, message, dollars, minutes, env, mark })
    ;(r.hands ||= new Set()).add(h); if (r.stopping) h.stop()
    const res = await h.done; r.hands.delete(h)
    if (res.failed) res.why = workers.kindOf(worker).explain(sentence(res.why)) || res.why
    return res
  }
  clear(room) { try { fs.rmSync(room.at, { recursive: true, force: true, maxRetries: 3 }) } catch { /* later */ } }
  async work(r) { this.load(); return this[r.job.kind + 'It'](r) }

  /* ---------- building ---------- */
  async buildIt(r) {
    const s = this.state, P = this.project, job = r.job, p = this.part(s, job.part), room = this.room(r), made = path.join(room.folder, 'made')
    this.pagesInto(path.join(room.folder, 'canon')); const code = this.shelfInto(path.join(room.folder, 'shelf')); fs.mkdirSync(made); this.keepPages(job.number)
    const leads = new Set(p.pages.flatMap(id => s.pages.get(id).leads.map(to => s.owner.get(to)))), finished = s.parts.filter(q => q !== p && !q.whole && leads.has(q) && q.there)
    fs.mkdirSync(path.join(room.folder, 'parts')); for (const q of finished) copy(P.path(q.rel), path.join(room.folder, 'parts', q.name), q.skip)
    job.made_from = {}; for (const id of new Set([...p.pages, s.first, ...(s.meet ? [s.meet] : [])])) job.made_from[id] = sha(s.bytes.get(id))
    const shelf = P.shelf(s), use = (name, chosen) => { const k = shelf.get(name); if (k && !job.packs.some(x => x.name === name)) { job.packs.push({ name, chosen }); job.made_from['packs/' + name + '.md'] = sha(k.bytes) } }
    job.packs = []; for (const n of p.named) use(n, false)
    const message = say.build({ part: p.name, page: p.page, first: s.first, single: s.single, meet: s.meet, others: s.parts.filter(q => q !== p && !q.whole).map(q => q.name), finished: finished.map(q => q.name), code, dollars: job.dollars, minutes: job.minutes })
    write(this.dir(job.number, 'message.md'), message); this.keep(job)
    const res = await this.hand(r, r.worker, room, message, job)
    job.cost = res.cost
    this.gather(job, made, res.answer)
    const notes = notesIn(made), text = notes ? fs.readFileSync(notes, 'utf8') : ''
    for (const n of packLine(text)) use(n, true)
    const something = files(made).some(f => path.join(made, f) !== notes)
    this.clear(room)
    if (res.ended !== 'itself') return this.finish(r, res.ended === 'stopped' ? 'stopped' : 'cut_off', res.ended === 'stopped' ? (this.closed ? 'The app was closed.' : 'It was stopped.') : `The time was up after ${job.minutes} minutes. What there was is kept, and isn’t in use.`)
    if (res.failed) return this.finish(r, 'failed', res.why)
    if (!something) return this.finish(r, 'failed', 'It left nothing in the folder' + (res.answer ? `. It said: “${res.answer.slice(0, 300)}”` : ' and said nothing.'))
    // Between the question and now, somebody may have saved something there.
    const t = this.load(), q = t.parts.find(x => x.name === p.name && !x.whole), fresh = q ? foreign(P, q).filter(f => !r.foreign.some(g => g.file === f.file && g.mark === f.mark)) : [{ file: 'canon.json' }]
    if (!q || fresh.length) { this.prune(job); return this.finish(r, 'done', q ? `It is finished, but not in use, because something in ${q.rel}/ has changed in the meantime: ${some(fresh.map(f => f.file))}. To use it, type: canon use "${p.name}" ${job.number}` : 'It is finished, but the part isn’t in canon.json any more.') }
    await this.quit(p.name)
    r.job.state = 'done'; this.place(q, job, r.before)
    this.finish(r, 'done', '', { in_use: true }); this.load(); this.prune(job)
  }
  gather(job, made, answer) { // what was made is safe here before anything else happens
    write(this.dir(job.number, 'answer.md'), answer + '\n')
    if (!fs.existsSync(made)) return
    const to = this.dir(job.number, 'made'); fs.rmSync(to, { recursive: true, force: true }); copy(made, to)
    writeJson(this.dir(job.number, 'files.json'), manifest(to))
    const n = notesIn(made); if (n) fs.copyFileSync(n, this.dir(job.number, 'notes.md'))
  }
  place(p, job, before) { // puts a build in its place, and keeps what was there with everything in it
    const P = this.project, target = P.path(p.rel), there = !empty(target, p.skip)
    let old = p.inUse?.number ?? null
    if (there && old === null) { old = before || this.number(); writeJson(this.dir(old, 'files.json'), {}); writeJson(this.dir(old, 'job.json'), wasThere(old, p.name)) }
    const stage = P.known('swap', 'new'); fs.rmSync(P.known('swap'), { recursive: true, force: true }); copy(this.dir(job.number, 'made'), stage)
    writeJson(P.known('swap.json'), { part: p.name, rel: p.rel, skip: p.skip, number: job.number, old: there ? old : null, off: old })
    this.swap()
  }
  swap() { // can be taken up again after the computer went off in the middle of it
    const P = this.project, f = P.known('swap.json'), j = readJson(f, null); if (!j) return
    const target = P.path(j.rel), stage = P.known('swap', 'new'), aside = j.skip.map((x, i) => [path.join(target, x), P.known('swap', 'inner' + i), x])
    if (j.old !== null && !j.kept) { const to = this.dir(j.old, 'made'), tmp = to + '.new'; fs.rmSync(tmp, { recursive: true, force: true }); copy(target, tmp, j.skip); fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(tmp, to) }
    j.kept = true; writeJson(f, j)
    if (fs.existsSync(stage)) {
      for (const [a, b] of aside) if (fs.existsSync(a) && !fs.existsSync(b)) fs.renameSync(a, b)
      fs.rmSync(target, { recursive: true, force: true }); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.renameSync(stage, target)
    }
    for (const [a, b] of aside) if (fs.existsSync(b)) { fs.rmSync(a, { recursive: true, force: true }); fs.mkdirSync(path.dirname(a), { recursive: true }); fs.renameSync(b, a) }
    for (const n of new Set([j.off, j.number])) if (n !== null) { const g = this.dir(n, 'job.json'), job = readJson(g, null); if (job) writeJson(g, { ...job, in_use: n === j.number }) }
    fs.rmSync(f, { force: true }); fs.rmSync(P.known('swap'), { recursive: true, force: true })
  }
  prune(job) { // the last five that were finished keep what was made
    const s = this.load(), all = s.jobs.filter(j => j.kind === 'build' && j.part === job.part), done = all.filter(j => j.state === 'done').slice(-5), oldest = done.length === 5 ? done[0].number : 0
    for (const j of all) {
      const dir = this.dir(j.number, 'made'); if (j.in_use || done.includes(j) || !fs.existsSync(dir) || j.number > oldest || ['running', 'waiting'].includes(j.state)) continue
      const was = readJson(this.dir(j.number, 'files.json'), null), there = manifest(dir)
      if (!was || Object.entries(there).some(([f, h]) => was[f] !== h)) continue // something was saved in it
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  earlier(p, number) {
    const has = j => fs.existsSync(this.dir(j.number, 'made')) && files(this.dir(j.number, 'made')).length
    if (p.whole) throw new Problem(`${p.name} is made of parts. Say which part should be put back.`)
    if (number !== undefined) {
      const j = p.builds.find(j => j.number === number)
      if (!j) throw new Problem(`${p.name} has no build number ${number}. ${p.builds.length ? 'It has ' + list(p.builds.filter(has).map(j => String(j.number))) + '.' : 'It was never built.'}`)
      if (['running', 'waiting'].includes(j.state)) throw new Problem(`Build ${number} isn’t finished yet.`)
      if (j.in_use && !p.gone) throw new Problem(`Build ${number} of ${p.name} is in use already.`)
      if (!has(j)) throw new Problem(`Nothing is left of build ${number}. Only the last five are kept, and those in which something was saved.`)
      return j
    }
    const l = p.builds.filter(j => j.state === 'done' && !j.in_use && has(j)), n = p.inUse?.number ?? Infinity
    const j = l.filter(j => j.number < n).at(-1) || l.filter(j => j.worker === null).at(-1)
    if (!j) throw new Problem(`There is no earlier build of ${p.name}.`); return j
  }
  async use(name, number, agreed = {}) {
    this.project.must(); const s = this.ready(), p = this.part(s, name), job = this.earlier(p, number), f = foreign(this.project, p)
    if ([...this.running.values()].some(r => r.job.kind === 'build' && r.job.part === p.name && r.placing)) throw new Problem('It is just being replaced. Try again in a moment.')
    if (f.length && !agreed.replace) throw new Problem(`In ${p.rel}/ there is something that the app didn’t put there, or that has changed since: ${some(f.map(x => x.file))}. It will be kept with ${p.inUse ? 'build ' + p.inUse.number : 'the earlier builds'}. Not agreed to yet: --replace.`, { missing: ['--replace'], files: f.map(x => x.file) })
    this.project.prepare(); await this.quit(p.name)
    this.place(p, job); this.load()
    return { part: p.name, number: job.number, kept: p.inUse?.number ?? null }
  }
  async quit(name) { const x = this.software.get(name); if (x) { await x.stop(); this.software.delete(name) } }

  /* ---------- checking ---------- */
  async checkIt(r) {
    const s = this.state, P = this.project, job = r.job, p = this.part(s, job.part), build = p.whole ? p.number : p.inUse?.number
    if (!build) throw new Problem('It isn’t built any more.')
    const todo = p.lines.filter(l => r.item.numbers.includes(l.number)), goes = [], asked = [], said = []
    for (let i = 0; i < todo.length; i += MOST) goes.push(todo.slice(i, i + MOST))
    this.keepPages(job.number); r.answered = 0; let known = 0, unknown = 0, lost = null
    job.made_from = {}; for (const id of p.pages) job.made_from[id] = sha(s.bytes.get(id))
    const began = Date.now(), notes = p.inUse ? readText(this.dir(p.inUse.number, 'notes.md')) || readText(notesIn(P.path(p.rel))) : '', how = startLine(notes)
    for (const [i, lines] of goes.entries()) {
      const left = goes.length - i, dollars = cents((job.dollars - known - unknown) / left), minutes = Math.max(.05, (job.minutes - (Date.now() - began) / 60000) / left)
      const room = this.room(r, goes.length > 1 ? String(i + 1) : ''), made = path.join(room.folder, 'made'), tries = path.join(room.folder, 'tries')
      this.pagesInto(path.join(room.folder, 'canon')); if (fs.existsSync(P.path(s.places.made))) copy(P.path(s.places.made), made); else fs.mkdirSync(made); fs.mkdirSync(tries)
      for (const f of files(made)) if (/(^|\/)NOTES\.md$/i.test(f) && s.parts.some(q => !q.whole && !q.old && f === (q.folder ? q.folder + '/' : '') + path.basename(f))) fs.rmSync(path.join(made, f)) // only what a builder wrote
      const message = say.check({ part: p.name, page: p.page, whole: p.whole, how: this.how(s, p, how), lines, dollars, minutes: goes.length > 1 ? Math.round(minutes * 10) / 10 : job.minutes })
      asked.push(message); write(this.dir(job.number, 'message.md'), asked.join('\n\n---\n\n'))
      const got = new Set(), take = () => { // what has been found so far is kept at once
        const fresh = []; for (const l of readText(path.join(tries, 'answers.jsonl')).split('\n')) { let a; try { a = JSON.parse(l) } catch { continue } const n = Number(a?.line), line = lines.find(x => x.number === n); if (!line || !(a.answer === true || a.answer === false || a.answer === null)) continue; const k = JSON.stringify([n, a.answer, a.saw]); if (got.has(k)) continue; got.add(k); fresh.push({ page: line.page, line: line.line, answer: a.answer, saw: typeof a.saw === 'string' ? a.saw : '', build, check: job.number }) }
        if (fresh.length) { this.answered(p.name, fresh); r.seen ||= new Set(); for (const a of fresh) r.seen.add(a.page + '\n' + a.line); r.answered = r.seen.size; this.version = (this.version || 0) + 1 }
      }
      const timer = setInterval(() => { try { take() } catch { /* at the end again */ } }, 1500)
      const res = await this.hand(r, r.worker, room, message, { dollars, minutes }).finally(() => clearInterval(timer)); take()
      said.push(res.answer); write(this.dir(job.number, 'answer.md'), said.join('\n\n---\n\n') + '\n')
      if (res.cost === null) unknown += dollars; else known += res.cost
      r.spent = known || null; job.cost = unknown ? null : Math.round(known * 1e6) / 1e6; this.clear(room)
      if (res.ended !== 'itself' || res.failed || r.stopping) { lost = res; break }
      if (!got.size) { lost = { failed: true, why: 'It wrote down no answers.' + (res.answer ? ` It said: “${res.answer.slice(0, 300)}”` : '') }; break }
    }
    const n = r.answered, kept = n ? ` ${count(n, 'answer that it had found is', 'answers that it had found are')} kept.` : ''
    if (r.stopping || lost?.ended === 'stopped') return this.finish(r, 'stopped', (this.closed ? 'The app was closed.' : 'It was stopped.') + kept)
    if (lost?.ended === 'time') return this.finish(r, 'cut_off', `The time was up after ${job.minutes} minutes.` + kept)
    if (lost) return this.finish(r, 'failed', sentence(lost.why) + kept)
    this.finish(r, 'done', n < todo.length ? `${count(todo.length - n, 'line was', 'lines were')} left out by the one who checked.` : '')
  }
  how(s, p, own) {
    const one = (h, dir) => h ? (/\.html?$/i.test(h) && !/\s/.test(h) ? `it is a web page. Open ${dir}/${h}, through a small web server` : `in ${dir}/, type: ${h}`) : null
    if (!p.whole) return one(own, 'made' + (p.folder ? '/' + p.folder : '')) || 'nobody wrote it down, so find out from the files'
    const l = s.parts.filter(q => !q.whole && q.inUse).map(q => { const h = startLine(readText(this.dir(q.inUse.number, 'notes.md'))); return h ? `${q.name}: ${one(h, 'made/' + q.folder)}` : null }).filter(Boolean)
    return l.length ? l.join('; ') : 'nobody wrote it down, so find out from the files'
  }
  answered(name, fresh) {
    const f = this.project.known('answers.json'), all = readJson(f, {}), l = all[name] ||= []
    for (const a of fresh) { const i = l.findIndex(b => b.page === a.page && b.line === a.line && b.build === a.build); if (i < 0) l.push(a); else { if (l[i].accepted && a.answer !== true) a.accepted = l[i].accepted; l[i] = a } }
    writeJson(f, all)
  }
  accept(name, number, why) {
    this.project.must(); const s = this.ready(), p = this.part(s, name), l = p.lines.find(l => l.number === number), reason = String(why || '').trim()
    if (!l) throw new Problem(`${p.name} has no line ${number}. Its lines go from 1 to ${p.lines.length}, and “canon status” shows them.`)
    if (!reason) throw new Problem('Say why this line is fine as it is, so that others can read it later.')
    if (l.answer === undefined) throw new Problem(`Nobody has tried line ${number} of ${p.name} yet, so there is nothing to accept. Have it checked first: canon check "${p.name}"`)
    this.answered(p.name, []); const f = this.project.known('answers.json'), all = readJson(f, {}), build = p.whole ? p.number : p.inUse.number
    const a = all[p.name].filter(a => a.page === l.page && a.line === l.line && a.build === build).at(-1); a.accepted = reason; writeJson(f, all); this.version = (this.version || 0) + 1
    return { part: p.name, ...l, accepted: reason }
  }

  /* ---------- the light ---------- */
  async lightIt(r) {
    const s = this.state, P = this.project, job = r.job, todo = job.pages.filter(id => s.pages.has(id)), began = Date.now(); this.keepPages(job.number); for (const id of todo) job.made_from[id] = sha(s.bytes.get(id))
    const about = [...new Set(todo.map(id => s.owner.get(id)).filter(Boolean))], built = about.some(there)
    let known = 0, unknown = false, spent = 0; const asked = [], said = []
    const step = async (worker, room, message, share) => {
      const dollars = cents(Math.max(.01, share)), left = Math.max(.05, job.minutes - (Date.now() - began) / 60000)
      asked.push(message); write(this.dir(job.number, 'message.md'), asked.join('\n\n---\n\n'))
      const res = await this.hand(r, worker, room, message, { dollars, minutes: left })
      said.push(res.answer); write(this.dir(job.number, 'answer.md'), said.join('\n\n---\n\n') + '\n')
      if (res.cost === null) { unknown = true; spent += dollars } else { known += res.cost; spent += res.cost }
      job.cost = unknown ? null : Math.round(known * 1e6) / 1e6; r.spent = known || null
      return res
    }
    const stopped = res => { if (r.stopping || res?.ended === 'stopped') { this.finish(r, 'stopped', this.closed ? 'The app was closed.' : 'It was stopped.'); return true } if (res?.ended === 'time') { this.finish(r, 'cut_off', `The time was up after ${job.minutes} minutes.`); return true } return false }
    const out = (room, name, res) => { const t = readText(path.join(room.folder, 'tries', name)); for (const x of [t, res.answer, (/```(?:json)?\n([\s\S]*?)```/.exec(res.answer || '') || [])[1]]) { try { const v = JSON.parse(x); if (Array.isArray(v)) return v } catch { /* the next */ } } return null }
    // 1. The reader chooses the things, and finds out how it really is.
    const room = this.room(r, 'reader'); this.pagesInto(path.join(room.folder, 'canon')); fs.mkdirSync(path.join(room.folder, 'tries')); if (built) copy(P.path(s.places.made), path.join(room.folder, 'made'))
    const old = s.light.rounds.flatMap(x => x.things).filter(t => todo.includes(t.page)), latest = [...new Map(old.map(t => [t.page + t.id, { id: t.id, page: t.page, kind: t.kind, name: t.name, ask: t.ask }])).values()]
    if (latest.length) fs.writeFileSync(path.join(room.folder, 'old.json'), JSON.stringify(latest, null, 1))
    const how = built && about.map(p => this.how(s, p, startLine(readText(p.inUse ? this.dir(p.inUse.number, 'notes.md') : null))))
    const a = await step(r.worker, room, say.reader({ name: s.name, pages: todo, built: built && (list([...new Set(how)]) || true), old: latest, dollars: cents(job.dollars * .4), minutes: job.minutes }), job.dollars * .4)
    if (stopped(a)) return this.clear(room)
    const KINDS = ['sees', 'happens', 'says', 'keeps', 'promises', 'means'], ids = new Set()
    let things = (out(room, 'things.json', a) || []).map(t => ({ ...t, page: String(t?.page || '').replace(/^canon\//, '') || (todo.length === 1 ? todo[0] : '') })).filter(t => todo.includes(t.page) && t.ask && t.name).map(t => { let id = pages.slug(t.id || t.name) || 'thing'; while (ids.has(id)) id += '-2'; ids.add(id); return { id, page: t.page, kind: KINDS.includes(t.kind) ? t.kind : 'means', name: String(t.name), ask: String(t.ask), now: this.how_now(t.now, room, job.number, id) } })
    this.clear(room)
    if (a.failed || !things.length) return this.finish(r, 'failed', a.failed ? a.why : 'The one who reads the pages wrote down nothing to ask about.')
    // 2. The others get the pages and the questions, and don't see each other.
    const each = (job.dollars - spent) * .7 / r.others.length, questions = JSON.stringify(things.map(t => ({ id: t.id, page: 'canon/' + t.page, ask: t.ask })), null, 1)
    const answers = (await Promise.all(r.others.map(async (w, i) => {
      const room = this.room(r, 'other' + (i + 1)); this.pagesInto(path.join(room.folder, 'canon')); fs.mkdirSync(path.join(room.folder, 'tries')); fs.writeFileSync(path.join(room.folder, 'questions.json'), questions)
      const res = await step(w, room, say.other({ name: s.name, dollars: cents(each), minutes: job.minutes }), each), got = res.failed || res.ended !== 'itself' ? null : out(room, 'answers.json', res); this.clear(room); if (res.ended === 'time') r.late = res
      return got?.length ? new Map(got.filter(Boolean).map(x => [pages.slug(String(x.id)), x])) : null
    }))).filter(Boolean)
    if (stopped()) return
    if (answers.length < 2) return stopped(r.late) || this.finish(r, 'failed', `Only ${answers.length ? 'one' : 'none'} of the others answered, and two are needed to compare them.`)
    // 3. The reader puts together what means the same.
    const last = this.room(r, 'sorter'); this.pagesInto(path.join(last.folder, 'canon')); fs.mkdirSync(path.join(last.folder, 'tries'))
    fs.writeFileSync(path.join(last.folder, 'answers.json'), JSON.stringify(things.map(t => ({ id: t.id, page: 'canon/' + t.page, ask: t.ask, now: t.now?.text ?? null, answers: answers.map(m => ({ text: m.get(t.id)?.text ?? null, lines: m.get(t.id)?.lines || [] })) })), null, 1))
    const c = await step(r.worker, last, say.sorter({ dollars: cents(job.dollars - spent), minutes: job.minutes }), job.dollars - spent), groups = out(last, 'groups.json', c); this.clear(last)
    if (stopped(c)) return
    if (c.failed || !groups) return this.finish(r, 'failed', c.failed ? c.why : 'The one who compares the answers wrote down nothing.')
    const norm = x => pages.plain(x).toLowerCase().replace(/^\s*(\d+\.|[-*])\s*/, '')
    things = things.map(t => {
      const g = groups.find(g => pages.slug(String(g?.id)) === t.id); if (!g || !Array.isArray(g.of)) return null
      const texts = s.pages.get(t.page).lines.map(l => l.text), lines = [...new Set((Array.isArray(g.lines) ? g.lines : []).map(x => texts.find(y => y === x) || texts.find(y => norm(y) === norm(x)) || (norm(x).length > 15 && texts.find(y => norm(y).includes(norm(x))))).filter(Boolean))]
      const sheets = answers.map((m, i) => { const x = m.get(t.id), n = Number(g.of[i]); return { text: x?.text == null ? null : String(x.text), group: Number.isInteger(n) && n >= 0 ? (n === 0 && !t.now ? 99 : n) : 98, own: !!x?.own } })
      return { ...t, lines, sheets, groups: (Array.isArray(g.groups) ? g.groups : []).filter(x => x && Number.isInteger(Number(x.group)) && x.sentence).map(x => ({ group: Number(x.group) || (t.now ? 0 : 99), sentence: String(x.sentence) })) }
    }).filter(Boolean)
    if (!things.length) return this.finish(r, 'failed', 'The one who compares the answers left out every question.')
    const f = P.known('light', 'light.json'), light = readJson(f, { rounds: [] }), mark = {}; for (const id of todo) if (things.some(t => t.page === id)) mark[id] = sha(s.bytes.get(id))
    light.rounds.push({ number: Math.max(0, ...light.rounds.map(x => x.number || 0)) + 1, when: now(), how: 'asked', by: answers.length, cost: job.cost, pages: mark, things }); writeJson(f, light)
    this.finish(r, 'done', answers.length < r.others.length ? `${count(r.others.length - answers.length, 'of the others', 'of the others')} gave no answer, so it went on with ${answers.length}.` : '')
  }
  how_now(n, room, number, id) {
    if (typeof n === 'string') n = { text: n }; if (!n || typeof n.text !== 'string' || !n.text.trim()) return null
    const v = { text: n.text.trim() }, f = typeof n.picture === 'string' && path.join(room.folder, 'tries', path.basename(n.picture)), ext = f && path.extname(f).toLowerCase()
    if (f && ['.png', '.webp'].includes(ext) && fs.existsSync(f) && fs.lstatSync(f).isFile()) { v.picture = `${number}-${id}${ext}`; fs.mkdirSync(this.project.known('light'), { recursive: true }); fs.copyFileSync(f, this.project.known('light', v.picture)); if (Array.isArray(n.place) && n.place.length === 4 && n.place.every(Number.isFinite)) v.place = n.place }
    return v
  }

  /* ---------- explaining ---------- */
  async explainIt(r) {
    const s = this.state, job = r.job, room = this.room(r); this.pagesInto(path.join(room.folder, 'canon'))
    let text = ''; try { text = this.changes({ most: 40 }).list.map(c => `- ${c.when.slice(0, 10)}: ${c.message.split('\n')[0]} (${c.pages.map(p => p.page).join(', ') || 'what was built'})`).join('\n') } catch { /* no history */ }
    const message = say.explain({ changes: text, name: s.name }); write(this.dir(job.number, 'message.md'), message)
    const res = await this.hand(r, r.worker, room, message, job); this.clear(room); job.cost = res.cost; write(this.dir(job.number, 'answer.md'), res.answer + '\n')
    if (res.ended !== 'itself') return this.finish(r, res.ended === 'stopped' ? 'stopped' : 'cut_off', res.ended === 'stopped' ? 'It was stopped.' : 'The time was up.')
    if (res.failed || !res.answer) return this.finish(r, 'failed', res.why || 'It said nothing.')
    if (this.project.look) { const f = this.project.own('explained.json'); writeJson(f, [...readJson(f, []), { when: now(), by: job.worker, text: res.answer }]) }
    this.finish(r, 'done', '')
  }

  /* ---------- what has changed ---------- */
  changes({ part, since, most = 200, full = false } = {}) {
    const s = this.ready(this.state?.first ? this.state : undefined), P = this.project
    const src = P.look ? (s.src.shipped ? null : { dir: s.src.dir, commit: s.src.commit, prefix: '' }) : P.history()
    if (!src || (!P.look && src.commit === null && src.dir === null && !src)) return { git: false, list: [] }
    const at = src.prefix + s.dir + '/', made = src.prefix + s.places.made + '/', only = part ? new Set(this.part(s, part).pages) : null, out = []
    const read = commits => { const names = []; for (const c of commits) for (const f of c.files) if (f.file.startsWith(at) && f.file.endsWith('.md')) { names.push(c.id + ':' + f.file); if (c.parent) names.push(c.parent + ':' + f.file) } return names }
    const key = src.commit + at + most; if (this.logs?.key !== key) this.logs = { key, list: !src.commit ? [] : log(src.dir, src.commit, [at.slice(0, -1), made.slice(0, -1)], most) }
    for (const c of this.logs.list) {
      if (since && new Date(c.when) < since) continue
      const pg = c.files.filter(f => f.file.startsWith(at) && f.file.endsWith('.md')).map(f => ({ page: f.file.slice(at.length), how: f.how })).filter(p => !only || only.has(p.page)), built = !only && c.files.some(f => f.file.startsWith(made))
      if (pg.length || built) out.push({ id: c.id, parent: c.parent, when: c.when, message: c.message, pages: pg, built })
    }
    if (full) for (const c of out) { const m = blobs(src.dir, c.pages.flatMap(p => [c.id + ':' + at + p.page, ...(c.parent ? [c.parent + ':' + at + p.page] : [])])); for (const p of c.pages) p.lines = pages.difference(m.get(`${c.parent}:${at}${p.page}`)?.toString(), p.how === 'D' ? '' : m.get(`${c.id}:${at}${p.page}`)?.toString()) }
    // What isn't in git yet stands at the top.
    if (!P.look) {
      const was = P.committed(s) || new Map(), diff = []
      for (const id of new Set([...s.texts.keys(), ...was.keys()])) { if (only && !only.has(id)) continue; const a = was.get(id), b = s.texts.get(id); if ((a || '').replace(/\r\n/g, '\n') !== (b || '').replace(/\r\n/g, '\n')) diff.push({ page: id, how: a === undefined ? 'A' : b === undefined ? 'D' : 'M', ...(full ? { lines: pages.difference(a, b) } : {}) }) }
      if (diff.length) out.unshift({ id: 'now', when: now(), message: 'Not in git yet', pages: diff, built: false })
    }
    return { git: true, list: out }
  }
  change(id) { const c = this.changes().list.find(c => c.id === id); if (!c) throw new Problem('That change isn’t there any more.'); if (id === 'now') return this.changes({ full: true }).list[0]
    const s = this.state, P = this.project, src = P.look ? { dir: s.src.dir, prefix: '' } : P.history(), at = src.prefix + s.dir + '/', m = blobs(src.dir, c.pages.flatMap(p => [c.id + ':' + at + p.page, ...(c.parent ? [c.parent + ':' + at + p.page] : [])]))
    return { ...c, pages: c.pages.map(p => ({ ...p, title: s.pages.get(p.page)?.title || p.page, lines: pages.difference(m.get(`${c.parent}:${at}${p.page}`)?.toString(), p.how === 'D' ? '' : m.get(`${c.id}:${at}${p.page}`)?.toString()) })) } }

  /* ---------- changing a page ---------- */
  savePage(id, text, base) { // `base` is what somebody began with. If the file is another one now, nothing is written.
    this.project.must(); const s = this.load(); id = path.posix.normalize(String(id))
    if (!/\.md$/.test(id) || id.startsWith('..') || path.posix.isAbsolute(id) || id.split('/').some(x => x.startsWith('.')) || /[\\\0]/.test(id)) throw new Problem('A page is a file that ends in .md inside of canon/.')
    const f = this.project.path(s.dir, id), root = this.project.path('canon'); let d = path.dirname(f); while (!fs.existsSync(d)) d = path.dirname(d)
    if (!inside(fs.realpathSync(this.project.folder), fs.realpathSync(d)) || (fs.existsSync(f) && !inside(fs.realpathSync(root), fs.realpathSync(f)))) throw new Problem('That page lies outside of this project, so it isn’t changed here.')
    const there = s.texts.get(id)
    if ((there ?? null) !== (base ?? null)) { if (there === text) return { saved: true, text }; const m = there === undefined ? { text, both: false } : pages.merge(base || '', text, there); return { saved: false, theirs: there ?? null, merged: m.text, both: m.both } }
    write(f, text); this.project.wrote(id, text); this.draft(id, null); this.version = (this.version || 0) + 1
    return { saved: true, text }
  }
  drafts() { return readJson(this.project.own('drafts.json'), {}) }
  draft(id, d) { const f = this.project.own('drafts.json'), all = this.drafts(); if (d) all[id] = d; else if (!(id in all)) return; else delete all[id]; writeJson(f, all, 0o600) }

  /* ---------- after the computer went off ---------- */
  async recover() { // ends whatever is left of the last time, and says that it was cut off
    if (this.project.look) return []
    const out = [], at = this.project.known('builds'); let l = []; try { l = fs.readdirSync(at).filter(x => /^\d+$/.test(x)).map(Number).sort((a, b) => a - b) } catch { return out }
    for (const n of l) {
      let job; try { job = readJson(this.dir(n, 'job.json'), null) } catch { continue }
      if (!job || !['waiting', 'running'].includes(job.state)) continue
      const rooms = fs.existsSync(mine('work')) ? fs.readdirSync(mine('work')).filter(x => x === `${this.project.key}-${n}` || x.startsWith(`${this.project.key}-${n}-`)) : []
      for (const m of rooms) await workers.end(m)
      let kept = ''
      if (job.state === 'running') for (const m of rooms) {
        const folder = mine('work', m, 'folder')
        if (job.kind === 'build' && !fs.existsSync(this.dir(n, 'files.json')) && fs.existsSync(path.join(folder, 'made')) && files(path.join(folder, 'made')).length) { this.gather(job, path.join(folder, 'made'), 'It was cut off.'); kept = ' What it had made is kept, and isn’t in use.' }
        if (job.kind === 'check') try { const s = this.load(), p = this.part(s, job.part), build = p.whole ? p.number : p.inUse?.number, asked = new Map([...readText(this.dir(n, 'message.md')).matchAll(/^(\d+)\. (.*)$/gm)].map(x => [+x[1], x[2]])), fresh = []; for (const x of readText(path.join(folder, 'tries', 'answers.jsonl')).split('\n')) { let a; try { a = JSON.parse(x) } catch { continue } const q = p.lines.find(q => q.number === Number(a.line) && q.line.replace(/\s+/g, ' ') === asked.get(q.number)); if (q && build && [true, false, null].includes(a.answer)) fresh.push({ page: q.page, line: q.line, answer: a.answer, saw: String(a.saw || ''), build, check: n }) } if (fresh.length) { this.answered(p.name, fresh); kept = ' The answers that it had found are kept.' } } catch { /* the part is gone */ }
      }
      const done = readJson(this.project.known('swap.json'), null)?.number === n
      Object.assign(job, done ? { state: 'done', why: '', ended: now() } : { state: 'cut_off', why: job.state === 'waiting' ? 'The app ended before it began.' : 'The app or the computer went off while it was going on.' + kept, ended: now() })
      writeJson(this.dir(n, 'job.json'), job); out.push(job); for (const m of rooms) fs.rmSync(mine('work', m), { recursive: true, force: true })
    }
    this.swap()
    return out
  }
}
const there = p => p.before || (p.whole ? p.number : p.inUse && !p.gone) // whether there is something to try
const wasThere = (number, part, more = {}) => ({ number, kind: 'build', part, worker: null, model: null, started: now(), ended: now(), state: 'done', why: 'This was in the folder before the app built anything there.', cost: null, dollars: 0, minutes: 0, in_use: false, made_from: {}, packs: [], ...more })
const cents = n => Math.max(.01, Math.floor(n * 100 + 1e-6) / 100)
const readText = f => { try { return f ? fs.readFileSync(f, 'utf8') : '' } catch { return '' } }
export const some = l => l.length <= 5 ? list(l) : l.slice(0, 4).join(', ') + ` and ${l.length - 4} more`
export function shelfList(shelf, s) {
  let own = ''; try { own = fs.readFileSync(path.join(OWN, 'packs.md'), 'utf8').replace(/\]\(packs\//g, '](') } catch { /* without it */ }
  const rest = [...shelf.values()].filter(k => !own.includes(`](${k.name}.md)`))
  return own + (rest.length ? `\n## ${s?.name ? 'Those of ' + s.name + ' and others' : 'Others'}\n\n${rest.map(k => `- [${k.title}](${k.name}.md): ${pages.plain(k.opening)}`).join('\n')}\n` : '')
}
