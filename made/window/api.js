// Asking and doing, over the network, or out of project.json in a copy to show.
export class Refused extends Error { constructor(o) { super(o?.message || 'That didn’t work.'); Object.assign(this, { code: 'failed', next: '' }, o) } }

const KEY = 'canon-word ' + location.pathname
let word = ''
const base = new URL('.', location.href.split('#')[0].split('?')[0])
export const link = { copy: null, state: 'on' } // state: on, gone (the app has ended), out (the word isn't right), old (the app is from before an update)
const watchers = new Set()
export const watch = f => watchers.add(f)
const tell = names => { for (const f of watchers) f(names) }

export function takeWord() { // the word leaves the address at once, and stays as long as the tab is open
  const h = location.hash.slice(1)
  try { word = sessionStorage.getItem(KEY) || word } catch {}
  if (!h) return false
  try { word = decodeURIComponent(h) } catch { word = h }
  try { sessionStorage.setItem(KEY, word) } catch {}
  history.replaceState(history.state, '', location.pathname + location.search)
  return true
}

export async function findCopy() {
  try {
    const r = await fetch(new URL('project.json', base), { cache: 'no-cache' })
    if (!r.ok) return null
    const c = await r.json()
    if (c && c.ask && c.ask.project) link.copy = c
  } catch {}
  return link.copy
}

function state(s) { if (link.state === s) return; const was = link.state; link.state = s; tell(s === 'on' && was !== 'on' ? null : []); if (s !== 'on') again() }

// This window and the app are the same version, or nothing is done between them. The app says which one it is.
let version = 'new'
const headers = () => ({ 'X-Canon': word, 'X-Canon-Version': version })
/** Looks which version has answered. An older app is told apart by what it does send. False if nothing may be done with it. */
function fits(r) {
  const theirs = r.headers.get('X-Canon-Version')
  if (theirs ? r.headers.get('X-Canon-Replaced') : r.headers.get('Cross-Origin-Resource-Policy')) { state('old'); return false }
  if (theirs && version === 'new') version = theirs
  // The app was updated, and this window is from before. What was written and not saved is kept, so it is only loaded again.
  if (theirs && theirs !== version) { location.reload(); return false }
  return true
}

async function send(path, options = {}) {
  let r
  try { r = await fetch(new URL(path, base), { cache: 'no-store', ...options, headers: { ...headers(), ...options.headers } }) } catch { if (path.length > 12000) throw new Refused({ code: 'too_large', message: 'This is too long to be sent at once.', next: 'Say it in two goes.' }); state('gone'); throw new Refused({ code: 'gone', message: 'The app has ended, so this couldn’t be done.', next: 'Type canon in the folder of the project. Nothing that you wrote is lost.' }) }
  if (r.status === 401 || r.status === 403) { state('out'); throw new Refused({ code: 'out', message: 'The app doesn’t let this window in.', next: 'Type canon in the folder of the project.' }) }
  if (!fits(r)) throw new Refused({ code: 'gone', message: 'The app was updated, so this wasn’t done.', next: 'Type canon in the folder of the project. Nothing that you wrote is lost.' })
  if ([413, 414, 431].includes(r.status)) throw new Refused({ code: 'too_large', message: 'This is too long to be sent at once.', next: 'Say it in two goes.' })
  let body
  try { body = await r.json() } catch { throw new Refused({ message: 'The app gave an answer that can’t be read.', next: 'Try it again.' }) }
  if (!r.ok || (body && body.error)) throw new Refused(body?.error)
  return body
}

const copied = {
  status: (a, i) => i.page ? { ...a.status, next: null } : a.status,
  bench: (a, i) => a.bench?.[i.page], job: (a, i) => a.job?.[i.number], versions: (a, i) => a.versions?.[i.page] || [],
  packs: (a, i) => i.name ? (a.packs || []).filter(p => p.name === i.name) : a.packs || [],
  find(a, i) {
    const w = i.words.toLowerCase().split(/\s+/).filter(Boolean)
    return a.project.pages.flatMap(p => (p.lines || []).filter(l => w.every(x => l.text.toLowerCase().includes(x))).map(l => ({ page: p.id, line: l.number, text: l.text })))
  },
}
export async function ask(name, input = {}) {
  if (link.copy) { const a = link.copy.ask; return (copied[name] ? copied[name](a, input) : a[name]) ?? null }
  return send('ask/' + name + (Object.keys(input).length ? '?input=' + encodeURIComponent(JSON.stringify(input)) : ''))
}
export async function act(name, input = {}) {
  if (link.copy) throw new Refused({ message: 'This is a copy to look at. Nothing can be changed here.', next: '' })
  return send('do/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
}
export function picture(name) { // light/FILE or seen/FILE, and nothing else
  if (typeof name !== 'string' || !/^(light|seen)\/[^?#\\]+$/.test(name) || name.includes('..')) return null
  return new URL(name.split('/').map(encodeURIComponent).join('/'), base).href + (link.copy ? '' : '?word=' + encodeURIComponent(word))
}

let timer = 0
function again() { clearTimeout(timer); timer = setTimeout(listen, link.state === 'on' ? 0 : 1500) }
let stop = null
export async function listen() {
  if (link.copy) return
  stop?.abort(); const mine = stop = new AbortController()
  try {
    const r = await fetch(new URL('news', base), { headers: headers(), cache: 'no-store', signal: mine.signal })
    if (r.status === 401 || r.status === 403) { state('out'); return again() }
    if (!fits(r)) return again()
    if (!r.ok) throw 0
    state('on')
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
    for (let rest = ''; ;) {
      const { value, done } = await reader.read()
      if (done) break
      const lines = (rest + value).split(/\r?\n/); rest = lines.pop()
      for (const l of lines) if (l.startsWith('data:')) { try { const names = JSON.parse(l.slice(5)); if (Array.isArray(names)) tell(names) } catch {} }
    }
  } catch {}
  if (stop !== mine) return
  // The line was cut. Is the app still there?
  try { if (!fits(await fetch(new URL('ask/settings', base), { headers: headers(), cache: 'no-store' }))) return again(); clearTimeout(timer); timer = setTimeout(async () => { await listen() }, 1000); tell(null) } catch { if (link.state === 'gone') again(); else state('gone') }
}
