// What the part Work has the Keeper write down: jobs, folders for workers, and what came of them.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { load, isThere, partNamed, inUse, namedPacks, above, shared, changedFrom } from './model.js'
import { neighbours, madeWith, hashAt, hashOf, isLitter, KEY } from './parts.js'
import { ownWords, withWords } from './decide.js'
import { refuse, exists, readText, readJson, toJson, walk, copyTree } from './store.js'
import { sha, parse, alike, packName, relative, target, isPack } from './pages.js'
import { Mapped } from './sources.js'
import { onLine } from './packs.js'
import { message } from './messages.js'
import { changes } from './history.js'
import { stamped } from './review.js'

const KINDS = ['read', 'build', 'check', 'sort', 'say', 'light', 'explain']
const own = (k, ...p) => path.join(k.canon, ...p)
const at = (k, n, ...p) => own(k, 'builds', String(n), ...p)
const stamp = () => new Date().toISOString()
const temp = (k, what) => { fs.mkdirSync(k.temp, { recursive: true }); return path.join(k.temp, what + '-' + randomBytes(5).toString('hex')) }
/** What only the Keeper needs to know about a job: { folders, builds, there }. */
const aboutOf = (k, n) => readJson(at(k, n, 'about.json'), {})
export const jobFile = (k, job) => ({ at: at(k, job.number, 'job.json'), data: toJson(job) })
const numbersOf = k => { try { return fs.readdirSync(own(k, 'builds')).filter(n => /^\d+$/.test(n)).map(Number) } catch { return [] } }
const act = (k, f) => { if (k.looking) k.onlyLooking(); return k.locked(async () => f(await k.model())) }
const jobOf = (k, m, n) => (k.looking ? ownJobs(k) : m.jobs).find(j => j.number === Number(n)) ?? refuse('not_found', `There is no job with the number ${n}.`, 'The list of jobs has all numbers.')
export function ownJobs(k) { return numbersOf(k).sort((a, b) => a - b).map(n => readJson(at(k, n, 'job.json'), null)).filter(Boolean).map(changedFrom) }

// ---- a job begins

export async function begin(k, input = {}) {
  const { kind, worker = null, model = null, dollars = null, minutes = null, round, from, missed } = input
  if (!KINDS.includes(kind)) refuse('bad_input', `"${kind}" is no kind of work.`, 'It can be one of these: ' + KINDS.join(', '))
  if (k.looking && kind !== 'explain') k.onlyLooking()
  return k.locked(async () => {
    const m = await k.model()
    if (m.kind !== 'described') refuse('not_found', 'There is no description here yet, or it isn\'t clear which page is the first.', 'Write a page, or choose the first one.')
    const number = Math.max(0, ...numbersOf(k), ...(k.looking ? m.jobs.map(j => j.number) : [])) + 1
    const stage = temp(k, 'job'), pages = path.join(stage, 'pages')
    fs.mkdirSync(pages, { recursive: true })
    // A round works with the pages as they were when it began, or when it went on after somebody answered.
    const before = round != null && !k.renewed?.has(round) ? m.jobs.findLast(j => j.round === round && exists(at(k, j.number, 'pages'))) : null
    k.renewed?.delete(round)
    await snapshot(k, m, pages, before?.number)
    const then = await load(new Mapped(pages), { first: m.first })
    const part = ['build', 'check'].includes(kind) || input.part != null ? partNamed(then, input.part) : null
    if (kind === 'build' && part.whole) refuse('bad_input', 'The whole has no build of its own.', 'Name one of the parts.')
    const all = part ? then.lines.get(part.name) : []
    const want = Array.isArray(input.lines) ? new Set(input.lines.map(l => Number(typeof l === 'object' ? l.number ?? l.line : l))) : null
    const lines = all.filter(l => !want || want.has(l.number)).map(l => ({ number: l.number, page: l.page, line: l.text, seen: null, open: null }))
    const job = { number, kind, part: part?.name ?? null, worker: worker && typeof worker === 'object' ? worker.name ?? worker.kind ?? null : worker, model, started: input.state === 'waiting' ? null : stamp(), ended: null, state: input.state ?? 'running', why: null, cost: null, dollars, minutes }
    if (round != null) job.round = round
    if (missed) job.missed = true
    if (from != null) { if (kind !== 'build' || m.job(from)?.part !== job.part || !madeBy(k, m, from)) refuse('not_found', `What build ${from} made isn't kept, so it can't be changed.`, 'Have that part made anew.'); job.from = Number(from) }
    if (kind === 'light' || (Array.isArray(input.pages) && !part)) job.pages = (input.pages ?? then.order).map(p => k.pageOf(then, p).id)
    if (part) {
      const shelf = k.shelf.all(then), named = namedPacks(then, part.whole ? part.pages : above(then, part), shelf).named
      job.made_from = {}
      for (const id of [...part.pages, ...shared(then)]) job.made_from[id] = then.pages.get(id).hash
      for (const n of named) if (shelf.has(n)) job.made_from['packs/' + n + '.md'] = shelf.get(n).hash
      if (kind === 'build') { job.in_use = false; job.packs = [...named].filter(n => shelf.has(n)).map(name => ({ name, chosen: false })) }
    }
    const about = { folders: [], builds: [], ...(from != null ? { lines: input.about ?? [] } : {}) }
    // What lies there now, that the app didn't put there, has been agreed to before the work began.
    if (kind === 'build') { const mine = partOf(m, part.name); if (mine) about.there = Object.fromEntries(foreign(k, m, mine).map(f => [f, hashFile(path.join(k.root, mine.at, f))])) }
    const light = kind === 'light'
    const use = light ? [...new Set(job.pages.map(p => then.partOf.get(p)?.name))].filter(n => n && inUse(m, n)) : []
    const old = light ? [...new Map(m.light.rounds.flatMap(r => r.things).filter(t => job.pages.includes(t.page)).map(t => [t.id, t])).values()] : []
    const text = input.message ?? message({
      job, part, lines, old, pages: job.pages, text: input.text ?? (kind === 'explain' ? lately(await changes(k, m).catch(() => [])) : undefined), name: then.pages.get(then.first).title, first: then.first, meet: then.meet, parts: then.parts.map(p => p.name),
      finished: kind === 'build' ? neighbours(then, part).filter(n => sourceOf(k, m, n)) : [],
      start: kind === 'check' ? howToStart(k, m, part, input.builds) : use.length ? howToStart(k, m, then.parts.find(p => p.name === use[0])) : null,
    })
    fs.writeFileSync(path.join(stage, 'job.json'), toJson(job))
    fs.writeFileSync(path.join(stage, 'message.md'), text)
    fs.writeFileSync(path.join(stage, 'about.json'), toJson(about))
    if (part) fs.writeFileSync(path.join(stage, 'lines.json'), toJson(lines))
    k.commit([{ at: at(k, number), folder: stage }])
    return { number, folder: at(k, number) }
  })
}

/** The latest changes as text, for somebody who explains them. */
const lately = list => list.slice(0, 20).map(c => [`- ${c.when.slice(0, 10)}: ${c.what}${c.made ? ' (what was built changed as well)' : ''}`, ...c.pages.slice(0, 10).map(p => `  - ${p.page}` + p.lines.slice(0, 5).map(l => `\n    - ${l.was === null ? 'new: ' + l.is : l.is === null ? 'gone: ' + l.was : `"${l.was}" is now "${l.is}"`}`).join(''))].join('\n')).join('\n').slice(0, 20000)

/** Copies the pages as they are, with their pictures. What is the same as the last time takes no room again. */
async function snapshot(k, m, to, before) {
  if (before !== undefined) { await linkTree(at(k, before, 'pages'), to); return }
  const last = Math.max(0, ...numbersOf(k)), old = last ? at(k, last, 'pages') : null
  const files = [...m.index.keys()].filter(p => p.startsWith(m.base + '/'))
  const missing = []
  for (const p of files) {
    const id = p.slice(m.base.length + 1), dest = path.join(to, id)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    // canon.json is written anew below, and nothing may be written into a file that others share.
    if (old && id !== 'canon.json') try {
      const was = path.join(old, id)
      if (fs.statSync(was).size === m.index.get(p).size && fs.readFileSync(was).equals((await k.source.many([p])).get(p))) { fs.linkSync(was, dest); continue }
    } catch {}
    missing.push(p)
  }
  for (const [p, data] of await k.source.many(missing)) if (data) fs.writeFileSync(path.join(to, p.slice(m.base.length + 1)), data)
  // canon.json lies beside the pages, wherever they were.
  const { pages, ...config } = m.config
  if (Object.keys(config).length) fs.writeFileSync(path.join(to, 'canon.json'), toJson(config))
}
async function linkTree(from, to) {
  for (const p of walk(from).keys()) { const dest = path.join(to, p); fs.mkdirSync(path.dirname(dest), { recursive: true }); try { fs.linkSync(path.join(from, p), dest) } catch { fs.copyFileSync(path.join(from, p), dest) } }
}

