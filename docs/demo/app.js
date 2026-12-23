// The window: the picture is the book, and this is its margin.
import { picture } from './picture/picture.js'
import { ago, count, day, Day, difference, h, icon, list, markdown, money, plain, svg } from './text.js'

const $ = id => document.getElementById(id), boot = JSON.parse($('boot').textContent), COPY = !!boot.copy
const darkQuery = matchMedia('(prefers-color-scheme: dark)')
const HOME_PAGE = 'https://www.jkershaw.com/canon-research/'
let state = null, copy = null, now = { working: [], running: [] }, p = null, at = { place: '', page: null, reading: false }
let light = false, mode = null, panel = null, open = false, tour = 0, bench = null, benchAt = null, finding = false, made = null, gone = false, benchModule
const own = () => state.mode === 'own', page = id => state.picture.pages.find(g => g.id === id), info = id => state.info[id] || {}, title = id => page(id)?.title || id
const part = n => state.parts.find(q => q.name === n), partOf = id => part(info(id).part), phone = () => innerWidth < 900, low = () => innerHeight <= 520 // as inside a small desktop, or on a phone held sideways

/* ---------- asking the app ---------- */
async function get(what) { const r = await fetch('api/' + what, { cache: 'no-store' }), v = await r.json(); if (v.error) throw Object.assign(new Error(v.error), v.more); return v }
async function act(what, more = {}) {
  const r = await fetch('api/do', { method: 'POST', headers: { 'content-type': 'application/json', 'x-canon-secret': boot.secret }, body: JSON.stringify({ what, ...more }) }), v = await r.json()
  if (v.error) { if (v.more?.secret) location.reload(); throw Object.assign(new Error(v.error), v.more) } return v
}
const address = port => /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? `http://127.0.0.1:${port}/` : location.href.replace(/[#?].*$/, '').replace(new RegExp(`--${location.port || '\\d+'}--`), `--${port}--`).replace(/[^/]*$/, '')
function toast(text, bad, stay) { document.querySelector('.toast')?.remove(); const t = h('div.toast', { role: bad ? 'alert' : 'status' }, h('span', null, text), h('button.x', { onclick: () => t.remove(), 'aria-label': 'Close' }, icon.close())); document.body.append(t); if (!bad && !stay) setTimeout(() => t.remove(), 5000) }
const trying = (f, button) => async (...a) => { if (button) button.disabled = true; try { return await f(...a) } catch (e) { toast(e.message, true) } finally { if (button) button.disabled = false } }
const button = (label, onclick, kind = '', more = {}) => { const b = h('button.b' + (kind ? '.' + kind : ''), { type: 'button', ...more }, label); b.addEventListener('click', trying(onclick, null)); return b }
const link = (label, onclick, more) => { const b = h('button.l', { type: 'button', ...more }, label); b.addEventListener('click', trying(onclick)); return b }

/* ---------- colours and signs ---------- */
// Only the picture knows the colours. For a page that it doesn't have, it is that of the whole.
const colour = id => p?.colour?.(page(id) ? id : state.picture.first) || 'var(--sand)'
const dot = id => h('span.dot', { style: 'background:' + colour(id) })
const SIGNS = {
  not_true: ['Something isn’t true', '--red', [['circle', { cx: 10, cy: 10, r: 8.5, fill: 'currentColor', stroke: 'none' }], ['path', { d: 'M7 7l6 6M13 7l-6 6', stroke: 'var(--paper)', 'stroke-width': 2.2 }]]],
  own: ['Your own, which was there before its description', '--soft', [['path', { d: 'M3 9.500L10 3.500l7 6M5 8.500V16.500h10V8.500' }]]],
  never_built: ['Never built', '--soft', [['circle', { cx: 10, cy: 10, r: 7.5 }]]],
  changed: ['Changed since it was built', '--ink', [['path', { d: 'M4 16l1-4 8.5-8.5 3 3L8 15z' }]]],
  perhaps_changed: ['Perhaps changed, because the page about the whole did', '--soft', [['path', { d: 'M3 11c2.3-4 4.700-4 7 0s4.700 4 7 0' }]]],
  not_checked: ['Built and not checked', '--soft', [['circle', { cx: 10, cy: 10, r: 7.5 }], ['circle', { cx: 10, cy: 10, r: 2.6, fill: 'currentColor', stroke: 'none' }]]],
  to_look_at: ['Something to look at yourself', '--blue', [['rect', { x: 2, y: 2, width: 16, height: 16, rx: 4 }], ['path', { d: 'M7.500 7.700a2.500 2.500 0 1 1 3.600 2.200c-.8.4-1.100.9-1.100 1.600M10 14.300v.1' }]]],
  done: ['Done', '--green', [['circle', { cx: 10, cy: 10, r: 8.5, fill: 'currentColor', stroke: 'none' }], ['path', { d: 'M6 10.300l2.800 2.800L14 7.500', stroke: 'var(--paper)', 'stroke-width': 2.200 }]]],
  unknown: ['Nobody knows', '--soft', [['path', { d: 'M6 10h8' }]]],
}
const sign = s => { if (!SIGNS[s]) return null; const e = svg(18, SIGNS[s][2], SIGNS[s][0]); e.style.color = `var(${SIGNS[s][1]})`; return e }
function badge(kids, size = 30) { const n = Math.min(kids.length, 6), c = [['circle', { cx: 10, cy: 10, r: 9.2, fill: 'var(--paper)', 'stroke-width': 1.1 }]]; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 - Math.PI / 2; c.push(['circle', { cx: 10 + 5.3 * Math.cos(a), cy: 10 + 5.3 * Math.sin(a), r: n > 4 ? 2 : 2.4, fill: kids[i], stroke: 'none' }]) } return svg(size, c) }
const badgeOf = e => badge(Array(Math.min(3, e.colours || 0)).fill('var(--soft)')) // the picture here doesn't know the colours of another project

/* ---------- starting ---------- */
async function start() {
  document.body.classList.toggle('phone', phone()); document.body.classList.toggle('wide', !phone())
  if (COPY) { try { copy = await (await fetch('project.json', { cache: 'no-store' })).json(); state = copy.state } catch { $('full').hidden = false; $('full').append(h('div.simple', null, h('p.said', null, 'This copy can’t be shown.'), h('p', null, 'It has to be opened through a web server, because a browser doesn’t load its information from a file. In its folder, type: npx http-server'))); return } } else { state = await get('state'); beat() }
  show()
}
function show() {
  if (state.status !== 'ok') return beginning()
  $('full').hidden = true; $('full').replaceChildren(); document.title = state.name
  at = { place: '', page: state.picture.first, reading: state.picture.pages.length === 1 }
  p = picture($('picture'), state.picture, { buttons, press, moved }); render()
  if (place()) p.go(place())
  if (!COPY && page(at.page)) for (const id of Object.keys(state.drafts)) if (state.drafts[id]) { drafted = id; break }
  render()
}
const kidsOf = id => state.picture.pages.filter(g => g.parent === id)
const place = () => { try { return decodeURIComponent(location.hash.slice(1)) } catch { return '' } }
const hash = to => to ? '#' + encodeURI(to).replace(/#/g, '%23') : location.pathname + location.search
let drafted = null
function moved(to) {
  const only = to.page === at.page && to.reading && at.reading
  if (place() !== to.place) history[only ? 'replaceState' : 'pushState']({ panel: null }, '', hash(to.place))
  if (tour && to.place !== tourAt && to.page !== tourPage) tour = 0
  if (mode && mode.kind !== 'edit' && mode.kind !== 'start' && !(mode.kind === 'counts' && to.page === state.picture.first)) mode = null
  at = to; if (!only) open = false
  const n = Number((/:(\d+)/.exec(to.place) || [])[1]); if (bench && benchAt === to.page) bench.show(n ? { line: n } : undefined)
  if (light) benchFor()
  render()
}
addEventListener('popstate', () => { closePanel(true); if (p && place() !== at.place) p.go(place()) })
const go = to => { closePanel(); stopFinding(); if (!p) return; const id = to.replace(/:\d+$/, ''); $('margin').style.setProperty('--part', colour(id)); p.go(to) }
let width = innerWidth, wasLow = low()
addEventListener('resize', () => { if (innerWidth === width && low() === wasLow) return; width = innerWidth; wasLow = low(); document.body.classList.toggle('phone', phone()); document.body.classList.toggle('wide', !phone()); if (state?.status === 'ok') render() })
// The keys of a phone cover the bottom of the window. The strip stays above them.
const keys = () => document.documentElement.style.setProperty('--keys', Math.max(0, Math.round(innerHeight - visualViewport.height - visualViewport.offsetTop)) + 'px')
if (window.visualViewport) { visualViewport.addEventListener('resize', keys); visualViewport.addEventListener('scroll', keys) }
darkQuery.addEventListener('change', () => setTimeout(() => { if (state?.status !== 'ok') return; render(); if (panel && !panel.still) drawPanel() })) // after the picture has changed its colours
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (panel) closePanel(); else if (finding) stopFinding(); else if (mode && mode.kind !== 'edit') { mode = null; render() } else if (light && bench) lit(false) }
  if ((e.key === 's' || e.key === 'S') && (e.ctrlKey || e.metaKey) && mode?.kind === 'edit') { e.preventDefault(); save() }
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && state?.status === 'ok') { e.preventDefault(); find() }
})

/* ---------- noticing what others do ---------- */
let mark = null
async function beat() {
  try {
    const n = await get('now?window=' + (document.hidden ? 0 : 1)); if (gone) { gone = false; mark = null }
    if (n.boot !== boot.boot) return location.reload()
    const work = JSON.stringify([n.working, n.running]) !== JSON.stringify([now.working, now.running]); now = n
    if (n.mark !== mark) { const first = mark === null; mark = n.mark; if (!first || state.status !== 'ok') await fresh() } else if (work || n.working.length) { renderWork() }
  } catch (e) { if (!gone && e instanceof TypeError) { gone = true; if (state?.status === 'ok') render() } else if (!(e instanceof TypeError)) toast(e.message, true) }
  setTimeout(beat, gone ? 2000 : 1000)
}
async function fresh() {
  const was = state; state = await get('state')
  if (state.status !== 'ok' || was.status !== 'ok') { if (state.status === 'ok') show(); else if (state.status !== was.status || state.status === 'home') beginning(); return }
  document.title = state.name
  if (JSON.stringify(was.picture) !== JSON.stringify(state.picture)) p.update(state.picture)
  if (mode?.kind === 'made' && mode.address && !state.running.some(x => x.part === mode.part)) mode = null
  if (!page(at.page)) at = { place: '', page: state.picture.first, reading: false }
  if (bench && benchAt) bench.update(benchView(benchAt)); else if (light) benchFor()
  render(); if (panel && !panel.still) drawPanel(); if (finding) hits()
}

