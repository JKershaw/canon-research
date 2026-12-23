// The window's address. Only this computer can reach it, and whatever changes something needs the secret word.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { App } from './app.js'
import { Problem, alive, inside, mine, readJson, short, wait, write, writeJson } from './store.js'
import { Project, canonPage, money } from './project.js'
import { TYPES, open as openMade, how as howMade } from './software.js'
import { fetch as fetchRepository, inBrowser } from './git.js'
import { gitHere, pictureOf, view } from './view.js'
import * as packs from './packs.js'
import * as projects from './projects.js'
import * as dialog from './dialog.js'
import * as workers from './workers/index.js'

export const UI = fileURLToPath(new URL('../ui/', import.meta.url)), BIN = fileURLToPath(new URL('../bin/canon.js', import.meta.url))
const secretFile = P => mine('secrets', P.key)

/* ---------- one app at a time for a folder ---------- */
const spots = P => [P.look ? P.own('running.json') : fs.existsSync(P.path('canon')) || fs.existsSync(P.known()) ? P.known('running.json') : null, P.own('running.json')].filter(Boolean)
export async function ask(address, what, body, secret) {
  const r = await globalThis.fetch(address.replace(/\/$/, '') + what, body === undefined ? { signal: AbortSignal.timeout(5000) } : { method: 'POST', headers: { 'content-type': 'application/json', 'x-canon-secret': secret }, body: JSON.stringify(body) })
  const v = await r.json(); if (v.error) throw new Problem(v.error, v.more); return v
}
export async function running(P) { // the app that is at work here, if there is one
  for (const f of spots(P)) {
    let r; try { r = readJson(f, null) } catch { fs.rmSync(f, { force: true }); continue }
    if (!r?.pid || !r.address) continue
    if (r.pid !== process.pid && alive(r.pid)) for (let i = 0; i < 3; i++) try { const n = await ask(r.address, '/api/now'); if (n.key === P.key && n.pid === r.pid) return { ...r, ...n, address: r.address, secret: readJson(secretFile(P), {}).secret } ; break } catch { await wait(200) }
  }
  return null
}
function claim(P, value) { // true if nobody else was quicker
  for (const f of spots(P)) {
    fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n')
    try { fs.linkSync(tmp, f) } catch (e) {
      if (e.code === 'EEXIST') { let r = null; try { r = readJson(f, null) } catch { /* damaged */ } if (r?.pid !== process.pid) { fs.rmSync(tmp, { force: true }); return false } fs.writeFileSync(f, JSON.stringify(value, null, 1) + '\n') } else fs.writeFileSync(f, JSON.stringify(value, null, 1) + '\n') // a file system without links
    }
    fs.rmSync(tmp, { force: true })
  }
  return true
}
const release = P => { for (const f of new Set([...spots(P), P.own('running.json')])) try { if (readJson(f, null)?.pid === process.pid) fs.rmSync(f, { force: true }) } catch { /* not ours */ } }

export class Server {
  constructor(project, { kind = 'window', child = false, home = false } = {}) { Object.assign(this, { project, kind, child, home }); this.boot = randomBytes(6).toString('hex'); this.secret = randomBytes(24).toString('hex'); this.app = new App(project); this.seen = Date.now(); this.fetched = null; this.asked = new Set() }
  // Becomes the app for this folder, or says which one already is.
  async start() {
    const P = this.project
    this.http = http.createServer((q, a) => this.answer(q, a).catch(e => this.fail(a, e)))
    const from = 4100 + parseInt(P.key.slice(0, 6), 16) % 3000 // the same address every time, if it is free
    for (let port = from; ; port = port - from < 20 ? port + 1 : 0) { const ok = await new Promise(r => { const no = e => r(e); this.http.once('error', no); this.http.listen(port, '127.0.0.1', () => { this.http.off('error', no); r(true) }) }); if (ok === true) break; if (!['EADDRINUSE', 'EACCES'].includes(ok.code)) throw new Problem('The app can’t listen on 127.0.0.1: ' + ok.message) }
    this.port = this.http.address().port; this.address = `http://127.0.0.1:${this.port}/`
    for (let i = 0; i < 30; i++) {
      const other = await running(P); if (other) { await this.shut(); return other }
      for (const f of spots(P)) { let r = null; try { r = readJson(f, null) } catch { r = {} } if (r && r.pid !== process.pid && !(r.pid && alive(r.pid) && await answersAs(r, P))) fs.rmSync(f, { force: true }) }
      if (claim(P, { pid: process.pid, address: this.address })) {
        if (!this.home && !P.look && (fs.existsSync(P.path('canon')) || fs.existsSync(P.known()))) { if (fs.existsSync(P.known())) P.prepare(); await this.app.recover() }
        write(secretFile(P), JSON.stringify({ secret: this.secret, address: this.address, pid: process.pid }), 0o600); return null
      }
      await wait(100 + Math.random() * 100)
    }
    await this.shut(); throw new Problem('Another app is just starting in this folder. Try again in a moment.')
  }
  async shut() { // whoever has asked for something gets the answer first, but nobody is waited for longer than three seconds
    const over = new Promise(r => this.http.close(() => r()))
    for (const until = Date.now() + 3000; this.asked.size && Date.now() < until;) await wait(20)
    this.http.closeAllConnections?.(); await over
  }
  async stop() { dialog.end(); await this.app.close(); release(this.project); try { if (readJson(secretFile(this.project), {}).pid === process.pid) fs.rmSync(secretFile(this.project), { force: true }) } catch { /* another one's */ } await this.shut() }