const partOf = (m, name) => m.parts.find(p => p.name === name)
/** Where the files of a part lie: those of one of `builds`, or what is in use, as it is there today. */
function sourceOf(k, m, name, builds = []) {
  const n = builds.find(b => m.job(b)?.part === name)
  if (n !== undefined && !m.job(n).in_use && k.hasMade(n)) return at(k, n, 'made')
  // Somebody may have put something newer there, or mended it by hand. That is what is used.
  if (isThere(m, partOf(m, name))) return path.join(k.root, partOf(m, name).at)
  const use = n ?? inUse(m, name)?.number
  return use !== undefined && k.hasMade(use) ? at(k, use, 'made') : null
}
/** Where the files of a build lie. Of the one in use, somebody may have mended something by hand, and that goes along. */
function madeBy(k, m, number) {
  const job = m.job(number)
  return job && (job.in_use ? sourceOf(k, m, job.part) : k.hasMade(number) ? at(k, number, 'made') : null)
}
function howToStart(k, m, part, builds) {
  const line = p => { const from = sourceOf(k, m, p.name, builds); return (from && /^\s*Start:\s*(.+)$/m.exec(readText(path.join(from, 'NOTES.md')) ?? '')?.[1]?.trim()) || null }
  if (part.whole && !m.config.start && !m.parts.some(line)) return 'nobody has written it down. Look into `made/`.'
  if (part.whole) return m.config.start ? `\`${m.config.start}\`, in \`made/\`.` : m.parts.map(p => [p, line(p)]).filter(x => x[1]).map(([p, s]) => `${p.name}: \`${s}\`, in \`made/${p.folder}/\``).join('; ') + '.'
  const real = partOf(m, part.name) ?? part, s = line(real)
  return (s ? `\`${s}\`, in \`made/${real.folder ? real.folder + '/' : ''}\`.` : `nobody has written it down. Look into \`made/${real.folder ? real.folder + '/' : ''}\`.`) + (m.config.start && m.whole ? ` The whole starts with \`${m.config.start}\`, in \`made/\`.` : '')
}

export function job(k, number, changes = {}) {
  return k.locked(async () => {
    const m = await k.model(), old = jobOf(k, m, number), files = []
    const { answer, message: text, notes, number: _, ...more } = changes
    if (more.worker && typeof more.worker === 'object') more.worker = more.worker.name ?? more.worker.kind ?? null
    let next = { ...old, ...Object.fromEntries(Object.entries(more).filter(([, v]) => v !== undefined)) }
    if (!['waiting', 'running'].includes(next.state) && !next.ended) next.ended = stamp()
    for (const [name, v] of [['answer.md', answer], ['message.md', text], ['notes.md', notes]]) if (typeof v === 'string') files.push({ at: at(k, old.number, name), data: v })
    k.commit([jobFile(k, next), ...files])
    // What a builder left when it was ended is kept, but not put in use.
    if (next.kind === 'build' && ['cut_off', 'stopped', 'failed'].includes(next.state) && !k.hasMade(old.number) && waitsInFolder(k, old.number)) { await take(k, old.number).catch(() => {}); next = (await k.model()).job(old.number) }
    return next
  })
}

// ---- folders for workers

/** What the builder saw at each line comes along to somebody who changes it, except at the lines that it is about. */
function seenBefore(k, build, lines, about = []) {
  const then = new Map(readJson(at(k, build, 'lines.json'), []).map(l => [l.page + '\n' + l.line, l]))
  for (const l of lines) { const was = then.get(l.page + '\n' + l.line); if (was && !about.includes(l.number)) Object.assign(l, { seen: was.seen ?? null, open: was.open ?? null }) }
}

/** What a neighbour's copy leaves out: what its builder wrote about it, and its tests. */
export const held = rel => /(^|\/)(NOTES\.md|decided\.jsonl)$/i.test(rel) || /(^|\/)(tests?|__tests__|spec)$/i.test(rel) || /\.(test|spec)\.[cm]?[jt]sx?$/i.test(rel)

const bare = config => { const { tests, workers, pages, ...rest } = config; return rest }

/** The packs on the shelf that a builder of this part gets. */
function shelfFor(k, then, part) {
  const shelf = k.shelf.all(then), first = namedPacks(then, [then.first], shelf)
  if (first.only) { const allowed = namedPacks(then, above(then, part), shelf).named; for (const n of [...shelf.keys()]) if (!allowed.has(n)) shelf.delete(n) }
  for (const n of first.not) shelf.delete(n)
  return shelf
}

const TEST = rel => /(^|\/)(tests?|__tests__|spec)\//i.test(rel) || /\.(test|spec)\.[cm]?[jt]sx?$/i.test(rel)
const NOTE = rel => /(^|\/)(NOTES\.md|decided\.jsonl)$/i.test(rel)
/** One folder as it would go along: what is in it, what is left out, and which of it are notes or tests. */
function goesFrom(at, dir, from, skip) {
  const files = [], left = []
  // As in `walk`, a folder that is skipped takes everything in it along.
  const skipped = rel => rel.split('/').some((_, at, all) => skip(all.slice(0, at + 1).join('/')))
  if (dir) for (const [rel, f] of walk(dir)) if (!f.folder) (skipped(rel) ? left : files).push(rel)
  files.sort(); left.sort()
  return { at, from, files, left, notes: files.filter(NOTE), tests: files.filter(TEST) }
}
/** Where `sourceOf` takes a part from: the number of a build, or "here" for the project. */
const fromOf = (k, dir) => { const n = dir && path.relative(own(k, 'builds'), dir).split(path.sep); return !dir ? null : n.length === 2 && /^\d+$/.test(n[0]) && n[1] === 'made' ? Number(n[0]) : 'here' }

/** What `folder` would put together now for a build or a check of this part, without making anything. */
export function goes(k, { kind, part: name, from = null, builds = [] } = {}) {
  if (!['build', 'check'].includes(kind)) refuse('bad_input', `What goes out can be said for a build or a check, not for "${kind}".`, 'Ask for build or check.')
  return k.locked(async () => {
    const m = await k.model()
    if (m.kind !== 'described') refuse('not_found', 'There is no description here yet, or it isn\'t clear which page is the first.', 'Write a page, or choose the first one.')
    const part = partNamed(m, name), shelf = k.shelf.all(m), folders = [], missing = []
    const pages = [...m.pages.keys()].sort()
    // What the part's pages lead to and isn't there.
    for (const id of part.whole ? m.order ?? pages : part.pages) for (const l of m.pages.get(id)?.links ?? []) {
      const to = target(id, l.to)
      if (!to || l.image || !/\.md$/.test(to)) continue
      if (isPack(to) ? !shelf.has(packName(to)) && !m.pages.has(to) : !m.pages.has(to)) if (!missing.some(x => x.page === id && x.to === to)) missing.push({ page: id, to })
    }
    let packs = [], lines = (m.lines.get(part.name) ?? []).length
    // Every other file that the worker finds, as `folder` and `snapshot` put it there: what lies among the pages, canon.json, and for a build lines.json and the shelf.
    const among = [...m.index.keys()].filter(p => p.startsWith(m.base + '/')).map(p => p.slice(m.base.length + 1)), named = new Set(pages)
    const { pages: _, ...config } = m.config ?? {}
    const also = new Set(['.canon-worker', ...among.filter(id => !named.has(id)).map(id => 'canon/' + id), ...(Object.keys(config).length || among.includes('canon.json') ? ['canon/canon.json'] : [])])
    if (kind === 'build') {
      if (part.whole) refuse('bad_input', 'The whole has no build of its own.', 'Name one of the parts.')
      const shelf = shelfFor(k, m, part)
      packs = [...shelf.keys()].sort()
      also.add('lines.json'); also.add('shelf/packs.md')
      for (const p of shelf.values()) for (const rel of p.files()) also.add(`shelf/${p.name}/${rel}`)
      if (from != null) { const dir = madeBy(k, m, from); folders.push(goesFrom('made/', dir, dir ? fromOf(k, dir) : Number(from), () => false)) }
      else folders.push(goesFrom('made/', null, null, () => false))
      for (const n of neighbours(m, part)) {
        const dir = partOf(m, n) && sourceOf(k, m, n, builds)
        if (dir) folders.push(goesFrom(`parts/${n}/`, dir, fromOf(k, dir), held)); else missing.push({ part: n })
      }
    } else {
      // What lies in made/ beside the parts goes along as well. The parts' own files are in their rows, and aren't left out.
      if (m.whole && exists(path.join(k.root, m.made))) {
        const files = [...walk(path.join(k.root, m.made), { skip: rel => m.parts.some(x => x.folder === rel) })].filter(([, f]) => !f.folder).map(([rel]) => rel).sort()
        if (files.length) folders.push({ at: 'made/', from: 'here', files, left: [], notes: files.filter(NOTE), tests: files.filter(TEST) })
      }
      for (const p of m.parts) {
        const dir = sourceOf(k, m, p.name, builds)
        if (dir) folders.push(goesFrom(`made/${p.folder ? p.folder + '/' : ''}`, dir, fromOf(k, dir), rel => ['NOTES.md', 'decided.jsonl', 'lines.json'].includes(rel)))
        else missing.push({ part: p.name })
      }
    }
    return { pages, packs, folders, lines, missing, also: [...also].sort() }
  })
}

