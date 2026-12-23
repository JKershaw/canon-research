// The list of all projects that were opened before.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Problem, mine, readJson, writeJson } from './store.js'
import * as pages from './pages.js'
import { CANON, Project, count, day } from './project.js'
import { address, copyOf, inBrowser, looksLikeAddress, nameOf } from './git.js'

const FILE = () => mine('projects.json')
const same = (a, b) => (a.address ? a.address.replace(/\.git$/, '') === b.address?.replace(/\.git$/, '') : a.folder === b.folder)
export function entries() {
  const l = readJson(FILE(), null) || [], gone = readJson(mine('settings.json'), {}).no_canon
  return l.some(e => e.address?.replace(/\.git$/, '') === CANON) || gone ? l : [...l, { address: CANON, name: 'Canon', opened: null }]
}
export function remember(p, name) { const was = entries().find(x => same(x, p.look ? { address: p.address } : { folder: p.folder })), e = { ...(p.look ? { address: p.address, ...(p.branch ? { branch: p.branch } : {}) } : { folder: p.folder }), name: name || was?.name || p.name, opened: new Date().toISOString() }; writeJson(FILE(), [e, ...entries().filter(x => !same(x, e))]) }
export function forget(name) {
  const l = entries(), n = String(name).toLowerCase(), hit = l.filter(e => [e.name, e.address, e.folder, e.address && nameOf(e.address), e.folder && path.basename(e.folder)].some(x => x && x.toLowerCase() === n) || (e.folder && path.resolve(name) === e.folder) || (e.address && address(name)?.replace(/\.git$/, '') === e.address.replace(/\.git$/, '')))
  if (!hit.length) throw new Problem(`There is no project called “${name}” on the list.`); if (hit.length > 1) throw new Problem(`Several are called “${name}”. Say which: ${hit.map(e => e.folder || e.address).join(', ')}`)
  if (hit[0].address?.replace(/\.git$/, '') === CANON) { const f = mine('settings.json'); writeJson(f, { ...readJson(f, {}), no_canon: true }) }
  writeJson(FILE(), l.filter(e => e !== hit[0])); return hit[0]
}
// How each stands, in a few words. What can't be read says so, and doesn't stop the others.
const others = but => entries().filter(e => !but || !same(e, but.look ? { address: but.address } : { folder: but.folder }))
export const all = but => others(but).map(standing)
export const short = dir => { const r = path.relative(os.homedir(), dir); return r && !r.startsWith('..') && !path.isAbsolute(r) ? '~' + path.sep + r : dir }
function standing(e) {
  const out = { name: e.name, folder: e.folder, address: e.address, branch: e.branch, place: e.folder ? short(e.folder) : e.address, look: !!e.address, stands: '', last: '', changed: null, colours: 0 }
  try {
    if (e.folder && !fs.existsSync(e.folder)) return { ...out, stands: 'The folder isn’t there any more', gone: true }
    if (e.address && !fs.existsSync(copyOf(e.address)) && e.address.replace(/\.git$/, '') !== CANON) return { ...out, stands: 'It hasn’t been fetched yet' }
    const p = new Project(e), s = p.load(); if (s.empty) return { ...out, stands: e.folder && loose(e.folder).length ? 'It has pages that aren’t in canon/ yet' : e.folder && software(e.folder).length ? 'No description yet' : 'An empty folder' }
    if (s.first) { out.name = s.name; out.stands = words(s); out.colours = s.pages.get(s.first).kids.length } else out.stands = 'It isn’t clear which page is about the whole'
    if (e.folder) { const t = Math.max(...[...s.texts.keys()].map(id => { try { return fs.statSync(p.path(s.dir, id)).mtimeMs } catch { return 0 } })); out.changed = new Date(t).toISOString() } else if (!s.src.shipped) out.changed = when(s)
    if (out.changed) { const d = day(out.changed); out.last = `Changed ${/^\d/.test(d) || (/day$/.test(d) && !/^(to|yester)day$/.test(d)) ? 'on ' : ''}${d}`; out.stands += '. ' + out.last }
    if (s.src.shipped) out.stands = 'As it came with the app'
  } catch (x) { out.stands = 'It can’t be read: ' + x.message.slice(0, 120) }
  return out
}
// What can be opened with one press: folders with a description, two levels down from where the app was started and in the
// home folder, the last changed first, and then those that were opened before.
export function nearby(but, started) {
  const found = new Set(), looked = new Set(), until = Date.now() + 1500, not = but && !but.look && has(but.folder) ? but.folder : null
  const look = (dir, deep) => { if (looked.has(dir + deep) || Date.now() > until) return; looked.add(dir + deep); for (const d of inIt(dir)) { if (d !== not && has(d)) found.add(d); if (deep > 1) look(d, deep - 1) } }
  for (const at of new Set([started, os.homedir()].filter(Boolean).map(real))) look(at, 2)
  return { nearby: [...found].map(folder => standing({ folder, name: path.basename(folder) })).sort((a, b) => (b.changed || '') < (a.changed || '') ? -1 : 1), opened: others(but).filter(e => !e.folder || !found.has(real(e.folder))).map(standing) }
}
const real = d => { try { return fs.realpathSync(d) } catch { return path.resolve(d) } }
const inIt = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.') && !['node_modules', 'canon'].includes(e.name) && !(process.platform === 'darwin' && e.name === 'Library')).map(e => path.join(dir, e.name)) } catch { return [] } }
import { log } from './git.js'
const when = s => { try { return log(s.src.dir, s.src.commit, [s.dir], 1)[0]?.when || null } catch { return null } }
export function words(s) {
  const p = s.parts, n = k => p.reduce((t, x) => t + x[k], 0), is = k => p.filter(x => x.state === k)
  if (n('not_true')) return count(n('not_true'), 'line isn’t true', 'lines aren’t true')
  if (is('changed').length) return p.length === 1 ? 'Changed since it was built' : `${count(is('changed').length, 'part has', 'parts have')} changed since it was built`
  if (p.every(x => x.before || (x.whole && x.state === 'unknown')) && p.some(x => x.before)) return 'It was there already, and nobody has tried it yet'
  if (p.every(x => x.state === 'unknown')) return 'For looking'
  if (p.some(x => x.beside)) return 'It was there before its description'
  if (p.every(x => x.state === 'never_built')) return 'Never built'
  if (is('never_built').filter(x => !x.whole).length) return `${count(is('never_built').filter(x => !x.whole).length, 'part was', 'parts were')} never built`
  if (is('unknown').length) return 'Some of it was there already, and nobody has tried it yet'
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
  const until = Date.now() + 1000, leads = (d, deep) => { const l = Date.now() < until ? inIt(d) : [], hit = l.find(has); if (hit) return path.basename(hit); if (deep > 1) for (const x of l) { const y = leads(x, deep - 1); if (y) return y } return null } // to a folder with a description
  const dir = path.resolve(String(at || os.homedir()).replace(/^~(?=[/\\]|$)/, os.homedir())); let l
  try { l = fs.readdirSync(dir, { withFileTypes: true }) } catch (e) { throw new Problem(`${dir} can’t be opened: ${e.code === 'ENOENT' ? 'it isn’t there' : e.message}.`) }
  const trail = []; for (let d = dir; ; d = path.dirname(d)) { trail.unshift({ name: path.basename(d) || d, path: d }); if (d === path.dirname(d)) break }
  return { path: dir, trail, general: general(dir), canon: has(dir), pages: !has(dir) && written(dir), folders: l.filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map(e => { const p = path.join(dir, e.name), canon = has(p); return { name: e.name, path: p, canon, pages: !canon && written(p), leads: canon ? null : leads(p, 3) } }).sort((a, b) => b.canon - a.canon || a.name.localeCompare(b.name)).slice(0, 500) }
}
export function makeFolder(at, name) {
  const n = String(name || '').trim(); if (!n) throw new Problem('Give the folder a name.')
  if (/[/\\\0]/.test(n) || n.startsWith('.')) throw new Problem('The name of a folder can’t have a slash in it, or begin with a dot.')
  const p = path.join(path.resolve(String(at || os.homedir())), n)
  try { fs.mkdirSync(p) } catch (e) { throw new Problem(e.code === 'EEXIST' ? `There is a “${n}” here already.` : `The folder couldn’t be made: ${e.message}`) }
  return { path: p }
}
// Pages that somebody has written and that don't lie in canon/: any Markdown file but a readme or a licence.
const aPage = f => /\.md$/.test(f) && !f.startsWith('.') && !/^(readme|licen[cs]e)\b/i.test(f)
const written = d => { try { return fs.readdirSync(d, { withFileTypes: true }).some(e => e.isFile() && aPage(e.name)) } catch { return false } }
export function loose(dir) { // as [{ id, title }], the page about the whole first
  const out = [], own = fs.existsSync(path.join(dir, '.canon')) ? ['made', 'data'] : []
  const walk = (rel, deep) => {
    let l; try { l = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }) } catch { return }
    for (const e of l) { const p = rel ? rel + '/' + e.name : e.name; if (out.length > 2000) return; if (e.isFile() && aPage(e.name)) out.push(p); else if (e.isDirectory() && deep < 6 && !e.name.startsWith('.') && e.name !== 'node_modules' && !['canon', ...own].includes(p) && !has(path.join(dir, p))) walk(p, deep + 1) }
  }
  walk('', 0)
  const deep = id => id.split('/').length * 2 - (out.some(x => x.startsWith(id.slice(0, -3) + '/')) ? 1 : 0)
  return out.sort((a, b) => deep(a) - deep(b) || (a < b ? -1 : 1)).map(id => { let t = ''; try { t = pages.read(fs.readFileSync(path.join(dir, id), 'utf8')).title } catch { /* its name will do */ } return { id, title: t || path.posix.basename(id, '.md') } })
}
const has = d => { try { return fs.readdirSync(path.join(d, 'canon')).some(f => f.endsWith('.md') || f === 'canon.json') } catch { return false } }
// A folder that has nothing to do with software. So is one that holds only folders, and projects among them.
const holds = d => { try { const l = fs.readdirSync(d, { withFileTypes: true }).filter(e => !e.name.startsWith('.')); return l.every(e => e.isDirectory()) && l.some(e => has(path.join(d, e.name)) || written(path.join(d, e.name))) } catch { return false } }
export const described = d => has(d) || (!general(d) && loose(d).length > 0)
export function general(dir) {
  const h = os.homedir(); let d = dir; try { d = fs.realpathSync(dir) } catch { /* as it is */ } let r = h; try { r = fs.realpathSync(h) } catch { /* as it is */ }
  return !has(d) && (d === path.parse(d).root || r === d || r.startsWith(d + path.sep) || ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'Movies'].some(x => path.join(r, x) === d) || d === '/tmp' || holds(d))
}
export function software(dir) { try { return fs.readdirSync(dir).filter(f => !f.startsWith('.') && !['canon', 'data', 'made'].includes(f) && !/^(readme|licen[cs]e)\b/i.test(f)) } catch { return [] } }
