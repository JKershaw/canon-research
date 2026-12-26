// Everything that can be done with a project without an AI. Each is called with the lock held.
import fs from 'node:fs'
import path from 'node:path'
import { load, overview, partNamed, inUse, standing, lineState, shared, changedSince, namedPacks, closure, above } from './model.js'
import { sort, picturesOf } from './folders.js'
import { ownCopy, folderName } from './copy.js'
import { Refusal, refuse, exists, readText, readJson, toJson, writeFile, walk } from './store.js'
import { sha, parse, alike, isPack, packName, relative, target, changed, merge } from './pages.js'
import { index, latest, keep, versions } from './history.js'
import { Folder, Repository, GitHub } from './sources.js'
import { address } from './git.js'
import { CANON, fromFolder, choose, placeOfPack, onLine, onDisk, ofProject } from './packs.js'
import { edit } from './json.js'
import * as work from './work.js'
import { stamped } from './review.js'

const file = (k, m, id) => path.join(k.root, m.base, id)
const own = (k, ...p) => path.join(k.canon, ...p)
const isText = (v, what) => { if (typeof v !== 'string') refuse('bad_input', `${what} is missing.`, 'Give it as text.') }

/** A name that a page may have. */
function pageName(k, m, text) {
  isText(text, 'The name of the page')
  const id = path.posix.normalize(text.replace(/\\/g, '/'))
  if (!id.endsWith('.md') || path.posix.isAbsolute(id) || id.startsWith('..') || id.split('/').some(s => s.startsWith('.') || !s || s.length > 200) || /[\x00-\x1f]/.test(id) || id === '.md')
    refuse('bad_input', `"${text}" can't be the name of a page.`, 'A page is a file inside the description that ends in .md, such as shop/prices.md.')
  const top = path.join(k.root, m.base)
  let dir = path.dirname(path.join(top, id))
  while (!exists(dir)) dir = path.dirname(dir)
  const real = fs.realpathSync(dir), base = exists(top) ? fs.realpathSync(top) : top
  if (exists(top) && real !== base && !real.startsWith(base + path.sep)) refuse('bad_input', `"${text}" leads out of the description.`, 'Choose another name.')
  return id
}

/** canon.json with other things in it. Whatever stays the same stays as somebody wrote it. */
const configFile = (k, m, next) => { const now = m.get('canon/canon.json')?.text; return { at: path.join(k.root, 'canon', 'canon.json'), data: now ? edit(now, next) : toJson(next) } }

// ---- pages

/** Writes pages, keeps every version, and does what follows from it. `pages` is a Map of page to text, or null for one that goes away. */
async function write(k, m, pages, { by = 'app', fits, more = [], config, files = [] } = {}) {
  const list = [], versions = []
  for (const [id, text] of pages) {
    const now = m.pages.get(id)
    if (now && now.text !== text) versions.push({ page: id, text: now.text, data: m.get(m.base + '/' + id).data, hash: now.hash, by: 'elsewhere' })
    versions.push({ page: id, text, by })
    if (text === null) { if (now) list.push({ at: file(k, m, id), gone: true }) } else if (now?.text !== text) list.push({ at: file(k, m, id), data: text })
    if (exists(own(k, 'drafts', id))) list.push({ at: own(k, 'drafts', id), gone: true })
  }
  if (config) list.push(configFile(k, m, config))
  k.commit([...list, ...files, ...keep(k, versions), ...more])
  const after = await k.model()
  if (fits) {
    // The page as it is now says what the software does already, for every build that was made from it.
    const jobs = []
    for (const part of after.parts) {
      const use = inUse(after, part.name)
      if (!use) continue
      const from = use.made_from ?? {}, also = { ...use.also_fits }
      let some = false
      for (const [id, text] of pages) {
        if (!(id in from) && !part.pages.includes(id) && !shared(after).includes(id)) continue
        const v = text === null ? null : after.pages.get(id).hash, had = Array.isArray(also[id]) ? also[id] : also[id] === undefined ? [] : [also[id]]
        if (from[id] === v || had.includes(v)) continue
        // Only if nothing else on the page has changed since it was built. Otherwise the part still needs building, whatever was answered last.
        const before = m.pages.get(id)?.hash ?? null
        if (!(before === (from[id] ?? null) || had.includes(before))) continue
        also[id] = [...had, v]; some = true
      }
      if (some) jobs.push(work.jobFile(k, { ...use, also_fits: also }))
    }
    k.commit(jobs)
  }
  // What somebody has changed themselves isn't new to them.
  await k.personal('projects.json', k.start(), all => {
    const e = all.find(p => k.mine(p))
    if (e?.seen?.pages) { const now = k.sight(after, e.seen.when).pages; for (const [id, text] of pages) {
      if (text === null) { delete e.seen.pages[id]; continue }
      if (!(id in now)) continue
      const was = m.pages.has(id) && e.seen.pages[id] !== undefined ? new Set(k.sight(m, '').pages[id].split(' ').filter(h => !e.seen.pages[id].split(' ').includes(h))) : new Set()
      e.seen.pages[id] = now[id].split(' ').filter(h => !was.has(h)).join(' ')
    } }
    return all
  }).catch(() => {})     // the page is saved, whatever is wrong with that list
  return after
}

export const unseen = (k, m) => { const last = latest(index(k)); return [...[...m.pages.values()].filter(p => last.get(p.id) !== p.hash), ...[...last].filter(([id, h]) => h && !m.pages.has(id)).map(([id]) => ({ id, text: null }))] }
/** Keeps the versions of pages that somebody changed with another program. */
export async function notice(k, m) {
  const list = unseen(k, m).map(p => ({ page: p.id, text: p.text, hash: p.hash, data: p.text === null ? null : m.get(m.base + '/' + p.id).data, by: 'elsewhere' }))
  if (!list.length || !m.pages.size) return
  const out = keep(k, list), last = out.pop()
  // Many at once: each file first, and then the one that says they are there.
  let at = 0
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (at < out.length) { const f = out[at++]; await fs.promises.mkdir(path.dirname(f.at), { recursive: true }); const h = await fs.promises.open(f.at, 'w'); try { await h.writeFile(f.data); await h.sync() } finally { await h.close() } }
  }))
  k.commit([last])
}
export function noticeSoon(k, m) {
  if (k.noticing || !unseen(k, m).length) return
  k.noticing = true
  setTimeout(() => { k.noticing = false; if (!k.ended) k.notice(m).catch(() => {}) }, 150)
}

const all = {}
export { all }