export function folder(k, number, { builds = [] } = {}) {
  return k.locked(async () => {
    const m = await k.model(), job = jobOf(k, m, number)
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canon-worker-')))
    const put = (name, data) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), data) }
    put('.canon-worker', 'This is the folder of a worker of the Canon app. The app starts no other worker from here.\n')
    const pages = at(k, job.number, 'pages')
    await copyTree(pages, path.join(dir, 'canon'))
    const then = await load(new Mapped(pages), { first: m.first })
    if (exists(path.join(pages, 'canon.json'))) put('canon/canon.json', toJson(bare(then.config)))
    // The finished parts that go along, and what is written down about them.
    const finished = names => new Map(names.map(n => [n, partOf(m, n) && sourceOf(k, m, n, builds)]).filter(([, from]) => from))
    let along = []
    if (job.kind === 'build') {
      const part = partNamed(then, job.part), shelf = shelfFor(k, then, part)
      for (const p of shelf.values()) { put(`shelf/${p.name}.md`, p.text); for (const rel of p.files()) put(`shelf/${p.name}/${rel}`, await p.read(rel)) }
      put('shelf/packs.md', k.shelf.page(shelf))
      if (job.from == null) fs.mkdirSync(path.join(dir, 'made')); else await copyTree(madeBy(k, m, job.from), path.join(dir, 'made'))
      // Neighbours come as finished parts, without their builders' notes and without tests, also when building from the pages alone.
      for (const [n, from] of finished(neighbours(then, part))) await copyTree(from, path.join(dir, 'parts', n), { skip: held })
      along = neighbours(then, part)
      const lines = readJson(at(k, job.number, 'lines.json'), [])
      if (job.from != null) seenBefore(k, job.from, lines, aboutOf(k, job.number).lines)
      put('lines.json', toJson(lines))
    } else if (job.kind === 'check' || job.kind === 'light') {
      const built = job.kind === 'check' || job.pages.some(p => { const part = then.partOf.get(p); return part && partOf(m, part.name) && sourceOf(k, m, part.name, builds) })
      if (built) await everything(k, m, path.join(dir, 'made'), builds, false)
      if (job.kind === 'check') along = m.parts.map(p => p.name)
      fs.mkdirSync(path.join(dir, 'tries'))
    } else {
      for (const [name, v] of [['answers.json', m.answers], ['decided.json', m.decided], ['decide.json', m.decide], ['said.json', m.said]]) put(name, toJson(v))
      for (const p of m.parts) { const n = builds.find(b => m.job(b)?.part === p.name) ?? inUse(m, p.name)?.number, t = n && readText(at(k, n, 'notes.md')); if (t) put(`notes/${p.name}.md`, t) }
      // Builds that aren't in use yet have decided something too.
      const more = builds.filter(b => !m.job(b)?.in_use).map(b => [m.job(b)?.part, decidedIn(k, b)]).filter(([p, l]) => p && l.length)
      if (more.length) put('decided.json', toJson({ ...m.decided, ...Object.fromEntries(more.map(([p, l]) => [p, [...(m.decided[p] ?? []).filter(d => d.answer), ...l]])) }))
    }
    const about = aboutOf(k, job.number)
    k.commit([{ at: at(k, job.number, 'about.json'), data: toJson({ ...about, folders: [...(about.folders ?? []), dir], builds: builds.map(Number), ...(job.kind === 'check' ? { with: Object.fromEntries(m.parts.map(p => [p.name, builds.map(b => m.job(b)).find(b => b?.part === p.name)?.number ?? inUse(m, p.name)?.number ?? null])) } : {}) }) },
      ...(along.length ? [jobFile(k, { ...job, made_from: { ...job.made_from, ...madeWith(finished(along)) } })] : [])])
    return dir
  })
}

async function everything(k, m, to, builds, notes) {
  fs.mkdirSync(to, { recursive: true })
  const root = path.join(k.root, m.made)
  if (m.whole && exists(root)) await copyTree(root, to, { skip: p => m.parts.some(x => x.folder === p) })
  for (const p of m.parts) {
    const from = sourceOf(k, m, p.name, builds), dest = path.join(to, p.folder)
    if (!from) continue
    await copyTree(from, dest)
    if (!notes) for (const f of ['NOTES.md', 'decided.jsonl', 'lines.json']) fs.rmSync(path.join(dest, f), { force: true })
  }
}

export function whole(k, builds = []) {
  return act(k, async m => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canon-whole-')))
    ;(k.wholes ??= []).push(dir)
    await everything(k, m, dir, builds, true)
    return dir
  })
}

/** The files that a job has written, wherever they are at the moment. */
export function written(k, job) {
  const out = []
  const add = dir => { for (const [name, f] of walk(dir)) if (!f.folder) out.push({ name, size: f.size, when: f.when ? new Date(f.when).toISOString() : null }) }
  if (k.hasMade(job.number)) add(at(k, job.number, 'made'))
  else for (const dir of aboutOf(k, job.number).folders ?? []) add(path.join(dir, job.kind === 'build' ? 'made' : 'tries'))
  return out.sort((a, b) => ((a.when ?? '') < (b.when ?? '') ? 1 : -1)).slice(0, 2000)
}

/** Takes away folders of workers that nobody needs any more. */
export function tidy(k) {
  const day = Date.now() - 86400000
  for (const n of numbersOf(k)) try {
    const job = readJson(at(k, n, 'job.json'), null)
    if (!job?.ended || Date.parse(job.ended) > day) continue
    for (const dir of aboutOf(k, n).folders ?? []) if (path.basename(dir).startsWith('canon-worker-') && exists(path.join(dir, '.canon-worker'))) fs.rmSync(dir, { recursive: true, force: true })
  } catch {}
}

// ---- what a builder left

