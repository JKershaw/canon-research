// The packs of a project: which it uses, which others there are, and keeping them up to date.
import fs from 'node:fs'
import path from 'node:path'
import { Problem, copy, mine, readJson, sha, write, writeJson } from './store.js'
import { CANON, OWN, Project, list } from './project.js'
import { address, fetch, inBrowser, looksLikeAddress } from './git.js'
import * as pages from './pages.js'

const baseFile = P => P.own('packs.json')
export function find(app, name) {
  const s = app.state?.first ? app.state : app.ready(), shelf = app.project.shelf(s), n = String(name).toLowerCase().replace(/^.*\/|\.md$/g, ''), k = shelf.get(n) || shelf.get(n.replace(/\s+/g, '-')) || [...shelf.values()].find(k => k.title.toLowerCase() === n)
  if (!k) throw new Problem(`There is no pack called “${name}”. There are: ${list([...shelf.keys()].sort())}.`)
  return k
}
export function describe(app, k, others = true) {
  const s = app.state, P = app.project, here = []
  for (const g of s.pages?.values() || []) if (g.packs.named.some(h => pages.packName(pages.resolve(g.id, h)) === k.name) && !g.id.startsWith('packs/')) here.push({ page: g.id, title: g.title })
  const parts = (s.parts || []).filter(p => !p.whole), used = parts.filter(p => p.named.includes(k.name) || p.inUse?.packs?.some(x => x.name === k.name)).map(p => p.name), chosen = parts.filter(p => p.inUse?.packs?.some(x => x.name === k.name && x.chosen) && !p.named.includes(k.name) && !p.refused.includes(k.name)).map(p => p.name)
  const elsewhere = []
  if (others) for (const e of readJson(mine('projects.json'), [])) { try { const q = new Project(e); if (q.key === P.key || (e.address && !fs.existsSync(q.outside))) continue; const t = q.load(); if (t.first && !t.shipped) for (const g of t.pages.values()) if (!g.id.startsWith('packs/') && g.packs.named.some(h => pages.packName(pages.resolve(g.id, h)) === k.name)) elsewhere.push({ project: t.name, page: g.title }) } catch { /* that one can't be read */ } }
  return { name: k.name, title: k.title, opening: pages.plain(k.opening), text: k.text, from: k.from, source: s.config.packs?.[k.name] || (k.from === 'canon' ? CANON : null), leads: k.leads, pages: here, parts: used, chosen, elsewhere, again: k.from === 'project' ? used.length : 0, newer: newer(app, k) }
}
export const all = app => { const s = app.state?.first ? app.state : app.ready(); return [...app.project.shelf(s).values()].map(k => describe(app, k, false)).sort((a, b) => (b.parts.length - a.parts.length) || (a.title < b.title ? -1 : 1)) }

