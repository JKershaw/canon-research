// Saving and reading files so that nothing is lost: a file is there whole, or as it was before.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'

export class Problem extends Error { constructor(message, more = {}) { super(message); Object.assign(this, more) } }

export const sha = data => createHash('sha256').update(data).digest('hex')
export const short = text => sha(text).slice(0, 12)

// What belongs to the person and not to a project: the list of projects, what was agreed to, copies of repositories.
export function home() {
  const dir = process.env.CANON_HOME || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'canon-app')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}
export const mine = (...names) => path.join(home(), ...names)

export function write(file, data, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  let fd
  try {
    fd = fs.openSync(tmp, 'wx', mode ?? 0o666)
    fs.writeFileSync(fd, data)
    try { fs.fsyncSync(fd) } catch { /* some file systems have none */ }
    fs.closeSync(fd); fd = undefined
    if (mode === undefined) { try { fs.chmodSync(tmp, fs.statSync(file).mode & 0o777) } catch { /* a new file */ } }
    fs.renameSync(tmp, file)
  } catch (e) {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* closed */ }
    fs.rmSync(tmp, { force: true })
    throw new Problem(`${path.basename(file)} couldn’t be saved: ${e.message}. Look whether the disk is full, or whether you may write in ${path.dirname(file)}.`)
  }
}
export const writeJson = (file, value, mode) => write(file, JSON.stringify(value, null, 1) + '\n', mode)

// Damaged data is reported and left alone. It is never treated as empty.
export function readJson(file, missing) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return missing; throw new Problem(`${file} can’t be read: ${e.message}`) }
  try { return JSON.parse(text) } catch { throw new Problem(`${file} is damaged, so it was left alone. Mend it, or move it somewhere else, and try again.`, { damaged: file }) }
}

export const inside = (parent, child) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r)) }
export const slashes = p => p.split(path.sep).join('/')

// Every file below a folder, as paths from there. `skip` holds folders that belong to somebody else.
export function files(dir, skip = []) {
  const out = []
  const walk = rel => {
    let list
    try { list = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }) } catch { return }
    for (const e of list) {
      const p = rel ? rel + '/' + e.name : e.name
      if (skip.includes(p)) continue
      if (e.isDirectory()) walk(p); else out.push(p)
    }
  }
  walk('')
  return out.sort()
}
export function fingerprint(file) {
  const s = fs.lstatSync(file)
  if (s.isSymbolicLink()) return 'link:' + fs.readlinkSync(file)
  if (!s.isFile()) return 'other'
  return sha(fs.readFileSync(file))
}
export function manifest(dir, skip) {
  const out = {}
  for (const f of files(dir, skip)) try { out[f] = fingerprint(path.join(dir, f)) } catch { /* gone in the meantime */ }
  return out
}
export function copy(from, to, skip = []) {
  fs.mkdirSync(to, { recursive: true })
  fs.cpSync(from, to, {
    recursive: true, verbatimSymlinks: true, force: true, mode: fs.constants.COPYFILE_FICLONE,
    filter: src => { const r = slashes(path.relative(from, src)); if (skip.includes(r)) return false; const s = fs.lstatSync(src); return s.isFile() || s.isDirectory() || s.isSymbolicLink() },
  })
}
export const empty = (dir, skip) => files(dir, skip).length === 0
export const alive = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
export const wait = ms => new Promise(r => setTimeout(r, ms))
