// Review: one snapshot of how the project stands, as the app's `review` gives it, and two versions side by side with `compare`.
// Reading it changes nothing. It is asked for again when something changes.
import { S, pageOf, titleOf, partName, goTo, show, plainView, stillHere, PAID } from './window.js'
import { ask } from './api.js'
import { h, rich, plain, upper, dollars, day, clock } from './help.js'
import { views, changeName } from './views.js'

const list = v => Array.isArray(v) ? v : []
const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim()
const NR = 'not recorded'

/* ---------- the snapshot, asked once and again when something changes ---------- */
let R = null, old = true, asking = null, redraw = () => {}
export const staleReview = () => { old = true; if (S.show === 'review' && plainView()) fetchReview() }
export function fetchReview(then) {
  if (then) redraw = then
  if (asking || (!old && R)) return
  old = false
  const still = stillHere()
  asking = Promise.all([ask('review').then(d => ({ data: d }), e => ({ err: e })), S.copy ? null : ask('changes').catch(() => null)])
    .then(([r, changes]) => { R = { ...r, changes: list(changes), place: S.project?.place } })
    .finally(() => { asking = null; if (still() && S.show === 'review') redraw() })
}
export const reviewReady = () => !!R && R.place === S.project?.place

/* ---------- what was opened, kept for each project in this browser, also after the window was closed ---------- */
const KEY = () => 'canon-review ' + (S.project?.place || location.pathname)
let kept = null, keptFor = null
function keep() {
  if (keptFor !== KEY()) { keptFor = KEY(); try { kept = JSON.parse(localStorage.getItem(KEY())) || {} } catch { kept = {} } kept.open = list(kept.open) }
  return kept
}
const save = () => { try { localStorage.setItem(KEY(), JSON.stringify(kept)) } catch {} }

/* ---------- words ---------- */
const rev = r => r ? String(r).slice(0, 12) : null
const when = t => t ? `${upper(day(t))} at ${clock(t)}` : null
const ANSWER = { yes: 'Works', no: 'Fails', unclear: 'Nobody could tell', accepted: 'Accepted by the owner' }
const STATES = ['works', 'fails', 'conflicting', 'unclear', 'untried', 'stale']
const TOTAL = {
  works: n => `${n} ${n === 1 ? 'works' : 'work'}`, fails: n => `${n} ${n === 1 ? 'fails' : 'fail'}`, conflicting: n => `${n} ${n === 1 ? 'conflicts' : 'conflict'}: the evidence disagrees`,
  unclear: n => `Nobody could tell about ${n}`, untried: n => `${n} ${n === 1 ? 'wasn’t' : 'weren’t'} tried`, stale: n => `${n} ${n === 1 ? 'is' : 'are'} stale: something changed since`, lines: n => `${n} ${n === 1 ? 'line' : 'lines'} in all`,
}
const WORD = { works: 'Works', fails: 'Fails', conflicting: 'Conflicts', unclear: 'Nobody could tell', untried: 'Not tried', stale: 'Stale' }
const kv = (k, v) => [h('dt', k), h('dd', v ?? h('i', NR))]

/** Where a line stands on its page, so that it can be opened there. */
function placeOf(l) {
  const p = pageOf(l.page); if (!p) return null
  const at = list(p.lines).find(x => norm(plain(x.text)) === norm(plain(l.text))) || list(p.lines).find(x => x.number === l.number)
  return at ? `${l.page}:${at.number}` : l.page
}
const openLine = l => { const at = placeOf(l); return at && h('button.btn.thin', { 'data-key': 'open ' + l.ref, press: () => goTo(at) }, 'Open the line') }

function observation(o) {
  const by = typeof o.superseded === 'string' ? o.superseded : o.superseded?.by
  return h('li.obs' + (o.superseded ? '.old' : ''), h('p', h('b', ANSWER[o.answer] || o.answer || NR), o.superseded ? h('span.soft', ` · superseded${by ? ' by ' + plain(by) : ''}`) : null),
    h('dl', kv('Who', o.by), kv('Where from', o.source), kv('Revision', rev(o.revision)), kv('When', when(o.when)), kv('Why it counts', o.basis), kv('What was seen', o.saw ? plain(o.saw) : null)))
}
const NOBODY = /nobody has (ever |yet )?tried it.*no evidence/i
const stateOfLine = (l, d) => STATES.find(k => list(d[k]).some(x => x.ref === l.ref))
function line(l, d) {
  const obs = list(l.observations), st = d && stateOfLine(l, d)
  return h('li.rvl', { 'data-ref': l.ref },
    h('p.rvw', st && h('span.tag.' + st, WORD[st]), ' ', rich(l.text)),
    h('p.soft', titleOf(l.page), ' · ', l.ref, l.firm ? ' · firm' : ''),
    l.why && h('p.soft', plain(l.why)),
    // The Keeper's `why` of a line nobody tried already says so; it is said once.
    obs.length ? h('ul.obsl', obs.map(observation)) : NOBODY.test(norm(l.why)) ? null : h('p', 'Nobody has tried it yet, so there is no evidence.'),
    !S.copy || placeOf(l) ? openLine(l) : null)
}