/* ---------- the picture's buttons ---------- */
// Whether it is the words or the software: what can be done about a line that isn't true, or that nobody could tell.
function answers(q, r) {
  if (!own() || !q || !r || r.accepted || (r.answer !== false && r.answer !== null)) return null
  const no = r.answer === false
  return [[no ? 'The words are right.' : 'The software is wrong.', q.whole ? { label: 'Build a part again', act: () => begin('build', null) } : { label: `Build ${q.name} again`, act: () => begin('build', [q.name]) }], [no ? 'The software is right.' : 'The words are vague.', { label: 'Change the line', act: () => edit(r.page, { row: page(r.page).lines.find(l => l.number === r.number)?.row, saw: no ? r.saw : null }) }], ['It’s fine like this.', { label: 'Accept it', act: () => { mode = { kind: 'accept', part: q.name, line: r.number, text: r.line, saw: r.saw }; open = true; closePanel(); stopFinding(); render(); $('margin').querySelector('textarea')?.focus() } }]]
}
const answersAt = (id, line) => { const q = partOf(id); return (answers(q, q?.lines.find(x => x.page === id && x.number === line)) || []).map(c => c[1]) }
function buttons(id, line) {
  if (!own()) return []
  if (line !== undefined) return answersAt(id, line).map(o => o.label)
  return ['Edit', ...info(id).broken?.slice(0, 2).map(b => b.pack ? `Copy the pack ${b.text}` : `Write “${b.text}”`) || []]
}
function press(word, id, line) {
  if (line !== undefined) return trying(() => answersAt(id, line).find(o => o.label === word)?.act())()
  if (word === 'Edit') return edit(id)
  const b = info(id).broken?.find(b => word === (b.pack ? `Copy the pack ${b.text}` : `Write “${b.text}”`)); if (b) broken(b)
}
const broken = trying(b => b.pack ? act('copy_pack', { pack: b.pack }).then(() => toast(`${b.text} is in canon/packs/ now.`)) : edit(b.to, { text: `# ${b.text}\n\n` }))

/* ---------- the margin ---------- */
const below = id => { const out = new Set([id]); for (let n = 0; n !== out.size;) { n = out.size; for (const g of state.picture.pages) if (out.has(g.parent)) out.add(g.id) } return out }
const lineAt = () => { const n = Number((/:(\d+)/.exec(at.place) || [])[1]); if (!n || !at.reading) return null; const g = page(at.page), l = g?.lines.find(l => l.number === n), q = partOf(at.page); return l ? { ...l, part: q, real: q?.lines.find(x => x.number === n && x.page === at.page) } : null }
function step(s = state.next) { // the button of the next step
  if (!s || !s.button || COPY) return null
  return { label: s.button, act: () => ({
    failed: () => show_panel({ kind: 'job', number: s.number }), not_true: () => go(`${s.page}:${s.line}`), to_look_at: () => go(`${s.page}:${s.line}`), new: () => go(s.page), build: () => begin('build', [s.part]), check: () => begin('check', [s.part]), perhaps: () => go(s.page), loose: () => { lit(true, s.page) }, done: () => openMade(s.part),
  })[s.what]?.() }
}
function news(id) { const n = state.news, i = n.order.indexOf(id); if (i < 0) return null; const l = n.lines.find(x => x.page === id); return { text: n.pages.includes(id) ? `This page is new since ${day(n.since)}.` : `${count(l.count, 'line here is', 'lines here are')} new since ${day(n.since)}.`, next: n.order[(i + 1) % n.order.length] !== id ? n.order[(i + 1) % n.order.length] : null } }
const atWhole = () => at.place === '' || (at.page === state.picture.first && !at.reading)
function here() { // what is said about what is in view: { say, more, one, others }
  const whole = atWhole() && !(state.picture.pages.length === 1 && light), id = at.page, q = partOf(id), l = lineAt(), out = { say: '', more: [], one: null, others: [] }, may = own()
  if (gone) return { say: 'The app isn’t running any more.', more: [h('p', null, 'Type ', h('code', null, state.address ? `canon --in ${state.address}` : 'canon'), `${state.address ? '' : ` in the folder ${state.folder}`} to go on. This window comes back by itself.`)], one: null, others: [] }
  if (mode) return MODES[mode.kind]()
  if (tour) return touring()
  if (light) return inLight(whole ? null : id)
  if (l) return aboutLine(l)
  if (whole) {
    const s = state.next, mine_ = s.what === 'build' && part(s.part)?.beside; out.say = s.text; out.one = step(s)
    if (COPY) { if (!localStorage.getItem('canon-shown')) out.one = { label: 'Show me how it works', act: () => { tour = 1; localStorage.setItem('canon-shown', '1'); stop(1) } } }
    out.say = COPY && ['build', 'check', 'done', 'failed', 'look', 'perhaps'].includes(s.what) ? standing() : s.text.replace(/ (Look at|Look around|Read|Say what|Build\b|Check it|Have).*$/, '')
    if (mine_) yourOwn(out, s.part)
    if (state.mode === 'look') { out.say = state.about.replace(/\/(?=\w)/g, '/\u200b'); if (s.what !== 'look') out.more.push(h('p', null, s.text)); out.more.push(h('p', null, 'You can read all of it, and nothing in it can be changed here. To work in it, get a folder of your own. Type this in a terminal:'), h('code.code', null, cloning())) }
    if (state.picture.pages.length > 1 && !phone()) out.more.push(h('p.small', null, 'Or press a circle and look around.'))
    if (s.what === 'new' && !COPY) out.others.push({ label: 'Seen', act: () => act('seen') })
    if (may) partButtons(out, state.parts.find(x => x.first), true)
    fromBuilder(out, state.parts.find(x => x.first))
    if (may) nowhere(out, state.picture.first)
    return out
  }
  const nw = news(id), under = below(id), lines = q ? q.lines.filter(x => under.has(x.page) && !x.accepted) : [], bad = lines.filter(x => x.answer === false), dunno = lines.filter(x => x.answer === null), open_ = lines.filter(x => x.answer === undefined), name = q?.name, touched = q?.touched?.some(x => under.has(x))
  if (nw) { out.say = nw.text; out.one = nw.next ? { label: 'Go to the next one', act: () => go(nw.next) } : may || state.mode === 'look' ? { label: 'Seen', act: () => act('seen') } : null; if (nw.next && !COPY) out.others.push({ label: 'Seen, all of them', act: () => act('seen') }); if (q && may) partButtons(out, q); fromBuilder(out, q); return out }
  if (info(id).pack) { const k = state.packs.find(k => k.name === info(id).pack); out.say = 'This is a pack. Many projects can use it.'; if (k?.parts.length) out.more.push(h('p', null, `It is used in ${list(k.parts)}.`)); if (k && may) { out.others.push({ label: 'Where it is used', act: () => show_panel({ kind: 'pack', name: k.name }) }); if (k.again) out.more.push(h('p.small', null, `After a change to it, ${count(k.again, 'part has', 'parts have').toLowerCase()} to be built again.`)) } }
  else if (!q) out.say = 'No part is made from this page. Only its words can be looked at.'
  else if (!q.built && q.beside) { yourOwn(out, name); if (may && !q.whole) out.one = { label: `Build a second ${name}`, act: () => begin('build', [name]) } }
  else if (!q.built) { out.say = state.mode === 'look' && q.state === 'unknown' ? `This is a page of ${state.name}, which is only for looking.` : q.whole ? 'None of the parts was built yet.' : `${name} was never built.`; if (may && !q.whole) out.one = { label: `Build ${name}`, act: () => begin('build', [name]) } }
  else if (bad.length) { out.say = `${count(bad.length, 'line here isn’t', 'lines here aren’t')} true.`; out.one = { label: bad.length > 1 ? 'Look at the first one' : 'Look at it', act: () => go(`${bad[0].page}:${bad[0].number}`) } }
  else if (q.state === 'changed' && (touched || id === q.page)) { out.say = `${q.changed || q.why.replace(/ since this was built\.$/, '')} since ${name} was built.`; if (may) out.one = { label: `Build ${name} again`, act: () => begin('build', [name]) } }
  else if (q.state === 'perhaps_changed' && id === q.page) { out.say = q.why; if (may) out.one = { label: `Build ${name} again`, act: () => begin('build', [name]) } }
  else if (open_.length) { out.say = open_.length === lines.length ? q.old && q.untried === q.lines.length ? `${name} is there already, and nobody has tried it yet.` : 'Nobody has tried these lines yet.' : `Nobody has tried ${open_.length === 1 ? 'one line' : open_.length + ' lines'} here yet.`; if (may) out.one = { label: `Check ${name}`, act: () => begin('check', [name]) } }
  else if (dunno.length) { out.say = `Nobody could tell whether ${dunno.length === 1 ? 'one line here is' : dunno.length + ' lines here are'} true. Look yourself.`; out.one = { label: 'Look at it', act: () => go(`${dunno[0].page}:${dunno[0].number}`) } }
  else out.say = q.lines.some(x => under.has(x.page) && x.accepted) ? 'Every line here is true or was accepted.' : 'Every line here is true.'
  if (out.one && now.working.some(j => j.part === name) && /^(Build|Check)/.test(out.one.label)) { out.one = null; out.more.push(h('p', null, 'It is being worked on just now.')) }
  if (q && q.page === id && q.state === 'changed' && bad.length) out.more.push(h('p', null, `${q.changed || 'Something has changed'} since it was built.`))
  if (may) nowhere(out, id)
  if (!out.one) { const s = step(); if (s && state.next.what !== 'done') { out.more.push(h('p', null, 'Next: ' + state.next.text)); out.one = { ...s, label: phone() && !open ? 'Next step' : s.label } } else if (s && q?.built && !q.whole) out.one = { label: `Open ${name}`, act: () => openMade(name) } }
  if (q && may) partButtons(out, q)
  fromBuilder(out, q)
  return out
}
function yourOwn(out, name) { // software that was there before its description
  out.say = `Your own ${name} stays as it is.`; out.more.push(h('p', null, 'Building makes a second one beside it, from these pages alone, so that you can see whether they say everything.'))
  if (!COPY) out.others.push({ label: 'How to go on from there', act: () => show_panel({ kind: 'existing' }) })
}
function nowhere(out, id) { const l = info(id).broken || [], b = l[0]; if (!b) return; out.more.push(h('p', null, b.pack ? `${b.text} is a pack on your shelf, and isn’t in this folder yet.` : `“${b.text}” leads to a page that isn’t written yet.`)); for (const x of l.slice(0, 2)) out.others.push({ label: x.pack ? `Copy the pack ${x.text}` : `Write “${x.text}”`, act: () => broken(x) }) }
function standing() { const bad = state.parts.reduce((t, q) => t + q.not_true, 0), all = state.parts.reduce((t, q) => t + q.lines.length, 0), yes_ = state.parts.reduce((t, q) => t + q.true + q.accepted, 0); return state.parts.some(q => q.beside) ? 'This is the description of software that was there before it.' : !state.parts.some(q => q.built) ? 'This is the description of software that isn’t built yet.' : bad ? `${count(bad, 'line isn’t', 'lines aren’t')} true.` : yes_ === all ? 'Everything here is true.' : state.parts.some(q => q.old) ? 'Not every line was tried yet.' : 'It was built from these pages, and not every line was tried yet.' }
function partButtons(out, q, whole) { // Build and Check stand where somebody is in a part, and name it
  if (!q) return
  const has = l => out.one?.label.startsWith(l) || out.others.some(o => o.label.startsWith(l)), names = state.parts.filter(x => !x.whole)
  if (whole && names.length === 1) { q = names[0]; whole = false }
  const busy = k => now.working.some(j => j.kind === k && (q.whole || j.part === q.name))
  if (!has('Build') && !busy('build')) out.others.push({ label: `Build ${q.beside && !q.whole ? 'a second ' : ''}${q.name}${q.built && !q.whole ? ' again' : ''}`, act: () => begin('build', q.whole ? null : [q.name]) })
  if (q.built && !has('Check') && !busy('check')) out.others.push({ label: `Check ${q.name}`, act: () => begin('check', q.whole ? null : [q.name]) })
  const o = whole ? names.filter(x => x.built && x.start !== '') : [q]
  if (!q.whole && q.built && q.start !== '' && !has('Open')) out.others.push({ label: `Open ${q.name}`, act: () => openMade(q.name) }); else if (q.whole && o.length) out.others.push({ label: o.length === 1 ? `Open ${o[0].name}` : 'Open', act: () => o.length === 1 ? openMade(o[0].name) : show_panel({ kind: 'menu' }) })
  if (!q.whole && !whole && q.built && q.untried === q.lines.length && q.builds.filter(j => j.state === 'done').length > 1) { const near = names.filter(x => x !== q && x.built && (x.leads.includes(q.name) || q.leads.includes(x.name))).map(x => x.name); if (near.length) { out.more.push(h('p', null, `${q.name} was built again, so something in ${list(near)} may have stopped working.`)); out.others.push({ label: `Check ${list(near)} too`, act: () => begin('check', near, true) }) } }
}
function fromBuilder(out, q) { // what the builder wrote down, and the packs that it chose
  const real = state.parts.filter(x => !x.whole); if (q?.whole && real.length === 1) q = real[0]
  if (!q || q.whole) return
  const l = own() ? q.packs.filter(byItself) : [], to = q.untried === q.lines.length ? out.more : out.after = [] // new, or below the buttons once it was tried
  if (l.length) to.push(h('div.stack', null, h('p', null, `Made with ${list(q.packs.map(k => k.title))}. The builder chose ${l.length === q.packs.length ? (l.length > 1 ? 'them' : 'it') : list(l.map(k => k.title))} by itself.`), l.map(k => packRow(q, k))))
  if (q.notes) to.push(h('div.notes', { tabIndex: 0, role: 'region', 'aria-label': 'What the builder wrote down' }, h('b', null, 'What the builder wrote down'), markdown(q.notes.replace(/^\s*(Start|Packs):.*\n?/gim, ''))))
}
function aboutLine(l) {
  const r = l.real, q = l.part, may = own(), out = { say: '', more: [], one: null, others: [], choices: null }
  if (!q || !r) { out.say = 'No part is made from this page, so nobody tries this line.'; if (may) out.others.push({ label: 'Change the line', act: () => edit(at.page, { row: l.row }) }); return out }
  const saw = (cls = '') => r.saw && out.more.push(h('p.saw' + cls, null, r.saw)), tried = state.jobs.find(j => j.number === r.check), when = () => tried?.ended && out.more.push(h('p.small.soft', null, `Tried ${/^\d/.test(day(tried.ended)) ? 'on ' : /day$/.test(day(tried.ended)) && !/^(to|yester)day/.test(day(tried.ended)) ? 'on ' : ''}${day(tried.ended)}.`))
  if (r.accepted) { out.say = 'This line was accepted as it is.'; out.more.push(h('p', null, r.accepted)); if (r.saw) out.more.push(h('p.saw', null, r.saw)); when() }
  else if (r.answer === true) { out.say = 'This line is true.'; saw(); when() }
  else if (r.answer === undefined) { out.say = q.built ? 'Nobody has tried this line yet.' : q.state === 'unknown' ? 'Nobody knows here whether this line is true.' : q.beside ? 'Nobody has tried this line.' : 'Nothing was built from this line yet.'; if (q.beside) out.more.push(h('p', null, `It can be tried with a second ${q.name}, built from these pages.`)); if (r.before) out.more.push(h('p', null, `Before it was built again, it ${r.before.answer === true ? 'was true' : r.before.answer === false ? 'wasn’t true' : 'was one that nobody could tell'}.${r.before.saw ? ` What was seen then: ${r.before.saw}` : ''}`)); if (may) { if (q.built) out.one = { label: `Check ${q.name}`, act: () => begin('check', [q.name]) }; else if (!q.whole) out.one = { label: `Build ${q.beside ? 'a second ' : ''}${q.name}`, act: () => begin('build', [q.name]) } } }
  else {
    out.say = r.answer === false ? 'This line isn’t true. Is it the words or the software?' : 'Nobody could tell whether this is true. Look yourself.'; saw(r.answer === false ? '.no' : ''); when()
    out.choices = answers(q, r)
    const all = state.parts.flatMap(x => x.lines.filter(y => !y.accepted && y.answer === r.answer).map(y => `${y.page}:${y.number}`)), i = all.indexOf(`${r.page}:${r.number}`); if (all.length > 1) out.others.push({ label: `Go to the next one`, link: true, act: () => go(all[(i + 1) % all.length]) })
  }
  if (may && !out.choices) out.others.push({ label: 'Change the line', act: () => edit(at.page, { row: l.row }) })
  return out
}
const MODES = {
  counts: () => ({ say: 'From now on the pages in canon/ are the ones that count.', more: [h('p', null, 'The old ones stay where they are, and the app doesn’t read them any more. Change a page here, or in canon/.')], one: { label: 'Go on', act: () => { mode = null; open = false; render() } }, others: [] }),
  accept() {
    const t = h('textarea', { rows: 3, value: mode.why || '', oninput: e => { mode.why = e.target.value }, required: true })
    return { say: 'Why is it fine like this?', more: [mode.saw ? h('p.saw', null, mode.saw) : null, h('label.field', null, 'Others read this later.', t)], one: { label: 'Accept it', act: async () => { if (!t.value.trim()) { t.focus(); return toast('Say why first, in a few words.', true) } await act('accept', { part: mode.part, line: mode.line, why: t.value }); mode = null; open = false; await fresh() } }, others: [{ label: 'Leave it', act: () => { mode = null; render() } }] }
  },
  edit() {
    const more = []; if (mode.note) more.push(h('p', null, mode.note)); if (mode.conflict) more.push(h('p', { role: 'alert' }, mode.conflict)); if (mode.again) more.push(h('p.small', null, `This pack is used in ${list(mode.again)}. After a change, ${mode.again.length === 1 ? 'that part has' : 'these parts have'} to be built again.`))
    const from = mode.saw; if (from) more.push(h('p.saw.no', null, from))
    return { say: mode.base === null ? `You are writing ${mode.name}.` : `You are changing ${mode.name}.`, more, one: { label: 'Save', act: save }, others: [{ label: 'Leave it for later', act: () => leave() }, { label: 'Throw my changes away', link: true, act: async () => { await act('draft', { page: mode.page, text: null }); delete state.drafts[mode.page]; if (drafted === mode.page) drafted = null; mode.dirty = false; leave() } }] }
  },
  start: () => starting(),
  made() { return { say: mode.address ? mode.another ? `${mode.part} opens in another window.` : `${mode.part} is open.` : mode.ask ? `May this command start ${mode.part}?` : mode.problem ? `${mode.part} didn’t start.` : `${mode.part} was started. It has no address.`, more: mode.ask ? [h('code.code', null, mode.ask), h('p', null, 'The builder has named it, and an AI wrote it. It runs on this computer, in the folder of what was made.')] : [mode.address ? h('p', null, h('a', { href: mode.address, target: '_blank', rel: 'noopener' }, mode.address)) : null, mode.problem ? h('p', null, mode.problem) : null, mode.said ? h('code.code', null, mode.said.slice(-1200)) : null], one: mode.ask ? { label: 'Start it', act: () => openMade(mode.part, true) } : mode.address ? { label: 'Go there', act: () => window.open(mode.address, '_blank') } : null, others: [...(mode.address ? [{ label: 'End it', act: async () => { await act('quit', { part: mode.part }); mode = null; render() } }] : []), { label: mode.ask ? 'Leave it' : 'Back', act: () => { mode = null; render() } }] } },
}
async function openMade(name, trust) {
  const another = state.git === 'no' && !now.running.some(x => x === name) // in WebContainers whatever shows this window opens one for every new address
  const w = !another && (trust || part(name)?.start?.match(/\.html?$/i)) ? window.open('', '_blank') : null
  try { const r = await act('made', { part: name, trust }); mode = { kind: 'made', ...r, address: r.port ? address(r.port) : null, another }; if (w) { if (mode.address) w.location = mode.address; else w.close() } } catch (e) { w?.close(); throw e } finally { open = true; render() }
}

