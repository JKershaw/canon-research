// Reading what git keeps, so that nothing in a repository can start anything, and fetching a project by its address.
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { Problem, mine, short, slashes } from './store.js'

export const inBrowser = !!process.versions.webcontainer
const NOWHERE = process.platform === 'win32' ? 'NUL' : '/dev/null'

// For reading: only our own settings count, neither the person's nor those of the repository.
const quiet = () => ({ PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: NOWHERE, GIT_CONFIG_SYSTEM: NOWHERE, GIT_ATTR_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' })
export function git(dir, args, input) {
  const r = spawnSync('git', ['--git-dir=' + dir, '-c', 'core.quotePath=false', '-c', 'core.hooksPath=' + NOWHERE, ...args], { env: quiet(), cwd: dir, input, maxBuffer: 512e6, timeout: 60000, windowsHide: true })
  if (r.error) throw new Problem(r.error.code === 'ENOENT' ? 'There is no git on this computer.' : 'git: ' + r.error.message)
  if (r.status !== 0) throw new Problem('git: ' + String(r.stderr).trim().split('\n').slice(-2).join(' '))
  return r.stdout
}
export const hasGit = () => { if (inBrowser) return false; const r = spawnSync('git', ['--version'], { env: quiet() }); return !r.error && r.status === 0 }

/* ---------- the history of a folder on this computer ---------- */
// The settings in somebody's .git can start programs. So git never sees them: it is given a folder of our own
// that only borrows the objects, and the names of the branches are read here.
export function tip(folder) { // the newest commit, wherever git keeps it, as { at, common, commit }, or null if there is no git
  if (inBrowser) return null
  let at = path.resolve(folder), dot
  for (;;) { dot = path.join(at, '.git'); if (fs.existsSync(dot)) break; const up = path.dirname(at); if (up === at) return null; at = up }
  try {
    if (fs.statSync(dot).isFile()) dot = path.resolve(at, /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dot, 'utf8'))[1].trim())
    let common = dot; try { common = path.resolve(dot, fs.readFileSync(path.join(dot, 'commondir'), 'utf8').trim()) } catch { /* the usual */ }
    const head = fs.readFileSync(path.join(dot, 'HEAD'), 'utf8').trim(), ref = /^ref:\s*(refs\/[^\s]+)$/.exec(head)
    let commit = ref ? null : head
    if (ref && !ref[1].includes('..')) {
      for (const d of [dot, common]) try { commit ||= fs.readFileSync(path.join(d, ref[1]), 'utf8').trim() } catch { /* packed */ }
      if (!commit) try { for (const l of fs.readFileSync(path.join(common, 'packed-refs'), 'utf8').split('\n')) if (l.endsWith(' ' + ref[1])) commit = l.split(' ')[0] } catch { /* none */ }
    }
    return { at, common, commit: /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit || '') ? commit : null }
  } catch { return null }
}
export function history(folder) {
  const t = tip(folder); if (!t) return null
  const { at, common, commit } = t; if (!commit) return { dir: null, commit: null, prefix: '' }
  try {
    const dir = mine('git', short(common))
    fs.mkdirSync(path.join(dir, 'objects', 'info'), { recursive: true }); fs.mkdirSync(path.join(dir, 'refs'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'HEAD'), 'ref: refs/heads/none\n')
    fs.writeFileSync(path.join(dir, 'config'), commit.length === 64 ? '[core]\n\trepositoryformatversion = 1\n\tbare = true\n[extensions]\n\tobjectformat = sha256\n' : '[core]\n\trepositoryformatversion = 0\n\tbare = true\n')
    fs.writeFileSync(path.join(dir, 'objects', 'info', 'alternates'), path.join(common, 'objects') + '\n')
    // A copy that has only the latest state says where its history begins.
    try { fs.copyFileSync(path.join(common, 'shallow'), path.join(dir, 'shallow')) } catch { fs.rmSync(path.join(dir, 'shallow'), { force: true }) }
    const prefix = slashes(path.relative(fs.realpathSync(at), fs.realpathSync(folder)))
    return { dir, commit, prefix: prefix ? prefix + '/' : '' }
  } catch { return null }
}

