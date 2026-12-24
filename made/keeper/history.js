// Every version of a page, and what has changed in the description.
import fs from 'node:fs'
import path from 'node:path'
import { sha, parse, changed } from './pages.js'
import { readText, parseJson, toJson, walk } from './store.js'

const INDEX = 'index.json'
const dir = k => path.join(k.canon, 'history')
export const stamp = when => when.slice(0, 10) + '-' + when.slice(11, 23).replace(/:/g, '.')
const unstamp = s => { const m = /^(\d{4}-\d\d-\d\d)-(\d\d)\.(\d\d)\.(\d\d)\.(\d{3})/.exec(s); return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null }

/** What the app has saved: [{ at, page, by, hash }], the oldest first. */
export function index(k) {
  let list
  try { list = parseJson(readText(path.join(dir(k), INDEX)), INDEX, []) } catch { list = [] }
  if (list.length) return list
  // Without the index, the folders themselves say it, except for who it was.
  for (const p of [...walk(dir(k)).keys()].sort()) {
    const cut = p.indexOf('/')
    if (cut > 0 && unstamp(p.slice(0, cut))) list.push({ at: p.slice(0, cut), page: p.slice(cut + 1), by: 'elsewhere', hash: sha(fs.readFileSync(path.join(dir(k), p))) })
  }
  return list
}
/** The text of one of these, or null if its file is gone. */
export const kept = (k, e) => readText(path.join(dir(k), e.at, e.page))
/** The hash of the last version of each page that is kept. */
export const latest = list => { const m = new Map(); for (const e of list) m.set(e.page, e.hash); return m }

/** The files to write so that these versions are kept: entries are { page, text, by }, where a `text` of null says that it is gone. */
export function keep(k, entries) {
  const list = index(k), last = latest(list), out = []
  let at = stamp(new Date().toISOString())
  while (list.some(e => e.at === at) || fs.existsSync(path.join(dir(k), at))) { const t = new Date(Date.parse(unstamp(at)) + 1).toISOString(); at = stamp(t) }
  for (const e of entries) {
    const hash = e.text === null ? null : e.hash ?? sha(e.text)
    if (last.get(e.page) === hash || (hash === null && !last.has(e.page))) continue
    // Two versions of one page in the same change, the old one and the new one, need two times.
    let own = at
    while (list.some(x => x.at === own && x.page === e.page)) own = stamp(new Date(Date.parse(unstamp(own)) + 1).toISOString())
    if (e.text !== null) out.push({ at: path.join(dir(k), own, e.page), data: e.data ?? e.text })
    list.push({ at: own, page: e.page, by: e.by, hash })
    last.set(e.page, hash)
  }
  if (out.length || entries.some(e => e.text === null)) out.push({ at: path.join(dir(k), INDEX), data: JSON.stringify(list) + '\n' })
  return out
}

export async function versions(k, m, page) {
  const out = []
  if (!k.looking) for (const e of index(k)) if (e.page === page && e.hash) {
    const text = kept(k, e)
    if (text !== null) out.push({ when: unstamp(e.at), by: e.by, text })
  }
  const file = m.base + '/' + page
  const log = await k.source.log?.([file], { max: 0 }).catch(e => { if (k.looking) throw e; return null })
  if (log) {
    if (k.source.blobs) {
      const at = log.map(c => [c, c.files.find(f => f.path === file)?.is]).filter(([, b]) => b)
      const got = await k.source.blobs(at.map(([, b]) => b))
      for (const [c, b] of at) if (got.has(b)) out.push({ when: c.when, by: 'git', text: got.get(b).toString('utf8') })
    } else if (m.pages.has(page)) out.push({ when: log[0]?.when ?? k.source.asOf, by: 'git', text: m.pages.get(page).text })
  }
  // Somebody may have changed it a moment ago.
  const now = m.pages.get(page)
  if (now && !k.looking && latest(index(k)).get(page) !== now.hash) out.push({ when: new Date(m.index.get(file).when).toISOString(), by: 'elsewhere', text: now.text })
  out.sort((a, b) => (a.when < b.when ? 1 : a.when > b.when ? -1 : 0))
  // The same words twice in a row are one version, from when they were first there.
  return out.filter((v, i) => out[i + 1]?.text !== v.text)
}

/** Lines that came, from a patch as GitHub gives it. */
function fromPatch(patch) {
  const out = []
  let was = [], is = []
  const flush = () => { if (was.length || is.length) out.push(...changed(was.join('\n'), is.join('\n'))); was = []; is = [] }
  for (const row of patch.split('\n')) { if (row[0] === '-') was.push(row.slice(1)); else if (row[0] === '+') is.push(row.slice(1)); else flush() }
  flush()
  return out
}