function crumbs(id) { const out = []; for (let q = page(id); q; q = page(q.parent)) out.unshift(q); return out.slice(1) }
// The picture ends where the strip begins. Only what somebody has opened on a tall phone slides over it.
let wasRow = null
function strip() {
  const m = $('margin'); if (!phone() || state?.status !== 'ok' || (m.classList.contains('up') && !low() && mode?.kind !== 'edit')) return
  if (m.offsetHeight !== wasRow) { wasRow = m.offsetHeight; document.documentElement.style.setProperty('--strip', wasRow + 'px') }
}
new ResizeObserver(strip).observe($('margin'))
function render() {
  if (!state || state.status !== 'ok') return
  const m = $('margin'), focused = document.activeElement && m.contains(document.activeElement) ? document.activeElement.textContent : null, keep = m.querySelector('textarea,input') && document.activeElement?.matches('#margin textarea,#margin input')
  if (keep && mode && (mode.kind === 'accept' || mode.kind === 'start') && m.dataset.mode === mode.kind) return renderWork()
  const v = here(), id = at.page, edits = mode?.kind === 'edit'
  m.style.setProperty('--part', colour(edits ? mode.page : atWhole() ? state.picture.first : id)); m.dataset.mode = mode?.kind || ''
  const project = h('button.project', { onclick: () => panel?.kind === 'menu' ? closePanel() : show_panel({ kind: 'menu' }), 'aria-expanded': String(!!panel), title: 'Everything else about this project' }, badge(kidsOf(state.picture.first).map(k => colour(k.id))), h('span', null, state.name), panel ? icon.up() : icon.down())
  const back = () => h('button.back', { 'aria-label': 'Back', title: 'Back', onclick: () => { if (mode?.kind === 'edit') leave(); else if (mode) { mode = null; render() } else if (light && at.place === '') lit(false); else p.back() } }, icon.back())
  const trail = crumbs(edits ? mode.page : id), way = (at.place !== '' || mode) ? h('div.way', null, back(), h('nav', { 'aria-label': 'Where you are' }, trail.length ? trail.map((g, i) => [i ? ' › ' : '', i < trail.length - 1 ? h('button', { onclick: () => go(g.id) }, g.title) : h('b', null, g.title)]) : h('b', null, state.name))) : null
  const act_ = (o, kind) => o.link ? link(o.label, o.act) : button(o.label, o.act, kind)
  const others = l => h('div.stack', null, h('div.pack', null, l.filter(o => !o.link).map(o => act_(o))), l.filter(o => o.link).map(o => act_(o)))
  const two = h('div.two', null, button('Find', () => finding ? stopFinding() : find(), '', { 'aria-expanded': String(finding) }), button('Is it clear?', () => lit(!light), '', { 'aria-pressed': String(light) }))
  const about = COPY ? h('p.copyline', null, `${phone() ? 'A' : 'This is a'} copy to look at, from ${new Date(copy.when).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. `, h('a', { href: HOME_PAGE, target: '_blank', rel: 'noopener' }, 'Get Canon')) : null
  const draft = !COPY && !edits ? Object.keys(state.drafts).filter(d => state.drafts[d]) : []
  const waits = draft.length ? h('p.small', null, `Your change to ${title(draft[0])} isn’t saved yet. `, link('Go on with it', () => edit(draft[0]))) : null
  const choices = v.choices?.map(([say, o], i) => h('div.choice', null, h('span', null, say), button(o.label, o.act, i ? '' : 'ink')))
  const trouble = state.mode === 'look' ? h('p.small', null, state.trouble || state.shipped ? (state.shipped ? 'These are the pages that came with the app. ' : 'This is as it was fetched the last time. ') + (state.trouble ? state.trouble + ' ' : '') : state.fetched ? `Fetched ${ago(state.fetched) === 'just now' ? 'just now' : ago(state.fetched) + ' ago'}. ` : '', link('Fetch the newest', async () => { toast('Fetching …'); await act('fetch'); toast('This is the newest.') }), atWhole() ? null : [' This project is only for looking. ', link('How to work in it', () => show_panel({ kind: 'work_in' }))]) : null
  const small = phone() && !open && (mode ? edits : at.reading || low())
  if (phone()) {
    const one = v.choices ? { label: 'What now?', act: () => { open = true; render() } } : v.one
    m.replaceChildren(...(small ? [h('div.one', null, at.place !== '' || light ? back() : h('span', { style: 'width:12px' }), h('button.tell', { onclick: () => { open = true; render() }, 'aria-expanded': 'false' }, h('span', { 'aria-live': 'polite', style: state.mode === 'look' && atWhole() ? '-webkit-line-clamp:3' : null }, v.say, h('small', { id: 'working' })), icon.up()), one ? button(one.label, one.act, 'ink') : null), about]
      : [low() && mode ? null : h('div.bar', null, project, two), way, h('p.said', { 'aria-live': 'polite', onclick: () => { if (at.reading || edits || low() && !mode) { open = false; render() } } }, v.say), h('div.stack', null, v.more), choices ? h('div.stack', null, choices) : null, v.one ? button(v.one.label, v.one.act, 'ink') : null, v.others.length ? others(v.others) : null, v.after?.length ? h('div.stack', null, v.after) : null, waits, trouble, h('div', { id: 'work' }), about]).filter(Boolean))
    m.classList.toggle('up', open || !!mode)
    strip()
  } else {
    m.replaceChildren(...[project, way || h('div.top-space'), h('p.said', { 'aria-live': 'polite' }, v.say), v.more.length ? h('div.stack', null, v.more) : null, v.one ? button(v.one.label, v.one.act, 'ink') : null, choices ? h('div.stack.far', null, choices) : null, v.others.length ? others(v.others) : null, v.after?.length ? h('div.stack', null, v.after) : null, h('div.grow'), waits, trouble, h('div', { id: 'work' }), about, mode ? null : two].filter(Boolean))
  }
  document.body.classList.toggle('lighted', light && !!benchAt)
  renderWork()
  if (focused) [...m.querySelectorAll('button')].find(b => b.textContent === focused)?.focus({ preventScroll: true })
}
const DOES = { build: 'Building', check: 'Checking', light: 'Asking about', explain: 'Explaining' }
function renderWork() { // work that is going on can be seen from everywhere
  if ($('working')) { const j = now.working.find(j => j.state === 'running') || now.working[0]; $('working').textContent = j ? `${DOES[j.kind]} ${j.part || title(j.pages?.[0]) || state.name}, ${ago(j.started)}` : ''; $('working').hidden = !j; $('working').parentElement.classList.toggle('busy', !!j) }
  const w = $('work'); if (!w || COPY) return
  w.replaceChildren(...now.working.map(j => h('div.work', { style: 'margin-bottom:8px' },
    h('b', null, `${DOES[j.kind]} ${j.part || (j.pages ? list(j.pages.slice(0, 2).map(title)) + (j.pages.length > 2 ? ' and more' : '') : state.name)}`),
    j.state === 'waiting' ? h('span', null, 'It waits until there is room.') : h('span', null, `${ago(j.started) === 'just now' ? 'Just begun.' : ago(j.started) + ' so far.'}${j.kind === 'check' && j.lines ? ` ${j.answered || 0} of ${j.lines} lines tried.` : ''}${j.files ? ` ${j.files} ${j.files === 1 ? 'file' : 'files'}, the last one ${ago(j.last)}${ago(j.last) === 'just now' ? '' : ' ago'}.` : ' No files yet.'}`),
    j.names?.length ? h('span.soft', { style: 'overflow-wrap:anywhere' }, j.names.slice(0, 3).join(', ')) : null,
    j.spent ? h('span', null, `${money(j.spent)} so far, as the AI reports it. With a subscription it isn’t charged.`) : null,
    h('div.row', null, button('Stop', async () => { await act('stop', { numbers: [j.number] }); toast('Stopped. What there is so far is kept.') })))))
}

