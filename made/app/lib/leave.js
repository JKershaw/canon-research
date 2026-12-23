// Ending the app everywhere, and taking it off this computer.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mine, readJson, wait, alive, files } from './store.js'
import { ask, BIN } from './server.js'
import * as projects from './projects.js'

// Every project that the app is open for now, as [{ pid, name, place }].
export async function everywhere() {
  let l = []; try { l = fs.readdirSync(mine('projects')) } catch { /* none */ }
  const names = new Map(projects.entries().map(e => [e.folder || e.address, e.name]))
  const found = await Promise.all(l.map(async key => {
    let r = null; try { r = readJson(mine('projects', key, 'running.json'), null) } catch { return null }
    if (!r?.pid || r.pid === process.pid || !r.address || !alive(r.pid)) return null
    try { const n = await ask(r.address, '/api/now'); if (n.app !== 'canon' || n.pid !== r.pid) return null; return { pid: r.pid, name: names.get(n.where) || (n.where ? path.basename(n.where) : r.address), place: !n.where ? r.address : path.isAbsolute(n.where) ? projects.short(n.where) : n.where, address: r.address, file: mine('projects', key, 'running.json') } } catch { return null }
  }))
  return [...new Map(found.filter(Boolean).map(x => [x.pid, x])).values()]
}
// Asks each to end, which stops its work first. Gives those that ended, and those that didn't.
export async function end(list) {
  for (const x of list) try { process.kill(x.pid, 'SIGTERM') } catch { /* gone */ }
  const left = new Set(list)
  for (const until = Date.now() + 15000; left.size && Date.now() < until; await wait(100)) for (const x of left) if (await over(x)) left.delete(x)
  return { ended: list.filter(x => !left.has(x)), left: [...left] }
}
// Its number can stay in use after it has ended, until the computer clears it away. So whether it still answers counts too.
const over = async x => { if (!alive(x.pid)) return true; if (fs.existsSync(x.file)) return false; try { await ask(x.address, '/api/now'); return false } catch { return true } }
// Without its program a process can't do anything right any more. Looked at twice, because an update takes it away for a moment.
export function watchProgram() {
  let gone = 0
  setInterval(() => { gone = fs.existsSync(BIN) ? 0 : gone + 1; if (gone === 2) process.kill(process.pid, 'SIGTERM'); if (gone > 10) process.exit(1) }, 3000).unref()
}

// What the app keeps for the person. Only what it wrote itself is named here, and nothing else is deleted.
const KEPT = [['projects.json', 'the list of projects'], ['projects', 'what was seen, and changes that aren’t saved yet'], ['settings.json', 'the AI that you chose'], ['agreed.json', 'the commands that may run'], ['secrets', 'the words that protect open windows'], ['repositories', 'copies of projects that were opened by their address'], ['git', 'what it needs for reading histories'], ['shelf', 'packs from other places'], ['work', 'folders of the AIs'], ['last-start.txt', 'what the last start said']]
const size = p => { try { const s = fs.lstatSync(p); return s.isDirectory() ? files(p).reduce((t, f) => { try { return t + fs.lstatSync(path.join(p, f)).size } catch { return t } }, 0) : s.size } catch { return 0 } }
export const room = n => n < 1e3 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1e3)} kB` : `${(n / 1e6).toFixed(1)} MB`
export function kept() {
  const l = KEPT.filter(([f]) => fs.existsSync(mine(f))).map(([f, what]) => ({ file: f, what, size: size(mine(f)) }))
  return { folder: mine(), list: l, size: l.reduce((t, x) => t + x.size, 0) }
}
export function forgetAll() { // true if nothing is left there
  const dir = mine(); for (const [f] of KEPT) fs.rmSync(path.join(dir, f), { recursive: true, force: true })
  try { for (const f of fs.readdirSync(dir)) if (/\.\d+\.[0-9a-f]{8}\.tmp$/.test(f)) fs.rmSync(path.join(dir, f), { force: true }) } catch { /* gone */ }
  try { fs.rmdirSync(dir); return true } catch { return !fs.existsSync(dir) }
}
export function memories() { // the projects with a .canon/ in their folder
  const near = projects.nearby(null, process.cwd()), l = [...near.nearby, ...near.opened].filter(e => e.folder && fs.existsSync(path.join(e.folder, '.canon')))
  return [...new Map(l.map(e => [e.folder, { name: e.name, folder: e.folder, place: e.place, size: size(path.join(e.folder, '.canon')) }])).values()]
}
export function uninstall() { // the command that takes away the program itself
  const at = path.dirname(path.dirname(BIN)), q = p => /^[\w@%+=:,./\\-]+$/.test(p) ? p : `"${p}"`, up = path.dirname(at)
  if (path.basename(up) !== 'node_modules') return { folder: at }
  const lib = path.dirname(up), global = path.basename(lib) === 'lib' ? path.dirname(lib) : process.platform === 'win32' && fs.existsSync(path.join(lib, 'canon.cmd')) ? lib : null
  if (!global) return { command: `npm uninstall --prefix ${q(lib)} canon-app` }
  let own = path.dirname(path.dirname(process.execPath)); if (process.platform === 'win32') own = path.join(process.env.APPDATA || os.homedir(), 'npm')
  return { command: global === own ? 'npm uninstall -g canon-app' : `npm uninstall -g --prefix ${q(global)} canon-app` }
}
