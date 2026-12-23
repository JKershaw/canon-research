// One project: its pages, its parts, what is known about them, and what to do next.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Problem, copy, empty, files, fingerprint, inside, manifest, mine, readJson, sha, short, slashes, write, writeJson } from './store.js'
import * as pages from './pages.js'
import * as git from './git.js'

export const canonPage = n => { const x = String(n).replace(/^canon\//, '').replace(/\.md$/, '') + '.md', f = path.join(OWN, x); if (x.includes('..') || !fs.existsSync(f)) return null; return { page: x, text: fs.readFileSync(f, 'utf8') } }
export const OWN = fileURLToPath(new URL('../canon/', import.meta.url)) // Canon's own pages, as they came with the app
export const CANON = 'https://github.com/JKershaw/canon-research'
export const LIMITS = { dollars: 10, minutes: 45, at_once: 3 }
export const LIGHT = { dollars: 4, minutes: 30, pages: 12 }

const IGNORE = '# Written by the Canon app. Git gets the answers, what is in the light, every job.json and the notes.\n*\n!/answers.json\n!/light/\n!/light/**\n!/builds/\n!/builds/*/\n!/builds/*/job.json\n!/builds/*/notes.md\n'
const money = n => '$' + (Math.round(n * 100) / 100).toFixed(2)
export { money }
export const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
export const count = (n, one, many) => `${NUMBERS[n] || n} ${n === 1 ? one : many}`

/* ---------- where the files come from ---------- */
class Folder {
  constructor(folder) { this.folder = folder }
  list(dir) { // the files below `dir` that may be read. Links that lead out of the project aren't followed.
    const root = this.folder, out = [], real = (() => { try { return fs.realpathSync(root) } catch { return root } })()
    const walk = (rel, deep) => {
      let l; try { l = fs.readdirSync(path.join(root, rel), { withFileTypes: true }) } catch { return }
      for (const e of l) {
        const p = rel + '/' + e.name; if (e.name.startsWith('.') || e.name === 'node_modules') continue
        let dirp = e.isDirectory(), file = e.isFile()
        if (e.isSymbolicLink()) try { if (!inside(real, fs.realpathSync(path.join(root, p)))) continue; const s = fs.statSync(path.join(root, p)); dirp = s.isDirectory(); file = s.isFile() } catch { continue }
        if (dirp && deep < 20) walk(p, deep + 1); else if (file) out.push(p)
      }
    }
    walk(dir, 0); return out.sort()
  }
  read(p) { try { return fs.readFileSync(path.join(this.folder, p)) } catch { return null } }
  many(list) { return new Map(list.map(p => [p, this.read(p)]).filter(e => e[1])) }
  dirs(p) { try { return fs.readdirSync(path.join(this.folder, p)) } catch { return [] } }
  has(p) { return fs.existsSync(path.join(this.folder, p)) }
}
class Repository {
  constructor(dir, commit) { this.dir = dir; this.commit = commit; this.all = git.list(dir, commit) }
  real(p, n = 0) { // a link inside of the repository is followed, one that leads out isn't
    const e = this.all.get(p); if (!e || n > 5) return null
    if (e.mode !== '120000') return e
    const to = path.posix.normalize(path.posix.join(path.posix.dirname(p), git.blobs(this.dir, [e.id]).get(e.id)?.toString() || ''))
    return to.startsWith('..') || path.posix.isAbsolute(to) ? null : this.real(to, n + 1)
  }
  list(dir) { return [...this.all.keys()].filter(p => p.startsWith(dir + '/') && !p.slice(dir.length).includes('/.') && this.real(p)).sort() }
  read(p) { const e = this.real(p); return e ? git.blobs(this.dir, [e.id]).get(e.id) || null : null }
  many(list) { const ids = list.map(p => [p, this.real(p)?.id]).filter(e => e[1]), b = git.blobs(this.dir, [...new Set(ids.map(e => e[1]))]); return new Map(ids.map(([p, i]) => [p, b.get(i)]).filter(e => e[1])) }
  dirs(p) { const s = new Set(); for (const k of this.all.keys()) if (k.startsWith(p + '/')) s.add(k.slice(p.length + 1).split('/')[0]); return [...s] }
  has(p) { return this.all.has(p) || [...this.all.keys()].some(k => k.startsWith(p + '/')) }
}

/* ---------- the project ---------- */
export class Project {
  // `where` is { folder } or { address, branch }
  constructor(where) {
    this.look = !!where.address; this.address = where.address || null; this.branch = where.branch || null
    this.folder = where.folder ? path.resolve(where.folder) : null
    if (this.folder) try { this.folder = fs.realpathSync(this.folder) } catch { /* it isn't there yet */ }
    this.key = short(this.look ? this.address.replace(/\.git$/, '') : this.folder)
    this.outside = mine('projects', this.key)
    this.memory = this.look ? this.outside : path.join(this.folder, '.canon')
  }
  get name() { return this.look ? git.nameOf(this.address) : path.basename(this.folder) || this.folder }
  path(...p) { return path.join(this.folder, ...p) }
  own(...p) { return path.join(this.outside, ...p) }
  known(...p) { return path.join(this.memory, ...p) }
  looking() { return `${this.name} was opened by its address, so it is only for looking. To work in it, get a folder of your own: git clone ${this.address}, and then type canon in that folder.` }
  about(s) { // the first sentence about somebody else's project
    let when; if (s.src?.shipped) when = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).pagesFrom; else try { when = git.log(s.src.dir, s.src.commit, [], 1)[0]?.when } catch { /* it isn't known */ }
    const d = when && new Date(when).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    return `This is ${s.name || this.name}, from ${this.address.replace(/^https:\/\//, '')}${d ? `, as it was on ${d}` : ''}${s.src?.shipped ? ', when it came with the app' : ''}. It is only for looking.`
  }
  must() { if (this.look) throw new Problem(this.looking(), { look: true }) }

  source() {
    if (!this.look) return new Folder(this.folder)
    const b = git.branches(this.address)
    if (!b || !b.all.length) return this.address.replace(/\.git$/, '') === CANON ? Object.assign(new Shipped(), { shipped: true }) : null
    const name = this.branch || b.usual, one = b.all.find(x => x.name === name)
    if (!one) throw new Problem(`There is no branch “${name}” in ${this.address}. There ${b.all.length === 1 ? 'is' : 'are'} ${b.all.map(x => x.name).join(', ')}.`)
    if (this.cached?.commit !== one.commit) this.cached = new Repository(b.dir, one.commit)
    return Object.assign(this.cached, { branch: name, branches: b.all.map(x => x.name) })
  }
  // A small mark of everything that is shown, so that a change by anybody is noticed soon.
  mark() {
    if (this.look) { try { const b = git.branches(this.address); return short(JSON.stringify([b?.all, b?.usual, this.stat(this.outside)])) } catch { return 'none' } }
    const out = []
    const walk = (dir, deep, skip) => { let l; try { l = fs.readdirSync(dir, { withFileTypes: true }) } catch { return } for (const e of l) { if (e.name === 'node_modules' || skip?.(e.name)) continue; const p = path.join(dir, e.name); if (e.isDirectory()) { if (deep) walk(p, deep - 1) } else out.push(p + this.stat(p)) } }
    walk(this.path('canon'), 20, n => n.startsWith('.'))
    walk(this.known(), 0); walk(this.known('light'), 0)
    let l = []; try { l = fs.readdirSync(this.known('builds')) } catch { /* none */ }
    for (const n of l) out.push(n + this.stat(this.known('builds', n, 'job.json')) + this.stat(this.known('builds', n, 'made')))
    const tip = git.tip(this.folder); out.push(tip ? 'git ' + tip.commit : 'no git')
    out.push(this.stat(this.outside), this.stat(this.own('seen.json')), this.stat(this.own('drafts.json')), this.stat(this.path('made')), this.stat(mine('projects.json')))
    return short(out.join('\n'))
  }
  stat(p) { try { const s = fs.statSync(p); return s.mtimeMs + ':' + s.size } catch { return '-' } }

  /* ---------- reading everything ---------- */
  load() {
    const src = this.source(), s = { src, look: this.look, texts: new Map(), bytes: new Map(), parts: [], jobs: [], choices: null, first: null, config: {} }
    this.last = s
    if (!src) return Object.assign(s, { missing: true })
    const raw = src.shipped ? Buffer.from('{"first":"canon.md"}') : src.read('canon/canon.json')
    if (raw) try { s.config = JSON.parse(raw.toString()); if (!s.config || typeof s.config !== 'object' || Array.isArray(s.config)) throw 0 } catch { throw new Problem('canon/canon.json can’t be read, because it isn’t valid JSON. Mend it, then try again.', { damaged: true }) }
    const c = s.config
    const sub = c.pages === undefined ? '' : this.folderIn(c.pages, 'pages')
    s.dir = sub ? 'canon/' + sub : 'canon'
    for (const [p, b] of src.many(src.list(s.dir).filter(p => p.endsWith('.md')))) { const id = p.slice(s.dir.length + 1); s.bytes.set(id, b); s.texts.set(id, b.toString('utf8').replace(/^\uFEFF/, '')) }
    s.empty = !s.texts.size
    if (!s.empty) this.whole(s)
    this.remembered(s)
    if (s.first) this.parts(s)
    return s
  }
  folderIn(v, what) {
    const p = typeof v === 'string' ? path.posix.normalize(v.replace(/\/+$/, '')) : ''
    if (!p || p === '.' || p.startsWith('..') || path.posix.isAbsolute(p) || p.includes('\\') || p.includes('\0')) throw new Problem(`“${what}” in canon/canon.json is ${JSON.stringify(v)}, and that isn’t a folder inside of the right one. Change it, then try again.`)
    return p
  }
  whole(s) {
    const top = [...s.texts.keys()].filter(id => !id.includes('/'))
    const saved = s.config.first || (readJson(this.own('settings.json'), {}).first)
    if (saved && s.texts.has(saved)) s.first = saved
    else {
      const own = top.filter(id => [...s.texts.keys()].some(x => x.startsWith(id.slice(0, -3) + '/')) && id !== 'packs.md')
      const led = new Set(); if (own.length !== 1 && top.length > 1) for (const [id, text] of s.texts) for (const l of pages.read(text).links) { const to = pages.resolve(id, l.href); if (to !== id) led.add(to) }
      const one = [own, top, top.filter(id => !led.has(id))].find(l => l.length === 1), list = own.length ? own : top
      if (one) s.first = one[0]
      else { s.choices = list.length ? list : [...s.texts.keys()]; if (s.config.first) s.wrong = s.config.first; return }
    }
    Object.assign(s, pages.tree(s.texts, s.first)); s.name = s.pages.get(s.first).title
  }
  // The folders for what was built and for what the software saves, checked.
  places(c) {
    const one = (v, usual, what) => {
      const p = v === undefined ? usual : this.folderIn(v, what), low = p.toLowerCase().split('/')[0]
      if (['canon', '.canon', '.git'].includes(low)) throw new Problem(`“${what}” in canon/canon.json is “${v}”. That folder belongs to something else. Name another one, then try again.`)
      if (this.folder) for (let d = this.path(p); d !== this.folder && inside(this.folder, d); d = path.dirname(d)) try { if (fs.lstatSync(d).isSymbolicLink() && !inside(this.folder, fs.realpathSync(d))) throw new Problem(`“${p}” is a link that leads out of this folder. Name a folder inside of it in canon/canon.json, then try again.`) } catch (e) { if (e instanceof Problem) throw e }
      return p
    }
    const made = one(c.made, 'made', 'made'), data = one(c.data, 'data', 'data')
    if (data === made || data.startsWith(made + '/') || made.startsWith(data + '/')) throw new Problem(`What the software saves can’t lie in “${data}”, because what was built is in “${made}” and is thrown away with the next build. Change “data” in canon/canon.json, then try again.`)
    return { made, data }
  }
  remembered(s) {
    const src = s.src, at = this.look ? null : this.known()
    s.hasMemory = src.has('.canon')
    const get = p => { const b = src.read('.canon/' + p); if (!b) return undefined; try { return JSON.parse(b.toString()) } catch { throw new Problem(`${at ? path.join(at, p) : '.canon/' + p} is damaged, so it was left alone. Mend it, or move it somewhere else, and try again.`, { damaged: p }) } }
    s.answers = get('answers.json') || {}
    s.light = get('light/light.json') || { rounds: [] }; if (!Array.isArray(s.light.rounds)) s.light.rounds = []
    const names = src.dirs('.canon/builds').filter(n => /^\d+$/.test(n)).map(Number).sort((a, b) => a - b)
    const many = src.many(names.map(n => `.canon/builds/${n}/job.json`))
    for (const n of names) { const b = many.get(`.canon/builds/${n}/job.json`); if (b) try { s.jobs.push({ ...JSON.parse(b.toString()), number: n }) } catch { s.jobs.push({ number: n, kind: '?', part: null, state: 'failed', why: 'job.json of this build is damaged.', cost: null, damaged: true }) } }
    if (this.look) { const own = readJson(this.own('explained.json'), []); s.explained = own.at(-1) || null } // what is said about somebody else's project is kept with the person
    const e = [...s.jobs].reverse().find(j => j.kind === 'explain' && j.state === 'done')
    if (e && !s.explained) s.explained = { when: e.ended, by: e.worker, text: (src.read(`.canon/builds/${e.number}/answer.md`) || '').toString() }
    if (s.explained && !s.explained.text) s.explained = null
  }
  parts(s) {
    const c = s.config, whole = { name: s.name, page: s.first }
    s.places = this.places(c); s.meet = typeof c.meet === 'string' && s.pages.has(c.meet) ? c.meet : null
    let list = Array.isArray(c.parts) && c.parts.length ? c.parts : null
    s.single = !list
    const names = new Set()
    s.parts = (list || [{ ...whole, folder: '' }]).map(p => {
      if (!p || typeof p.name !== 'string' || !p.name.trim() || (list && (/[/\\\0]/.test(p.name) || /^\.+$/.test(p.name)))) throw new Problem('A part in canon/canon.json has no usable name. A name is a text without slashes. Change it, then try again.')
      if (names.has(p.name.toLowerCase())) throw new Problem(`Two parts in canon/canon.json are called “${p.name}”. Give one of them another name.`); names.add(p.name.toLowerCase())
      if (!s.pages.has(p.page)) throw new Problem(`The part “${p.name}” in canon/canon.json is made from the page “${p.page}”, and there is no such page. Write it, or change canon.json.`)
      const folder = list ? this.folderIn(p.folder ?? pages.slug(p.name), `folder of ${p.name}`) : ''
      return { name: p.name, page: p.page, folder, rel: folder ? s.places.made + '/' + folder : s.places.made, data: list ? s.places.data + '/' + p.name : s.places.data }
    })
    for (const p of s.parts) for (const q of s.parts) if (p !== q && p.folder === q.folder) throw new Problem(`${p.name} and ${q.name} have the same folder in canon/canon.json. Give each its own.`)
    for (const p of s.parts) p.skip = s.parts.filter(q => q !== p && (p.folder ? q.folder.startsWith(p.folder + '/') : true)).map(q => p.folder ? q.folder.slice(p.folder.length + 1) : q.folder)
    // Every page belongs to the nearest part above it.
    s.owner = new Map()
    const isPack = id => id.startsWith('packs/')
    for (const id of s.order) { if (id === s.meet || isPack(id)) continue; let loose = false; for (let q = s.pages.get(id); q; q = s.pages.get(q.parent)) { if (q.loose) loose = true; const p = s.parts.find(p => p.page === q.id); if (p) { if (!loose) s.owner.set(id, p); break } if (q.id === s.first) break } }
    for (const p of s.parts) p.pages = s.order.filter(id => s.owner.get(id) === p)
    if (!s.parts.some(p => p.page === s.first)) s.parts.push({ ...whole, whole: true, rel: s.places.made, data: s.places.data, pages: [s.first], skip: [] })
    const w = s.parts.find(p => p.page === s.first); w.isWhole = true
    if (s.meet && !w.pages.includes(s.meet)) w.pages.push(s.meet)
    if (s.meet) s.owner.set(s.meet, w)
    if (w.whole) s.owner.set(s.first, w)
    const shelf = this.shelf(s)
    s.beside = this.beside(s)
    for (const p of s.parts) this.stand(s, p, shelf)
    for (const p of s.parts) if (p.whole) this.standWhole(s, p)
    const now = s.jobs.filter(j => ['waiting', 'running'].includes(j.state))
    s.working = now
    s.cost = total(s.jobs)
    s.others = []
  }
  // Whether software lies beside canon/ that was there before its description: any file that isn't a page, a picture, a
  // readme or a licence, and that neither the app nor what it built has put there.
  beside(s) {
    if (this.look || (!s.single && !readJson(this.own('settings.json'), {}).beside)) return false
    const skip = ['canon', s.places.made, s.places.data]; let n = 0
    const walk = (rel, deep) => { let l; try { l = fs.readdirSync(this.path(rel), { withFileTypes: true }) } catch { return false }
      if (rel && l.some(e => e.name === 'project.json') && l.some(e => e.name === 'picture') && l.some(e => e.name === 'workbench')) return false // a copy to show
      return l.some(e => { const p = rel ? rel + '/' + e.name : e.name; if (n++ > 3000 || e.name.startsWith('.') || e.name === 'node_modules' || skip.includes(p)) return false; return e.isDirectory() ? deep < 4 && walk(p, deep + 1) : !/\.(md|txt|png|jpe?g|webp|gif|svg|pdf)$/i.test(e.name) && !/^(readme|licen[cs]e)\b/i.test(e.name) }) }
    return walk('', 0)
  }
  /* ---------- how a part stands ---------- */
  stand(s, p, shelf) {
    p.jobs = s.jobs.filter(j => j.part === p.name)
    p.builds = p.jobs.filter(j => j.kind === 'build')
    p.inUse = p.whole ? null : p.builds.filter(j => j.in_use).at(-1) || null
    p.cost = total(p.jobs)
    p.title = s.pages.get(p.page).title
    // Its lines, numbered through its pages in the order they are read.
    p.lines = []
    for (const id of p.pages) for (const l of s.pages.get(id).lines) p.lines.push({ number: p.lines.length + 1, page: id, row: l.row, line: l.text, firm: l.firm })
    const named = this.namedPacks(s, p, shelf); p.named = named
    if (p.whole) return
    p.there = this.look ? s.src.has(p.rel) : !empty(this.path(p.rel), p.skip)
    if (p.inUse && !this.look && !p.there) p.gone = true
    p.before = !this.look && p.there && !p.inUse // software that somebody made another way, and that the app hasn't tried yet
    p.old = p.before || (!!p.inUse && !p.gone && p.inUse.worker === null) // it was there before the app, so nobody built it from these pages
    this.answer(s, p, p.inUse?.number)
    p.beside = s.beside && !p.there && !p.builds.some(j => j.state === 'done') // somebody has their own, and nothing was built from these pages
    p.changed = p.old ? { own: [], whole: [], packs: [] } : p.inUse ? this.changes(s, p, shelf) : null
    this.state(s, p)
  }
  answer(s, p, build) {
    const all = Array.isArray(s.answers[p.name]) ? s.answers[p.name] : [], by = new Map()
    for (const a of all) if (a && a.answer !== undefined) { const k = a.page + '\n' + a.line; if (!by.has(k)) by.set(k, []); by.get(k).push(a) }
    for (const l of p.lines) {
      const list = by.get(l.page + '\n' + l.line) || [], now = build ? list.filter(a => a.build === build).at(-1) : null
      delete l.answer; delete l.saw; delete l.accepted; delete l.check; delete l.before
      if (now) { l.answer = now.answer; if (now.saw) l.saw = now.saw; if (now.accepted) l.accepted = now.accepted; l.check = now.check }
      else if (list.length) { const o = list.at(-1); l.before = { answer: o.answer, saw: o.saw, build: o.build } }
    }
    p.true = p.lines.filter(l => l.answer === true && !l.accepted).length
    p.not_true = p.lines.filter(l => l.answer === false && !l.accepted).length
    p.cannot_tell = p.lines.filter(l => l.answer === null && !l.accepted).length
    p.accepted = p.lines.filter(l => l.accepted).length
    p.untried = p.lines.filter(l => l.answer === undefined).length
  }
  changes(s, p, shelf) { // what is different since the build in use was made
    const job = p.inUse, now = new Map(), out = { own: [], whole: [], packs: [] }
    let was = job.made_from
    if (!was || typeof was !== 'object') { // from an earlier version of the app
      const dir = `.canon/builds/${job.number}/pages`; const l = s.src.list(dir)
      if (!l.length) return { ...out, unknown: true }
      was = {}; for (const [f, b] of s.src.many(l)) { const id = f.slice(dir.length + 1); if (p.pages.includes(id) || id === s.first || id === s.meet || id.startsWith('packs/')) was[id] = sha(b) }
      for (const id of p.pages) if (!was[id]) out.own.push(id)
      for (const id of Object.keys(was)) if (id.startsWith('packs/') && !(job.packs || []).some(k => 'packs/' + k.name + '.md' === id) && !p.named.some(n => 'packs/' + n + '.md' === id)) delete was[id]
    }
    for (const id of new Set([...p.pages, s.first, ...(s.meet ? [s.meet] : [])])) if (s.bytes.has(id)) now.set(id, sha(s.bytes.get(id)))
    for (const id of p.pages) if (was[id] !== now.get(id) && !out.own.includes(id)) out.own.push(id)
    for (const [id, h] of Object.entries(was)) {
      if (id.startsWith('packs/')) { const k = shelf.get(id.slice(6, -3)); if (k && sha(k.bytes) !== h) out.packs.push(id) }
      else if (!p.pages.includes(id)) { if (id === s.first || id === s.meet) { if (now.get(id) !== h) out.whole.push(id) } else if (!s.bytes.has(id)) out.own.push(id); else if (!s.owner.has(id) || s.owner.get(id) !== p) out.own.push(id) }
    }
    for (const id of [s.first, s.meet]) if (id && !p.pages.includes(id) && !(id in was) && !out.whole.includes(id)) out.whole.push(id)
    return out
  }
  state(s, p) {
    const c = p.changed, names = l => l.map(id => s.pages.get(id)?.title || shortPack(id)).filter((x, i, a) => a.indexOf(x) === i)
    const set = (state, why) => { p.state = state; p.why = why }
    if (!p.inUse || p.gone) {
      if (p.gone) return set('never_built', 'What was built isn’t in its folder any more. Build it again, or put an earlier build back.')
      if (this.look ? !s.hasMemory || !s.jobs.length : p.before) return set('unknown', this.look ? 'It isn’t known what was built here, or what is true.' : already(p.name))
      return set('never_built', p.beside ? yours(p.name) : p.builds.length ? 'It was built, but none of the builds is in use.' : 'It was never built.')
    }
    if (c.own.length || c.packs.length) { const n = names([...c.own, ...c.packs]); return set('changed', `${list(n)} ${n.length === 1 ? 'has' : 'have'} changed since this was built.`) }
    if (c.unknown) return set('perhaps_changed', 'Nobody can tell whether the pages have changed since this was built.')
    if (c.whole.length) return set('perhaps_changed', `${list(names(c.whole))} ${c.whole.length === 1 ? 'has' : 'have'} changed since this was built. Perhaps that matters here, and perhaps it doesn’t.`)
    this.truth(p)
  }
  truth(p) {
    const n = p.lines.length
    if (p.not_true) { p.state = 'not_true'; p.why = `${count(p.not_true, 'line isn’t', 'lines aren’t')} true.` }
    else if (p.untried) { p.state = 'not_checked'; p.why = p.untried === n ? p.old ? already(p.name) : 'It was built, and nobody has tried it yet.' : `Nobody has tried ${p.untried} of its ${n} lines yet.` }
    else if (p.cannot_tell) { p.state = 'to_look_at'; p.why = `${count(p.cannot_tell, 'line needs', 'lines need')} somebody to look, because nobody could tell.` }
    else { p.state = 'done'; p.why = p.accepted ? 'Every line is true or was accepted.' : 'Every line is true.' }
  }
  standWhole(s, p) { // the whole is checked like a part, and is as old as the newest build in it
    const built = s.parts.filter(q => q.inUse && !q.gone), n = Math.max(0, ...built.map(q => q.inUse.number))
    p.number = n || null; this.answer(s, p, n || null)
    p.beside = !n && s.parts.some(q => q.beside); p.before = !n && s.parts.some(q => q.before); const all = s.parts.filter(q => !q.whole && (q.before || (q.inUse && !q.gone))); p.old = !!all.length && all.every(q => q.old)
    if (p.before) { p.state = 'unknown'; p.why = already(p.name) } else if (!n) { const u = s.parts.some(q => !q.whole && q.state === 'unknown'); p.state = u ? 'unknown' : 'never_built'; p.why = u ? 'It isn’t known what was built here, or what is true.' : p.beside ? yours(p.name) : 'None of its parts was built yet.' } else this.truth(p)
  }
  /* ---------- packs ---------- */
  // Every pack this person has. Of two with the same name the project's own counts.
  shelf(s = this.last) {
    if (s.shelf) return s.shelf
    const out = new Map(), add = (from, root, ids, get) => { for (const id of ids) { const m = /^packs\/([^/]+)\.md$/.exec(id); if (!m) continue; const b = get(id); if (b) out.set(m[1], { name: m[1], id, from, root, bytes: b, text: b.toString('utf8'), ...(r => ({ title: r.title || m[1], opening: r.opening, links: r.links, packs: r.packs }))(pages.read(b.toString('utf8'))) }) } }
    const disk = (from, root) => add(from, root, files(root).filter(f => /^packs\/[^/]+\.md$/.test(f)), id => { try { return fs.readFileSync(path.join(root, id)) } catch { return null } })
    disk('canon', OWN); disk('elsewhere', mine('shelf'))
    add('project', s.look ? null : this.path(s.dir), [...s.bytes.keys()], id => s.bytes.get(id))
    for (const k of out.values()) k.leads = [...new Set(k.packs.named.map(h => pages.packName(pages.resolve(k.id, h))).filter(n => n && out.has(n) && n !== k.name))]
    return s.shelf = out
  }
  namedPacks(s, p, shelf = this.shelf(s)) { // those that its pages or the first page name, and what they lead to
    const out = new Set(), not = new Set(), add = n => { if (!n || out.has(n) || !shelf.has(n)) return; out.add(n); shelf.get(n).leads.forEach(add) }
    for (const id of new Set([...p.pages, s.first])) { const g = s.pages.get(id); for (const h of g.packs.named) add(pages.packName(pages.resolve(id, h))); for (const n of g.packs.not) for (const k of shelf.values()) if ([k.name, k.title.toLowerCase()].includes(n.toLowerCase())) not.add(k.name) }
    p.refused = [...not]
    return [...out]
  }

  /* ---------- what is new, and what comes next ---------- */
  news(s) { // pages and lines that came into git since somebody pressed Seen
    if (s.news) return s.news
    const none = { git: false, pages: new Set(), lines: new Map(), count: 0 }
    if (!s.first) return none
    const now = this.committed(s); if (!now) return s.news = none
    let was = readJson(this.own('seen.json'), null)
    if (!was || !was.pages) { was = this.see(s, now); return s.news = { ...none, git: true, since: was.when } }
    const out = { git: true, since: was.when, pages: new Set(), lines: new Map() }
    for (const [id, text] of now) {
      if (!s.pages.has(id)) continue
      const old = was.pages[id]
      if (!old) { out.pages.add(id); continue }
      const o = new Set(old), here = new Set(s.pages.get(id).lines.map(l => l.text)), fresh = pages.read(text).lines.filter(l => !o.has(short(l.text)) && here.has(l.text)).map(l => l.text)
      if (fresh.length) out.lines.set(id, new Set(fresh))
    }
    out.count = out.pages.size + out.lines.size
    return s.news = out
  }
  committed(s) { // the pages as they are in git, or null if there is none
    if (s.committed !== undefined) return s.committed
    if (this.look) return s.committed = s.src.shipped ? null : s.texts
    const h = this.history(); if (!h || !h.commit) return s.committed = null
    if (this.head?.key === h.commit + s.dir) return s.committed = this.head.texts
    try {
      const src = new Repository(h.dir, h.commit), out = new Map(), at = h.prefix + s.dir
      for (const [p, b] of src.many(src.list(at).filter(p => p.endsWith('.md')))) out.set(p.slice(at.length + 1), b.toString('utf8'))
      this.head = { key: h.commit + s.dir, texts: out }
      return s.committed = out
    } catch { return s.committed = null }
  }
  history() { return this.look ? null : git.history(this.folder) }
  see(s, now = this.committed(s)) {
    if (!now) throw new Problem('There is no git history here, so nothing is marked as new.')
    const v = { when: new Date().toISOString(), pages: Object.fromEntries([...now].map(([id, t]) => [id, pages.read(t).lines.map(l => short(l.text))])) }
    writeJson(this.own('seen.json'), v); s.news = null
    return v
  }
  // Lines that somebody wrote here themselves aren't news to them later.
  wrote(id, text) {
    const f = this.own('seen.json'), was = readJson(f, null); if (!was?.pages) return
    was.pages[id] = [...new Set([...(was.pages[id] || []), ...pages.read(text).lines.map(l => short(l.text))])]; writeJson(f, was)
  }
  next(s) {
    const real = s.parts, say = (what, text, button, more = {}) => ({ what, text, button, ...more })
    if (s.missing) return say('fetch', 'It hasn’t been fetched yet.', 'Fetch it')
    if (s.empty) return say('begin', 'There is no description here yet. Begin with one sentence.', 'Write the first page')
    if (!s.first) return say('choose', 'It isn’t clear which page is about the whole.', 'Choose it')
    const list_ = []
    if (!this.look) for (const p of real) {
      for (const kind of ['build', 'check']) {
        const j = p.jobs.filter(j => j.kind === kind).at(-1)
        if (j && ['failed', 'cut_off'].includes(j.state) && !(kind === 'check' && p.jobs.some(b => b.kind === 'build' && b.number > j.number && b.state === 'done')) && !p.jobs.some(b => b.kind === 'build' && b.in_use && b.number === j.number))
          list_.push(say('failed', `The ${kind} of ${p.name} ${j.state === 'failed' ? 'failed' : 'was cut off'}. ${sentence(j.why)}`, 'See what happened', { part: p.name, number: j.number, kind }))
      }
    }
    for (const p of real) { const l = p.lines.find(l => l.answer === false && !l.accepted); if (l) list_.push(say('not_true', `${count(p.not_true, 'line', 'lines')} in ${p.name} ${p.not_true === 1 ? 'isn’t' : 'aren’t'} true. Look at the first one.`, p.not_true === 1 ? 'Look at it' : 'Look at the first one', { part: p.name, page: l.page, line: l.number })) }
    const n = this.news(s)
    if (n.count) { const id = s.order.find(i => n.pages.has(i) || n.lines.has(i)); const np = n.pages.size, nl = [...n.lines.values()].reduce((t, l) => t + l.size, 0); list_.push(say('new', `${np && nl ? `${count(np, 'page', 'pages')} and ${count(nl, 'line', 'lines').toLowerCase()}` : np ? count(np, 'page', 'pages') : count(nl, 'line', 'lines')} ${np + nl === 1 ? 'is' : 'are'} new since ${day(n.since)}. Read ${np + nl === 1 ? 'it' : 'them'}.`, 'Read the first one', { page: id })) }
    const busy = p => s.working.some(j => j.part === p.name)
    if (!this.look) {
      const b = real.filter(p => !p.whole && !p.old && ['never_built', 'changed'].includes(p.state))
      for (const p of b) list_.push(say('build', p.beside ? yours(p.name) : p.state === 'changed' ? `${this.howMuch(s, p)} since ${p.name} was built. Build it again.` : p.builds.length ? `${p.name} isn’t in use yet. Build it.` : `${p.name} was never built. Build it.`, `Build ${p.beside ? 'a second ' : ''}${p.name}`, { part: p.name, busy: busy(p) }))
      for (const p of real) if (p.untried && p.state !== 'never_built' && (p.before || p.state !== 'unknown') && !b.includes(p)) list_.push(say('check', p.untried === p.lines.length && p.old ? `${already(p.name)} Check it.` : p.untried === p.lines.length ? `${p.whole ? 'The whole' : p.name} was built, and nobody has tried it yet. Have it checked.` : `Nobody has tried ${p.untried === 1 ? 'one line' : p.untried + ' lines'} in ${p.name} yet. Have ${p.untried === 1 ? 'it' : 'them'} checked.`, `Check ${p.name}`, { part: p.name, busy: busy(p) }))
      const h = real.filter(p => p.state === 'perhaps_changed'); if (h.length) list_.push(say('perhaps', `${h[0].why} Decide whether to build ${h.length === 1 ? h[0].name : 'them'} again.`, 'Look at it', { part: h[0].name, page: h[0].page, busy: busy(h[0]) }))
    }
    for (const p of real) { const l = p.lines.find(l => l.answer === null && !l.accepted); if (l) list_.push(say('to_look_at', `Nobody could tell whether ${p.cannot_tell === 1 ? 'one line' : p.cannot_tell + ' lines'} in ${p.name} ${p.cannot_tell === 1 ? 'is' : 'are'} true. Look yourself.`, 'Look at it', { part: p.name, page: l.page, line: l.number })) }
    const loose = this.lights(s).filter(l => l.loose > 0 && !l.old).sort((a, b) => b.loose - a.loose)
    if (loose.length) list_.push(say('loose', `The words of ${s.pages.get(loose[0].page).title} can be read in more than one way. Say what you mean.`, 'Look at them', { page: loose[0].page }))
    s.steps = list_
    const free = s.working.length ? list_.filter(x => !x.busy && x.what !== 'build') : list_
    if (free.length) return free[0]
    if (s.working.length) return say('wait', `${s.working.map(j => ({ build: 'Building', check: 'Checking', light: 'Asking about', explain: 'Explaining' }[j.kind]) + ' ' + (j.part || s.name)).join(', ')}. Nothing else has to be done until then.`, null)
    if (this.look || s.parts.some(p => p.state === 'unknown')) return say('look', real.every(p => p.state === 'unknown') ? 'Look around.' : 'There is nothing new. Look around.', null)
    return say('done', 'Everything is true. Use it, and write down what you miss.', 'Open it', { part: real.find(p => !p.whole)?.name })
  }
  howMuch(s, p) { // "You changed three lines"
    const c = p.changed; let n = 0
    for (const id of c.own) { const old = s.src.read(`.canon/builds/${p.inUse.number}/pages/${id}`); if (!old) { n = 0; break } const o = new Set(pages.read(old.toString()).lines.map(l => l.text)), now = s.pages.get(id)?.lines.map(l => l.text) || []; const came = now.filter(t => !o.has(t)).length, went = [...o].filter(t => !now.includes(t)).length; n += Math.max(came, went) }
    if (n) return count(n, 'line has changed', 'lines have changed')
    return p.why.replace(/ since this was built\.$/, '')
  }
  /* ---------- what is in the light ---------- */
  lights(s) {
    const out = []
    for (const id of s.order || []) {
      const r = s.light.rounds.filter(r => r.pages && id in r.pages).at(-1); if (!r) continue
      const t = r.things.filter(t => t.page === id), l = measure(r, t)
      out.push({ page: id, ...l, round: r.number, when: r.when, old: r.pages[id] !== sha(s.bytes.get(id)) })
    }
    return out
  }
  prepare() { // the folder that the app remembers in
    this.must()
    fs.mkdirSync(this.known('builds'), { recursive: true })
    const f = this.known('.gitignore'); let now = ''; try { now = fs.readFileSync(f, 'utf8') } catch { /* new */ }
    if (now !== IGNORE) write(f, IGNORE)
  }
}
class Shipped extends Folder { // Canon's own pages from the package, as if they lay in canon/
  constructor() { super(OWN) }
  at(p) { return p === 'canon' ? '' : p.startsWith('canon/') ? p.slice(6) : null }
  list(dir) { const a = this.at(dir); if (a === null) return []; return files(path.join(OWN, a)).map(f => dir + '/' + f) }
  read(p) { const a = this.at(p); if (a === null) return null; try { return fs.readFileSync(path.join(OWN, a)) } catch { return null } }
  dirs() { return [] }
  has(p) { return this.at(p) !== null && fs.existsSync(path.join(OWN, this.at(p))) }
}
export function measure(round, things) { // how loose and how red
  const one = t => { const by = t.sheets?.length || round.by || 0; if (!by) return null; const n = {}; for (const x of t.sheets) n[x.group] = (n[x.group] || 0) + 1; return { loose: 1 - Math.max(...Object.values(n)) / by, red: t.now ? 1 - (n[0] || 0) / by : undefined } }
  const all = things.map(one).filter(Boolean), reds = all.filter(x => x.red !== undefined), avg = (l, k) => l.reduce((t, x) => t + x[k], 0) / l.length, r3 = n => Math.round(n * 1000) / 1000
  return { by: round.by, loose: all.length ? r3(avg(all, 'loose')) : 0, ...(reds.length ? { red: r3(avg(reds, 'red')) } : {}) }
}
export const yours = name => `Your own ${name} stays as it is. Building makes a second one beside it, from these pages alone, so that you can see whether they say everything.`
export const already = name => `${name} is there already, and nobody has tried it yet.`
const shortPack = id => { const m = /^packs\/(.+)\.md$/.exec(id); return m ? 'the pack ' + m[1] : id }
export const list = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1)
export const sentence = s => { s = String(s || '').trim(); return !s || /[.!?”"]$/.test(s) ? s : s + '.' }
export function total(jobs) { const paid = jobs.filter(j => j.worker !== null && !['waiting'].includes(j.state) && j.cost !== undefined), k = paid.filter(j => typeof j.cost === 'number'); return k.length || !paid.length ? Math.round(k.reduce((t, j) => t + j.cost, 0) * 1e4) / 1e4 : null }
export function day(iso, now = new Date()) {
  const d = new Date(iso); if (isNaN(d)) return 'a while ago'
  const start = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), n = Math.round((start(now) - start(d)) / 864e5)
  if (n <= 0) return 'today'; if (n === 1) return 'yesterday'; if (n < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}
// What lies in the folder of a part that the app didn't put there, or that has changed since.
export function foreign(project, p) {
  const dir = project.path(p.rel), now = manifest(dir, p.skip), out = []
  if (!Object.keys(now).length) return out
  const was = p.inUse ? readJson(project.known('builds', String(p.inUse.number), 'files.json'), {}) : {}
  // A part can lie inside of another one, which may have put something there for the time being.
  let above = {}
  for (const q of project.last.parts) if (q !== p && !q.whole && q.inUse && p.folder && q.skip.some(x => (q.folder ? q.folder + '/' : '') + x === p.folder)) { const m = readJson(project.known('builds', String(q.inUse.number), 'files.json'), {}), at = q.folder ? p.folder.slice(q.folder.length + 1) : p.folder; for (const [f, h] of Object.entries(m)) if (f.startsWith(at + '/')) above[f.slice(at.length + 1)] = h }
  for (const [f, h] of Object.entries(now)) if (was[f] !== h && above[f] !== h) out.push({ file: f, how: f in was || f in above ? 'changed' : 'new', mark: h })
  return out
}