/* ---------- is it clear? ---------- */
function lit(on, id) {
  light = on; p.light?.(on); open = false
  if (on) { if (id) go(id); else benchFor() } else { closeBench(); p.show() }
  render()
}
const looked = id => state.lights.find(l => l.page === id), loosest = () => [...state.lights].filter(l => l.loose > 0 || l.red > 0).sort((a, b) => b.loose - a.loose || (b.red || 0) - (a.red || 0))
function inLight(id) {
  if (id !== benchAt) queueMicrotask(benchFor)
  const l = id && looked(id), all = loosest(), i = all.findIndex(x => x.page === id), next = all.filter(x => x.page !== id)[i < 0 ? 0 : i % Math.max(1, all.length - 1)], out = { say: '', more: [], one: null, others: [] }, to = next && { label: 'Go to the next loose page', act: () => go(next.page) }
  if (!id) {
    out.say = state.lights.length ? `${count(Math.max(...state.lights.map(x => x.by)), 'AI', 'AIs')} read the words alone, and said what they would make.` : 'Nobody has looked yet how others understand these words.'
    if (state.lights.length) { out.more.push(h('p', null, p.light ? 'Where they understood the same, the lines fall together. Where they part, a sentence is missing.' : 'Where they didn’t understand the same, a sentence is missing.')); if (!p.light && all.length) out.more.push(h('div.stack', null, h('p.small', null, 'The picture can’t show this from far away yet. These are the pages, the loosest first:'), all.slice(0, 8).map(x => link(title(x.page), () => go(x.page))))); if (!all.length) out.more.push(h('p', null, 'All of it is clear.')); out.one = to || null }
    if (own()) { const rest = state.picture.pages.filter(g => !g.id.startsWith('packs/') && (!looked(g.id) || looked(g.id).old)); if (rest.length) out[state.lights.length ? 'others' : 'more'].push(state.lights.length ? { label: `Ask about ${count(rest.length, 'page', 'pages').toLowerCase()} more`, act: () => begin('light', rest.map(g => g.id)) } : h('p', null, 'Press a page, or have others read all of them.')); if (!state.lights.length) out.one = { label: 'Ask others about all pages', act: () => begin('light', rest.map(g => g.id)) } }
  } else if (l) {
    const still = !l.loose && !l.red, unsaid = state.light.find(r => r.number === l.round).things.filter(t => t.page === id && !t.lines.length).length; out.say = still ? unsaid ? `Everybody did the same, but no line says ${unsaid === 1 ? 'one of these things' : unsaid + ' of these things'}.` : 'These words are clear. Everybody understood the same.' : l.loose ? `${count(l.by, 'AI', 'AIs')} read ${title(id)}, and didn’t all understand the same.` : 'Everybody understood the same, and it isn’t what is there.'
    if (still && unsaid) out.more.push(h('p', null, 'That isn’t agreement about the words. The next builder may do it differently.'))
    if (!still) out.more.push(h('p', null, l.loose ? 'Where they part, a sentence is missing. Choose one, or write your own.' : 'Either the words have to say it, or it has to be built again.'))
    if (l.old) out.more.push(h('p.small', null, 'The page has changed since they looked.')); out.one = to || null; if (own()) out.others.push({ label: l.old ? 'Ask again' : 'Ask once more', act: () => begin('light', [id]) })
  } else { out.say = 'Nobody has looked at this page yet.'; if (phone()) out.more.push(h('p', null, ASKS)); if (own() && phone()) out.one = { label: 'Ask others', act: () => begin('light', [id]) }; if (to) out.others.push(to) }
  return out
}
const ASKS = 'About four AIs get only these words and say what they would make of them, so that you see what isn’t said, and it costs cents as a rule and $4 at most. With a subscription it counts towards that, and isn’t charged.'
const closeBench = () => { $('bench').hidden = true; $('bench').replaceChildren(); bench = null; benchAt = null; document.body.classList.remove('lighted') }
function benchView(id) {
  const g = page(id), num = new Map(g.lines.map(l => [l.text, l.number])), pic = x => x && x.picture ? { ...x, picture: 'light/' + x.picture } : x
  return { name: g.title, lines: g.lines.map(l => ({ number: l.number, text: l.text })), rounds: state.light.filter(r => id in r.pages).map(r => ({ ...r, things: r.things.filter(t => t.page === id).map(t => ({ ...t, now: pic(t.now), lines: t.lines.map(x => num.get(x)).filter(Boolean), sheets: t.sheets.map(pic) })) })) }
}
async function benchFor() {
  const id = at.place === '' && state.picture.pages.length > 1 ? null : at.page
  if (!light || !id) { if (bench) p.show(); return closeBench() } if (benchAt === id && (bench || !looked(id))) return
  if (bench) p.show()
  const s = $('bench'); closeBench(); benchAt = id; s.hidden = false; document.body.classList.add('lighted')
  const close = h('button.x', { 'aria-label': 'Put the light out', onclick: () => lit(false) }, icon.close())
  if (!looked(id)) { s.replaceChildren(h('div.none', null, h('p.said', null, 'What would others make of these words?'), h('p', null, ASKS), own() ? button('Ask others', () => begin('light', [id]), phone() ? '' : 'ink') : null), close); return }
  const box = h('div.in'); s.replaceChildren(box, close)
  try { benchModule ||= await import('./workbench/bench.js') } catch (e) { box.append(h('div.none', null, h('p', null, 'The workbench couldn’t be loaded.'))); return }
  if (benchAt !== id || bench) return
  bench = benchModule.bench(box, benchView(id), {
    touched: ({ lines }) => lines?.length ? p.show(lines.map(line => ({ page: id, line }))) : p.show(),
    ...(own() ? { chosen: ({ thing, sentence, mend }) => { const t = state.light.flatMap(r => r.things).filter(t => t.page === id && t.id === thing).at(-1), q = partOf(id); if (mend) { if (!q || q.whole) return toast('No part is made from this page alone. Choose which one to build again.', true); return begin('build', [q.name]) } const g = page(id), after = g.lines.filter(l => t?.lines.includes(l.text)).at(-1); edit(id, { add: sentence, after: after?.row }) } } : {}),
  })
}

