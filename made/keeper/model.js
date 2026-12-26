// Works out what is known about a project from its files. It changes nothing.
import path from 'node:path'
import fs from 'node:fs'
import { parse, tree, findFirst, isPack, packName, sha, target } from './pages.js'
import { parseJson, refuse } from './store.js'
import { sort, loosePages, hasSoftware } from './folders.js'
import { KEY, replaced } from './parts.js'
import { ownWords } from './decide.js'

/** A path inside the project that holds what was built or saved, or a refusal. */
export function inside(text, what, root) {
  const p = path.posix.normalize(String(text).replace(/\\/g, '/')).replace(/\/+$/, '')
  const no = why => refuse('failed', `In canon.json, "${what}" is "${text}", and that ${why}.`, 'Name a folder inside this one, such as made, and none of canon/, .canon/ and .git/.')
  if (typeof text !== 'string' || !text.trim()) no('names no folder')
  if (path.isAbsolute(p) || p === '..' || p.startsWith('../') || /^[a-z]:/i.test(p)) no('lies outside this folder')
  if (p === '.') no('is this folder itself')
  if (/^(canon|\.canon|\.git)(\/|$)/i.test(p)) no('lies where something else is kept')
  // A link can lead somewhere else than its name says.
  if (root) {
    let at = path.join(root, p); while (!fs.existsSync(at) && at !== root) at = path.dirname(at)
    const real = path.relative(fs.realpathSync(root), path.join(fs.realpathSync(at), path.relative(at, path.join(root, p)))).split(path.sep).join('/')
    if (real === '..' || real.startsWith('../') || path.isAbsolute(real)) no('leads outside this folder')
    if (real === '') no('leads to this folder itself')
    if (/^(canon|\.canon|\.git)(\/|$)/i.test(real)) no('leads to where something else is kept')
  }
  return p
}
const within = (a, b) => a === b || a.startsWith(b + '/')

const cache = new WeakMap()   // of a source: the texts that were read before

async function read(source, index, paths) {
  let kept = cache.get(source)
  if (!kept) cache.set(source, kept = new Map())
  const want = paths.filter(p => index.has(p) && kept.get(p)?.sig !== index.get(p).sig)
  if (want.length) for (const [p, data] of await source.many(want)) if (data) kept.set(p, { sig: index.get(p).sig, data, text: data.toString('utf8') })
  return p => (index.has(p) ? kept.get(p) ?? null : null)
}

