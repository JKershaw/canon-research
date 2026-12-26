// Review: how a project stands, as one snapshot that everybody gets alike, why each answer counts, and two versions side by side.
// Nothing here writes into the project.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { load, overview, inUse, changedSince } from './model.js'
import { refuse, readText } from './store.js'
import { sha } from './pages.js'
import * as git from './git.js'
import { openThings, stands } from './deeds.js'

const LISTS = ['works', 'fails', 'unclear', 'untried', 'stale', 'conflicting']
const WORD = { works: 'works', fails: 'fails', unclear: 'is a line nobody could tell', untried: 'wasn\'t tried', stale: 'would be tried again', conflicting: 'has evidence that disagrees' }

/** The version of Canon, as `canon --version` prints it, or null if it can't be found. */
export function appVersion() {
  if (process.env.CANON_VERSION) return process.env.CANON_VERSION
  const here = path.dirname(fileURLToPath(import.meta.url))
  for (const at of [path.join(here, '..', 'app', 'pack.js'), path.join(here, '..', 'command', 'pack.js')]) {
    const v = /^const VERSION = '([^']+)'/m.exec(readText(at) ?? '')?.[1]
    if (v) return v
  }
  return null
}

/** Where the project's folder stands in git: { revision, dirty, top, inside }. Without git all are null. */
export async function where(root) {
  const none = { revision: null, dirty: null, top: null, inside: null }
  if (!root) return none
  const r = await git.repository(root).catch(() => null)
  if (!r) return none
  const out = (await git.git(['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', '--', '.'], { cwd: root }).catch(() => null))?.toString() ?? null
  return { revision: r.head ?? null, dirty: out === null ? null : out.length > 0, top: r.top, inside: r.inside, status: out }
}
/** What goes with an answer that is written now: the commit that the folder is at, and whether it had changes that weren't committed. */
export async function stamped(k) {
  if (k.looking) return { revision: null, dirty: null }
  const w = await where(k.root)
  return { revision: w.revision, dirty: w.dirty }
}

/** A commit of the project's own repository, read like a folder. */
class Commit {
  constructor(top, inside, commit, place) { this.top = top; this.inside = inside; this.commit = commit; this.place = place; this.looking = true; this.kind = 'git' }
  async index() {
    if (this.all) return this.all
    const files = await git.files(this.top, this.commit)
    this.all = new Map([...files].filter(([p]) => p.startsWith(this.inside)).map(([p, f]) => [p.slice(this.inside.length), f]))
    return this.all
  }
  async holds(paths) { const all = await this.index(); return paths.map(p => all.has(p)) }
  async many(paths) {
    const all = await this.index(), ids = paths.filter(p => all.has(p)).map(p => all.get(p).blob)
    const got = await git.blobs(this.top, ids), out = new Map()
    for (const p of paths) if (all.has(p)) out.set(p, got.get(all.get(p).blob) ?? null)
    return out
  }
}

// ---- observations

const said = e => (e.accepted ? 'accepted' : e.answer === true ? 'yes' : e.answer === false ? 'no' : 'unclear')
const sourceOf = e => (e.by === 'person' ? 'owner' : e.check != null ? `check ${e.check}` : e.build != null ? `build ${e.build}` : null)
function basisOf(e) {
  if (e.accepted) return `accepted by the owner: ${e.accepted}`
  if (e.by === 'person') return e.check != null ? 'the owner\'s own answer, which held on when a checker tried it again' : 'the owner\'s own answer'
  if (e.check != null) return e.carried ? 'tried by a checker who didn\'t build it; the owner had said otherwise before' : 'tried by a checker who didn\'t build it'
  if (e.build != null) return 'the builder\'s own try'
  return null
}

/** All observations of one line, the oldest first, with which of them are superseded.
 *  For a part, a new build supersedes every observation about an earlier build. An answer that names no build (such as the owner's
 *  before anything was built) is superseded only by a later observation on a build, and never while it counts for the build in use,
 *  as `canon status` counts it (`answered` in model.js). `by` is the first later observation on a later build, or else the build in use. */