/* ---------- what lies in a commit ---------- */
export function list(dir, commit, prefix = '') { // Map from the path to { type, id, mode }
  const out = new Map()
  for (const e of git(dir, ['ls-tree', '-r', '-z', '--full-tree', commit, ...(prefix ? ['--', prefix] : [])]).toString().split('\0')) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(e); if (m && m[2] === 'blob') out.set(m[4], { mode: m[1], id: m[3] })
  }
  return out
}
export function blobs(dir, names) { // several at once, as a Map from the name to its bytes
  const out = new Map(); if (!names.length) return out
  const buf = git(dir, ['cat-file', '--batch'], names.join('\n') + '\n')
  let at = 0
  for (const n of names) {
    const end = buf.indexOf(10, at), head = buf.subarray(at, end).toString(); at = end + 1
    const m = / blob (\d+)$/.exec(head); if (!m) { const o = / (commit|tree|tag) (\d+)$/.exec(head); if (o) at += +o[2] + 1; continue }
    out.set(n, buf.subarray(at, at + +m[1])); at += +m[1] + 1
  }
  return out
}
export function log(dir, commit, paths, max = 300) {
  const text = git(dir, ['log', '-n', String(max), '--no-show-signature', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-status', '--format=%x1e%H%x1f%P%x1f%aI%x1f%B%x1f', commit, '--', ...paths]).toString()
  return text.split('\x1e').slice(1).map(c => {
    const [id, parents, when, message, names] = c.split('\x1f')
    return { id, parent: parents.split(' ')[0] || null, when, message: message.trim(), files: names.trim().split('\n').filter(Boolean).map(l => { const [how, ...f] = l.split('\t'); return { how: how[0], file: f.join('\t') } }) }
  })
}

/* ---------- somebody else's project, by its address ---------- */
export function address(text) { // the address in its usual form without a password, or null
  let s = String(text || '').trim()
  if (/^[\w.-]+\/[\w.-]+$/.test(s) && !s.startsWith('.') && !s.startsWith('-')) s = 'https://github.com/' + s
  if (/^https:\/\//i.test(s)) {
    let u; try { u = new URL(s) } catch { return null }
    if (!u.hostname) return null
    u.username = ''; u.password = ''; u.hash = ''; u.search = ''
    return u.href.replace(/\/+$/, '')
  }
  return /^git@[A-Za-z0-9][\w.-]*:[\w~][\w./~-]*$/.test(s) ? s.replace(/\/+$/, '') : null
}
export const looksLikeAddress = s => /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[\w.-]+@[\w.-]+:/.test(s) || /^[a-z]+::/i.test(s)
export const nameOf = a => a.replace(/\.git$/, '').split(/[/:]/).pop()
export const copyOf = a => mine('repositories', short(a.replace(/\.git$/, '')) + '.git')
const clean = s => String(s).replace(/(\w+:\/\/)[^\s/@]+@/g, '$1')

// Fetches the newest. Git signs in as the person does, and can't ask for anything.
const going = new Map()
export function fetch(a) { // two that ask for the same at once share one fetch
  const k = copyOf(a); if (!going.has(k)) going.set(k, fetchOnce(a).finally(() => going.delete(k)))
  return going.get(k)
}
const whole = dir => ['HEAD', 'objects', 'refs'].every(f => fs.existsSync(path.join(dir, f)))
function fetchOnce(a) {
  if (inBrowser) return Promise.reject(new Problem('In a browser there is no git, so a project can’t be fetched by its address here. Open a folder instead.'))
  const dir = copyOf(a), there = whole(dir)
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -oBatchMode=yes -oConnectTimeout=20' }
  delete env.GIT_DIR; delete env.GIT_WORK_TREE; delete env.GIT_CONFIG_PARAMETERS
  const run = args => new Promise((ok, no) => {
    const p = spawn('git', ['-c', 'core.hooksPath=' + NOWHERE, '-c', 'core.askPass=', '-c', 'protocol.ext.allow=never', '-c', 'credential.interactive=false', '-c', 'http.lowSpeedLimit=100', '-c', 'http.lowSpeedTime=30', '-c', 'gc.auto=0', ...args], { env, cwd: mine(), stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    let said = ''; p.stderr.on('data', d => { said = (said + d).slice(-4000) })
    const t = setTimeout(() => p.kill('SIGKILL'), 10 * 60000)
    p.on('error', e => { clearTimeout(t); no(new Problem(e.code === 'ENOENT' ? 'There is no git on this computer. Install it from https://git-scm.com, or open a folder instead.' : e.message)) })
    p.on('close', c => { clearTimeout(t); c === 0 ? ok() : no(new Problem(`git couldn’t get ${a}. It said: “${heart(clean(said))}” ${advice(said)}`, { git: true })) })
  })
  return (async () => {
    if (there) {
      await run(['--git-dir=' + dir, 'fetch', '--prune', '--no-tags', '--no-recurse-submodules', '--force', '--end-of-options', a, '+refs/heads/*:refs/heads/*'])
      // The branch that the repository shows first can change.
      await run(['--git-dir=' + dir, 'remote', 'set-head', 'origin', '--auto']).catch(() => {})
    } else {
      const tmp = `${dir}.${process.pid}.${Date.now().toString(36)}.tmp`
      fs.mkdirSync(path.dirname(dir), { recursive: true }); if (!there) fs.rmSync(dir, { recursive: true, force: true }) // what is left of one that was cut off
      try { await run(['clone', '--bare', '--no-tags', '--template=', '--end-of-options', a, tmp]); try { fs.renameSync(tmp, dir) } catch (e) { if (!whole(dir)) throw e } } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
    }
  })()
}
const heart = said => { const l = said.trim().split('\n').map(x => x.trim()).filter(x => x && !/^(Cloning into|hint:|warning:)/.test(x)), f = l.filter(x => /^(fatal|error|remote|ERROR)\b/.test(x)); return (f.length ? f : l).slice(-3).join(' ').slice(0, 500) }
function advice(said) {
  if (/could not resolve|unable to access|timed out|connect/i.test(said) && !/40[134]/.test(said)) return 'Look whether you are on the internet, then try again.'
  if (/not found|404|does not appear|does not exist/i.test(said)) return 'Look whether the address is right. If it is private, sign in with git on this computer first, then try again.'
  if (/authenticat|terminal prompts|permission denied|could not read username|403|401|host key/i.test(said)) return 'Sign in with git in a terminal first, so that “git ls-remote” with this address works there. Then try again.'
  return 'Try the same address with “git ls-remote” in a terminal to find out more, then try again.'
}
export function branches(a) {
  const dir = copyOf(a); if (!whole(dir)) return null
  const all = git(dir, ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads']).toString().trim().split('\n').filter(Boolean).map(l => { const i = l.lastIndexOf(' '); return { name: l.slice(0, i), commit: l.slice(i + 1) } })
  let usual = ''; for (const f of ['refs/remotes/origin/HEAD', 'HEAD']) try { usual ||= (/^ref: refs\/(?:heads|remotes\/origin)\/(.+)$/.exec(fs.readFileSync(path.join(dir, f), 'utf8').trim()) || [])[1] || '' } catch { /* not there */ }
  if (!all.some(b => b.name === usual)) usual = all[0]?.name
  return { dir, all, usual }
}