/* ---------- building, checking, asking ---------- */
async function begin(kind, names, again) {
  const key = kind === 'light' ? 'pages' : 'parts', work = { kind, ...(names ? { [key]: names } : {}), ...(again ? { again } : {}) }
  mode = { kind: 'start', work, plan: null, agreed: {} }; closePanel(); stopFinding(); open = true; if (kind === 'build' && !names) mode.pick = true
  await replan()
}
async function replan() { const m = mode; try { m.problem = null; m.plan = await act('plan', { work: m.work }) } catch (e) { m.problem = e.message; m.plan = null } if (mode === m) { $('margin').dataset.mode = ''; render() } }
function starting() {
  const { work, plan, agreed } = mode, KIND = { build: 'Build', check: 'Check', light: 'Ask about', explain: 'Explain' }[work.kind], out = { say: '', more: [], one: null, others: [{ label: 'Not now', act: () => { mode = null; open = false; render() } }] }
  if (mode.problem) return { ...out, say: 'That can’t be started.', more: [h('p', null, mode.problem)] }
  if (!plan) return { ...out, say: 'One moment …' }
  const names = plan.items.map(i => i.part || (i.pages ? list(i.pages.slice(0, 3).map(title)) + (i.pages.length > 3 ? ` and ${i.pages.length - 3} more` : '') : state.name))
  if (mode.pick) { const real = state.parts.filter(q => !q.whole); out.say = 'Which parts should be built?'; if (!mode.work.parts) mode.work.parts = plan.items.map(i => i.part); if (real.length > 1) out.more.push(h('div.stack', null, real.map(q => h('label.tick', null, h('input', { type: 'checkbox', checked: mode.work.parts.includes(q.name), onchange: e => { mode.work.parts = e.target.checked ? [...mode.work.parts, q.name] : mode.work.parts.filter(n => n !== q.name); if (mode.work.parts.length) replan(); else { mode.plan = { ...plan, items: [], most: 0, replace: [], trust: [] }; $('margin').dataset.mode = ''; render() } } }), h('span', null, h('b', null, q.name), h('span.small.soft', { style: 'display:block' }, q.why)))))) } else out.say = names.length ? `${KIND} ${work.kind === 'build' && names.length === 1 && part(names[0])?.beside ? 'a second ' : ''}${list(names)}${work.kind === 'build' && plan.items.every(i => part(i.part)?.built) ? ' again' : ''}?` : work.kind === 'check' ? 'Every line here has an answer.' : 'There is nothing to do.'
  if (!plan.items.length) { if (work.kind === 'check') out.others.unshift({ label: 'Try all of them again', act: () => { mode.work.again = true; return replan() } }); return out }
  for (const i of plan.items) { const bits = [i.lines ? `${i.lines} ${i.lines === 1 ? 'line' : 'lines'} will be tried${i.goes > 1 ? `, in ${i.goes} goes` : ''}.` : '', i.last ? `The last time it cost ${money(i.last.cost)}.` : 'There is no earlier cost to compare with.']; out.more.push(h('p', null, plan.items.length > 1 ? h('b', null, (i.part || names[plan.items.indexOf(i)]) + ': ') : '', bits.join(' '))) }
  const w = plan.worker, kinds = state.claude ? 'Claude Code' : ''
  if (w.problem) out.more.push(h('p', { role: 'alert' }, w.problem)); else out.more.push(h('p', null, `By ${w.name}${w.model ? `, model ${w.model}` : ''}${plan.others ? `, and ${plan.others.length} others who don’t see each other` : ''}. `, h('b', null, `At most ${money(plan.most)}`), ` and ${plan.minutes} minutes${plan.items.length > 1 ? ' for each' : ''}.`))
  out.more.push(h('p.small.soft', null, h('b', null, 'This costs money, or counts towards your subscription if you have one.'), ' Amounts are what the AI reports. With a subscription they count towards that, and aren’t charged.'))
  const who = h('input', { value: mode.work.worker ?? (w.kind === 'command' ? w.command : ''), placeholder: kinds, spellcheck: false, autocapitalize: 'off' }), model = h('input', { value: mode.work.model ?? w.model ?? '', placeholder: 'the usual one', spellcheck: false, autocapitalize: 'off', list: 'models' }), change = () => { mode.work.worker = who.value.trim() || undefined; mode.work.model = model.value.trim() || undefined; if (!who.value.trim() && w.kind === 'command' && state.claude) mode.work.worker = 'Claude Code'; mode.remember = true; return replan() }
  who.addEventListener('change', change); model.addEventListener('change', change)
  out.more.push(h('details', { open: !!w.problem || !!mode.remember }, h('summary', { style: 'cursor:pointer;min-height:32px' }, 'Another AI or model'), h('div.stack', null, h('label.field', null, state.claude ? 'The command. Empty means Claude Code.' : 'The command. It reads a message and works in the folder it is started in.', who), h('label.field', null, 'The model', model), h('datalist', { id: 'models' }, ['haiku', 'sonnet', 'opus'].map(m => h('option', { value: m }))), h('p.small.soft', null, 'It is remembered for the next time.'))))
  const need = [], tick = (key, text) => { need.push(key); return h('label.tick', null, h('input', { type: 'checkbox', checked: !!agreed[key], onchange: e => { agreed[key] = e.target.checked; const b = $('margin').querySelector('.b.ink'); if (b) b.disabled = !need.every(k => agreed[k]) } }), h('span', null, text)) }
  if (work.kind === 'build' && plan.first) out.more.push(h('p', null, h('b', null, 'What the pages say, an AI does on this computer.'), ' So read them before the first build.'))
  if (plan.trust.length) out.more.push(h('p', null, 'This folder names a command that has never run here:'), ...plan.trust.map(c => h('code.code', null, c)), tick('trust', 'It may run on this computer.'))
  for (const r of plan.replace) { out.more.push(h('p', null, `In ${r.folder}/ there is something that the app didn’t put there, or that has changed since:`), h('code.code', null, r.files.slice(0, 8).map(f => f.file + (f.how === 'changed' ? '  (changed)' : '')).join('\n') + (r.count > 8 ? `\nand ${r.count - 8} more` : ''))); if (r.saved) out.more.push(h('p', null, 'If the software has saved this itself, the next build won’t have it. It stays with the earlier build.')); if (r.saved && r.storage) out.more.push(button('Use the pack Storage from now on', async () => { await act('keep', { pack: 'storage', part: r.part }); toast('Storage is on the page now. It tells builders to save things where they stay.'); await fresh(); await replan() })) }
  if (plan.replace.length) out.more.push(tick('replace', 'Replace it. What is there now is kept with the earlier builds.'))
  if (!w.problem) out.one = { label: 'Start', act: async () => { if (!need.every(k => agreed[k])) return toast('Say first that it is fine, with the tick above.', true); const m = mode; await act('start', { work: m.work, yes: true, trust: !!agreed.trust, replace: !!agreed.replace, remember: !!m.remember }); mode = null; open = false; mark = ''; render(); toast('It has begun. You can go on looking around.') } }
  return out
}