/** In a copy, a failure says when it was seen and on which revision, so that it isn't taken for one of today. */
export function seenWhen(page, text) {
  if (!S.copy || !R?.data) return null
  const d = R.data, l = STATES.flatMap(k => list(d[k])).find(x => x.page === page && norm(plain(x.text)) === norm(plain(text)))
  if (!l) return h('small.when', ' Seen: when and on which revision wasn’t recorded.')
  return h('small.when', ` Seen ${l.when ? day(l.when) : 'at a time that wasn’t recorded'}, ${l.revision ? 'on revision ' + rev(l.revision) : 'on a revision that wasn’t recorded'}.`)
}

/* ---------- the snapshot ---------- */
export function review() {
  const k = keep()
  if (!reviewReady()) return [h('div.head', h('h1', { tabindex: '-1' }, 'Review')), h('div.body', h('p.soft', { role: 'status' }, 'The snapshot is being taken. This changes nothing.'))]
  if (R.err || !R.data) return [h('div.head', h('h1', { tabindex: '-1' }, 'Review')), h('div.body', h('p', 'How the project stands can’t be shown here: ', R.err?.message || 'the app gave no snapshot.'), R.err?.next && h('p.soft', R.err.next), h('button.btn', { 'data-key': 'to overview', press: () => goTo('') }, 'Go to the overview'))]
  const d = R.data, s = d.snapshot || {}, t = d.totals || {}, all = STATES.flatMap(x => list(d[x])), byRef = new Map(all.map(l => [l.ref, l]))
  const toggle = name => { const i = k.open.indexOf(name); if (i < 0) k.open.push(name); else k.open.splice(i, 1); save(); redraw() }
  const total = name => {
    const n = name === 'lines' ? t.lines ?? all.length : t[name] ?? list(d[name]).length, is = k.open.includes(name), lines = name === 'lines' ? all : list(d[name])
    return h('li.total', h('button.prow.tot', { 'aria-expanded': String(is), 'data-key': 'total ' + name, press: () => toggle(name) }, h('span.m', h('span', TOTAL[name](n))), h('span.chev' + (is ? '.down' : ''), { 'aria-hidden': 'true' }, is ? '▾' : '▸')),
      is && (lines.length ? h('ul.rvlist', lines.map(l => line(l, d))) : h('p.soft', 'There are none.')))
  }
  const gaps = list(d.gaps).slice(0, 5).map(r => byRef.get(typeof r === 'string' ? r : r?.ref)).filter(Boolean)
  const names = new Map(list(R.data && d.decisions).map(x => [x.number, x]))
  return [
    h('div.head', h('h1', { tabindex: '-1' }, 'Review'),
      S.copy && h('p.copy', `This is how the project stood when the copy was made: ${upper(day(S.copy.day || s.taken)) || 'a day that wasn’t recorded'}, ${s.revision ? 'revision ' + rev(s.revision) : 'not in git'}, snapshot ${rev(s.id) || NR}.`),
      h('p.say', d.project?.name || S.project.name),
      h('dl.snap', kv('Revision', s.revision ? [rev(s.revision), s.dirty ? ', with not committed changes' : ''] : 'This project isn’t in git, so it has no revision.'), kv('Snapshot', rev(s.id)), kv('Taken', when(s.taken)), s.app && kv('Canon', s.app))),
    h('div.body.review',
      h('h2', 'How many lines'),
      h('ul.plist.totals', [...STATES, 'lines'].map(total)),
      h('h2', 'Gaps'),
      gaps.length ? h('ul.rvlist', gaps.map(l => line(l, d))) : h('p.soft', 'There are none.'),
      h('h2', 'Yours to decide'),
      list(d.decisions).length ? h('ul.rvlist', list(d.decisions).map(x => decision(x, byRef))) : h('p.soft', 'Nothing waits for the owner.'),
      h('h2', S.copy ? 'Work' : 'Work going on'),
      working(list(d.working)),
      h('h2', 'Spent'),
      spend(d.spend || {}),
      h('h2', 'What isn’t known'),
      list(d.unknown).length ? h('ul.unk', list(d.unknown).map(u => h('li', plain(u)))) : h('p.soft', 'The snapshot names nothing.'),
      compare(k),
      h('p.soft.taken', `Taken ${when(s.taken) ? when(s.taken).toLowerCase().replace(/^on /, '') : 'at a time that isn’t known'}. Reading it changes nothing. It is taken again when something changes.`)),
  ]
}