export async function load(source, { first: asked } = {}) {
  const index = await source.index()
  const names = [...index.keys()]
  const jobs = names.filter(p => /^\.canon\/builds\/\d+\/job\.json$/.test(p))
  const remembered = names.filter(p => /^\.canon\/([a-z]+\.json|light\/light\.json)$/.test(p))
  const config0 = 'canon/canon.json'
  let get = await read(source, index, [config0, ...jobs, ...remembered])
  const config = parseJson(get(config0)?.text ?? null, 'canon/canon.json', {})
  let base = 'canon'
  if (config.pages) {
    const p = path.posix.normalize(String(config.pages)).replace(/\/+$/, '')
    if (path.isAbsolute(p) || p.startsWith('..')) refuse('failed', `In canon.json, "pages" is "${config.pages}", and that lies outside canon/.`, 'Name a folder inside canon/.')
    if (p !== '.') base = 'canon/' + p
  }
  const ids = names.filter(p => p.startsWith(base + '/') && p.endsWith('.md')).map(p => p.slice(base.length + 1)).filter(id => !id.split('/').some(s => s.startsWith('.')))
  await read(source, index, ids.map(id => base + '/' + id))
  get = p => (index.has(p) ? cache.get(source).get(p) ?? null : null)
  const m = { source, index, config, base, get, looking: source.looking, place: source.place, sig: names.map(p => p + index.get(p).sig).join() }
  const root = !source.looking && typeof source.place === 'string' && path.isAbsolute(source.place) ? source.place : null
  m.disk = root
  m.made = inside(config.made ?? 'made', 'made', root)
  m.data = inside(config.data ?? 'data', 'data', root)
  if (within(m.data, m.made)) refuse('failed', 'In canon.json, "data" lies inside the folder for what was built, so the next build would replace what was saved.', 'Name a folder of its own for "data".')

  m.pages = new Map()
  for (const id of ids.sort()) {
    const e = get(base + '/' + id)
    if (!e) continue
    e.page ??= { ...parse(e.text), text: e.text, hash: sha(e.data) }
    m.pages.set(id, { ...e.page, id, title: e.page.title ?? path.posix.basename(id, '.md') })
  }
  const found = findFirst(m.pages, config.first ?? asked ?? source.first)
  m.first = found.first
  m.choose = found.choose
  if (config.first && !m.pages.has(config.first) && !m.pages.has(config.first + '.md')) { m.first = null; m.choose = [...m.pages.keys()].filter(id => !id.includes('/')) }
  m.kind = m.first ? 'described' : m.pages.size ? 'unclear' : m.looking ? 'empty' : sort(m.place)
  Object.assign(m, tree(m.pages, m.first))
  m.meet = config.meet && m.pages.has(config.meet) ? config.meet : null

  m.loose = m.kind === 'described' || m.looking || m.pages.size ? [] : loosePages(m.place, [m.made, m.data])

  cut(m)
  number(m)
  const json = (name, empty) => parseJson(get('.canon/' + name)?.text ?? null, '.canon/' + name, empty)
  m.remembers = jobs.length > 0 || remembered.some(p => /answers|decide|rounds|light/.test(p))
  m.answers = json('answers.json', {})
  m.decided = json('decided.json', {})
  m.decide = json('decide.json', []).map(ownWords)
  m.said = json('said.json', [])
  m.rounds = json('rounds.json', [])
  m.packBase = json('packs.json', {})
  m.uses = json('uses.json', [])
  m.light = json('light/light.json', { rounds: [] })
  m.jobs = jobs.map(p => parseJson(get(p).text, p, {})).map(changedFrom).sort((a, b) => a.number - b.number)
  m.job = n => m.jobs.find(j => j.number === Number(n))
  // Software of somebody's own in this folder, as long as the app has made nothing beside it.
  m.own = m.kind === 'described' && !m.looking && !m.jobs.some(j => j.kind === 'build' && j.in_use) && !m.parts.some(p => isThere(m, p)) && hasSoftware(m.place, [m.made, m.data].map(p => p.split('/')[0]))
  return m
}

/** An earlier version of the app called the build that somebody had mended `mends`. */
export const changedFrom = ({ mends, ...job }) => mends == null ? job : { ...job, from: job.from ?? mends }
/** Whether something lies where a part is built. */
export const isThere = (m, part) => { try { return !m.looking && fs.readdirSync(path.join(m.place, part.at)).some(n => !n.startsWith('.')) } catch { return false } }
/** What is said about software that was there before its description. Nobody hears that it was never built. */
export const ownStays = m => `Your own ${m.pages.get(m.first).title} stays as it is. Building makes a second one beside it, from these pages alone, so that you can see whether they say everything.`