all.save = async (k, { page, text, was, fits }, m) => {
  const id = pageName(k, m, page)
  isText(text, 'The text of the page')
  const now = m.pages.get(id)
  if (was !== undefined && was !== null && was !== (now?.hash ?? null)) {
    if (now?.text === text) return { page: id, hash: now.hash }
    k.commit([{ at: own(k, 'drafts', id), data: text }])   // neither version is lost
    refuse('changed', now ? `${id} has been changed elsewhere since you began.` : `${id} isn't there any more.`, 'Look at both, and save again what you want. Yours is kept as a draft.', { text: now?.text ?? null, hash: now?.hash ?? null })
  }
  const after = await write(k, m, new Map([[id, text]]), { fits })
  return { page: id, hash: after.pages.get(id)?.hash ?? sha(text) }
}

all.draft = async (k, { page, text }, m) => {
  const id = pageName(k, m, page), at = own(k, 'drafts', id)
  if (text === null || text === undefined) { if (exists(at)) k.commit([{ at, gone: true }]) } else { isText(text, 'The text'); k.commit([{ at, data: text }]) }
  return { page: id }
}

/** Changes the links in a text. `f` gets where each leads and gives the new address, null to keep only its words, or undefined to leave it. */
function relink(text, f) {
  const { code } = parse(text)
  return text.split('\n').map((row, i) => {
    if (code.has(i + 1)) return row
    // Whichever begins first counts: a link in code is code, and code in a link belongs to the link.
    return row.replace(/`+[^`]*`+|(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\]\((\s*<?)([^)\s>]+)(>?[^)]*)\)/g, (whole, img, words, a, to, z) => {
      if (to === undefined) return whole
      const next = f(to)
      return next === undefined ? whole : next === null ? words : `${img}[${words}](${a}${next}${z})`
    })
  }).join('\n')
}

/** New names for pages everywhere that something is remembered about them. */
function rename(k, m, names, texts) {
  const at = id => names.get(id) ?? id, words = (id, l) => texts.get(id)?.get(l) ?? l
  const line = a => ({ ...a, page: at(a.page), ...(typeof a.line === 'string' ? { line: words(a.page, a.line) } : {}) })
  const lists = o => Object.fromEntries(Object.entries(o).map(([part, l]) => [part, l.map(line)]))
  const out = [], put = (name, old, now) => { if (JSON.stringify(old) !== JSON.stringify(now)) out.push({ at: own(k, name), data: toJson(now) }) }
  put('answers.json', m.answers, lists(m.answers))
  put('decided.json', m.decided, lists(m.decided))
  put('decide.json', m.decide, m.decide.map(i => ({ ...i, about: i.about?.map(line), answers: i.answers?.map(a => (a.changes ? { ...a, changes: a.changes.map(c => ({ ...c, page: at(c.page), ...(c.old ? { old: words(c.page, c.old) } : {}) })) } : a)) })))
  put('said.json', m.said, m.said.map(s => (s.about ? { ...s, about: Array.isArray(s.about) ? s.about.map(line) : line(s.about) } : s)))
  put('light/light.json', m.light, { ...m.light, rounds: m.light.rounds.map(r => ({ ...r, pages: Object.fromEntries(Object.entries(r.pages ?? {}).map(([id, h]) => [at(id), h])), things: r.things.map(t => ({ ...t, page: at(t.page), lines: t.lines?.map(l => words(t.page, l)) })) })) })
  return out
}

all.move = async (k, { page, to, try: only }, m) => {
  const id = k.pageOf(m, page).id
  isText(to, 'Where it goes')
  let goal = to.endsWith('.md') || to.endsWith('/') ? to : to + '.md'
  if (goal.endsWith('/')) goal = goal.slice(0, -1) + '.md'
  if (m.pages.has(goal) && goal !== id) goal = goal.slice(0, -3) + '/' + path.posix.basename(id)
  goal = pageName(k, m, goal)
  if (goal === id) refuse('bad_input', `${id} is there already.`, 'Give another name, or the page that it goes into.')
  const from = id.slice(0, -3) + '/', into = goal.slice(0, -3) + '/'
  if (goal.startsWith(from)) refuse('bad_input', 'A page can\'t go into itself, or into one that is inside it.', 'Choose another page.')
  // Whatever lies in the page's own folder goes along.
  const names = new Map([[id, goal]]), files = []
  const every = [...m.index.keys()].filter(p => p.startsWith(m.base + '/')).map(p => p.slice(m.base.length + 1))
  for (const p of every) if (p.startsWith(from)) names.set(p, into + p.slice(from.length))
  for (const n of names.values()) if (every.includes(n) && !names.has(n)) refuse('bad_input', `There is a ${n} already.`, 'Choose another name, or move that one first.')
  const texts = new Map(), pages = new Map(), changedPages = []
  for (const [p, now] of m.pages) {
    const here = names.get(p) ?? p
    const next = relink(now.text, link => {
      const t = target(p, link)
      if (t === null || (!m.pages.has(t) && !every.includes(t) && !names.has(t))) { return here === p || t === null || path.posix.dirname(here) === path.posix.dirname(p) ? undefined : relative(here, t) + (/[#?].*$/.exec(link)?.[0] ?? '') }
      const goalOf = names.get(t) ?? t
      if (goalOf === t && path.posix.dirname(here) === path.posix.dirname(p)) return undefined
      return relative(here, goalOf) + (/[#?].*$/.exec(link)?.[0] ?? '')
    })
    if (here !== p) pages.set(p, null)
    if (here !== p || next !== now.text) pages.set(here, next)
    if (next !== now.text) {
      changedPages.push(here)
      const a = now.lines, b = parse(next).lines
      if (a.length === b.length) texts.set(p, new Map(a.map((l, i) => [l.text, b[i].text])))
    }
  }
  const answer = { page: goal, changed: changedPages.filter(p => p !== goal) }
  if (only) return answer
  for (const [a, b] of names) if (!a.endsWith('.md')) files.push({ at: file(k, m, b), data: (await k.source.many([m.base + '/' + a])).get(m.base + '/' + a) }, { at: file(k, m, a), gone: true })
  const c = structuredClone(m.config)
  const at = v => names.get(v) ?? v
  if (c.first) c.first = at(c.first); else if (m.first === id) c.first = goal
  if (c.meet) c.meet = at(c.meet)
  if (c.parts) c.parts = c.parts.map(p => ({ ...p, page: at(p.page) }))
  // A new name changes nothing about what was built, if it fitted before.
  const fitted = m.parts.every(p => { const u = inUse(m, p.name); return !u || !changedSince(m, p, u).own.some(x => pages.has(x)) })
  await write(k, m, pages, { fits: fitted, files, more: rename(k, m, names, texts), ...(JSON.stringify(c) !== JSON.stringify(m.config) ? { config: c } : {}) })
  tidyFolders(path.join(k.root, m.base, from))
  return answer
}
function tidyFolders(dir) { try { for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isDirectory()) tidyFolders(path.join(dir, d.name)); fs.rmdirSync(dir) } catch {} }

all.remove = async (k, { page, try: only }, m) => {
  const id = k.pageOf(m, page).id
  if (id === m.first) refuse('bad_input', `${id} is the page about the whole.`, 'Say first that another page is about the whole, or delete the folder canon/ yourself.')
  const part = m.config.parts?.find(p => p.page === id)
  if (part) refuse('bad_input', `${id} is the page of the part ${part.name}.`, 'Take that part out of canon.json first.')
  const pages = new Map([[id, null]]), list = []
  for (const [p, now] of m.pages) if (p !== id) {
    const next = relink(now.text, link => (target(p, link) === id ? null : undefined))
    if (next !== now.text) { pages.set(p, next); list.push(p) }
  }
  if (!only) await write(k, m, pages, m.config.meet === id ? { config: { ...m.config, meet: undefined } } : {})
  return { changed: list }
}

all.back = async (k, { page, when }, m) => {
  const id = pageName(k, m, page)
  const list = await versions(k, m, id)
  const w = String(when ?? '').trim().replace(' ', 'T')
  const local = v => { const d = new Date(v.when); return new Date(d - d.getTimezoneOffset() * 60000).toISOString() }
  const v = !when ? list.find(v => v.text !== m.pages.get(id)?.text) : list.find(v => v.when === when) ?? list.find(v => local(v).startsWith(w)) ?? list.find(v => v.when.startsWith(w))
  if (!v) refuse('not_found', when ? `There is no version of ${id} from ${when}.` : `There is no earlier version of ${id}.`, list.length ? 'These are there: ' + list.slice(0, 20).map(v => v.when).join(', ') : 'Neither the app nor git has seen one.')
  const after = await write(k, m, new Map([[id, v.text]]))
  return { page: id, when: v.when, hash: after.pages.get(id)?.hash }
}

/** Copies the pages that lie loose in the folder into the description, with their folders and pictures. The old ones stay. */
async function usePages(k, m) {
  if (m.pages.size) refuse('bad_input', 'There is a description in this folder already.', 'Copy the page into it yourself.')
  if (!m.loose.length) refuse('bad_input', `There are no pages in ${k.root}.`, 'Say in a sentence what you would like to make.')
  const files = picturesOf(k.root, m.loose).map(p => ({ at: file(k, m, p), data: fs.readFileSync(path.join(k.root, p)) }))
  const after = await write(k, m, new Map(m.loose.map(p => [pageName(k, m, p.file.replace(/\.(md|markdown)$/i, '.md')), p.text.replace(/(\]\([^)#\s:]+)\.markdown(?=[)#])/gi, '$1.md')])), { files })
  await k.list(after)
  return { page: after.first, pages: [...after.pages.keys()], says: `From now on the pages in ${m.base}/ are the ones that count. The old ones are still where they were, and nobody reads them any more.` }
}

all.new = async (k, { sentence, pages }, m) => {
  if (pages) return usePages(k, m)
  isText(sentence, 'The sentence')
  if (!sentence.trim()) refuse('bad_input', 'There is nothing written yet.', 'Say in a sentence what you would like to make.')
  if (m.pages.size) refuse('bad_input', 'There is a description in this folder already.', 'Change its pages, or use another folder.')
  if (sort(k.root) === 'elsewhere' && !exists(path.join(k.root, 'canon'))) refuse('bad_input', `${k.root} has nothing to do with software, so nothing was put there.`, 'Make a folder for it, and begin there.')
  const base = path.basename(k.root)
  const id = (base.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'project') + '.md'
  const title = base.replace(/[-_]+/g, ' ').trim() || 'Project'
  await write(k, m, new Map([[id, `# ${title[0].toUpperCase() + title.slice(1)}\n\n${sentence.trim()}\n`]]))
  await k.list(await k.model())
  return { page: id }
}

/** Makes a new folder somewhere on this computer, for a project of its own. */
all.folder = async (k, { at, name }) => {
  isText(at, 'Where the folder goes'); isText(name, 'The name of the folder')
  const one = folderName(name)
  const full = path.join(path.resolve(at), one)
  if (exists(full)) refuse('bad_input', `There is a ${one} in ${path.resolve(at)} already.`, 'Choose another name, or open that one.')
  if (!exists(path.resolve(at))) refuse('not_found', `There is no folder ${at}.`, 'Choose another one.')
  fs.mkdirSync(full)
  return { place: full }
}

all.copy = async (k, input) => {
  if (!k.looking) refuse('bad_input', 'This is a folder of your own already.', 'Change its pages as you like.')
  return ownCopy(k, input)
}

const config = (k, m, more) => configFile(k, m, { ...m.config, ...more })

all.first = async (k, { page }, m) => {
  const id = k.pageOf(m, page).id
  if (k.looking) await k.personal('projects.json', k.start(), all => { let e = all.find(p => k.mine(p)); if (!e) all.push(e = { name: '', place: k.place, ...(k.branch ? { branch: k.branch } : {}) }); e.first = id; e.name = m.pages.get(id).title; return all })
  else k.commit([config(k, m, { first: id })])
  await k.list(await k.model())
  return { first: id }
}

// ---- what was built

function suggest(k, m) {
  if (m.config.parts?.length) return m.config.parts
  const root = path.join(k.root, m.made)
  let dirs = []
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules').map(d => d.name).sort() } catch {}
  const found = dirs.map(name => ({ name, page: m.order.find(id => id !== m.first && !isPack(id) && packName(id).toLowerCase() === name.toLowerCase()) })).filter(p => p.page)
  if (!found.length) return [{ name: packName(m.first), page: m.first, folder: '' }]
  return found.map(p => ({ name: p.name, page: p.page, folder: p.name }))
}

all.adopt = async (k, { parts }, m) => {
  if (m.kind !== 'described') partNamed(m, '*')
  if (!parts) return { parts: suggest(k, m) }
  if (!Array.isArray(parts)) refuse('bad_input', 'The parts are a list.', 'Ask without parts for a suggestion.')
  const known = suggest(k, m)
  const list = parts.map(p => (typeof p === 'string' ? known.find(s => s.name.toLowerCase() === p.toLowerCase()) ?? partNamed(m, p) : p)).map(({ name, page, folder, needs }) => ({ name, page, folder, ...(needs ? { needs } : {}) }))
  for (const p of list) if (typeof p.name !== 'string' || typeof p.page !== 'string') refuse('bad_input', 'Each part has a name and a page.', 'Ask without parts for a suggestion.')
  for (const p of list) if (!m.pages.has(p.page)) refuse('not_found', `The part ${p.name} names the page ${p.page}, and there is none.`, 'Name a page that is there.')
  const single = !m.config.parts?.length && (list.length === 0 || (list.length === 1 && list[0].page === m.first && !list[0].folder))
  if (!single) {
    const old = m.config.parts ?? []
    const next = { parts: [...old.map(o => { const n = list.find(p => p.name === o.name); return n ? { ...o, ...n, needs: n.needs ?? o.needs } : o }), ...list.filter(p => !old.some(o => o.name === p.name))] }
    const file = path.join(k.root, 'canon', 'canon.json'), before = readText(file)
    if (JSON.stringify(next.parts) !== JSON.stringify(old)) k.commit([config(k, m, next)])
    try { m = await k.model() } catch (e) { k.commit([before === null ? { at: file, gone: true } : { at: file, data: before }]); throw e }
  }
  const done = [], empty = []
  for (const part of single ? m.parts : m.parts.filter(p => list.some(l => l.name === p.name))) {
    if (!exists(path.join(k.root, part.at))) { empty.push(part.at); continue }
    done.push({ part: part.name, number: await work.adopt(k, await k.model(), part) })
  }
  if (!done.length) refuse('not_found', `There is nothing in ${empty.join(', ')}.`, 'Put what was built there first, or have it built.')
  return { parts: list.length ? list : suggest(k, m), jobs: done.map(d => d.number), ...(empty.length ? { empty } : {}) }
}

all.use = async (k, { part, number, round, before, day, pages, agreed }, m) => {
  const uses = work.usesOf(m)
  let numbers = [], out = []
  const at = when => { const now = new Map(); for (const u of uses) if (u.when <= when) now.set(u.part, u.number); return now }
  if (round !== undefined && round !== null) {
    const list = m.jobs.filter(j => j.kind === 'build' && j.round === Number(round))
    if (!list.length) refuse('not_found', `There is no round ${round} in which something was built.`, 'The list of rounds has all numbers.')
    if (before) {
      const mine = new Set(list.map(j => j.number)), first = uses.find(u => mine.has(u.number))
      if (!first) refuse('not_found', `Nothing of round ${round} was ever in use.`, 'So what was in use before it still is.')
      const then = new Map(); for (const u of uses) { if (u === first) break; then.set(u.part, u.number) }
      for (const p of new Set(list.map(j => j.part))) { if (then.get(p)) numbers.push(then.get(p)); else out.push(p) }
    } else {
      const best = new Map()
      for (const j of list) if (j.state === 'done' && k.hasMade(j.number)) { const u = uses.findLast(u => u.number === j.number), old = best.get(j.part); if (!old || (u && (!old.u || u.when > old.u.when)) || (!u && !old.u)) best.set(j.part, { j, u }) }
      numbers = [...best.values()].map(b => b.j.number)
    }
  } else if (day) {
    const end = new Date(/^\d{4}-\d\d-\d\d$/.test(day) ? day + 'T23:59:59.999' : day)
    if (isNaN(end)) refuse('bad_input', `"${day}" isn't a day.`, 'Write it like 2026-12-24.')
    const then = at(end.toISOString())
    numbers = m.parts.filter(p => !part || p === partNamed(m, part)).map(p => then.get(p.name)).filter(Boolean)
    if (!numbers.length) refuse('not_found', `Nothing was in use at the end of ${day}.`, 'Choose a later day.')
  } else if (number !== undefined && number !== null) {
    const j = m.job(number)
    if (!j || j.kind !== 'build') refuse('not_found', `There is no build with the number ${number}.`, 'The list of jobs has all numbers.')
    if (part !== undefined && part !== null && partNamed(m, part).name !== j.part) refuse('bad_input', `Build ${number} is one of ${j.part} and not of ${part}.`, 'Look at the numbers again.')
    numbers = [j.number]
  } else {
    const p = partNamed(m, part), j = k.previous(m, p.name)
    if (p.whole) refuse('bad_input', 'The whole has no build of its own.', 'Name a part, a round or a day.')
    if (!j) refuse('not_found', `There is no earlier build of ${p.name} that is still kept.`, 'Every version of its pages is, so it can be built from those again.')
    numbers = [j.number]
  }
  const gone = numbers.filter(n => !k.hasMade(n) && !work.waitsInFolder(k, n))
  if (gone.length && !(pages && gone.length === numbers.length)) refuse('not_found', `What build ${gone.join(' and ')} made isn't kept any more. The app keeps the last five of each part that were in use.`, 'The pages of that day are still there. Put those back alone, and have it built again.', { numbers: gone })
  let restored = []
  if (!gone.length) await work.place(k, numbers, { agreed: (agreed ?? []).includes?.('replace'), out })
  if (pages) restored = await pagesOf(k, await k.model(), numbers)
  return { used: gone.length ? [] : numbers.map(n => ({ part: m.job(n).part, number: n })), ...(out.length ? { out } : {}), ...(pages ? { pages: restored } : {}), ...(gone.length ? { why: 'What was built then isn\'t kept any more, so only its pages were put back.' } : {}) }
}
/** Puts back the pages that these builds were made from. */
async function pagesOf(k, m, numbers) {
  const next = new Map()
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const job = m.job(n), at = own(k, 'builds', String(n), 'pages'), part = m.parts.find(p => p.name === job.part)
    if (!exists(at)) continue
    const then = new Set([...walk(at).keys()].filter(p => p.endsWith('.md')))
    for (const id of Object.keys(job.made_from ?? {})) if (then.has(id)) next.set(id, readText(path.join(at, id)))
    for (const id of part?.pages ?? []) if (!then.has(id)) next.set(id, null)
  }
  for (const [id, text] of [...next]) if (m.pages.get(id)?.text === text || (text === null && !m.pages.has(id))) next.delete(id)
  if (next.size) await write(k, m, next)
  return [...next.keys()]
}

// ---- answers and decisions

function lineAt(m, name, line, text) {
  const part = partNamed(m, name), l = m.lines.get(part.name).find(l => l.number === Number(line))
  if (text !== undefined && text !== null && l?.text !== text) refuse('changed', `Line ${line} of ${part.name} has another text now.`, 'Look at it again, and then answer.', { text: l?.text ?? null })
  if (!l) refuse('not_found', `${part.name} has no line ${line}.`, `Its lines go from 1 to ${m.lines.get(part.name).length}.`)
  return { part, l }
}
function answerEntry(m, part, l, more) {
  const s = standing(m, part), now = s.lines.find(x => x.number === l.number)
  return { page: l.page, line: l.text, answer: now?.answer ?? null, ...(now?.saw ? { saw: now.saw } : {}), ...(now?.picture ? { picture: now.picture } : {}), by: 'person', build: s.use?.number ?? null, check: null, when: new Date().toISOString(), ...more }
}
const about = (i, l) => i.about?.some(a => a.page === l.page && a.line === l.text)

all.answer = async (k, { part: name, line, text, accept, mend, is, saw }, m) => {
  const { part, l } = lineAt(m, name, line, text)
  if ([accept !== undefined, mend === true, is !== undefined].filter(Boolean).length !== 1 && !(mend === true && is === false && accept === undefined)) refuse('bad_input', 'It isn\'t clear what the answer is.', 'Give one of accept, mend and is.')
  const more = accept !== undefined ? { accepted: String(accept).trim() } : mend ? { answer: false, mend: true } : { answer: is }
  if (accept !== undefined && (typeof accept !== 'string' || !accept.trim())) refuse('bad_input', 'A line is accepted with a reason.', 'Say why it is all right as it is.')
  if (is !== undefined && typeof is !== 'boolean') refuse('bad_input', 'An answer is true or false.', 'Give one of the two.')
  const entry = { ...answerEntry(m, part, l, more), ...(await stamped(k)) }
  if (saw) entry.saw = String(saw)
  const answers = { ...m.answers, [part.name]: [...(m.answers[part.name] ?? []), entry] }
  const decide = m.decide.map(i => (['open', 'later'].includes(i.state) && ['not_true', 'cannot_tell'].includes(i.kind) && i.about.length === 1 && about(i, l) ? { ...i, state: 'settled', answer: accept !== undefined ? 'accept' : mend ? 'build' : String(is) } : i))
  k.commit([{ at: own(k, 'answers.json'), data: toJson(answers) }, { at: own(k, 'decide.json'), data: toJson(decide) }, ...work.saidFile(k, m, [{ ...entry, page: l.page }])])
  work.sweep(k, await k.model())
  return { part: part.name, number: l.number, page: l.page, text: l.text }
}

const WEIGHT = { not_true: 1, contradiction: 2, said: 3, light: 4, cannot_tell: 5, packs: 6, decided: 7 }
/** Whether a thing to decide is still about something that is there. */
export function stands(m, o, i) {
  if (i.kind === 'round') return !m.jobs.some(j => j.round === i.round && j.kind === 'build' && (j.in_use || j.was_in_use))   // somebody has put it in use in another way
  if (i.job) return true           // a sorter wrote it
  if (i.kind === 'packs') return true
  return (i.about ?? []).every(a => {
    if (!m.pages.has(a.page)) return false
    if (!a.line) return true
    if (!['not_true', 'cannot_tell'].includes(i.kind)) return m.pages.get(a.page).lines.some(l => l.text === a.line)
    const l = o.list.flatMap(s => s.lines).find(l => l.page === a.page && l.text === a.line)
    return !!l && !l.accepted && !l.mend && (i.kind === 'not_true' ? l.answer === false : l.answer === null)
  })
}
/** Of what builders had to decide, at most three are on the list at a time. */
const AT_ONCE = 3
export function openThings(m, o) { let n = 0; return waiting(m, o).filter(i => i.kind !== 'decided' || (!i.aside && n++ < AT_ONCE)) }
/** The others, which were decided for the owner and can be looked at. */
export function decidedForThem(m, o) { const shown = new Set(openThings(m, o)); return waiting(m, o).filter(i => i.kind === 'decided' && !shown.has(i)) }
function waiting(m, o) {
  const lines = new Map(o.list.flatMap(s => s.lines).map(l => [l.page + '\n' + l.text, l]))
  const first = i => { const hit = i.about?.map(a => lines.get(a.page + '\n' + a.line)).filter(Boolean) ?? []; return hit.some(l => l.firm && l.answer === false && !l.accepted) ? 0 : 1 }
  return m.decide.filter(i => i.state === 'open' && stands(m, o, i)).map((i, n) => [i, first(i), i.job ? 0 : 1, i.job ? n : WEIGHT[i.kind] ?? 9, n]).sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[3] - b[3] || a[4] - b[4]).map(x => x[0])
}

