// Starting a program with a message, and ending it with everything that it started.
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { files, wait } from '../store.js'

export const MARK = 'CANON_WORKER'
// Every process that carries the mark of this work, also those that have left their parent.
export function marked(mark) {
  const out = [], want = `${MARK}=${mark}`
  if (process.platform === 'linux') {
    let l = []; try { l = fs.readdirSync('/proc') } catch { return out }
    for (const p of l) if (/^\d+$/.test(p) && +p !== process.pid) try { if (fs.readFileSync(`/proc/${p}/environ`, 'latin1').split('\0').includes(want) && !/^\d+ \(.*\) Z/s.test(fs.readFileSync(`/proc/${p}/stat`, 'latin1'))) out.push(+p) } catch { /* gone, or somebody else's */ }
  } else if (process.platform === 'darwin') try { for (const l of execFileSync('ps', ['-axEww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64e6 }).split('\n')) if (l.includes(want)) { const pid = parseInt(l); if (pid && pid !== process.pid) out.push(pid) } } catch { /* no ps */ }
  return out
}
const send = (pid, signal) => { try { process.kill(pid, signal) } catch { /* gone */ } }
export async function end(mark, child) { // asked first, and forced after five seconds
  const group = child?.pid, there = () => (group && isGroup(group)) || marked(mark).length
  const all = signal => { if (group) { send(-group, signal); if (process.versions.webcontainer || process.platform === 'win32') try { child.kill(signal) } catch { /* gone */ } } for (const p of marked(mark)) send(p, signal) }
  if (!there() && !(process.versions.webcontainer && child?.exitCode === null)) return
  all('SIGTERM')
  for (const until = Date.now() + 5000; Date.now() < until && there();) await wait(60)
  if (there()) { all('SIGKILL'); await wait(80); if (there()) all('SIGKILL') }
}
const isGroup = pid => {
  try { process.kill(-pid, 0) } catch { return false }
  if (process.platform !== 'linux') return true
  // What has ended already and only waits to be cleared away doesn't count.
  try { return fs.readdirSync('/proc').some(p => { if (!/^\d+$/.test(p)) return false; try { const m = /^\d+ \([\s\S]*\) (\S) \d+ (\d+)/.exec(fs.readFileSync(`/proc/${p}/stat`, 'latin1')); return m && +m[2] === pid && !'ZX'.includes(m[1]) } catch { return false } }) } catch { return true }
}

const object = text => { const l = text.trimEnd(); const s = l.slice(l.lastIndexOf('\n') + 1).trim(); if (!s.startsWith('{') || !s.endsWith('}')) return null; try { return JSON.parse(s) } catch { return null } }

// Gives { done, stop, look }. `done` gives { answer, cost, ended: 'itself' | 'stopped' | 'time', failed, why }.
export function run({ command, args, shell, folder, message, minutes, env, mark }) {
  const child = spawn(command, args || [], { cwd: folder, shell, detached: process.platform !== 'win32', env: { ...env, [MARK]: mark }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let out = '', err = '', timer, limit, how = null, finish
  const over = new Promise(r => { finish = r })
  child.on('error', e => finish({ problem: e.message }))
  child.stdin.on('error', () => { /* it doesn't read its message */ }); child.stdin.end(message)
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  child.stdout.on('data', d => { out += d; if (out.length > 3e7) out = out.slice(-2e7); clearTimeout(timer); if (object(out)) timer = setTimeout(() => finish({ code: 0, late: true }), 10000) })
  child.stderr.on('data', d => { err = (err + d).slice(-8000) })
  // It has ended when the program has, also if something that it started still holds its output.
  child.on('exit', (code, signal) => setTimeout(() => finish({ code, signal }), 150)); child.on('close', (code, signal) => finish({ code, signal }))
  if (minutes) limit = setTimeout(() => { how ||= 'time'; end(mark, child).then(() => finish({})) }, minutes * 60000)
  const done = over.then(async r => {
    clearTimeout(timer); clearTimeout(limit)
    await end(mark, child)
    const last = object(out), said = last && (typeof last.result === 'string' ? last.result : typeof last.text === 'string' ? last.text : null)
    const cost = last && [last.total_cost_usd, last.cost].find(n => typeof n === 'number' && isFinite(n) && n >= 0)
    const res = { answer: said ?? out.trim(), cost: cost ?? null, ended: how || 'itself', failed: false, why: '' }
    if (how) return res
    const words = (said || err.trim().split('\n').slice(-3).join(' ') || (last ? '' : out.trim().split('\n').slice(-3).join(' '))).slice(0, 600)
    if (r.problem) Object.assign(res, { failed: true, why: 'It couldn’t be started: ' + r.problem })
    else if (last?.is_error) Object.assign(res, { failed: true, why: words || last.subtype || 'It says that it failed.' })
    else if (!r.late && r.code !== 0) Object.assign(res, { failed: true, why: words || (r.signal ? `Something ended it (${r.signal}).` : r.code === 127 ? 'There is no such command.' : `It ended with ${r.code} and said nothing.`) })
    return res
  })
  return {
    done, pid: child.pid,
    stop: () => { how ||= 'stopped'; return end(mark, child).then(() => { finish({}); return done }) },
    look: () => { let n = 0, last = 0; const list = []; for (const f of files(folder)) if (/^(made|tries)\//.test(f) && !f.includes('node_modules/')) try { const t = fs.statSync(path.join(folder, f)).mtimeMs; n++; list.push([t, f]); if (t > last) last = t } catch { /* gone */ } return { files: n, names: list.sort((a, b) => b[0] - a[0]).slice(0, 8).map(e => e[1]), last: last ? new Date(last).toISOString() : null } },
  }
}
