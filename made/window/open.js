// Finding a folder and opening it: what is nearby, the computer's own window for choosing one, and typing.
import { S, load, say, press, agree, close, renew, svg } from './window.js'
import { ask, act, Refused } from './api.js'
import { h, day, upper, reach } from './help.js'

const list = v => Array.isArray(v) ? v : []
export const CANON = 'https://github.com/JKershaw/canon-research'

/** Goes to another project, and there to a page if one is named. */
export async function visit(place, { branch, page, name } = {}) {
  const r = await act('visit', { place, ...(branch && { branch }) }), to = r?.address && reach(r.address)
  if (!to) throw new Refused({ message: 'It couldn’t be opened.', next: 'Look whether the folder or the address is right.' })
  // In a browser with WebContainers a new address gets a window of its own, and this one stays.
  if (S.status?.stays === false && !r.open) return say(`${name || 'The project'} opens in another window.`, 'This one stays as it is.')
  const url = new URL(to); if (page) url.searchParams.set('at', page)
  const here = url.origin + url.pathname === location.origin + location.pathname
  location.href = url.href
  if (here) location.reload()
}

/** Puts somebody else's project into a new folder in the home folder, and opens it there at the same place. */
export const ownCopy = button => press(async () => { const at = S.at, r = await act('copy'); await visit(r.place, { page: at, name: 'Your own copy' }) })(button)

/** The copy to show of Canon on itself that came with the app, at /example/, if it did. It is only for looking, and starts nothing. */
let example = null
const exampleAt = () => new URL('/example/', location.href)
function findExample() {
  return example ||= fetch(new URL('project.json', exampleAt()), { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(c => c?.ask?.project ? c : null).catch(() => null)
}
/** "See how Canon stood on itself", with the day and revision of the example, or nothing if there is none. */
export function exampleButton() {
  const box = h('span.example')
  findExample().then(c => {
    if (!c) return
    const r = c.ask.review?.snapshot?.revision
    box.replaceWith(h('button.item.place.example', { 'data-key': 'example', press: () => { location.href = exampleAt().href } }, h('span', h('b', 'See how Canon stood on itself'), h('small', `As it was ${day(c.day || c.ask.review?.snapshot?.taken) || 'on a day that wasn’t recorded'}, ${r ? 'revision ' + String(r).slice(0, 12) : 'on a revision that wasn’t recorded'}. Only for looking: it needs no network and starts nothing.`))))
  })
  return box
}

const short = place => String(place).replace(/^https:\/\//, '')
const row = (p, soft) => h('button.item.place', { press: press(() => visit(p.at ?? p.place, { branch: p.branch, name: p.name })), title: p.at ?? p.place }, h('span', h('b', p.name), h('small', soft)))
const found = p => row(p, [short(p.at), p.changed && `. Changed ${day(p.changed)}`])
const known = p => row(p, [short(p.place), `. ${p.how}`, p.when && `. Changed ${day(p.when)}`, p.looking && '. Only for looking', p.open && '. Open now'])

/** Puts "See how Canon stood on itself" right after the row of Canon itself, if one of `places` is it. Says how many are then in sight, or null if it isn't there. */
function besideCanon(rows, places, most) {
  const i = places.indexOf(CANON)
  if (i < 0) return null
  rows.splice(i + 1, 0, exampleButton())
  return i < most ? most + 1 : most
}

/** The first few, and a button for the others. */
function few(all, most) {
  const box = h('div.items', all.slice(0, most))
  return all.length > most ? [box, h('button.link', { press: b => { box.append(...all.slice(most)); b.remove(); box.children[most].focus() } }, `Show ${all.length - most} more`)] : [box]
}

/** The folders of this computer in the window itself, for where there is no other. */
function browser(box) {
  const parts = f => {
    const sep = /\\/.test(f.at) ? '\\' : '/', names = f.at.split(sep).filter(Boolean), root = f.at.startsWith('/') ? '/' : ''
    const to = i => root + names.slice(0, i + 1).join(sep) + (!root && !i ? sep : '')
    return h('nav.path', { 'aria-label': 'Where this is' }, root && h('button.crumb', { press: press(() => look('/')) }, '/'), names.map((n, i) => i === names.length - 1 ? h('b', { 'aria-current': 'true' }, n) : [h('button.crumb', { press: press(() => look(to(i))) }, n), h('span', sep)]))
  }
  const look = async at => {
    const f = await ask('folders', at ? { at } : {}), sep = /\\/.test(f.at) ? '\\' : '/', path = name => f.at.replace(/[\\/]$/, '') + sep + name
    const name = h('input', { placeholder: 'Its name', 'aria-label': 'The name of the new folder', autocomplete: 'off', autocapitalize: 'none' }), make = press(async () => { if (!name.value.trim()) return name.focus(); const r = await act('folder', { at: f.at, name: name.value.trim() }); await look(r.place) })
    name.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); yes.click() } }
    const yes = h('button.btn', { press: make }, 'Make it'), fresh = h('div.row.fresh', { hidden: true }, name, yes)
    box.replaceChildren(h('div.browse', parts(f), h('div.items', list(f.folders).map(x => h('button.item', { press: press(() => look(path(x.name))) }, h('span.sign' + (x.has ? '.has' : x.leads ? '.leads' : ''), { 'aria-hidden': 'true' }), h('span', h('b', x.name), (x.has || x.leads) && h('small', x.has ? 'There is a description in it' : 'It leads to one with a description')))), !list(f.folders).length && h('p.soft', 'There are no folders in this one.')),
      h('div.under-list', fresh, h('div.row', h('button.btn.main', { press: press(() => visit(f.at, { name: f.at.split(sep).pop() })) }, 'Open this one'), h('button.btn', { press: () => { fresh.hidden = !fresh.hidden; if (!fresh.hidden) name.focus() } }, 'New folder')))))
    box.scrollIntoView({ block: 'nearest' })
  }
  return look
}

