// Git, used so that nothing in a repository can start a program and nobody is asked for a password.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { refuse, Lock, readJson, toJson, writeFile, exists } from './store.js'
import { sha } from './pages.js'

const quiet = ['--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'log.showSignature=false', '-c', 'core.quotePath=false',
  '-c', 'core.askPass=', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'submodule.recurse=false', '-c', 'fetch.recurseSubmodules=false', '-c', 'diff.external=', '-c', 'log.mailmap=false', '-c', 'color.ui=false']

export function git(args, { cwd, input, env = {}, seconds = 60, protocols = 'none' } = {}) {
  return new Promise((done, fail) => {
    // Who the person is signed in as stays, and which repository somebody else means doesn't.
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') || /^GIT_(SSL|HTTP|CONFIG)_/.test(k)))
    const child = spawn('git', [...quiet, ...args], {
      cwd, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...clean, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: protocols, ...env },
    })
    const out = [], err = []
    const timer = setTimeout(() => { err.push(Buffer.from(`it took longer than ${seconds} seconds`)); child.kill('SIGKILL') }, seconds * 1000)
    child.stdout.on('data', d => out.push(d))
    child.stderr.on('data', d => err.push(d))
    child.stdin.on('error', () => {})
    child.on('error', e => { clearTimeout(timer); fail(Object.assign(e, { said: e.message })) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0) done(Buffer.concat(out))
      else fail(Object.assign(new Error('git'), { said: Buffer.concat(err).toString().trim() || `git ended with ${code}` }))
    })
    child.stdin.end(input)
  })
}

let known
/** Whether there is a git here that can do what the app needs. */
export const haveGit = () => known ??= git(['--version'], { seconds: 10 }).then(b => { const m = /(\d+)\.(\d+)/.exec(b); return !!m && (m[1] > 2 || (+m[1] === 2 && +m[2] >= 20)) }, () => false)

/** The contents of many blobs at once: Map of name to Buffer. */
export async function blobs(cwd, names) {
  const list = [...new Set(names)], out = new Map()
  if (!list.length) return out
  const all = await git(['cat-file', '--batch'], { cwd, input: list.join('\n') + '\n' })
  let at = 0
  for (const name of list) {
    const end = all.indexOf(10, at), head = all.subarray(at, end).toString()
    at = end + 1
    const m = / (\w+) (\d+)$/.exec(head)
    if (!m) continue
    out.set(name, all.subarray(at, at + +m[2]))
    at += +m[2] + 1
  }
  return out
}

/** Every file of a commit that is a file: Map of path to { blob, size, sig }. */
export async function files(cwd, commit) {
  const out = new Map()
  for (const row of (await git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit], { cwd })).toString().split('\0')) {
    const m = /^(\d+) (\w+) (\w+) +(\S+)\t([^]*)$/.exec(row)
    if (m && m[2] === 'blob' && m[1] !== '120000') out.set(m[5], { blob: m[3], sig: m[3], size: +m[4] })
  }
  return out
}

/** The commits that touched these paths, the newest first. */
export async function log(cwd, commit, paths, { max = 100, since } = {}) {
  const text = (await git(['log', commit, '--no-merges', '--no-renames', '--raw', '-z', '--no-abbrev', '--no-ext-diff', '--no-textconv', '--format=%x01%H%x00%cI%x00%ae%x00%B%x02',
    ...(max ? ['-n', String(max)] : []), ...(since ? ['--since=' + since] : []), '--', ...paths.map(p => ':(literal)' + p)], { cwd })).toString()
  return text.split('\x01').slice(1).map(part => {
    const cut = part.indexOf('\x02'), [id, when, email, ...what] = part.slice(0, cut).split('\0')
    const t = part.slice(cut + 1).split('\0').map(s => s.replace(/^\n+/, '')).filter(Boolean), files = []
    for (let i = 0; i + 1 < t.length; i += 2) {
      const m = /^:(\d+) (\d+) (\w+) (\w+) (\w)/.exec(t[i])
      if (m) files.push({ path: t[i + 1], was: /^0+$/.test(m[3]) || m[1] === '120000' ? null : m[3], is: /^0+$/.test(m[4]) || m[2] === '120000' ? null : m[4] })
    }
    return { id, when: new Date(when).toISOString(), email, what: what.join('\0').trim(), files }
  })
}

/** { top, inside, head } if a folder is in a repository, or null. */
export async function repository(place) {
  if (!await haveGit()) return null
  try {
    const top = (await git(['rev-parse', '--show-toplevel'], { cwd: place })).toString().replace(/\n$/, '')
    if (!top) return null
    const inside = path.relative(fs.realpathSync(top), fs.realpathSync(place)).split(path.sep).join('/')
    const head = await git(['rev-parse', '--verify', '-q', 'HEAD^{commit}'], { cwd: place }).then(b => b.toString().trim(), () => null)
    return { top, inside: inside ? inside + '/' : '', head }
  } catch { return null }
}

export const myEmail = cwd => haveGit().then(ok => ok ? git(['config', 'user.email'], { cwd }).then(b => b.toString().trim(), () => '') : '')