/** Cuts the whole into its parts, and says which page belongs to which. */
function cut(m) {
  m.parts = []
  m.whole = null
  m.partOf = new Map()
  if (!m.first) return
  const own = p => {
    for (let id = p, n = 0; id && n < 1000; id = m.parent.get(id), n++) { const part = m.parts.find(x => x.page === id); if (part) return part }
    return null
  }
  if (Array.isArray(m.config.parts) && m.config.parts.length) {
    m.whole = '*'
    const seen = new Set()
    for (const p of m.config.parts) {
      const bad = why => refuse('failed', `In canon.json, one of the parts ${why}.`, 'Each part has a name, a page and a folder.')
      if (!p || typeof p.name !== 'string' || !/^[^\s/\\*][^/\\]*$/.test(p.name) || p.name.startsWith('.')) bad(`is called "${p?.name}", which can't be a name`)
      if (seen.has(p.name.toLowerCase())) bad(`has a name that another has too, "${p.name}"`)
      seen.add(p.name.toLowerCase())
      const folder = inside(m.made + '/' + (p.folder ?? p.name), 'folder', m.disk)
      if (!folder.startsWith(m.made + '/')) bad(`has the folder "${p.folder}", which isn't inside the one for what was built`)
      if (m.parts.some(o => within(o.at, folder) || within(folder, o.at))) bad(`has a folder that lies in that of another, "${p.folder}"`)
      m.parts.push({ name: p.name, page: p.page, folder: folder.slice(m.made.length + 1), at: folder, needs: Array.isArray(p.needs) ? p.needs : [], pages: [] })
    }
  } else m.parts.push({ name: packName(m.first), page: m.first, folder: '', at: m.made, needs: [], pages: [] })
  const walk = (id, part) => { part.pages.push(id); m.partOf.set(id, part); for (const c of m.children.get(id)) if (!isPack(c) && own(c) === part) walk(c, part) }
  for (const part of m.parts) if (m.pages.has(part.page)) walk(part.page, part)
}

/** Numbers the lines. m.lines is a Map of part name or page to its list of lines. */
function number(m) {
  m.lines = new Map()
  m.lineOf = new Map()          // of a page: its lines, numbered
  const list = pages => { const out = []; for (const id of pages) { const from = out.length + 1, own = m.pages.get(id).lines.map((l, i) => ({ number: from + i, page: id, ...l })); out.push(...own); if (!m.lineOf.has(id)) m.lineOf.set(id, own) } return out }
  for (const p of m.parts) m.lines.set(p.name, list(p.pages))
  if (m.whole) { m.wholePages = [...new Set([m.first, m.meet].filter(Boolean))].filter(id => !m.partOf.has(id)); m.lines.set('*', list(m.wholePages)) }
  for (const id of m.pages.keys()) if (!m.lineOf.has(id)) m.lines.set(id, list([id]))
}

export const shared = m => [...new Set([m.first, m.meet].filter(Boolean))]
export const inUse = (m, part) => m.jobs.findLast(j => j.kind === 'build' && j.part === part && j.in_use) ?? null

/** The part with this name: { name, page, pages }, where `*` or the project's name is the whole. */
export function partNamed(m, name) {
  if (m.kind !== 'described') refuse('not_found', 'It isn\'t clear yet which page is about the whole.', 'Choose one first' + (m.choose.length ? ': ' + m.choose.join(', ') : '.'))
  const same = a => String(a).toLowerCase() === String(name).toLowerCase()
  const part = m.parts.find(p => p.name === name) ?? m.parts.find(p => same(p.name))
  if (part) return part
  if (m.whole && (name === '*' || same(m.pages.get(m.first).title))) return { name: '*', page: m.first, pages: m.wholePages, whole: true, needs: [] }
  if (!m.whole && (name === '*' || name === undefined || name === null || same(m.pages.get(m.first).title))) return m.parts[0]
  const byPage = m.parts.find(p => p.page === name || p.page === name + '.md')
  if (byPage) return byPage
  refuse('not_found', typeof name === 'string' || typeof name === 'number' ? `There is no part called ${name}.` : 'It isn\'t said which part.', 'The parts are: ' + [...m.parts.map(p => p.name), ...(m.whole ? ['*'] : [])].join(', '))
}