/** The three ways to open something, typing last. `before` are the projects that were opened before, as they are shown. */
export async function opening({ before, most = 3, noExample } = {}) {
  const at = S.project.looking ? undefined : S.project.kind === 'elsewhere' ? S.project.place : S.project.place.replace(/[\\/][^\\/]+[\\/]?$/, '') || '/'
  const [folders, projects] = await Promise.all([ask('folders').catch(() => null), before ? null : ask('projects').catch(() => null)])
  const near = list(folders?.near), known_ = list(projects).filter(p => p.place !== S.project.place && !near.some(n => n.at === p.place))
  const folderBox = h('div'), waits = h('p.soft', { role: 'status' }), look = browser(folderBox)
  const choose = press(async () => {
    if (folderBox.firstChild) return folderBox.replaceChildren()
    const slow = setTimeout(() => { waits.textContent = 'The window for choosing a folder is open on this computer.' }, 700)
    let r; try { r = await act('choose', at ? { at } : {}) } catch (e) { if (e.code !== 'not_found') throw e; return await look(at) } finally { clearTimeout(slow); waits.textContent = '' }
    if (r?.place) await visit(r.place, { name: r.place.split(/[\\/]/).pop() })
  })
  // A new folder of its own, beside this one or in the person's own folder.
  const home = at ?? folders?.at, name = h('input', { id: 'fresh', placeholder: 'Tea timer', autocomplete: 'off' }), make = h('button.btn.main', { press: press(async () => { if (!name.value.trim()) return name.focus(); const r = await act('folder', { at: home, name: name.value.trim() }); await visit(r.place, { name: name.value.trim() }) }) }, 'Make it')
  name.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); make.click() } }
  const fresh = h('div.new', { hidden: true }, h('label', { for: 'fresh' }, 'What is it called?'), h('div.own', name, make), h('small', 'A folder with this name is made in ', h('code', home || 'your own folder'), '. That costs nothing.'))
  const q = h('input', { id: 'place', placeholder: '/home/me/project, or NAME/PROJECT', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', inputmode: 'url' }), go = h('button.btn', { press: press(() => q.value.trim() ? visit(q.value.trim()) : q.focus()) }, 'Open it')
  q.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go.click() } }
  const rows = [...near.map(found), ...known_.map(known)], inList = !before && !noExample && besideCanon(rows, [...near.map(n => n.at), ...known_.map(p => p.place)], most)
  return h('div.opening',
    before ? [near.length ? h('section', h('h3', 'Nearby'), few(near.map(found), most)) : null, before] : rows.length ? h('section', few(rows, inList || most)) : null,
    noExample || inList ? null : h('div.items', exampleButton()),
    h('section', h('div.row', h('button.btn', { 'aria-expanded': 'false', press: b => { fresh.hidden = !fresh.hidden; b.setAttribute?.('aria-expanded', String(!fresh.hidden)); if (!fresh.hidden) name.focus() } }, 'Start something new'), h('button.btn', { press: choose }, 'Choose a folder…')), fresh, waits, folderBox),
    h('section', h('label', { for: 'place' }, 'Or type it: a folder on this computer, or the address of a project'), h('div.own', q, go), h('small', 'What is opened by its address is only for looking.')))
}

