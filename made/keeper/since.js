// What is different about a part since the build that is in use, and whether that one is changed or a new one is made from nothing.
import path from 'node:path'
import { inUse, standing, partNamed, changedSince, namedPacks, above, isThere } from './model.js'
import { parse, sha, changed, packName } from './pages.js'
import { readText } from './store.js'
import { index, versions, kept } from './history.js'

/** So often in a row a build is changed. After that it is made anew, to see whether the pages still say everything. */
const IN_A_ROW = 5
const flat = text => text.replace(/\s*\n\s*/g, ' ').trim()
/** For whoever changes a part: what is different about the packs that it is made with: [{ name, how, rows }]. */
async function packsOf(k, m, use, names, shelf, named) {
  const out = []
  for (const name of names) {
    const id = 'packs/' + name + '.md', now = named.has(name) || m.pages.has(id) ? shelf.get(name)?.text ?? null : null, hash = use.made_from?.[id], had = use.packs?.some(p => p.name === name)
    const base = m.packBase[name], was = !hash ? null : await textOf(k, m, use, id, hash) ?? (base?.hash === hash ? base.text ?? null : null)
    // A pack that is as it was, and that the pages don't name any more, isn't wanted.
    const how = !named.has(name) ? 'gone' : !had ? 'new' : 'changed'
    out.push({ name, how, rows: how === 'changed' && was !== null && now !== null ? changed(was, now) : null })
  }
  return out
}
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1)

/** The text that a page had when it had this hash, or null if nobody has it any more. */
async function textOf(k, m, build, id, hash) {
  const beside = readText(path.join(k.build(build.number), 'pages', id))
  if (beside !== null && sha(beside) === hash) return beside
  for (const e of index(k)) if (e.page === id && e.hash === hash) { const text = kept(k, e); if (text !== null) return text }
  return (await versions(k, m, id).catch(() => [])).find(v => sha(v.text) === hash)?.text ?? null
}

/** The lines of a page that came, went or are different: [{ page, number, was, is }]. */
function differentLines(id, before, now) {
  const old = parse(before).lines.map(l => flat(l.text)), left = [...old]
  const fresh = now.filter(l => { const at = left.indexOf(flat(l.text)); if (at >= 0) left.splice(at, 1); return at < 0 })
  const numbers = new Map(fresh.map(l => [flat(l.text), l.number]))
  return changed(left.join('\n'), fresh.map(l => flat(l.text)).join('\n')).map(c => ({ page: id, number: numbers.get(c.is) ?? null, ...c }))
}

/**
 * { way, why, can, from, of, rows, others, parts }. `way` is `change` or `new`, and `can` says whether it can be changed at all.
 * `rows` are the lines that count: [{ page, number, was, is }], or with `wrong` and `saw` where the software isn't as they say.
 * `packs` is what changed about the packs that it is made with: [{ name, how, rows }].
 * `others` is what changed on the pages about the whole, and `parts` are finished parts that were replaced.
 */
export async function since(k, m, name) {
  const part = partNamed(m, name), use = part.whole ? null : inUse(m, part.name), of = m.lines.get(part.name).length
  const out = { from: use?.number ?? null, of, rows: [], others: [], parts: [], packs: [] }
  const anew = (why, can = false) => ({ ...out, way: 'new', why, can })
  // Whoever knows what it was built from can say so, and then it can be changed.
  const unknown = why => ({ ...anew(why), adopt: true })
  if (!use) return isThere(m, part) ? unknown('nobody knows what the one that is there was built from') : anew('it was never built')
  if (!isThere(m, part) && !k.hasMade(use.number)) return anew('what is in use isn\'t there any more')
  const diff = changedSince(m, part, use), stands = standing(m, part)
  if (!diff.tell) return unknown('nobody can tell what it was built from')
  out.parts = stands.replaced
  const from = use.made_from ?? use.pages_at, lost = []
  for (const id of [...diff.own, ...diff.shared]) {
    // What the page said when somebody last said that it fits, or else when it was built.
    const fits = [use.also_fits?.[id] ?? []].flat().filter(Boolean).at(-1), was = fits ?? from[id]
    const before = was === undefined ? '' : await textOf(k, m, use, id, was) ?? (fits && from[id] ? await textOf(k, m, use, id, from[id]) : null)
    if (before === null) { lost.push(id); continue }
    const now = m.pages.get(id), rows = differentLines(id, before, now ? m.lineOf.get(id) : [])
    if (diff.own.includes(id)) out.rows.push(...rows)
    // Something else than a line, such as a heading, doesn't count, but whoever changes it is told.
    if (diff.shared.includes(id) || !rows.length) out.others.push(...(rows.length ? rows : changed(before, now?.text ?? '').map(c => ({ page: id, number: null, ...c }))))
  }
  if (lost.length) return unknown(`the old words of ${list(lost)} aren't kept any more`)
  const words = out.rows.length
  // A line that is wrong and waits for the owner to decide isn't clear yet.
  const waits = new Set(m.decide.filter(i => ['open', 'later'].includes(i.state)).flatMap(i => (i.about ?? []).map(a => a.page + '\n' + a.line)))
  const wrong = stands.lines.filter(l => l.answer === false && !l.accepted && (l.mend || !waits.has(l.page + '\n' + l.text)) && !out.rows.some(r => r.page === l.page && r.number === l.number))
  out.rows.push(...wrong.map(l => ({ page: l.page, number: l.number, is: l.text, wrong: true, mend: !!l.mend, saw: l.saw ?? null })))

  const shelf = k.shelf.all(m), named = namedPacks(m, above(m, part), shelf).named, had = new Set((use.packs ?? []).map(p => p.name)), first = (use.packs ?? []).filter(p => !p.chosen).map(p => p.name)
  const packs = [...new Set([...diff.packs.map(packName), ...(use.packs ? [...[...named].filter(n => shelf.has(n) && !had.has(n)), ...first.filter(n => !named.has(n))] : [])])]
  out.packs = await packsOf(k, m, use, packs, shelf, named)
  const lines = n => `${n === 1 ? 'one' : n} of its ${of} lines`, gone = out.rows.filter(r => !r.wrong && r.is === null).length, fresh = words - gone
  const count = [fresh && `${lines(fresh)} ${fresh === 1 ? 'is new or has changed' : 'are new or have changed'}`, gone && `${gone === 1 ? 'one line is' : `${gone} lines are`} gone`, wrong.length && `${lines(wrong.length)} ${wrong.length === 1 ? 'isn\'t' : 'aren\'t'} true`].filter(Boolean).join(', and ')
  const other = [out.others.length && `${list([...new Set(out.others.map(o => o.page))])} ${new Set(out.others.map(o => o.page)).size === 1 ? 'has' : 'have'} changed`, out.parts.length && `${list(out.parts)} ${out.parts.length === 1 ? 'is another one' : 'are others'} now`].filter(Boolean).join(', and ')
  if (packs.length) return anew(`${list(packs)}, which it is made with, ${packs.length === 1 ? 'isn\'t' : 'aren\'t'} the same any more`, true)
  if (!out.rows.length && !other) return anew('nothing that it was made from has changed')
  if (out.rows.length * 3 > of) return anew(`${count}, which is more than a third${gone ? ` of the ${of} that it has now` : ''}`, true)
  let row = 0
  for (let j = use; j?.from != null && row < IN_A_ROW; j = m.job(j.from)) row++
  if (row >= IN_A_ROW) return anew(`it was changed ${IN_A_ROW} times in a row, and only making it anew shows whether the pages still say everything`, true)
  return { ...out, way: 'change', why: count ? `only ${count}` : other, can: true }
}