function original(app, k, source) { // what it looks like now where it came from
  const from = source || app.state.config.packs?.[k.name]
  if (!from || from.replace(/\.git$/, '') === CANON) { const f = path.join(OWN, 'packs', k.name + '.md'); try { return fs.readFileSync(f) } catch { return null } }
  try { const a = address(from), dir = !a || (!looksLikeAddress(from) && fs.existsSync(path.resolve(app.project.folder, from))) ? path.resolve(app.project.folder, from) : null, q = new Project(dir ? { folder: dir } : { address: a }), t = q.load(); return t.bytes.get('packs/' + k.name + '.md') || null } catch { return null }
}
// Whether the original has changed since it was copied, and whether somebody has changed it here.
export function newer(app, k) {
  if (k.from !== 'project' || app.project.look) return null
  const o = original(app, k); if (!o || sha(o) === sha(k.bytes)) return null
  const base = readJson(baseFile(app.project), {})[k.name], here = base ? base !== sha(k.bytes) : null
  if (base === sha(o)) return null // only here
  if (!app.state.config.packs?.[k.name] && !base) return null // it only has the same name
  return { changed_here: here, lines: pages.difference(k.text, o.toString()) }
}
const remember = (app, name, bytes) => { const f = baseFile(app.project), b = readJson(f, {}); b[name] = sha(bytes); writeJson(f, b) }
function into(app, k, source) { // a copy into canon/packs/, with its finished code
  const s = app.state, dir = app.project.path(s.dir, 'packs')
  write(path.join(dir, k.name + '.md'), k.bytes); const extra = k.root && path.join(k.root, 'packs', k.name); if (extra && fs.existsSync(extra)) copy(extra, path.join(dir, k.name))
  remember(app, k.name, k.bytes); app.config(c => { (c.packs ||= {})[k.name] = source })
}
export function withName(text, id, name, title) { // the page with the pack in its line "Made with"
  const href = path.posix.relative(path.posix.dirname(id), 'packs/' + name + '.md'), link = `[${title}](${href})`, rows = text.replace(new RegExp(`\\n*^Not made with ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.?[ \\t]*$`, 'mi'), '').split('\n')
  const i = rows.findIndex(r => /^(\s*[-*+]\s+)?made with\b/i.test(r) && /\]\(/.test(r))
  if (i < 0) return rows.join('\n').replace(/\s*$/, '') + `\n\nMade with ${link}.\n`
  if (rows[i].includes(`](${href})`)) return rows.join('\n')
  const r = rows[i].replace(/\s*\.?\s*$/, ''), at = r.lastIndexOf(' and [')
  rows[i] = (at > 0 ? r.slice(0, at) + ', ' + r.slice(at + 5) : r) + ` and ${link}.`
  return rows.join('\n')
}
export function keep(app, name, part) {
  app.project.must(); app.ready(app.load()); const k = find(app, name), p = app.part(app.state, part), P = app.project, copied = []
  for (const n of [k.name, ...leadsOf(app, k)]) { const q = P.shelf(app.state).get(n); if (q.from !== 'project') { into(app, q, q.from === 'elsewhere' ? readJson(mine('shelf', 'from.json'), {})[n] || CANON : CANON); copied.push(n) } }
  const g = app.state.pages.get(p.page), text = withName(g.text, p.page, k.name, k.title); if (text !== g.text) { write(P.path(app.state.dir, p.page), text); P.wrote(p.page, text) }
  app.load(); return { pack: k.name, part: p.name, page: p.page, copied }
}
const leadsOf = (app, k) => { const shelf = app.project.shelf(app.state), out = new Set(), go = n => { for (const m of shelf.get(n)?.leads || []) if (!out.has(m) && m !== k.name) { out.add(m); go(m) } }; go(k.name); return [...out] }
export function refuse(app, name, part) { // it isn't to be used
  app.project.must(); app.ready(app.load()); const k = find(app, name), p = app.part(app.state, part), g = app.state.pages.get(p.page)
  if (p.refused.includes(k.name)) return { pack: k.name, part: p.name }
  const text = g.text.replace(/\s*$/, '') + `\n\nNot made with ${k.title}.\n`; write(app.project.path(app.state.dir, p.page), text); app.project.wrote(p.page, text); app.load()
  return { pack: k.name, part: p.name, page: p.page }
}
async function elsewhere(app, from) { // another project: a folder, or the address of a repository
  const dir = path.resolve(app.project.folder, String(from).replace(/^~(?=\/|$)/, process.env.HOME || '~'))
  if (!looksLikeAddress(from) && fs.existsSync(dir)) return { project: new Project({ folder: dir }), source: dir }
  const a = address(from); if (!a) throw new Problem(`“${from}” isn’t a folder here, and not an address that begins with https:// or git@.`)
  if (inBrowser) throw new Problem('In a browser there is no git, so a pack can’t be fetched by its address here. Name a folder instead.')
  await fetch(a); return { project: new Project({ address: a }), source: a }
}
export async function look(app, name, from) { // what is there, before it is taken
  app.project.must(); app.ready(app.load()); const { project, source } = await elsewhere(app, from), s = project.load(); if (!s.texts.size) throw new Problem(`There are no pages in canon/ of ${from}.`)
  const shelf = new Map([...project.shelf(s)].filter(([, k]) => k.from === 'project')); if (!shelf.size) throw new Problem(`There are no packs in canon/packs/ of ${from}.`)
  if (!name) return { source, packs: [...shelf.values()].map(k => ({ name: k.name, title: k.title, opening: pages.plain(k.opening), text: k.text })) }
  const k = shelf.get(String(name).toLowerCase().replace(/^.*\/|\.md$/g, '')) || [...shelf.values()].find(k => k.title.toLowerCase() === String(name).toLowerCase()); if (!k) throw new Problem(`There is no pack called “${name}” in ${from}. There ${shelf.size === 1 ? 'is' : 'are'} ${list([...shelf.keys()])}.`)
  const names = new Set(), go = n => { if (!shelf.has(n) || names.has(n)) return; names.add(n); shelf.get(n).leads.forEach(go) }; go(k.name)
  return { source, name: k.name, shelf, packs: [...names].map(n => { const x = shelf.get(n); return { name: n, title: x.title, opening: pages.plain(x.opening), text: x.text } }) }
}
export async function take(app, name, from) {
  const l = await look(app, name, from); if (!l.name) throw new Problem(`Say which pack: ${list(l.packs.map(p => p.name))}. For example: canon pack ${l.packs[0].name} --from ${from}`)
  const mineNow = app.project.shelf(app.state), done = [], same = []
  for (const { name: n } of l.packs) { const k = l.shelf.get(n), own = mineNow.get(n); if (own?.from === 'project') { if (sha(own.bytes) === sha(k.bytes)) { same.push(n); continue } throw new Problem(`There is another pack called “${n}” in canon/packs/ already, so nothing was copied. To take over what has changed there, type: canon pack ${n} --update`) } }
  for (const { name: n } of l.packs) if (!same.includes(n)) {
    const k = l.shelf.get(n); into(app, k, l.source); done.push(n)
    if (!fs.existsSync(path.join(OWN, 'packs', n + '.md'))) { write(mine('shelf', 'packs', n + '.md'), k.bytes); const f = mine('shelf', 'from.json'); writeJson(f, { ...readJson(f, {}), [n]: l.source }) } // other projects have it on their shelf from now on
  }
  app.load(); return { ...l, shelf: undefined, copied: done, same }
}
export async function update(app, name) { // takes over what has changed, but nothing that somebody has changed here
  app.project.must(); app.ready(app.load()); const c = app.state.config.packs || {}, mineNow = [...app.project.shelf(app.state).values()].filter(k => k.from === 'project'), chosen = name ? [find(app, name)] : mineNow, out = { taken: [], left: [], same: [], failed: [] }, got = new Map()
  if (name && chosen[0].from !== 'project') throw new Problem(`${chosen[0].title} isn’t copied into this project, so it is always the newest that you have.`)
  for (const k of chosen) {
    const a = c[k.name], repo = a && a.replace(/\.git$/, '') !== CANON && address(a) && !fs.existsSync(path.resolve(app.project.folder, a)) ? address(a) : null
    if (repo && !got.has(repo)) got.set(repo, await fetch(repo).then(() => null, e => e.message))
    if (repo && got.get(repo)) { out.failed.push({ name: k.name, why: got.get(repo) }); continue }
    const o = original(app, k); if (!o || sha(o) === sha(k.bytes)) { out.same.push(k.name); continue }
    const base = readJson(baseFile(app.project), {})[k.name]
    if (base === sha(o)) { out.same.push(k.name); continue }
    if (base !== sha(k.bytes)) { if (a || base) out.left.push({ name: k.name, why: base ? 'It was changed here as well, so it was left alone.' : 'Nobody knows whether it was changed here, so it was left alone.', lines: pages.difference(k.text, o.toString()) }); else out.same.push(k.name); continue }
    write(app.project.path(app.state.dir, 'packs', k.name + '.md'), o); remember(app, k.name, o); out.taken.push({ name: k.name, lines: pages.difference(k.text, o.toString()) })
  }
  app.load(); return out
}
export function copyIn(app, k) { const shelf = app.project.shelf(app.state); for (const n of [k.name, ...leadsOf(app, k)]) { const q = shelf.get(n); if (q.from !== 'project') into(app, q, q.from === 'elsewhere' ? readJson(mine('shelf', 'from.json'), {})[n] || CANON : CANON) } }
