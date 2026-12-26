// The window: the picture as the book, and beside it one coloured margin.
import { picture as draw } from './picture/picture.js'
import { link, watch, takeWord, findCopy, ask, act, listen, picture, Refused } from './api.js'
import { h, add, plain, rich, cut, upper, many, count, dollars, day, on, span, sha, reach } from './help.js'
import { views, harbourLine } from './views.js'
import { visit, ownCopy, CANON } from './open.js'
import { openEdit, drafts, fitting } from './edit.js'
import { openBench, closeBench, showOnBench, renewBench } from './light.js'
import { drawPlain, drawTop, keepPlace, putPlace, formAt, stale } from './plain.js'

const $ = id => document.getElementById(id)
export const S = {
  project: null, status: null, byId: new Map(), near: new Map(), jobs: [], settings: null, shelf: [], copy: null,
  at: '', page: null, reading: false, line: null, light: false, show: null, arg: null, depth: 0, lit: null, wide: false, tour: null, more: false, newest: null, then: null, view: 'plain', n: 0,
}
export let P = null // the picture
let expect = null

/* ---------- what is known ---------- */
export const can = () => !S.copy && !S.project?.looking // whether anything can be changed here
export const first = () => S.project?.first
export const pageOf = id => S.byId.get(id)
export const titleOf = id => S.byId.get(id)?.title || String(id || '').replace(/^.*\//, '').replace(/\.md$/, '')
export const partOf = name => S.status?.parts?.find(p => p.name === name)
export const partName = name => { if (name == null || name === '*') return S.project?.name || 'the whole'; const p = partOf(name); return p?.page === first() ? S.project.name : p && S.byId.get(p.page)?.title || upper(name) }
export const inPart = id => { const n = pageOf(id)?.part; return n == null ? null : partOf(n) || null }
export const chain = id => { const out = []; for (let p = pageOf(id), n = 0; p && n < 40; p = pageOf(p.parent), n++) out.unshift(p); return out }
export const below = id => { const out = [], go = p => { out.push(p); for (const q of S.project.pages) if (q.parent === p.id && !out.includes(q)) go(q) }; if (pageOf(id)) go(pageOf(id)); return out }
// The colour of a part is the picture's to say.
export const dark = matchMedia('(prefers-color-scheme: dark)')
export const colourOf = id => P ? P.colour(id) : 'transparent'
export const swatch = id => h('span.swatch', { style: 'background:' + colourOf(id) })
export const lineOf = (page, number) => { // a line with everything that is known about it
  const l = pageOf(page)?.lines?.find(l => l.number === number); if (!l) return null
  const part = pageOf(page).part, k = partOf(part)?.lines?.find(x => x.page === page && x.number === number)
  return { page, number, text: l.text, row: l.row, new: l.new, firm: l.firm, part: part ?? null, saw: l.saw, ...k, line: number, answer: k ? k.answer : l.answer === 'true' ? true : l.answer === 'not_true' ? false : l.answer === 'cannot_tell' ? null : undefined }
}
export const linesOf = page => (pageOf(page)?.lines || []).map(l => lineOf(page, l.number))
export const wants = l => l.accepted == null && !l.mend && (l.answer === false || l.answer === null)
export const looseness = p => p.light ? (p.light.loose || 0) + (p.light.red || 0) : 0
// A description of one page has nothing to fly into: its words are the whole, and they are a page as well.
const single = () => S.project.pages.length === 1
export const isHome = () => !S.at || (S.page === first() && (!S.reading || (single() && S.line == null)))
const atPage = () => !isHome() || single() // whether there are words of one page that can be held to the light

/* ---------- where somebody is: every step can be gone back with Back ---------- */
const url = at => location.pathname + (at ? '?at=' + encodeURIComponent(at).replace(/%2F/g, '/').replace(/%3A/g, ':') : '')
const snapshot = () => ({ view: S.view, n: S.n, at: S.at, show: S.show, arg: S.arg, light: S.light, depth: S.depth, from: S.from })
const push = () => { keepPlace(); S.n++; history.pushState(snapshot(), '', url(S.at)) }, replace = () => history.replaceState({ ...snapshot(), ...(history.state?.y != null && { y: history.state.y }) }, '', url(S.at))
/** Another place on the same page, such as a line that was opened, isn't a step to go back from. */
export const stay = at => { S.at = at; read(at); replace() }
/** Whether somebody is still where they are now. What was begun here and is finished later leaves them where they have gone meanwhile. */
export const stillHere = () => { const n = S.n, view = S.view, name = S.show; return () => S.n === n && S.view === view && S.show === name }
export const plainView = () => S.view === 'plain'
/** What opens over the plain view: only a question before money is spent. Everything else takes the place of the page. */
const OVER = new Set(['offer'])
export const inPlace = () => plainView() && !!S.show && !OVER.has(S.show)

export function goTo(place, { keep } = {}) { // fly to a place, and close what lies over it
  if (S.tour) endTour()
  const here = plainView() && place === S.at && !S.show
  if (!keep || plainView()) { S.show = null; S.arg = null; S.depth = 0 }
  if (plainView()) { formAt(null); S.at = place; S.more = false; read(place); if (here) replace(); else { push(); putPlace(null) } surface(); layout(); margin(); return }
  S.at = place; S.more = false; read(place); if (S.show) replace(); else push(); expect = place; tries = 0
  surface(); layout(); bench(); margin(); fly(place)
}
let tries = 0, lastSize = ''
function fly(place) { // when the picture has its new size, or it would lose its way on the flight
  const e = $('picture'), size = e.clientWidth + ' ' + e.clientHeight, same = size === lastSize; lastSize = size
  if (same) P?.go(place); else setTimeout(() => { if (S.at === place && !plainView()) P?.go(place) }, 60)
}
function read(place) { // what the text of a place says, until the picture has come there
  let id = pageOf(place) ? place : null
  if (!id) for (const p of S.byId.keys()) if ((place.startsWith(p + ':') || place.startsWith(p + '@')) && (!id || p.length > id.length)) id = p
  S.page = id || first(); S.reading = single() || !!id && (/^:|^@(words|open|-?\d+(\.\d+)?)$/.test(place.slice(id.length)) || !S.project.pages.some(p => p.parent === id) || id === first())
  const m = id && /^:(\d+)/.exec(place.slice(id.length)); S.line = m ? +m[1] : null
}
export function show(name, arg = null, { same } = {}) { // a surface; only one is open at a time
  if (plainView() && formAt(name, arg)) return
  if (!same) { S.depth++; for (const n of document.querySelectorAll('.note:not(.bad)')) n.remove() }
  const over = !!S.show; if (!over) S.from = S.at
  S.show = name; S.arg = arg; if (plainView()) putPlace(null)
  if (!same && views[name]) views[name].at = views[name].changed = undefined // it begins with the first one
  if (same) replace(); else push()
  surface(!over); layout(); margin()
}
export function close() { // answers when it is closed
  if (S.depth > 0 && S.from !== S.at) { S.show = null; S.arg = null; S.depth = 0; push(); surface(); layout(); margin(); return Promise.resolve() } // they went somewhere meanwhile, and stay there
  if (S.depth > 0) { const done = new Promise(ok => addEventListener('popstate', () => setTimeout(ok), { once: true })); history.go(-S.depth); return done }
  else { S.show = null; surface(); layout(); replace(); margin() } }
export const back = () => S.depth > 0 ? history.back() : close()

let asking = null
addEventListener('popstate', e => {
  if (asking) return asking(false, true)
  if (location.hash.length > 1) return
  const s = e.state || { at: new URLSearchParams(location.search).get('at') || '', show: null, light: false, depth: 0 }, moves = s.at !== S.at
  const turns = s.view && s.view !== S.view
  Object.assign(S, { view: s.view || S.view, n: s.n || 0, at: s.at, show: s.show || null, arg: s.arg ?? null, depth: s.depth || 0, from: s.from })
  if (S.light !== !!s.light) { S.light = !!s.light; glow() }
  if (!S.project) return
  if (S.tour) S.tour = null
  if (S.lit && S.show !== 'find') { S.lit = null; P?.show() }
  read(S.at)
  if (turns) viewed()
  putPlace(s.y ?? 0)
  surface(); layout()
  bench(); margin()
  if (plainView()) return
  if ((moves || turns) && P) { expect = S.at; tries = 0; fly(S.at) }
})
addEventListener('hashchange', () => { if (takeWord()) begin() })

/* ---------- a question that has to be answered before anything goes on ---------- */
export function agree({ title, says = [], code, yes, no = 'Not now' }) {
  return new Promise(done => {
    const from = document.activeElement
    const box = h('dialog.ask', { 'aria-label': title }, h('h2', title), says.map(s => typeof s === 'string' ? h('p', s) : s), code && h('pre.code', code), h('div.row', h('button.btn.main', { press: () => finish(true) }, yes), h('button.btn', { press: () => finish(false) }, no)))
    let over = false
    const finish = (answer, gone) => {
      if (over) return; over = true
      box.close(); box.remove(); from?.focus?.()
      if (gone) { asking = null; done(answer) } else { asking = () => { asking = null; done(answer) }; history.back() }
    }
    asking = finish
    box.addEventListener('cancel', e => { e.preventDefault(); finish(false) })
    document.body.append(box); history.pushState(snapshot(), '', url(S.at)); box.showModal()
  })
}
// Does something for which somebody may have to agree first. Nothing is agreed to that they haven't seen.
export async function agreeing(call, agreed = [], { opens, budget } = {}) {
  for (; ;) {
    try { return await call(agreed) } catch (e) {
      if (!['cost', 'trust', 'replace'].includes(e.code) || agreed.includes(e.code)) throw e
      const q = e.code === 'trust' ? { title: opens ? 'Run what was made?' : 'Run this command?', says: [opens ? 'An AI wrote this, and it is about to run on this computer:' : e.message], code: e.command, yes: 'Run it' }
        : e.code === 'cost' ? { title: budget != null ? 'Agree to this budget?' : 'Agree to the cost?', says: [e.message, budget != null ? `From then on, up to ${dollars(budget)} may be spent here without asking again.` : e.dollars != null && `It can cost up to ${dollars(e.dollars)}.`, PAID()], yes: 'Agree' }
          : { title: 'Replace these files?', says: [e.message, 'They would be replaced:'], code: (e.files || []).join('\n'), yes: 'Replace them' }
      if (!await agree(q)) return null
      agreed = [...agreed, e.code]
    }
  }
}
export const PAID = () => h('p.paid', 'This is what the worker reports. With a subscription, such as Claude Pro, you don’t pay it on top: it counts towards that, and isn’t charged.')
export const withPaid = (...texts) => texts.some(t => /\$\s?\d/.test(String(t ?? ''))) ? PAID() : null

const AWAY = ['Canon isn’t answering.', 'This window goes on by itself when it does, and nothing that you wrote is lost.']
/* ---------- short messages ---------- */
export function say(text, more, { bad, stays, link: about } = {}) {
  // The same message isn't shown twice, but once, for as long as it holds.
  const same = JSON.stringify([text, typeof more === 'object' && more ? more.textContent : more]); for (const old of [...$('notes').children]) if (old.same === same) old.remove()
  const n = h('div.note' + (bad ? '.bad' : ''), h('div', h('p', text), more && h(typeof more === 'string' ? 'p.soft' : 'div', more)), h('button.x', { 'aria-label': 'Close this message', press: () => n.remove() }, '×'))
  n.same = same; if (about) n.dataset.link = ''
  while ($('notes').children.length > 1) $('notes').firstChild.remove()
  $('notes').append(n); $('notes').scrollTop = $('notes').scrollHeight; if (!bad && !stays) setTimeout(() => n.remove(), typeof more === 'object' && more ? 20000 : 7000)
}
/** Makes room for the messages, so that they never lie over a button or over the next step: above the strip on a phone, and below everything else. */
function room() {
  const set = (name, n) => document.documentElement.style.setProperty(name, n + 'px'), high = parseInt(document.documentElement.style.getPropertyValue('--high')) || innerHeight, tall = $('notes').children.length ? $('notes').offsetHeight : 0
  set('--under', innerHeight - high + (S.phone && (plainView() ? !S.show || inPlace() : !S.show) ? $(plainView() ? 'tabs' : 'margin').offsetHeight : 0)); set('--notes', tall && tall + (S.phone ? 16 : 32))
}
const roomy = new ResizeObserver(room); roomy.observe($('notes')); roomy.observe($('margin')); roomy.observe($('tabs'))
export const wrong = e => { if (e.code === 'away') return S.project && margin(); if (!(e instanceof Refused)) { console.error(e); e = { message: 'Something went wrong in the window.', next: 'Load the page again.' } } say(e.message, typeof e.next === 'string' ? e.next : e.next?.text, { bad: true, link: ['gone', 'out'].includes(e.code) }) }
export const press = f => async b => { // a press is felt at once, and counts once
  if (b.disabled) return
  b.disabled = true; b.classList.add('busy')
  try { await f(b) } catch (e) { wrong(e) } finally { b.disabled = false; b.classList.remove('busy') }
}

/* ---------- opening what was made ---------- */
export async function openPart(part, number) {
  const r = await agreeing(agreed => act('open', { part, ...(number != null && { number }), ...(agreed.length && { agreed }) }), [], { opens: true })
  if (!r) return
  const to = r.address && reach(r.address)
  if (!to) return show('opened', { part, number, printed: r.printed || '' })
  const w = window.open(to, '_blank'); if (w) { try { w.opener = null } catch {} }
  say(`${partName(part)}${number != null ? ', the earlier one,' : ''} ${w ? 'is open in another tab.' : 'is running.'}`, h('div.row', h('a.btn', { href: to, target: '_blank', rel: 'noopener' }, w ? 'Open it again' : 'Open it'), h('button.btn', { press: press(async () => { await act('close', { part, ...(number != null && { number }) }); $('notes').replaceChildren() }) }, 'End it')))
}
export async function putBack(part) {
  const p = partOf(part), name = partName(part)
  if (!await agree({ title: `Put the earlier ${name} back?`, says: [`The one that was in use ${on(p?.back) || 'before'} takes its place again. The one that is in use now is kept.`], yes: 'Put it back' })) return
  if (await agreeing(agreed => act('use', { part, ...(agreed.length && { agreed }) }))) say(`The earlier ${name} is in use again.`)
}

/* ---------- the next step ---------- */
export function follow(to) { // where the button of a next step leads
  if (!to) return
  if (to.go != null) return goTo(to.go)
  if (to.show === 'decide' && plainView()) return import('./plain.js').then(p => p.decideFirst())
  if (to.open != null) return openPart(to.open)
  if (to.offer) return show('offer', to.offer)
  if (to.show) return views[to.show] ? show(to.show) : show('menu')
}
const allowed = to => !!to && (to.go != null || (to.show != null && (!S.copy || !['settings', 'projects', 'said'].includes(to.show))) || (!S.copy && (!S.project.looking || to.offer?.kind === 'explain')))
const troubles = pages => pages.flatMap(p => linesOf(p.id)).filter(wants)
const nextLoose = () => { const l = looseOnes(); return l.length ? l[(l.findIndex(p => p.id === S.page) + 1) % l.length] : null }
const isFresh = p => p.new ? [{ page: p.id }] : (p.lines || []).filter(l => l.new).map(l => ({ page: p.id, line: l.number }))
export const news = () => (S.project?.pages || []).flatMap(isFresh)
export const placeOf = n => n.line == null ? n.page : `${n.page}:${n.line}`

export function step(alone = plainView()) { // { text, below: [], main, rows: [[words, button]], quiet: [] }
  const page = pageOf(S.page), part = inPart(S.page), home = isHome(), here = home ? S.project.pages : below(S.page)
  if (S.tour) { const t = S.tour.stops[S.tour.i], last = S.tour.i === S.tour.stops.length - 1; return { text: t.text, below: [t.more && h('p', t.more), h('p.soft', `Stop ${count(S.tour.i + 1)} of ${count(S.tour.stops.length)}`)], main: { label: last ? 'Look around' : 'Next stop', act: () => last ? endTour(true) : stop(S.tour.i + 1) } } }
  if (S.light && !alone) {
    const n = nextLoose(), other = n && n.id !== S.page, by = page.light?.by || 4
    const main = other ? { label: 'Go to the next loose page', short: 'Next page', act: () => goTo(n.id) } : null
    if (S.then && S.then.page === S.page && can()) return { text: `The words are right, and ${partName(S.then.part)} isn’t. Build it again.`, below: [], main: { label: `Build ${partName(S.then.part)} again`, short: 'Build', act: () => show('offer', { kind: 'build', parts: [S.then.part] }) }, quiet: main ? [main] : [] }
    if (!atPage()) return S.project.pages.some(p => p.light) ? { text: looseOnes().length ? 'Where the rings lie apart, the words are loose.' : 'The pages that somebody has looked at are clear.', below: [h('p', 'Each ring is what one AI understood. What nobody has looked at yet stays pale.'), h('p', 'Go to any page to see what others make of it, or to ask them.')], main } : { text: 'Nobody has been asked about these pages yet.', below: [h('p', 'Held to the light, a page shows what others would make of its words. Go to a page to ask.')], main: null }
    if (!page.light) return { text: `Nobody has been asked yet what they would make of ${page.title}.`, below: [], main: main && { ...main, thin: can() } }
    return { text: `${upper(count(by))} AIs read ${page.title}. ${looseness(page) ? 'Where they part, a sentence is missing.' : 'They understood the same.'}`, below: [h('p', 'Where their answers fall together, the words are clear.')], main }
  }
  if (S.lit && S.line == null && !alone) return { text: `${upper(many(S.lit.length, 'line'))} ${S.lit.length === 1 ? 'has' : 'have'} “${S.litWords}”.`, below: [], main: S.show === 'find' ? null : { label: 'Back to the list', short: 'The list', act: () => show('find', S.litWords) }, quiet: [{ label: 'Put the light out', act: () => { S.lit = null; P.show(); margin() } }] }
  const l = !alone && S.line != null && lineOf(S.page, S.line)
  if (l) return lineStep(l)
  const k = (home ? S.status : S.near.get(S.page))?.next, own = page && !home && page.part == null
  const aloneIs = 'No part is made from this page, so only its words can be looked at.'
  let out
  if (S.copy || !k || (k.to && !allowed(k.to)) || (own && k.to?.offer)) {
    const bad = troubles(here), parts = home ? S.status?.parts || [] : part ? [part] : []
    const no = bad.filter(l => l.answer === false).length
    const unknown = parts.length && parts.every(p => p.state === 'unknown')
    out = bad.length ? { text: no ? `${upper(many(no, 'line'))} ${no === 1 ? 'isn’t' : 'aren’t'} true.` : `Nobody could tell whether ${many(bad.length, 'line')} ${bad.length === 1 ? 'is' : 'are'} true.`, main: { label: 'Look at the first one', short: 'Look', act: () => goTo(placeOf(bad[0])) } }
      : own ? { text: aloneIs }
        : S.copy || S.project.looking ? { text: unknown || !parts.length ? 'It isn’t known what was built from these pages, and what is true.' : parts.every(p => p.state === 'done') ? 'Everything here is true.' : !parts.some(p => p.true) ? 'Nobody has tried any of it yet.' : `${upper(many(parts.reduce((n, p) => n + (p.true || 0), 0), 'line'))} ${parts.reduce((n, p) => n + (p.true || 0), 0) === 1 ? 'has' : 'have'} been tried and ${parts.reduce((n, p) => n + (p.true || 0), 0) === 1 ? 'is' : 'are'} true${home ? '' : ' in ' + partName(part?.name)}.` }
          : { text: k?.text || titleOf(S.page) }
  } else out = { text: k.text, main: k.button && k.to ? { label: k.button, short: k.button.length > 16 ? { go: 'Look', show: 'Look', open: 'Open', offer: upper(k.to.offer?.kind === 'check' ? 'check' : k.to.offer?.kind === 'build' ? 'build' : 'look') }[Object.keys(k.to)[0]] : null, act: press(() => follow(k.to)), costs: k.to.offer } : null }
  out.below = []; out.quiet = []
  // What a project is, is the sentence. What else there is to say about it, such as that it couldn’t be fetched, comes below.
  const [, what, more] = S.project.looking && home && /^(This is .*? only for looking\.) (.+)$/s.exec(out.text) || []; if (what) {
    const [, tried, rest] = /^(Others have tried its lines: .*?\.)?\s*(.*)$/s.exec(more); out.text = what; if (tried) out.below.push(h('p', tried))
    if (rest) out.below.push(/ This is how it was before\./.test(rest) ? h('details.unfetched', h('summary', 'The newest couldn’t be fetched'), h('p', rest)) : h('p', rest))
  }
  if (own && !/no part|nothing is (built|made)/i.test(out.text)) out.below.push(h('p', aloneIs))
  if (withPaid(out.text)) out.below.push(PAID())
  if (S.copy && home && !seenTour() && S.project.pages.length) { const old = out.main; const stops = tourStops(); if (stops.length) { out.main = { label: 'Show me how it works', short: 'Show me', act: () => stop(0, stops) }; if (old) out.quiet.push(old) } }
  if (S.project.own && home) out.quiet.push({ label: 'How to go on from there', act: press(() => visit(CANON, { page: 'process/existing.md', name: 'Canon’s page about existing software' })) })
  if (S.project.looking && !S.copy) {
    if (home) out.below.push(h('p', 'To write in it, make a copy of your own. It goes into a new folder in your home folder, and opens there.'))
    const own = { label: 'Make my own copy', short: 'My copy', act: ownCopy }
    if (home && !out.main) out.main = own; else out.quiet.push(own)
  }
  const mine = drafts().filter(d => home || d.page === S.page)
  if (can() && mine.length) out.quiet.push({ label: mine[0].page === S.page ? 'Go on writing. This page isn’t saved' : `${titleOf(mine[0].page)} isn’t saved. Go on writing`, dot: true, act: () => openEdit(mine[0].page) })
  const fresh = here.flatMap(isFresh); if (home && fresh.length) out.quiet.push({ label: `${upper(many(fresh.length, 'thing'))} ${fresh.length === 1 ? 'is' : 'are'} new. Look at the first one`, act: () => goTo(placeOf(fresh[0])) })
  if (page?.new && !home) { newest(out, { page: page.id }) }
  if (home && !S.reading && S.project.pages.length > 1 && !S.phone) out.hint = 'Or press a circle and look around.'
  if (can()) out.work = workButtons(home, part, k)
  return out
}
function newest(out, me) {
  const all = news(), i = all.findIndex(n => placeOf(n) === placeOf(me)); if (all.length > 1) out.quiet.push({ label: `This is new. Go to the next new one (${i + 1} of ${all.length})`, act: () => goTo(placeOf(all[(i + 1) % all.length])) })
  if (can() || S.project.looking && !S.copy) out.quiet.push({ label: 'Seen: take the marks away', act: press(() => act('seen')) })
}
/** That a button asks before it costs something, with the most that it can cost, as soon as that is known. */
const most = new Map()
export function asksFirst(offer, who = 'It asks') {
  const key = JSON.stringify([offer, list_(S.status?.parts).map(p => [p.state, p.built])]), text = d => who === 'It asks' ? `It asks you first${d ? `, and costs at most ${dollars(d)}` : ', before it costs anything'}.` : `${who} you first${d ? `. Building costs at most ${dollars(d)}` : ', before anything costs money'}.`, el = h('span', text(most.get(key)))
  if (!most.has(key)) { most.set(key, null); ask('offer', offer).then(o => { most.set(key, o.dollars); for (const e of document.querySelectorAll('.asks span')) if (e.dataset.key === key) e.textContent = text(o.dollars) }).catch(() => {}) }
  el.dataset.key = key
  return el
}
const list_ = v => Array.isArray(v) ? v : []
/** Whether this person has held something to the light before, and knows what that is. */
const ASKED = 'canon-light-known'
const hasAsked = () => { try { return !!localStorage.getItem(ASKED) } catch { return true } }
const askedOnce = () => { try { localStorage.setItem(ASKED, '1') } catch {} }

export function workButtons(home, part, k) {
  const parts = S.status?.parts || [], whole = home && parts.length !== 1, p = home ? (whole ? null : parts[0]) : part
  if (!whole && !p) return []
  const name = whole ? S.project.name : partName(p.name), built = whole ? parts.some(x => x.built) : p.built, there = whole ? parts.some(x => x.state === 'unknown') : p.state === 'unknown', one = whole ? partOf('*')?.name ?? '*' : p.name
  const out = [], same = kind => k?.to?.offer?.kind === kind && !(k.to.offer.parts?.length === 1 && !whole && k.to.offer.parts[0] !== p.name)
  if (!same('build')) out.push({ costs: whole ? { kind: 'build' } : { kind: 'build', parts: [p.name] }, label: 'Build ' + name, act: () => show('offer', whole ? { kind: 'build' } : { kind: 'build', parts: [p.name] }) })
  if ((built || there) && !same('check')) out.push({ label: 'Check ' + name, act: () => show('offer', whole ? { kind: 'check' } : { kind: 'check', parts: [p.name] }) })
  if (built && k?.to?.open !== one) out.push({ label: 'Open ' + name, act: press(() => openPart(one)) })
  if (!whole && p.back) out.push({ label: 'What is different', act: () => show('different', p.name) }, { label: `Put the earlier one back, from ${day(p.back)}`, act: press(() => putBack(p.name)) })
  if (!whole && built) out.push({ label: 'The builder’s notes', act: () => show('part', p.name) })
  return out
}
export function lineStep(l, alone) {
  const name = partName(l.part), below = [], quiet = [], rows = [], tried = l.when ? ` ${l.by === 'person' ? 'Answered' : 'Tried'} ${on(l.when)}.` : '', src = picture(l.picture && !l.picture.includes('/') ? 'seen/' + l.picture : l.picture)
  if (l.saw && !alone && (!S.phone || S.low)) below.push(h('p.saw', plain(l.saw), h('small', tried)))
  if (src) below.push(h('a.shot', { href: src, target: '_blank', rel: 'noopener', 'aria-label': 'What was seen, larger' }, h('img', { src, alt: 'What was seen' })))
  if (l.accepted != null) below.push(h('p', 'The reason was: ' + l.accepted))
  if (l.carried) below.push(h('p', l.carried === 'untried' ? 'You said that before the last build, and nobody has tried it since.' : 'What you said before was carried over. Nobody has compared what was seen then and now.'))
  if (l.before === true && l.answer !== true) below.push(h('p', 'It was true before the last build.'))
  if (l.firm && (alone || !S.phone)) below.push(h('p.soft', 'This line is firm: others count on it exactly as it is written.'))
  let text = l.accepted != null ? 'This line counts as true, because you accepted it.' : l.answer === true ? 'This line is true.' : l.answer === false ? 'This line isn’t true.' : l.answer === null ? 'Nobody could tell whether this line is true.' : l.part == null ? 'No part is made from this page, so only its words can be looked at.' : 'Nobody has tried this line yet.', main
  const change = ['Change the line', () => openEdit(l.page, { line: l.number })], accept = ['Accept it', () => show('accept', { page: l.page, line: l.number })]
  const build = async () => { await act('answer', { part: l.part, line: l.number, text: l.text, mend: true }); show('offer', { kind: 'build', parts: [l.part] }) }
  if (can() && l.part != null && l.accepted == null && l.answer === false) {
    if (l.mend) { text = `This line isn’t true, and ${name} has to be built again.`; main = { label: `Build ${name} again`, short: 'Build', act: () => show('offer', { kind: 'build', parts: [l.part] }) }; rows.push(['The software is right after all.', ...change], ['It’s fine like this.', ...accept]) }
    else { text = 'This line isn’t true. Is it the words or the software?'; rows.push(['The words are right.', `Build ${name} again`, press(build), true], ['The software is right.', ...change], ['It’s fine like this.', ...accept]) }
  } else if (can() && l.part != null && l.accepted == null && l.answer === null) {
    text = 'Nobody could tell whether this line is true. Can you?'
    rows.push(['I looked, and it is so.', 'It’s true', press(async () => { await act('answer', { part: l.part, line: l.number, text: l.text, is: true }); say('This line counts as true now.') }), true], ['It isn’t so.', `Build ${name} again`, press(build)], ['The words are too vague.', ...change], ['It’s fine like this.', ...accept])
  }
  const all = S.project.pages.flatMap(p => linesOf(p.id)).filter(wants), i = all.findIndex(x => x.page === l.page && x.number === l.number), n = all[(i + 1) % all.length]
  if (n && !(n.page === l.page && n.number === l.number)) { const go = { label: i < 0 ? 'Look at one that isn’t true' : `Go to the next one (${i + 1} of ${all.length})`, short: 'Next', act: () => goTo(placeOf(n)) }; if (!main && !rows.length && i >= 0) main = go; else if (i >= 0) quiet.push(go) }
  const out = { text, below, rows, main, quiet, look: wants(l) || l.answer === false }
  if (l.new) newest(out, { page: l.page, line: l.number })
  return out
}

/* ---------- the margin ---------- */
export const nameButton = () => h('button.name', { 'aria-haspopup': 'dialog', 'aria-expanded': String(S.show === 'menu'), 'data-key': 'name', press: () => S.show === 'menu' ? close() : show('menu') }, emblem(), h('b', S.project.name), chevron(S.show === 'menu'))
export const goneBox = () => link.state === 'away' ? h('div.gone', { role: 'status' }, h('p.say', AWAY[0]), h('p', AWAY[1])) : link.state !== 'on' && h('div.gone', { role: 'alert' }, h('p.say', link.state === 'old' ? 'The app was updated, and the one from before is still running.' : link.state === 'gone' ? 'The app has ended.' : 'The app doesn’t let this window in.'), h('p', 'In the project’s folder, type ', h('code', 'canon'), link.state === 'gone' ? '. This window goes on by itself when it is back, and nothing that you wrote is lost.' : '. It opens a window that works.'))
export const copyLine = () => S.copy && h('p.copy', `A copy to look at, from ${day(S.copy.day)}. `, h('a', { href: 'https://github.com/JKershaw/canon-research', target: '_blank', rel: 'noopener' }, 'Get Canon'))
const titled = () => { const home = isHome(); document.title = home ? S.project.name : `${pageOf(S.page)?.title} · ${S.project.name}` }
const button = (b, cls = 'btn') => h('button.' + cls, { press: b.act, 'data-key': b.label }, b.label)
let tick = null
export function margin() {
  if (!S.project) return
  drawTop()
  if (plainView()) { drawPlain(); titled(); if (!S.copy && !S.near.has(S.page) && S.at) near(S.page); return }
  const box = $('margin')
  const was = box.contains(document.activeElement) && document.activeElement.dataset.key, top = box.scrollTop
  const s = S.starting ? null : step(), kind = S.project.kind
  if (S.starting) { box.replaceChildren(); return }
  const page = pageOf(S.page), home = isHome(), row = S.phone && !S.more && !S.tour && (S.low || (S.light && atPage()) || (S.reading && !s.look))
  document.body.classList.toggle('onerow', row)
  box.style.setProperty('--place', colourOf(home ? first() : S.page))
  document.querySelector('meta[name=theme-color]')?.remove()
  const crumbs = home ? [] : chain(S.page).filter(p => p.id !== first() || S.page === first())
  const up = crumbs.length > 1 ? crumbs.at(-2).title : 'the whole'
  const goBack = !home && S.project.pages.length > 1 && P && h('button.back', { 'aria-label': 'Back to ' + up, 'data-key': 'back', press: () => { endTour(); P.back() } }, arrow())
  const main = s.main && button({ ...s.main, label: row ? s.main.short || s.main.label : s.main.label, act: s.main.act }, s.main.thin ? 'btn' : 'btn.main')
  const gone = goneBox()
  const copy = copyLine()
  if (row) {
    const text = gone ? (link.state === 'away' ? AWAY[0] : link.state === 'old' ? 'The app was updated' : link.state === 'gone' ? 'The app has ended' : 'This window isn’t let in') : s.text
    box.replaceChildren(...[h('div.one', goBack, h('button.short', { 'aria-expanded': 'false', 'data-key': 'more', press: () => { S.more = true; layout(); margin() } }, h('span', text), chevron(true)), main), copy, S.status?.working?.length ? work(true) : null].filter(Boolean))
  } else {
    const less = S.phone && (S.more || s.work?.length > 0) && !gone && h('button.less', { 'aria-label': S.more ? 'Show less' : 'Show more', 'aria-expanded': String(S.more), 'data-key': 'less', press: () => { S.more = !S.more; layout(); margin() } }, S.more ? 'Less' : 'More')
    const quiet = s.quiet || [], works = S.phone && !S.more && !s.rows?.length ? [] : s.work || [], small = b => h('button.link', { press: b.act, 'data-key': b.label }, b.dot && h('i.dot'), b.label)
    const y = box.querySelector('.upper')?.scrollTop || 0
    box.replaceChildren(...[h('div.upper',
      less && h('div.top', less),
      !home && h('nav.way', { 'aria-label': 'Where you are' }, goBack, h('span', crumbs.flatMap((p, i) => [i ? ' › ' : '', i < crumbs.length - 1 ? h('button.crumb', { press: () => goTo(p.id), 'data-key': 'c' + p.id }, p.title) : h('b', { 'aria-current': 'page' }, p.title)]))),
      gone || h('div.step', h('p.say', { 'aria-live': 'polite' }, s.text), s.below, !s.rows?.length && main, s.hint && h('p.soft', s.hint),
        s.rows?.length ? h('div.rows', s.rows.map(([words, label, f, strong]) => h('div.choice', h('span', words), button({ label, act: f }, strong ? 'btn.main' : 'btn'))), main && h('div.choice', main)) : null,
        // Whoever sees such a button for the first time is afraid that it costs something at once.
        s.main?.costs && !s.rows?.length && h('p.soft.asks', asksFirst(s.main.costs)),
        quiet.length ? h('div.quiet', quiet.map(small)) : null, works.length ? h('div.works', works.map(small), !s.main?.costs && works.some(b => b.costs) && h('p.soft.asks', asksFirst(works.find(b => b.costs).costs, works.some(b => /^Check /.test(b.label)) ? 'Build and Check ask' : 'Build asks'))) : null)),
      S.status?.working?.length ? work() : null, copy,
      can() && !S.phone && !S.light && !S.tour && !gone && !hasAsked() && S.status?.parts?.some(x => x.built) && h('p.soft.hint', '“Is it clear?”, and “On the bench” at a line, show what other AIs would make of these words.'),
      h('div.foot', button({ label: 'Find', act: () => S.show === 'find' ? close() : show('find', S.litWords || '') }), can() && button({ label: 'Say it', act: () => S.show === 'say' ? close() : show('say') }),
        h('button.btn' + (S.light ? '.lit' : ''), { 'aria-pressed': String(S.light), 'data-key': 'light', press: () => lightOn(!S.light) }, 'Is it clear?')),
    ].filter(Boolean)); box.firstChild.scrollTop = y
  }
  box.scrollTop = top
  if (was) [...box.querySelectorAll('[data-key]')].find(e => e.dataset.key === was)?.focus({ preventScroll: true })
  titled()
  if (!S.light && !S.tour && !home && !S.near.has(S.page) && !S.copy) near(S.page)
}
const arrow = () => { const s = svg('0 0 20 20'); s.innerHTML = '<path d="M17 10H4M9.5 4.5 4 10l5.500 5.500" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'; return s }
const chevron = up => { const s = svg('0 0 14 14'); s.classList.add('chev'); s.innerHTML = `<path d="${up ? 'M2.500 9 7 4.500 11.500 9' : 'M2.500 5 7 9.500 11.500 5'}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`; return s }
export function svg(box) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', box); s.setAttribute('aria-hidden', 'true'); return s }
export function emblem() { // a circle with the parts of this project in it
  const s = svg('0 0 32 32'), hues = (S.project.pages || []).filter(p => p.parent === first()).slice(0, 6).map(p => colourOf(p.id)), ring = (x, y, r, fill, line) => { const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); for (const [k, v] of Object.entries({ cx: x, cy: y, r })) c.setAttribute(k, v); c.style.cssText = `fill:${fill};stroke:${line || 'none'};stroke-width:2`; s.append(c) }
  s.classList.add('emblem'); ring(16, 16, 14.5, 'var(--paper)', 'var(--ink)')
  hues.forEach((u, i) => { const a = i / hues.length * 2 * Math.PI - Math.PI / 2; ring(16 + 8.5 * Math.cos(a), 16 + 8.5 * Math.sin(a), 3.3, u) }); return s
}
export const VERB = { build: 'Building', check: 'Checking', light: 'Asking others about', read: 'Reading', sort: 'Sorting what came out', say: 'Reading what you said', explain: 'Reading, to explain it' }
export const doing = j => `${j.kind === 'build' && j.from != null ? 'Changing' : VERB[j.kind] || 'Working on'}${['build', 'check', 'light'].includes(j.kind) ? ' ' + (j.kind === 'light' ? (j.pages?.length ? j.pages.map(titleOf).join(', ') : 'the pages') : partName(j.part)) : ''}`
function work(small) { // what is going on, in a white box that can be seen from everywhere
  const list = S.status.working, j = list.find(x => x.state === 'running') || list[0], f = S.files?.number === j.number ? S.files.files : [], last = [...(f || [])].sort((a, b) => a.when < b.when ? 1 : -1)[0]
  const since = h('span', { 'data-since': j.state === 'waiting' ? '' : j.started || '' }), when = last && h('span', { 'data-ago': last.when })
  const title = h('b', (j.state === 'waiting' ? 'Waiting: ' : '') + doing(j))
  if (small) return h('button.work.small', { press: () => show('job', j.number), 'data-key': 'work' }, title, ' ', since)
  setTimeout(clockwork)
  return h('div.work', h('div', title, ' ', since), last ? h('p.soft', `${count(f.length) === String(f.length) ? f.length : upper(count(f.length))} ${f.length === 1 ? 'file' : 'files'}, ${last.name.split('/').pop()} `, when) : h('p.soft', 'No files yet'), j.cost != null && [h('p.soft', `${dollars(j.cost)} so far`), PAID()], j.harbour && h('p.soft', harbourLine(j)), list.length > 1 && h('p.soft', `and ${count(list.length - 1)} more`),
    h('p.soft', S.status.stays === false ? 'Keep this window open until it is finished.' : 'You can close the window meanwhile.'),
    h('div.row', h('button.btn', { press: () => show('job', j.number), 'data-key': 'work' }, 'Look'), can() && h('button.btn', { 'data-key': 'stop', press: press(() => act('stop', list.length > 1 ? {} : { number: j.number })) }, list.length > 1 ? 'Stop all' : 'Stop')))
}
export function clockwork() {
  for (const e of document.querySelectorAll('[data-since]')) e.textContent = e.dataset.since ? span(Date.now() - new Date(e.dataset.since)) : ''
  for (const e of document.querySelectorAll('[data-ago]')) e.textContent = span(Date.now() - new Date(e.dataset.ago)) + ' ago'
}
setInterval(() => { if (!document.hidden) clockwork() }, 1000) // what can't be seen rests
document.addEventListener('visibilitychange', () => { if (!document.hidden) clockwork() })
async function near(page) { S.near.set(page, null); try { S.near.set(page, await ask('status', { page })) } catch { } if (S.page === page) margin() }

