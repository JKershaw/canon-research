// Writes files so that they appear complete or not at all, several of them together if need be.
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

/** Something that couldn't be done, in the form that every part of the app uses. */
export class Refusal extends Error {
  constructor(code, message, next, more = {}) {
    super(message)
    Object.defineProperty(this, 'message', { value: message, enumerable: true, writable: true, configurable: true })
    Object.assign(this, { code, next: next ?? '' }, more)
  }
}
export const refuse = (code, message, next, more) => { throw new Refusal(code, message, next, more) }

export const exists = p => { try { fs.lstatSync(p); return true } catch { return false } }
const flush = p => { let fd; try { fd = fs.openSync(p, 'r'); fs.fsyncSync(fd) } catch {} finally { if (fd !== undefined) fs.closeSync(fd) } }

export function readText(file) {
  try { return fs.readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e }
}
export function parseJson(text, file, empty) {
  if (text === null || text === undefined) return empty
  const bad = () => refuse('failed', `${file} is damaged, so nothing was read from it and nothing was changed.`, 'Mend it with an editor, or put back an earlier copy of it. If you delete it, what it held is lost.', { file })
  let v
  try { v = JSON.parse(text) } catch { bad() }
  if (empty && (v === null || typeof v !== 'object' || Array.isArray(v) !== Array.isArray(empty))) bad()
  return v
}
export const readJson = (file, empty) => parseJson(readText(file), file, empty)
export const toJson = v => JSON.stringify(v, null, 2) + '\n'

function put(file, data, mode) {
  const fd = fs.openSync(file, 'wx', mode ?? 0o666)
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

/** Writes one file. `temp` is a folder on the same disk where the new one is prepared. */
export function writeFile(file, data, { mode, temp } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: mode ? 0o700 : undefined })
  if (temp) fs.mkdirSync(temp, { recursive: true, mode: mode ? 0o700 : undefined })
  const next = path.join(temp ?? path.dirname(file), '.' + randomBytes(6).toString('hex') + '.tmp')
  try {
    if (!mode) try { mode = fs.statSync(file).mode & 0o777 } catch {}
    put(next, data, mode)
    fs.renameSync(next, file)
  } catch (e) { fs.rmSync(next, { force: true }); throw e }
  flush(path.dirname(file))
}

/** Whether a program is still running. */
export function lives(pid) {
  try { process.kill(pid, 0) } catch (e) { return e.code === 'EPERM' }
  // One that has ended stays on the list until somebody clears it away, and in some containers nobody does.
  try { const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return stat[stat.lastIndexOf(')') + 2] !== 'Z' } catch { return true }
}

export class Lock {
  constructor(file, mode) { this.file = file; this.mode = mode }
  async take(wait = 30000) {
    const until = Date.now() + wait
    for (;;) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: this.mode })
      // The file appears with the number of its owner in it, so nobody sees it empty.
      const own = this.file + '.' + process.pid + randomBytes(3).toString('hex')
      fs.writeFileSync(own, String(process.pid), { mode: 0o600 })
      try { fs.linkSync(own, this.file); return () => fs.rmSync(this.file, { force: true }) } catch (e) {
        if (e.code !== 'EEXIST') try { fs.writeFileSync(this.file, String(process.pid), { flag: 'wx', mode: 0o600 }); return () => fs.rmSync(this.file, { force: true }) } catch (e) { if (e.code !== 'EEXIST') throw e }   // a disk without hard links
      } finally { fs.rmSync(own, { force: true }) }
      if (this.old()) { // whoever had it is gone
        const away = own + '.old'
        try { fs.renameSync(this.file, away); fs.rmSync(away, { force: true }) } catch {}
        continue
      }
      if (Date.now() > until) refuse('busy', 'Another program is changing this project at the moment.', 'Try again in a minute.')
      await sleep(20 + Math.random() * 20)
    }
  }
  old() {
    const pid = Number(readText(this.file))
    if (!pid) return false
    return !lives(pid)
  }
}

/** Several changes that happen together. The plan is on the disk before the first of them,
 *  so a computer that goes off in the middle carries it out at the next start. */
export class Together {
  constructor(root, temp) { this.root = root; this.temp = temp }