/** Whether a worker left something that was never taken over. */
export const waitsInFolder = (k, n) => { if (exists(at(k, n, 'made.json'))) return false; const dir = aboutOf(k, n).folders?.at(-1); return !!dir && walk(path.join(dir, 'made')).size > 0 }
const hashFile = p => { try { return sha(fs.readFileSync(p)) } catch { return null } }
const readLines = text => (text ?? '').split('\n').map(l => { try { const v = JSON.parse(l); return v && typeof v === 'object' ? v : null } catch { return null } }).filter(Boolean)
const decidedIn = (k, n) => decidedFrom(readText(at(k, n, 'decided.jsonl')))
const decidedFrom = text => readLines(text).filter(d => d.decided || d.asked).map(d => ({ page: typeof d.page === 'string' ? d.page.replace(/^canon\//, '') : null, line: typeof d.line === 'string' && d.line !== 'null' ? d.line : null, asked: String(d.asked ?? ''), decided: String(d.decided ?? '') }))

async function manifest(dir) {
  const out = {}, list = [...walk(dir)].filter(([, f]) => !f.folder)
  let i = 0
  await Promise.all(Array.from({ length: 8 }, async () => { while (i < list.length) { const [p, f] = list[i++]; out[p] = [f.size, sha(await fs.promises.readFile(path.join(dir, p)))] } }))
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)))
}

async function take(k, number, from) {
  const m = await k.model(), job = jobOf(k, m, number)
  if (job.kind !== 'build') refuse('bad_input', `Job ${number} isn't a build.`, 'Only what a builder made is kept like this.')
  if (job.in_use) refuse('bad_input', `Build ${number} is in use already.`, 'A new build gets a new number.')
  const dir = from ? path.resolve(from) : aboutOf(k, number).folders?.at(-1)
  if (!dir || !exists(path.join(dir, 'made'))) refuse('not_found', `There is no folder made/ in ${dir ?? 'the folder of that worker'}.`, 'Nothing was taken over.')
  const stage = temp(k, 'made')
  await copyTree(path.join(dir, 'made'), stage)
  const files = [], notes = readText(path.join(stage, 'NOTES.md'))
  const decided = readText(path.join(stage, 'decided.jsonl'))
  if (notes !== null) files.push({ at: at(k, number, 'notes.md'), data: notes })
  // The list of lines stays ours. Only what the builder wrote beside them is taken.
  const lines = readJson(at(k, number, 'lines.json'), [])
  let said = []
  try { said = JSON.parse(readText(path.join(dir, 'lines.json')) ?? '[]') } catch {}
  const by = new Map((Array.isArray(said) ? said : []).map(l => [l?.number, l]))
  for (const l of lines) { const s = by.get(l.number); for (const f of ['seen', 'open']) if (s?.[f] != null && s[f] !== '') l[f] = s[f] }
  files.push({ at: at(k, number, 'lines.json'), data: toJson(lines) }, { at: at(k, number, 'made.json'), data: JSON.stringify(await manifest(stage)) + '\n' })
  const then = await load(new Mapped(at(k, number, 'pages')), { first: m.first }), shelf = k.shelf.all(then)
  // Whoever changes something writes down what they had to decide. What the builder before them decided still holds, if its line is still there.
  const mine = decidedFrom(decided), old = job.from == null ? [] : decidedIn(k, job.from).filter(d => !mine.some(o => o.asked === d.asked) && (!d.line || then.pages.get(d.page)?.lines.some(l => l.text === d.line)))
  if (decided !== null || old.length) files.push({ at: at(k, number, 'decided.jsonl'), data: [...old.map(d => JSON.stringify(d) + '\n'), decided ?? ''].join('') })
  fs.rmSync(path.join(stage, 'decided.jsonl'), { force: true })
  const named = new Set((job.packs ?? []).filter(p => !p.chosen).map(p => p.name)), packs = [...named].map(name => ({ name, chosen: false })), made_from = { ...job.made_from }
  for (const word of (/^\s*Packs:\s*(.+)$/mi.exec(notes ?? '')?.[1] ?? '').split(/[,;]|\s+and\s+/)) {
    const t = word.replace(/[`*[\]]|\(.*?\)/g, '').trim().replace(/\.$/, '').toLowerCase()
    const p = shelf.get(t) ?? shelf.get(t.replace(/\s+/g, '-')) ?? [...shelf.values()].find(p => p.title.toLowerCase() === t)
    if (!p || packs.some(q => q.name === p.name)) continue
    packs.push({ name: p.name, chosen: true })
    made_from['packs/' + p.name + '.md'] = p.hash
  }
  k.commit([{ at: at(k, number, 'made'), folder: stage }, ...files, jobFile(k, { ...job, packs, made_from })])
  return { number: job.number, files: Object.keys(readJson(at(k, number, 'made.json'), {})).length, notes, packs, missing: lines.filter(l => l.seen == null && l.open == null).map(l => l.number) }
}
export const keep = (k, number, from) => act(k, () => take(k, number, from))

// ---- putting builds in use

export const usesOf = m => (m.uses.length ? m.uses : m.jobs.filter(j => j.kind === 'build' && (j.in_use || j.was_in_use)).map(j => ({ when: j.ended ?? j.started, part: j.part, number: j.number })).sort((a, b) => (a.when < b.when ? -1 : 1)))

/** A path in the project, after looking that no link on the way leads out of it. */
function within(k, rel) {
  let dir = path.dirname(path.join(k.root, rel))
  while (!exists(dir)) dir = path.dirname(dir)
  const real = fs.realpathSync(dir)
  if (real !== k.root && !real.startsWith(k.root + path.sep)) refuse('failed', `${rel} leads out of this folder.`, 'Name a folder that really lies inside this one in canon.json.')
  return path.join(k.root, rel)
}

/** The files in the folder of a part that the app didn't put there, or that have changed since. */
export function foreign(k, m, part) {
  const live = path.join(k.root, part.at), use = inUse(m, part.name)
  const mine = use ? readJson(at(k, use.number, 'made.json'), null) : null
  const out = []
  for (const [p, f] of walk(live)) {
    if (f.folder || isLitter(p)) continue
    const was = mine?.[p]
    if (was && was[0] === f.size && hashAt(path.join(live, p), f.sig) === was[1]) continue
    out.push(p)
  }
  return out
}

export async function place(k, numbers, { agreed = false, out = [], work = false } = {}) {
  for (const n of numbers) if (!k.hasMade(n) && waitsInFolder(k, n)) await take(k, n)
  let m = await k.model()
  const now = stamp(), jobs = new Map(), list = [], strange = [], todo = []
  for (const n of [...new Set(numbers.map(Number))]) {
    const job = m.job(n)
    if (!job || job.kind !== 'build') refuse('not_found', `There is no build with the number ${n}.`, 'The list of jobs has all numbers.')
    if (!k.hasMade(n)) refuse('not_found', `What build ${n} made isn't kept.`, 'Have that part built again.')
    const part = partOf(m, job.part) ?? refuse('not_found', `There is no part called ${job.part} any more.`, 'Look at the parts in canon.json.')
    if (todo.some(t => t.part === part)) refuse('bad_input', `Two of these are builds of ${part.name}.`, 'Only one build of a part can be in use.')
    if (!job.in_use) todo.push({ job, part })
  }
  for (const name of out) { const part = partOf(m, name); if (part && inUse(m, name)) todo.push({ job: null, part }) }
  for (const t of todo) {
    t.strange = foreign(k, m, t.part)
    const there = work && t.job ? aboutOf(k, t.job.number).there ?? {} : {}
    if (!agreed) strange.push(...t.strange.filter(f => !(f in there) || there[f] !== hashFile(path.join(k.root, t.part.at, f))).map(f => t.part.at + '/' + f))
  }
  if (strange.length) refuse('replace', `${strange.length === 1 ? 'There is a file' : `There are ${strange.length} files`} in ${m.made}/ that the app didn't put there, or that changed since: ${strange.slice(0, 5).join(', ')}${strange.length > 5 ? ' and more' : ''}.`, 'What is in use stays until somebody agrees to replace it. What is there now will be kept with the build before. Software keeps what it saves if it saves it where DATA_DIR says, as the pack Storage describes.', { files: strange })
  let fresh = Math.max(0, ...numbersOf(k))
  const uses = [...usesOf(m)], change = (j, more) => jobs.set(j.number, { ...(jobs.get(j.number) ?? j), ...more })
  for (const { job, part, strange } of todo) {
    const live = within(k, part.at), use = inUse(m, part.name), full = exists(live) && fs.readdirSync(live).length > 0
    let into
    if (use) {
      change(use, { in_use: false, was_in_use: now })
      if (strange.length || !k.hasMade(use.number)) into = at(k, use.number, 'made')
    } else if (full) {
      // It was there before the app was. It becomes a build, so that it can be had back.
      const n = ++fresh
      change({ number: n, kind: 'build', part: part.name, worker: null, model: null, started: now, ended: now, state: 'done', why: 'It was there before.', cost: null, dollars: null, minutes: null }, { in_use: false, was_in_use: now })
      uses.push({ when: new Date(Date.parse(now) - 1).toISOString(), part: part.name, number: n })
      into = at(k, n, 'made')
    }
    if (job) {
      const stage = temp(k, 'made')
      await copyTree(at(k, job.number, 'made'), stage)
      list.push({ at: live, folder: stage, ...(into && full ? { keep: into } : {}) })
      change(job, { in_use: true })
    } else if (exists(live)) list.push({ at: live, gone: true, ...(into ? { keep: into } : {}) })
    uses.push({ when: now, part: part.name, number: job?.number ?? null })
  }
  if (!list.length && !jobs.size) return
  k.commit([...list, ...[...jobs.values()].map(j => jobFile(k, j)), { at: own(k, 'uses.json'), data: toJson(uses) }])
  m = await k.model()
  for (const { job } of todo) if (job) { noteDecisions(k, m, job); m = await k.model() }
  prune(k, m)
  sweep(k, m)
}
export const use = (k, numbers) => act(k, async () => { const l = [numbers].flat(); await place(k, l, { work: true }); return { used: l.map(Number) } })

/** What a builder had to decide goes onto the list, once its build is in use. */
function noteDecisions(k, m, job) {
  const part = partOf(m, job.part), old = m.decided[job.part] ?? [], files = []
  const same = (a, b) => a.page === b.page && (a.line ?? null) === (b.line ?? null) && a.asked === b.asked
  const news = decidedIn(k, job.number)
  for (const d of news) { if (!m.pages.has(d.page)) d.page = part.page; const was = old.find(o => o.answer && same(o, d)); if (was && (was.answer !== 'keep' || was.decided === d.decided)) d.answer = was.answer }
  const list = [...old.filter(o => o.answer && !news.some(d => same(o, d))), ...news]
  if (JSON.stringify(list) !== JSON.stringify(old)) files.push({ at: own(k, 'decided.json'), data: toJson({ ...m.decided, [job.part]: list }) })
  let number = Math.max(0, ...m.decide.map(i => i.number)) + 1
  // Older ones about this part that nobody has answered are about a build that isn't in use any more.
  const decide = m.decide.map(i => (i.state === 'open' && !i.job && ((i.kind === 'decided' && i.part === job.part && !news.some(d => i.asked === d.asked && !d.answer)) || (i.kind === 'packs' && i.packs?.[job.part])) ? { ...i, state: 'dropped' } : i))
  for (const d of news) if (!d.answer && !decide.some(i => i.kind === 'decided' && i.asked === d.asked && i.part === job.part && ['open', 'later'].includes(i.state)))
    decide.push({ number: number++, kind: 'decided', about: [{ page: d.page, line: d.line }], text: `The pages don't say it: ${d.asked} The builder chose: ${d.decided}`, seen: null, picture: null, answers: [{ letter: 'a', text: 'Yes, keep that', does: 'keep' }, { letter: 'b', text: 'It makes no difference', does: 'nothing' }], state: 'open', answer: null, job: null, part: job.part, asked: d.asked })
  const shelf = k.shelf.all(m), before = m.jobs.filter(j => j.kind === 'build' && j.part === job.part && j.number !== job.number && j.was_in_use).sort((a, b) => (a.was_in_use < b.was_in_use ? 1 : -1))[0]
  const { named, not } = namedPacks(m, above(m, part), shelf)
  const chosen = (job.packs ?? []).filter(p => p.chosen && !named.has(p.name) && !not.has(p.name) && shelf.has(p.name)).map(p => p.name)
  if (chosen.some(n => !before?.packs?.some(p => p.name === n && p.chosen)) && !decide.some(i => i.kind === 'packs' && i.state === 'open' && i.packs?.[job.part])) {
    const titles = chosen.map(n => shelf.get(n).title), words = titles.length < 2 ? titles.join('') : titles.slice(0, -1).join(', ') + ' and ' + titles.at(-1)
    const now = m.pages.get(part.page).text, next = onLine(now, part.page, chosen.map(n => ({ name: n, title: shelf.get(n).title, to: relative(part.page, 'packs/' + n + '.md') })), true)
    const row = t => { const p = parse(t).packs.find(l => /^made (only )?with$/.test(l.how)); return p ? t.split(/\r\n|\n/)[p.row - 1] : null }
    decide.push({ number: number++, kind: 'packs', about: [{ page: part.page, line: null }], text: `${m.whole ? part.name : 'It'} was made with ${words}. Keep it like that?`, seen: null, picture: null, answers: [{ letter: 'a', text: 'Yes, keep it like that', does: 'keep', changes: [{ page: part.page, old: row(now), new: row(next) }] }, { letter: 'b', text: 'No, the next builder may choose again', does: 'nothing' }], state: 'open', answer: null, job: null, packs: { [job.part]: chosen } })
  }
  if (JSON.stringify(decide) !== JSON.stringify(m.decide)) files.push({ at: own(k, 'decide.json'), data: toJson(decide) })
  k.commit(files)
}

/** Forgets what was made in old builds: not the one in use, not the last five before it, and none that something was saved in. */
function prune(k, m) {
  for (const part of new Set(m.jobs.filter(j => j.kind === 'build').map(j => j.part))) {
    const all = m.jobs.filter(j => j.kind === 'build' && j.part === part && k.hasMade(j.number))
    const five = new Set(all.filter(j => !j.in_use && j.was_in_use).sort((a, b) => (a.was_in_use < b.was_in_use ? 1 : -1)).slice(0, 5).map(j => j.number))
    for (const j of all) {
      if (j.in_use || five.has(j.number)) continue
      if (!j.was_in_use && !m.jobs.some(o => o.kind === 'build' && o.part === part && o.number > j.number && (o.in_use || o.was_in_use) && !(o.round && o.round === j.round))) continue
      const mine = readJson(at(k, j.number, 'made.json'), null), dir = at(k, j.number, 'made')
      if (!mine || [...walk(dir)].some(([p, f]) => !f.folder && (mine[p]?.[0] !== f.size || mine[p][1] !== hashFile(path.join(dir, p))))) continue
      const away = temp(k, 'old')
      fs.renameSync(dir, away)
      fs.rmSync(away, { recursive: true, force: true })
    }
  }
}

/** The answers that still count for the files that lie there: those of the build that was tried last, or that was in use, if it had the same files. */
function answersFor(m, k, part, number) {
  const all = (m.answers[part.name] ?? []).filter(a => a.dropped == null), live = hashOf(path.join(k.root, part.at)), use = inUse(m, part.name)
  const tried = [...new Set([...all.toReversed().map(a => a.build), use?.number].filter(b => b != null))]
  const same = build => {
    if (use?.number === build && !foreign(k, m, part).length) return true
    const checks = new Set(all.filter(a => a.build === build && a.check != null).map(a => a.check))
    return [...checks].some(c => m.job(c)?.made_from?.[KEY + part.name] === live) || (k.hasMade(build) && hashOf(at(k, build, 'made')) === live)
  }
  const build = tried.find(same)
  if (build === undefined) return []
  const now = m.lines.get(part.name), has = a => now.some(l => l.page === a.page && l.text === a.line)
  return all.filter(a => a.build === build && has(a)).map(a => ({ ...a, build: number }))
}

/** Says that what is there was built from the pages as they are. */
export async function adopt(k, m, part) {
  const old = inUse(m, part.name), number = Math.max(0, ...numbersOf(k)) + 1, now = stamp(), stage = temp(k, 'job')
  fs.mkdirSync(path.join(stage, 'pages'), { recursive: true })
  await snapshot(k, m, path.join(stage, 'pages'))
  const live = path.join(k.root, part.at)
  await copyTree(live, path.join(stage, 'made'))
  const shelf = k.shelf.all(m), named = [...namedPacks(m, above(m, part), shelf).named].filter(n => shelf.has(n))
  const made_from = Object.fromEntries([...part.pages, ...shared(m)].map(id => [id, m.pages.get(id).hash]))
  for (const n of named) made_from['packs/' + n + '.md'] = shelf.get(n).hash
  Object.assign(made_from, madeWith(new Map(neighbours(m, part).map(n => [n, sourceOf(k, m, n)]).filter(([, from]) => from))))
  const job = { number, kind: 'build', part: part.name, worker: null, model: null, started: now, ended: now, state: 'done', why: 'It was there already, and somebody said that it was built from these pages.', cost: null, dollars: null, minutes: null, in_use: true, opened: now, made_from, packs: named.map(name => ({ name, chosen: false })) }
  fs.writeFileSync(path.join(stage, 'job.json'), toJson(job))
  fs.writeFileSync(path.join(stage, 'message.md'), 'Nobody was asked to build this. It was there already.\n')
  fs.writeFileSync(path.join(stage, 'lines.json'), toJson(m.lines.get(part.name).map(l => ({ number: l.number, page: l.page, line: l.text, seen: null, open: null }))))
  fs.writeFileSync(path.join(stage, 'made.json'), JSON.stringify(await manifest(path.join(stage, 'made'))) + '\n')
  const notes = readText(path.join(live, 'NOTES.md'))
  if (notes !== null) fs.writeFileSync(path.join(stage, 'notes.md'), notes)
  const still = answersFor(m, k, part, number)
  k.commit([{ at: at(k, number), folder: stage }, ...(still.length ? [{ at: own(k, 'answers.json'), data: toJson({ ...m.answers, [part.name]: [...(m.answers[part.name] ?? []), ...still] }) }] : []), ...(old ? [jobFile(k, { ...old, in_use: false, was_in_use: now })] : []), { at: own(k, 'uses.json'), data: toJson([...usesOf(m), { when: now, part: part.name, number }]) }])
  return number
}

// ---- what checkers, sorters and others found

/** Takes a picture out of a worker's folder, if it really lies in there, and gives its new name. */
function picture(k, number, name, into) {
  if (typeof name !== 'string' || !name) return null
  for (const dir of aboutOf(k, number).folders ?? []) for (const p of [path.resolve(dir, name), path.resolve(dir, 'tries', name)]) try {
    const real = fs.realpathSync(p)
    if (!real.startsWith(dir + path.sep) || !fs.statSync(real).isFile() || !/\.(png|jpe?g|webp|gif|svg)$/i.test(real)) continue
    const data = fs.readFileSync(real), out = `${number}-${sha(data).slice(0, 8)}-${path.basename(real).replace(/[^\w.-]+/g, '-').slice(-60)}`
    if (!exists(own(k, into, out))) k.commit([{ at: own(k, into, out), data }])
    return out
  } catch {}
  return exists(own(k, into, path.basename(name))) ? path.basename(name) : null
}

// ---- pictures

/** What no longer refers to a picture, and what still does: { files, answers, decide, gone }. */
function pictureUse(k, m) {
  const used = new Set(), answers = {}
  for (const [part, all] of Object.entries(m.answers)) {
    // Of several answers to one line about one build, the last counts. Those about a build that is gone can never count again.
    const last = new Map(all.map((a, i) => [JSON.stringify([a.page, a.line, a.build ?? null]), i]))
    const counts = (a, i) => last.get(JSON.stringify([a.page, a.line, a.build ?? null])) === i && (a.build == null || m.job(a.build)?.in_use || k.hasMade(a.build))
    answers[part] = all.map((a, i) => { if (!a.picture) return a; if (counts(a, i)) { used.add(path.basename(a.picture)); return a } const { picture: _, ...rest } = a; return rest })
  }
  const waits = i => ['open', 'later'].includes(i.state)
  const decide = m.decide.map(i => { if (!i.picture) return i; if (waits(i)) { used.add(path.basename(i.picture)); return i } return { ...i, picture: null } })
  // What somebody has added to their own words is theirs.
  for (const s of m.said) if (s.picture) used.add(path.basename(s.picture))
  return { used, answers, decide }
}
const picturesIn = k => { try { return fs.readdirSync(own(k, 'seen')).filter(n => /\.(png|jpe?g|webp|gif|svg)$/i.test(n)) } catch { return [] } }
/** The pictures that no answer and nothing to decide refers to any more. */
export function leftPictures(k, m) {
  if (m.kind !== 'described') return []
  const { used } = pictureUse(k, m)
  return picturesIn(k).filter(n => !used.has(n))
}
/** Deletes them. Called with the lock held, when everything else is written. */
export function sweep(k, m) {
  if (m.kind !== 'described') return
  const { used, answers, decide } = pictureUse(k, m), files = picturesIn(k).filter(n => !used.has(n)).map(n => ({ at: own(k, 'seen', n), gone: true }))
  if (JSON.stringify(answers) !== JSON.stringify(m.answers)) files.push({ at: own(k, 'answers.json'), data: toJson(answers) })
  if (JSON.stringify(decide) !== JSON.stringify(m.decide)) files.push({ at: own(k, 'decide.json'), data: toJson(decide) })
  k.commit(files)
}

/** said.json as it is once these lines have been answered, if that settles something. */
export function saidFile(k, m, entries) {
  // The last answer to each of its lines, given or found since it was decided, about what is in use.
  const last = (a, since) => {
    const own = entries.findLast(e => e.page === a.page && e.line === a.line); if (own) return own.answer === true
    return Object.entries(m.answers).some(([part, l]) => { const e = l.findLast(e => e.page === a.page && e.line === a.line && e.dropped == null); return e?.answer === true && (e.when ?? '') >= since && (e.build == null || e.build === inUse(m, part)?.number) })
  }
  const list = m.said.map(s => { const about = [s.about ?? []].flat(); return s.state === 'to_build' && about.length && about.every(a => a.line && last(a, s.since ?? s.when)) ? { ...s, state: 'settled', settled: stamp() } : s })
  return JSON.stringify(list) === JSON.stringify(m.said) ? [] : [{ at: own(k, 'said.json'), data: toJson(list) }]
}

/** The name of a picture that is kept already, or that lies in the folder of this job. */
const keptPicture = (k, number, name) => (typeof name === 'string' && exists(own(k, 'seen', path.basename(name))) ? path.basename(name) : number ? picture(k, number, name, 'seen') : null)

const REASON = { not_true: 'This line isn\'t true', cannot_tell: 'Nobody could tell whether this is so' }
export const tried = (k, number, answers) => act(k, async m => {
  const job = jobOf(k, m, number)
  if (!Array.isArray(answers)) refuse('bad_input', 'What a checker found is a list.', 'Give one entry for each line.')
  const lines = new Map(readJson(at(k, job.number, 'lines.json'), []).map(l => [l.number, l])), pictures = {}
  const part = partNamed(m, job.part), about = aboutOf(k, job.number), builds = (about.builds ?? []).map(b => m.job(b)).filter(Boolean)
  const build = part.whole ? null : builds.find(b => b.part === part.name)?.number ?? about.with?.[part.name] ?? inUse(m, part.name)?.number ?? null
  const now = m.lines.get(part.name), list = [...(m.answers[part.name] ?? [])], entries = [], rev = await stamped(k)
  let decide = [...m.decide], next = Math.max(0, ...decide.map(i => i.number)) + 1
  const last = new Map(answers.filter(a => a && lines.has(Number(a.line)) && [true, false, null].includes(a.answer)).map(a => [Number(a.line), a]))
  for (const [n, a] of [...last].sort((x, y) => x[0] - y[0])) {
    const l = lines.get(n)
    // Whoever looks for what was missed gives a new answer only where something isn't true. The others keep theirs, and it is remembered that somebody has looked twice.
    if (job.missed && a.answer !== false) { const e = a.answer && list.findLast(x => x.page === l.page && x.line === l.line && x.build === build && x.dropped == null); if (e) list[list.indexOf(e)] = { ...e, twice: true }; continue }
    const firm = now.find(x => x.page === l.page && x.text === l.line)?.firm
    const pic = picture(k, job.number, a.picture, 'seen')
    if (pic) pictures[n] = pic
    const e = { page: l.page, line: l.line, answer: a.answer, ...(a.saw != null ? { saw: String(a.saw) } : {}), ...(pic ? { picture: pic } : {}), by: job.worker ?? 'an AI', build, check: job.number, when: stamp(), ...rev }
    const old = list.filter(x => x.page === l.page && x.line === l.line && x.dropped == null), before = old.at(-1), decision = old.findLast(x => x.by === 'person' || x.accepted)
    const shown = before && before.answer !== true && !before.accepted && before.by !== 'person'     // it was shown again since, and nobody has said it is all right
    const stays = a.answer !== true && !firm && decision && !shown && (decision.accepted || decision.answer === true)
    // Until somebody has compared what was seen then and now.
    if (stays) e.carried = true
    if (stays && decision.accepted) e.accepted = decision.accepted
    list.push(e); entries.push(e)
    if (stays && !decision.accepted) { const c = { ...e, answer: true, by: 'person' }; list.push(c); entries.push(c) }
    const mine = i => ['open', 'later'].includes(i.state) && ['not_true', 'cannot_tell'].includes(i.kind) && i.about?.length === 1 && i.about[0].page === l.page && i.about[0].line === l.line
    if (a.answer === true || stays) { decide = decide.map(i => (mine(i) ? { ...i, state: 'settled' } : i)); continue }
    const kind = a.answer === false ? 'not_true' : 'cannot_tell'
    const reason = decision?.accepted ? ` You had accepted it, because: ${decision.accepted}` : ''
    const text = `${REASON[kind]}: "${l.line}"${reason}`
    const own = decide.find(mine)
    if (own?.job) continue
    const answersTo = kind === 'not_true'
      ? [{ letter: 'a', text: 'The words are right, so build it again', does: 'build' }, { letter: 'b', text: 'It is all right as it is', does: 'accept' }, { letter: 'c', text: 'It is so, I have looked', does: 'right' }]
      : [{ letter: 'a', text: 'It is so, I have looked', does: 'right' }, { letter: 'b', text: 'It isn\'t so, build it again', does: 'build' }, { letter: 'c', text: 'It is all right as it is', does: 'accept' }]
    const item = { ...(decision?.accepted ? { reason: decision.accepted } : {}), number: own?.number ?? next++, kind, about: [{ page: l.page, line: l.line }], text, seen: e.saw ?? null, picture: pic, answers: answersTo, state: own?.state ?? 'open', answer: null, job: null }
    decide = own ? decide.map(i => (i === own ? item : i)) : [...decide, item]
  }
  // What a sorter wrote about lines that are all true now is settled as well.
  const good = (page, line) => entries.findLast(e => e.page === page && e.line === line)?.answer === true
  decide = decide.map(i => (['open', 'later'].includes(i.state) && ['not_true', 'cannot_tell', 'said'].includes(i.kind) && i.about?.length && i.about.every(a => a.line && good(a.page, a.line)) ? { ...i, state: 'settled' } : i))
  const files = [{ at: own(k, 'answers.json'), data: toJson({ ...m.answers, [part.name]: list }) }]
  if (JSON.stringify(decide) !== JSON.stringify(m.decide)) files.push({ at: own(k, 'decide.json'), data: toJson(decide) })
  // What was tried on a build that isn't in use any more says nothing about the one that is.
  k.commit([...files, ...saidFile(k, m, part.whole || build === (inUse(m, part.name)?.number ?? null) ? entries : [])])
  sweep(k, await k.model())
  const n = v => [...last.values()].filter(a => a.answer === v).length
  return { answered: last.size, true: n(true), not_true: n(false), cannot_tell: n(null), missing: [...lines.keys()].filter(x => !last.has(x)), pictures }
})

export const lit = (k, round) => act(k, async m => {
  if (!round || !Array.isArray(round.things)) refuse('bad_input', 'A round of the light has a list of things.', 'Give it as in light.json.')
  const rounds = [...m.light.rounds], number = round.number ?? Math.max(0, ...rounds.map(r => r.number)) + 1
  const job = m.jobs.findLast(j => j.kind === 'light'), from = n => (round.job ?? job ? picture(k, round.job ?? job.number, n, 'light') : exists(own(k, 'light', path.basename(String(n)))) ? path.basename(n) : null)
  const list = Array.isArray(round.pages) ? round.pages : Object.keys(round.pages ?? {})
  const pages = Object.fromEntries((list.length ? list : [...new Set(round.things.map(t => t.page))]).map(id => [id, round.pages?.[id] ?? job?.made_from?.[id] ?? (job && exists(at(k, job.number, 'pages', id)) ? sha(fs.readFileSync(at(k, job.number, 'pages', id))) : m.pages.get(id)?.hash)]))
  const known = new Set(rounds.flatMap(r => r.things.map(t => t.id)))
  const old = rounds.flatMap(r => r.things)
  const things = round.things.map(t => {
    let id = t.id ?? old.findLast(o => o.page === t.page && o.ask === t.ask)?.id
    if (id == null) { const base = packName(t.page) + '-' + (String(t.name ?? 'thing').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'thing'); id = base; for (let n = 2; known.has(id); n++) id = base + '-' + n }
    known.add(id)
    const pic = v => (v && v.picture ? { ...v, picture: from(v.picture) } : v)
    return { ...t, id, lines: t.lines ?? [], now: pic(t.now) ?? null, sheets: (t.sheets ?? []).map(pic), groups: t.groups ?? [] }
  })
  const { job: _, ...rest } = round
  const entry = { when: stamp(), how: 'asked', cost: null, ...rest, number, by: round.by ?? things[0]?.sheets.length ?? 0, pages, things }
  const place = rounds.findIndex(r => r.number === number)
  if (place >= 0) rounds[place] = entry; else rounds.push(entry)
  k.commit([{ at: own(k, 'light', 'light.json'), data: toJson({ ...m.light, rounds }) }])
  return { number }
})

/** What the sorter recommends, why, and what can go on without an answer, kept beside the thing. Nothing is made up for them. */
function sorterSays(f) {
  const text = v => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const letter = text(f.recommended ?? f.recommend)
  return { recommended: letter && (f.answers ?? []).some((a, i) => (a.letter ?? String.fromCharCode(97 + i)).toLowerCase() === letter.toLowerCase()) ? letter.toLowerCase() : null, because: text(f.because ?? f.why ?? (letter ? f.reason : null)), continues: text(f.continues) }
}

export const sorted = (k, { decide: found = [], other = [], mend = [], job, again, beside } = {}) => act(k, async m => {
  const by = m.job(job) ?? m.jobs.findLast(j => ['sort', 'say'].includes(j.kind)), from = by?.number ?? job ?? 0
  let list = [...m.decide], next = Math.max(0, ...list.map(i => i.number)) + 1
  const key = i => JSON.stringify([i.kind, (i.about ?? []).map(a => [a.page, a.line ?? null])]), numbers = []
  // The sorter has looked at everything that the app had put on the list by itself.
  const sorts = !beside && (!by || by.kind === 'sort')
  // A line that the owner had accepted with a reason is shown to them again, with that reason, whatever a sorter makes of it.
  const meant = (f, i) => [f.about ?? []].flat().some(a => a.page === i.about?.[0]?.page && a.line === i.about?.[0]?.line), reminds = i => i.reason && !found.some(f => meant(f, i))
  if (sorts) list = list.map(i => (i.state === 'open' && !i.job && ['not_true', 'cannot_tell'].includes(i.kind) && !reminds(i) ? { ...i, state: 'dropped' } : i))
  // What builders decided and the sorter left out isn't lost. It can be looked at below the list.
  if (sorts) list = list.map(i => (i.state === 'open' && !i.job && i.kind === 'decided' ? (found.some(f => f.kind === 'decided' && alike(String(f.text), i.text) > 0.35) ? { ...i, state: 'dropped' } : { ...i, aside: true }) : i))
  // A list that is made once more takes the place of the one that was made of the same things before.
  if (again) list = list.map(i => (i.state === 'open' && i.job && m.job(i.job)?.kind === 'sort' ? { ...i, state: 'dropped' } : i))
  for (const f of found) {
    const kind = ['not_true', 'cannot_tell', 'decided', 'contradiction', 'light', 'packs', 'said', 'round'].includes(f.kind) ? f.kind : by?.kind === 'say' ? 'said' : 'not_true'
    const item = { number: 0, kind, about: [f.about ?? []].flat().map(a => ({ page: a.page, line: a.line ?? null })), text: String(f.text ?? '') + (m.decide.filter(i => i.state === 'open' && !i.job && i.reason && meant(f, i)).map(i => ` You had accepted it, because: ${i.reason}`)[0] ?? ''), ...(kind === 'round' ? { round: f.round } : {}), ...(f.must === false ? { must: false } : {}), ...sorterSays(f), seen: f.seen ?? null, picture: keptPicture(k, from, f.picture), answers: ownWords(f).answers.map((a, i) => withWords({ ...a, letter: a.letter ?? String.fromCharCode(97 + i), text: a.text, does: a.does ?? 'nothing' }, a.changes)), state: 'open', answer: null, job: from || null }
    // What was on the list before is brought up to date. Of what is found now, and of what people have said, each is a thing of its own.
    const old = kind === 'said' ? -1 : list.findIndex(i => ['open', 'later'].includes(i.state) && i.job && !numbers.includes(i.number) && key(i) === key(item) && item.about.some(a => a.line))
    if (old >= 0) { item.number = list[old].number; item.state = list[old].state; list[old] = item } else { item.number = next++; list.push(item) }
    numbers.push(item.number)
  }
  // Where something else was seen than before, what the owner had said about it doesn't count until they look again.
  const answers = structuredClone(m.answers)
  // Whoever has sorted this has compared what was seen in the checks since the sorting before.
  const earlier = m.jobs.findLast(j => j.kind === 'sort' && j.state === 'done' && j.number < from)?.number ?? 0
  if (sorts) for (const l of Object.values(answers)) for (const e of l) if ((e.check ?? 0) > earlier) delete e.carried
  for (const o of other) for (const [name, l] of Object.entries(answers)) {
    const line = typeof o === 'number' ? null : o.text ?? (typeof o.line === 'string' ? o.line : null), number = typeof o === 'number' ? o : o.number ?? (typeof o.line === 'number' ? o.line : null)
    if (o.part && partNamed(m, o.part).name !== name) continue
    const text = line ?? m.lines.get(name)?.find(x => x.number === number)?.text
    const hit = e => e.line === text && (!o.page || e.page === o.page) && e.dropped == null, at = l.findLastIndex(e => hit(e) && e.check != null)
    if (at < 0) continue
    // It no longer counts, and stays in the record, marked as dropped by this sorter.
    if (l[at].by === 'person' && l[at].answer === true) l[at] = { ...l[at], dropped: from || true }
    else if (l[at].accepted) {
      const { accepted, ...rest } = l[at]
      l[at] = rest
      if (!list.some(i => ['open', 'later'].includes(i.state) && i.about?.some(a => a.page === rest.page && a.line === rest.line)))
        list.push({ number: next, kind: rest.answer === null ? 'cannot_tell' : 'not_true', about: [{ page: rest.page, line: rest.line }], text: `Something else was seen here than when you accepted it: "${rest.line}" Your reason was: ${accepted}`, seen: rest.saw ?? null, picture: rest.picture ?? null, answers: [{ letter: 'a', text: 'The words are right, so build it again', does: 'build' }, { letter: 'b', text: 'It is all right as it is', does: 'accept' }], state: 'open', answer: null, job: from || null }), numbers.push(next++)
    }
  }
  // What the sorter says only the software is wrong about is a mend, written beside the check's answer, so that nobody has to type it. Building it is agreed to as any build.
  const mended = []
  for (const o of [mend].flat()) {
    if (!o || typeof o !== 'object') continue
    let name
    try { name = o.part != null ? partNamed(m, o.part).name : null } catch { continue }
    for (const [part, l] of Object.entries(answers)) {
      if (name && part !== name) continue
      const number = typeof o.number === 'number' ? o.number : typeof o.line === 'number' ? o.line : null
      const text = typeof o.line === 'string' ? o.line : o.text ?? m.lines.get(part)?.find(x => x.number === number)?.text
      if (!text) continue
      const at = l.findLastIndex(e => e.line === text && (!o.page || e.page === o.page))
      // Only a check's answer that the line isn't true, and that still counts. What somebody answered themselves goes before it.
      if (at < 0 || l[at].check == null || l[at].by === 'person' || l[at].answer !== false || l[at].accepted) continue
      if (!l[at].mend) { l[at] = { ...l[at], mend: true, sorted: from }; mended.push({ part, page: l[at].page, line: text }) }
    }
  }
  const files = [{ at: own(k, 'decide.json'), data: toJson(list) }]
  if (JSON.stringify(answers) !== JSON.stringify(m.answers)) files.push({ at: own(k, 'answers.json'), data: toJson(answers) })
  k.commit(files)
  sweep(k, await k.model())
  return { numbers, mended }
})

export const said = (k, list) => act(k, async m => {
  const out = [...m.said]
  for (const s of [list].flat()) {
    if (!s || typeof s.text !== 'string') refuse('bad_input', 'What somebody said is a text.', 'Give { text }.')
    const e = { when: stamp(), picture: null, state: 'waiting', about: null, ...s }
    const pic = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/.exec(e.picture ?? '')
    if (pic) { const data = Buffer.from(pic[2], 'base64'), name = `said-${sha(data).slice(0, 12)}.${pic[1].replace('jpeg', 'jpg')}`; k.commit([{ at: own(k, 'seen', name), data }]); e.picture = name }
    else if (e.picture) e.picture = path.basename(String(e.picture))
    if (e.state === 'settled') e.settled ??= stamp()
    const i = out.findIndex(o => o.when === e.when && o.text === e.text)
    if (i >= 0) out[i] = { ...out[i], ...e }; else out.push(e)
  }
  k.commit([{ at: own(k, 'said.json'), data: toJson(out) }])
  return out
})

export const round = (k, r = {}) => act(k, async m => {
  const list = [...m.rounds], number = r.round ?? Math.max(0, ...list.map(x => x.round), ...m.jobs.map(j => j.round ?? 0)) + 1
  const i = list.findIndex(x => x.round === number), old = list[i]
  const e = { round: number, parts: [], dollars: null, spent: 0, builders: 1, started: stamp(), ended: null, state: 'running', why: null, ...old, ...r }
  e.round = number
  if (!['waiting', 'running', 'asking'].includes(e.state) && !e.ended) e.ended = stamp()
  if (old?.state === 'asking' && e.state === 'running') { (k.renewed ??= new Set()).add(number) }
  if (i >= 0) list[i] = e; else list.push(e)
  k.commit([{ at: own(k, 'rounds.json'), data: toJson(list) }])
  return e
})

// ---- what is remembered for the person

export async function places(k, changes) {
  const file = path.join(k.home, 'places.json')
  if (!changes) return readJson(file, {})[k.key()] ?? {}
  const all = await k.personal('places.json', {}, p => { const old = p[k.key()] ?? {}; p[k.key()] = { ...old, ...changes, ...(changes.parts ? { parts: { ...old.parts, ...changes.parts } } : {}) }; return p })
  k.scan()
  return all[k.key()]
}
const plain = what => (typeof what === 'string' ? what : JSON.stringify(what, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)))
export async function agreed(k, what) { return readJson(path.join(k.home, 'agreed.json'), []).some(a => a.place === k.place && a.command === plain(what)) }
export async function agree(k, what) {
  if (what == null || what === '') refuse('bad_input', 'It isn\'t said what somebody has agreed to.', 'Give the command.')
  await k.personal('agreed.json', [], l => (l.some(a => a.place === k.place && a.command === plain(what)) ? l : [...l, { place: k.place, command: plain(what), when: stamp() }]))
  return true
}

/** The folder for what the software saves, made with the one thing that the app ever writes there. */
export const data = (k, name) => act(k, async m => {
  const root = within(k, m.data)
  if (!exists(root)) { const stage = temp(k, 'data'); fs.mkdirSync(stage, { recursive: true }); fs.writeFileSync(path.join(stage, '.gitignore'), '*\n'); k.commit([{ at: root, folder: stage }]) }
  const to = name && m.whole && name !== '*' ? path.join(root, partNamed(m, name).name) : root
  fs.mkdirSync(to, { recursive: true })
  return to
})

/** A picture in `seen/` or `light/`, also of a project whose files aren't on this disk. */
export async function file(k, name) {
  const n = path.posix.normalize(String(name))
  if (!/^(seen|light)\/[^/]+$/.test(n)) refuse('bad_input', `${name} isn't the name of a picture.`, 'It begins with seen/ or light/.')
  return (await k.source.many(['.canon/' + n])).get('.canon/' + n) ?? null
}