function decision(x, byRef) {
  const about = list(x.about).map(r => byRef.get(r) || { ref: r })
  const go = () => { show('decide'); views.decide.at = x.number }
  return h('li.rvl.dec', h('p.rvw', h('b', plain(x.question))),
    h('ul.opts', list(x.options).map(o => h('li', h('b', o.letter + '. '), plain(o.text), o.letter === x.recommended ? h('span.tag.works', 'recommended') : null))),
    h('p', x.recommended ? [h('b', 'Recommended: '), x.recommended, x.reason ? [', because ', plain(x.reason)] : ' (no reason was given).'] : x.reason ? ['Nothing is recommended. ', h('b', 'The sorter’s reason: '), plain(x.reason)] : 'Nothing is recommended.'),
    // A reason means the sorter looked at it, so a missing `continues` then says that nothing can go on.
    h('p', x.continues ? [h('b', 'Without an answer, this can go on: '), plain(x.continues)] : x.reason ? 'Nothing can go on without an answer.' : 'It isn’t said what can go on without an answer.'),
    about.length ? h('p.soft', 'About: ', about.map((l, i) => [i ? ', ' : '', l.text ? `${l.ref} “${plain(l.text).slice(0, 80)}”` : l.ref])) : h('p.soft', 'It isn’t known which lines it is about.'),
    h('button.btn.thin', { 'data-key': 'decide ' + x.number, press: go }, S.copy ? 'Look at it in Yours to decide' : 'Answer it in Yours to decide'))
}

function working(jobs) {
  if (S.copy) return h('p', jobs.length ? `When the copy was made, ${jobs.length === 1 ? 'one job was' : jobs.length + ' jobs were'} going on. Nothing goes on in a copy, and how it ended isn’t in it.` : 'Nothing was going on when the copy was made.')
  if (!jobs.length) return h('p.soft', 'Nothing is going on.')
  return h('ul.plist', jobs.map(j => h('li', h('button.prow', { 'data-key': 'job ' + j.number, press: () => show('job', j.number) }, h('span.m', h('span', `${upper(j.kind || 'work')} ${j.part != null ? partName(j.part) : S.project.name}, number ${j.number}`), h('small', [j.started ? `since ${when(j.started).toLowerCase()}` : 'since a time that isn’t known', j.dispatch ? ` · Harbour ${j.dispatch}` : '']))))))
}
function spend(p) {
  return h('div', h('dl', kv('What the workers reported', p.reported == null ? null : dollars(p.reported)), kv('What may still be spent', p.limit === 'none' ? 'No budget is set.' : p.left == null ? null : dollars(p.left)), p.limit !== 'none' && kv('The budget', p.limit == null ? null : dollars(p.limit))), PAID())
}