  /** changes: { at, data } a file, { at, folder, keep } a prepared folder, { at, gone: true, keep }. `keep` is where the old one goes. */
  commit(changes) {
    if (!changes.length) return
    if (changes.length === 1 && changes[0].data !== undefined) return writeFile(changes[0].at, changes[0].data, { temp: this.temp })
    const at = path.join(this.temp, 'plan-' + Date.now() + '-' + randomBytes(4).toString('hex'))
    fs.mkdirSync(at, { recursive: true })
    const rel = p => path.relative(this.root, p)
    const plan = changes.map((c, i) => {
      const step = { at: rel(c.at) }
      if (c.data !== undefined) { let mode; try { mode = fs.statSync(c.at).mode & 0o777 } catch {} put(path.join(at, String(i)), c.data, mode); step.from = String(i) }
      if (c.folder) { step.from = String(i); step.folder = true; fs.renameSync(c.folder, path.join(at, String(i))) }
      if (c.keep) step.keep = rel(c.keep)
      return step
    })
    flush(at)
    put(path.join(at, 'plan.tmp'), JSON.stringify(plan))
    fs.renameSync(path.join(at, 'plan.tmp'), path.join(at, 'plan.json'))
    flush(at); flush(this.temp)
    this.carryOut(at, plan)
  }

  carryOut(at, plan) {
    let n = 0
    const away = p => { if (exists(p)) fs.renameSync(p, path.join(at, 'old-' + n++ + '-' + randomBytes(3).toString('hex'))) }
    for (const step of plan) {
      const to = path.join(this.root, step.at), from = step.from && path.join(at, step.from)
      if (from && !exists(from)) continue                     // done already
      if (exists(to) && (step.folder || !from)) {
        if (step.keep) { const keep = path.join(this.root, step.keep); away(keep); fs.mkdirSync(path.dirname(keep), { recursive: true }); fs.renameSync(to, keep); flush(path.dirname(keep)) } else away(to)
      }
      if (from) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to) }
      flush(path.dirname(to))
    }
    fs.rmSync(path.join(at, 'plan.json'), { force: true })
    flush(at)
    fs.rmSync(at, { recursive: true, force: true })
  }

  /** What was left in the middle: finished if its plan was complete, and otherwise as if it never began. */
  recover() {
    let names = []
    try { names = fs.readdirSync(this.temp) } catch { return 0 }
    let n = 0
    for (const name of names.sort()) {
      const at = path.join(this.temp, name)
      const text = name.startsWith('plan-') ? readText(path.join(at, 'plan.json')) : null
      if (text) { this.carryOut(at, JSON.parse(text)); n++ } else fs.rmSync(at, { recursive: true, force: true })
    }
    return n
  }
}

/** All files in a folder: Map of path to { size, mode, link }. Links that lead out of it are left out. */
export function walk(root, { hidden = true, skip } = {}) {
  const out = new Map()
  let real
  try { real = fs.realpathSync(root) } catch { return out }
  const into = rel => {
    let list
    try { list = fs.readdirSync(path.join(root, rel), { withFileTypes: true }) } catch { return }
    for (const e of list) {
      const at = rel ? rel + '/' + e.name : e.name
      if (!hidden && e.name.startsWith('.')) continue
      if (skip?.(at)) continue
      if (e.isDirectory()) { into(at); continue }
      const full = path.join(root, at)
      try {
        if (e.isSymbolicLink()) {
          const to = fs.realpathSync(full)
          if (to !== real && !to.startsWith(real + path.sep)) continue
          const s = fs.statSync(full)
          out.set(at, { size: s.size, link: fs.readlinkSync(full), folder: s.isDirectory(), sig: 'link' + s.mtimeMs + s.size })
        } else if (e.isFile()) {
          const s = fs.statSync(full, { bigint: true })
          out.set(at, { size: Number(s.size), mode: Number(s.mode) & 0o777, sig: `${s.mtimeNs}.${s.ctimeNs}.${s.size}.${s.ino}`, when: Number(s.mtimeMs) })
        }
      } catch {}
    }
  }
  into('')
  return out
}

/** Copies a folder without holding up everything else. Links that lead out of it aren't copied. */
export async function copyTree(from, to, options) {
  const files = walk(from, options)
  await fs.promises.mkdir(to, { recursive: true })
  const made = new Set(['.'])
  const list = [...files]
  for (const [rel] of list) { const d = path.dirname(rel); if (!made.has(d)) { made.add(d); fs.mkdirSync(path.join(to, d), { recursive: true }) } }
  let at = 0
  const one = async () => {
    while (at < list.length) {
      const [rel, info] = list[at++]
      const dest = path.join(to, rel)
      if (info.link && !path.isAbsolute(info.link)) await fs.promises.symlink(info.link, dest).catch(e => { if (e.code !== 'EEXIST') throw e })
      else if (!info.folder) { await fs.promises.copyFile(path.join(from, rel), dest, fs.constants.COPYFILE_FICLONE); await fs.promises.chmod(dest, (info.mode ?? 0o644) | 0o200) }
    }
  }
  await Promise.all(Array.from({ length: 16 }, one))
  return files
}
