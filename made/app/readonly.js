// What only looks, such as `canon review`, changes nothing: while it runs, the disk is as if it couldn't be written,
// except for what was named, such as the file for `--page`. The Keeper opens a project the same way for everybody,
// and writes its history and the list of projects when it does; here those writes are refused, as on a disk that is
// read only, and the Keeper goes on without them. Programs that it starts, such as git, are asked not to take locks.
import fs from 'node:fs'
import path from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import { fileURLToPath } from 'node:url'

const allowed = new Set()
let on = false
const full = p => { try { return path.resolve(p instanceof URL ? fileURLToPath(p) : Buffer.isBuffer(p) ? p.toString() : String(p)) } catch { return null } }
const free = p => {
  if (p == null || typeof p === 'number') return true      // a file that was opened already, which was refused if it was for writing
  const at = full(p)
  return at === null || [...allowed].some(one => at === one || at.startsWith(one + path.sep))
}
const there = p => { try { fs.lstatSync(p); return true } catch { return false } }
const forWriting = flags => flags != null && (typeof flags === 'number' ? (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND)) !== 0 : /[wa+]/.test(String(flags)))
// For each way of writing, the arguments that are paths it would change.
const WAYS = {
  writeFile: a => [a[0]], appendFile: a => [a[0]], truncate: a => [a[0]], createWriteStream: a => [a[0]],
  mkdir: a => (there(a[0]) ? [] : [a[0]]), mkdtemp: a => [a[0]],
  rm: a => (there(a[0]) ? [a[0]] : []), rmdir: a => (there(a[0]) ? [a[0]] : []), unlink: a => (there(a[0]) ? [a[0]] : []),
  rename: a => [a[0], a[1]], copyFile: a => [a[1]], cp: a => [a[1]], symlink: a => [a[1]], link: a => [a[1]],
  chmod: a => [a[0]], lchmod: a => [a[0]], chown: a => [a[0]], lchown: a => [a[0]], utimes: a => [a[0]], lutimes: a => [a[0]],
  open: a => (forWriting(a[1]) ? [a[0]] : []),
}
const refusal = (name, p) => Object.assign(new Error(`EROFS: nothing is changed while only looking, ${name} '${p}'`), { code: 'EROFS', errno: -30, syscall: name, path: String(p) })
const blocked = (name, args) => WAYS[name](args).find(p => !free(p))

/** From now on, until the program ends, nothing is written but below `also`. */
export function readOnly(...also) {
  for (const one of also) allow(one)
  process.env.GIT_OPTIONAL_LOCKS = '0'
  if (on) return
  on = true
  for (const name of Object.keys(WAYS)) {
    const sync = name + 'Sync'
    if (name !== 'createWriteStream' && typeof fs[sync] === 'function') { const was = fs[sync]; fs[sync] = function (...args) { const p = blocked(name, args); if (p !== undefined) throw refusal(name, p); return was.apply(this, args) } }
    if (typeof fs[name] === 'function') { const was = fs[name]; fs[name] = function (...args) {
      const p = blocked(name, args)
      if (p === undefined) return was.apply(this, args)
      const done = args.at(-1)
      if (name === 'createWriteStream' || typeof done !== 'function') throw refusal(name, p)
      process.nextTick(done, refusal(name, p))
    } }
    if (typeof fs.promises[name] === 'function') { const was = fs.promises[name]; fs.promises[name] = function (...args) { const p = blocked(name, args); return p === undefined ? was.apply(this, args) : Promise.reject(refusal(name, p)) } }
  }
  syncBuiltinESMExports()
}

/** A file or folder that may be written all the same, such as the page that was asked for. */
export function allow(p) { const at = full(p); if (at) { allowed.add(at); try { allowed.add(fs.realpathSync(path.dirname(at)) + path.sep + path.basename(at)) } catch {} } }