function observe(list, whole, use, firm) {
  const earlier = e => use && typeof e.build === 'number' && e.build < use.number
  // What `canon status` counts for the build in use when nothing was answered about it: the owner's last yes or acceptance.
  const live = list.filter(a => a.dropped == null)
  const kept = whole || firm || live.some(a => (a.build ?? null) === (use?.number ?? null)) ? null
    : live.findLast(a => a.by === 'person' && (a.accepted || a.answer === true)) ?? null
  const counts = e => (e.build ?? null) === (use?.number ?? null) || e === kept
  return list.map((e, i) => {
    let by = null
    if (e.dropped != null) by = `sort ${e.dropped}`
    else if (whole || typeof e.build === 'number') {
      for (const later of list.slice(i + 1)) {
        const newer = whole ? later.revision != null && e.revision != null && later.revision !== e.revision : typeof later.build === 'number' && later.build > e.build
        if (newer) { by = sourceOf(later) ?? 'a later answer'; break }
      }
      if (!by && !whole && earlier(e)) by = `build ${use.number}`
    } else if (!counts(e)) {
      const later = list.slice(i + 1).find(x => typeof x.build === 'number')
      if (later) by = sourceOf(later) ?? 'a later answer'
    }
    return { answer: said(e), by: e.by ?? null, source: sourceOf(e), revision: e.revision ?? null, dirty: e.dirty ?? null, when: e.when ?? null, basis: basisOf(e), saw: e.saw ?? null, superseded: by ? { by } : false, entry: e }
  })
}

// ---- the snapshot

/** The lines of every part and of the whole, with their lists: { lines, refOf, partsOrder }. */
export function linesOf(m, name) {
  if (m.kind !== 'described') return { lines: [], others: [] }
  const o = overview(m), out = []
  for (const s of o.list) {
    const part = s.part, use = part.whole ? null : inUse(m, part.name), label = part.whole ? name : part.name
    const all = m.answers[part.name] ?? []
    for (const l of s.lines) {
      const obs = observe(all.filter(e => e.page === l.page && e.line === l.text), !!part.whole, use, !!l.firm)
      const old = !!l.stale && (l.answer !== undefined || !!l.accepted)
      const base = old ? 'stale' : l.accepted ? 'works' : l.answer === true ? 'works' : l.answer === false ? 'fails' : l.answer === null ? 'unclear' : 'untried'
      // Answers that aren't superseded and are about what is in use. Being newer doesn't make one win, and an acceptance is a decision.
      const live = obs.filter(x => !x.superseded && x.answer !== 'accepted' && (part.whole || (x.entry.build ?? null) === (use?.number ?? null)))
      const clash = live.some(x => x.answer === 'yes') && live.some(x => x.answer !== 'yes')
      const state = !old && clash ? 'conflicting' : base
      // A line in `untried` has nothing that counts for what is in use, so it shows no last answer. Earlier observations stay in its list.
      const last = state === 'untried' ? null : obs.at(-1), had = obs.at(-1)
      const why = {
        untried: !had ? 'Nobody has ever tried it, so there is no evidence.'
          : `${typeof had.entry.build === 'number' ? `Only an earlier build was tried (build ${had.entry.build})` : 'It was only answered before it was built'}, last ${had.when ? `on ${had.when}` : 'at a time that wasn\'t recorded'}${use ? `, and build ${use.number} is in use now` : ''}, so nothing counts for it yet.`,
        stale: `It was tried with ${s.replaced.join(', ') || 'a part'} as ${s.replaced.length > 1 ? 'they were' : 'it was'} then, and that is another one now, so it would be tried again.`,
        works: l.accepted ? `The owner accepted it: ${l.accepted}` : 'It was tried, and it is so.',
        fails: 'It was tried, and it isn\'t so.',
        unclear: 'Somebody tried it and couldn\'t tell.',
        conflicting: `Its answers disagree: ${live.map(x => `${x.source ?? 'somebody'} said ${x.answer}`).join(', ')}. Being newer doesn't make one of them win.`,
      }[state]
      out.push({
        ref: `${label}:${l.number}`, part: label, number: l.number, page: l.page, text: l.text, firm: !!l.firm,
        answer: last?.answer ?? null, by: last?.by ?? null, when: last?.when ?? null, saw: last?.saw ?? null, revision: last?.revision ?? null,
        observations: obs.map(({ entry, ...x }) => x), why, state, ...(state === 'conflicting' ? { last: base } : {}),
      })
    }
  }
  return { lines: out, o }
}