/* ---------- two versions side by side ---------- */
let C = null // { key, data, err }
const SIDE = { agreed: 'The agreed description (the last commit)', proposed: 'The proposed description (the folder as it is now)' }
const sideName = v => typeof v === 'string' ? SIDE[v] || 'Revision ' + rev(v) : v && typeof v === 'object' ? 'A snapshot' : String(v)
function compare(k) {
  const c = k.compare ||= { from: 'agreed', to: 'proposed', open: false }
  const box = h('section.cmp', h('h2', 'Compare'))
  if (S.copy) {
    box.append(h('p.soft', 'From the side that the copy was made with, to the project as it was when the copy was made.'))
    if (!C) C = { key: 'copy', data: S.copy.ask?.compare ?? null }
  } else {
    const revs = list(R.changes).filter(x => x.id), opts = v => [...Object.entries(SIDE).map(([id, t]) => h('option', { value: id, selected: v === id || null }, t)), ...revs.map(x => h('option', { value: x.id, selected: v === x.id || null }, `${rev(x.id)}: ${plain(changeName(x)).slice(0, 60)}, ${day(x.when)}`))]
    const from = h('select', { 'aria-label': 'From', 'data-key': 'cmp from' }, opts(c.from)), to = h('select', { 'aria-label': 'To', 'data-key': 'cmp to' }, opts(c.to))
    const go = () => { c.from = from.value; c.to = to.value; c.open = true; save(); const key = c.from + ' ' + c.to; C = { key }; const still = stillHere(); ask('compare', { from: c.from, to: c.to }).then(d => { C = { key, data: d } }, e => { C = { key, err: e } }).finally(() => { if (still()) redraw() }); redraw() }
    box.append(h('p.soft', 'Two versions side by side. Neither is replaced.'), h('div.cmpwith', h('label', 'From ', from), h('label', 'To ', to), h('button.btn', { 'data-key': 'cmp go', press: go }, 'Compare')))
    if (c.open && (!C || C.key !== c.from + ' ' + c.to)) { setTimeout(go); return box }
    if (!c.open) return box
  }
  if (C?.err) box.append(h('p', 'They can’t be compared: ', C.err.message), C.err.next && h('p.soft', C.err.next))
  else if (C && !C.data && C.key !== 'copy') box.append(h('p.soft', { role: 'status' }, 'They are being compared.'))
  else if (C?.data) box.append(...compared(C.data))
  else box.append(h('p.soft', 'The copy holds no comparison.'))
  if (!S.copy || C?.data) box.append(h('button.btn.thin', { 'data-key': 'cmp close', press: () => { c.open = false; save(); C = S.copy ? C : null; redraw() }, hidden: !!S.copy }, 'Close the comparison'))
  return box
}
const BUILT = { true: 'Yes, every part', partly: 'Partly: only some parts', false: 'No' }
const CHANGE = { added: 'Added', removed: 'Removed', edited: 'Edited', unchanged: 'Unchanged' }
function side(name, x) {
  x ||= {}
  return h('div.side', h('h3', name, ': ', x.kind ? sideName(x.kind === 'revision' ? x.revision : x.kind) : NR),
    h('dl', kv('Revision', x.revision ? [rev(x.revision), x.dirty ? ', with not committed changes' : ''] : null), kv('Snapshot', rev(x.snapshot)), kv('Built', BUILT[String(x.built)] ?? null)),
    x.built === true ? x.label && h('p.soft', plain(x.label)) : h('p', h('b', plain(x.label || (x.built === 'partly' ? 'Only some parts were built from these pages, as far as its record shows.' : x.built === false ? 'Not built from these pages, as far as its record shows, so how it behaves can’t be known from it.' : 'Whether it was built isn’t recorded.')))),
    list(x.parts).length ? h('ul.unk', list(x.parts).map(p => h('li', partName(p.name ?? p.part), ': ', p.built === true ? 'built from these pages' : p.built === false ? 'not built from these pages' : 'whether it was built from these pages isn’t recorded'))) : null)
}
function compared(d) {
  const n = d.counts || {}, pages = list(d.pages), changed = pages.filter(p => p.change !== 'unchanged' || list(p.lines).some(l => l.change !== 'unchanged'))
  const refLine = (r, more) => h('li', h('b', typeof r === 'string' ? r : r?.ref), more ? [' ', more] : null)
  return [
    h('div.sides', side('From', d.from), side('To', d.to)),
    h('p', ['added', 'removed', 'edited', 'unchanged'].map((x, i) => [i ? ', ' : '', `${n[x] ?? 0} ${x}`]), ' lines.'),
    changed.length ? h('ul.rvlist', changed.map(p => h('li.rvl', h('p.rvw', h('span.tag.' + p.change, CHANGE[p.change] || p.change), ' ', titleOf(p.page), h('small.soft', ' ', p.page)),
      h('ul.cmpl', list(p.lines).filter(l => l.change !== 'unchanged').map(l => h('li', h('span.tag.' + l.change, CHANGE[l.change] || l.change), l.ref && h('small.soft', ' ' + l.ref),
        l.was != null && h('p.was', h('b', 'Was: '), plain(l.was)), l.is != null && h('p.is', h('b', 'Is: '), plain(l.is)))))))) : h('p.soft', 'No line is different.'),
    h('h3', 'What behaves differently'), list(d.behaviour).length ? h('ul.unk', list(d.behaviour).map(b => refLine(b, `${WORD[b.was] || b.was || NR} on one side, ${(WORD[b.is] || b.is || NR).toLowerCase()} on the other`))) : h('p.soft', 'Nothing.'),
    h('h3', 'What is known differently'), list(d.evidence).length ? h('ul.unk', list(d.evidence).map(e => refLine(e, `${list(e.added).length} observations more, ${list(e.removed).length} fewer`))) : h('p.soft', 'Nothing.'),
    h('h3', 'Disagreements'), list(d.disagreements).length ? h('ul.unk', list(d.disagreements).map(x => refLine(x, 'Conflicts: the evidence disagrees'))) : h('p.soft', 'None.'),
    h('h3', 'What can’t be compared'), list(d.unknowns).length ? h('ul.unk', list(d.unknowns).map(u => h('li', plain(u)))) : h('p.soft', 'Nothing is named.'),
  ]
}
