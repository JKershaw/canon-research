// Writes a copy to show: plain files that any web host can serve.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Problem, files, inside, mine, readJson, sha, write } from './store.js'
import { view } from './view.js'
import { UI } from './server.js'

export const WARNING = 'What people have written goes into the copy word for word: the pages, the builders’ notes and the first line of every change. Read them before you show the copy to anybody.'
const seal = v => { const { seal: _, ...rest } = v; return sha(JSON.stringify(rest)) }

export function share(app, folder, { replace = false } = {}) {
  const P = app.project, s = app.ready(), to = path.resolve(folder)
  if (!P.look) for (const d of ['canon', '.canon', '.git', s.places.made, s.places.data]) if (inside(P.path(d), to)) throw new Problem(`The copy can’t be written into ${d}/, because that folder belongs to something else. Name another folder.`)
  if (fs.existsSync(to) && !fs.statSync(to).isDirectory()) throw new Problem(`${to} is a file. Name a folder.`)
  const names = new Set(['Claude Code', ...['build', 'check'].map(k => s.config.workers?.[k]).filter(w => w?.name && w.name !== w.command).map(w => String(w.name))])
  const secret = [P.folder, (() => { try { return fs.realpathSync(P.folder || '/') } catch { return null } })(), mine(), os.homedir(), os.tmpdir()].filter(x => x && x.length > 4).sort((a, b) => b.length - a.length), commands = [...new Set([...Object.values(s.config.workers || {}).flat().map(w => w?.command), app.person()?.command, ...s.jobs.map(j => j.worker).filter(w => w && !names.has(w))].filter(Boolean))]
  const scrub = t => { if (typeof t !== 'string') return t; for (const x of commands) t = t.split(x).join('an AI'); for (const x of secret) t = t.replace(new RegExp(x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\s"\'“”`,;:)]*', 'g'), '…'); return t }
  const v = view(app, { copy: true })
  const job = j => ({ ...j, worker: j.worker === null ? null : names.has(j.worker) ? j.worker : 'an AI', why: scrub(j.why) })
  v.folder = null; v.address = null; v.place = v.name; v.jobs = v.jobs.map(job); delete v.branches; delete v.branch
  for (const p of v.parts) { p.builds = p.builds.map(j => ({ ...job(j), there: false })); for (const l of p.lines) { if (l.saw) l.saw = scrub(l.saw); if (l.before?.saw) l.before.saw = scrub(l.before.saw) } }
  for (const g of v.picture.pages) for (const l of g.lines) if (l.saw) l.saw = scrub(l.saw)
  if (v.explained) v.explained = { ...v.explained, by: names.has(v.explained.by) ? v.explained.by : 'an AI', text: scrub(v.explained.text) }
  for (const k of v.packs) { if (k.source && !/^(https:|git@)/.test(k.source)) k.source = null; k.elsewhere = []; k.newer = null }
  if (v.next) v.next = { ...v.next, text: scrub(v.next.text) }; v.steps = []
  const c = app.changes({ full: true, most: 100 })
  const list = c.list.map(x => ({ id: x.id, when: x.when, message: x.message.split('\n')[0], built: x.built, pages: x.pages.map(p => ({ page: p.page, how: p.how, title: s.pages.get(p.page)?.title || p.page, lines: p.lines })) }))
  const day = new Date().toISOString(), out = new Map(), put = (name, data) => out.set(name, Buffer.isBuffer(data) ? data : Buffer.from(data))
  put('index.html', fs.readFileSync(path.join(UI, 'index.html')))
  for (const f of fs.readdirSync(UI)) if (/\.(js|css)$/.test(f)) put(f, fs.readFileSync(path.join(UI, f)))
  for (const f of files(path.join(UI, 'fonts'))) put('fonts/' + f, fs.readFileSync(path.join(UI, 'fonts', f)))
  for (const f of ['picture/picture.js', 'workbench/bench.js']) if (fs.existsSync(path.join(UI, f))) put(f, fs.readFileSync(path.join(UI, f)))
  for (const r of v.light) for (const t of r.things) for (const x of [t.now, ...(t.sheets || [])]) if (x?.picture && /^[\w.-]+$/.test(x.picture)) { const b = s.src.read('.canon/light/' + x.picture); if (b) put('light/' + x.picture, b) }
  const old = readJson(path.join(to, 'project.json'), null), was = old && old.made_by === 'canon-app' && old.seal === seal(old) ? { ...old.wrote, 'project.json': null } : {}
  const other = []
  for (const [f, b] of [...out, ['project.json', null]]) { const p = path.join(to, f); if (!fs.existsSync(p)) continue; if (f in was && (f === 'project.json' || sha(fs.readFileSync(p)) === was[f])) continue; if (b && sha(fs.readFileSync(p)) === sha(b)) continue; other.push(f) }
  if (other.length && !replace) throw new Problem(`In ${to} there is something that this command didn’t write, or that has changed since: ${other.slice(0, 6).join(', ')}. Name another folder, move it away, or add --replace.`, { missing: ['--replace'] })
  for (const [f, b] of out) write(path.join(to, f), b, 0o644)
  for (const f of Object.keys(was)) if (!out.has(f) && f !== 'project.json') { const p = path.join(to, f); if (inside(to, p) && fs.existsSync(p) && sha(fs.readFileSync(p)) === was[f]) fs.rmSync(p) }
  const project = { made_by: 'canon-app', when: day, state: v, changes: { git: c.git, list }, wrote: Object.fromEntries([...out].map(([f, b]) => [f, sha(b)])) }
  project.seal = seal(JSON.parse(JSON.stringify(project))); write(path.join(to, 'project.json'), JSON.stringify(project), 0o644)
  return { folder: to, files: out.size + 1 }
}