export async function changes(k, m, { since, part } = {}) {
  const day = since ? new Date(/^\d{4}-\d\d-\d\d$/.test(since) ? since + 'T00:00:00' : since) : null
  const from = day && !isNaN(day) ? day.toISOString() : undefined
  const page = p => (p.startsWith(m.base + '/') && p.endsWith('.md') ? p.slice(m.base.length + 1) : null)
  const mine = id => id && (!part || part.pages.includes(id))
  const isMade = p => p.startsWith((part?.at ?? m.made) + '/')
  const out = []
  const log = k.source.log ? await k.source.log([m.base + '/', m.made + '/'], { max: from ? 0 : 100, since: from }) : null
  if (log && k.source.blobs) {
    const want = log.flatMap(c => c.files.filter(f => mine(page(f.path)))).flatMap(f => [f.was, f.is]).filter(Boolean)
    const text = await k.source.blobs(want), t = b => (b ? text.get(b)?.toString('utf8') ?? '' : null)
    for (const c of log) add(c, c.files.filter(f => mine(page(f.path))).map(f => ({ page: page(f.path), lines: changed(t(f.was), t(f.is)) })), c.files.some(f => isMade(f.path)))
  } else if (log) for (const c of log) add(c, c.files.filter(f => mine(page(f.path))).map(f => ({ page: page(f.path), lines: fromPatch(f.patch) })), c.files.some(f => isMade(f.path)))
  function add(c, pages, made) { pages = pages.filter(p => p.lines.length); if (pages.length || made || c.later) out.push({ id: c.id, when: c.when, what: c.what, made, pages, ...(c.later ? { later: c.later } : {}) }) }
  if (k.looking) return out

  const git = log && await k.source.committed()
  if (git) {      // what isn't in git yet is one entry at the top
    const old = [...git.keys()].map(page).filter(Boolean), ids = [...new Set([...old, ...m.pages.keys()])].filter(mine).filter(id => {
      const b = git.get(m.base + '/' + id)?.blob, now = m.pages.get(id)
      return !b || !now || b !== blobName(now.text, m.get(m.base + '/' + id).data)
    })
    const before = await k.source.blobs(ids.map(id => git.get(m.base + '/' + id)?.blob).filter(Boolean))
    const pages = ids.map(id => ({ page: id, lines: changed(before.get(git.get(m.base + '/' + id)?.blob)?.toString('utf8') ?? null, m.pages.get(id)?.text ?? null) })).filter(p => p.lines.length)
    const made = [...git.keys()].some(p => isMade(p)) && await madeDiffers(k, m, git, isMade, log[0]?.when)
    if (pages.length || made) {
      const times = pages.map(p => m.get(m.base + '/' + p.page) && m.index.get(m.base + '/' + p.page)?.when).filter(Boolean)
      out.unshift({ id: null, when: new Date(times.length ? Math.max(...times) : Date.now()).toISOString(), what: 'Not in git yet', made, pages })
    }
    return out
  }
  // Without git, from what the app has kept.
  const list = index(k), prev = new Map(), groups = []
  for (const e of list) {
    const was = prev.get(e.page)
    prev.set(e.page, e)
    const when = unstamp(e.at)
    let g = groups.at(-1)
    if (!g || g.at !== e.at || g.by !== e.by) groups.push(g = { at: e.at, by: e.by, when, pages: [], first: true })
    if (was) g.first = false
    if (mine(e.page)) g.pages.push([e.page, was, e])
  }
  const text = e => (e?.hash ? readText(path.join(dir(k), e.at, e.page)) : null)
  const uses = m.jobs.filter(j => j.kind === 'build' && (j.in_use || j.was_in_use) && (!part || j.part === part.name))
  for (const g of groups.reverse()) {
    if (from && g.when < from) break
    const pages = g.pages.map(([id, was, now]) => ({ page: id, lines: changed(text(was), text(now)) })).filter(p => p.lines.length)
    if (pages.length) out.push({ id: null, when: g.when, what: g.first && g === groups.at(-1) ? 'As the app first saw it' : g.by === 'app' ? 'Saved with the app' : 'Changed with another program', made: false, pages })
    if (!from && out.length >= 100) break
  }
  for (const j of uses) { const when = m.uses.find(u => u.number === j.number)?.when ?? j.ended; if (when && (!from || when >= from)) out.push({ id: null, when, what: `${m.whole ? j.part : m.pages.get(m.first).title} was built`, made: true, pages: [] }) }
  return out.sort((a, b) => (a.when < b.when ? 1 : a.when > b.when ? -1 : 0)).slice(0, from ? undefined : 100)
}

import { createHash } from 'node:crypto'
const blobName = (text, data) => { const b = data ?? Buffer.from(text); return createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex') }
async function madeDiffers(k, m, git, isMade) {
  const root = path.join(k.root, m.made)
  const now = walk(root), had = [...git].filter(([p]) => isMade(p))
  for (const [p, f] of had) {
    const own = now.get(p.slice(m.made.length + 1))
    if (!own || own.size !== f.size) return true
    if (own.link || own.size > 2e6) continue
    if (blobName(null, await fs.promises.readFile(path.join(k.root, p))) !== f.blob) return true
  }
  return false
}

const own = new WeakMap()
/** The lines that this person put there themselves, as git knows it: Map of page to Set of texts. */
export async function ownLines(source, m) {
  if (!source.log || !source.blobs) return null
  const me = await source.email()
  if (!me) return null
  const log = await source.log([m.base + '/'], { max: 300 })
  if (!log) return null
  const key = log.map(c => c.id).join() + me
  if (own.get(source)?.key === key) return own.get(source).map
  const map = new Map()
  const mine = log.filter(c => c.email.toLowerCase() === me.toLowerCase()).flatMap(c => c.files).filter(f => f.is && f.path.endsWith('.md'))
  const text = await source.blobs(mine.flatMap(f => [f.was, f.is]).filter(Boolean))
  const lines = b => new Set(b && text.has(b) ? parse(text.get(b).toString('utf8')).lines.map(l => l.text) : [])
  for (const f of mine) {
    const id = f.path.slice(m.base.length + 1), had = lines(f.was)
    if (!map.has(id)) map.set(id, new Set())
    for (const l of lines(f.is)) if (!had.has(l)) map.get(id).add(l)
  }
  own.set(source, { key, map })
  return map
}