const rowsOf = text => (text ?? '').split(/\r\n|\n/).map(row => row.trim()).filter(Boolean)
/** Whether a page says already what a change would write: all of its new rows, and none of the old ones that it takes away. */
function saysAlready(text, { old, new: next }) {
  const rows = new Set(rowsOf(text)), now = rowsOf(next), flat = t => ' ' + t.replace(/\s+/g, ' ').trim() + ' '
  const gone = rowsOf(old).filter(row => !now.includes(row)), there = now.every(row => rows.has(row)) || (now.length > 0 && flat(text).includes(flat(next)))
  if (!now.length) return !!old && !text.includes(old) && !flat(text).includes(flat(old))
  return there && gone.every(row => !rows.has(row))
}
/** The same change for a page whose old words are others now: it takes the place of the row that is most like them, or it is a new line. */
function broughtUp(text, change) {
  const old = rowsOf(change.old), now = rowsOf(change.new), rows = text.split(/\r\n|\n/).filter(row => row.trim() && !/^#/.test(row.trim()))
  const [near] = rows.map(row => [alike(row, old[0] ?? ''), row]).filter(([like]) => like > 0.35).sort((a, b) => b[0] - a[0])[0]?.slice(1) ?? []
  // What only added something after the old words adds it after those that stand there now, and doesn't bring back the old ones.
  const more = now.length > old.length && old.every((row, i) => row === now[i]) ? change.new.split('\n').slice(-(now.length - old.length)).join('\n') : null
  if (!near) return { ...change, old: null, new: (more ?? change.new).trim() }
  // A change that names only the words, without the sign of the point, leaves that sign where it is.
  const mark = /^\s*(?:[-*+]|\d+[.)])\s+/, bare = mark.test(near) && !mark.test(change.old ?? '') ? near.replace(mark, '') : null
  if (bare !== null) return { ...change, old: bare, new: more === null ? change.new.replace(mark, '') : bare + '\n' + more }
  return { ...change, old: near, new: more === null ? change.new : near + '\n' + more }
}

