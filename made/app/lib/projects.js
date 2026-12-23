// The list of all projects that were opened before.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Problem, mine, readJson, writeJson } from './store.js'
import { CANON, Project, count, day } from './project.js'
import { address, copyOf, inBrowser, looksLikeAddress, nameOf } from './git.js'

const FILE = () => mine('projects.json')
const same = (a, b) => (a.address ? a.address.replace(/\.git$/, '') === b.address?.replace(/\.git$/, '') : a.folder === b.folder)
export function entries() {
  const l = readJson(FILE(), null) || [], gone = readJson(mine('settings.json'), {}).no_canon
  return l.some(e => e.address?.replace(/\.git$/, '') === CANON) || gone ? l : [...l, { address: CANON, name: 'Canon', opened: null }]
}
export function remember(p, name) { const e = { ...(p.look ? { address: p.address, ...(p.branch ? { branch: p.branch } : {}) } : { folder: p.folder }), name: name || p.name, opened: new Date().toISOString() }; writeJson(FILE(), [e, ...entries().filter(x => !same(x, e))]) }
export function forget(name) {
  const l = entries(), n = String(name).toLowerCase(), hit = l.filter(e => [e.name, e.address, e.folder, e.address && nameOf(e.address), e.folder && path.basename(e.folder)].some(x => x && x.toLowerCase() === n) || (e.folder && path.resolve(name) === e.folder) || (e.address && address(name)?.replace(/\.git$/, '') === e.address.replace(/\.git$/, '')))
  if (!hit.length) throw new Problem(`There is no project called “${name}” on the list.`); if (hit.length > 1) throw new Problem(`Several are called “${name}”. Say which: ${hit.map(e => e.folder || e.address).join(', ')}`)
  if (hit[0].address?.replace(/\.git$/, '') === CANON) { const f = mine('settings.json'); writeJson(f, { ...readJson(f, {}), no_canon: true }) }
  writeJson(FILE(), l.filter(e => e !== hit[0])); return hit[0]
}
// How each stands, in a few words. What can't be read says so, and doesn't stop the others.
export function all(but) {
  return entries().filter(e => !but || !same(e, but.look ? { address: but.address } : { folder: but.folder })).map(e => {
    const out = { name: e.name, folder: e.folder, address: e.address, branch: e.branch, look: !!e.address, stands: '', changed: null, colours: 0 }
    try {
      if (e.folder && !fs.existsSync(e.folder)) return { ...out, stands: 'The folder isn’t there any more', gone: true }
      if (e.address && !fs.existsSync(copyOf(e.address)) && e.address.replace(/\.git$/, '') !== CANON) return { ...out, stands: 'It hasn’t been fetched yet' }
      const p = new Project(e), s = p.load(); if (s.empty) return { ...out, stands: 'An empty folder' }
      if (!s.first) return { ...out, stands: 'It isn’t clear which page is about the whole' }
      out.name = s.name; out.stands = words(s); out.colours = s.pages.get(s.first).kids.length
      if (e.folder) { const t = Math.max(...[...s.texts.keys()].map(id => { try { return fs.statSync(p.path(s.dir, id)).mtimeMs } catch { return 0 } })); out.changed = new Date(t).toISOString() } else if (!s.src.shipped) out.changed = when(s) 
      if (out.changed) out.stands += `. Changed ${/^\d/.test(day(out.changed)) ? 'on ' : /day$/.test(day(out.changed)) && !/^(to|yester)day$/.test(day(out.changed)) ? 'on ' : ''}${day(out.changed)}`
      if (s.src.shipped) out.stands = 'As it came with the app'
    } catch (x) { out.stands = 'It can’t be read: ' + x.message.slice(0, 120) }
    return out
  })
}
import { log } from './git.js'
const when = s => { try { return log(s.src.dir, s.src.commit, [s.dir], 1)[0]?.when || null } catch { return null } }
export function words(s) {
  const p = s.parts, n = k => p.reduce((t, x) => t + x[k], 0), is = k => p.filter(x => x.state === k)
  if (n('not_true')) return count(n('not_true'), 'line isn’t true', 'lines aren’t true')
  if (is('changed').length) return p.length === 1 ? 'Changed since it was built' : `${count(is('changed').length, 'part has', 'parts have')} changed since it was built`
  if (p.every(x => x.state === 'unknown')) return 'It isn’t known what was built or what is true'
  if (p.every(x => x.state === 'never_built')) return 'Never built'
  if (is('never_built').filter(x => !x.whole).length) return `${count(is('never_built').filter(x => !x.whole).length, 'part was', 'parts were')} never built`
  if (is('perhaps_changed').length) return 'The page about the whole has changed'
  if (is('not_checked').length) return 'Built, and not all of it was tried'
  if (is('to_look_at').length) return 'Something to look at yourself'
  return 'Everything is true'
}
// What somebody typed: a folder here, or the address of a repository.
export function which(text, branch, base = process.cwd()) {
  const t = String(text || '').trim(); if (!t) throw new Problem(inBrowser ? 'Name a folder.' : 'Name a folder, or the address of a git repository.')
  const dir = path.resolve(base, t.replace(/^~(?=[/\\]|$)/, os.homedir()))
  if (!looksLikeAddress(t) && fs.existsSync(dir)) { if (!fs.statSync(dir).isDirectory()) throw new Problem(`${dir} is a file. Name a folder.`); if (branch) throw new Problem('Another branch can only be chosen for a project that is opened by its address.'); return new Project({ folder: dir }) }
  const a = address(t); if (a) return new Project({ address: a, branch: branch || null })
  if (looksLikeAddress(t)) throw new Problem('Only addresses that begin with https:// or git@ are taken.')
  throw new Problem(`There is no folder ${dir}. Make it first, or name another one.`)
}
export function folders(at) { // for looking through the folders
  const dir = path.resolve(String(at || os.homedir()).replace(/^~(?=[/\\]|$)/, os.homedir())); let l
  try { l = fs.readdirSync(dir, { withFileTypes: true }) } catch (e) { throw new Problem(`${dir} can’t be opened: ${e.code === 'ENOENT' ? 'it isn’t there' : e.message}.`) }
  return { path: dir, up: path.dirname(dir) === dir ? null : path.dirname(dir), canon: has(dir), folders: l.filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map(e => ({ name: e.name, path: path.join(dir, e.name), canon: has(path.join(dir, e.name)) })).sort((a, b) => b.canon - a.canon || a.name.localeCompare(b.name)).slice(0, 500) }
}
const has = d => { try { return fs.readdirSync(path.join(d, 'canon')).some(f => f.endsWith('.md') || f === 'canon.json') } catch { return false } }
// A folder that has nothing to do with software.
export function general(dir) {
  const h = os.homedir(); let d = dir; try { d = fs.realpathSync(dir) } catch { /* as it is */ } let r = h; try { r = fs.realpathSync(h) } catch { /* as it is */ }
  return !has(d) && (d === path.parse(d).root || r === d || r.startsWith(d + path.sep) || ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'Movies'].some(x => path.join(r, x) === d) || d === '/tmp')
}
export function software(dir) { try { return fs.readdirSync(dir).filter(f => !f.startsWith('.') && !['canon', 'data', 'made', 'LICENSE'].includes(f)) } catch { return [] } }