export const projects = {
  title: 'Projects', names: ['projects'],
  async render() {
    const all = list(await ask('projects')), mine = p => p.place === S.project.place
    const off = p => press(async () => { if (await agree({ title: `Take ${p.name} off the list?`, says: ['Nothing is deleted. It comes back when somebody opens it again.'], yes: 'Take it off' })) { await act('forget', { place: p.place }); renew(true) } })
    const line = p => h('div.folder', mine(p) ? h('button.item.place', { press: close }, h('span', h('b', p.name), h('small', short(p.place), `. ${p.how}`, '. You are looking at it now'))) : known(p), h('button.btn', { 'aria-label': `Take ${p.name} off the list`, press: off(p) }, 'Take off'))
    const sorted = [...all].sort((a, b) => !!b.open - !!a.open || ((a.when ?? '') < (b.when ?? '') ? 1 : -1)), lines = sorted.map(line), inList = besideCanon(lines, sorted.map(p => p.place), 8)
    return opening({ noExample: !!inList, before: all.length ? h('section', h('h3', 'Opened before'), few(lines, inList || 8)) : h('p', 'Nothing was opened before.') })
  },
}

/* ---------- starting with nothing ---------- */
const WISH = 'canon-wish'
const wish = { get: () => { try { return sessionStorage.getItem(WISH) || '' } catch { return '' } }, set: v => { try { v == null ? sessionStorage.removeItem(WISH) : sessionStorage.setItem(WISH, v) } catch {} } }
let ownWords = false // somebody would rather begin with a sentence than with the pages that lie there

