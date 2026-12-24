// Reads pages: their titles, links, lines and how they belong together.
// Nothing here touches the disk.
import { createHash } from 'node:crypto'
import path from 'node:path/posix'

export const sha = data => createHash('sha256').update(data).digest('hex')

const FENCE = /^\s*(```+|~~~+)/
const BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

function cells(row) {
  let text = row.trim()
  if (text.startsWith('|')) text = text.slice(1)
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1)
  const out = ['']
  let code = false
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) { out[out.length - 1] += text[i] + text[++i]; continue }
    if (text[i] === '`') code = !code
    if (text[i] === '|' && !(code && text.indexOf('`', i) < 0)) { out.push(''); continue }
    out[out.length - 1] += text[i]
  }
  return out.map(c => c.trim())
}

const PACK_LINE = /^(made (?:only )?with(?:out)?|goes well with)\b:?\s*(.*)$/i

/** What a "Made with" line says: { how, links, names }, or null if it is something else. */
export function packLine(text) {
  const plain = text.replace(/\*\*|__/g, '').trim()
  const m = PACK_LINE.exec(plain)
  if (!m) return null
  const links = []
  const rest = m[2].replace(/\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, (_, name, to) => { links.push({ name, to }); return ' , ' })
  const names = rest.replace(/\.\s*$/, '').split(/\s*,\s*|\s+and\s+|^and\s+/).map(s => s.trim()).filter(s => s && s.toLowerCase() !== 'and')
  // A sentence that merely begins like this has long pieces in it.
  if (names.some(n => n.split(/\s+/).length > 4 || /[.;:]/.test(n))) return null
  if (!links.length && !names.length) return null
  return { how: m[1].toLowerCase(), links, names }
}

const links = text => {
  const out = []
  for (const m of text.matchAll(/(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)) out.push({ image: !!m[1], name: m[2], to: m[3] })
  return out
}

/** { title, about, lines, links, packs, code } of one page. A line is { row, end, text, firm }, and if a quote or a block
 *  of code belongs to it, also { own, ownEnd }: the paragraph without that. `code` are the rows that are code. */
export function parse(source) {
  const rows = source.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
  const lines = [], packs = [], open = []
  let title = null, about = null, firmAt = 0, level = 0
  let cur = null          // the block that is being read
  let table = false, inFence = null
  let last = null         // the paragraph or point that a quote or a block of code would belong to
  let within = []         // the points that a row can still belong to: where the words of each begin
  const code = new Set()
  let block = null        // a quote or a block of code that is a line of its own
  /** A row of a quote or of code belongs to the paragraph or point before it under the same heading, just as it stands there.
   *  Without one it is a line of its own. `begins` is true for the first row of a block. */
  const belongs = (raw, row, begins) => {
    if (!raw.trim()) return
    if (!last) {
      if (begins || !block) lines.push(block = { row, end: row, text: raw.trim(), firm: firmAt > 0 })
      else { block.text += ' ' + raw.trim(); block.end = row }
      return
    }
    if (row > last.end + 1 && rows.slice(last.end, row - 1).some((r, i) => r.trim() && !code.has(last.end + i + 1))) last.apart = true   // a table lies between
    if (last.own === undefined) Object.assign(last, { own: last.text, ownEnd: last.end })
    last.text += ' ' + raw.trim(); last.end = row
  }
  const prose = []        // the text without code, for the links

  const close = () => {
    if (!cur) return
    const text = cur.parts.join(' ').trim()
    const { row, rows: end } = cur
    cur = null
    if (!text) return
    const made = packLine(text)
    if (made) { packs.push({ ...made, row }); return }
    if (about === null) about = text
    // "All of this is firm": every line after it, up to a heading as high as the one above it.
    const own = /\bThis is firm\b/.test(text.replace(/All of this is firm/g, '')) || /(^|\s)Firm\.\**$/.test(text)
    const all = /\bAll of this is firm\b/.test(text)
    const line = { row, end, text, firm: own || all || firmAt > 0 }
    lines.push(line)
    last = line
    if (all && !firmAt) firmAt = level || 1
  }

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i], row = i + 1
    if (inFence) {
      code.add(row); belongs(raw, row)
      if (new RegExp('^\\s*' + inFence[0] + '{' + inFence.length + ',}\\s*$').test(raw)) inFence = null
      continue
    }
    const fence = FENCE.exec(raw)
    if (fence) { close(); inFence = fence[1]; table = false; code.add(row); belongs(raw, row, true); continue }
    if (/^\s*>/.test(raw)) { close(); table = false; prose.push(raw); belongs(raw, row, !/^\s*>/.test(rows[i - 1] ?? '')); continue }
    if (!raw.trim()) { close(); table = false; continue }
    const deep = /^[ \t]*/.exec(raw)[0].replace(/\t/g, '    ').length
    // Set in by four spaces more than the words around it, after an empty row or a heading, it is code.
    if (!cur && !table && (i === 0 || !rows[i - 1].trim() || code.has(row - 1) || HEADING.test(rows[i - 1]))) {
      while (within.length && deep < within.at(-1)) within.pop()
      if (deep >= (within.at(-1) ?? 0) + 4 && !(within.length && BULLET.test(raw))) { const before = rows.slice(0, i).findLastIndex(r => r.trim()) + 1; belongs(raw, row, !code.has(before) || FENCE.test(rows[before - 1])); code.add(row); continue }
    }
    prose.push(raw)
    const head = HEADING.exec(raw)
    if (head) {
      close(); table = false; last = null; block = null; within = []
      if (title === null && head[1].length === 1) { title = head[2]; level = 1 }
      else {
        level = head[1].length
        if (firmAt && level <= firmAt) firmAt = 0
      }
      continue
    }
    if (table || (raw.includes('|') && TABLE_RULE.test(rows[i + 1] ?? '') && rows[i + 1].includes('-') && rows[i + 1].includes('|'))) {
      if (!table) { close(); table = true; within = []; i++; continue }   // the heading and the rule under it
      close()
      cur = { row, rows: row, parts: [cells(raw).filter(Boolean).join(': ')] }
      const before = last
      close(); last = before          // a row of a table is neither a paragraph nor a point
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) { close(); within = []; continue }
    const point = BULLET.exec(raw)
    if (point && !(cur && !cur.point && /^\s*\d/.test(raw) && !/^\s*1[.)]/.test(raw))) {
      close()
      cur = { row, rows: row, parts: [point[2].trim()], point: true }
      while (within.length && deep < within.at(-1)) within.pop()
      within.push(deep + /^\s*\S+\s+/.exec(raw)[0].length - /^\s*/.exec(raw)[0].length)
      continue
    }
    if (cur) { cur.parts.push(raw.trim()); cur.rows = row } else cur = { row, rows: row, parts: [raw.trim()] }
  }
  close()
  const text = prose.join('\n').replace(/`+[^`\n]*`+/g, m => (m.includes('](') ? ' ' : m))
  return { title: title === null ? null : title.replace(/[*_`]/g, ''), about: about ?? '', lines, packs, links: links(text), code }
}

