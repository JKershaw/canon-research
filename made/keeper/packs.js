// The shelf: every pack that this person has, and where each came from.
import fs from 'node:fs'
import path from 'node:path'
import { parse, sha, isPack, packName, target } from './pages.js'
import { readText, readJson, writeFile, toJson, walk, refuse, exists } from './store.js'
import { closure } from './model.js'
import { address } from './git.js'

export const CANON = 'https://github.com/JKershaw/canon-research'

function pack(name, text, more) {
  const p = parse(text)
  const made = p.packs.filter(l => /^made (only )?with$/.test(l.how))
  const made_with = [...new Set(made.flatMap(l => [
    ...l.links.map(k => target('packs/' + name + '.md', k.to)).filter(t => t && isPack(t)).map(packName),
    ...l.names.map(n => n.toLowerCase().replace(/\s+/g, '-')),
  ]))]
  return { name, title: p.title ?? name, about: p.about, text, hash: sha(text), made_with, ...more }
}

export function onDisk(dir, from, origin) {
  const out = new Map()
  let names = []
  try { names = fs.readdirSync(dir) } catch {}
  for (const f of names.sort()) if (f.endsWith('.md') && !f.startsWith('.')) {
    const name = f.slice(0, -3), text = readText(path.join(dir, f))
    if (text === null) continue
    out.set(name, pack(name, text, { from: typeof from === 'function' ? from(name) : from, origin, files: () => walk(path.join(dir, name)).keys(), read: async rel => fs.readFileSync(path.join(dir, name, rel)) }))
  }
  return out
}

/** Those that lie in the project itself. */
export function ofProject(m) {
  const out = new Map()
  for (const [id, page] of m.pages) if (/^packs\/[^/]+\.md$/.test(id)) {
    const name = packName(id), at = m.base + '/packs/' + name + '/'
    out.set(name, pack(name, page.text, { hash: page.hash, from: m.config.packs?.[name] ?? null, origin: 'project',
      files: () => [...m.index.keys()].filter(p => p.startsWith(at)).map(p => p.slice(at.length)), read: async rel => (await m.source.many([at + rel])).get(at + rel) }))
  }
  return out
}

export class Shelf {
  constructor(home, shelf) { this.home = path.join(home, 'packs'); this.canonAt = shelf ? path.join(shelf, 'packs') : null; this.list = shelf ? path.join(shelf, 'packs.md') : null }
  sources() { return readJson(path.join(this.home, 'from.json'), {}) }
  canon() { return this.canonAt ? onDisk(this.canonAt, CANON, 'canon') : new Map() }
  taken() { const from = this.sources(); return onDisk(this.home, n => from[n]?.from ?? null, 'taken') }
  /** All of them. The project's own go before those from elsewhere, and those before Canon's. */
  all(m) { return new Map([...this.canon(), ...this.taken(), ...(m ? ofProject(m) : [])]) }
  /** Where a pack in the project came from, as it is there now, or null. */
  origin(m, name) {
    const from = m.config.packs?.[name]
    if (!from) return null
    if (from === CANON) return this.canon().get(name) ?? null
    if (path.isAbsolute(from) && exists(from)) return fromFolder(from).get(name) ?? null
    const taken = this.taken().get(name)
    return taken?.from === from ? taken : null
  }
  /** Keeps packs that were taken from elsewhere, for this person. */
  async keep(packs, from) {
    const list = this.sources()
    for (const p of packs) {
      for (const rel of p.files()) writeFile(path.join(this.home, p.name, rel), await p.read(rel), { mode: 0o600 })
      writeFile(path.join(this.home, p.name + '.md'), p.text, { mode: 0o600 })
      list[p.name] = { from, when: new Date().toISOString() }
    }
    writeFile(path.join(this.home, 'from.json'), toJson(list), { mode: 0o600 })
  }
  /** One list of all packs, beside them in the same folder. */
  page(packs) {
    const own = this.list && readText(this.list), have = new Set(packs.keys()), named = new Set()
    let text = (own ?? '# Packs\n\nEvery pack that there is. Take those that fit what you are making.\n').replace(/\]\(packs\//g, '](')
    text = text.split('\n').filter(row => { const m = /^- \[[^\]]*\]\(([^/)]+)\.md\)/.exec(row); if (!m) return true; if (!have.has(m[1]) || named.has(m[1])) return false; named.add(m[1]); return true }).join('\n')
    const more = [...packs.values()].filter(p => !named.has(p.name)).map(p => `- [${p.title}](${p.name}.md): ${p.about}`)
    if (more.length) text = text.trimEnd() + '\n' + (own ? '\n## Others on this shelf\n' : '') + '\n' + more.join('\n') + '\n'
    return text
  }
}