/* ---------- the light, and what shows how it works ---------- */
const looseOnes = () => S.project.pages.filter(p => looseness(p) > 0).sort((a, b) => looseness(b) - looseness(a))
const glow = () => P?.light(S.light)
export function lightOn(yes, thing) {
  if (plainView()) { if (yes) askedOnce(); return yes ? show('bench', { page: S.page, ...(thing && { thing }) }) : close() }
  if (yes) askedOnce()
  endTour(); S.lit = null; S.show = null; S.arg = null; S.depth = 0; S.light = yes; S.more = false
  push(); P.show(); glow(); surface(); bench(thing); layout(); margin()
}
function bench(thing) {
  if (plainView()) { $('side').hidden = true; document.body.classList.remove('benched'); if (S.show !== 'bench') closeBench($('side')); return }
  const open = S.light && atPage() && !S.show
  $('side').hidden = !open; document.body.classList.toggle('benched', open)
  if (open) openBench($('side'), S.page, thing); else closeBench($('side'))
  if (thing) showOnBench(thing)
}
const TOUR = 'canon-shown ' + location.pathname
const seenTour = () => { try { return !!localStorage.getItem(TOUR) } catch { return false } }
function tourStops() {
  const all = S.project.pages.flatMap(p => linesOf(p.id)), tried = all.filter(l => l.saw), out = [], a = tried.find(l => l.answer === true && l.row > pageOf(l.page).lines[0].row) || tried.find(l => l.answer === true) || all[1] || all[0], b = tried.find(l => l.answer === false) || tried.find(l => l !== a) || tried[0]
  if (a) out.push({ text: 'Somebody wrote this line. It says what they want.', more: 'All of the software is described in such lines, in plain words. An AI builds it from them.', go: () => { P.show([{ page: a.page, line: a.number }]) } })
  if (b) out.push({ text: b.answer === true ? 'Somebody else tried this line, and it is true.' : 'Somebody else tried this line, and it isn’t true.', more: 'They saw: ' + cut(b.saw, 220), at: placeOf(b) })
  const loose = S.project.pages.filter(p => p.light && looseness(p)).sort((x, y) => looseness(y) - looseness(x))[0], open = S.project.pages.find(p => p.questions?.length)
  if (loose) out.push({ text: `Several AIs were asked what they would make of ${loose.title}.`, more: 'Where their answers fall together, the words are clear. Where they lie apart, a sentence is missing.', at: loose.id, light: true })
  else if (open) out.push({ text: 'This page leaves something open.', more: open.questions[0].text + (open.questions[0].decided ? ' The builder chose: ' + open.questions[0].decided : ' Nobody has decided it yet.'), at: open.id })
  return out
}
function stop(i, stops = S.tour?.stops) {
  if (plainView()) setView('picture')
  const t = stops[i]; S.tour = { i, stops, own: true }; S.light = !!t.light; P.show(); glow()
  S.depth = 0; S.show = null
  if (t.at) { S.at = t.at; read(t.at); push(); expect = t.at; P.go(t.at) } else t.go()
  bench(); layout(); margin()
}
function endTour(home) {
  if (!S.tour) return
  S.tour = null; try { localStorage.setItem(TOUR, '1') } catch {}
  P.show(); if (S.light) { S.light = false; glow(); bench() }
  if (home) goTo('')
}