/** The page or file that a link on `page` leads to, or null for one that leads elsewhere. */
export function target(page, to) {
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|^#|^\//i.test(to)) return null
  let clean = to.replace(/[#?].*$/, '')
  try { clean = decodeURIComponent(clean) } catch {}
  if (!clean) return null
  const at = path.normalize(path.join(path.dirname(page), clean))
  return at.startsWith('..') ? null : at.replace(/\/$/, '')
}

export const relative = (from, to) => encodeURI(path.relative(path.dirname(from), to)).replace(/\(/g, '%28').replace(/\)/g, '%29')

export const isPack = id => id.startsWith('packs/')
export const packName = id => path.basename(id, '.md')

/** Which page lies in which. `pages` is a Map of id to the parsed page. */
export function tree(pages, first) {
  const parent = new Map(), children = new Map([...pages.keys()].map(id => [id, []]))
  const home = id => {           // the page whose folder this one is in
    let dir = path.dirname(id)
    while (dir !== '.') { if (pages.has(dir + '.md') && dir + '.md' !== id) return dir + '.md'; dir = path.dirname(dir) }
    return null
  }
  const inside = (id, above) => { for (let p = above, n = 0; p && n < 1000; p = parent.get(p), n++) if (p === id) return true; return false }
  const led = id => [...new Set(pages.get(id).links.filter(l => !l.image).map(l => target(id, l.to)).filter(t => t && pages.has(t) && t !== id))]
  const put = (id, above) => { parent.set(id, above); if (above) children.get(above).push(id) }
  const walk = start => {
    const queue = [start]
    for (const id of queue) {
      const named = led(id)
      const own = [...pages.keys()].filter(p => home(p) === id && !named.includes(p)).sort()
      for (const next of [...named, ...own]) {
        if (parent.has(next)) continue
        const h = home(next)
        // One that lies in the folder of another page is taken along when that one is read.
        if (h && h !== id && !inside(next, h) && (parent.has(h) || reachable(h, next))) continue
        put(next, id)
        queue.push(next)
      }
    }
  }
  const reachable = (h, next) => { // the folder's page will be met by itself, and not only through `next`
    const seen = new Set([next]), queue = pages.has(first) ? [first] : []
    for (const id of queue) { if (id === h) return true; if (seen.has(id) && id !== first) continue; seen.add(id)
      for (const n of led(id)) if (!seen.has(n)) queue.push(n)
      for (const p of pages.keys()) if (home(p) === id && !seen.has(p)) queue.push(p) }
    return false
  }
  if (first && pages.has(first)) { parent.set(first, null); walk(first) }
  for (const id of [...pages.keys()].sort()) {   // pages that nothing leads to
    if (parent.has(id)) continue
    const h = home(id)
    if (h && !parent.has(h) && !inside(id, h)) { parent.set(h, null); walk(h); if (parent.has(id)) continue }
    parent.set(id, null); walk(id)
  }
  const order = [], queue = [...pages.keys()].filter(id => parent.get(id) === null).sort((a, b) => (b === first) - (a === first) || (a < b ? -1 : 1))
  for (const id of queue) { order.push(id); queue.push(...children.get(id)) }
  return { parent, children, order, led }
}

/** The page about the whole, or a list to choose from: { first, choose }. `pages` is a Map of id to the parsed page. */
export function findFirst(pages, given) {
  const ids = [...pages.keys()]
  if (given && ids.includes(given)) return { first: given, choose: [] }
  if (given && ids.includes(given + '.md')) return { first: given + '.md', choose: [] }
  const top = ids.filter(id => !id.includes('/'))
  const homes = top.filter(id => ids.some(o => o.startsWith(id.slice(0, -3) + '/')))
  if (homes.length === 1) return { first: homes[0], choose: [] }
  if (top.length === 1) return { first: top[0], choose: [] }
  const led = new Set([...pages].flatMap(([id, p]) => p.links.filter(l => !l.image).map(l => target(id, l.to)).filter(t => t !== id)))
  const alone = top.filter(id => !led.has(id))
  if (alone.length === 1) return { first: alone[0], choose: [] }
  return { first: null, choose: (homes.length ? homes : top.length ? top : ids.filter(id => !isPack(id))).sort() }
}

/** Compares two lists: pieces of { same } or { was, is } in order. */
export function compare(a, b) {
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  let e = 0
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e)
  const out = []
  if (s) out.push({ same: a.slice(0, s) })
  if (x.length * y.length > 4e6) out.push({ was: x, is: y })
  else if (x.length || y.length) {
    const w = y.length + 1, t = new Uint32Array((x.length + 1) * w)
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
      t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
    let i = 0, j = 0, diff = null
    const flush = () => { if (diff) { out.push(diff); diff = null } }
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        flush()
        const last = out[out.length - 1]
        if (last?.same) last.same.push(x[i]); else out.push({ same: [x[i]] })
        i++; j++
      } else {
        diff ??= { was: [], is: [] }
        if (j >= y.length || (i < x.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) diff.was.push(x[i++]); else diff.is.push(y[j++])
      }
    }
    flush()
  }
  if (e) { const last = out[out.length - 1], tail = a.slice(a.length - e); if (last?.same) last.same.push(...tail); else out.push({ same: tail }) }
  return out
}

