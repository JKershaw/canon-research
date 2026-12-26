// The plain view: the project as lists and text. It uses what the window has already, and is drawn from what the window knows.
import { S, can, first, pageOf, titleOf, partOf, partName, inPart, lineOf, wants, chain, colourOf, goTo, show, close, back, follow, load, say, press, plainView, stillHere, setView, stay, step, lineStep, workButtons, asksFirst, goneBox, copyLine, nameButton, emblem, doing, clockwork, PAID, wrong, missing, pressed, margin } from './window.js'
import { ask, act, picture } from './api.js'
import { h, add, plain, upper, many, count, dollars, day, on, sha, safe } from './help.js'
import { blocksOf, resolve } from './markdown.js'
import { views, howPart, saysOf, changeName, tellAnswer, harbourLine } from './views.js'
import { openEdit, draftOf, keep, drop, editView } from './edit.js'
import { review, fetchReview, staleReview, reviewReady, seenWhen } from './review.js'

const $ = id => document.getElementById(id)
const list = v => Array.isArray(v) ? v : []
const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim()

/* ---------- signs ---------- */
const drawn = (box, inner, cls) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', box); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', cls); s.innerHTML = inner; return s }
const SIGNS = {
  not: '<circle cx="10" cy="10" r="10" class="not"/><path d="M6.300 6.300l7.400 7.400m0-7.400l-7.400 7.400" class="on"/>',
  cant: '<rect width="20" height="20" rx="5" class="cant"/><path d="M7 7.600a3 3 0 1 1 4.400 2.700c-1 .5-1.400 1-1.400 2" class="on"/><circle cx="10" cy="15.200" r="1.400" class="dot"/>',
  true: '<circle cx="10" cy="10" r="10" class="true"/><path d="M5.600 10.400l3 3 5.800-6.200" class="on"/>',
  changed: '<path d="M3 17l1-4.200L13.600 3.200a1.600 1.600 0 0 1 2.300 0l.9.9a1.600 1.600 0 0 1 0 2.300L7.200 16z" class="pen"/>',
}
const SAYS = { not: 'Not true', cant: 'Nobody could tell', true: 'True', changed: 'Changed since it was tried', none: 'Never tried' }
const sign = s => SIGNS[s] ? drawn('0 0 20 20', SIGNS[s], 'sg' + (s === 'not' || s === 'cant' ? '' : ' sm')) : null
const chev = () => drawn('0 0 16 16', '<path d="M6 3l5 5-5 5" class="stroke"/>', 'chev')
const arrow = () => drawn('0 0 20 20', '<path d="M9 3.500L2.500 10 9 16.500M3 10h15" class="stroke"/>', 'arrow')
const hidden = t => h('span.vh', t)

/* ---------- what is known, counted once for each answer of the app ---------- */
const stateOf = l => l.accepted != null || l.answer === true ? 'true' : l.answer === false ? 'not' : l.answer === null ? 'cant' : l.changed ? 'changed' : 'none'
let known = {}
function numbers() {
  if (known.project === S.project && known.status === S.status) return known
  const own = new Map(), kids = new Map(), all = new Map()
  for (const p of list(S.status?.parts)) for (const l of list(p.lines)) own.set(l.page + ':' + l.number, l)
  for (const p of S.project.pages) if (p.id !== first()) { const up = pageOf(p.parent) ? p.parent : first(); if (!kids.has(up)) kids.set(up, []); kids.get(up).push(p) }
  const sum = (p, seen) => {
    const c = { not: 0, cant: 0, true: 0, changed: 0, none: 0, all: 0 }; if (seen.has(p.id)) return c; seen.add(p.id)
    for (const l of list(p.lines)) { const k = own.get(p.id + ':' + l.number); c[k ? stateOf(k) : l.answer === 'true' ? 'true' : l.answer === 'not_true' ? 'not' : l.answer === 'cannot_tell' ? 'cant' : 'none']++; c.all++ }
    c.own = { ...c }
    for (const q of kids.get(p.id) || []) { const d = sum(q, seen); for (const k of ['not', 'cant', 'true', 'changed', 'none', 'all']) c[k] += d[k] }
    all.set(p.id, c); return c
  }
  const top = pageOf(first()); if (top) sum(top, new Set())
  return known = { project: S.project, status: S.status, kids, all }
}
const kidsOf = id => numbers().kids.get(id) || []

/** What the overview needs beside the status: what is to decide, and what has happened. */
let past = null, old = true, asking = null
export const stale = () => { old = true; staleReview() }
function remember() {
  if (!old && past) return
  if (asking) return
  old = false
  const get = n => ask(n).catch(() => null)
  asking = Promise.all([get('decide'), get('jobs'), get('changes')]).then(([decide, jobs, changes]) => { past = { decide: list(decide?.list).filter(d => !d.state || d.state === 'open'), jobs: list(jobs), changes: list(changes) } }).finally(() => { asking = null; if (plainView()) margin() })
}

/* ---------- the place where somebody was reading ---------- */
let going = { y: null } // where the next page begins: a number, or null for its beginning or its line
export const putPlace = y => { going = { y }; putPlace.y = y }
export function keepPlace() { const el = $('plain'); if (!el.hidden && history.state) history.replaceState({ ...history.state, y: Math.round(el.scrollTop) }, '') }
let resting = 0
$('plain').addEventListener('scroll', () => { clearTimeout(resting); resting = setTimeout(keepPlace, 250) }, { passive: true })

/* ---------- the switch, and the ways to the three places ---------- */
const again = (box, build) => { // new contents, with the focus where it was
  const f = box.contains(document.activeElement) && document.activeElement.dataset.key, kids = build()
  box.replaceChildren(...[kids].flat(9).filter(k => k != null && k !== false))
  if (f) [...box.querySelectorAll('[data-key]')].find(e => e.dataset.key === f)?.focus({ preventScroll: true })
}
const atTab = () => S.show === 'pages' ? 'pages' : S.show === 'review' ? 'review' : S.show === 'say' ? 'say' : !S.show && S.at === '' ? 'overview' : null
const goBack = () => S.one ? cancelOne() : S.n > 0 ? history.back() : S.show ? close() : show('pages')
export function drawTop() {
  const box = $('top'), p = plainView(), one = (to, t) => h('button', { 'aria-pressed': String(S.view === to), 'data-key': to, press: () => setView(to) }, t)
  box.style.setProperty('--place', colourOf(p && (atTab() || !S.page) ? first() : p ? S.page : S.at ? S.page : first()))
  $('nav').style.setProperty('--place', box.style.getPropertyValue('--place')); $('plain').style.setProperty('--place', box.style.getPropertyValue('--place'))
  again(box, () => [
    !p ? nameButton() : S.phone && !atTab() ? h('button.backb', { 'data-key': 'back', press: goBack }, arrow(), 'Back') : h('button.pname', { 'data-key': 'pname', press: () => goTo('') }, S.project.name),
    h('div.sw', { role: 'group', 'aria-label': 'View' }, one('plain', 'Plain'), one('picture', 'Picture')),
    p && S.phone && goneBox()])
}
const running = () => { const l = list(S.status?.working); return l.find(j => j.state === 'running') || l[0] }

