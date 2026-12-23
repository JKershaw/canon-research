// Everything that the window shows, as one object. A copy to show is the same object in a file.
import fs from 'node:fs'
import path from 'node:path'
import { NUMBERS, OWN, count, list, day, sentence } from './project.js'
import * as packs from './packs.js'
import * as pages from './pages.js'
import * as workers from './workers/index.js'
import * as projects from './projects.js'
import { hasGit, inBrowser } from './git.js'
import { mine, readJson, sha } from './store.js'
import { startLine } from './app.js'

const SAYS = new Map([[true, 'true'], [false, 'not_true'], [null, 'cannot_tell']])
const something = dir => { try { return fs.readdirSync(dir).some(f => !/^notes\.(md|txt)$/i.test(f)) } catch { return false } }

export function pictureOf(app, s) { // what the picture is given
  const P = app.project, news = P.news(s), lights = new Map(P.lights(s).map(l => [l.page, l])), at = new Map()
  for (const p of s.parts) for (const l of p.lines) at.set(l.page + '\n' + l.row, l)
  return { name: s.name, first: s.first, pages: s.order.map(id => {
    const g = s.pages.get(id), l = lights.get(id), fresh = news.lines.get(id), round = l && !l.old ? s.light.rounds.find(r => r.number === l.round) : null
    let n = 0
    const lines = g.lines.map(x => {
      const k = at.get(id + '\n' + x.row), o = { number: k ? k.number : ++n, row: x.row, text: x.text, firm: x.firm }
      if (k && k.answer !== undefined) { o.answer = k.accepted ? 'true' : SAYS.get(k.answer); const saw = k.accepted ? `Accepted as it is: ${sentence(k.accepted)}${k.saw ? ' What was seen: ' + k.saw : ''}` : k.saw; if (saw) o.saw = saw }
      if (fresh?.has(x.text)) o.new = true
      return o
    })
    const open = round ? round.things.filter(t => t.page === id && !t.lines.length).map(t => ({ text: t.ask, ...(t.now?.text ? { decided: t.now.text } : {}) })) : []
    for (const b of g.broken) if (!pages.packName(b.to) || !P.shelf(s).has(pages.packName(b.to))) open.push({ text: `“${b.text}” leads to a page that isn’t written yet.` }) // that is how a link that leads nowhere is marked
    return { id, title: g.title, parent: g.parent, text: g.text, links: g.others, lines, questions: open, ...(news.pages.has(id) ? { new: true } : {}), ...(l ? { light: { by: l.by, loose: l.loose, ...(l.red !== undefined ? { red: l.red } : {}) } } : {}) }
  }) }
}
export function jobView(j) { return { number: j.number, kind: j.kind, part: j.part, pages: j.pages, worker: j.worker, model: j.model, started: j.started, ended: j.ended, state: j.state, why: j.why, cost: j.cost ?? null, dollars: j.dollars, minutes: j.minutes, in_use: !!j.in_use, packs: j.packs || [] } }
export const gitHere = () => inBrowser ? 'no' : hasGit() ? 'yes' : 'missing'
export function view(app, { copy = false } = {}) {
  const P = app.project, s = app.load(), git = gitHere()
  const out = { mode: copy ? 'copy' : P.look ? 'look' : 'own', name: s.name || P.name, folder: P.look ? null : P.folder, place: P.look ? P.address : path.basename(P.folder), address: P.address, branch: s.src?.branch || P.branch, branches: s.src?.branches || [], shipped: !!s.src?.shipped, git, status: 'ok' }
  if (s.missing) return { ...out, status: 'missing' }
  if (s.empty) return { ...out, status: 'empty', software: P.look ? [] : projects.software(P.folder).slice(0, 5), loose: P.look ? [] : projects.loose(P.folder), claude: workers.hasClaude() }
  if (!s.first) return { ...out, status: 'choose', choices: s.choices.map(id => ({ id, title: pages.read(s.texts.get(id)).title || id })) }
  out.picture = pictureOf(app, s); if (P.look && !copy) out.about = P.about(s)
  const next = P.next(s), news = P.news(s), drafts = P.look ? {} : app.drafts()
  out.next = next; out.steps = s.steps
  out.info = Object.fromEntries(s.order.map(id => { const g = s.pages.get(id); return [id, { part: s.owner.get(id)?.name || null, sign: sign(s, id), broken: g.broken.map(b => ({ ...b, pack: pages.packName(b.to) && P.shelf(s).has(pages.packName(b.to)) ? pages.packName(b.to) : null })), pack: pages.packName(id) || null }] }))
  out.parts = s.parts.map(p => ({
    name: p.name, title: p.title, page: p.page, whole: !!p.whole, first: !!p.isWhole, state: p.state, why: p.why, true: p.true, not_true: p.not_true, cannot_tell: p.cannot_tell, accepted: p.accepted, untried: p.untried, cost: p.cost, folder: p.rel,
    changed: p.state === 'changed' ? P.howMuch(s, p) : null, touched: p.changed ? [...p.changed.own, ...p.changed.packs, ...p.changed.whole] : [],
    lines: p.lines.map(l => ({ number: l.number, page: l.page, line: l.line, ...(l.answer !== undefined ? { answer: l.answer } : {}), ...(l.saw ? { saw: l.saw } : {}), ...(l.accepted ? { accepted: l.accepted } : {}), ...(l.before ? { before: l.before } : {}), ...(l.check ? { check: l.check } : {}) })),
    in_use: p.inUse?.number || null, number: p.number || null, built: !!(p.before || (p.whole ? p.number : p.inUse && !p.gone)), old: !!p.old, beside: !!p.beside,
    builds: (p.builds || []).map(j => ({ ...jobView(j), there: !P.look && something(app.dir(j.number, 'made')) })).reverse(),
    notes: notesOf(app, s, p), start: startLine(notesOf(app, s, p)), packs: (p.inUse?.packs || []).map(k => ({ ...k, title: P.shelf(s).get(k.name)?.title || k.name, named: p.named.includes(k.name), refused: p.refused.includes(k.name) })), named: p.named, refused: p.refused,
    leads: s.parts.filter(q => q !== p && !q.whole && !p.whole && p.pages.some(id => s.pages.get(id).leads.some(to => s.owner.get(to) === q))).map(q => q.name),
  }))
  out.jobs = s.jobs.map(jobView).reverse(); out.cost = s.cost
  out.light = s.light.rounds; out.lights = P.lights(s)
  out.packs = packs.all(app).map(k => ({ ...k, text: k.text }))
  out.news = { git: news.git, since: news.since || null, count: news.count, pages: [...news.pages], lines: [...news.lines].map(([id, l]) => ({ page: id, count: l.size })), order: s.order.filter(id => news.pages.has(id) || news.lines.has(id)) }
  out.explained = s.explained ? { when: s.explained.when, by: s.explained.by, text: s.explained.text } : null
  out.meet = s.meet; out.drafts = copy ? {} : drafts
  if (!copy) {
    const w = workers.choose({ role: 'build', setting: s.config.workers?.build, person: app.person(), look: P.look }); out.worker = w.problem ? { problem: w.problem } : { name: workers.nameOf(w), kind: w.kind, model: w.model || null }
    out.claude = workers.hasClaude(); out.running = [...app.software.values()].filter(x => !x.ended).map(x => ({ part: x.part, port: x.address ? +new URL(x.address).port : null }))
  }
  return out
}
function notesOf(app, s, p) { if (p.whole) return ''; const n = p.inUse?.number || p.builds?.filter(j => j.state === 'done').at(-1)?.number; if (!n) return ''; return (s.src.read(`.canon/builds/${n}/notes.md`) || '').toString() }
// How a page stands, always with everything below it.
function sign(s, id) {
  const seen = new Set(), all = [], walk = i => { if (seen.has(i)) return; seen.add(i); all.push(i); s.pages.get(i).kids.forEach(walk) }; walk(id)
  let worst = null
  const ORDER = ['not_true', 'own', 'never_built', 'changed', 'perhaps_changed', 'not_checked', 'to_look_at', 'unknown', 'done'], put = x => { if (worst === null || ORDER.indexOf(x) < ORDER.indexOf(worst)) worst = x }
  for (const i of all) {
    const p = s.owner.get(i); if (!p) continue
    const l = p.lines.filter(l => l.page === i && !l.accepted), built = p.before || (p.whole ? p.number : p.inUse && !p.gone)
    if (!built) { put(p.beside ? 'own' : p.state === 'unknown' ? 'unknown' : 'never_built'); continue }
    if (l.some(x => x.answer === false)) put('not_true')
    if (p.changed?.own.includes(i) || (i === p.page && p.changed?.packs.length)) put('changed'); else if (i === p.page && p.state === 'perhaps_changed') put('perhaps_changed')
    if (l.some(x => x.answer === undefined)) put('not_checked'); if (l.some(x => x.answer === null)) put('to_look_at')
    put('done')
  }
  return worst
}
export const statusOf = (app, s = app.ready()) => ({ // what `canon status --json` prints
  first: s.first, next: app.project.next(s).text,
  parts: s.parts.map(p => ({ name: p.name, page: p.page, state: p.state, why: p.why, lines: p.lines.map(l => ({ number: l.number, page: l.page, line: l.line, ...(l.answer !== undefined ? { answer: l.answer } : {}), ...(l.saw ? { saw: l.saw } : {}), ...(l.accepted ? { accepted: l.accepted } : {}) })), true: p.true, not_true: p.not_true, cannot_tell: p.cannot_tell, accepted: p.accepted, cost: p.cost })),
  working: s.working, cost: s.cost,
})