function gapsOf(lines) {
  const lastNo = l => l.observations.at(-1)?.answer === 'no'
  const tiers = [l => l.state === 'fails' && l.firm, l => l.state === 'fails', l => l.state === 'conflicting', l => l.state === 'unclear', l => l.state === 'stale' && l.firm && lastNo(l), l => l.state === 'stale' && l.firm]
  const out = []
  for (const t of tiers) for (const l of lines) if (out.length < 5 && !out.includes(l.ref) && t(l)) out.push(l.ref)
  return out
}

/** The things that wait for the owner, as `canon decide` lists them. */
function decisionsOf(m, o, lines) {
  if (m.kind !== 'described') return []
  const open = openThings(m, o), list = [...[...open.slice(0, 10), ...m.decide.filter(i => i.state === 'later' && stands(m, o, i))].slice(0, 10)]
  const refOf = a => lines.find(l => l.page === a.page && l.text === a.line)?.ref
  return list.map(i => ({
    number: i.number, question: i.text, options: (i.answers ?? []).map(a => ({ letter: a.letter, text: a.text })),
    recommended: i.recommended ?? null, reason: i.because ?? null, continues: i.continues ?? null,
    about: [...new Set((i.about ?? []).map(a => (a.line ? refOf(a) : null)).filter(Boolean))],
  }))
}

/** The pages that have changed since the last commit, also those removed or renamed. */
function proposedOf(m, w) {
  if (!w.top) return []
  const prefix = w.inside + m.base + '/', out = new Set()
  const rows = (w.status ?? '').split('\0').filter(Boolean)
  for (const r of rows) { const p = r.slice(3); if (p.startsWith(prefix) && p.endsWith('.md')) out.add(p.slice(prefix.length)) }
  if (!w.revision) for (const id of m.pages.keys()) out.add(id)
  return [...out].sort().map(page => ({ page }))
}

/** Builds the snapshot of a model. `w` is where it stands in git. */
export function snapshotOf(k, m, w, { taken = new Date().toISOString(), working: going } = {}) {
  const name = m.kind === 'described' ? k.name(m) : k.titled ? k.titled(m, m.place ?? '') : null
  const { lines, o } = linesOf(m, name)
  const lists = Object.fromEntries(LISTS.map(n => [n, lines.filter(l => l.state === n).map(({ state, ...l }) => l)]))
  const totals = { lines: lines.length, ...Object.fromEntries(LISTS.map(n => [n, lists[n].length])) }
  const jobs = going ?? m.jobs.filter(j => ['waiting', 'running'].includes(j.state))
  const paid = m.jobs.filter(j => typeof j.cost === 'number')
  const left = m.looking ? null : k.budget(m), limit = left === null ? 'none' : readLimit(k)
  const unknown = ['How much of the Harbour or subscription allowance is left can\'t be known here.']
  if (m.kind === 'described') for (const part of m.parts) {
    const own = m.jobs.filter(j => j.part === part.name && j.worker && ['done', 'cut_off', 'failed', 'stopped'].includes(j.state))
    if (own.some(j => typeof j.cost !== 'number')) unknown.push(`The workers of ${part.name} didn't always tell what their work cost, so what was spent on it isn't all known.`)
  }
  const unrecorded = lines.filter(l => l.observations.some(x => x.revision === null)).length
  if (unrecorded) unknown.push(`${unrecorded === 1 ? 'One line has' : `${unrecorded} lines have`} evidence whose revision wasn't recorded.`)
  const body = {
    snapshot: { id: null, taken, revision: w.revision, dirty: w.dirty, app: appVersion() },
    project: { name, first: m.first ?? null },
    versions: { working: w.revision, proposed: m.kind === 'described' ? proposedOf(m, w) : [] },
    totals, ...lists,
    gaps: gapsOf(lines),
    decisions: decisionsOf(m, o, lines),
    working: jobs.map(j => ({ number: j.number, kind: j.kind, part: j.part ?? null, started: j.started ?? null, dispatch: j.harbour?.dispatch_id ?? j.dispatch ?? null })),
    spend: { reported: paid.length ? Math.round(paid.reduce((a, j) => a + j.cost, 0) * 10000) / 10000 : 0, left, limit },
    unknown,
  }
  body.snapshot.id = idOf(body)
  return body
}
function readLimit(k) {
  try { const b = JSON.parse(readText(path.join(k.home, 'places.json')) ?? '{}')[k.key()]?.budget; return b ? b.dollars : 'none' } catch { return 'none' }
}
/** The SHA-256 of the snapshot written as JSON, without its own id and the time it was taken. */
export function idOf(body) {
  const { id, taken, ...rest } = body.snapshot
  return sha(JSON.stringify({ ...body, snapshot: rest }))
}