/** The packs that these pages name, with those that they lead to. `shelf` is a Map of name to pack. */
export function namedPacks(m, ids, shelf) {
  const out = new Set(), not = new Set(), only = { is: false }
  const byName = text => { const t = text.toLowerCase(); return [...shelf.values()].find(p => p.name === t || p.title.toLowerCase() === t || p.name === t.replace(/\s+/g, '-'))?.name }
  for (const id of ids) for (const line of m.pages.get(id)?.packs ?? []) {
    const names = [...line.links.map(l => { const t = target(id, l.to); return t && isPack(t) ? packName(t) : byName(l.name) }), ...line.names.map(byName)].filter(Boolean)
    if (/without/.test(line.how)) names.forEach(n => not.add(n))
    else if (/^goes/.test(line.how)) continue
    else { names.forEach(n => out.add(n)); if (/only/.test(line.how) && id === m.first) only.is = true }
  }
  // A pack can also be named in the middle of a line, with a link to it.
  for (const id of ids) for (const l of m.pages.get(id)?.links ?? []) { const t = target(id, l.to); if (t && /^packs\/[^/]+\.md$/.test(t) && shelf.has(packName(t))) out.add(packName(t)) }
  for (const n of not) out.delete(n)
  return { named: closure(out, shelf), not, only: only.is }
}
export function closure(names, shelf) {
  const all = new Set(names)
  for (const n of all) for (const next of shelf.get(n)?.made_with ?? []) all.add(next)
  return all
}

/** The pages whose packs count for a part: its own, and those above it. */
export function above(m, part) {
  const out = [...part.pages]
  for (let id = m.parent.get(part.page); id; id = m.parent.get(id)) out.push(id)
  if (m.meet && !out.includes(m.meet)) out.push(m.meet)
  return out
}

/** Which of a build's pages have changed since: { own, shared, packs, tell }. */
export function changedSince(m, part, build) {
  const out = { own: [], shared: [], packs: [], tell: true }
  let from = build.made_from
  if (!from) {
    const root = build.pages_at ?? {}
    if (!Object.keys(root).length) return { ...out, tell: false }
    from = root
  }
  const fits = id => { const f = build.also_fits?.[id]; return f === undefined ? [] : Array.isArray(f) ? f : [f] }
  const same = (id, hash) => from[id] === hash || fits(id).includes(hash)
  const common = shared(m).filter(id => !part.pages.includes(id))
  for (const id of part.pages) if (!same(id, m.pages.get(id).hash)) out.own.push(id)
  for (const id of common) if (!same(id, m.pages.get(id).hash)) out.shared.push(id)
  for (const id of Object.keys(from)) {
    if (id.startsWith(KEY) && !id.endsWith('.md')) continue
    if (isPack(id)) { const now = m.pages.get(id); if (now && !same(id, now.hash)) out.packs.push(id) }
    else if (!m.pages.has(id) && !fits(id).includes(null)) out.own.push(id)
  }
  return out
}

/** Which of the answers to one line (without those a sorter dropped) counts for what is in use: { now, kept }.
 *  `kept` is the owner's yes or acceptance that holds on although it isn't about the build in use. `review` uses it too. */
export function counted(list, { whole = false, use = null, firm = false } = {}) {
  // The whole has no build of its own, so what was seen there counts until its line changes.
  const counts = a => whole || (a.build ?? null) === (use?.number ?? null)
  let now = list.findLast(counts), kept = false
  if (!now && !firm) {      // what the owner has said stays, until a new answer says something else
    const own = list.findLast(a => a.by === 'person')
    if (own && (own.accepted || own.answer === true)) { now = own; kept = true }
  }
  return { now, kept }
}

