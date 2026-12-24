// The workbench beside the picture, for the page that somebody is at.
import { bench } from './workbench/bench.js'
import { S, P, can, pageOf, lineOf, show, lightOn, margin, press, say, wrong, partName, PAID } from './window.js'
import { ask, act, picture } from './api.js'
import { h, sha, dollars, minutes, on } from './help.js'
import { openEdit } from './edit.js'

let now = null // { page, b, box, view, thing }

const seen = p => p && { ...p, picture: p.picture ? picture(p.picture) || undefined : undefined }
function ready(v) { // the pictures under the address that the browser can load
  return { ...v, rounds: (v.rounds || []).map(r => ({ ...r, things: (r.things || []).map(t => ({ ...t, now: seen(t.now), sheets: (t.sheets || []).map(seen) })) })) }
}
export function openBench(side, page, thing) {
  if (now?.page === page && side.firstChild) return
  closeBench(side)
  const me = now = { page, box: h('div.bench'), foot: h('div.benchfoot'), thing }
  side.replaceChildren(h('header', h('h2', pageOf(page).title + ', held to the light'), h('button.x', { 'aria-label': 'Put the light out', press: () => lightOn(false) }, '×')), me.box, me.foot)
  renewBench(true)
}
function lit(lines) {
  now.lit = !!lines?.length
  P?.show(lines?.length ? lines.map(line => ({ page: now.page, line })) : [])
}
export function closeBench(side) { if (!now) return; if (now.lit) P?.show(); now = null; side.replaceChildren() }
export function showOnBench(thing) { if (now) { now.thing = thing; if (now.b) now.b.show(thing) } }
export async function renewBench(force) {
  const me = now; if (!me) return
  const text = pageOf(me.page)?.text
  if (!force && me.text === text) return
  me.text = text
  let v; try { v = await ask('bench', { page: me.page }) } catch (e) { if (now === me && !me.b) me.box.replaceChildren(h('p.pad', e.message)); return }
  if (now !== me) return
  const r = v?.rounds?.at(-1)
  if (!r?.things?.length) { me.b = null; return nobody(me) }
  me.view = v
  if (me.b) me.b.update(ready(v))
  else {
    me.box.replaceChildren(); me.b = bench(me.box, ready(v), { touched: t => { if (now === me) lit(t.lines) }, ...(can() && { chosen: c => chosen(me, c) }) })
    if (me.thing) me.b.show(me.thing)
  }
  const h0 = r.pages?.[me.page], old = h0 && text != null && h0 !== await sha(text)
  if (now !== me) return
  me.foot.replaceChildren(...[h('p', `${r.how === 'made' ? 'They built it' : 'They were asked'} ${on(r.when)}.${old ? ' The words have changed since.' : ''}`), can() && h('button.btn', { press: () => show('offer', { kind: 'light', pages: [me.page] }) }, 'Ask again')].filter(Boolean))
}
async function nobody(me) {
  me.foot.replaceChildren()
  const words = 'Several AIs get only the words of this page and say what they would make of them, and where their answers lie apart, the words leave something out.'
  if (!can()) return me.box.replaceChildren(h('div.pad', h('p.say', 'Nobody has looked at this page yet.')))
  let o = null, bad = null; try { o = await ask('offer', { kind: 'light', pages: [me.page] }) } catch (e) { bad = e }
  if (now !== me) return
  me.box.replaceChildren(h('div.pad', h('p.say', 'Is this page clear?'), h('p', words, o && ` It costs ${dollars(o.dollars)} at most and takes up to ${minutes(o.minutes)}${o.last?.dollars != null ? `, and was ${dollars(o.last.dollars)} last time` : ''}.`), o && PAID(), bad && h('p.bad', bad.message, ' ', typeof bad.next === 'string' ? bad.next : ''),
    o && h('button.btn.main', { press: () => show('offer', { kind: 'light', pages: [me.page] }) }, 'Ask them')))
}
async function chosen(me, { thing, group, sentence, mend }) {
  const t = me.view.rounds.at(-1).things.find(x => x.id === thing) || {}, lines = (t.lines || []).filter(n => lineOf(me.page, n)), page = pageOf(me.page)
  try {
    if (!mend) return openEdit(me.page, { sentence, after: lines, fits: group === 0 })
    if (page.part == null) return say('No part is made from this page, so there is nothing to build again.')
    if (!lines.length) { // the next builder wouldn't know, so the sentence goes onto the page first
      const by = {}; for (const s of t.sheets || []) by[s.group] = (by[s.group] || 0) + 1
      const g = Object.keys(by).sort((a, b) => by[b] - by[a])[0], want = (t.groups || []).find(x => String(x.group) === g)?.sentence || t.sheets?.find(s => String(s.group) === g)?.text || ''
      openEdit(me.page, { sentence: want, after: [] })
      return say('No line speaks of it yet, so the sentence goes onto the page first.', `Then ${partName(page.part)} can be built again.`)
    }
    for (const n of lines) { const l = lineOf(me.page, n); await act('answer', { part: page.part, line: n, text: l.text, mend: true }) }
    S.then = { page: me.page, part: page.part }; S.more = false; margin()
  } catch (e) { wrong(e) }
}