/* ---------- changing a page ---------- */
async function edit(id, { row, add, after, text, saw = null } = {}) {
  if (!own()) return
  if (mode?.kind === 'edit' && mode.page !== id) await leave(true)
  closePanel(); stopFinding(); const g = page(id), d = state.drafts[id]; let t = d ? d.text : g ? g.text : text || `# ${id.replace(/^.*\/|\.md$/g, '')}\n\n`, from = null, base = d ? d.base : g ? g.text : null
  if (add) { const rows = t.split('\n'); let i = after ? after : rows.length; if (after) { while (i < rows.length && rows[i].trim() && !/^\s*([-*+]|\d+[.)])\s/.test(rows[i])) i++; const b = /^(\s*)([-*+]|\d+[.)])(\s+)/.exec(rows[after - 1]); if (b) rows.splice(i, 0, `${b[1]}- ${add}`); else rows.splice(i, 0, '', add), i++ } else { while (i > 0 && (!rows[i - 1].trim() || /^(not )?made with/i.test(rows[i - 1]))) i--; const list_ = /^\s*[-*+]\s/.test(rows[i - 1] || ''); rows.splice(i, 0, ...(list_ ? [`- ${add}`] : ['', `- ${add}`])); if (!list_) i++ } t = rows.join('\n'); from = i }
  const k = info(id).pack && state.packs.find(k => k.name === info(id).pack)
  mode = { kind: 'edit', page: id, name: g?.title || plain(t.split('\n')[0].replace(/^#\s*/, '')) || id, base, text: t, dirty: !!add || !g, saw, again: k?.parts?.length ? k.parts : null, note: add ? 'The sentence is in the text. Change it as you like, and then save.' : d ? 'This is your change from before. It isn’t saved yet.' : null }
  const area = h('textarea', { value: t, spellcheck: true, 'aria-label': `The text of ${mode.name}`, oninput: () => { mode.text = area.value; mode.dirty = true; later() } })
  $('editor').replaceChildren(h('div.head', null, h('p.small.soft', null, `canon/${id}`)), area); $('editor').hidden = false; open = !phone() || !!add || !!mode.again; render(); if (mode.dirty) later()
  area.focus(); const line = row ? row - 1 : from; if (line !== null && line !== undefined) { const r = t.split('\n'), s = r.slice(0, line).join('\n').length + (line ? 1 : 0); area.setSelectionRange(s, s + (r[line] || '').length); area.scrollTop = Math.max(0, line * 25.6 - 120); requestAnimationFrame(() => { area.blur(); area.focus() }) } else { area.setSelectionRange(0, 0); area.scrollTop = 0; requestAnimationFrame(() => { area.scrollTop = 0 }) }
}
let timer = null
const keepDraft = async () => { clearTimeout(timer); timer = null; const m = mode; if (m?.kind !== 'edit' || !m.dirty) return; const d = { text: m.text, base: m.base }; state.drafts[m.page] = d; await act('draft', { page: m.page, ...d }) }
const later = () => { clearTimeout(timer); timer = setTimeout(() => keepDraft().catch(() => {}), 400) }
addEventListener('pagehide', () => { if (timer && mode?.kind === 'edit' && mode.dirty) fetch('api/do', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', 'x-canon-secret': boot.secret }, body: JSON.stringify({ what: 'draft', page: mode.page, text: mode.text, base: mode.base }) }) })
async function leave(quiet) { if (mode?.kind === 'edit') { if (mode.dirty) { await keepDraft(); if (!quiet) toast('Your change is kept, and isn’t on the page until you save it.') } $('editor').hidden = true; $('editor').replaceChildren() } mode = null; open = false; render() }
async function save() {
  clearTimeout(timer); timer = null; const m = mode, r = await act('save', { page: m.page, text: m.text, base: m.base })
  if (!r.saved) { open = true; m.base = r.theirs; m.text = r.merged; m.dirty = true; m.conflict = r.theirs === null ? 'This page was taken away in the meantime, so nothing was saved. Saving again writes it anew.' : `This page was changed elsewhere in the meantime, so nothing was saved yet. Both versions are together in the text now${r.both ? '. Where both changed the same place, both are there, one after the other' : ''}. Read it, and save again.`; $('editor').querySelector('textarea').value = m.text; await keepDraft(); render(); return }
  delete state.drafts[m.page]; m.dirty = false; $('editor').hidden = true; $('editor').replaceChildren(); mode = null; open = false; await fresh(); toast('Saved.'); if (page(m.page) && at.page !== m.page) go(m.page)
}

/* ---------- finding ---------- */
function find() { finding = true; closePanel(); const f = $('find'), box = h('input', { type: 'search', placeholder: 'Words on any page', 'aria-label': 'Words to find', oninput: hits, autocapitalize: 'off' }); f.replaceChildren(h('button.x', { 'aria-label': 'Close', onclick: () => stopFinding() }, icon.close()), h('label.field', null, h('b', { style: 'font-size:16px' }, 'Find'), box), h('div.list')); f.hidden = false; hits(); box.focus(); render() }
function stopFinding() { if (!finding) return; finding = false; $('find').hidden = true; p?.show(); render() }
function hits() {
  const l = $('find').querySelector('.list'), words = $('find').querySelector('input').value.toLowerCase().split(/\s+/).filter(Boolean), y = l.scrollTop
  if (!words.length) {
    p.show(); const used = new Set(), tree = id => { const s = info(id).sign; if (s) used.add(s); const k = kidsOf(id).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)); return h('li', null, h('button.leaf', { onclick: () => { if (phone()) go(id); else p.go(id) }, 'aria-current': String(id === at.page) }, sign(s) || h('span', { style: 'width:18px' }), h('span', null, title(id))), k.length ? h('ul', null, k.map(g => tree(g.id))) : null) }, order = state.picture.pages.map(g => g.id), t = tree(state.picture.first)
    l.replaceChildren(h('ul', null, t), used.size ? h('div.legend', null, [...used].map(s => h('div', null, sign(s), h('span', null, SIGNS[s][0])))) : ''); l.scrollTop = y; return
  }
  const out = []; for (const g of state.picture.pages) { const name = g.title.toLowerCase(); for (const x of g.lines) { const t = plain(x.text), low = t.toLowerCase(); if (words.every(w => low.includes(w))) out.push({ page: g.id, line: x.number, t }) } if (words.every(w => name.includes(w)) && !out.some(o => o.page === g.id)) out.push({ page: g.id, t: 'The page itself' }) }
  p.show(out.filter(o => o.line).slice(0, 300).map(({ page, line }) => ({ page, line })))
  const mark = t => { const re = new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig'), j = Math.max(0, t.toLowerCase().indexOf(words[0]) - 60), i = j && t.indexOf(' ', j) + 1; return ((i ? '… ' : '') + t.slice(i, i + 180) + (t.length > i + 180 ? ' …' : '')).split(re).map((s, k) => k % 2 ? h('mark', null, s) : s) }
  l.replaceChildren(h('p.small.soft', { role: 'status' }, out.length ? `${count(out.length, 'place', 'places')}` : 'No line has these words.'), ...out.slice(0, 200).map(o => h('button.hit', { onclick: () => go(o.line ? `${o.page}:${o.line}` : o.page) }, h('b', null, title(o.page)), h('span', null, mark(o.t)))))
}

/* ---------- everything else, behind the project's name ---------- */
const show_panel = v => { panel = { ...v, back: panel && v.kind !== 'menu' ? panel : null }; $('panel').hidden = false; $('shade').hidden = false; $('panel').scrollTop = 0; $('panel').style.animation = 'none'; if (!panel.back) { void $('panel').offsetWidth; $('panel').style.animation = '' } render(); return drawPanel().then(() => $('panel').querySelector('.x')?.focus({ preventScroll: true })) }
function closePanel(quiet) { if (!panel) return; panel = null; $('panel').hidden = true; $('shade').hidden = true; $('panel').replaceChildren(); if (!quiet) render(); else render() }
$('shade').onclick = () => closePanel()
async function drawPanel() {
  const v = panel; let b; try { b = await PANELS[v.kind](v) } catch (e) { b = h('div.page', null, h('h2', null, 'That can’t be shown'), h('p', null, e.message)) } if (panel !== v) return
  const y = $('panel').scrollTop, close = h('button.x', { 'aria-label': 'Close', onclick: () => closePanel() }, icon.close()), keep = document.activeElement?.matches('#panel input') && v.typed !== undefined
  if (keep && v.drawn) return; v.drawn = true
  if (v.back) b.prepend(h('div.way', { style: 'margin:-12px 0 0 -12px' }, h('button.back', { 'aria-label': 'Back', onclick: () => { panel = v.back; drawPanel() } }, icon.back())))
  $('panel').setAttribute('aria-label', state.name); $('panel').replaceChildren(close, b); $('panel').scrollTop = y
}
const item = (dot_, name, text, onclick, red) => h(onclick ? 'button.item' : 'div.item', onclick ? { onclick: trying(onclick) } : null, dot_, h('span', null, h('b', null, name), h(red ? 'span.small.red' : 'span.small.soft', null, text)))
const said = 'As the AI reports it. With a subscription it counts towards that, and isn’t charged.'
const howMany = q => { const n = q.lines.length; return q.state === 'unknown' && !q.built ? 'Nobody knows what was built' : q.beside ? 'Your own, which stays as it is' : !q.built ? 'Never built' : q.not_true ? `${q.not_true} of ${n} lines ${q.not_true === 1 ? 'isn’t' : 'aren’t'} true` : q.state === 'changed' ? 'Changed since it was built' : q.state === 'perhaps_changed' ? 'The page about the whole has changed since' : q.untried === n ? q.old ? 'There already, and nobody has tried it yet' : 'Built, and nobody has tried it yet' : q.untried ? `${q.true + q.accepted} of ${n} lines are true, and ${q.untried} not tried` : q.cannot_tell ? `${q.cannot_tell} of ${n} lines to look at yourself` : n === 1 ? 'Its line is true' : `All ${n} lines are true${q.accepted ? ' or accepted' : ''}` }
const what = c => c.pages.length === 1 ? (c.pages[0].how === 'A' ? 'A new page' : c.pages[0].how === 'D' ? 'A page less' : title(c.pages[0].page)) : c.pages.length ? `${c.pages.length} pages` : 'What was built'
const changes = async () => made?.mark === mark && made.v ? made.v : (made = { mark, v: COPY ? copy.changes : await get('changes') }).v
const byItself = k => k.chosen && !k.named && !k.refused
const keepOrNot = (q, k) => h('div.row', null, button('Keep', async () => { await act('keep', { pack: k.name, part: q.name }); toast(`${k.title} is on the page now, with a copy in canon/packs/.`); await fresh() }, '', { 'aria-label': `Keep ${k.title}` }), button('Not this one', async () => { await act('refuse', { pack: k.name, part: q.name }); toast('The page says now that it isn’t to be used.'); await fresh() }, '', { 'aria-label': `Not this one: ${k.title}` }))
const packRow = (q, k, of) => h('div.choice', null, h('span', null, h('b', null, k.title), of ? ` in ${q.name}` : ''), keepOrNot(q, k))
const paid = () => state.jobs.filter(j => j.worker !== null)
const cloning = () => `git clone ${state.address}\ncd ${state.address.replace(/\.git$/, '').split(/[/:]/).pop()}\ncanon`
const PANELS = {
  async menu(v) {
    const c = await changes().catch(() => ({ git: false, list: [] })), w = paid(), month = new Date().toISOString().slice(0, 7), mine_ = w.filter(j => j.started?.slice(0, 7) === month), known = l => l.filter(j => typeof j.cost === 'number'), sum = l => known(l).reduce((t, j) => t + j.cost, 0), ls = mine_.length ? mine_ : w, kinds = [['build', 'build', 'builds'], ['check', 'check', 'checks'], ['light', 'look at how clear it is', 'looks at how clear it is'], ['explain', 'explanation', 'explanations']].map(([k, a, b]) => { const n = ls.filter(j => j.kind === k).length; return n ? count(n, a, b).toLowerCase() : null }).filter(Boolean)
    const another = COPY ? null : h('div.another', null, button('Open another one', () => show_panel({ kind: 'open' })))
    const used = state.packs.filter(k => k.parts.length), newer = state.packs.filter(k => k.newer)
    return h('div.menu', null, another, h('div.columns', null,
      h('section', null, h('h3', null, state.parts.length === 1 ? 'How it stands' : 'The parts'), state.parts.map(q => item(dot(q.page), q.name, howMany(q), () => show_panel({ kind: 'part', name: q.name }), q.not_true > 0))),
      c.list.length || c.git === false ? h('section', null, h('h3', null, 'What has changed'), c.git === false ? h('p.soft', null, 'Git keeps no history of this folder, so nobody can say.') : [c.list.slice(0, 3).map(x => item(null, x.message.split('\n')[0] || 'Without a word about it', `${x.id === 'now' ? 'Just now' : Day(x.when)}. ${what(x)}`, () => show_panel({ kind: 'change', id: x.id }))), c.list.length > 3 ? link(`All ${c.list.length} changes`, () => show_panel({ kind: 'changes' })) : null, state.news.count && !COPY ? link('Take the marks of what is new away', async () => { await act('seen'); toast('Nothing is marked as new any more.') }) : null]) : null,
      w.length ? h('section', null, h('h3', null, 'Work and what it cost'), h('p', null, `${known(ls).length ? money(sum(ls)) : 'The cost isn’t known'}${mine_.length ? ` in ${new Date().toLocaleDateString('en-GB', { month: 'long' })}` : ''}, for ${list(kinds)}.${known(ls).length && known(ls).length < ls.length ? ` For ${count(ls.length - known(ls).length, 'of them', 'of them').toLowerCase()} the cost isn’t known.` : ''}`), h('p.small.soft', null, said), link('See each of them', () => show_panel({ kind: 'work' }))) : null,
      state.explained || !COPY ? h('section', null, h('h3', null, 'Explained in short'), state.explained ? [markdown(state.explained.text), h('p.small.soft', null, `${state.explained.by}, ${day(state.explained.when)}`)] : h('p.soft', null, 'An AI can read all of it and say in a few sentences what this is, and what has been going on.'), COPY ? null : link(state.explained ? 'Explain it again' : 'Explain it to me', () => begin('explain'))) : null,
      h('section', null, h('h3', null, 'Packs'), h('p', null, used.length ? `Made with ${list(used.map(k => k.title))}.` : 'Descriptions that many projects can use. A builder takes those that fit.'), own() && state.parts.some(q => q.packs.some(byItself)) ? [h('p.small.soft', null, 'The builder chose these by itself:'), state.parts.flatMap(q => q.packs.filter(byItself).map(k => packRow(q, k, !q.first)))] : null, newer.length ? h('p', null, `${list(newer.map(k => k.title))} ${newer.length === 1 ? 'has' : 'have'} changed where ${newer.length === 1 ? 'it' : 'they'} came from.`) : null, link('Look at the packs', () => show_panel({ kind: 'packs' }))),
      state.mode === 'look' && state.branches.length > 1 ? h('section', null, h('h3', null, 'Branch'), h('label.field', null, 'What is shown', h('select', { onchange: trying(async e => { await act('branch', { branch: e.target.value }); closePanel(); location.hash = '' }) }, state.branches.map(b => h('option', { value: b, selected: b === state.branch }, b))))) : null,
      COPY ? null : h('section', null, h('h3', null, 'Other projects'), await opener(v, drawPanel, null, true), v.list.opened.length ? link('Tidy the list', () => show_panel({ kind: 'tidy' })) : null),
      COPY ? null : h('p.small.soft', null, 'To take Canon off this computer, type ', h('code', null, 'canon remove'), '.')))
  },
  async part(v) {
    const q = part(v.name), b = q.builds.filter(j => j.state === 'done' || j.there), kept = b.filter(j => !j.in_use && j.there), running = now.running?.includes(q.name)
    const note = plain((q.notes || '').split('\n').slice(0, 2).join(' '))
    return h('div.page', null, h('h2', null, q.name), h('p', null, q.why), h('div.row', null, button('Go to its page', () => go(q.page)), own() && q.built && !q.whole && q.start !== '' ? button(`Open ${q.name}`, () => { closePanel(); return openMade(q.name) }) : null, own() && running ? button('End it', async () => { await act('quit', { part: q.name }); toast('It was ended.') }) : null, own() && !q.whole ? button(`Build ${q.beside ? 'a second ' : ''}${q.name}${q.built ? ' again' : ''}`, () => begin('build', [q.name])) : null, own() && q.built ? button(`Check ${q.name}`, () => begin('check', [q.name])) : null),
      h('section', null, ...[['not_true', 'Not true', x => x.answer === false && !x.accepted], ['to_look_at', 'Nobody could tell', x => x.answer === null && !x.accepted], ['done', 'Accepted', x => x.accepted]].flatMap(([s, name, f]) => { const l = q.lines.filter(f); return l.length ? [h('h3', null, name), ...l.map(x => h('button.item', { onclick: () => go(`${x.page}:${x.number}`) }, h('span', { style: 'margin-top:4px' }, sign(s)), h('span', null, h('span', null, `${x.number}. ${plain(x.line)}`), h('span.small.soft', null, x.accepted || x.saw || ''))))] : [] })),
      q.packs.length ? h('section', null, h('h3', null, 'Packs it was made with'), q.packs.map(k => h('div.item', null, h('span', { style: 'flex:1' }, h('b', null, k.title), h('span.small.soft', null, k.refused ? 'The page says now that it isn’t to be used' : k.named ? 'The page names it' : 'The builder chose it by itself')), byItself(k) && own() ? keepOrNot(q, k) : null))) : null,
      q.notes ? h('section', null, h('h3', null, 'What the builder wrote down'), h('p.small.soft', null, 'Most new lines for the pages come from here. If you want to keep something, put it on the page.'), markdown(q.notes)) : null,
      kept.length ? h('section', null, h('h3', null, 'Earlier builds'), kept.map(j => h('div.item', null, h('span', { style: 'flex:1' }, h('b', null, `Build ${j.number}`), h('span.small.soft', null, `${j.ended ? Day(j.ended) : ''}. ${j.worker === null ? 'It was here before the app built anything' : j.state === 'done' ? 'Finished' : j.why}`)), button('Put it back', () => putBack(q, j))))) : null)
  },
  async changes() { const c = await changes(); return h('div.page', null, h('h2', null, 'What has changed'), h('p.soft', null, 'It is about the description, the newest first.'), h('section', null, c.list.map(x => item(null, x.message.split('\n')[0] || 'Without a word about it', `${x.id === 'now' ? 'Just now' : Day(x.when)}. ${x.pages.map(q => title(q.page)).slice(0, 4).join(', ') || 'What was built has changed'}${x.pages.length > 4 ? ' and more' : ''}`, () => show_panel({ kind: 'change', id: x.id }))))) },
  async change(v) { const x = COPY ? copy.changes.list.find(x => x.id === v.id) : await get('change?id=' + encodeURIComponent(v.id)); return h('div.page', null, h('h2', null, x.message.split('\n')[0]), h('p.soft', null, x.id === 'now' ? 'These changes are only in the folder so far.' : `${Day(x.when)}`), x.message.includes('\n') ? h('p', { style: 'white-space:pre-line' }, x.message.split('\n').slice(1).join('\n').trim()) : null, x.pages.map(q => h('section', null, h('h3', null, q.title || title(q.page)), q.how === 'A' ? h('p.small.soft', null, 'A new page') : q.how === 'D' ? h('p.small.soft', null, 'The page was taken away') : null, page(q.page) ? link('Go there', () => go(q.page)) : null, q.how === 'D' ? null : difference(q.lines))), x.built ? h('p', null, 'What was built has changed too.') : null) },
  async work() { const l = paid(); return h('div.page', null, h('h2', null, 'Work and what it cost'), h('p', null, `Everything together: ${money(state.cost)}.${l.some(j => j.cost === null && !['waiting', 'running'].includes(j.state)) ? ' Where the cost isn’t known, it isn’t counted.' : ''}`), h('p.small.soft', null, said), h('section', null, l.map(j => item(null, `${{ build: 'Build', check: 'Check', light: 'Is it clear?', explain: 'Explanation' }[j.kind] || 'Work'} ${j.number}${j.part ? ` of ${j.part}` : j.pages ? `: ${list(j.pages.slice(0, 2).map(title))}` : ''}`, `${j.started ? Day(j.started) : ''}. ${STATES[j.state] || j.state}${j.in_use ? ', and in use' : ''}. ${['waiting', 'running'].includes(j.state) ? '' : 'Cost: ' + money(j.cost)}`, COPY ? null : () => show_panel({ kind: 'job', number: j.number }))))) },
  async job(v) {
    const j = state.jobs.find(j => j.number === v.number), r = COPY ? {} : await get('job?number=' + v.number), q = j.part && part(j.part), there = q?.builds.find(b => b.number === j.number)?.there, over = !['waiting', 'running'].includes(j.state)
    return h('div.page', null, h('h2', null, `${{ build: 'Build', check: 'Check', light: 'Is it clear?', explain: 'Explanation' }[j.kind]} ${j.number}${j.part ? ` of ${j.part}` : ''}`), h('p', null, `${STATES[j.state]}. ${j.why || ''}`), over ? h('p.small.soft', null, `By ${j.worker}${j.model ? ', model ' + j.model : ''}. Cost: ${money(j.cost)}. ${said}`) : null,
      own() && over && j.state !== 'done' ? h('div.row', null, button('Try it again', () => begin(j.kind, j.part ? [j.part] : j.pages)), j.kind === 'build' && there ? button('Use what there is', () => putBack(q, j)) : null) : null, own() && j.kind === 'build' && j.state === 'done' && !j.in_use && there ? h('div.row', null, button('Put it in use', () => putBack(q, j))) : null,
      r.notes ? h('section', null, h('h3', null, 'What the builder wrote down'), markdown(r.notes)) : null, r.answer?.trim() ? h('section', null, h('h3', null, 'What it answered'), markdown(r.answer)) : null, r.message ? h('details', null, h('summary', { style: 'min-height:44px;cursor:pointer' }, 'What it was told'), markdown(r.message)) : null)
  },
  async packs() { const l = state.packs, sec = (t, f) => { const k = l.filter(f); return k.length ? h('section', null, h('h3', null, t), k.map(x => item(null, x.title, x.opening + (x.chosen.length ? ' The builder chose it by itself.' : '') + (x.newer ? ' It has changed where it came from.' : ''), () => show_panel({ kind: 'pack', name: x.name })))) : null }; const from = h('input', { placeholder: state.git === 'no' ? '~/lemons' : 'A folder, or https://github.com/NAME/PROJECT', 'aria-label': 'Where to get a pack from' }), typed = () => { panel.typed = from.value }; from.oninput = typed; return h('div.page', null, h('h2', null, 'Packs'), h('p', null, 'A pack is a page that many projects can reuse. What the pages name, a builder follows. Where they name nothing, it takes what fits.'), sec('Used here', k => k.parts.length || k.pages.length), sec('Others on your shelf', k => !k.parts.length && !k.pages.length), own() ? h('section', null, h('h3', null, 'From another project'), h('label.field', null, state.git === 'no' ? 'The path of a folder. A pack can’t be fetched by its address here, because there is no git in a browser' : 'A folder, or the address of a repository', from), button('Look at its packs', async () => { typed(); toast('Looking …'); const r = await act('look_pack', { from: from.value }); document.querySelector('.toast')?.remove(); return show_panel({ kind: 'elsewhere', from: from.value, packs: r.packs }) })) : null) },
  async elsewhere(v) { return h('div.page', null, h('h2', null, 'Read a pack before you take it'), h('p', null, 'A pack tells an AI what to do on this computer.'), v.packs.map(k => h('section', null, markdown(k.text), h('div.row', null, button(`Take ${k.title}`, async () => { const r = await act('take_pack', { from: v.from, pack: k.name }); toast(r.copied.length ? `Copied into canon/packs/: ${list(r.copied)}.` : 'It is here already, and it is the same.'); await fresh(); return show_panel({ kind: 'pack', name: k.name }) }))))) },
  async pack(v) {
    const k = COPY ? state.packs.find(k => k.name === v.name) : await get('pack?name=' + encodeURIComponent(v.name)), t = n => state.packs.find(x => x.name === n)?.title || n, free = state.parts.filter(q => !q.whole && !q.named.includes(k.name))
    return h('div.page', null, h('h2', null, k.title), h('p.small.soft', null, { canon: 'From Canon, and it comes with the app', project: k.source ? `A copy in this project, from ${k.source}` : 'It belongs to this project', elsewhere: 'Taken from another project' }[k.from] + '.'), k.newer ? h('section', null, h('h3', null, 'It has changed where it came from'), difference(k.newer.lines), k.newer.changed_here ? h('p', null, 'It was changed here too, so the app leaves it alone. Take over by hand what you want.') : k.newer.changed_here === null ? h('p', null, 'Nobody knows whether it was changed here, so the app leaves it alone.') : button('Take it over', async () => { await act('update_pack', { pack: k.name }); toast('It is the newest now.'); await fresh() })) : null,
      h('section', null, markdown(k.text.replace(/^#\s.*\n/, ''))), k.leads.length ? h('section', null, h('h3', null, 'It leads to'), h('div.row', null, k.leads.map(n => link(t(n), () => show_panel({ kind: 'pack', name: n }))))) : null,
      h('section', null, h('h3', null, 'Who uses it'), k.pages.length || k.elsewhere.length ? [k.pages.map(g => item(dot(g.page), g.title, 'Here', () => go(g.page))), k.elsewhere.map(e => h('p', null, `${e.page} in ${e.project}`))] : h('p.soft', null, k.chosen.length ? `No page names it. The builder of ${list(k.chosen)} chose it by itself.` : 'No page names it yet.')),
      own() ? h('section', null, free.length ? h('div.row', null, free.slice(0, 6).map(q => button(`Use it for ${q.name}`, async () => { await act('keep', { pack: k.name, part: q.name }); toast(`${k.title} is on the page of ${q.name} now.`); await fresh() }))) : null, k.from === 'project' ? [k.again ? h('p', null, `If you change it, ${count(k.again, 'part has', 'parts have').toLowerCase()} to be built again.`) : null, page(`packs/${k.name}.md`) ? h('div.row', null, button('Change it', () => edit(`packs/${k.name}.md`))) : null] : null) : null)
  },
  async existing() { return h('div.page', null, markdown((await get('canon?page=process/existing')).text)) },
  async work_in() { return h('div.page', null, h('h2', null, 'A folder of your own'), h('p', null, 'This project was opened by its address. You can read all of it, but nothing in it can be changed, built or checked here. To work in it, get a copy of your own. Type this in a terminal:'), h('span.code', null, cloning()), h('p', null, 'An AI does what the pages say. So read them before you build something from them.')) },
  async tidy() { const l = (await get('projects')).projects; return h('div.page', null, h('h2', null, 'The list of projects'), h('p', null, 'Taking one off the list deletes nothing.'), h('section', null, l.map(e => h('div.item', null, h('span', { style: 'flex:1' }, h('b', null, e.name), h('span.small.soft', null, e.folder || e.address)), button('Take it off', async () => { await act('forget', { name: e.folder || e.address }); await drawPanel() }))))) },
  async open(v) { return h('div.page', null, h('h2', null, 'Open another project'), await opener(v, drawPanel, () => show_panel({ kind: 'folders' }))) },
  async folders(v) { return h('div.page.browse', null, h('h2', null, 'Choose a folder'), await folders(v, drawPanel)) },
}
const STATES = { waiting: 'Waiting', running: 'Going on', done: 'Finished', failed: 'Failed', stopped: 'Stopped', cut_off: 'Cut off' }
async function putBack(q, j, replace) {
  try { const r = await act('use', { part: q.name, number: j.number, replace }); toast(`Build ${r.number} is in use now.${r.kept ? ` What was there is kept as build ${r.kept}.` : ''}`); await fresh() }
  catch (e) { if (!e.missing?.includes('--replace')) throw e; show_panel({ kind: 'ask', title: 'Replace what is there?', text: `In ${q.folder}/ there is something that the app didn’t put there, or that has changed since: ${list((e.files || []).slice(0, 6))}${e.files?.length > 6 ? ` and ${e.files.length - 6} more` : ''}. It is kept with the earlier builds.`, yes: 'Replace it', act: async () => { closePanel(); await putBack(q, j, true) } }) }
}
PANELS.ask = async v => h('div.page', null, h('h2', null, v.title), h('p', null, v.text), h('div.row', null, button(v.yes, v.act), button('Leave it', () => closePanel())))
async function openProject(text, branch) { toast('Opening …'); const r = await act('open', { text, branch }); if (r.another) return toast(`${r.name} opens in another window.`, false, true); location.href = address(r.port) }
// Opening a project, in three ways: what is nearby, choosing a folder, and typing. `v` keeps what somebody has done so far,
// `again` draws anew, and `browse` shows the folders here where the computer has no window for them.
const few = () => innerHeight < 700 ? 3 : 6
async function opener(v, again, browse, short) { // `short` is only the list
  const l = v.list ||= await get('nearby'), now_ = e => e.open ? 'Open now. ' : '', near = l.nearby.map(e => [e, `${now_(e)}${e.place}. ${e.last}`]), before = l.opened.map(e => [e, `${now_(e)}${e.stands}. ${e.place}`]), all = [...near, ...before], n = v.all ? all.length : few(), git = state.git !== 'no'
  // Where there isn't room for all, the one that was opened last is there too, so that somebody can go on with it.
  const shown = all.length > n && near.length >= n && l.opened[0]?.folder ? [...near.slice(0, n - 1), before[0]] : all.slice(0, n)
  const one = ([e, text]) => h('button.item', { title: `${e.name}: ${text}`, onclick: trying(() => openProject(e.folder || e.address, e.branch)) }, e.folder && /^An empty/.test(e.stands) ? badge([]) : badgeOf(e), h('span', null, h('b', null, e.name), h('span.small.soft', null, text)))
  const rows = [shown.map(one), all.length > n ? link(`Show ${all.length - n} more`, () => { v.all = true; again() }) : null]
  if (short) return h('div.opener', null, rows)
  const choose = async () => {
    v.waiting = true; again()
    let got; try { got = await act('choose_folder', {}) } finally { v.waiting = false; if (!got?.none && !v.here) again() }
    if (v.here) return; if (got.none) return browse(); if (got.closed) return toast('No folder was chosen.'); return openProject(got.folder)
  }
  const box = h('input', { value: v.typed ?? '', placeholder: git ? '~/lemons or https://github.com/NAME/PROJECT' : '~/lemons', 'aria-label': git ? 'A folder or an address' : 'A folder', spellcheck: false, autocapitalize: 'off', oninput: () => { v.typed = box.value } })
  return h('div.opener', null, rows,
    v.waiting ? h('div.stack', { role: 'status' }, h('p', null, 'Choose the folder in the window that this computer has opened.'), link('Show the folders here instead', async () => { v.here = true; v.waiting = false; browse(); await act('choose_end'); setTimeout(() => { v.here = false }, 1000) })) : button('Choose a folder…', choose),
    h('form', { onsubmit: trying(async e => { e.preventDefault(); await openProject(box.value) }) }, h('label.field', null, git ? 'Or type the path of a folder, or the address of a git repository' : 'Or type the path of a folder. A project can’t be fetched by its address here, because there is no git in a browser', box), button('Open it', () => openProject(box.value))))
}
async function folders(v, again, back) { // one press goes into a folder, and the button for the one that is shown stays in sight
  const l = await get('folders' + (v.at ? '?path=' + encodeURIComponent(v.at) : '')), to = at_ => async () => { const was = v.at; v.at = at_; try { await again() } catch (e) { v.at = was; throw e } }, name = l.trail.at(-1).name
  const list_ = h('div.inside', { tabIndex: -1 }, l.folders.length ? l.folders.map(f => h('button.item', { onclick: trying(to(f.path)) }, f.canon ? badgeOf({ colours: 3 }) : icon.folder(), h('span', null, h('b', null, f.name), f.canon || f.pages || f.leads ? h('span.small.soft', null, f.canon ? 'It has a description' : f.pages ? 'It has pages that somebody wrote' : `It leads to ${f.leads}, which has a description`) : null))) : h('p.soft', null, 'There are no folders in it.'))
  const name_ = h('input', { value: v.name ?? '', placeholder: 'Its name', 'aria-label': 'The name of the new folder', autocapitalize: 'off', oninput: () => { v.name = name_.value } })
  if (v.making) setTimeout(() => name_.focus())
  const make = trying(async () => { const r = await act('make_folder', { at: l.path, name: name_.value }); v.making = false; v.name = undefined; v.at = r.path; await again() }), making = on => () => { v.making = on; v.name = undefined; return again() }
  return h('div.folders', null, h('nav.trail', { 'aria-label': 'Where this folder is' }, l.trail.map((t, i) => [i > 1 ? h('span', { 'aria-hidden': 'true' }, '/') : null, i < l.trail.length - 1 ? h('button', { type: 'button', onclick: trying(to(t.path)) }, t.name) : h('b', { 'aria-current': 'true' }, t.name)])), list_,
    h('p.small', null, l.canon ? `${name} has a description.` : l.pages ? `${name} has pages that somebody wrote.` : l.general ? 'This folder is for everything. Press the one that you want.' : `${name} has no description yet. You can begin one there.`), v.making ? h('form.row', { onsubmit: e => { e.preventDefault(); make() } }, name_, h('button.b', { type: 'submit' }, 'Make it'), button('Leave it', making(false))) : null,
    h('div.row', null, button('Open this one', () => openProject(l.path), 'ink', { title: l.path }), v.making ? null : button('New folder', making(true)), back ? button('Back', back) : null))
}
// The same on the whole page: what can be opened, or the folders.
function opening(f, brand, say, more, back) {
  const v = {}, put = (e, cls) => { f.replaceChildren(brand, h('div.simple' + cls, null, e)); f.scrollTop = 0 }
  const show = async () => { const o = await opener(v, () => show().catch(e => toast(e.message, true)), look); put([h('p.said', null, say), more, o, back ? h('div', null, button('Back', back)) : null], '.open') }
  const look = async () => put([h('p.said', null, 'Choose a folder'), await folders(v, look, () => show())], '.browse')
  return show()
}

/* ---------- starting with nothing ---------- */
let anew = false // somebody has said that the pages here aren't the description
function beginning() {
  const f = $('full'), typed = f.querySelector('textarea')?.value; f.hidden = false; document.title = 'Canon'
  const brand = t => h('div.brand', null, badge([]), h('span', null, h('b', null, 'Canon'), h('span', { style: 'font-size:14px' }, t)))
  if (state.status === 'missing') return f.replaceChildren(brand(''), h('div.simple', null, h('p.said', null, `${state.name} hasn’t been fetched yet.`), h('p', null, state.trouble || 'It is a project of somebody else’s, and is opened by its address.'), h('div', null, button('Fetch it', async () => { toast('Fetching …'); await act('fetch'); await fresh() }, 'ink'))))
  if (state.status === 'choose') return f.replaceChildren(brand(` in ${state.place}`), h('div.simple', null, h('p.said', null, 'Which page is about the whole?'), h('p', null, 'It is the one that somebody should read first. The app writes your answer down.'), h('div.stack', null, state.choices.map(c => button(c.title, () => act('choose', { first: c.id }).then(fresh))))))
  if (state.status === 'home') { opening(f, brand(''), 'Which folder do you want to work in?', h('p.lead', null, 'Every project has a folder of its own. Choose one of these, or another.')).catch(e => toast(e.message, true)); return }
  const loose = state.loose, soft = !loose.length && state.software.length, open_ = button('Open a project', () => opening(f, brand(''), 'Open a project', null, beginning))
  const area = h('textarea', { placeholder: soft ? 'It tells my neighbours when the lemons are ripe, and how many are left.' : 'A page that tells my neighbours when the lemons are ripe, and how many are left.', 'aria-labelledby': 'ask', value: typed || '' }), hue = ['#a7d0ff', '#f9bc66', '#dbf4b7']
  const write = trying(async () => { if (!area.value.trim()) { area.focus(); return toast(soft ? 'Say in a sentence what it is for.' : 'Say in a sentence what you would like to make.', true) } await act('begin', { text: area.value }); await fresh() })
  area.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); write() } })
  const say = (i, a, b) => h('p.say', null, h('i', { style: `background:${hue[i]}` }), h('span', null, h('b', null, a), ' ', b)), names = loose.map(x => x.title)
  const found = loose.length > 0 && !anew
  const reading = async () => { const c = await get('canon?page=process/existing'); f.replaceChildren(brand(''), h('div.simple.open', null, h('div', null, button('Back', beginning)), markdown(c.text), h('div', null, button('Back', beginning)))); f.scrollTop = 0 }
  f.replaceChildren(brand(` in ${state.place}${loose.length ? '' : soft ? ', a folder with software' : ', an empty folder'}`), h('div.begin', null,
    found ? h('div.big', null, h('p.said', null, `There ${loose.length === 1 ? 'is a page' : 'are pages'} here: ${names.length > 5 ? names.slice(0, 4).join(', ') + ` and ${names.length - 4} more` : list(names)}. ${loose.length === 1 ? 'Is it' : 'Are they'} your description?`), button(loose.length === 1 ? 'Use it' : 'Use them', async () => { await act('take'); await fresh(); mode = { kind: 'counts' }; open = true; render() }, 'ink'), h('p.note', null, `${loose.length === 1 ? 'It is' : 'They are'} copied into canon/, and the old ${loose.length === 1 ? 'one stays where it is' : 'ones stay where they are'}.`), link('No, write a new first page', () => { anew = true; beginning() }))
      : h('div.big', null, soft ? h('p.note', null, `There is software here already, but no description. Nothing that is there will be touched.`) : null, h('p.said', { id: 'ask' }, soft ? 'What is this software for?' : 'What would you like to make?'), h('form', { onsubmit: e => { e.preventDefault(); write() } }, area, h('button.b.ink', { type: 'submit' }, 'Write the first page'))),
    soft ? h('div.more', null, h('p', null, 'One sentence is enough to begin with. '), button('How to go on from there', reading)) : null,
    h('div.more', null, open_),
    h('div.says', null, say(0, 'You write down', 'what you want.'), say(1, 'An AI builds it', 'on this computer.'), say(2, 'Every line then shows', 'whether it is true.'), h('p', null, 'If something isn’t as you like it, you change the words and not the code.')),
    h('div.more', null, button('Look at Canon’s own description', () => openProject('https://github.com/JKershaw/canon-research')))))
  if (found) return
  area.focus({ preventScroll: true })
}

/* ---------- three stops, for somebody who sees a copy for the first time ---------- */
let tourAt = null, tourPage = null
const stops = () => { const all = state.parts.flatMap(q => q.lines), l = all.find(x => x.answer === false && x.saw) || all.find(x => x.saw) || all[1] || all[0], loose = loosest()[0], ask = state.picture.pages.find(g => g.questions.length); return { l, loose, ask } }
function stop(n) { const { l, loose, ask } = stops(); tour = n; if (n < 3) { tourPage = l.page; tourAt = n === 1 ? `${l.page}` : `${l.page}:${l.number}`; p.go(n === 1 ? `${l.page}:${l.number}` : `${l.page}:${l.number}`); p.show(n === 1 ? [{ page: l.page, line: l.number }] : undefined) } else { p.show(); const to = loose?.page || ask?.id || state.picture.first; tourPage = to; tourAt = to; if (loose) lit(true, to); else p.go(to) } open = true; render() }
function touring() {
  const { l, loose, ask } = stops(), end = () => { tour = 0; p.show(); if (light) lit(false); p.go(''); render() }, others = [{ label: 'That’s enough', act: end }]
  if (tour === 1) return { say: 'Somebody wrote this line. The software is made from lines like it.', more: [], one: { label: 'What happened then?', act: () => stop(2) }, others }
  if (tour === 2) return { say: l.answer === undefined ? 'Nobody has tried this line yet. When somebody does, it says here what was seen.' : `Somebody else tried it. ${l.answer === false ? 'It isn’t true yet.' : l.answer === null ? 'Nobody could tell.' : 'It is true.'}`, more: l.saw ? [h('p.saw' + (l.answer === false ? '.no' : ''), null, l.saw)] : [], one: { label: 'And if the words are vague?', act: () => stop(3) }, others }
  return { say: loose ? 'Several AIs read this page, and each understood it differently. One sentence brings them together.' : ask ? 'This page leaves something open. A builder has to decide it, until somebody writes it down.' : 'Whatever a page leaves out, a builder decides. If you want it another way, you change the words.', more: !loose && ask ? [h('p', null, ask.questions[0].text)] : [], one: { label: 'Look around', act: end }, others: [] }
}

start().catch(e => { $('full').hidden = false; $('full').replaceChildren(h('div.simple', null, h('p.said', null, 'This can’t be shown.'), h('p', null, e.message), h('div', null, button('Try it again', () => location.reload(), 'ink')))) })