const box = h('input', { type: 'search', enterkeyhint: 'search', 'aria-label': 'Find a page or a word', placeholder: 'Find a page or a word', autocomplete: 'off' })
const empty = h('button.fx', { 'aria-label': 'Empty the field', hidden: true, press: () => { box.value = ''; found(); box.focus() } }, drawn('0 0 16 16', '<path d="M3 3l10 10M13 3L3 13" class="stroke"/>', 'chev'))
const find = h('div.find', box, empty)
const found = () => { empty.hidden = !box.value; for (const t of document.querySelectorAll('.treeh')) t.replaceChildren(tree()); if (S.show === 'pages') $('plain').scrollTop = 0 }
box.addEventListener('input', found)
box.addEventListener('keydown', e => { if (e.key === 'Enter' && S.phone) box.blur(); if (e.key === 'Escape' && box.value) { e.stopPropagation(); e.preventDefault(); empty.click() } })
box.addEventListener('focus', () => { if (S.phone) document.body.classList.add('typing') })
box.addEventListener('blur', () => setTimeout(() => document.body.classList.remove('typing'), 120))
empty.addEventListener('pointerdown', e => e.preventDefault())

const OPENED = () => 'canon-open ' + S.project.place
let opened = null
const open = () => { if (!opened) { try { opened = new Set(JSON.parse(sessionStorage.getItem(OPENED())) || []) } catch { opened = new Set() } } return opened }
const keepOpen = () => { try { sessionStorage.setItem(OPENED(), JSON.stringify([...open()])) } catch {} }
const way = place => '?at=' + encodeURIComponent(place).replace(/%2F/g, '/').replace(/%3A/g, ':')
/** A link that is one: it can be opened in another tab too. */
const to = (place, props, ...kids) => h('a' + (props?.cls || ''), { href: way(place), 'data-key': props?.key, 'aria-current': props?.here ? 'page' : null, on: { click: e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); goTo(place) } } }, kids)

function treeRow(p, deep, flat) {
  const c = numbers().all.get(p.id) || { own: {} }, kids = flat || p.id === first() ? [] : kidsOf(p.id), is = open().has(p.id), part = inPart(p.id), top = part?.page === p.id, job = list(S.status?.working).find(j => j.part != null && j.part === part?.name && top), bits = []
  const n = p.id === first() ? c.own : c
  if (draftOf(p.id)) bits.push(h('span', 'not saved'))
  if (job) bits.push(h('span', job.state === 'waiting' ? 'waiting' : job.kind === 'check' ? 'being tried' : 'being built'))
  else if (n.not || n.cant) { if (n.not) bits.push(h('span', sign('not'), hidden('Not true: '), n.not)); if (n.cant) bits.push(h('span', sign('cant'), hidden('Nobody could tell: '), n.cant)) }
  else if (n.changed) bits.push(h('span', sign('changed'), hidden('Changed')))
  else if (part && !part.built && part.state === 'never_built') { if (top) bits.push(h('span.soft', S.project.own ? saysOf('never_built') : 'not built')) }
  else if (n.none) { if (top) bits.push(h('span.soft', 'not tried')) }
  else if (n.true) bits.push(h('span', sign('true'), hidden('True')))
  const here = !S.show && S.at !== '' && S.page === p.id
  const row = h(`li.tr.l${Math.min(deep, 2)}`, { style: deep > 2 ? `--deep:${Math.min(deep, 6) - 2}` : null },
    h('div.trow' + (here ? '.here' : ''), kids.length ? h('button.ar', { 'aria-expanded': String(is), 'aria-label': 'What belongs to ' + p.title, 'data-key': 'tree ' + p.id, press: () => { if (is) open().delete(p.id); else open().add(p.id); keepOpen(); for (const t of document.querySelectorAll('.treeh')) again(t, tree) } }, chev()) : deep ? h('span.ar') : null,
      to(p.id, { key: 'page ' + p.id, here }, h('span', p.title, p.new && h('small', ' new'), flat && p.parent && p.parent !== first() && h('small', ' in ' + titleOf(p.parent))), h('span.cnt', bits))))
  return [row, ...(p.id === first() && !flat ? kidsOf(p.id).flatMap(k => treeRow(k, 1)) : kids.length && is ? kids.flatMap(k => treeRow(k, deep + 1)) : [])]
}
function lit(text, words) { // the words that somebody looks for, marked
  const s = plain(text), i = s.toLowerCase().indexOf(words), a = i > 80 ? s.lastIndexOf(' ', i - 40) + 1 : 0
  return i < 0 ? s.slice(0, 200) : [a ? '… ' : '', s.slice(a, i), h('mark', s.slice(i, i + words.length)), s.slice(i + words.length, a + 220), s.length > a + 220 ? ' …' : '']
}
function tree() {
  const top = pageOf(first()), q = norm(box.value).toLowerCase()
  if (!q) return h('ul.ptree', top && treeRow(top, 0))
  const names = S.project.pages.filter(p => p.title.toLowerCase().includes(q)), hits = S.project.pages.flatMap(p => list(p.lines).filter(l => plain(l.text).toLowerCase().includes(q)).map(l => ({ p, l })))
  if (!names.length && !hits.length) return h('div', h('p.none', `No page has “${norm(box.value)}” in it.`), h('button.txt', { press: () => empty.click() }, 'Show all pages'))
  return h('div', names.length ? h('ul.ptree', names.map(p => treeRow(p, 0, true))) : null,
    hits.length ? [h('p.soft.none', `${upper(many(hits.length, 'sentence'))} with “${norm(box.value)}”${hits.length > 40 ? '. These are the first 40' : ''}`), h('ul.plist', hits.slice(0, 40).map(({ p, l }) => { const k = lineOf(p.id, l.number), s = k && stateOf(k); return h('li', to(`${p.id}:${l.number}`, { cls: '.prow', key: `hit ${p.id}:${l.number}` }, h('span.m', h('span', lit(l.text, q)), h('small', p.title)), s === 'not' || s === 'cant' ? [sign(s), hidden(SAYS[s])] : null)) }))] : null)
}