const unclear = p => h('div.lonely', h('p.say', 'Which page is about the whole?'), h('p', 'It is the one where somebody would begin to read. The app remembers it.'), h('div.items', list(p.choose).map(c => { const id = c?.id ?? c?.page ?? c; return h('button.btn', { press: press(async () => { await act('first', { page: id }); await load() }) }, c?.title || id) })))
function elsewhere(p) {
  const more = h('div')
  opening().then(o => more.replaceChildren(o)).catch(e => more.replaceChildren(h('p.bad', e.message)))
  return h('div.lonely.wide', h('p.say', 'What would you like to do?'), h('p', 'This folder, ', h('code', p.place || ''), ', has nothing to do with software.'), more)
}
const and = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1)
function loose(p, emblem) {
  const names = p.loose.map(x => x.title), one = names.length === 1, some = names.length > 6 ? [...names.slice(0, 5), `${names.length - 5} more`] : names
  const use = press(async () => { const r = await act('new', { pages: true }); await load(); say(r.says, null, { stays: true }) })
  return h('div.lonely.wide', h('p.where', emblem, h('b', 'Canon'), ` in ${folderOf(p)}`), p.kind === 'software' && h('p', 'There is software in this folder too. Nothing that is there will be touched.'),
    h('p.say', `There ${one ? 'is a page' : 'are pages'} here: ${and(some)}. ${one ? 'Is it' : 'Are they'} your description?`),
    h('p', `${one ? 'It is' : 'They are'} copied into `, h('code', 'canon/'), `, with ${one ? 'its folder' : 'their folders'}. The old ${one ? 'one stays where it is' : 'ones stay where they are'}.`),
    h('div.row', h('button.btn.main', { press: use }, one ? 'Use it' : 'Use them'), h('button.btn', { press: () => { ownWords = true; start.again() } }, 'No, begin with a sentence')),
    h('details', h('summary', one ? 'Which file it is' : `Which ${names.length} files they are`), h('ul', p.loose.map(x => h('li', h('code', x.file))))), anotherProject())
}
const folderOf = p => String(p.place || p.name || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop()
function anotherProject() {
  const other = h('div')
  return h('div.other', h('button.btn', { press: press(async () => { if (other.firstChild) return other.replaceChildren(); other.replaceChildren(await opening({ noExample: true })); other.scrollIntoView({ block: 'nearest' }) }) }, 'Open a project'),
    h('button.btn', { press: press(() => visit(CANON, { name: 'Canon' })) }, 'Open Canon’s own description, as an example'), h('div.items', exampleButton()), other)
}
const THREE = [['You write', 'what you want, in plain words.'], ['An AI builds it', 'on this computer.'], ['Every line shows', 'whether it’s true. If not, you change the words and not the code.']]
function ways() { // the roads between the circles
  const s = svg('0 0 930 656')
  s.classList.add('ways'); s.innerHTML = '<path d="M490 210 612 147M749 187 780 241M780 415 749 469M497 415 612 514" fill="none" stroke="currentColor" stroke-width="3"/>'
  return s
}
function empty(p, emblem) {
  const has = p.kind === 'software'
  const words = h('textarea', { rows: has ? 2 : 3, id: 'wish', placeholder: has ? 'It is a game for the terminal, in which a snake grows with everything it eats.' : 'A page that tells my neighbours when the lemons are ripe, and how many are left.', value: wish.get() })
  words.oninput = () => wish.set(words.value)
  const go = press(async () => { const sentence = words.value.trim(); if (!sentence) return words.focus(); await act('new', { sentence }); wish.set(null); words.blur(); await load() })
  words.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); yes.click() } }
  const yes = h('button.btn.main.free', { press: go }, 'Write the first page', h('small', 'It costs nothing'))
  // With nothing there yet, it looks like the picture: a large circle for the wish, and what comes of it around it.
  const round = !has && !p.loose
  return h('div.empty' + (round ? '.round' : ''), h('p.where', emblem, h('b', 'Canon'), ` in ${folderOf(p)}, ${has ? 'a folder with software' : p.loose ? 'a folder with pages' : 'an empty folder'}`),
    round && ways(), h('div.wish', has && h('p.has', 'There is software in this folder, and no description of it. Nothing that is there will be touched.'), h('label.say', { for: 'wish' }, has ? 'What is this software for, in one sentence?' : 'What would you like to make?'), words, yes, p.loose && h('button.link', { press: () => { ownWords = false; start.again() } }, 'Back to the pages that are here')),
    h('div.three', THREE.map(([a, b]) => h('p', h('i'), h('span', h('b', a), ' ', b)))), anotherProject())
}
export const start = {
  again: () => {},
  render(p, emblem) { return p.kind === 'unclear' ? unclear(p) : p.loose && !ownWords ? loose(p, emblem) : p.kind === 'elsewhere' ? elsewhere(p) : empty(p, emblem) },
}