/* ---------- surfaces ---------- */
let shown = null
const host = () => shown?.host || $('surface')
export const touched = () => { const el = host(), e = el.querySelector('form:focus-within, [data-dirty]'); return !!e || el.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) }
function surface(slide) {
  const here = inPlace(), v = S.show && S.show !== 'pages' && views[S.show]
  if (v && here) { if (!$('surface').hidden) { $('surface').hidden = true; $('surface').replaceChildren(); $('veil').hidden = true } }
  else if (shown?.host === $('plain')) shown = null
  const el = v && here ? $('plain') : $('surface')
  if (!v) { if (!el.hidden) { el.hidden = true; el.replaceChildren(); $('veil').hidden = true; if (shown?.host !== $('plain')) shown = null; $('top').querySelector('[data-key=name]')?.focus?.({ preventScroll: true }) } bench(); return }
  const key = S.show + JSON.stringify(S.arg), again = shown?.key === key
  if (again && shown.host === el && (here || !slide)) return
  bench()
  const old = again ? el.scrollTop : 0
  shown = { key, name: S.show, v, host: el }
  if (here) {
    const body = h('div.body.in-' + S.show), title = typeof v.title === 'function' ? v.title(S.arg) : v.title, y = again ? el.scrollTop : putPlace.y ?? 0
    el.dataset.key = 'view ' + key; el.replaceChildren(h('div.head' + (S.show === 'say' ? '.vh' : ''), h('h1', { tabindex: '-1' }, title)), body)
    const me = shown; fill(me, body).then(() => { if (shown !== me) return; el.scrollTop = y; const f = el.querySelector('[autofocus]'); (f && !S.phone ? f : el.querySelector('h1')).focus({ preventScroll: true }); el.dispatchEvent(new Event('filled')) })
    return
  }
  el.className = (v.shape || 'wide') + (slide ? ' slide' : '')
  const body = h('div.body'), title = typeof v.title === 'function' ? v.title(S.arg) : v.title
  el.replaceChildren(h('header', S.depth > 1 && h('button.back', { 'aria-label': 'Back', press: back }, arrow()), h('h2', title), h('button.x', { 'aria-label': 'Close', press: close }, '×')), body)
  el.setAttribute('aria-label', title); el.hidden = false; $('veil').hidden = v.shape === 'find' || v.shape === 'edit'
  fill(shown, body).then(() => { el.scrollTop = old; const f = el.querySelector('[autofocus]'); if (f && !(S.phone && v.quietKeys)) f.focus({ preventScroll: true }); else if (!el.contains(document.activeElement)) el.focus({ preventScroll: true }) })
}
async function fill(me, body) {
  const wait = setTimeout(() => { if (!body.childNodes.length) body.append(h('p.soft', 'One moment …')) }, 250)
  try { const got = await me.v.render(S.arg, body); if (shown !== me) return; if (got) { body.replaceChildren(); add(body, got) } } catch (e) { if (shown !== me) return; if (!(e instanceof Refused)) console.error(e); body.replaceChildren(h('p.say', e instanceof Refused ? e.message : 'This couldn’t be shown.'), h('p', typeof e.next === 'string' ? e.next : '')) } finally { clearTimeout(wait) }
}
export async function renew(force, { top } = {}) { // the same surface with new information, unless somebody is typing in it
  if (!shown || (touched() && !force)) return
  const me = shown, body = host().querySelector('.body'), y = host().scrollTop, next = h('div.body'), f = document.activeElement, key = body.contains(f) ? f.textContent : null
  try { const got = await me.v.render(S.arg, next); if (got && shown === me && (!touched() || force)) { next.replaceChildren(); add(next, got); body.replaceWith(next); host().scrollTop = y; const begins = top && next.querySelector('.thing'); if (begins) { begins.tabIndex = -1; host().scrollTop = Math.max(0, y + begins.getBoundingClientRect().top - (host().querySelector('.body').previousElementSibling?.getBoundingClientRect().bottom ?? host().getBoundingClientRect().top) - 12); begins.focus({ preventScroll: true }) } else if (key) ([...next.querySelectorAll('button')].find(b => b.textContent === key) || host()).focus({ preventScroll: true }) } } catch (e) { if (!(e instanceof Refused)) console.error(e) }
}

