// Starting what was made. It never runs on the app's own address, and gets a port of its own.
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { Problem, inside, wait } from './store.js'
import { notesIn, startLine } from './app.js'
import { list } from './project.js'

export const TYPES = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.pdf': 'application/pdf' }
export const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)) }) })
const answers = port => new Promise(ok => { const c = net.connect({ port, host: '127.0.0.1' }); c.on('connect', () => { c.destroy(); ok(true) }); c.on('error', () => ok(false)); c.setTimeout(600, () => { c.destroy(); ok(false) }) })

// Which part, and how it is started, as { part, command, page, folder, data }.
export function how(app, name) {
  const s = app.ready(), P = app.project; P.must()
  const read = p => { const dir = P.path(p.rel); if (!p.there) return null; const n = notesIn(dir); let c = n ? startLine(fs.readFileSync(n, 'utf8')) : null; if (c === null && p.inUse) try { c = startLine(fs.readFileSync(app.dir(p.inUse.number, 'notes.md'), 'utf8')) } catch { /* none */ } if (c === null && fs.existsSync(path.join(dir, 'index.html'))) c = 'index.html'; return { part: p.name, command: c, folder: dir, data: P.path(p.data) } }
  const real = s.parts.filter(p => !p.whole); let one
  const named = name && app.part(s, name)
  if (named && !named.whole) { one = read(named); if (!one && named.beside) throw new Problem(`Your own ${named.name} is started the way you know. This starts a second one, once it was built from these pages: canon build${s.single ? '' : ` "${named.name}"`}`); if (!one) throw new Problem(`${named.name} isn’t built yet. Build it with: canon build${s.single ? '' : ` "${named.name}"`}`) }
  else { const l = real.map(read).filter(Boolean); if (!l.length && s.beside) throw new Problem(`Your own ${s.name} is started the way you know. This starts a second one, once it was built from these pages: canon build`); if (!l.length) throw new Problem('Nothing is built yet. Build it with: canon build'); const c = l.filter(x => x.command); if (c.length > 1) throw new Problem(`Say which part: ${list(c.map(x => x.part))}.`); one = c[0] || l[0] }
  if (one.command === '') throw new Problem(`The builder wrote that ${one.part} can’t be started by itself. What was made is in ${path.relative(P.folder, one.folder)}/.`)
  if (!one.command && s.parts.some(p => p.name === one.part && p.old)) throw new Problem(`${one.part} was there before the app, and nothing says how it is started. Start it the way you know. If the first line of NOTES.md in ${path.relative(P.folder, one.folder)}/ is “Start: COMMAND”, the app can do it.`)
  if (!one.command) throw new Problem(`The builder of ${one.part} didn’t write down how to start it. Read what it wrote with: canon notes${s.single ? '' : ` "${one.part}"`}`)
  one.page = /\.html?$/i.test(one.command) && !/\s/.test(one.command) && fs.existsSync(path.join(one.folder, one.command)); one.known = one.page || app.agreedTo('start: ' + one.command)
  return one
}
function serve(folder, first) { // if it is only a web page, the app serves it
  const root = fs.realpathSync(folder)
  return http.createServer((q, a) => {
    let p; try { p = decodeURIComponent(new URL(q.url, 'http://x').pathname) } catch { a.writeHead(400).end(); return }
    let f = path.join(root, p === '/' ? first : p); try { if (fs.statSync(f).isDirectory()) { if (!p.endsWith('/')) { a.writeHead(302, { location: p + '/' }).end(); return } f = path.join(f, 'index.html') } f = fs.realpathSync(f); if (!inside(root, f)) throw 0; const b = fs.readFileSync(f); a.writeHead(200, { 'content-type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' }).end(q.method === 'HEAD' ? undefined : b) } catch { a.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('There is nothing here.') }
  })
}
// `inherit` is for a terminal, where somebody can type into what was made.
export async function open(app, name, agreed = {}, { inherit = false } = {}) {
  const one = how(app, name), was = app.software.get(one.part); if (was && !was.ended) return was
  if (!one.known && !agreed.trust) throw new Problem(`To start ${one.part}, the builder has named this command: ${one.command}  An AI wrote it, so look at it first. Not agreed to yet: --trust.`, { missing: ['--trust'], command: one.command })
  if (!one.known) app.agree('start: ' + one.command)
  const port = await freePort(), x = { part: one.part, command: one.command, port, address: null, said: '', ended: false }; app.software.set(one.part, x)
  if (one.page) { const s = serve(one.folder, one.command); await new Promise((ok, no) => { s.on('error', no); s.listen(port, '127.0.0.1', ok) }); x.address = `http://127.0.0.1:${port}/`; x.stop = () => new Promise(ok => { x.ended = true; s.closeAllConnections?.(); s.close(ok) }); x.over = new Promise(() => {}); return x }
  fs.mkdirSync(one.data, { recursive: true })
  const child = spawn(one.command, { cwd: one.folder, shell: true, detached: !inherit && process.platform !== 'win32', stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: String(port), DATA_DIR: one.data } })
  const hear = d => { x.said = (x.said + d).slice(-6000) }; child.stdout?.on('data', hear); child.stderr?.on('data', hear)
  x.over = new Promise(ok => { child.on('error', e => { hear(e.message); x.ended = true; x.code = 1; ok(1) }); child.on('exit', c => { x.ended = true; x.code = c ?? 1; ok(x.code) }) })
  const kill = sig => { try { inherit ? child.kill(sig) : process.kill(-child.pid, sig) } catch { try { child.kill(sig) } catch { /* gone */ } } }
  const left = () => { try { process.kill(inherit ? child.pid : -child.pid, 0); return true } catch { return false } }
  x.stop = async () => { kill('SIGTERM'); for (let i = 0; i < 50 && left(); i++) await wait(100); if (left()) kill('SIGKILL'); x.ended = true }
  const until = Date.now() + 20000
  while (Date.now() < until && !x.ended) {
    if (await answers(port)) { x.address = `http://127.0.0.1:${port}/`; break }
    const said = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d+)/.exec(x.said); if (said && await answers(+said[1])) { x.address = `http://127.0.0.1:${said[1]}/`; break }
    await Promise.race([wait(150), x.over])
  }
  if (x.ended && x.code) x.problem = `It ended with ${x.code}.${x.said.trim() ? ' It said: ' + x.said.trim().split('\n').slice(-4).join(' ') : ''}`
  return x
}