/** Every answer to the lines of a part, and which of them counts now. */
export function answered(m, part) {
  const use = part.whole ? null : inUse(m, part.name)
  // What a sorter dropped stays in the record, and no longer counts.
  const all = (m.answers[part.name] ?? []).filter(a => a.dropped == null)
  const byLine = new Map()
  for (const a of all) { const k = a.page + '\n' + a.line; if (!byLine.has(k)) byLine.set(k, []); byLine.get(k).push(a) }
  const counts = a => part.whole || (a.build ?? null) === (use?.number ?? null)
  const built = part.whole ? m.jobs.reduce((last, j) => (j.kind === 'build' && j.in_use && (j.ended ?? '') > last ? j.ended : last), '') : null
  return m.lines.get(part.name).map(l => {
    const list = byLine.get(l.page + '\n' + l.text) ?? []
    const { now, kept } = counted(list, { whole: part.whole, use, firm: l.firm })
    const out = { number: l.number, page: l.page, line: l.number, text: l.text, firm: l.firm, row: l.row }
    if (now) {
      if (!(kept && now.accepted)) out.answer = now.answer ?? null
      for (const k of ['saw', 'picture', 'by', 'accepted', 'twice']) if (now[k] !== undefined && now[k] !== null) out[k] = now[k]
      if (now.mend) out.mend = true
      const when = now.when ?? m.job(now.check)?.ended ?? m.job(now.check)?.started
      if (when) out.when = when
      if (now.check != null) out.check = now.check
      // What the owner has said holds on. `untried` if nobody has looked since it was built again, and `unsorted` if nobody has compared what was seen.
      if (kept) out.carried = 'untried'; else if (now.carried) out.carried = 'unsorted'
    }
    const before = part.whole ? list.findLast(a => a !== now && (a.when ?? '') < built) : list.findLast(a => a !== now && !counts(a) && (!use || (a.build ?? 0) < use.number || !now))
    if (before && (before.answer ?? null) !== out.answer) out.before = before.answer ?? null
    return out
  })
}

const ORDER = ['never_built', 'changed', 'perhaps_changed', 'not_true', 'not_checked', 'to_look_at', 'done']
export const worst = states => { const s = states.filter(Boolean); if (!s.length) return null; if (s.every(x => x === 'unknown')) return 'unknown'; return ORDER.find(o => s.includes(o)) ?? 'unknown' }
export const lineState = l => (l.accepted ? 'done' : l.answer === true ? 'done' : l.answer === false ? 'not_true' : l.answer === null ? 'to_look_at' : 'not_checked')

const some = (n, one, many) => (n === 1 ? one : `${n} ${many}`)
const names = list => list.slice(0, 3).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '')

/** What the project's own tests found and nobody has mended since. After a build that is about its part. Before a check it
 *  is about the whole, and that is the only part if there are no others. */
function failingTests(m, part, use) {
  const all = m.jobs.filter(j => j.tests && (j.kind === 'check' || j.in_use)), last = all.at(-1)
  const well = t => t.passed && !t.not_ok?.length
  if (!last || well(last.tests)) return []
  const whole = part.whole || !m.whole
  const ran = all.findLast(j => j.kind === 'build' ? j.number === use?.number : whole)
  // Whatever ran after it and went well had everything in it.
  return ran && !well(ran.tests) && !all.some(j => j.number > ran.number && well(j.tests)) ? ran.tests.not_ok ?? [] : []
}