const words = s => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
export function alike(a, b) {
  const x = new Set(words(a)), y = new Set(words(b))
  if (!x.size || !y.size) return 0
  let n = 0
  for (const w of x) if (y.has(w)) n++
  return (n / Math.max(x.size, y.size) + n / Math.min(x.size, y.size)) / 2
}

/** The lines that came, went or are different: [{ was, is }]. */
export function changed(was, is) {
  const rows = t => (t ?? '').split(/\r\n|\n|\r/).map(r => r.trimEnd()).filter(r => r.trim())
  const out = []
  for (const piece of compare(rows(was), rows(is))) {
    if (piece.same) continue
    const news = [...piece.is]
    if (piece.was.length === 1 && news.length === 1) { out.push({ was: piece.was[0], is: news[0] }); continue }
    let from = 0
    const pairs = []
    for (const old of piece.was) {
      let best = -1, score = 0.35
      for (let j = from; j < news.length; j++) { const s = alike(old, news[j]); if (s > score) { score = s; best = j } }
      pairs.push([old, best])
      if (best >= 0) from = best + 1
    }
    let j = 0
    for (const [old, at] of pairs) {
      while (at >= 0 && j < at) out.push({ was: null, is: news[j++] })
      out.push({ was: old, is: at >= 0 ? news[at] : null })
      if (at >= 0) j = at + 1
    }
    while (j < news.length) out.push({ was: null, is: news[j++] })
  }
  return out
}

/** Lays what changed from `base` to `theirs` onto `mine`. Where both changed the same, `mine` stays. */
export function merge(base, mine, theirs) {
  const split = t => t.split('\n')
  const edits = (a, b) => { const list = []; let at = 0; for (const p of compare(a, b)) { if (p.same) at += p.same.length; else { list.push({ at, end: at + p.was.length, is: p.is }); at += p.was.length } } return list }
  const b = split(base), m = edits(b, split(mine)), t = edits(b, split(theirs))
  const clash = e => m.some(o => (e.at < o.end && o.at < e.end) || e.at === o.at)
  const kept = t.filter(e => !clash(e))
  const out = []
  let at = 0
  for (const e of [...m, ...kept].sort((x, y) => x.at - y.at || x.end - y.end)) { out.push(...b.slice(at, e.at), ...e.is); at = e.end }
  out.push(...b.slice(at))
  return { text: out.join('\n'), left: t.length - kept.length }
}