/* ---------- sizes ---------- */
export function layout() {
  const v = window.visualViewport, w = innerWidth, hgt = innerHeight
  S.phone = w < 760 || (hgt < 480 && w < 960); S.low = S.phone && w > hgt && hgt < 480
  document.body.classList.toggle('phone', S.phone); document.body.classList.toggle('finding', S.show === 'find' && !S.phone)
  document.documentElement.style.setProperty('--high', (v && v.scale < 1.05 ? Math.round(v.height) : hgt) + 'px'); room()
}
let sized = 0
const resized = () => { cancelAnimationFrame(sized); sized = requestAnimationFrame(() => { const was = S.phone + ' ' + S.low; layout(); if (was !== S.phone + ' ' + S.low) margin() }) }
addEventListener('resize', resized); window.visualViewport?.addEventListener('resize', resized); dark.addEventListener('change', () => setTimeout(margin)) // the picture has its new colours by then
$('veil').addEventListener('click', close)
addEventListener('keydown', e => { if (e.key === 'Escape' && !asking && S.show) { e.preventDefault(); e.stopPropagation(); back() } else if (e.key === 'Escape' && !asking && S.light && $('side').contains(document.activeElement)) lightOn(false) })

// Whoever uses the keyboard needs to press nothing in the picture first.
addEventListener('keydown', e => {
  if (e.target !== document.body || e.defaultPrevented || !P || plainView() || asking || S.show || S.starting || e.ctrlKey || e.metaKey || e.altKey || !/^(Arrow\w+|Page\w+|Home|End|Escape|Enter|[+=\- ])$/.test(e.key)) return
  const box = $('picture').firstElementChild; e.preventDefault()
  box.focus({ preventScroll: true }); box.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, shiftKey: e.shiftKey, bubbles: true, cancelable: true }))
})