function chrome() { // the column at the left, or the row at the bottom
  if (!plainView()) return
  const tab = atTab(), job = running(), here = t => tab === t ? 'page' : null, nav = $('nav'), tabs = $('tabs'), say_ = can()
  const place = (t, label, f, more) => h('button.t', { 'aria-current': here(t), 'data-key': 'tab ' + t, press: f }, label, more)
  const editing = S.one || S.show === 'edit'
  tabs.hidden = !S.phone; nav.hidden = S.phone
  if (S.phone) {
    if (S.show === 'pages') { if (!tabs.contains(find)) tabs.replaceChildren(h('div', { id: 'dock' }, find)) }
    const row = h('div.tabrow', editing ? [h('button.btn.cancel', { 'data-key': 'cancel', press: cancel }, 'Cancel'), h('button.btn.main.save', { 'data-key': 'save', press: press(save) }, 'Save')]
      : [place('review', 'Review', () => tab !== 'review' && show('review')), place('overview', 'Overview', () => goTo(''), job && tab !== 'overview' && h('small', job.kind === 'build' ? 'building …' : job.state === 'waiting' ? 'waiting …' : 'working …')), place('pages', 'Pages', () => tab === 'pages' ? $('plain').scrollTo(0, 0) : show('pages')), say_ && place('say', 'Say it', () => tab !== 'say' && show('say')),
        !S.show && S.at !== '' && can() && h('button.btn', { 'data-key': 'edit', press: editPage }, draftOf(S.page) ? 'Go on writing' : 'Edit')])
    const f = tabs.contains(document.activeElement) && document.activeElement.dataset.key
    if (S.show === 'pages') { tabs.querySelector('.tabrow')?.remove(); tabs.append(row) } else tabs.replaceChildren(row)
    if (f) [...tabs.querySelectorAll('[data-key]')].find(e => e.dataset.key === f)?.focus({ preventScroll: true })
    return
  }
  if (!nav.querySelector('.navtop')) nav.replaceChildren(h('div.navtop'), h('h2', 'Pages'), h('div', { id: 'dockwide' }), h('div.treeh'), h('div.navend'))
  if (!nav.contains(find)) nav.querySelector('#dockwide').append(find)
  const y = nav.scrollTop
  again(nav.querySelector('.navtop'), () => [goneBox(), place('review', 'Review', () => tab !== 'review' && show('review')), place('overview', 'Overview', () => goTo('')), say_ && place('say', 'Say it', () => tab !== 'say' && show('say')), job && tab !== 'overview' && h('button.sidework', { 'data-key': 'work', press: () => goTo('') }, h('b', doing(job)), job.state === 'waiting' ? ' waits' : '')])
  again(nav.querySelector('.treeh'), tree)
  nav.scrollTop = y
}

/* ---------- drawing ---------- */
let waited = null, form = null, marks = new Map(), thrown = null, failedAt = null
const busy = () => !!S.one || !!form
/** Draws what is there. What somebody reads stays where it is, and nothing is drawn over what they are typing. */
export function drawPlain(force) {
  // Something that was begun here can be finished when somebody has gone to the picture already.
  if (!S.project || S.starting || !plainView()) return
  const el = $('plain'); el.hidden = false
  if (S.at && !S.show) { let more = false; for (const p of chain(S.page).slice(0, -1)) if (p.id !== first() && !open().has(p.id)) { open().add(p.id); more = true } if (more) keepOpen() }
  remember(); chrome()
  if (S.show && S.show !== 'pages' && S.show !== 'review') { if (S.show !== 'offer' || el.firstChild) return }
  if (S.show === 'review') fetchReview(() => drawPlain(true))
  const key = S.show === 'pages' ? 'pages' : S.show === 'review' ? 'review' : S.at === '' ? 'overview' : 'page ' + S.page, fresh = el.dataset.key !== key
  if (!fresh && !going && !force && busy()) return
  // The sentence and what is to decide come a moment later. Waiting for them is better than words that jump.
  const lacks = key === 'review' ? !reviewReady() : S.copy ? !past : key === 'overview' ? !past : key !== 'pages' && (!S.near.get(S.page) || !past)
  if (lacks && !force) { if (waited?.key !== key + S.at) { waited = { key: key + S.at, until: Date.now() + 500 }; setTimeout(() => { if (waited?.key === key + S.at) drawPlain() }, 510) } if (Date.now() < waited.until || (!fresh && !going)) return } else waited = null
  if (fresh) { if (!busy() || S.one?.page !== S.page) S.one = null; form = null; marks = new Map([...marks].filter(([id]) => id === S.page)); if (thrown && thrown.page !== S.page) thrown = null }
  const to_ = going, held = !to_ && anchor(el), f = el.contains(document.activeElement) && document.activeElement.dataset.key
  going = null
  const body = S.show === 'pages' ? [h('div.body.pages', h('h1.vh', { tabindex: '-1' }, 'Pages'), h('div.treeh', tree()))] : S.show === 'review' ? review() : S.at === '' ? overview() : page(pageOf(S.page))
  el.replaceChildren(...body.flat(9).filter(Boolean)); el.dataset.key = key; grow()
  if (to_) {
    const l = to_.y == null && S.line != null ? el.querySelector(`[data-line="${S.line}"]`) : null
    if (l) toLine(l); else el.scrollTop = to_.y ?? 0
    if (!document.activeElement || document.activeElement === document.body || el.contains(document.activeElement) || !document.activeElement.isConnected || S.phone) (l?.querySelector('.s') || el.querySelector('h1'))?.focus({ preventScroll: true })
  } else {
    hold(el, held)
    if (f) [...el.querySelectorAll('[data-key]')].find(e => e.dataset.key === f)?.focus({ preventScroll: true })
  }
  clockwork()
}
const anchor = el => { const top = el.getBoundingClientRect().top; for (const e of el.querySelectorAll('[data-line], h2, .prow')) { const r = e.getBoundingClientRect(); if (r.bottom > top + 8) return { line: e.dataset.line, text: e.dataset.line ? null : e.textContent, at: r.top, y: el.scrollTop } } return { y: el.scrollTop } }
function hold(el, held) {
  el.scrollTop = held.y; if (held.y < 4) return
  const e = held.line ? el.querySelector(`[data-line="${held.line}"]`) : held.text && [...el.querySelectorAll('h2, .prow')].find(e => e.textContent === held.text)
  if (e) el.scrollTop += e.getBoundingClientRect().top - held.at
}
function toLine(l) { const el = $('plain'); el.scrollTop += l.getBoundingClientRect().top - el.getBoundingClientRect().top - (S.phone ? 16 : 84) }
function grow() { const el = $('plain'), y = el.scrollTop; for (const t of el.querySelectorAll('.ta')) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 3 + 'px' } el.scrollTop = y }
$('plain').addEventListener('input', e => { if (e.target.matches('.ta')) grow() })
addEventListener('resize', () => { if (plainView()) grow() })