/** An address as it may be kept: { address, secret }, or null if this isn't one. A password never stays in it. */
export function address(text) {
  let t = String(text).trim()
  if (/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9_.][\w.-]*$/.test(t) && !t.endsWith('/..') && !t.endsWith('/.')) t = 'https://github.com/' + t
  if (/^git@[A-Za-z0-9][\w.-]*:[\w.~][\w./~+-]*$/.test(t)) return { address: t.replace(/\.git$/, ''), secret: null }
  if (!/^https:\/\//i.test(t)) return null
  let u
  try { u = new URL(t) } catch { return null }
  if (!u.hostname || /[\x00-\x20]/.test(t)) return null
  const secret = u.password || u.username ? Buffer.from(decodeURIComponent(u.username) + ':' + decodeURIComponent(u.password)).toString('base64') : null
  return { address: ('https://' + u.host + u.pathname).replace(/\/+$/, '').replace(/\.git$/, ''), secret }
}
/** Whatever is said about an address, without the passwords in it. */
export const scrub = text => String(text).replace(/(\w+:\/\/)[^\s/@]*@/g, '$1')

export const repositoryName = a => a.replace(/^https:\/\/|^git@/, '').replace(/[^\w.-]+/g, '-').slice(0, 80) + '-' + sha(a).slice(0, 8)

/** A copy of a repository, without its files on the disk. */
export class Copy {
  constructor(home, { address: a, secret }) {
    this.address = a
    this.secret = secret
    this.dir = path.join(home, 'repositories', repositoryName(a))
    this.about = this.dir + '.json'
    this.lock = new Lock(this.dir + '.lock', 0o700)
  }
  state() { return readJson(this.about, {}) }
  has() { return exists(path.join(this.dir, 'HEAD')) && !!this.state().fetched }
  async fetch() {
    const free = await this.lock.take(120000)
    try {
      fs.mkdirSync(path.dirname(this.dir), { recursive: true, mode: 0o700 })
      if (!exists(path.join(this.dir, 'HEAD'))) {
        const next = this.dir + '.new'
        fs.rmSync(next, { recursive: true, force: true })
        await git(['init', '-q', '--bare', '--template=', next])
        fs.rmSync(this.dir, { recursive: true, force: true })
        fs.renameSync(next, this.dir)
      }
      const env = {}
      const n = Number(process.env.GIT_CONFIG_COUNT) || 0
      if (this.secret) Object.assign(env, { GIT_CONFIG_COUNT: String(n + 1), ['GIT_CONFIG_KEY_' + n]: 'http.extraHeader', ['GIT_CONFIG_VALUE_' + n]: 'Authorization: Basic ' + this.secret })
      if (this.address.startsWith('git@')) {
        const own = process.env.GIT_SSH_COMMAND || await git(['config', '--global', 'core.sshCommand']).then(b => b.toString().trim(), () => '')
        env.GIT_SSH_COMMAND = (own || 'ssh') + ' -o BatchMode=yes -o ConnectTimeout=20'
      }
      const net = { cwd: this.dir, env, protocols: 'https:ssh', seconds: 600 }
      const slow = ['-c', 'http.lowSpeedLimit=500', '-c', 'http.lowSpeedTime=20']
      const before = this.state()
      const heads = (await git([...slow, 'ls-remote', '--symref', '--', this.address, 'HEAD', 'refs/heads/*'], { ...net, seconds: 60 })).toString()
      const branch = /^ref: refs\/heads\/(\S+)\tHEAD/m.exec(heads)?.[1] ?? before.branch ?? null
      const branches = Object.fromEntries([...heads.matchAll(/^(\w+)\trefs\/heads\/(\S+)$/gm)].map(m => [m[2], m[1]]))
      const newer = JSON.stringify(branches) !== JSON.stringify(before.branches)
      if (newer && Object.keys(branches).length) await git([...slow, 'fetch', '-q', '--no-tags', '--prune', '--no-recurse-submodules', '--no-write-fetch-head', '--', this.address, '+refs/heads/*:refs/heads/*'], net)
      writeFile(this.about, toJson({ address: this.address, branch: branch ?? Object.keys(branches)[0] ?? null, branches, fetched: new Date().toISOString() }), { mode: 0o600 })
      return newer
    } catch (e) {
      if (e.code === 'busy') throw e
      const said = scrub(e.said ?? e.message).split('\n').filter(l => !/^hint:/.test(l)).slice(0, 6).join('\n')
      const sign = /could not read (Username|Password)|Authentication failed|Permission denied|terminal prompts disabled|not found|403|401/i.test(said)
      refuse('failed', `${this.address} can't be fetched. git said: ${said}`, sign
        ? `Look whether the address is right and whether git may read it, with: git ls-remote ${this.address}. If it asks who you are, sign in with git first. Then try again.`
        : 'Look whether the internet can be reached, and try again.')
    } finally { free() }
  }
  /** A folder of one's own with the history, which knows where it came from. Nothing in it starts anything on the way. */
  async clone(to, branch) {
    await git(['clone', '-q', '--template=', '--no-tags', '--no-hardlinks', '--no-recurse-submodules', '--branch', branch, '--', this.dir, to], { protocols: 'file', seconds: 600, env: { GIT_LFS_SKIP_SMUDGE: '1' } })
    await git(['remote', 'set-url', 'origin', this.address], { cwd: to })
  }
  commit(branch) {
    const s = this.state(), name = branch ?? s.branch
    if (!name) refuse('not_found', `There is nothing in ${this.address} yet.`, 'Look at it again when something has been put there.')
    if (!s.branches?.[name]) refuse('not_found', `${this.address} has no branch ${name}.`, 'It has these: ' + Object.keys(s.branches ?? {}).slice(0, 30).join(', '))
    return { branch: name, commit: s.branches[name], fetched: s.fetched, branches: Object.keys(s.branches) }
  }
}
