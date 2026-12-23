// Reading a page: its title, its opening paragraph, its lines, its links and the packs it names.
import path from 'node:path'

const LIST = /^(\s*)([-*+]|\d+[.)])(\s+)(\S.*)$/
const LINK = /(!?)\[((?:[^[\]\\]|\\.|\[[^\]]*\])*)\]\(\s*<?([^)\s>]*)>?(?:\s+["'][^)]*)?\)/g
export const NAMES_PACKS = /^(not\s+)?made with\b/i

export const plain = s => String(s || '').replace(LINK, '$2').replace(/(\*\*|__)(\S[\s\S]*?\S|\S)\1/g, '$2').replace(/(^|[^\w*])\*(\S[^*]*?)\*(?!\w)/g, '$1$2').replace(/`/g, '').replace(/\\([\\*_[\]`])/g, '$1').replace(/\s+/g, ' ').trim()

export function read(text) {
  const rows = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  const lines = [], links = []
  let title = '', opening = '', fence = null, heading = 0, firmFrom = 0
  const add = (row, s) => {
    const t = s.trim()
    if (!t) return
    if (!opening) opening = t
    if (NAMES_PACKS.test(t)) return
    let firm = /(^|[.:(]\s*)firm\b\.?/i.test(t) || /\b(is|are)( all)? firm\b/i.test(t)
    if (/\b(all|everything)\b[^.]*\b(is|are) firm\b/i.test(t)) firmFrom = firmFrom || (heading < 2 ? 1 : heading)
    if (firmFrom) firm = true
    lines.push({ row, text: t, firm })
  }
  for (let i = 0; i < rows.length;) {
    const s = rows[i]
    let m
    if (fence) { if (s.trim().startsWith(fence)) fence = null; i++; continue }
    if (!s.trim()) { i++; continue }
    if ((m = /^\s*(```+|~~~+)/.exec(s))) { fence = m[1]; i++; continue }
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(s))) {
      if (!title && m[1].length === 1) title = plain(m[2])
      heading = m[1].length
      if (firmFrom > 1 && heading <= firmFrom) firmFrom = 0
      i++; continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(s) || /^\s*>/.test(s)) { i++; continue }
    if (/^\s*\|/.test(s)) {
      const head = rows[i + 1] !== undefined && /^\s*\|?[\s:|-]+$/.test(rows[i + 1]) && rows[i + 1].includes('-')
      if (head) i += 2
      for (; i < rows.length && /^\s*\|/.test(rows[i]); i++) {
        const cells = rows[i].trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim()).filter(Boolean)
        add(i + 1, cells.length > 1 ? cells[0] + ': ' + cells.slice(1).join('; ') : cells[0] || '')
      }
      continue
    }
    const starts = r => LIST.test(r) || /^\s*(#{1,6}\s|```|~~~|>|\|)/.test(r)
    if ((m = LIST.exec(s))) {
      // A point with everything under it. Points under it are lines of their own.
      const from = i, lead = m[1].length, parts = [m[4]]
      for (i++; i < rows.length; i++) {
        const r = rows[i]
        if (!r.trim()) {
          let j = i; while (j < rows.length && !rows[j].trim()) j++
          if (j < rows.length && /^\s*/.exec(rows[j])[0].length > lead && !LIST.test(rows[j])) { i = j - 1; continue }
          break
        }
        if (LIST.test(r)) break
        const deep = /^\s*/.exec(r)[0].length > lead
        if (!deep && starts(r)) break
        const f = /^\s*(```+|~~~+)/.exec(r)
        if (f) { for (i++; i < rows.length && !rows[i].trim().startsWith(f[1]); i++) parts.push(rows[i].trim()); continue }
        parts.push(r.trim().replace(/^>\s?/, ''))
      }
      add(from + 1, parts.join(' ')); continue
    }
    const from = i, para = [s.trim()]
    for (i++; i < rows.length && rows[i].trim() && !starts(rows[i]); i++) para.push(rows[i].trim())
    add(from + 1, para.join(' '))
  }
  // Links count wherever they stand, except in code.
  let code = null
  rows.forEach((s, i) => {
    const f = /^\s*(```+|~~~+)/.exec(s)
    if (code) { if (f && f[1].startsWith(code)) code = null; return }
    if (f) { code = f[1]; return }
    for (const m of s.replace(/`[^`]*`/g, c => ' '.repeat(c.length)).matchAll(LINK)) if (!m[1]) links.push({ text: plain(m[2]), href: m[3], row: i + 1 })
  })
  if (!opening) opening = ''
  return { title, opening, lines, links, packs: packLinks(rows) }
}
// The packs in the lines "Made with ...", and those in "Not made with ...".
function packLinks(rows) {
  const named = [], not = []
  for (let i = 0; i < rows.length; i++) {
    const s = rows[i].replace(/^\s*[-*+]\s+/, '')
    if (!NAMES_PACKS.test(s.trim())) continue
    let t = s; while (rows[i + 1] !== undefined && rows[i + 1].trim() && !LIST.test(rows[i + 1]) && !/^\s*(#|>|\|)/.test(rows[i + 1])) t += ' ' + rows[++i].trim()
    if (/^\s*not/i.test(t)) not.push(...t.replace(/^\s*not made with\s*/i, '').replace(/\.\s*$/, '').split(/,| and /).map(x => plain(x)).filter(Boolean))
    else for (const m of t.matchAll(LINK)) named.push(m[3])
  }
  return { named, not }
}
export function resolve(from, href) {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('/')) return null
  let h = href.replace(/[?#].*$/, ''); try { h = decodeURIComponent(h) } catch { /* as it is */ }
  const p = path.posix.normalize(path.posix.join(path.posix.dirname(from), h))
  return p.startsWith('..') ? null : p
}
export const packName = id => { const m = /(?:^|\/)packs\/([^/]+)\.md$/.exec(id || ''); return m && id.startsWith('packs/') ? m[1] : null }

// How the pages lie in each other. `texts` is a Map from the path of a page to its text.
export function tree(texts, first) {
  const pages = new Map()
  for (const [id, text] of texts) { const r = read(text); pages.set(id, { id, text, ...r, title: r.title || path.posix.basename(id, '.md'), parent: null, kids: [], loose: false }) }
  const root = pages.get(first)
  if (!root) return { pages, order: [...pages.keys()] }
  const byFolder = id => { for (let d = path.posix.dirname(id); d !== '.'; d = path.posix.dirname(d)) if (pages.has(d + '.md') && d + '.md' !== id) return d + '.md'; return null }
  for (const p of pages.values()) {
    p.leads = [...new Set(p.links.map(l => resolve(p.id, l.href)).filter(Boolean))]
    p.broken = p.links.filter(l => { const r = resolve(p.id, l.href); return r && /\.md$/.test(r) && !pages.has(r) }).map(l => ({ ...l, to: resolve(p.id, l.href) }))
    if (p !== root) p.parent = byFolder(p.id)
  }
  const above = (id, maybe) => { for (let q = pages.get(id), n = 0; q && n < 99; q = pages.get(q.parent), n++) if (q.id === maybe) return true; return false }
  // One level at a time, from the top page downwards.
  const seen = new Set([first]); let level = [first]
  while (level.length) {
    const next = []
    for (const id of level) for (const to of [...pages.get(id).leads, ...[...pages.values()].filter(p => p.parent === id).map(p => p.id)]) {
      const q = pages.get(to); if (!q || seen.has(to)) continue
      if (!q.parent && q !== root && !above(id, to)) q.parent = id
      seen.add(to); next.push(to)
    }
    level = next
  }
  for (const p of pages.values()) if (p !== root && !p.parent) { p.parent = first; p.loose = true } // nobody leads to it
  for (const p of pages.values()) {
    const kids = [...pages.values()].filter(q => q.parent === p.id && q !== root), at = k => { const i = p.leads.indexOf(k.id); return i < 0 ? 1e6 : i }
    p.kids = kids.sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : 1)).map(k => k.id)
    p.others = p.leads.filter(id => pages.has(id) && id !== p.id && id !== p.parent && pages.get(id).parent !== p.id)
  }
  const order = [], walk = id => { if (order.includes(id)) return; order.push(id); pages.get(id).kids.forEach(walk) }
  walk(first)
  return { pages, order }
}

export const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60)

/* ---------- what is different between two texts ---------- */
function lcs(a, b) { // pairs [i, j] that are the same in both
  let s = 0, ea = a.length, eb = b.length
  while (s < ea && s < eb && a[s] === b[s]) s++
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb-- }
  const pairs = []; for (let i = 0; i < s; i++) pairs.push([i, i])
  const n = ea - s, m = eb - s
  if (n && m && n * m <= 4e6) {
    const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[s + i] === b[s + j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
    for (let i = 0, j = 0; i < n && j < m;) if (a[s + i] === b[s + j]) pairs.push([s + i++, s + j++]); else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++
  }
  for (let i = 0; ea + i < a.length; i++) pairs.push([ea + i, eb + i])
  return pairs
}
export function words(a, b) { // the words that changed, as [{ text, is: 'same' | 'came' | 'went' }]
  const x = a.split(/(\s+)/), y = b.split(/(\s+)/), out = []
  const push = (text, is) => { if (!text) return; const l = out.at(-1); if (l && l.is === is) l.text += text; else out.push({ text, is }) }
  let i = 0, j = 0
  for (const [p, q] of [...lcs(x, y), [x.length, y.length]]) { push(x.slice(i, p).join(''), 'went'); push(y.slice(j, q).join(''), 'came'); if (p < x.length) push(x[p], 'same'); i = p + 1; j = q + 1 }
  return out
}
export function difference(before, after) { // [{ is: 'came' | 'went' | 'different', text, words }]
  const a = String(before || '').split('\n'), b = String(after || '').split('\n'), out = []
  let i = 0, j = 0
  const like = (s, t) => { const x = new Set(s.split(/\W+/)), y = new Set(t.split(/\W+/)); let n = 0; for (const w of x) if (y.has(w)) n++; return n / Math.max(1, Math.max(x.size, y.size)) }
  for (const [p, q] of [...lcs(a, b), [a.length, b.length]]) {
    const went = a.slice(i, p).filter(s => s.trim()), came = b.slice(j, q).filter(s => s.trim())
    for (const t of came) {
      const best = went.map((s, k) => [like(s, t), k]).sort((u, v) => v[0] - u[0])[0]
      if (best && best[0] > .4) { const s = went.splice(best[1], 1)[0]; out.push({ is: 'different', text: t, words: words(s.trim(), t.trim()) }) } else out.push({ is: 'came', text: t.trim() })
    }
    for (const s of went) out.push({ is: 'went', text: s.trim() })
    i = p + 1; j = q + 1
  }
  return out
}
// Two people changed the same text. What only one of them changed is taken; where both did, both stay.
export function merge(base, mine, theirs) {
  const o = base.split('\n'), a = mine.split('\n'), b = theirs.split('\n')
  const inA = new Map(lcs(o, a)), inB = new Map(lcs(o, b)), out = []
  let i = 0, j = 0, k = 0, both = false
  for (let n = 0; n <= o.length; n++) {
    const end = n === o.length
    if (!end && !(inA.has(n) && inB.has(n))) continue
    const ja = end ? a.length : inA.get(n), jb = end ? b.length : inB.get(n)
    const old = o.slice(i, n).join('\n'), x = a.slice(j, ja), y = b.slice(k, jb), xs = x.join('\n'), ys = y.join('\n')
    if (xs === ys) out.push(...x); else if (xs === old) out.push(...y); else if (ys === old) out.push(...x); else { both = true; out.push(...y, ...x.filter(l => !y.includes(l))) }
    if (!end) out.push(o[n])
    i = n + 1; j = ja + 1; k = jb + 1
  }
  return { text: out.join('\n'), both }
}