/** How a part stands: { state, why, pages: Map of page to state, lines, use, replaced }. */
export function standing(m, part) {
  const lines = answered(m, part), pages = new Map()
  const use = part.whole ? null : inUse(m, part.name)
  const others = replaced(m, part, use, lines)
  const all = s => { for (const id of part.pages) pages.set(id, s) }
  let tests = []
  const done = (state, why) => ({ state, why, pages, lines, use, replaced: others, ...(tests.length ? { tests } : {}) })
  if (!part.whole && !use) {
    const own = m.jobs.filter(j => j.kind === 'build' && j.part === part.name)
    const there = isThere(m, part)
    if (!own.length && (there || (m.looking && !m.remembers))) { all('unknown'); return done('unknown', there ? 'It was there already, and nobody has tried it yet.' : 'It isn\'t known what was built and what is true.') }
    all('never_built')
    const waits = own.findLast(j => ['done', 'cut_off'].includes(j.state))
    return done('never_built', waits ? `Build ${waits.number} was ${waits.state === 'done' ? 'finished' : 'cut off'} and isn't in use.` : m.own ? ownStays(m) : 'It was never built.')
  }
  const since = use ? changedSince(m, part, use) : { own: [], shared: [], packs: [], tell: true }
  const bad = lines.filter(l => lineState(l) === 'not_true'), open = lines.filter(l => lineState(l) === 'not_checked'), look = lines.filter(l => lineState(l) === 'to_look_at')
  tests = failingTests(m, part, use)
  const failing = tests.length
  for (const id of part.pages) {
    const own = lines.filter(l => l.page === id).map(lineState)
    pages.set(id, since.own.includes(id) || since.packs.length && id === part.page ? 'changed' : since.shared.length || !since.tell || others.length ? 'perhaps_changed' : failing && id === part.page ? 'not_true' : worst(own) ?? 'done')
  }
  if (since.own.length || since.packs.length) return done('changed', `${names([...since.own, ...since.packs])} ${since.own.length + since.packs.length === 1 ? 'has' : 'have'} changed since it was built.`)
  if (part.whole) {
    const states = m.parts.map(p => standing(m, p).state)
    if (!states.length || states.every(s => s === 'unknown')) { if (!lines.some(l => l.answer !== undefined)) { all('unknown'); return done('unknown', 'It isn\'t known what was built and what is true.') } }
    else if (states.every(s => s === 'never_built' || s === 'unknown')) { all('never_built'); return done('never_built', m.own ? ownStays(m) : 'None of its parts was built.') }
  }
  if (!since.tell) return done('perhaps_changed', 'Nobody can tell what it was built from.')
  if (since.shared.length) return done('perhaps_changed', `${names(since.shared)}, which is about more than this part, has changed since it was built.`)
  if (others.length) return done('perhaps_changed', `${names(others)}, which it uses, ${others.length === 1 ? 'is another one' : 'are others'} now than when it was built or last checked.`)
  if (failing) return done('not_true', `${some(failing, 'One of the project\'s own tests fails', 'of the project\'s own tests fail')}: ${tests[0]}`)
  if (bad.length) return done('not_true', bad.some(l => l.mend) ? `${some(bad.length, 'One line isn\'t', 'lines aren\'t')} true, and somebody has said that the software is wrong.` : `${some(bad.length, 'One line isn\'t', 'lines aren\'t')} true.`)
  if (open.length) return done('not_checked', open.length === lines.length ? 'Nobody has checked it yet.' : `${some(open.length, 'One line has', 'lines have')} no answer yet.`)
  if (look.length) return done('to_look_at', `${some(look.length, 'One line', 'lines')} nobody could tell.`)
  return done('done', 'Every line is true, or accepted.')
}

/** All parts, and the state of every page with everything below it. */
export function overview(m) {
  const parts = []
  if (m.whole) parts.push({ ...partNamed(m, '*') })
  parts.push(...m.parts)
  const list = parts.map(part => ({ part, ...standing(m, part) }))
  const own = new Map()
  for (const s of list) for (const [id, state] of s.pages) own.set(id, state)
  const pages = new Map()
  for (const id of [...m.order].reverse()) pages.set(id, worst([own.get(id), ...m.children.get(id).map(c => pages.get(c))]))
  return { list, pages, own }
}

export function lightOf(m, id) {
  const round = m.light.rounds.findLast(r => Object.hasOwn(r.pages ?? {}, id))
  if (!round) return null
  const things = round.things.filter(t => t.page === id && t.sheets?.length)
  if (!things.length) return null
  const one = things.map(t => {
    const n = t.sheets.length, size = new Map()
    for (const s of t.sheets) size.set(s.group, (size.get(s.group) ?? 0) + 1)
    return { loose: 1 - Math.max(...size.values()) / n, red: t.now ? t.sheets.filter(s => s.group !== 0).length / n : null }
  })
  const mean = list => Math.round(list.reduce((a, b) => a + b, 0) / list.length * 100) / 100
  const reds = one.map(o => o.red).filter(r => r !== null)
  return { by: round.by ?? things[0].sheets.length, loose: mean(one.map(o => o.loose)), ...(reds.length ? { red: mean(reds) } : {}), stale: round.pages[id] !== m.pages.get(id)?.hash }
}