const main_ = b => b && h('button.btn.' + (b.thin ? 'thin' : 'main'), { press: b.act, 'data-key': 'main' }, b.label)
const quiet_ = l => l?.length ? h('div.quiet', l.map(b => h('button.link', { press: b.act, 'data-key': b.label }, b.dot && h('i.dot'), b.label))) : null
const row = (title, soft, f, more, key) => h('li', h('button.prow', { press: f, 'data-key': key || 'row ' + title }, h('span.m', h('span', title), soft && h('small', soft)), more, chev()))

/* ---------- the overview ---------- */
const said = j => {
  const n = j.part ? partName(j.part) : S.project.name, bad = j.state === 'failed' ? 'failed' : j.state === 'stopped' ? 'was stopped' : j.state === 'cut_off' ? 'was cut off' : null
  if (bad) return `${doing(j)} ${bad}.`
  return { build: `${n} was ${j.from != null ? 'changed' : 'built'}.`, check: `${n} was checked.`, read: 'All the pages were read.', sort: 'What came out was gone through.', say: 'What you said was read.', light: `${upper(list(j.pages).map(titleOf).join(', ') || 'The pages')} ${list(j.pages).length > 1 ? 'were' : 'was'} held to the light.`, explain: 'The project was explained.' }[j.kind] || doing(j)
}
/** How the lines of all pages stand. "0 of 4 are true" would sound as if they were wrong, so it says what nobody has tried. */
function howMany({ all, not, cant, true: good }) {
  if (!not && !cant && !good) return all === 1 ? '1 line, and nobody has tried it yet.' : `${all} lines, and nobody has tried one yet.`
  if (all === 1) return not ? 'The one line isn’t true.' : cant ? 'Nobody could tell whether the one line is true.' : 'The one line is true.'
  return not ? `${not} of all ${all} lines ${not === 1 ? 'isn’t' : 'aren’t'} true.` : good ? `${good} of all ${all} lines are true.` : `Nobody could tell about ${cant} of all ${all} lines.`
}
function overview() {
  const s = step(), todo = list(past?.decide), all = numbers().all.get(first()) || {}, jobs = list(S.status?.working), parts = list(S.status?.parts).filter(p => p.name !== '*' || S.status.parts.length === 1)
  const events = [...list(past?.jobs).filter(j => !['waiting', 'running'].includes(j.state)).map(j => ({ when: j.ended || j.started, text: said(j), cost: j.cost, act: () => show('job', j.number) })), ...list(past?.changes).map(c => ({ when: c.when, text: changeName(c), act: () => show('changes', c.id) }))].filter(e => e.when).sort((a, b) => a.when < b.when ? 1 : -1).slice(0, 5)
  // They stand below the next step only if that is to decide something. Otherwise the way to them is further down.
  const next = S.status?.next?.to?.show === 'decide', rows = next ? todo.slice(0, 3) : []
  return [h('div.head', h('h1.vh', { tabindex: '-1' }, 'Overview'), copyLine(), h('p.say', s.text), s.below, main_(s.main), s.main?.costs && h('p.soft.asks', asksFirst(s.main.costs)),
    rows.length ? h('ul.plist', rows.map(t => row(plain(t.text), titleOf(list(t.about)[0]?.page ?? first()), () => decideAt(t), null, 'decide ' + t.number)), todo.length > 3 ? row(`${upper(count(todo.length - 3))} more`, null, () => show('decide')) : null) : null, quiet_(s.quiet)),
  h('div.body',
    jobs.map(j => h('div.going', h('div', h('b', (j.state === 'waiting' ? 'Waiting: ' : '') + doing(j)), h('p.soft', j.state === 'waiting' ? 'It begins when there is room for it.' : [h('span', { 'data-since': j.started || '' }), ' so far. '], j.cost != null && `${dollars(j.cost)} until now. `, j.harbour && `${harbourLine(j)}. `, S.status.stays === false ? 'Keep this window open until it is finished.' : 'You can close this window meanwhile.')),
      h('div.row', h('button.btn', { 'data-key': 'look ' + j.number, press: () => show('job', j.number) }, 'Look'), can() && h('button.btn', { 'data-key': 'stop ' + j.number, press: press(() => act('stop', { number: j.number })) }, 'Stop')))),
    parts.length ? [h('h2', 'Parts'), all.all ? h('p.soft', howMany(all)) : null,
      h('ul.plist.parts', parts.map(p => { const c = numbers().all.get(p.page), how = howPart(p), s = p.not_true ? 'not' : p.state === 'changed' || p.state === 'perhaps_changed' ? 'changed' : p.cannot_tell ? 'cant' : p.state === 'done' ? 'true' : null; return h('li', to(p.page, { cls: '.prow', key: 'part ' + p.name }, h('span.m', h('b', partName(p.name)), h('span.soft', h('span' + (p.not_true ? '.red' : ''), how.join('. ')), p.built && h('span.when', `built ${on(p.built)}`))), s ? [sign(s), hidden(SAYS[s])] : null)) }))] : null,
    events.length ? [h('h2', 'What happened'), h('ul.plist', events.map((e, i) => h('li', h('button.prow', { press: e.act, 'data-key': 'event ' + i }, h('span.m', h('span', plain(e.text)), h('small', upper(day(e.when)))), e.cost != null && h('span.soft', dollars(e.cost)))))), events.some(e => e.cost != null) && PAID()] : null,
    h('h2', 'More'), h('ul.plist', !next && todo.length > 0 && row('Yours to decide', `${upper(many(todo.length, 'thing'))}`, () => show('decide')), row('Everything that has changed', null, () => show('changes')), row('What the work cost', null, () => show('jobs')), row('What it is made with', null, () => show('packs')), row('All of it in short', null, () => show(S.copy ? 'explained' : 'menu')), !S.copy && row('Other projects', null, () => show('projects')), !S.copy && row('Settings', null, () => show('settings'))))]
}