export async function review(k) {
  const m = await k.model()
  const w = k.looking ? { revision: null, dirty: null } : await where(k.root)
  return snapshotOf(k, m, w)
}

// ---- two versions side by side

/** One side: { about, pages: Map of page to texts, lines: Map of page+text to line, snapshot } */
async function side(k, what, w) {
  if (what && typeof what === 'object') {
    if (!what.snapshot || !Array.isArray(what.works)) refuse('bad_input', 'A side that is an object is a snapshot, as `review` gives it.', 'Give agreed, proposed, a git revision or a snapshot.')
    const lines = LISTS.flatMap(n => (what[n] ?? []).map(l => ({ ...l, state: n })))
    const pages = new Map()
    for (const l of [...lines].sort((a, b) => a.number - b.number)) { if (!pages.has(l.page)) pages.set(l.page, []); pages.get(l.page).push(l.text) }
    // A snapshot doesn't record its builds. What it says is its lines: a part counts as built from these pages when one of its lines was tried on them.
    const whole = what.project?.name ?? null, names = [...new Set(lines.map(l => l.part).filter(p => p != null && p !== whole))]
    const parts = names.map(part => ({ part, built: lines.some(l => l.part === part && !['untried', 'stale'].includes(l.state)) }))
    return { about: { kind: 'snapshot', revision: what.snapshot.revision ?? null, dirty: what.snapshot.dirty ?? null, snapshot: what.snapshot.id ?? null, ...builtAbout('snapshot', parts, `A snapshot taken ${what.snapshot.taken ?? 'at a time that wasn\'t recorded'}.`) }, pages, lines: keyed(lines), partial: true }
  }
  const name = what ?? 'agreed'
  if (typeof name !== 'string' || !name.trim()) refuse('bad_input', 'A side is agreed, proposed, a git revision or a snapshot.', 'Leave both out to compare the agreed pages with the proposed ones.')
  if (name === 'proposed') {
    const m = await k.model(), snap = snapshotOf(k, m, w)
    return fromModel(m, snap, { kind: 'proposed', revision: w.revision, dirty: w.dirty }, 'Proposed: the pages as they are in the folder now.')
  }
  if (!w.top) {
    if (name === 'agreed') return { about: { kind: 'agreed', revision: null, dirty: null, snapshot: null, built: false, parts: [], label: 'This project isn\'t in git, so there is no agreed version.' }, pages: new Map(), lines: new Map(), none: true }
    refuse('not_found', 'This project isn\'t in git, so it has no revisions.', 'Compare agreed and proposed, or a saved snapshot.')
  }
  let commit = name === 'agreed' ? w.revision : null
  if (name !== 'agreed') {
    if (name.startsWith('-')) refuse('bad_input', `${name} isn't a revision.`, 'Give a commit, a branch or a tag.')
    commit = await git.git(['rev-parse', '--verify', '-q', '--end-of-options', name + '^{commit}'], { cwd: w.top }).then(b => b.toString().trim(), () => null)
    if (!commit) refuse('not_found', `There is no revision ${name} here.`, 'Give a commit, a branch or a tag of this repository.')
  }
  if (!commit) return { about: { kind: 'agreed', revision: null, dirty: false, snapshot: null, built: false, parts: [], label: 'Nothing has been committed yet, so there is no agreed version.' }, pages: new Map(), lines: new Map(), none: true }
  const m = await load(new Commit(w.top, w.inside, commit, k.place), { first: k.entry()?.first })
  const snap = snapshotOf(k, m, { revision: commit, dirty: false, top: null }, { taken: null })
  return fromModel(m, snap, { kind: name === 'agreed' ? 'agreed' : 'revision', revision: commit, dirty: false }, `${name === 'agreed' ? 'Agreed: the pages as they are in the last commit' : `The revision ${name}`}, ${commit.slice(0, 12)}.`)
}
function fromModel(m, snap, about, label) {
  const pages = new Map([...m.pages.keys()].sort().map(id => [id, (m.lineOf.get(id) ?? []).map(l => l.text)]))
  const lines = LISTS.flatMap(n => snap[n].map(l => ({ ...l, state: n })))
  return { about: { ...about, snapshot: snap.snapshot.id, ...builtAbout(about.kind, builtFrom(m), label) }, pages, lines: keyed(lines) }
}
/** For each part, whether that side's `.canon/` records a build that was made from its pages as they are there: [{ part, built }]. */
function builtFrom(m) {
  if (m.kind !== 'described') return []
  return m.parts.map(part => ({ part: part.name, built: m.jobs.some(j => {
    if (j.kind !== 'build' || j.part !== part.name || !(j.in_use || j.was_in_use || j.state === 'done')) return false
    const since = changedSince(m, part, j)
    return since.tell && !since.own.length && !since.shared.length && !since.packs.length
  }) }))
}
const listed = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
/** `built`, `parts` and `label` of a side: true for every part, "partly" for some, false for none. */
function builtAbout(kind, parts, label) {
  const yes = parts.filter(p => p.built).map(p => p.part), no = parts.filter(p => !p.built).map(p => p.part)
  const built = parts.length && !no.length ? true : yes.length ? 'partly' : false
  if (built === true) return { built, parts, label }
  if (built === 'partly') return { built, parts, label: `${label} Partly built: ${listed(yes)} ${yes.length > 1 ? 'were' : 'was'} built from these pages, as far as its record shows, and ${listed(no)} ${no.length > 1 ? 'were' : 'was'} not, so how ${no.length > 1 ? 'they behave' : 'it behaves'} can't be known from it.` }
  return { built, parts, label: kind === 'proposed' ? 'Proposed, not built yet, so nothing can be known about how it behaves.' : 'Not built from these pages, as far as its record shows, so how it behaves can\'t be known from it.' }
}
const keyed = lines => new Map(lines.map(l => [l.page + '\n' + l.text, l]))