/* ---------- the picture ---------- */
const WRITE = t => `Write “${t}”`, COPY = t => `Copy ${t} here`
export { missing, pressed, buttons }
export const target = (id, href) => { try { const u = new URL(href.split('#')[0], 'http://x/' + id); return u.host === 'x' ? decodeURIComponent(u.pathname.slice(1)) : null } catch { return null } }
function missing(page) { // links that lead nowhere, and packs that are still on the shelf
  const out = new Map()
  for (const m of page.text.replace(/```[\s\S]*?```|`[^`\n]*`/g, '').matchAll(/(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*([^)\s]+)[^)]*\)/g)) {
    if (m[1] || /^[a-z][\w+.-]*:|^#|^\/\//i.test(m[3]) || !/\.md(#|$)/.test(m[3])) continue
    const id = target(page.id, m[3]); if (!id || S.byId.has(id)) continue
    const pack = /^packs\/([^/]+)\.md$/.exec(id), t = plain(m[2]) || titleOf(id)
    if (pack && S.shelf.some(p => p.name === pack[1])) out.set(id, { word: COPY(t), pack: pack[1] }); else out.set(id, { word: WRITE(t), id, title: t })
  }
  for (const r of page.text.split('\n')) if (/^\s*Made (only )?with\b/i.test(r)) for (const p of S.shelf) if (!S.byId.has(`packs/${p.name}.md`) && !out.has(`packs/${p.name}.md`) && new RegExp('(^|[^\\[\\w])' + p.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?!\\w|\\])').test(r)) out.set(`packs/${p.name}.md`, { word: COPY(p.title), pack: p.name })
  return [...out.values()]
}
const isPack = id => /^packs\/[^/]+\.md$/.test(id) && id.slice(6, -3)
function buttons(id, line) {
  const p = pageOf(id); if (!p) return []
  const l = line != null && lineOf(id, line)
  if (line != null) return [...(can() ? ['Edit'] : []), 'On the bench', ...(can() && p.part != null && !(l?.answer === false && l.accepted == null) ? ['This isn’t so'] : [])]
  const out = []
  if (can()) out.push(drafts().some(d => d.page === id) ? 'Go on writing' : 'Edit', ...missing(p).map(m => m.word))
  if (S.copy ? S.copy.ask.versions?.[id]?.length : true) out.push('As it was')
  if (isPack(id)) out.push('What uses it')
  return out
}
function pressed(word, id, line) {
  if (word === 'Edit' || word === 'Go on writing') return openEdit(id, { line })
  if (word === 'On the bench') return lightOn(true, { line })
  if (word === 'This isn’t so') return show('notso', { page: id, line })
  if (word === 'As it was') return show('versions', { page: id })
  if (word === 'What uses it') return show('pack', isPack(id))
  const m = missing(pageOf(id)).find(m => m.word === word)
  if (m?.pack) act('pack', { name: m.pack, keep: true }).then(() => say(`${S.shelf.find(p => p.name === m.pack)?.title || m.pack} is in the folder now.`)).catch(wrong)
  else if (m) openEdit(m.id, { title: m.title, from: id })
}
function moved({ place, page, reading }) {
  if (plainView()) return
  const mine = expect != null, to = expect; expect = null
  lastSize = $('picture').clientWidth + ' ' + $('picture').clientHeight
  if (to && place !== to && place.startsWith(to + '@') && tries++ < 2) { expect = to; return void setTimeout(() => { if (!plainView()) P.go(to) }, 60) } // it changed its size on the way
  const other = place !== S.at, was = S.page, only = reading && S.reading && page === was && S.line === lineIn(place, page)
  if (S.tour) { if (mine || S.tour.own) S.tour.own = false; else endTour() }
  Object.assign(S, { at: place, page, reading, line: lineIn(place, page) })
  if (other) { if (S.then?.page !== page) S.then = null; if (mine || only || S.tour || S.show || (S.light && page === was)) replace(); else { if (S.line == null || page !== was) S.more = false; if (S.lit && S.show !== 'find') { /* the lines stay lit until somebody puts them out */ } push() } }
  if (page !== was || S.light) bench()
  layout(); margin()
}
const lineIn = (place, page) => { const m = /^:(\d+)/.exec(place.startsWith(page) ? place.slice(page.length) : ''); return m ? +m[1] : null }

/* ---------- beginning, and going on ---------- */
const VIEW = () => 'canon-view ' + S.project.place
function viewed() { // what is shown and what isn't, after somebody has switched
  const p = plainView()
  document.body.classList.toggle('plain', p); $('plain').hidden = $('nav').hidden = $('tabs').hidden = !p; $('margin').hidden = $('picture').hidden = p
  // It is there from the beginning, also while it isn't seen, because the colours are the picture's to say.
  if (!P) P = draw($('picture'), S.project, { buttons, press: pressed, moved }); else if (!p) P.update(S.project)
}
/** From one view to the other. Whoever is at a page, or at a line of it, is there in both. */
export function setView(to) {
  if (to === S.view || !S.project || S.starting) return
  if (S.tour) endTour()
  const benched = S.show === 'bench', lit = S.light && atPage() && !S.show, at = to === 'plain' ? (isHome() ? '' : S.line != null ? S.at : S.page) : S.at
  if (benched || ['pages', 'review', 'find', 'say'].includes(S.show) || (S.show === 'edit' && to === 'picture')) { S.show = null; S.arg = null; S.depth = 0 }
  if (S.lit) { S.lit = null; P?.show() }
  formAt(null); keepPlace(); S.view = to; S.at = at; S.light = to === 'picture' && benched
  if (to === 'plain' && lit) { S.show = 'bench'; S.arg = { page: S.page }; S.depth = 1; S.from = at }
  if (S.show) S.from = at
  try { localStorage.setItem(VIEW(), to) } catch {} act('looks', { view: to }).catch(() => {})
  push(); read(at); viewed(); putPlace(null); surface(); layout(); bench(); margin()
  if (to === 'picture') { glow(); expect = at; tries = 0; lastSize = ''; setTimeout(() => { if (S.at === at && !plainView()) P.go(at) }, 30) }
  document.querySelector(`#top [data-key="${to}"]`)?.focus({ preventScroll: true })
}

let loading = null, again = false
export function load() { // everything that the margin and the picture need
  if (loading) { again = true; return loading }
  return loading = (async () => {
    try {
      do {
        again = false
        const [project, status] = await Promise.all([ask('project'), ask('status').catch(() => null)])
        const before = S.status?.working || []
        S.project = project; S.status = status; S.byId = new Map((project.pages || []).map(p => [p.id, p]))
        S.near.clear()
        const j = status?.working?.find(x => x.state === 'running'); if (j) ask('job', { number: j.number }).then(r => { S.files = { number: j.number, files: r?.files || [] }; margin() }).catch(() => {})
        if (before.length && !status?.working?.length) finished(before)
        if (!project.first || !project.pages?.length || ['empty', 'software', 'elsewhere', 'unclear'].includes(project.kind)) starting(); else described()
      } while (again)
    } finally { loading = null }
  })()
}
async function finished(before) { // a message from the computer, if this person wanted them
  try {
    const s = S.settings || await ask('settings'); if (!s?.messages || !('Notification' in window) || Notification.permission !== 'granted') return
    new Notification(S.project.name, { body: S.status.next?.text || 'The work is finished.', tag: 'canon ' + S.project.place })
  } catch {}
}
function starting() {
  S.starting = true; document.body.className = 'starting' + (S.phone ? ' phone' : ''); $('plain').hidden = true; $('start').hidden = false; margin()
  if (!$('start').contains(document.activeElement) || !/TEXTAREA|INPUT/.test(document.activeElement.tagName)) $('start').replaceChildren(views.start.render(S.project, emblem()))
}
views.start.again = starting
let begun = false
function described() {
  if (S.starting) { S.starting = false; viewed(); document.body.classList.remove('starting'); $('start').hidden = true; $('start').replaceChildren(); layout() }
  if (!begun) {
    begun = true
    const st = history.state, at = st?.at ?? new URLSearchParams(location.search).get('at') ?? ''
    S.at = at; read(at); S.light = !!st?.light; S.show = views[st?.show] || ['pages', 'review'].includes(st?.show) ? st.show : null; S.arg = S.show ? st.arg ?? null : null; S.depth = S.show ? st.depth || 0 : 0; S.from = st?.from; S.n = st?.n || 0
    let kept = null; try { kept = localStorage.getItem(VIEW()) } catch {}
    S.view = st?.view || kept || S.project.view || 'plain'; if (plainView()) S.light = false
    // Every project that has a description opens on Review in the plain view, a copy as well, whichever view was used last.
    if (!st && !at) { S.view = 'plain'; S.show = 'review'; S.arg = null; S.depth = 0; S.from = ''; S.light = false }
    layout(); viewed(); putPlace(st?.y ?? null)
    if (S.light) glow()
    if (at && !plainView()) { expect = at; P.go(at) }
    replace(); surface(); bench(); margin()
  } else { if (S.page && !S.byId.has(S.page)) read(''); P?.update(S.project); renewBench(); margin(); }
}
async function begin() {
  if (!S.copy) S.copy = await findCopy()
  takeWord()
  try {
    await load()
    if (!S.copy) { listen(); const [p, s] = await Promise.all([ask('packs').catch(() => []), ask('settings').catch(() => null)]); S.shelf = p || []; S.settings = s; if (S.project.pages?.some(q => missing(q).some(m => m.pack))) P?.update(S.project) }
    else S.shelf = S.copy.ask.packs || []
  } catch (e) { cannot(e); if (!S.copy) listen() }
}
function cannot(e) {
  if (S.project) return wrong(e)
  S.starting = true // so that what is said here goes when the project can be shown after all
  document.body.className = 'starting'; $('start').hidden = false
  $('start').replaceChildren(h('div.lonely', h('p.say', link.state === 'old' ? 'The app was updated, and the one from before is still running.' : e.code === 'away' ? AWAY[0] : e.code === 'out' ? 'The app doesn’t let this window in.' : e.code === 'gone' ? 'The app has ended.' : e.message || 'This couldn’t be shown.'), h('p', e.code === 'away' ? AWAY[1] : e.code === 'out' ? ['In the folder of the project, type ', h('code', 'canon'), '. It opens this window with the secret word that it needs.'] : e.code === 'gone' ? ['In the folder of the project, type ', h('code', 'canon'), '. This window goes on by itself when it is back.'] : typeof e.next === 'string' ? e.next : '')))
}
watch(async names => {
  if (link.state === 'on') for (const n of document.querySelectorAll('.note[data-link]')) n.remove()
  if (names && !names.length) { if (S.project) { if (S.starting) { if (link.state === 'away') say(...AWAY, { stays: true, link: true }); else if (link.state !== 'on') say('The app has ended.', 'In the folder, type canon. This window goes on by itself.', { bad: true, link: true }) } else margin() } else if (link.state !== 'on') cannot({ code: link.state }); return }
  const has = (...l) => !names || l.some(n => names.includes(n))
  if (has('decide', 'status', 'job', 'changes', 'project')) stale()
  try {
    if (has('project', 'status')) await load(); else if (has('job') && S.status?.working?.length) { const j = S.status.working[0], r = await ask('job', { number: j.number }); S.files = { number: j.number, files: r?.files || [] }; margin() }
    if (has('packs')) S.shelf = await ask('packs') || []
    if (has('settings')) S.settings = await ask('settings')
    if (has('bench')) renewBench(true)
    if (!names) fitting()
    if (shown && (!shown.v.names || has(...shown.v.names))) renew()
  } catch (e) { if (e.code !== 'gone' && e.code !== 'out') wrong(e) }
})
setInterval(() => { if (S.project?.looking && !S.copy && !document.hidden && link.state === 'on' && !S.unfetched && !S.project.problem) act('fetch').catch(() => { S.unfetched = true }) }, 3e5) // when it has failed, only somebody who presses the button tries again
begin()