/** Puts new words in place of old ones. A thing without old words is a new line. */
function apply(m, list) {
  const next = new Map()
  for (const c of list) {
    const now = next.get(c.page) ?? m.pages.get(c.page)?.text ?? null
    // Somebody has written it there already, so nothing is left to do.
    if (now !== null && saysAlready(now, c)) { next.set(c.page, now); continue }
    if (c.old) {
      if (now === null || !now.includes(c.old)) {
        // The same words, but over several rows on the page.
        // A quote or a block of code that belongs to them stays as it is, if it isn't among the words that change.
        const known = now === null ? [] : parse(now).lines.map(l => ({ ...l, text: l.own ?? l.text, end: l.ownEnd ?? l.end, all: l.text, last: l.end }))
        const whole = known.find(l => l.all === c.old && l.all !== l.text && !l.apart), l = whole ? { ...whole, text: whole.all, end: whole.last } : known.find(l => l.text === c.old || l.text.includes(c.old))
        if (!l) refuse('changed', `The words that this would change on ${c.page} have been changed in the meantime.`, 'Look at the page as it is now, and answer again.', { text: now, page: c.page })
        const rows = now.split('\n'), head = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?/.exec(rows[l.row - 1])[0]
        rows.splice(l.row - 1, l.end - l.row + 1, head + l.text.replace(c.old, () => c.new ?? ''))
        next.set(c.page, rows.join('\n'))
      } else next.set(c.page, now.replace(c.old, () => c.new ?? ''))
    } else if (now === null) next.set(c.page, c.new.endsWith('\n') ? c.new : c.new + '\n')
    else {
      const points = /\n[-*] [^\n]*\n*$/.test(now), line = c.new.trim()
      next.set(c.page, now.trimEnd() + (points && !/^[-*#]|^Made /.test(line) ? '\n- ' : points && /^[-*] /.test(line) ? '\n' : '\n\n') + line + '\n')
    }
  }
  return next
}

/** said.json after what somebody said has come this far. Two people can have spoken about the same line, so only one of them is meant. */
function saidIs(k, m, item, more) {
  if (item.kind !== 'said') return []
  const near = (a, b) => a.page === b.page && (a.line == null || b.line == null || a.line === b.line), waits = s => s.state === 'to_decide'
  let at = m.said.findIndex(s => waits(s) && s.thing === item.number)
  if (at < 0) at = m.said.findIndex(s => waits(s) && s.thing === undefined && [s.about ?? []].flat().some(a => item.about?.some(b => near(a, b))))
  return at < 0 ? [] : [{ at: own(k, 'said.json'), data: toJson(m.said.map((s, i) => (i === at ? { ...s, ...more } : s))) }]
}

all.decide = async (k, { number, answer, changes, fits, agreed }, m) => {
  const item = m.decide.find(i => i.number === Number(number))
  if (!item) refuse('not_found', number == null ? 'It isn\'t said which thing is decided.' : `There is nothing to decide with the number ${number}.`, 'The list has the numbers.')
  if (['settled', 'dropped'].includes(item.state)) refuse('bad_input', `That was ${item.state === 'settled' ? 'decided' : 'thrown away'} already.`, 'Change the page if you see it differently now.')
  const text = String(answer ?? '').trim()
  if (!text) refuse('bad_input', 'There is no answer.', 'Give the letter of one, later, drop, or words of your own.')
  const letter = text.toLowerCase()
  const save = (more, files = [], list) => k.commit([{ at: own(k, 'decide.json'), data: toJson((list ?? m.decide).map(i => (i.number === item.number ? { ...i, ...more } : i))) }, ...files])
  if (letter === 'later' || letter === 'drop') { save({ state: letter === 'later' ? 'later' : 'dropped' }, letter === 'drop' ? saidIs(k, m, item, { state: 'settled' }) : []); work.sweep(k, await k.model()); return { ...item, state: letter === 'later' ? 'later' : 'dropped' } }
  const chosen = item.answers?.find(a => a.letter.toLowerCase() === letter)
  if (!chosen && /^[a-z]$/.test(letter)) refuse('bad_input', `There is no answer ${text}.`, 'These are there: ' + (item.answers ?? []).map(a => a.letter).join(', '))
  const does = chosen?.does ?? null, now = { state: 'settled', answer: chosen ? chosen.letter : text }
  // Only the words of this answer, or those that somebody has put in their place, go onto a page.
  const list = !chosen || chosen.changes || does === 'change' || does === 'keep' ? changes ?? chosen?.changes ?? [] : []
  const lines = (item.about ?? []).flatMap(a => { for (const [name, l] of m.lines) { const hit = l.find(l => l.page === a.page && l.text === a.line); if (hit && (name === '*' || m.parts.some(p => p.name === name))) return [{ part: partNamed(m, name), l: hit }] } return [] })
  if (does === 'use' && item.kind === 'round') { const r = await all.use(k, { round: item.round, agreed }, m); m = await k.model(); save(now); work.sweep(k, await k.model()); return { ...item, ...now, needs: null, used: r } }
  let same = false
  const files = [], answers = structuredClone(m.answers), rev = await stamped(k)
  const say = more => { for (const { part, l } of lines) (answers[part.name] ??= []).push({ ...answerEntry(m, part, l, more), ...rev }) }
  if (does === 'right') say({ answer: true })
  if (does === 'accept') say({ accepted: chosen.text })
  if (does === 'build') say({ answer: false, mend: true })
  if (JSON.stringify(answers) !== JSON.stringify(m.answers)) files.push({ at: own(k, 'answers.json'), data: toJson(answers) })
  if (item.kind === 'decided') {
    const decided = structuredClone(m.decided)
    // A sorter puts it in its own words, and there can be several about one page. Only the one that is meant is answered.
    const fits = Object.values(decided).flat().filter(d => !d.answer && item.about?.some(a => a.page === d.page && (a.line ?? null) === (d.line ?? null)) && (item.asked === undefined || item.asked === d.asked))
    const meant = item.asked !== undefined || fits.length < 2 ? fits : [fits.map(d => [alike(d.asked + ' ' + d.decided, item.text), d]).sort((a, b) => b[0] - a[0])[0][1]]
    for (const d of meant) d.answer = does === 'keep' ? 'keep' : chosen ? chosen.text : text
    files.push({ at: own(k, 'decided.json'), data: toJson(decided) })
  }
  // Words of one's own without a change to a page wait for somebody who writes one.
  if (!chosen && !list.length) files.push({ at: own(k, 'said.json'), data: toJson([...m.said, { when: new Date().toISOString(), text, picture: null, state: 'waiting', about: item.about?.[0] ?? null }]) })
  if (item.kind === 'packs' && item.packs && (does === 'keep' || (!chosen && list.length))) {
    for (const [part, names] of Object.entries(item.packs ?? {})) await all.pack(k, { name: names, parts: [part], keep: true }, await k.model())
    m = await k.model()
    save(now, files)
  } else if (list.length) {
    let next
    try { next = apply(m, list) } catch (error) {
      // It was agreed to for other words than those that stand there now. From now on it is shown for these, and can be answered.
      if (error.code === 'changed' && chosen && m.pages.has(error.page)) {
        const up = list.map(c => { const text = m.pages.get(c.page)?.text; if (text === undefined) return c; try { apply(m, [c]); return c } catch { return broughtUp(text, c) } })
        // The other answers to it are about the same words, so they are brought up to date too.
        const fit = c => { const text = m.pages.get(c.page)?.text; if (text === undefined) return c; try { apply(m, [c]); return c } catch { return broughtUp(text, c) } }
        save({ answers: item.answers.map(a => (a === chosen ? { ...a, changes: up } : a.changes ? { ...a, changes: a.changes.map(fit) } : a)) })
      }
      throw error
    }
    same = [...next].every(([id, now]) => m.pages.get(id)?.text === now)
    for (const id of next.keys()) pageName(k, m, id)
    await write(k, m, next, { fits: fits ?? does === 'keep', more: [{ at: own(k, 'decide.json'), data: toJson(m.decide.map(i => (i.number === item.number ? { ...i, ...now } : i))) }, ...files.filter(f => !f.at.endsWith('decide.json'))] })
  } else save(now, files)
  // What somebody said is on its way once it was decided.
  const m2 = await k.model()
  if (item.kind === 'said') {
    // Every line that was added or changed for it. It is right once all of them have been tried from now on.
    const lines = list.flatMap(c => { const had = new Set(rowsOf(c.old)); return rowsOf(c.new).filter(row => !had.has(row)).map(row => ({ page: c.page, line: parse('- ' + row.replace(/^([-*+]|\d+\.)\s+/, '')).lines[0]?.text ?? null })).filter(a => a.line) })
    const goes = does === 'build' || lines.length > 0, since = new Date().toISOString()
    // Without a line of its own, only the person can say that it is right. What makes no difference to them is settled without a word.
    k.commit(saidIs(k, m2, item, goes ? { state: 'to_build', since, ...(lines.length ? { about: lines.length === 1 ? lines[0] : lines } : {}) } : { state: 'settled', ...(does === 'right' ? { settled: since } : {}) }))
  }
  work.sweep(k, m2)
  // What follows from it: words that are so already only have to be tried, and what is new has to be built.
  const about = new Set(list.map(c => c.page)), built = m2.parts.some(p => p.pages.some(id => about.has(id)) && inUse(m2, p.name))
  const changed = m2.parts.some(p => p.pages.some(id => about.has(id)) && standing(m2, p).state === 'changed')
  if (same) return { ...m2.decide.find(i => i.number === item.number), already: true, needs: changed ? 'build' : null }
  // It does that already, but something else on the page has changed, so it has to be built all the same.
  if (list.length && built && changed && (fits ?? does === 'keep')) return { ...m2.decide.find(i => i.number === item.number), needs: 'build', besides: true }
  return { ...m2.decide.find(i => i.number === item.number), needs: does === 'build' || (list.length && !(fits ?? does === 'keep')) ? 'build' : list.length && built && item.kind !== 'packs' ? 'check' : null }
}

// ---- packs

export const names = (id, page, pack) => page.packs.some(l => !/without|goes/.test(l.how) && (l.links.some(x => { const t = target(id, x.to); return t && isPack(t) && packName(t) === pack.name }) || l.names.some(n => n.toLowerCase() === pack.title.toLowerCase() || n.toLowerCase() === pack.name)))
  || page.links.some(l => target(id, l.to) === 'packs/' + pack.name + '.md')

/** Gets the packs of another project, fetching it first if it is somewhere else. */
async function elsewhere(k, text) {
  const at = placeOfPack(String(text))
  if (at.folder) { const packs = fromFolder(at.folder); return { packs, from: at.folder } }
  if (at.repository.address === CANON) return { packs: k.shelf.canon(), from: CANON }
  const source = await k.remote(at.repository)
  await source.fetch()
  return { packs: ofProject(await load(source)), from: at.repository.address }
}
const later = new Map()
/** Looks now and then whether a pack from another repository has changed. Nobody waits for it. */
export function refreshPacks(k, m) {
  for (const [name, from] of Object.entries(m.config.packs ?? {})) {
    if (from === CANON || path.isAbsolute(from) || k.looking) continue
    const last = Date.parse(k.shelf.sources()[name]?.when ?? 0)
    if (Date.now() - Math.max(last || 0, later.get(from) ?? 0) < 3600000) continue
    later.set(from, Date.now())
    elsewhere(k, from).then(async e => { if (e.packs.has(name)) { await k.shelf.keep(choose(e.packs, name, from), e.from); k.scan() } }).catch(() => {})
  }
}

all.pack = async (k, { name, parts, keep: hold, from, update }, m) => {
  const asked = (Array.isArray(name) ? name : [name]).map(n => String(n ?? '').trim()).filter(Boolean)
  if (!asked.length) refuse('bad_input', 'It isn\'t said which pack.', 'Give its name.')
  if (from) { const e = await elsewhere(k, from); for (const n of asked) await k.shelf.keep(choose(e.packs, n, e.from), e.from) }
  let shelf = k.packs(m)
  const find = n => shelf.get(n) ?? [...shelf.values()].find(p => p.title.toLowerCase() === n.toLowerCase()) ?? refuse('not_found', `There is no pack called ${n}.`, 'These are there: ' + [...shelf.keys()].join(', '))
  const answer = n => { const p = find(n); return { name: p.name, title: p.title, about: p.about, from: p.from ?? null, made_with: p.made_with, text: p.text } }
  const config = structuredClone(m.config), base = structuredClone(m.packBase), pages = new Map(), files = []
  const copy = async (p, text = p.text, all = true) => {
    pages.set('packs/' + p.name + '.md', text)
    base[p.name] = { from: p.from, hash: p.hash, text: p.text }
    if (p.from) config.packs = { ...config.packs, [p.name]: p.from }
    if (all) for (const rel of p.files()) { const at = path.join(k.root, m.base, 'packs', p.name, rel), data = await p.read(rel); if (!exists(at)) files.push({ at, data }); else if (!fs.readFileSync(at).equals(data) && update) files.push({ at, data }) }
  }
  const done = async (more, options) => {
    if (JSON.stringify(base) !== JSON.stringify(m.packBase)) files.push({ at: own(k, 'packs.json'), data: toJson(base) })
    if (pages.size || files.length) await write(k, m, pages, { ...options, files, ...(JSON.stringify(config) !== JSON.stringify(m.config) ? { config } : {}) })
    shelf = k.packs(await k.model())
    return { ...answer(asked[0]), ...more }
  }

  if (update) {
    const mine = ofProject(m), kept = []
    for (const n of asked) {
      if (!mine.has(find(n).name)) refuse('bad_input', `${n} isn't in canon/packs/, so there is nothing to take over.`, 'What is only on the shelf comes with the app.')
      const p = mine.get(find(n).name), at = config.packs?.[p.name]
      if (!at) refuse('bad_input', `It isn't known where ${n} came from.`, 'Name the place, with from.')
      if (at !== CANON && !path.isAbsolute(at) && !from) { const e = await elsewhere(k, at); await k.shelf.keep(choose(e.packs, p.name, at), e.from) }
      const next = k.shelf.origin(m, p.name)
      if (!next) refuse('not_found', `${n} isn't there any more, in ${at}.`, 'The copy here stays as it is.')
      const old = base[p.name]
      if (next.hash === p.hash) { base[p.name] = { from: at, hash: next.hash, text: next.text }; continue }
      // Without a record of how it came, or untouched since: the new one as it is. Otherwise what was changed here stays.
      const laid = old?.text !== undefined && old.hash !== p.hash ? merge(old.text, p.text, next.text) : { text: next.text, left: 0 }
      if (laid.left) kept.push(p.name)
      await copy({ ...next, from: at }, laid.text)
      for (const dep of closure([p.name], new Map([...shelf, [p.name, next]]))) if (!mine.has(dep) && dep !== p.name && shelf.has(dep)) await copy(shelf.get(dep))
    }
    return done(kept.length ? { kept } : {})
  }
  if (hold === undefined || hold === null) return done({})    // shown, before anybody uses it
  const list = asked.map(find)
  if (hold) for (const n of closure(list.map(p => p.name), shelf)) { const p = shelf.get(n); if (p && !m.pages.has('packs/' + n + '.md')) await copy(p) }
  let on
  if (parts?.length) on = parts.map(p => m.pages.has(p) && !m.parts.some(x => x.name === p) ? { page: p } : partNamed(m, p))
  else if (hold && list.every(p => [...m.pages].some(([id, g]) => names(id, g, p)))) on = []   // a page names it already, and only the copy is missing
  else if (m.parts.length === 1) on = m.parts
  else on = m.parts.filter(x => inUse(m, x.name)?.packs?.some(q => list.some(p => p.name === q.name)))
  if (!on.length && !pages.size) refuse('bad_input', 'It isn\'t said for which part.', 'Name one or more of these: ' + m.parts.map(p => p.name).join(', '))
  for (const part of on) {
    const id = part.page, now = pages.get(id) ?? m.pages.get(id).text
    const there = p => m.pages.has('packs/' + p.name + '.md') || pages.has('packs/' + p.name + '.md')
    pages.set(id, onLine(now, id, list.map(p => ({ name: p.name, title: p.title, to: there(p) ? relative(id, 'packs/' + p.name + '.md') : null })), hold))
  }
  // If it was made with them anyway, or without the ones that aren't wanted, then the page says what is so already.
  const so = on.every(part => { const use = part.name && inUse(m, part.name); if (!use) return false; const has = p => use.packs?.some(q => q.name === p.name); return (hold ? list.every(has) : !list.some(has)) && !changedSince(m, part, use).own.includes(part.page) })
  return done({ pages: on.map(p => p.page) }, { fits: so && on.length > 0 })
}

// ---- what belongs to the person

all.seen = async (k, _, m) => {
  await k.personal('projects.json', k.start(), all => { let e = all.find(p => k.mine(p)); if (!e) all.push(e = { name: k.name(m), place: k.place, ...(k.branch ? { branch: k.branch } : {}) }); e.seen = k.sight(m, new Date().toISOString()); return all })
  return {}
}
all.looked = async (k, _, m) => {
  const now = new Date().toISOString()
  await k.personal('projects.json', k.start(), all => { let e = all.find(p => k.mine(p)); if (!e) all.push(e = { name: k.name(m), place: k.place, ...(k.branch ? { branch: k.branch } : {}) }); e.looked = now; return all })
  return { looked: now }
}
all.budget = async (k, { dollars, agreed }, m) => {
  if (dollars !== null && !(typeof dollars === 'number' && dollars >= 0 && isFinite(dollars))) refuse('bad_input', 'A budget is a number of dollars.', 'Give a number, or null to end it.')
  const left = k.budget(m)
  if (dollars !== null && dollars > (left ?? 0) && !(Array.isArray(agreed) ? agreed.includes('cost') : agreed === 'cost'))
    refuse('cost', left === null ? `$${dollars} may be spent on this project from now on, if you agree.` : `That is more than the $${left} that is left.`, 'A person has to agree to that.', { dollars })
  await k.personal('places.json', {}, p => { const e = p[k.key()] ??= {}; if (dollars === null) delete e.budget; else e.budget = { dollars, since: new Date().toISOString() }; return p })
  return { left: dollars }
}
all.fetch = async k => {
  if (!k.looking) refuse('bad_input', 'This is a folder of your own, so there is nothing to fetch.', 'Use git in it as you are used to.')
  k.failed = Date.now()   // until it has gone well
  if (!k.source.fetch) { const s = await k.remote(k.at, k.branch); await s.fetch(); k.source = s; k.failed = null; k.fetched = Date.now(); await k.list(await k.model()); return { as_of: s.asOf, newer: true } }
  k.fetched = Date.now()
  const newer = await k.source.fetch()
  k.failed = null
  await k.list(await k.model())
  return { as_of: k.source.asOf, newer }
}
all.forget = async (k, { place }) => {
  isText(place, 'The project')
  const at = address(place)?.address, full = path.resolve(place)
  let gone = 0
  await k.personal('projects.json', k.start(), all => { const left = all.filter(p => ![place, at, full].includes(p.place)); gone = all.length - left.length; return left })
  if (!gone) refuse('not_found', `${place} isn't on the list.`, 'The list of projects has the places.')
  return { place }
}
/** Which of its two views of this project the window showed last. */
all.looks = async (k, { view }) => {
  if (!['plain', 'picture'].includes(view)) refuse('bad_input', 'The view is plain or picture.', 'Name one of them.')
  await k.personal('views.json', {}, s => ({ ...s, [k.place]: view }))
  return { view }
}
all.settings = async (k, { workers, messages }) => {
  if (workers !== undefined && workers !== null && typeof workers !== 'object') refuse('bad_input', 'Workers are an object, as in canon.json.', 'For example { "build": { "kind": "claude" } }.')
  await k.personal('settings.json', {}, s => { if (workers !== undefined) { if (workers === null) delete s.workers; else s.workers = workers } if (messages !== undefined) s.messages = !!messages; return s })
  return k.ask('settings')
}