/** The lines of one page on both sides, as { change, was, is }. Lines that stand between the same neighbours are edited. */
function diff(a, b) {
  const n = a.length, mm = b.length, t = Array.from({ length: n + 1 }, () => new Int32Array(mm + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = mm - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  const out = [], gone = [], come = []
  const flush = () => {
    const both = Math.min(gone.length, come.length)
    for (let x = 0; x < both; x++) out.push({ change: 'edited', was: gone[x], is: come[x] })
    for (const g of gone.slice(both)) out.push({ change: 'removed', was: g, is: null })
    for (const c of come.slice(both)) out.push({ change: 'added', was: null, is: c })
    gone.length = 0; come.length = 0
  }
  let i = 0, j = 0
  while (i < n || j < mm) {
    if (i < n && j < mm && a[i] === b[j]) { flush(); out.push({ change: 'unchanged', was: a[i], is: b[j] }); i++; j++ }
    else if (j < mm && (i === n || t[i][j + 1] >= t[i + 1][j])) come.push(b[j++])
    else gone.push(a[i++])
  }
  flush()
  return out
}

const obsKey = x => JSON.stringify([x.answer, x.source, x.when])

export async function compare(k, { from, to } = {}) {
  const w = k.looking ? { revision: null, dirty: null, top: null } : await where(k.root)
  const a = await side(k, from ?? 'agreed', w), b = await side(k, to ?? 'proposed', w)
  const counts = { added: 0, removed: 0, edited: 0, unchanged: 0 }, pages = [], pairs = []
  const ids = [...new Set([...a.pages.keys(), ...b.pages.keys()])].sort()
  for (const page of ids) {
    const was = a.pages.get(page), is = b.pages.get(page)
    const rows = diff(was ?? [], is ?? []).map(r => {
      const x = r.was === null ? null : a.lines.get(page + '\n' + r.was), y = r.is === null ? null : b.lines.get(page + '\n' + r.is)
      counts[r.change]++
      if (x && y) pairs.push([x, y])
      return { ...r, ref: y?.ref ?? x?.ref ?? null }
    })
    const change = !was ? 'added' : !is ? 'removed' : rows.every(r => r.change === 'unchanged') ? 'unchanged' : 'edited'
    pages.push({ page, change, lines: rows })
  }
  const named = s => (s.about.kind === 'revision' ? `revision ${s.about.revision.slice(0, 12)}` : s.about.kind === 'snapshot' ? `snapshot ${String(s.about.snapshot ?? '').slice(0, 12)}` : `the ${s.about.kind} side`)
  const behaviour = pairs.filter(([x, y]) => x.state !== y.state).map(([x, y]) => ({ ref: y.ref, was: x.state, is: y.state, says: `It ${WORD[x.state]} on ${named(a)}, and ${WORD[y.state]} on ${named(b)}.` }))
  const evidence = []
  for (const [x, y] of pairs) {
    const xs = new Set(x.observations.map(obsKey)), ys = new Set(y.observations.map(obsKey))
    const added = y.observations.filter(o => !xs.has(obsKey(o))), removed = x.observations.filter(o => !ys.has(obsKey(o)))
    if (added.length || removed.length) evidence.push({ ref: y.ref, added, removed, says: [added.length && `${added.length} more observation${added.length > 1 ? 's' : ''} on ${named(b)}`, removed.length && `${removed.length} observation${removed.length > 1 ? 's' : ''} only on ${named(a)}`].filter(Boolean).join(', ') + '.' })
  }
  const disagreements = []
  const seenRefs = new Set()
  for (const [s, which] of [[a, 'from'], [b, 'to']]) for (const l of s.lines.values()) if (l.state === 'conflicting') {
    const there = disagreements.find(d => d.page === l.page && d.text === l.text)
    if (there) { there.on.push(which); there.says = 'Its evidence disagrees on both sides.'; continue }
    seenRefs.add(l.ref)
    disagreements.push({ ref: l.ref, page: l.page, text: l.text, on: [which], says: `Its evidence disagrees on ${named(s)}.` })
  }
  const unknowns = []
  for (const s of [a, b]) {
    if (!s.about.built) unknowns.push(`${named(s)[0].toUpperCase() + named(s).slice(1)} isn't built, so nothing can be known about how it behaves.`)
    else if (s.about.built === 'partly') { const no = s.about.parts.filter(p => !p.built).map(p => p.part); unknowns.push(`On ${named(s)}, ${listed(no)} ${no.length > 1 ? 'weren\'t' : 'wasn\'t'} built from these pages, so nothing can be known about how ${no.length > 1 ? 'they behave' : 'it behaves'} there.`) }
    const untried = [...s.lines.values()].filter(l => l.state === 'untried').length
    if (untried) unknowns.push(`On ${named(s)}, ${untried === 1 ? 'one line was' : `${untried} lines were`} never tried.`)
    const bare = [...s.lines.values()].filter(l => l.observations.some(o => o.revision === null)).length
    if (bare) unknowns.push(`On ${named(s)}, ${bare === 1 ? 'one line has' : `${bare} lines have`} evidence without a revision.`)
    if (s.partial) unknowns.push(`A snapshot only holds the lines of pages that belong to a part, so other pages of ${named(s)} can't be compared.`)
  }
  return { from: a.about, to: b.about, counts, pages, behaviour, evidence, disagreements, unknowns }
}