/* ---------- a page ---------- */
/** Something long that isn't a word, such as an address, may go on to the next line after its signs, so that it doesn't make its column too wide. */
function breaks(t) {
  if (t.length <= 20 || (t.length <= 30 && /^[\p{L}\p{M}.,;:!?)”’]+$/u.test(t))) return t
  return t.split(/(?<=[/.?&=_:#%+-])/).flatMap(part => part.length > 16 ? part.match(/.{1,12}/gsu) : part).flatMap((part, i) => i ? [document.createElement('wbr'), part] : part)
}
function words(l, from, inTable) { // the pieces of a paragraph, with links that lead there
  const out = []
  for (let i = 0; i < l.length;) {
    const href = l[i].href, kids = []; if (l[i].gap) out.push(' ')
    for (let n = i; i < l.length && l[i].href === href; i++) { const w = l[i], t = inTable ? breaks(w.t) : w.t; if (w.gap && i > n) kids.push(' '); let e = w.s & 4 ? h('code', t) : t; if (w.s & 2) e = h('i', e); if (w.s & 1) e = h('b', e); kids.push(e) }
    const id = href && (x => x && (pageOf(x) ? x : pageOf(x + '.md') ? x + '.md' : null))(resolve(from, href)), out_ = href && !id && /^(https?:|mailto:)/i.test(href) && safe(href)
    out.push(id ? to(id, {}, kids) : out_ ? h('a', { href: out_, target: '_blank', rel: 'noopener' }, kids) : kids)
  }
  return out
}
const sameLine = (a, b) => norm(a) === norm(b)
const decisionAt = l => list(past?.decide).find(t => list(t.about).some(a => a.page === l.page && a.line && sameLine(a.line, l.text)))
const toggle = n => { const was = S.line; form = null; stay(was === n ? S.page : `${S.page}:${n}`); drawPlain(true); $('plain').querySelector(`[data-line="${n}"] .s`)?.focus({ preventScroll: true }) }

/** A line with its sign, what was seen, and, once it is pressed, what one can do about it. */
function line(tag, l, inner, more) {
  const s = stateOf(l), is = S.line === l.number, bad = s === 'not' || s === 'cant', o = S.one?.number === l.number && S.one.page === l.page ? S.one : null
  const button = h('button.s', { 'aria-expanded': String(is), 'aria-label': `${SAYS[s]}. ${is ? 'Close' : 'Open'} this line`, 'data-key': 'line ' + l.number, press: () => toggle(l.number) }, sign(s))
  if (o) return h(tag + '.ln', { 'data-line': l.number }, h('span.s', sign(s)), oneField(o))
  const mark = marks.get(l.page)?.find(m => sameLine(m.now, l.text))
  return h(tag + '.ln' + (is ? '.open' : '') + (s === 'none' && !is ? '.flat' : ''), { 'data-line': l.number }, button,
    h('div.w', { on: { click: e => { if (e.target.closest('a, button') || String(getSelection())) return; toggle(l.number) } } }, h('span', inner)), more,
    bad ? h('p.saw', s === 'not' ? h('span.red', 'Not true.') : h('b', 'Nobody could tell.'), ' ', plain(l.saw), seenWhen(l.page, l.text)) : null,
    bad && !is && can() && l.part != null ? h('button.txt.now', { 'data-key': 'now ' + l.number, press: () => toggle(l.number) }, s === 'not' ? 'Put it right' : 'Say how it is') : null,
    mark ? h('p.saw', { role: 'status' }, h('b', mark.said || 'Saved.'), mark.was != null && ` Before, it said: “${plain(mark.was)}” `, mark.was != null && h('button.txt', { 'data-key': 'undo ' + l.number, press: press(() => putBack(l, mark)) }, 'Put it back')) : null,
    thrown?.number === l.number && thrown.page === l.page ? h('p.saw', { role: 'status' }, 'What you wrote was thrown away. ', h('button.txt', { 'data-key': 'bring', press: () => { const t = thrown; thrown = null; editLine(l.page, l.number, t.text) } }, 'Bring it back')) : null,
    is ? answers(l, s) : null)
}
const LABEL = { build: 'Build it again', right: 'It’s true', accept: 'Accept it', nothing: 'Leave it', use: 'Use it' }
const choice = (text, quotes, label, f, strong, key) => h('div.an' + (quotes?.length ? '.long' : ''), h('span', text, list(quotes).map(q => h('q', q))), h('button.btn' + (strong ? '.main' : ''), { press: f, 'data-key': key }, label))
function answers(l, s) {
  const t = can() && decisionAt(l), k = lineStep(l, true), src = l.picture && picture(l.picture.includes('/') ? l.picture : 'seen/' + l.picture), open_ = form && form.arg.line === l.number, did = new Set()
  const tried = l.when ? h('p.soft', `${l.by === 'person' ? 'Answered' : 'An AI tried it'} ${on(l.when)}.`) : null, below = k.below.filter(e => !e.matches?.('.shot'))
  if (open_) { const v = views[form.name].render(form.arg); return h('div.ans.form', v, h('button.txt', { press: () => { form = null; drawPlain(true) } }, 'Not now')) }
  const rows = []
  if (t) list(t.answers).forEach((a, i) => { did.add(a.does); const c = list(a.changes); rows.push(choice(a.text, c.map(x => (x.page === l.page ? '' : `On ${titleOf(x.page)}: `) + fresh(x)), c.length ? 'Use these words' : LABEL[a.does] || 'Choose this', press(() => decided(t, a, l)), !i, 'answer ' + a.letter)) })
  const plainRows = k.rows.filter(([, label]) => !(t && ((did.has('build') && /^Build /.test(label)) || (did.has('accept') && label === 'Accept it') || (did.has('right') && label === 'It’s true'))))
  for (const [w, label, f, strong] of plainRows) rows.push(choice(w, null, label, f, strong && !t, 'do ' + label))
  const question = t ? plain(t.text) : k.rows.length ? k.text.replace(/^(This line isn’t true|Nobody could tell whether this line is true)\. |^Nobody could tell whether this line is true\. /, '') : s === 'true' && l.accepted == null ? null : s === 'changed' ? 'This line was changed since it was built. Whether it is true shows when it was built and tried again.' : k.text
  return h('div.ans', src && h('a.shot', { href: src, target: '_blank', rel: 'noopener', 'aria-label': 'What was seen, larger' }, h('img', { src, alt: 'What was seen', on: { load: () => { } } })),
    s === 'true' && l.accepted == null ? h('p.saw', h('b', 'True.'), ' ', plain(l.saw)) : null, tried, below, failedAt === l.number && h('p.bad', { role: 'alert' }, 'The page has changed in the meantime. These are the answers for the words as they are now. Choose again if that is right.'),
    question && h(/\?/.test(question) ? 'p.q' : 'p.saw', question), rows, t && h('button.txt', { press: () => decideAt(t, true) }, 'Answer in your own words, or leave it for later'),
    k.rows.some(r => /^Build /.test(r[1])) && h('p.soft', 'Building asks you first, before it costs anything.'),
    h('div.row', main_(k.main && !/^Go to|^Look at one/.test(k.main.label) ? k.main : null), !k.rows.some(r => r[1] === 'Change the line') && can() && h('button.btn', { press: () => openEdit(l.page, { line: l.number }), 'data-key': 'change' }, 'Change the line'), !k.rows.length && can() && l.part != null && !(l.answer === false && l.accepted == null) && h('button.btn', { 'data-key': 'notso', press: () => show('notso', { page: l.page, line: l.number }) }, 'This isn’t so'), h('button.btn', { 'data-key': 'bench', press: () => pressed('On the bench', l.page, l.number) }, 'On the bench')),
    quiet_([...k.quiet, ...(k.main && /^Go to|^Look at one/.test(k.main.label) ? [k.main] : [])]))
}
/** What a change writes that wasn't there: all of it, or only what it adds. */
const fresh = c => { const had = new Set(String(c.old ?? '').split('\n').map(norm)), rows = String(c.new ?? '').split('\n').filter(r => r.trim() && !had.has(norm(r))); return rows.length ? `“${rows.map(r => plain(r.replace(/^\s*([-*+]|\d+[.)])\s+/, ''))).join(' ')}”` : 'This is taken off the page.' }
async function decided(t, a, l) {
  const changes = list(a.changes).filter(c => c.page === l.page), here = stillHere()
  try {
    const r = await act('decide', { number: t.number, answer: a.letter }); failedAt = null
    const now = changes.flatMap(c => String(c.new).split('\n')).filter(x => x.trim()).map(bare), text = tellAnswer(r, list(a.changes).length)
    old = true; await load(); await fresh_()
    marks.set(l.page, now.map(x => ({ now: x, was: changes.length === 1 && now.length === 1 && !sameLine(x, l.text) ? l.text : null, said: text || 'Saved.' })))
    const q = pageOf(l.page)?.lines.find(x => now.some(n => sameLine(n, x.text))) || pageOf(l.page)?.lines.find(x => sameLine(x.text, l.text)); if (here() && S.page === l.page) stay(q ? `${l.page}:${q.number}` : l.page)
    if (!now.length && q) marks.set(l.page, [{ now: q.text, was: null, said: a.does === 'build' ? 'It is marked to be built again. Nothing starts yet.' : text || 'That is remembered.' }])
    drawPlain(true)
  } catch (e) { if (e.code !== 'changed') throw e; failedAt = l.number; old = true; await load(); await fresh_(); drawPlain(true) }
}
const fresh_ = async () => { remember(); await asking }
const bare = r => norm(r.replace(/^\s*([-*+]|\d+[.)])\s+/, ''))

/** Goes to the line that a thing to decide is about. Where it isn't about one, it is shown by itself. */
export function decideAt(t, whole) {
  const a = !whole && list(t.about).find(a => a.page && a.line), l = a && pageOf(a.page)?.lines?.find(l => sameLine(l.text, a.line))
  if (l) return goTo(`${a.page}:${l.number}`)
  show('decide'); views.decide.at = t.number
}
export async function decideFirst() {
  const still = stillHere()
  if (!past || old) await fresh_()
  if (!still()) return
  const mine = list(past?.decide), here = S.at ? mine.filter(t => list(t.about).some(a => a.page && chain(a.page).some(p => p.id === S.page))) : mine, t = here[0] || mine[0]
  if (t) decideAt(t); else show('decide')
}

function page(p) {
  if (!p) return [h('div.body', h('p', 'This page isn’t there any more.'))]
  const s = step(), at = new Map(list(p.lines).map(l => [l.row, l.number])), blocks = blocksOf(p.text), title = blocks[0]?.kind === 'head' && blocks[0].level === 1, home = p.id === first(), out = [], lists = []
  const of = b => { const n = at.get(b.row); return n != null ? lineOf(p.id, n) : null }
  const into = depth => { while (lists.length > depth) lists.pop(); return lists.length ? lists.at(-1).lastChild || lists.at(-1) : null }
  for (const b of title ? blocks.slice(1) : blocks) {
    const l = b.kind !== 'table' && of(b)
    if (b.kind === 'item') {
      const num = b.mark !== '•', deep = Math.max(1, b.depth); while (lists.length > deep) lists.pop()
      if (lists.length < deep || (lists.length && (lists.at(-1).tagName === 'OL') !== num)) { if (lists.length === deep) lists.pop(); const ul = h(num ? 'ol.lines' : 'ul.lines'), up = into(deep); (up ? up.append(ul) : out.push(ul)); lists.push(ul) }
      const inner = [num && h('span.num', b.mark + ' '), words(b.words, p.id)]
      lists.at(-1).append(l ? line('li', l, inner) : h('li.ln.flat', inner)); continue
    }
    const inner = b.kind === 'code' ? h('pre', { tabindex: '0' }, b.code.join('\n')) : b.kind === 'quote' ? h('blockquote', words(b.words, p.id)) : b.kind === 'para' ? words(b.words, p.id) : null, up = b.depth ? into(b.depth) : (lists.length = 0, null)
    const e = b.kind === 'head' ? h('h' + Math.min(6, Math.max(2, b.level)), words(b.words, p.id)) : b.kind === 'rule' ? h('hr') : b.kind === 'table' ? table(b, p) : l ? line('div', l, inner) : h('div.ln.flat', inner)
    if (up) up.append(e); else out.push(e)
  }
  const kids = home ? kidsOf(p.id) : kidsOf(p.id), from = S.project.pages.filter(q => q.id !== p.id && q.id !== p.parent && q.parent !== p.id && list(q.links).includes(p.id)), part = inPart(p.id)
  const lead = q => { const c = numbers().all.get(q.id) || {}; return h('li', to(q.id, { cls: '.prow', key: 'lead ' + q.id }, h('span.m', q.title), c.not ? h('span.red.small', `${c.not} not true`) : c.cant ? h('span.soft', `${c.cant} to judge`) : null, chev())) }
  const works = can() ? workButtons(home, part, null) : [], more = missing(p)
  const about = b => /^Build /.test(b.label) ? `${part?.built ? `Built ${on(part.built)}. ` : ''}An AI makes the software from these words. It asks you first.` : /^Check /.test(b.label) ? 'Somebody who didn’t make it tries the lines. It asks you first.' : /^Open /.test(b.label) ? 'Use what was made.' : /different/.test(b.label) ? 'What the one before did, and this one does.' : /^Put the earlier/.test(b.label) ? 'It asks you first.' : null
  const crumbs = chain(p.id).slice(0, -1), versions = !S.copy || S.copy.ask.versions?.[p.id]?.length
  return [
    h('div.tools', h('nav.crumbs', { 'aria-label': 'Where this page is' }, trail(crumbs)), can() && h('button.btn', { 'data-key': 'edit', press: editPage }, draftOf(p.id) ? 'Go on writing' : 'Edit')),
    h('div.head', h('nav.crumbs', { 'aria-label': 'Where this page is' }, trail(crumbs)), h('h1', { tabindex: '-1' }, p.title), copyLine(), h('p.say', s.text), s.below,
      thrown?.page === p.id && thrown.number == null && h('p.note_', { role: 'status' }, 'Your changes were thrown away. ', h('button.txt', { 'data-key': 'bring', press: () => { const t = thrown; thrown = null; keep(p.id, { text: t.text, base: t.base }); openEdit(p.id) } }, 'Bring it back')),
      main_(s.main), s.main?.costs && h('p.soft.asks', asksFirst(s.main.costs)), quiet_(list(s.quiet).filter(b => !/^Go on writing/.test(b.label)))),
    h('div.body', out,
      kids.length ? [h('h2', home ? 'All parts' : `Belongs to ${p.title}`), h('ul.plist', kids.map(lead))] : null,
      from.length ? [h('h2', 'Pages that lead here'), h('ul.plist', from.map(lead))] : null,
      h('h2', 'What else you can do'), h('ul.plist', works.map(b => row(b.label, about(b), b.act)), row('Is it clear?', can() ? 'See what other AIs make of these words. It asks you first.' : 'See what other AIs made of these words.', () => show('bench', { page: p.id })),
        versions && row('As it was', 'Look at this page as it was, or put it back.', () => show('versions', { page: p.id })), can() && more.map(m => row(m.word, m.pack ? 'It is copied into this project.' : 'This page leads there, and it isn’t there yet.', () => pressed(m.word, p.id))), /^packs\/[^/]+\.md$/.test(p.id) && row('What uses it', null, () => pressed('What uses it', p.id))))]
}
const trail = l => l.flatMap((q, i) => [i ? h('span', { 'aria-hidden': 'true' }, '›') : null, to(q.id, { key: 'crumb ' + q.id }, q.title)])
function table(b, p) {
  const at = new Map(list(p.lines).map(l => [l.row, l.number])), cells = b.head?.length || Math.max(1, ...b.rows.map(r => r.cells.length))
  const cell = c => words(c, p.id, true)
  return h('div.tablebox', { tabindex: '0' }, h('table' + (b.rows.some(r => at.has(r.row)) ? '.signed' : ''), b.head && h('thead', h('tr', b.head.map(c => h('th', cell(c))))), h('tbody', b.rows.map(r => {
    const n = at.get(r.row), l = n != null && lineOf(p.id, n); if (!l) return h('tr', r.cells.map(c => h('td', cell(c))))
    const s = stateOf(l), is = S.line === n, more = is || s === 'not' || s === 'cant' || marks.get(p.id)?.some(m => sameLine(m.now, l.text))
    const f = e => { if (!e.target.closest('a, button') && !String(getSelection())) toggle(n) }
    return [h('tr.line_' + (more ? '.more_' : ''), { on: { click: f } }, r.cells.map((c, i) => h('td', i ? null : more ? null : h('button.s', { 'aria-expanded': 'false', 'aria-label': `${SAYS[s]}. Open this line`, 'data-key': 'line ' + n, press: () => toggle(n) }, sign(s)), cell(c)))), more ? h('tr', h('td.under_', { colspan: cells }, line('div', l, plain(r.cells.map(c => c.map((w, i) => (w.gap && i ? ' ' : '') + w.t).join('')).filter(Boolean).join(' · '))))) : null]
  }))))
}

/* ---------- changing one line, or the page ---------- */
const START = /^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)/
function rowsOf(text, at) { // the rows that a line stands on, and what stands before its words
  const rows = text.split('\n'); let end = at; while (end < rows.length && rows[end].trim() && !START.test(rows[end])) end++
  const mark = /^(\s*(?:>\s?)*(?:(?:[-*+]|\d+[.)])\s+)?)/.exec(rows[at - 1])[0]
  return { rows, end, mark, text: norm(rows.slice(at - 1, end).join(' ').slice(mark.length)) }
}
const put = (text, at, words) => { const r = rowsOf(text, at); r.rows.splice(at - 1, r.end - at + 1, r.mark + words); return r.rows.join('\n') }
const unix = s => s.replace(/\r\n/g, '\n')
/** Turns one line into a field, where it stands. If the page isn't saved yet, all of it is open instead. */
export function editLine(page, number, text) {
  const l = lineOf(page, number), p = pageOf(page); if (!l || !can()) return false
  if (S.show || S.page !== page) { goTo(`${page}:${number}`) } else stay(`${page}:${number}`)
  const r = rowsOf(unix(p.text), l.row); form = null; thrown = null; marks.delete(page)
  S.one = { page, number, row: l.row, was: r.text, text: text ?? r.text, base: unix(p.text) }
  if (text != null) keep(page, { text: put(S.one.base, l.row, text), base: S.one.base })
  chrome(); drawPlain(true)
  const t = $('plain').querySelector('.one_'); if (t) { t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length); t.scrollIntoView({ block: 'nearest' }) }
  return true
}
function oneField(o) {
  const t = h('textarea.ta.one_', { rows: 1, 'aria-label': 'This line', spellcheck: 'true', value: o.text })
  t.addEventListener('input', () => { o.text = t.value; const v = norm(t.value); if (v === o.was) drop(o.page).catch(() => {}); else if (v) keep(o.page, { text: put(o.base, o.row, v), base: o.base }) })
  t.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); press(save)(t) } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelOne() } })
  return [t, o.err && h('p.saw.red', { role: 'alert' }, o.err),
    o.ask && h('div.ans', h('p.q', 'What do the new words say?'), choice('What the software does already.', null, 'Only check it', press(() => saveOne(true)), true, 'fits'), choice('What it should do.', null, 'Build it again', press(() => saveOne(false)), false, 'builds'), h('p.soft', 'Nothing starts yet, and saving costs nothing.')),
    !o.ask && h('div.wb', h('button.btn.main', { press: press(save) }, 'Save'), h('button.btn', { press: cancelOne }, 'Cancel'))]
}
async function saveOne(fits) {
  const o = S.one; if (o.saving) return
  const v = norm(o.text), l = lineOf(o.page, o.number), at = (err, f = '.one_') => { o.err = err; drawPlain(true); $('plain').querySelector(f)?.focus({ preventScroll: true }) }
  if (!v) return at('The line is empty. To take it out, press Cancel and then Edit.')
  if (v === o.was) { S.one = null; drop(o.page).catch(() => {}); marks.set(o.page, [{ now: l.text, was: null, said: 'Nothing was different.' }]); chrome(); return drawPlain(true) }
  if (fits === undefined && l?.answer === false && l.accepted == null) { o.ask = true; at(null, '[data-key=fits]'); return $('plain').querySelector('[data-key=builds]')?.scrollIntoView({ block: 'nearest' }) }
  o.saving = true
  try { await writeLine(o.page, o.row, o.was, v, fits) } finally { o.saving = false }
}
/** Writes one line, also if somebody has changed something else on the page in the meantime. */
async function writeLine(page, at, was, now, fits, said) {
  const here = stillHere()
  for (let i = 0; ; i++) {
    const raw = pageOf(page).text, text = put(unix(raw), at, now)
    try { await act('save', { page, text: raw.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text, was: await sha(raw), ...(fits && { fits: true }) }); break } catch (e) {
      if (e.code !== 'changed' || i > 1) throw e
      await load(); const p = pageOf(page), l = p?.lines.find(l => rowsOf(unix(p.text), l.row).text === was)
      if (!l) { S.one = null; keep(page, { text, base: unix(raw) }); say('Somebody else has changed this line in the meantime.', 'What you wrote is kept. Look at both, and save again.', { bad: true }); return openEdit(page) }
      at = l.row
    }
  }
  drop(page).catch(() => {}); await load(); if (S.one?.page === page) S.one = null
  const l = pageOf(page)?.lines.find(l => l.row === at) || pageOf(page)?.lines.find(l => sameLine(l.text, now))
  marks.set(page, [{ now: l?.text ?? now, was: said ? null : was, said }])
  if (!here() || S.page !== page) return margin()
  stay(l ? `${page}:${l.number}` : page)
  chrome(); drawPlain(true); const el = l && $('plain').querySelector(`[data-line="${l.number}"]`); el?.querySelector('.s')?.focus({ preventScroll: true }); el?.scrollIntoView({ block: 'nearest' })
}
const putBack = (l, mark) => writeLine(l.page, l.row, rowsOf(unix(pageOf(l.page).text), l.row).text, mark.was, undefined, 'It says again what it said before.')
function cancelOne() {
  const o = S.one; if (!o || o.saving) return
  S.one = null; if (norm(o.text) !== o.was) thrown = { page: o.page, number: o.number, text: o.text }
  drop(o.page).catch(() => {}); chrome(); drawPlain(true); $('plain').querySelector(`[data-line="${o.number}"] .s`)?.focus({ preventScroll: true })
}
const save = () => S.one ? saveOne() : editView.now?.save()
const cancel = () => S.one ? cancelOne() : cancelPage()
export function cancelPage() {
  const e = editView.now; if (!e) return back()
  if (e.saving) return
  const d = e.words(); if (d.text !== (d.base ?? '') && pageOf(e.page)) thrown = { page: e.page, text: d.text, base: d.base }
  drop(e.page).catch(() => {}); back()
}
function editPage() { // begins where somebody is reading
  const el = $('plain'), top = el.getBoundingClientRect().top + 60, l = S.line != null ? lineOf(S.page, S.line) : el.scrollTop > 120 ? [...el.querySelectorAll('[data-line]')].filter(e => e.getBoundingClientRect().top > top).map(e => lineOf(S.page, +e.dataset.line))[0] : null
  openEdit(S.page, { row: l?.row })
}
/** After the whole page was saved: each line that is different says what it said before. */
export async function savedPage(page, pairs) {
  const p = pageOf(page), out = []
  for (const c of pairs) { if (c.is == null) continue; const l = p?.lines.find(l => rowsOf(unix(p.text), l.row).text.includes(bare(c.is))); if (l) out.push({ now: l.text, was: c.was != null && START.test(c.was) === START.test(c.is) ? bare(c.was) : null, said: c.was == null ? 'Saved. This line is new.' : null, l }) }
  marks.set(page, out); if (S.show !== 'edit' || !plainView()) return margin()
  await close()
  if (S.page === page && out[0]) { stay(`${page}:${out[0].l.number}`); drawPlain(true); $('plain').querySelector(`[data-line="${out[0].l.number}"]`)?.scrollIntoView({ block: 'nearest' }) }
}
/** What is asked about a line is asked right there. Answers whether it was that. */
export function formAt(name, arg) {
  if (name == null) { form = null; S.one = null; return false }
  if (!['accept', 'notso'].includes(name) || S.show || arg?.page !== S.page) return false
  form = { name, arg }; stay(`${arg.page}:${arg.line}`); drawPlain(true); const t = $('plain').querySelector('.form textarea'); t?.focus({ preventScroll: true }); t?.scrollIntoView({ block: 'center' })
  return true
}
