// Programs on this computer: starting one, and ending it with everything that it started.
import { spawn, execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { random, sleep } from './util.js'

const MARK = 'CANON_STARTED'
const windows = process.platform === 'win32'

/** An environment that marks a program and all that it starts, so that they can be found again. */
export function marked(env = {}) {
  const mark = random(12)
  const all = { ...process.env, ...env }
  all[MARK] = process.env[MARK] ? `${process.env[MARK]}:${mark}` : mark
  for (const name of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID']) delete all[name]
  return { mark, env: all }
}

const output = (file, args) => new Promise(done => execFile(file, args, { maxBuffer: 64e6 }, (error, out) => done(out ?? '')))

/** The process ids that carry a mark, are in a group, or come from one of these. */
async function belonging(mark, group) {
  const found = new Set()
  const parents = new Map()
  if (process.platform === 'linux') {
    let ids
    try { ids = readdirSync('/proc').filter(name => /^\d+$/.test(name)) } catch { ids = [] }
    for (const id of ids) {
      try {
        const stat = readFileSync(`/proc/${id}/stat`, 'utf8')
        const [state, parent, pgrp] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
        if (state === 'Z') continue
        parents.set(+id, +parent)
        if (+pgrp === group) found.add(+id)
        else if (readFileSync(`/proc/${id}/environ`, 'latin1').includes(mark)) found.add(+id)
      } catch {}
    }
  } else if (!windows) {
    for (const row of (await output('ps', ['-axEww', '-o', 'pid=,ppid=,pgid=,stat=,command='])).split('\n')) {
      const [, id, parent, pgrp, stat, rest] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(row) ?? []
      if (!id || stat.startsWith('Z')) continue
      parents.set(+id, +parent)
      if (+pgrp === group || rest.includes(mark)) found.add(+id)
    }
  }
  for (let more = true; more;) {
    more = false
    for (const [id, parent] of parents) if (found.has(parent) && !found.has(id)) { found.add(id); more = true }
  }
  found.delete(process.pid)
  return found
}

const signal = (id, name) => { try { process.kill(id, name); return true } catch { return false } }

/** Asks everything that belongs to a mark to end, and forces it after five seconds. */
export async function endAll(mark, group) {
  if (!mark) return
  let left = await belonging(mark, group)
  if (!left.size) return
  for (const id of left) signal(id, 'SIGTERM')
  const until = Date.now() + 5000
  while (Date.now() < until) {
    await sleep(100)
    left = await belonging(mark, group)
    if (!left.size) return
  }
  for (let again = 0; again < 5 && left.size; again++) {
    for (const id of left) signal(id, 'SIGKILL')
    await sleep(100)
    left = await belonging(mark, group)
  }
}

/** When a process began, so that a number that was given out again isn't taken for the old one. */
export async function stampOf(pid) {
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
      const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      // One that has ended stays on the list until somebody clears it away, and in some containers nobody does.
      return rest[0] === 'Z' ? null : `${boot}-${rest[19]}`
    } catch { return null }
  }
  return windows ? null : (await output('ps', ['-o', 'lstart=', '-p', String(pid)])).trim() || null
}

export async function alive(pid, stamp) {
  if (!pid) return false
  try { process.kill(pid, 0) } catch (error) { if (error.code !== 'EPERM') return false }
  return stamp ? (await stampOf(pid)) === stamp : process.platform !== 'linux' || await stampOf(pid) !== null
}

/**
 * Starts a program with an input and a limit in time.
 * `enough(out)` may say that it is finished although it hasn't ended; ten seconds later it is ended.
 * `finished` gives { how: 'ended' | 'enough' | 'time' | 'stopped', code, out, err }.
 */
export function run({ command, file, args, cwd, env, input = '', minutes, enough }) {
  const { mark, env: all } = marked(env)
  const options = { cwd, env: all, detached: !windows, stdio: ['pipe', 'pipe', 'pipe'] }
  const child = command ? spawn(command, { ...options, shell: true }) : spawn(file, args, options)
  let out = '', err = '', how = null, settle, timer, last
  const keep = (text, more) => { text += more; return text.length > 8e6 ? text.slice(-6e6) : text }
  const exited = new Promise(done => { settle = done })
  const finish = async (why, code) => {
    if (how) return
    how = why
    clearTimeout(timer)
    clearTimeout(last)
    await endAll(mark, child.pid)
    // Where the list of programs can't be read, there is only the one that was started here.
    const there = () => child.pid && child.exitCode === null && child.signalCode === null
    if (there()) child.kill('SIGTERM')
    for (let waited = 0; there() && waited < 5000; waited += 100) await sleep(100)
    if (there()) child.kill('SIGKILL')
    settle({ how, code, out, err })
  }
  child.stdout.setEncoding('utf8').on('data', more => {
    out = keep(out, more)
    if (!enough) return
    clearTimeout(last)
    last = enough(out) ? setTimeout(() => finish('enough', 0), 10000) : null
  })
  child.stderr.setEncoding('utf8').on('data', more => { err = keep(err, more) })
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  child.on('error', error => { err += error.message; finish('ended', 127) })
  child.on('exit', (code, name) => {
    // What it printed last may still be on its way.
    const closed = new Promise(done => child.on('close', done))
    Promise.race([closed, sleep(300)]).then(() => finish('ended', code ?? (name ? 1 : 0)))
  })
  if (minutes) timer = setTimeout(() => finish('time', null), Math.min(minutes * 60000, 2 ** 31 - 1))
  return { finished: exited, stop: () => { finish('stopped', null); return exited }, mark, pid: child.pid }
}