  fail(a, e) { if (!(e instanceof Problem)) console.error(e); if (a.headersSent) return a.end(); const { missing, plan, damaged, look, no_worker, command, files } = e; this.json(a, { error: e.message, more: { missing, plan, damaged, look, no_worker, command, files } }, e instanceof Problem ? 409 : 500) }
  json(a, v, code = 200) { a.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); a.end(JSON.stringify(v)) }
  file(a, f, more = {}) { let b; try { b = fs.readFileSync(f) } catch { a.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('There is nothing here.'); return } a.writeHead(200, { 'content-type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', ...more }); a.end(b) }

  async answer(q, a) {
    const host = String(q.headers.host || '').replace(/:\d+$/, '').toLowerCase()
    if (host !== 'localhost' && host !== '127.0.0.1') { a.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('Only this computer can reach this app.'); return }
    const u = new URL(q.url, 'http://127.0.0.1'), get = k => u.searchParams.get(k) || undefined, p = decodeURIComponent(u.pathname)
    if (q.method === 'POST') return this.post(q, a, p)
    if (q.method !== 'GET' && q.method !== 'HEAD') { a.writeHead(405).end(); return }
    const app = this.app, P = this.project
    if (p === '/' || p === '/index.html') {
      const boot = JSON.stringify({ secret: this.secret, boot: this.boot }).replace(/</g, '\\u003c')
      const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; worker-src blob:; base-uri 'none'; form-action 'none'" + (inBrowser ? '' : "; frame-ancestors 'self'")
      a.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store', 'content-security-policy': csp, 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }); a.end(fs.readFileSync(path.join(UI, 'index.html'), 'utf8').replace('{"copy":true}', () => boot)); return
    }
    if (p === '/api/now') { if (get('window')) { this.idle = 0; if (get('window') === '1') this.seen = Date.now() } return this.json(a, { app: 'canon', where: P.folder || P.address, key: P.key, pid: process.pid, kind: this.kind, boot: this.boot, mark: this.home ? 'home' : P.mark() + (app.version || 0) + (this.trouble || '') + (this.fetched || ''), working: app.progress(), running: [...app.software.values()].filter(x => !x.ended).map(x => x.part) }) }
    if (p === '/api/state') return this.json(a, this.home ? { mode: 'home', status: 'home', git: gitHere(), folder: P.folder, name: 'Canon', projects: projects.all() } : { ...view(app), trouble: this.trouble || null, fetched: this.fetched })
    if (p === '/api/projects') return this.json(a, { projects: projects.all(P) })
    if (p === '/api/nearby') { const l = projects.nearby(P, P.look ? undefined : P.folder); await Promise.all([...l.nearby, ...l.opened].map(openNow)); return this.json(a, l) }
    if (p === '/api/canon') { const c = canonPage(get('page') || ''); if (!c) throw new Problem('Canon has no such page.'); return this.json(a, c) }
    if (p === '/api/folders') return this.json(a, projects.folders(get('path')))
    if (p === '/api/changes') return this.json(a, app.changes({ part: get('part') }))
    if (p === '/api/change') return this.json(a, app.change(get('id')))
    if (p === '/api/pack') { app.ready(); return this.json(a, packs.describe(app, packs.find(app, get('name')))) }
    if (p === '/api/job') { const n = Number(get('number')); app.load(); const j = app.state.jobs.find(j => j.number === n); if (!j) throw new Problem('There is no such build.'); const r = x => app.state.src.read(`.canon/builds/${n}/${x}`)?.toString() || ''; return this.json(a, { message: r('message.md'), answer: r('answer.md'), notes: r('notes.md'), why: j.why }) }
    if (p.startsWith('/light/')) { const f = path.basename(p); if (!/^[\w.-]+\.(png|webp|jpe?g|gif)$/i.test(f)) return this.file(a, ''); const b = (app.state || app.load()).src?.read('.canon/light/' + f); if (!b) return this.file(a, ''); a.writeHead(200, { 'content-type': TYPES[path.extname(f).toLowerCase()], 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' }); return a.end(b) }
    const f = path.join(UI, p.endsWith('/') ? p + 'index.html' : p); if (!inside(UI, f) || p.includes('\0')) return this.file(a, '')
    this.file(a, f)
  }
  async post(q, a, p) {
    this.asked.add(a); for (const e of ['finish', 'close']) a.once(e, () => this.asked.delete(a))
    const given = Buffer.from(String(q.headers['x-canon-secret'] || '')), want = Buffer.from(this.secret)
    if (given.length !== want.length || !timingSafeEqual(given, want)) return this.json(a, { error: 'This needs the word that only the app’s own page was given. Load the page again.', more: { secret: true } }, 403)
    if (p !== '/api/do') return this.json(a, { error: 'There is nothing here.' }, 404)
    let text = ''; for await (const c of q) { text += c; if (text.length > 2e7) throw new Problem('That is too much at once.') }
    let b; try { b = JSON.parse(text); if (!b || typeof b !== 'object') throw 0 } catch { return this.json(a, { error: 'That can’t be read.' }, 400) }
    if (!Object.hasOwn(DO, b.what)) return this.json(a, { error: 'There is nothing of that name.' }, 404)
    this.seen = Date.now(); this.json(a, (await DO[b.what](this, b)) || {}); this.app.version = (this.app.version || 0) + 1
  }
  async newest() { // of a project that is for looking
    try { await fetchRepository(this.project.address); this.trouble = null; this.fetched = new Date().toISOString() } catch (e) { this.trouble = e.message; throw e } finally { this.app.version = (this.app.version || 0) + 1 }
  }
  watch() { // the newest every five minutes while it is in view, and never again by itself after it went wrong
    this.timer = setInterval(() => {
      if (this.project.look && !this.trouble && Date.now() - this.seen < 15000 && Date.now() - Date.parse(this.fetched || 0) > 5 * 60000 && !this.fetching) { this.fetching = true; this.newest().catch(() => {}).finally(() => { this.fetching = false }) }
      this.idle = (this.idle || 0) + 1 // counted, because a computer that was asleep comes back much later
      if (this.child && !this.app.running.size && !this.app.software.size && this.idle > 120) this.stop().then(() => process.exit(0)) // nobody has looked for a while
    }, 5000)
    this.timer.unref?.()
  }
}
// Marks a project on the list that is open now.
export async function openNow(e) { try { if (await running(new Project(e.folder ? { folder: e.folder } : { address: e.address }))) e.open = true } catch { /* it can't be */ } return e }
const answersAs = async (r, P) => { try { return (await ask(r.address, '/api/now')).key === P.key } catch { return false } }

const begun = (app, project) => { claim(project, readJson(project.own('running.json'), null) || {}); projects.remember(project, app.load().name) } // from now on others find it in .canon/
const agreed = b => ({ yes: b.yes === true, trust: b.trust === true, replace: b.replace === true })
const plain = p => ({ ...p, worker: p.worker.problem ? { problem: p.worker.problem } : { name: workers.nameOf(p.worker), kind: p.worker.kind, command: p.worker.command, model: p.worker.model || null, from: p.worker.from }, others: p.others?.map(w => w.problem ? { problem: w.problem } : { name: workers.nameOf(w), model: w.model || null }), replace: p.replace.map(r => ({ ...r, files: r.files.slice(0, 50).map(f => ({ file: f.file, how: f.how })), count: r.files.length })) })
export const planOf = (app, b) => plain(app.plan(b))
// What can be done, for the window and for a command that joins it.
const DO = {
  recover: () => ({}),
  plan: ({ app }, b) => planOf(app, b.work),
  start({ app }, b) {
    const jobs = app.start(b.work, agreed(b))
    if (b.remember) { // the worker that somebody chose in the window
      const w = b.work, c = w.worker && !/^claude( code)?$/i.test(w.worker.trim()), v = c ? { command: w.worker, ...(w.model ? { model: w.model } : {}) } : w.worker || w.model ? { kind: 'claude', ...(w.model ? { model: w.model } : {}) } : null, f = mine('settings.json')
      if (v) { if (c) app.agree(w.worker); if (!app.project.look && w.kind !== 'explain') app.config(x => { const role = w.kind === 'build' ? 'build' : 'check'; x.workers ||= {}; x.workers[role] = v; if (!x.workers[role === 'build' ? 'check' : 'build'] && c) x.workers[role === 'build' ? 'check' : 'build'] = v }); if (c) writeJson(f, { ...readJson(f, {}), worker: v }, 0o600) }
    }
    return { jobs }
  },
  async stop({ app }, b) { return { jobs: await app.stop(b.numbers) } },
  begin({ app, project }, b) { const page = app.begin(b.text); begun(app, project); return { page } },
  take({ app, project }) { const l = app.take(); begun(app, project); return { copied: l } },
  make_folder: (_, b) => projects.makeFolder(b.at, b.name),
  choose({ app }, b) { app.choose(b.first); return {} },
  save: ({ app }, b) => app.savePage(b.page, String(b.text), b.base),
  draft({ app }, b) { app.draft(String(b.page), b.text === null || b.text === undefined ? null : { text: String(b.text), base: b.base ?? null, when: new Date().toISOString() }); return {} },
  accept: ({ app }, b) => app.accept(b.part, Number(b.line), b.why),
  use: ({ app }, b) => app.use(b.part, b.number === undefined || b.number === null ? undefined : Number(b.number), agreed(b)),
  keep: ({ app }, b) => packs.keep(app, b.pack, b.part),
  refuse: ({ app }, b) => packs.refuse(app, b.pack, b.part),
  look_pack: ({ app }, b) => packs.look(app, b.pack, b.from).then(l => ({ ...l, shelf: undefined })),
  take_pack: ({ app }, b) => packs.take(app, b.pack, b.from),
  update_pack: ({ app }, b) => packs.update(app, b.pack),
  copy_pack({ app }, b) { app.ready(app.load()); const k = packs.find(app, b.pack), P = app.project; P.must(); if (k.from !== 'project') packs.copyIn(app, k); app.load(); return {} },
  seen({ app, project }) { project.see(app.ready()); return {} },
  async made({ app }, b) { const one = howMade(app, b.part); if (!one.known && !b.trust) return { ask: one.command, part: one.part }; const x = await openMade(app, b.part, { trust: true }); return { part: x.part, address: x.address, port: x.address ? +new URL(x.address).port : null, said: x.said, ended: x.ended, problem: x.problem || null, command: x.command } },
  async quit({ app }, b) { await app.quit(b.part); return {} },
  async fetch(server) { server.project.look && await server.newest(); return {} },
  choose_folder: (_, b) => dialog.choose(b.at && String(b.at)),
  choose_end() { dialog.end(); return {} },
  forget(_, b) { const e = projects.forget(b.name); return { forgotten: e.name } },
  async open(server, b) { // another project, with an address of its own
    const P = projects.which(b.text, b.branch, server.project.look ? undefined : server.project.folder)
    if (server.home && P.key === server.project.key) { server.home = false; projects.remember(P); return { address: server.address, port: server.port, name: P.name } } // somebody wants to work in this folder all the same
    const was = await running(P)
    if (was) { if (P.look && P.branch) await ask(was.address, '/api/do', { what: 'branch', branch: P.branch }, was.secret); return { address: was.address, port: +new URL(was.address).port, name: P.name } }
    if (P.look && !b.anyway) { try { await fetchRepository(P.address) } catch (e) { if (!fs.existsSync(P.own()) && P.load().missing) throw e } }
    const log = mine('last-start.txt'), out = fs.openSync(log, 'w', 0o600), child = spawn(process.execPath, [BIN, '--in', P.look ? P.address : P.folder, ...(P.branch ? ['--branch', P.branch] : []), '--child'], { detached: true, stdio: ['ignore', out, out], cwd: P.look ? mine() : P.folder }); child.unref(); fs.closeSync(out); let ended = false; child.on('exit', () => { ended = true })
    // `another`: with WebContainers, whatever shows the window opens one of its own for every new address.
    for (let i = 0; i < 300; i++) { const r = await running(P); if (r) { let name; try { name = P.load().name } catch { /* its folder's name will do */ } return { address: r.address, port: +new URL(r.address).port, name: name || P.name, another: inBrowser } } if (ended) break; await wait(100) }
    throw new Problem(`${P.name} couldn’t be opened. ${fs.readFileSync(log, 'utf8').trim().slice(-400)}`)
  },
  branch(server, b) { const P = server.project; if (P.look) { P.branch = b.branch || null; P.cached = null; projects.remember(P) } return {} },
}