export function fromFolder(place) {
  const config = readJson(path.join(place, 'canon', 'canon.json'), {})
  const at = [path.join(place, 'canon', String(config.pages ?? ''), 'packs'), path.join(place, 'canon', 'packs'), path.join(place, 'packs')]
  for (const dir of at) if (exists(dir)) return onDisk(dir, place, 'elsewhere')
  return new Map()
}

/** The pack with this name in another project, and those that it leads to. */
export function choose(packs, name, from) {
  if (!packs.has(name)) refuse('not_found', `There is no pack called ${name} in ${from}.`, packs.size ? 'It has these: ' + [...packs.keys()].join(', ') : 'A pack lies in canon/packs/ of a project, as NAME.md.')
  return [...closure([name], packs)].map(n => packs.get(n)).filter(Boolean)
}

export const placeOfPack = text => {
  const full = path.resolve(text)
  if (exists(full)) return { folder: fs.realpathSync(full) }
  const at = address(text)
  if (at) return { repository: at }
  refuse('bad_input', `${text} is neither a folder nor an address.`, 'Give a folder, or an address that begins with https:// or git@.')
}

/** Puts packs on a page's "Made with" line, or on "Made without". `packs` are { name, title, to } with `to` null for one that isn't in the folder. */
export function onLine(text, id, packs, keep) {
  const word = keep ? 'Made with' : 'Made without', eol = text.includes('\r\n') ? '\r\n' : '\n'
  let rows = text.split(/\r\n|\n/)
  const find = how => { const p = parse(rows.join('\n')).packs.find(l => (how === 'without') === /without/.test(l.how) && !/^goes/.test(l.how)); return p ? p.row - 1 : -1 }
  const join = list => (list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list.at(-1))
  const pieces = row => [...rows[row].replace(/^\s*(?:[-*+]\s+)?(?:\*\*)?made (?:only )?with(?:out)?(?:\*\*)?:?\s*/i, '').matchAll(/\[[^\]]*\]\([^)]*\)|[^,\[\]]+?(?=\s*,|\s+and\s+|\.\s*$|\s*$)/g)].map(m => m[0].replace(/^\s*and\s+|^[\s.]+|[\s.]+$/g, '').trim()).filter(s => s && s !== 'and')
  const about = (piece, p) => { const l = /\]\(([^)]*)\)/.exec(piece); return l ? packName(l[1]) === p.name : piece.toLowerCase() === p.title.toLowerCase() || piece.toLowerCase() === p.name }
  const end = row => { let e = row; while (rows[e + 1]?.trim() && !/^\s*([-*+#>|]|\d+[.)]|```)/.test(rows[e + 1])) e++; return e }
  const flat = row => { const e = end(row); if (e > row) rows.splice(row, e - row + 1, rows.slice(row, e + 1).map(r => r.trim()).join(' ')) }
  const other = find(keep ? 'without' : 'with')
  if (other >= 0) {
    flat(other)
    const head = /^(.*?made (?:only )?with(?:out)?(?:\*\*)?:?)\s/i.exec(rows[other])[1], left = pieces(other).filter(x => !packs.some(p => about(x, p)))
    if (left.length !== pieces(other).length) { if (left.length) rows[other] = head + ' ' + join(left) + '.'; else rows.splice(other, rows[other + 1]?.trim() === '' && rows[other - 1]?.trim() === '' ? 2 : 1) }
  }
  const at = find(keep ? 'with' : 'without')
  const fresh = p => (p.to ? `[${p.title}](${p.to})` : p.title)
  if (at >= 0) {
    flat(at)
    const have = pieces(at), add = packs.filter(p => !have.some(x => about(x, p)))
    if (add.length) { const head = /^(.*?made (?:only )?with(?:out)?(?:\*\*)?:?)\s/i.exec(rows[at])[1]; rows[at] = head + ' ' + join([...have, ...add.map(fresh)]) + '.' }
  } else {
    while (rows.length && !rows.at(-1).trim()) rows.pop()
    rows.push('', word + ' ' + join(packs.map(fresh)) + '.', '')
  }
  return rows.join(eol)
}
