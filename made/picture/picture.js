// The picture: a whole project as circles in circles that you can fly into.
// One module, no dependencies. See NOTES.md for what was decided and why.

/* ---------- small helpers ---------- */
const TAU = Math.PI * 2
const clamp = (v, a, b) => v < a ? a : v > b ? b : v
const lerp = (a, b, t) => a + (b - a) * t
const smooth = (v, a = 0, b = 1) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const FONT = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif'
const MONO = 'ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace'

/* ---------- colours ---------- */
// Lightness, strength and hue of each part. Neighbours differ in lightness too, for the colour-blind.
const HUES = [
  [.845, .080, 252], [.835, .125, 74], [.765, .062, 190], [.915, .048, 345], [.735, .090, 293],
  [.935, .085, 126], [.790, .075, 225], [.900, .070, 95], [.760, .085, 145], [.880, .050, 310],
]
function oklch(L, C, h, alpha = 1) {
  const a = C * Math.cos(h * Math.PI / 180), b = C * Math.sin(h * Math.PI / 180)
  const l = (L + .3963377774 * a + .2158037573 * b) ** 3
  const m = (L - .1055613458 * a - .0638541728 * b) ** 3
  const s = (L - .0894841775 * a - 1.291485548 * b) ** 3
  const f = v => Math.round(255 * clamp(v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055, 0, 1))
  return `rgba(${f(4.0767416621 * l - 3.3077115913 * m + .2309699292 * s)},${f(-1.2684380046 * l + 2.6097574011 * m - .3413193965 * s)},${f(-.0041960863 * l - .7034186147 * m + 1.707614701 * s)},${alpha})`
}
const LIGHT = {
  dark: false, bg: '#f3eee8', whole: '#fffef9', edge: 'rgba(60,45,40,.20)', ink: '#211d2b', soft: '#5b5566', mid: '#efe8da',
  paper: '#fffdfb', line: 'rgba(33,29,43,.50)', red: '#c0211a', ask: '#2b2547', fresh: '#1559b7', lit: '#ffe27a', link: '#1a4fa0', code: 'rgba(60,45,90,.08)', halo: '#fffdfb',
}
const DARK = {
  dark: true, bg: '#131217', whole: '#1c1a21', edge: 'rgba(255,255,255,.16)', ink: '#f3f0f7', soft: '#b9b3c4', mid: '#35312b',
  paper: '#1d1b22', line: 'rgba(243,240,247,.48)', red: '#e5483d', ask: '#ded6ff', fresh: '#7db4ff', lit: '#6b5710', link: '#9cc4ff', code: 'rgba(255,255,255,.10)', halo: '#1d1b22',
}
function tone(theme, hue, depth, alpha = 1) {
  if (!hue) return theme.mid
  const [L, C, h] = hue
  const d = Math.min(depth - 1, 5)
  return theme.dark ? oklch(.32 + (L - .73) * .42 + d * .045, C * .85 + d * .006, h, alpha)
    : oklch(L - d * .040 - (d ? .008 : 0), C + d * .016, h, alpha)
}
function deep(theme, hue, alpha = 1) {
  const h = hue || [.8, .03, 80]
  return theme.dark ? oklch(.80, Math.min(h[1], .10), h[2], alpha) : oklch(.42, Math.min(h[1] + .01, .10), h[2], alpha)
}
function hash(s) { let h = 4287695 ^ s.length; for (const c of s) { h = Math.imul(h ^ c.codePointAt(0), 16777619); h ^= h >>> 13 } return (h ^ h >>> 16) >>> 0 }

/* ---------- Markdown, as blocks that know their row ---------- */
function inline(src, base = {}) {
  const out = []
  let buf = ''
  const push = () => { if (buf) out.push({ ...base, text: buf }); buf = '' }
  for (let i = 0; i < src.length;) {
    const rest = src.slice(i)
    let m
    if ((m = /^\\([\\`*_{}[\]()#+\-.!|<>~])/.exec(rest))) { buf += m[1]; i += 2; continue }
    if ((m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest))) { push(); out.push({ ...base, code: true, text: m[2].trim() || m[2] }); i += m[0].length; continue }
    if ((m = /^!?\[((?:[^[\]\\]|\\.|\[[^\]]*\])*)\]\(\s*<?([^)\s>]*)>?(?:\s+["'][^)]*)?\)/.exec(rest))) {
      push(); const img = m[0][0] === '!'
      out.push(...inline(m[1] || m[2], img ? { ...base } : { ...base, href: m[2] })); i += m[0].length; continue
    }
    if ((m = /^<(https?:[^>\s]+)>/.exec(rest))) { push(); out.push({ ...base, href: m[1], text: m[1] }); i += m[0].length; continue }
    if ((m = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest)) && (rest[0] === '*' || !/\w/.test(src[i - 1] || ' '))) { push(); out.push(...inline(m[2], { ...base, bold: true })); i += m[0].length; continue }
    if ((m = /^([*_])(?=[^\s*_])([\s\S]*?[^\s*_])\1(?![\w*])/.exec(rest)) && !/\w/.test(src[i - 1] || ' ')) { push(); out.push(...inline(m[2], { ...base, italic: true })); i += m[0].length; continue }
    buf += src[i++]
  }
  push()
  return out
}
const plain = runs => runs.map(r => r.text).join('')

function parse(text) {
  const blocks = []
  let top = 0
  const START = /^\s*(#{1,6}\s|```|~~~|>|([-*+]|\d+[.)])\s+\S)/
  const cells = s => s.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => inline(c.trim()))
  function walk(rows, indent, quote, marker) {
    const add = b => { if (marker) { b.marker = marker; marker = null } blocks.push({ indent, quote, top, ...b }) }
    for (let i = 0; i < rows.length;) {
      const { s, row } = rows[i]
      if (!indent && !quote) top++
      let m
      if (!s.trim()) { i++; continue }
      if ((m = /^\s*(```+|~~~+)/.exec(s))) {
        const code = []; const lead = /^\s*/.exec(s)[0].length
        for (i++; i < rows.length && !rows[i].s.trim().startsWith(m[1]); i++) code.push(rows[i].s.slice(Math.min(lead, /^\s*/.exec(rows[i].s)[0].length)))
        i++; add({ type: 'code', code, row }); continue
      }
      if ((m = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(s))) { add({ type: 'h', level: m[1].length, runs: inline(m[2]), row }); i++; continue }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(s)) { i++; continue }
      if (/^\s*>/.test(s)) {
        const inner = []
        for (; i < rows.length && /^\s*>/.test(rows[i].s); i++) inner.push({ s: rows[i].s.replace(/^\s*> ?/, ''), row: rows[i].row })
        walk(inner, indent, quote + 1); continue
      }
      if ((m = /^(\s*)([-*+]|\d+[.)])(\s+)(\S.*)$/.exec(s))) {
        const width = m[1].length + m[2].length + Math.min(m[3].length, 4)
        const inner = [{ s: m[4], row }]
        for (i++; i < rows.length; i++) {
          const n = rows[i].s, lead = /^\s*/.exec(n)[0].length
          if (!n.trim()) { const next = rows.slice(i).find(r => r.s.trim()); if (!next || /^\s*/.exec(next.s)[0].length <= m[1].length) break; inner.push({ s: '', row: rows[i].row }); continue }
          if (lead > m[1].length) { inner.push({ s: n.slice(Math.min(lead, width)), row: rows[i].row }); continue }
          if (START.test(n) || /^\s*\|/.test(n)) break
          inner.push({ s: n.trim(), row: rows[i].row })
        }
        walk(inner, indent + 1, quote, /\d/.test(m[2]) ? m[2].replace(')', '.') : '•'); continue
      }
      if (/^\s*\|/.test(s) && rows[i + 1] && /^\s*\|?[\s:|-]+$/.test(rows[i + 1].s) && rows[i + 1].s.includes('-')) {
        add({ type: 'tr', head: true, cells: cells(s), row })
        for (i += 2; i < rows.length && /^\s*\|/.test(rows[i].s); i++) { if (!indent && !quote) top++; add({ type: 'tr', cells: cells(rows[i].s), row: rows[i].row }) }
        continue
      }
      const para = [s.trim()]
      for (i++; i < rows.length && rows[i].s.trim() && !START.test(rows[i].s); i++) para.push(rows[i].s.trim())
      add({ type: 'p', runs: inline(para.join(' ')), row })
    }
  }
  walk(String(text || '').replace(/\r/g, '').split('\n').map((s, i) => ({ s, row: i + 1 })), 0, 0)
  return blocks
}
// The first sentence of a paragraph, as a number of letters.
function sentenceEnd(s) {
  const re = /[.!?]["”’)]?(?=\s|$)/g
  let m
  while ((m = re.exec(s))) if (m.index > 7 && !/\b(e\.g|i\.e|etc|vs|Mr|Mrs|Dr|No|St)$/.test(s.slice(0, m.index))) return m.index + m[0].length
  return s.length
}
function splitRuns(runs, at) {
  const a = [], b = []
  let n = 0
  for (const r of runs) {
    if (n + r.text.length <= at) a.push(r)
    else if (n >= at) b.push(r)
    else { a.push({ ...r, text: r.text.slice(0, at - n) }); b.push({ ...r, text: r.text.slice(at - n) }) }
    n += r.text.length
  }
  return [a, b]
}

/* ---------- where circles stand ---------- */
// Smallest circle around circles, found by walking towards the farthest one.
function around(cs) {
  let x = 0, y = 0, w = 0
  for (const c of cs) { x += c.x * c.r; y += c.y * c.r; w += c.r }
  x /= w; y /= w
  let step = .5
  for (let i = 0; i < 160; i++) {
    let far = null, d = -1
    for (const c of cs) { const e = Math.hypot(c.x - x, c.y - y) + c.r; if (e > d) { d = e; far = c } }
    const l = Math.hypot(far.x - x, far.y - y) || 1
    x += (far.x - x) / l * step * d * .1; y += (far.y - y) / l * step * d * .1; step *= .94
  }
  let r = 0
  for (const c of cs) r = Math.max(r, Math.hypot(c.x - x, c.y - y) + c.r)
  return { x, y, r }
}
// One ring: each circle hugs an oval around the middle, clockwise from the top.
function ring(inner, rs, oval, own) {
  const n = rs.length
  const e = a => 1 / Math.hypot(Math.cos(a) / oval, Math.sin(a) * oval)
  const at = (a, r, rc) => { const d = Math.max(inner, rc * e(a)) + r; return { x: Math.cos(a) * d, y: Math.sin(a) * d, r } }
  const place = rc => {
    const as = [-Math.PI / 2], cs = [at(as[0], rs[0], rc)]
    const free = (c, k) => { for (let j = 0; j < k; j++) if (Math.hypot(c.x - cs[j].x, c.y - cs[j].y) < c.r + cs[j].r - 1e-9) return false; return true }
    for (let i = 1; i < n; i++) {
      let a = as[i - 1], hop = .05
      while (hop > 1e-5) { if (free(at(a + hop, rs[i], rc), i)) hop /= 2; else a += hop; if (a > 6) return null }
      a += 2e-5; as.push(a); cs.push(at(a, rs[i], rc))
    }
    // How far everything may still turn before the last meets the first.
    let slack = 0, hop = .1
    const ok = s => { for (let i = 1; i < n; i++) { const c = at(as[i] + s, rs[i], rc); for (let j = 0; j < i; j++) { if (s && as[i] + s + Math.PI / 2 > TAU) return false; if (as[i] + s - as[j] > Math.PI && Math.hypot(c.x - cs[j].x, c.y - cs[j].y) < c.r + cs[j].r - 1e-9) return false } } return true }
    if (n > 1 && (as[n - 1] + Math.PI / 2 > TAU || !ok(0))) return null
    if (n > 1) while (hop > 1e-4) { if (ok(slack + hop) && slack < TAU) slack += hop; else hop /= 2 }
    return { as, slack }
  }
  let lo = inner, hi = inner, got = place(lo)
  if (!got) {
    while (!got) { lo = hi; hi *= 1.3; got = place(hi) }
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2, g = place(mid); if (g) { hi = mid; got = g } else lo = mid }
  }
  const set = part => { const add = n > 1 ? got.slack / n * part : 0; return { rc: hi, cs: got.as.map((a, i) => ({ ...at(a + add * i, rs[i], hi), a: a + add * i, ring: 1 })) } }
  if (!own || n < 2) return set(1)
  // Evenly spread is calm, but beside something large that wastes much room. This weighs the two.
  let best = null
  for (let part = 1; part >= -.001; part -= n < 5 ? .1 : .25) { const g = set(part), all = around([{ x: 0, y: 0, r: own }, ...g.cs]), cost = all.r + Math.hypot(all.x, all.y) * .42; if (!best || cost < best.cost * .985) best = { g, cost } }
  return best.g
}
// Presses circles together until they fill a shape as wide and as high as the screen, and keeps their order.
function press(start, inner, aspect) {
  const all = [{ x: 0, y: 0, r: inner }, ...start.map(c => ({ ...c }))], n = all.length
  const apart = share => {
    let moved = 0
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = all[i], b = all[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-6, over = a.r + b.r - d
      if (over > 0) { const f = over / d * share, w = b.r * b.r / (a.r * a.r + b.r * b.r); a.x -= dx * f * w; a.y -= dy * f * w; b.x += dx * f * (1 - w); b.y += dy * f * (1 - w); moved = Math.max(moved, over) }
    }
    return moved
  }
  const inOrder = () => { // each a little further round than the one before
    let moved = false
    if (n > 3) for (let i = 1; i < n; i++) {
      const a = all[i], b = all[i + 1 < n ? i + 1 : 1], m = all[0], e = Math.atan2(a.y - m.y, a.x - m.x), f = Math.atan2(b.y - m.y, b.x - m.x), d = norm(f - e)
      if (d > .06 || d < -2.4) continue
      const t = (.08 - d) / 2; moved = true
      for (const [c, v, s] of [[a, e, -t], [b, f, t]]) { const l = Math.hypot(c.x - m.x, c.y - m.y); c.x = m.x + Math.cos(v + s) * l; c.y = m.y + Math.sin(v + s) * l }
    }
    return moved
  }
  const size = () => { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const c of all) { x0 = Math.min(x0, c.x - c.r); x1 = Math.max(x1, c.x + c.r); y0 = Math.min(y0, c.y - c.r); y1 = Math.max(y1, c.y + c.r) } return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 } }
  const steps = 420
  for (let s = 0; s < steps; s++) {
    const b = size(), wide = b.w / b.h / aspect, pull = .03 * (1 - s / steps)
    const px = pull * clamp(wide ** 2, .1, 1.6), py = pull * clamp(wide ** -2, .1, 1.6)
    for (const c of all) { c.x -= (c.x - b.x) * px; c.y -= (c.y - b.y) * py }
    for (let i = 0; i < 4; i++) apart(1)
    inOrder()
  }
  for (let i = 0; i < 400; i++) { const o = inOrder(); if (apart(1.02) < 1e-4 && !o) break }
  const m = { ...all[0] }, b = size()
  for (const c of all) { c.x -= m.x; c.y -= m.y }
  const cs = all.slice(1)
  // Clockwise, from the top, with a free way from each to the middle: whatever breaks that counts against it.
  let bad = 0, turn = 0
  cs.forEach((c, i) => {
    const e = cs[(i + 1) % cs.length], a = Math.atan2(c.y, c.x), d = Math.atan2(e.y, e.x) - a, step = d < 0 ? d + TAU : d
    turn += step
    for (const o of cs) if (o !== c) { const l = Math.hypot(c.x, c.y), t = clamp((o.x * c.x + o.y * c.y) / l, 0, l), gap = Math.hypot(o.x - c.x / l * t, o.y - c.y / l * t) - o.r * .97; if (t > 0 && t < l && gap < 0) bad += .35 }
  })
  if (turn > TAU * 1.01) bad += 1
  bad += .3 * Math.max(0, Math.abs(Math.atan2(cs[0].x, -cs[0].y)) - .3)
  b.x -= m.x; b.y -= m.y
  return { cs, box: b, bad }
}
// Many circles: several rings, filled in order from the inside.
function rings(inner, rs, corridor) {
  const cs = []
  let from = 0, base = inner, k = 1
  while (from < rs.length) {
    const left = rs.length - from, big = Math.max(...rs.slice(from))
    let count = 0, sum = 0
    const d = base + big
    while (from + count < rs.length) { const w = 2 * Math.asin(Math.min(1, rs[from + count] / d)); if (sum + w > TAU) break; sum += w; count++ }
    if (left - count > 0 && left - count < 4 && count > 6) count = Math.ceil(left / 2)
    let dist = d
    const need = q => { let s = 0; for (let i = 0; i < count; i++) s += 2 * Math.asin(Math.min(1, rs[from + i] / q)); return s }
    while (need(dist) > TAU) dist *= 1.02
    const gap = (TAU - need(dist)) / count
    let a = -Math.PI / 2 - Math.asin(rs[from] / dist)
    for (let i = 0; i < count; i++) {
      const h = Math.asin(rs[from + i] / dist); a += h
      cs.push({ x: Math.cos(a) * dist, y: Math.sin(a) * dist, r: rs[from + i], a, ring: k }); a += h + gap
    }
    from += count; base = dist + big + corridor; k++
  }
  return cs
}

/* ---------- the flight from one view to another (van Wijk and Nuij) ---------- */
function flight(a, b, size) {
  const w0 = size / a.k, w1 = size / b.k, dx = b.x - a.x, dy = b.y - a.y, u1 = Math.hypot(dx, dy), P = 1.25
  if (u1 < 1e-6 * Math.min(w0, w1) + 1e-12) {
    const S = Math.abs(Math.log(w1 / w0)) / P
    return { S, at: t => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), k: a.k * (b.k / a.k) ** t }) }
  }
  const p2 = P * P, b0 = (w1 * w1 - w0 * w0 + p2 * p2 * u1 * u1) / (2 * w0 * p2 * u1), b1 = (w1 * w1 - w0 * w0 - p2 * p2 * u1 * u1) / (2 * w1 * p2 * u1)
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1), S = (r1 - r0) / P
  return {
    S, at: t => {
      if (t >= 1) return { x: b.x, y: b.y, k: b.k }
      const s = t * S, u = w0 / p2 * (Math.cosh(r0) * Math.tanh(P * s + r0) - Math.sinh(r0)) / u1, w = w0 * Math.cosh(r0) / Math.cosh(P * s + r0)
      return { x: a.x + u * dx, y: a.y + u * dy, k: size / w }
    },
  }
}

/* ---------- the project, made ready to draw ---------- */
const resolve = (from, href) => {
  const clean = decodeURIComponentSafe(String(href || '').split(/[?#]/)[0])
  if (!clean || /^[a-z][a-z\d+.-]*:/i.test(clean)) return null
  const parts = clean.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const p of clean.split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p) }
  return parts.join('/')
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s) } catch { return s } }

function read(project) {
  const src = (project && Array.isArray(project.pages) ? project.pages : []).filter(p => p && p.id != null)
  const pages = new Map()
  for (const p of src) {
    pages.set(p.id, {
      id: p.id, text: String(p.text || ''), want: p.parent, links: p.links || [], fresh: !!p.new,
      lines: (p.lines || []).map(l => ({ ...l })), questions: p.questions || [], title: String(p.title || p.id), kids: [], depth: 0,
    })
  }
  if (!pages.size) pages.set('', { id: '', text: '', links: [], lines: [], questions: [], title: String(project && project.name || ''), kids: [], depth: 0 })
  const root = pages.get(project && project.first) || [...pages.values()].find(p => p.want == null) || [...pages.values()][0]
  for (const p of pages.values()) {
    if (p === root) continue
    p.parent = pages.get(p.want) || root
    // A page that would end up inside itself goes to the whole.
    for (let q = p.parent, n = 0; q && q !== root; q = pages.get(q.want) || root) if (q === p || n++ > 999) { p.parent = root; break }
    p.parent.kids.push(p)
  }
  for (const p of pages.values()) {
    p.blocks = parse(p.text)
    const order = new Map()
    const see = runs => { for (const r of runs || []) if (r.href) { const id = resolve(p.id, r.href); if (pages.has(id) && !order.has(id)) order.set(id, order.size) } }
    for (const b of p.blocks) { see(b.runs); for (const c of b.cells || []) see(c) }
    p.order = order
    p.kids = p.kids.map((k, i) => [k, order.has(k.id) ? order.get(k.id) : 1e6 + i]).sort((a, b) => a[1] - b[1]).map(e => e[0])
    let i = p.blocks.findIndex(b => b.type === 'h')
    if (i !== 0) i = -1
    p.head = i === 0 ? p.blocks[0] : null
    const first = p.blocks[i + 1]
    p.lead = first && first.type === 'p' && !first.marker && !first.quote ? first : null
    p.sentence = p.lead ? plain(p.lead.runs).slice(0, p.leadEnd = sentenceEnd(plain(p.lead.runs))) : ''
  }
  // Depth, colour, and how much there is to read.
  const taken = new Set()
  root.kids.forEach((k, i) => {
    let h = hash(k.id) % HUES.length
    if (taken.size >= HUES.length) taken.clear()
    // Neighbours differ in lightness or between yellow and blue, which nearly everybody can see.
    const by = [root.kids[i - 1], i === root.kids.length - 1 && i > 1 && root.kids[0]].filter(Boolean).map(k => HUES[k.hueIndex])
    const alike = ([L, C, a]) => by.some(([M, D, b]) => Math.hypot((L - M) * 3, (C * Math.sin(a * Math.PI / 180) - D * Math.sin(b * Math.PI / 180)) * 2.5) < .2)
    for (let n = 0; n < HUES.length && (taken.has(h) || alike(HUES[h])); n++) h = (h + 1) % HUES.length
    taken.add(h); k.hueIndex = h
  })
  const list = []
  const walk = (p, depth, hue) => {
    p.depth = depth; p.hue = hue; list.push(p); p.amount = p.text.length
    for (const k of p.kids) { walk(k, depth + 1, depth ? hue : HUES[k.hueIndex]); p.amount += k.amount }
  }
  walk(root, 0, null)
  for (const p of list) {
    p.wrong = p.lines.filter(l => l.answer === 'not_true'); p.open = p.questions.filter(q => q.decided == null)
    p.newLines = p.lines.filter(l => l.new)
  }
  const sum = p => {
    p.marks = { wrong: p.wrong.length > 0, ask: p.open.length > 0, fresh: p.fresh || p.newLines.length > 0 }
    p.own = { ...p.marks }
    for (const k of p.kids) { sum(k); for (const m in p.marks) p.marks[m] ||= k.marks[m] }
  }
  sum(root)
  // Links in both directions, without those between a page and what lies directly around it.
  for (const p of list) { p.out = new Set(); p.in = new Set() }
  for (const p of list) for (const id of p.links) { const q = pages.get(id); if (q && q !== p && q.parent !== p && p.parent !== q) { p.out.add(q); q.in.add(p) } }
  return { pages, root, list, name: String(project && project.name || root.title) }
}
const chain = p => { const c = []; for (; p; p = p.parent) c.unshift(p); return c }

// Which roads run between the parts inside each page.
function roadsInside(project) {
  for (const p of project.list) p.pairs = new Map()
  for (const p of project.list) for (const q of p.out) {
    const a = chain(p), b = chain(q)
    let i = 0
    while (a[i] && a[i] === b[i]) i++
    if (!a[i] || !b[i]) continue // one lies inside the other, and that needs no road
    const home = a[i - 1], x = home.kids.indexOf(a[i]), y = home.kids.indexOf(b[i])
    const key = x < y ? x + ' ' + y : y + ' ' + x
    home.pairs.set(key, (home.pairs.get(key) || 0) + 1)
  }
}

/* Sizes. A page that has more to read, with everything inside it, is never smaller than one that has less.
   Going from the least to the most, each page gets at least the size of the one before it. */
const isEnd = p => !p.kids.length
function arrange(project, aspect, type, label) {
  const { list, root } = project
  if (!project.sized) { project.sized = true; sizes(project) }
  whole(project, aspect, type, label)
}
function sizes(project) { // of everything inside the whole; these are the same on every screen
  const { list, root } = project
  const rank = [...list].sort((a, b) => a.amount - b.amount || b.depth - a.depth)
  const inside = p => {
    const rs = p.kids.map(k => k.R), mean = rs.reduce((s, r) => s + r, 0) / rs.length
    const gap = .055 * mean, corridor = (p.pairs.size ? .18 + .014 * Math.min(10, p.pairs.size) : .06) * mean + .06
    const own = p.r0 = Math.max(.9 * base(p.text.length), .62 * Math.exp(rs.reduce((s, r) => s + Math.log(r), 0) / rs.length))
    const space = rs.map(r => r + gap)
    let got
    p.single = rs.length <= 16
    if (!p.single) { got = { cs: rings(own + corridor, space, corridor) }; p.corridor = [own, own + corridor] }
    else {
      got = ring(own + corridor, space, 1, own); p.corridor = [own, got.rc]
      if (got.rc > own + corridor) p.r0 = Math.max(own, Math.min(got.rc - corridor, 1.15 * mean))
      p.corridor[0] = p.r0
    }
    p.gap = gap; p.lane = corridor; p.spots = got.cs
    const all = around([{ x: 0, y: 0, r: p.r0 + corridor * .5 }, ...got.cs])
    p.ox = -all.x; p.oy = -all.y
    return all.r + gap * 1.5
  }
  // A page with nearly as much to read as a larger one is nearly as large, so that a small change to a page
  // changes its size a little. And where a page has room to spare, the pages in it grow.
  const more = new Map(list.map(p => [p, 1])), ends = rank.filter(isEnd), above = new Map(ends.map(p => [p, new Set(chain(p))]))
  for (let round = 0; round < 8; round++) {
    let least = 0
    for (const p of rank) if (p !== root) { p.need = p.kids.length ? inside(p) : base(p.amount) * more.get(p); p.R = least = Math.max(least, p.need) }
    for (const p of ends) if (p !== root) {
      let want = p.R / base(p.amount) * (p.parent === root ? 1 : Math.min(1.12, p.parent.R / (p.parent.need || p.parent.R)) ** .5)
      for (const q of rank) if (q !== root && q.amount > p.amount && !above.get(p).has(q)) want = Math.max(want, q.R * (p.amount / q.amount) ** .55 / base(p.amount))
      more.set(p, lerp(more.get(p), Math.min(want, 2.4), .5))
    }
  }
  let least = 0
  for (const p of rank) {
    if (p === root) continue
    const need = p.kids.length ? inside(p) : (p.r0 = 0, base(p.amount) * more.get(p))
    p.R = least = Math.max(least, need)
    if (!p.kids.length) p.r0 = p.R
    else { // room that is left over goes to the words in the middle and to the space between
      const grow = Math.min(p.R / need, 1.6)
      if (grow > 1) { for (const c of p.spots) { c.x *= grow; c.y *= grow } p.ox *= grow; p.oy *= grow; p.corridor = [p.r0 * Math.min(grow, 1.25), p.corridor[1] * grow]; p.r0 *= Math.min(grow, 1.25) }
    }
  }
}
const base = t => .98 * (1 + t / 1500) ** .22 // the size of a page by itself, by the letters on it
function whole(project, aspect, type, label) {
  const { list, root } = project
  if (root.kids.length) {
    // A part that is too small for its name has it underneath or above, and room is kept for both.
    const p = root, rs = p.kids.map(k => k.R), mean = rs.reduce((s, r) => s + r, 0) / rs.length
    const gap = .055 * mean, corridor = (p.pairs.size ? .18 + .014 * Math.min(10, p.pairs.size) : .06) * mean + .06
    const own = p.r0 = Math.max(.9 * base(p.text.length), .72 * mean, type.k ? Math.min(1.6 * mean, (label(p).full || label(p).bare).need * 1.13 / type.k) : 0, type.k ? Math.min(label(p).bare.need, type.area * .42) / type.k : 0)
    const drop = p.kids.map((c, i) => { const l = type.k && label(c).bare; return l && rs[i] * type.k < l.need ? { r: Math.max(l.w / 2 + 6, rs[i] * type.k + l.h / 2 + 4) / type.k, up: (l.h / 2 + 2) / type.k } : null })
    const space = rs.map((r, i) => (drop[i] ? Math.max(r, drop[i].r) : r) + gap)
    let best = null
    for (let i = 0; i < 7; i++) {
      const oval = aspect ** (-.25 + i * .25), g = press(ring(own + corridor, space, oval).cs, own + corridor, aspect)
      const k = Math.min(aspect / g.box.w, 1 / g.box.h) * (1 - Math.min(.9, g.bad))
      if (!best || k > best.k * 1.01) best = { k, g }
    }
    p.box = best.g.box; p.spots = best.g.cs; p.corridor = [own, own + corridor]; p.single = true; p.gap = gap; p.lane = corridor
    drop.forEach((d, i) => { p.kids[i].perch = null; if (d) {
      const c = p.spots[i], l = label(p.kids[i]).bare, w = l.w / 2 / type.k, h = l.h / 2 / type.k
      const clear = over => p.spots.every((o, j) => { // no road runs through it
        const y = c.y - d.up * over + over * (p.kids[i].R + h + 2 / type.k)
        for (let t = 0; t <= 1; t += .02) if (Math.abs(o.x * t - c.x) < w && Math.abs((j === i ? o.y - d.up * over : o.y) * t - y) < h) return false
        return true
      })
      const first = c.y < 0 ? -1 : 1, over = clear(first) || !clear(-first) ? first : -first
      p.spots[i].y -= d.up * over; p.kids[i].perch = [0, over]
    } })
    const b = root.box, pad = .035 * Math.min(b.w, b.h)
    root.box = { x: 0, y: 0, w: b.w + pad * 2, h: b.h + pad * 2 }
    // As round as it can be with every part inside.
    let corner = Math.min(root.box.w, root.box.h) / 2
    const fits = q => root.spots.every((c, i) => { const x = Math.abs(c.x - b.x), y = Math.abs(c.y - b.y), ix = root.box.w / 2 - q, iy = root.box.h / 2 - q; return x < ix || y < iy || Math.hypot(x - ix, y - iy) + root.kids[i].R < q - pad * .4 })
    while (corner > pad && !fits(corner)) corner *= .97
    root.box.corner = corner
    root.ox = -b.x; root.oy = -b.y; root.R = Math.min(root.box.w, root.box.h) / 2
  } else { root.R = root.r0 = 1; root.box = { x: 0, y: 0, w: 2, h: 2 }; root.ox = root.oy = 0 }
  root.x = root.y = 0
  for (const p of list) {
    p.cx = p.kids.length ? p.x + p.ox : p.x; p.cy = p.kids.length ? p.y + p.oy : p.y // the middle, where its words are
    p.kids.forEach((k, i) => { const c = p.spots[i]; k.x = p.cx + c.x; k.y = p.cy + c.y; k.spot = { a: Math.atan2(c.y, c.x), d: Math.hypot(c.x, c.y), ring: c.ring || 1 }; k.near = Math.max(0, c.r - k.R) })
  }
  project.box = root.box
  if (type.k) for (const p of list) if (p !== root && p.kids.length) perches(p, type, label)
}
// A name that doesn't fit into its circle, when its neighbourhood opens, may stand beside it: where no other circle,
// no other name and no road is in the way. Otherwise it waits until there is room.
function perches(p, type, label) {
  const k = type.area / p.R, taken = [], sx = p.cx, sy = p.cy
  const way = [], out = p.out.size + p.in.size && p.parent ? leave(p, null, { x: p.parent.cx, y: p.parent.cy }).pts : []
  for (let i = 1; i < out.length; i++) for (let t = 0; t <= 1; t += .04) way.push({ x: (lerp(out[i - 1].x, out[i].x, t) - sx) * k, y: (lerp(out[i - 1].y, out[i].y, t) - sy) * k })
  for (const c of p.kids) {
    c.perch = null
    const l = label(c).bare, R = c.R * k
    if (R >= l.need) continue
    const x = (c.x - sx) * k, y = (c.y - sy) * k, w = l.w / 2 + 2, h = l.h / 2
    const free = (dx, dy) => {
      const bx = x + dx, by = y + dy
      const near = (cx, cy, r) => Math.hypot(Math.max(0, Math.abs(cx - bx) - w), Math.max(0, Math.abs(cy - by) - h)) < r
      if (near(0, 0, p.r0 * k + 4) || taken.some(t => Math.abs(t.x - bx) < t.w + w + 3 && Math.abs(t.y - by) < t.h + h + 2)) return false
      if (way.some(q => near(q.x, q.y, 7))) return false
      for (const o of p.kids) if (o !== c && near((o.x - sx) * k, (o.y - sy) * k, o.R * k + 2)) return false
      for (const cx of [-w, w]) for (const cy of [-h, h]) if (Math.hypot(bx + cx + (sx - p.x) * k, by + cy + (sy - p.y) * k) > p.R * k - 4) return false
      const d = [...p.pairs.keys()].some(e => e.split(' ').some(i => p.kids[i] === c)) ? Math.hypot(x, y) : 0 // the road from here to the middle
      for (let t = R + 1; t < d; t += 4) if (near(x - x / d * t, y - y / d * t, 2)) return false
      return true
    }
    for (const perch of [[0, 0], [0, y < 0 ? -1 : 1], [x < 0 ? -1 : 1, 0], [0, y < 0 ? 1 : -1], [x < 0 ? 1 : -1, 0]]) {
      const dx = perch[0] * (R + w + 3), dy = perch[1] * (R + h + 2)
      if (free(dx, dy)) { c.perch = perch; taken.push({ x: x + dx, y: y + dy, w, h }); break }
    }
  }
}

/* Roads, as lines of points. Around the middle they run in the corridor between it and the pages that stand
   around it, and they leave through the gaps between those. So they never cross words. */
const norm = a => { a %= TAU; return a > Math.PI ? a - TAU : a <= -Math.PI ? a + TAU : a }
function polar(cx, cy, nodes) { // nodes of [angle, distance]; neighbours differ in one of the two
  const pts = []
  const at = (a, d) => ({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d })
  nodes.forEach(([a, d], i) => {
    if (!i) { pts.push(at(a, d)); return }
    const [a0, d0] = nodes[i - 1], turn = a - a0
    if (Math.abs(turn) < 1e-9) pts.push(at(a, d))
    else { const n = Math.max(2, Math.ceil(Math.abs(turn) / .07)); for (let j = 1; j <= n; j++) pts.push(at(a0 + turn * j / n, lerp(d0, d, j / n))) }
  })
  return pts
}
function soften(pts, size) { // rounds the corners, by about this size
  const all = [pts[0]], step = size / 5
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], n = Math.min(200, Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step)))
    for (let j = 1; j <= n; j++) all.push({ x: lerp(a.x, b.x, j / n), y: lerp(a.y, b.y, j / n) })
  }
  const sx = [0], sy = [0]
  for (const p of all) { sx.push(sx[sx.length - 1] + p.x); sy.push(sy[sy.length - 1] + p.y) }
  return all.map((p, i) => { const w = Math.min(4, i, all.length - 1 - i), n = 2 * w + 1; return { x: (sx[i + w + 1] - sx[i - w]) / n, y: (sy[i + w + 1] - sy[i - w]) / n } })
}
function gapNear(p, ringNo, a) { // the middle of the gap between two pages of a ring that is nearest to an angle
  const ks = p.kids.filter(k => k.spot.ring === ringNo).map(k => ({ a: norm(k.spot.a), h: Math.asin(Math.min(1, k.R / k.spot.d)) })).sort((x, y) => x.a - y.a)
  let best = a, d = 9
  ks.forEach((k, i) => {
    const n = ks[(i + 1) % ks.length], from = k.a + k.h, to = n.a - n.h + (i + 1 === ks.length ? TAU : 0)
    const g = (from + to) / 2, room = to - from
    const edge = Math.min(room / 2, .26), rest = norm(a - from - edge), near = from + edge + clamp(rest, 0, room - edge * 2)
    for (const c of [g, near]) { const e = Math.abs(norm(c - a)); if (e < d) { d = e; best = c } }
  })
  return norm(best)
}
const band = (p, k) => { // the radius in the middle of the corridor inside a ring (0 is around the words)
  if (k === 0) return (p.corridor[0] + Math.min(p.corridor[1], p.corridor[0] + p.lane * 1.6)) / 2
  const ks = p.kids.filter(q => q.spot.ring === k), nx = p.kids.filter(q => q.spot.ring === k + 1)
  const out = Math.max(...ks.map(q => q.spot.d + q.R)), next = nx.length ? Math.min(...nx.map(q => q.spot.d - q.R)) : out + p.lane
  return (out + next) / 2
}
const arcTo = (nodes, a) => { const [a0, d] = nodes[nodes.length - 1]; nodes.push([a0 + norm(a - a0), d]) }
function between(p, x, y, shift = 0, da = 0, db = 0) { // from one page to another, both directly inside p
  const cor = Math.max(1, x.spot.ring) - 1, rx = x.spot.ring, ry = y.spot.ring
  const use = p.single ? 0 : (rx === ry ? (rx === 1 ? 0 : rx - 1) : Math.min(rx, ry))
  const nodes = []
  const start = k => { const c = k.spot; return use >= c.ring ? c.d + k.R : c.d - k.R }
  nodes.push([x.spot.a + da, start(x)])
  let r = band(p, use) + shift
  // More than one ring apart: go through the gaps in between.
  if (Math.abs(rx - ry) > 1) {
    const [lo, hi] = rx < ry ? [x, y] : [y, x], n = [[lo.spot.a, lo.spot.d + lo.R]]
    for (let k = lo.spot.ring; k < hi.spot.ring; k++) {
      const b = band(p, k) + shift; n.push([n[n.length - 1][0], b])
      if (k + 1 < hi.spot.ring) arcTo(n, gapNear(p, k + 1, hi.spot.a)); else arcTo(n, hi.spot.a)
    }
    n.push([n[n.length - 1][0], hi.spot.d - hi.R])
    return polar(p.cx, p.cy, n)
  }
  nodes.push([x.spot.a + da, r]); arcTo(nodes, y.spot.a + db); nodes.push([nodes[nodes.length - 1][0], start(y)])
  return polar(p.cx, p.cy, nodes)
}
function leave(p, from, towards) { // from a page inside p, or from p's own words, out to p's edge
  const nodes = [], top = Math.max(1, ...p.kids.map(k => k.spot.ring))
  let k = 0
  const aim = Math.atan2(towards.y - p.cy, towards.x - p.cx)
  if (from) { k = p.single ? 0 : from.spot.ring; nodes.push([from.spot.a, k >= from.spot.ring ? from.spot.d + from.R : from.spot.d - from.R]); nodes.push([from.spot.a, band(p, k)]) }
  else { const g = gapNear(p, 1, aim); nodes.push([g, p.r0], [g, band(p, 0)]) }
  for (; k < top; k++) { arcTo(nodes, gapNear(p, k + 1, aim)); nodes.push([nodes[nodes.length - 1][0], band(p, k + 1)]) }
  // Straight on from there to the edge.
  const a = nodes[nodes.length - 1][0], ux = Math.cos(a), uy = Math.sin(a), ex = p.cx - p.x, ey = p.cy - p.y
  const b = ux * ex + uy * ey, c = ex * ex + ey * ey - p.R * p.R, d = -b + Math.sqrt(Math.max(0, b * b - c))
  nodes.push([a, d])
  const inner = nodes.length > 1 ? polar(p.cx, p.cy, nodes.filter((n, i) => i < nodes.length - 2 || i === nodes.length - 1)) : []
  return { pts: inner, a: Math.atan2(p.cy + uy * d - p.y, p.cx + ux * d - p.x) }
}
function climb(p, home, towards) { // from p's words up to the page that is directly inside `home`, ending at its edge facing the middle
  let pts = [], x = p, a = null
  if (p.kids.length) { const l = leave(p, null, p === home ? towards : p.parent ? { x: p.parent.cx, y: p.parent.cy } : towards); pts = l.pts; a = l.a }
  while (x.parent && x.parent !== home) {
    const up = x.parent, l = leave(up, x, { x: up.parent.cx, y: up.parent.cy })
    pts = pts.concat(hug(x, up, a, l.pts[0]), l.pts); a = l.a; x = up
  }
  return { pts, a, x }
}
function hug(x, up, a, to) { // along the outside of a circle, to where the next piece begins
  if (a == null) return []
  const b = Math.atan2(to.y - x.y, to.x - x.x), turn = norm(b - a)
  return Math.abs(turn) < .3 ? [] : polar(x.x, x.y, [[a, x.R], [a + turn, x.R]])
}
function road(p, q) { // the whole way from one page to another
  const a = chain(p), b = chain(q)
  let i = 0
  while (a[i] && a[i] === b[i]) i++
  const home = a[i - 1]
  if (!a[i] || !b[i]) { // one lies inside the other
    const [o, n] = a[i] ? [q, p] : [p, q], c = climb(n, o, { x: o.cx, y: o.cy }), s = c.x.spot
    if (!o.kids.length || !s) return []
    const nodes = c.x.spot.ring > 1 ? [[s.a, s.d - c.x.R], [s.a, band(o, s.ring - 1)]] : [[s.a, s.d - c.x.R], [s.a, o.r0]]
    if (s.ring > 1) { for (let k = s.ring - 1; k > 0; k--) { arcTo(nodes, gapNear(o, k, s.a)); nodes.push([nodes[nodes.length - 1][0], k > 1 ? band(o, k - 1) : o.r0]) } }
    const last = polar(o.cx, o.cy, nodes), pts = c.pts.concat(hug(c.x, o, c.a, last[0]), last)
    return soften(n === p ? pts : pts.reverse(), o.lane * .6)
  }
  const A = climb(p, home, home), B = climb(q, home, home), mid = between(home, A.x, B.x)
  return soften(A.pts.concat(hug(A.x, home, A.a, mid[0]), mid, hug(B.x, home, B.a, mid[mid.length - 1]).reverse(), B.pts.reverse()).filter((q, i, all) => !i || Math.hypot(q.x - all[i - 1].x, q.y - all[i - 1].y) > 1e-6), home.lane * .6)
}
function layRoads(project) {
  project.busiest = Math.max(1, ...project.list.flatMap(p => [...p.pairs.values()]))
  for (const p of project.list) {
    p.roads = []
    if (!p.pairs.size) continue
    const all = [...p.pairs].map(([key, n]) => { const [x, y] = key.split(' ').map(i => p.kids[i]); return { x, y, n } })
      .map(r => { const t = norm(r.y.spot.a - r.x.spot.a); return t < 0 ? { x: r.y, y: r.x, n: r.n, from: r.y.spot.a, span: -t } : { ...r, from: r.x.spot.a, span: t } })
      .sort((a, b) => a.span - b.span || a.from - b.from)
    const lanes = []
    const hit = (a, b) => { const d = norm(b.from - a.from); const e = d < 0 ? d + TAU : d; return e < a.span + .02 || TAU - e < b.span + .02 }
    for (const r of all) { let l = 0; while (lanes[l] && lanes[l].some(o => hit(o, r))) l++; (lanes[l] ||= []).push(r); r.lane = l }
    const room = p.single ? Math.min(p.corridor[1] - p.corridor[0], p.lane * 1.6) * .82 : p.lane * .7, step = Math.min(room / lanes.length, p.lane * .3)
    // At a page its roads stand side by side as well, in the order in which they turn off.
    const side = new Map()
    for (const r of all) for (const [k, dir] of [[r.x, 1], [r.y, -1]]) { if (!side.has(k)) side.set(k, []); side.get(k).push({ r, dir }) }
    for (const [k, rs] of side) {
      rs.sort((a, b) => a.dir - b.dir || (a.r.lane - b.r.lane) * -a.dir)
      rs.forEach((e, i) => { e.r[e.r.x === k ? 'da' : 'db'] = (i - (rs.length - 1) / 2) * Math.min(step, k.R * 1.1 / rs.length) / k.spot.d })
    }
    for (const r of all) p.roads.push({ ...r, pts: soften(between(p, r.x, r.y, ((lanes.length - 1) / 2 - r.lane) * step, r.da, r.db), p.lane * .4) })
    p.laneStep = step
  }
}

/* ---------- words, measured and set in lines ---------- */
const ruler = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
const widths = new Map()
const fontOf = (size, r) => `${r.italic ? 'italic ' : ''}${r.bold ? '700 ' : r.semi ? '600 ' : ''}${r.code ? size * .9 : size}px ${r.code ? MONO : FONT}`
function wide(text, size, r) {
  const key = (r.bold ? 'b' : r.semi ? 's' : '') + (r.italic ? 'i' : '') + (r.code ? 'c' : '') + text
  let w = widths.get(key)
  if (w == null) { ruler.font = fontOf(100, r); w = ruler.measureText(text).width / 100; if (widths.size > 60000) widths.clear(); widths.set(key, w) }
  return w * size
}
function tokens(runs) {
  const out = []
  let space = false
  for (const run of runs) for (const m of run.text.matchAll(/\s+|\S+/g)) { if (/^\s/.test(m[0])) space = true; else { out.push({ text: m[0], run, space }); space = false } }
  return out
}
function shorten(toks, size, max) { // very long words get places where they may break
  return toks.flatMap(t => {
    if (wide(t.text, size, t.run) <= max) return [t]
    const out = []; let part = ''
    for (const c of t.text) { if (part && wide(part + c, size, t.run) > max) { out.push(part); part = '' } part += c }
    out.push(part)
    return out.map((text, i) => ({ ...t, text, space: !i && t.space, soft: i > 0 }))
  })
}
function wrap(toks, width, size, chop = true) { // to lines of { items: [{ text, run, x, w, i }], w }
  const lines = []
  let line = { items: [], w: 0 }
  for (let i = 0; i < toks.length;) {
    let j = i + 1
    while (j < toks.length && !toks[j].space && !toks[j].soft) j++
    let unit = toks.slice(i, j).map((t, n) => ({ text: t.text, run: t.run, w: wide(t.text, size, t.run), i: i + n }))
    let w = unit.reduce((s, u) => s + u.w, 0)
    const gap = line.items.length && !toks[i].soft ? wide(' ', size, toks[i].run) : 0
    if (line.items.length && line.w + gap + w > width) { lines.push(line); line = { items: [], w: 0 } }
    if (w > width && chop) {
      for (const u of unit) for (const part of u.text.split(/(?<=[/\-_.,:])/).flatMap(s => wide(s, size, u.run) > width ? [...s] : [s])) {
        const pw = wide(part, size, u.run)
        if (line.w + pw > width && line.items.length) { lines.push(line); line = { items: [], w: 0 } }
        line.items.push({ text: part, run: u.run, w: pw, x: line.w, i: u.i }); line.w += pw
      }
    } else {
      let x = line.items.length ? line.w + gap : 0
      for (const u of unit) { u.x = x; x += u.w; line.items.push(u) }
      line.w = x
    }
    i = j
  }
  if (line.items.length) lines.push(line)
  return lines
}
// The name and first sentence of a page, set so that they fit into the smallest circle.
function makeLabel(p, type) {
  const room = type.sheet.width - type.gutter - type.pad
  const title = shorten(tokens(p.head ? p.head.runs.map(r => ({ ...r, bold: true, href: null })) : [{ text: p.title, bold: true }]), type.name, Math.min(150, room * type.name / type.h1))
  const said = p.lead ? shorten(tokens(splitRuns(p.lead.runs, p.leadEnd)[0]), type.said, Math.min(150, room * type.said / type.body)) : []
  const set = (withSaid) => {
    let best = null
    for (let w = 48; w <= 330; w += 6) {
      const a = wrap(title, w, type.name, false), b = withSaid ? wrap(said, w, type.said, false) : []
      const la = type.name * 1.18, lb = type.said * 1.3, gap = b.length ? type.said * .28 : 0, h = a.length * la + gap + b.length * lb
      let need = 0, y = -h / 2
      const pos = [[], []]
      for (const [n, lines, lh, size] of [[0, a, la, type.name], [1, b, lb, type.said]]) {
        for (const l of lines) {
          const mid = y + lh / 2
          need = Math.max(need, Math.hypot(l.w / 2, Math.abs(mid) + size * .42))
          for (const it of l.items) pos[n][it.i] = { x: it.x - l.w / 2, y: mid + size * .35, w: it.w }
          y += lh
        }
        if (n === 0) y += gap
      }
      need += 6
      if (!best || need < best.need - .01) best = { need, pos, h, w: Math.max(...a.concat(b).map(l => l.w), 1) }
    }
    return best
  }
  return { title, said, bare: set(false), full: said.length ? set(true) : null }
}

/* A sheet: the page at the size at which it is read, in one column. */
function makeSheet(p, type, opt) {
  const { width: W } = type.sheet, left = type.gutter, right = type.pad, body = type.body, LH = Math.round(body * 1.55)
  const out = { w: W, lines: [], boxes: [], beads: [], title: [], said: [], slots: [], rows: [], notes: [] }
  let y = type.pad + 4
  const text = (runs, x, width, size, lh, style = {}) => {
    const ls = wrap(tokens(runs.map(r => ({ ...r, ...style }))), width, size)
    for (const l of ls) { put(l, x, y + lh / 2 + size * .35, size, lh, style); y += lh }
    return ls.length
  }
  const put = (l, x, base, size, lh, style = {}) => {
    const segs = []
    for (const it of l.items) { // neighbours of the same kind become one piece
      const last = segs[segs.length - 1]
      if (last && last.run === it.run && Math.abs(last.x + last.w + wide(' ', size, it.run) - x - it.x) < .5) { last.text += ' ' + it.text; last.w = x + it.x + it.w - last.x }
      else segs.push({ x: x + it.x, w: it.w, text: it.text, run: it.run, soft: style.soft, colour: style.colour })
    }
    out.lines.push({ base, top: base - lh / 2 - size * .35, h: lh, size, segs })
  }
  // The name
  const label = opt.label
  const h1 = Math.min(type.h1, type.h1 * (W - left - right) / Math.max(1, ...label.title.map(t => wide(t.text, type.h1, t.run))))
  for (const l of wrap(label.title, W - left - right, h1, false)) { y += h1 * 1.2; for (const it of l.items) out.title[it.i] = { x: left + it.x, y: y - h1 * .28, w: it.w } }
  out.h1 = h1; y += 6
  const buttons = (words, key, x0 = left) => {
    if (!words || !words.length) return
    let x = x0; y += 6
    for (const word of words) {
      const w = Math.ceil(wide(String(word), type.said, { semi: true }) + 30)
      if (x + w > W - right && x > x0) { x = x0; y += 46 }
      out.slots.push({ word, line: key, x, y, w: Math.min(w, W - x - right), h: 38 }); x += w + 8
    }
    y += 46
  }
  if (p.fresh) { out.lines.push({ base: y + 16, top: y, h: 24, size: type.said, segs: [{ x: left + 22, w: 200, text: 'This page is new.', run: { semi: true }, colour: 'fresh' }] }); out.icons = [{ kind: 'fresh', x: left + 8, y: y + 11 }]; y += 26 }
  buttons(opt.buttons(p.id), null)
  out.icons ||= []
  const box = (kind, runs, head, extra) => { // a note: what was seen, or an open question
    const from = y; y += 9
    const x = left + 34
    out.icons.push({ kind, x: left + 17, y: y + LH * .42 })
    if (head) text([{ text: head }], x, W - x - right - 8, type.said + 1, LH * .92, { semi: true, colour: kind === 'wrong' ? 'red' : null })
    for (const r of runs) text([].concat(r), x, W - x - right - 8, type.said + 1, LH * .88)
    if (extra) extra(x)
    y += 9
    out.boxes.push({ kind, x: left, y: from, w: W - left - right, h: y - from }); y += 12
  }
  // Which row belongs to which line that can be checked, and after which block its note comes.
  const blocks = p.blocks.filter(b => b !== p.head)
  const byBlock = new Map(), after = new Map()
  for (const l of p.lines) {
    let at = blocks.findIndex(b => b.row === l.row)
    if (at < 0) { at = blocks.findIndex(b => b.row > l.row) - 1; if (at < -1) at = blocks.length - 1; if (at < 0) at = 0 }
    if (!blocks.length) continue
    if (!byBlock.has(at)) byBlock.set(at, []); byBlock.get(at).push(l)
  }
  const starts = [...byBlock.keys()].sort((a, b) => a - b)
  starts.forEach((at, i) => {
    let end = at
    while (end + 1 < blocks.length && blocks[end + 1].top === blocks[at].top && blocks[at].top && (i + 1 >= starts.length || end + 1 < starts[i + 1])) end++
    after.set(end, (after.get(end) || []).concat(byBlock.get(at)))
  })
  const note = l => {
    const meaning = { true: 'True', not_true: 'Not true', cannot_tell: "Can't tell" }[l.answer] || 'Not tried yet'
    const always = l.answer === 'not_true' || l.answer === 'cannot_tell', open = opt.open === l.number
    if (!always && !open) return
    const said = []
    if (open) {
      said.push([{ text: { true: 'Somebody tried this line, and it is so.', not_true: "Somebody tried this line, and it isn't so.", cannot_tell: 'Somebody tried this line and could not say whether it is so.' }[l.answer] || 'Nobody has tried yet whether this line is so.' }])
      if (l.firm) said.push([{ text: 'The square means that it has to come out exactly as it is written, because something else depends on it.' }])
    }
    if (l.saw) said.push([{ text: l.answer === 'true' || open ? 'What was seen: ' : '', semi: true }, { text: String(l.saw) }].filter(r => r.text))
    else if (l.answer && l.answer !== 'true') said.push([{ text: 'What was seen was not written down.' }])
    const from = y
    y -= 4
    box({ true: 'true', not_true: 'wrong', cannot_tell: 'unsure' }[l.answer] || 'untried', said, meaning, x => buttons(opt.buttons(p.id, l.number), l.number, x))
    out.notes.push({ line: l, y: from, h: y - from, open: open && !always })
  }
  const quoteX = b => b.quote * 16, itemX = b => Math.max(0, b.indent - 1) * 22
  let prev = null, shownAsk = false
  const ask = () => {
    if (shownAsk) return
    shownAsk = true
    p.open.forEach((q, i) => { if (!i) out.askAt = y; y += 4; box('ask', [[{ text: String(q.text) }], [{ text: 'The page leaves this open.', }]], null) })
  }
  blocks.forEach((b, i) => {
    const mine = byBlock.get(i) || [], x = left + quoteX(b) + itemX(b) + (b.type === 'li' || (b.indent && !(b.marker && mine.length)) || (b.marker && b.marker !== '•') ? 20 : 0) * (b.indent ? 1 : 0)
    const width = W - x - right, from = y
    if (b.type === 'h') {
      y += prev ? 20 : 4; const size = b.level <= 2 ? type.h2 : body * 1.06
      text(b.runs, left + quoteX(b), W - left - right - quoteX(b), size, size * 1.35, { bold: true }); y += 6
    } else if (b.type === 'code') {
      y += 10; const size = body * .82, lh = size * 1.5
      for (const row of b.code) { text([{ text: row.replace(/\t/g, '  ') || ' ', code: true }], x + 10, width - 20, size, lh) }
      out.boxes.push({ kind: 'code', x, y: from + 2, w: width, h: y - from + 8 }); y += 18
    } else if (b.type === 'tr') {
      const n = b.cells.length
      if (type.phone || n > 4) {
        if (b.head) { text([{ text: b.cells.map(plain).filter(Boolean).join(', ') }], x, width, type.said, LH * .9, { soft: true }) }
        else b.cells.forEach((c, j) => { if (c.length) text(c, x, width, body, LH, j ? {} : { semi: true }) })
        y += 10
      } else {
        const firstW = n > 1 ? .34 : 1, xs = b.cells.map((c, j) => j ? x + width * (firstW + (1 - firstW) * (j - 1) / (n - 1)) : x), start = y
        let low = y
        b.cells.forEach((c, j) => { y = start; text(c, xs[j], (j + 1 < n ? xs[j + 1] - 14 : x + width) - xs[j], b.head ? type.said : body, LH, b.head ? { soft: true, semi: true } : {}); low = Math.max(low, y) })
        y = low + 5; out.boxes.push({ kind: 'rule', x, y: y, w: width, h: 1 }); y += 7
      }
    } else {
      if (b.marker && !(mine.length && b.marker === '•')) {
        out.lines.push({ base: y + LH / 2 + body * .35, top: y, h: LH, size: body, segs: [{ x: x - 20, w: b.marker === '•' ? 6 : wide(b.marker, body, {}), text: b.marker, run: {}, soft: true }] })
      }
      if (b === p.lead) { // its first sentence is the one that could be read from far away
        const rest = tokens(splitRuns(b.runs, p.leadEnd)[1]), all = wrap(label.said.concat(shorten(rest, body, width)), width, body, false), count = label.said.length
        for (const l of all) {
          const base = y + LH / 2 + body * .35
          for (const it of l.items) if (it.i < count) out.said[it.i] = { x: x + it.x, y: base, w: it.w }
          const others = l.items.filter(it => it.i >= count)
          if (others.length) put({ items: others }, x, base, body, LH)
          y += LH
        }
      } else text(b.runs, x, width, body, LH)
      y += blocks[i + 1] && blocks[i + 1].indent && b.indent ? 5 : 11
    }
    if (b.quote) out.boxes.push({ kind: 'quote', x: left + quoteX(b) - 14, y: from, w: 3, h: y - from - 6 })
    mine.forEach((l, j) => out.beads.push({ line: l, x: 17 + (b.quote ? quoteX(b) - 6 : 0), y: from + (b.type === 'h' ? 24 : 0) + LH / 2 + j * 17, from, to: y }))
    out.rows.push({ row: b.row, y: from })
    for (const l of after.get(i) || []) {
      const bead = out.beads.find(o => o.line === l); if (bead) bead.to = y - 6
      note(l)
    }
    if (b === p.lead || (!p.lead && !i)) ask()
    prev = b
  })
  ask()
  const chosen = p.questions.filter(q => q.decided != null)
  if (chosen.length) {
    y += 22; text([{ text: 'What this page didn’t say' }], left, W - left - right, type.h2, type.h2 * 1.35, { bold: true }); y += 4
    text([{ text: 'Whoever built it had to decide this.' }], left, W - left - right, body, LH, { soft: true }); y += 8
    for (const q of chosen) { text([{ text: String(q.text) }], left, W - left - right, body, LH, { semi: true }); text([{ text: 'Chosen: ' + q.decided }], left, W - left - right, body, LH); y += 10 }
  }
  y += type.pad + 8
  out.h = Math.max(y, 120)
  // What is still small when the name and the sentence can already be read.
  const small = out.lines.map(l => l.top).filter(t => t > 0)
  out.from = small.length ? Math.min(...small, ...out.boxes.map(b => b.y)) : out.h
  out.small = small.length ? out.h - type.pad - out.from : 0
  out.lines.sort((a, b) => a.top - b.top)
  return out
}

/* ---------- the picture itself ---------- */
export function picture(element, project, options = {}) {
  const buttonsOf = (id, line) => { try { const b = options.buttons && (line === undefined ? options.buttons(id) : options.buttons(id, line)); return Array.isArray(b) ? b.map(String) : [] } catch (e) { console.error(e); return [] } }
  const host = document.createElement('div')
  host.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;contain:strict;display:block'
  if (getComputedStyle(element).display === 'inline') host.style.minHeight = '100%'
  const shade = host.attachShadow({ mode: 'open' })
  shade.innerHTML = `<style>
    :host{all:initial}
    .box{position:absolute;inset:0;overflow:hidden;touch-action:none;outline:none;cursor:default;font-family:${FONT};-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none}
    canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
    .on{position:absolute;margin:0;padding:0;border:0;background:none;color:transparent;font-size:1px;overflow:hidden;cursor:pointer;border-radius:8px;outline-offset:2px;touch-action:none}
    .on.round{border-radius:50%}
    .on:focus{outline:none}.on:focus-visible,.press:focus-visible{outline:3px solid var(--ink);box-shadow:0 0 0 6px var(--paper)}
    .box:focus-visible{box-shadow:inset 0 0 0 3px var(--ink)}
    .press{position:absolute;box-sizing:border-box;margin:0;padding:0 10px;border:1.5px solid var(--ink);border-radius:19px;background:var(--paper);color:var(--ink);font-family:inherit;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;touch-action:none}
    .press:hover{background:var(--ink);color:var(--paper)}
    .read{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:normal}
  </style><div class="box" tabindex="0"><canvas aria-hidden="true"></canvas><div class="over"></div><div class="read"></div></div>`
  element.appendChild(host)
  const box = shade.querySelector('.box'), canvas = shade.querySelector('canvas'), over = shade.querySelector('.over'), said = shade.querySelector('.read')
  const ctx = canvas.getContext('2d')
  const darkQuery = matchMedia('(prefers-color-scheme: dark)'), stillQuery = matchMedia('(prefers-reduced-motion: reduce)')

  let W = 0, H = 0, dpr = 1, type = null, theme = LIGHT, P = null
  let cam = { x: 0, y: 0, k: 1 }
  let cur = { kind: 'whole' } // what somebody is at: whole, area, read or free, with .page, .line and .cam
  let move = null, ready = false, waiting = null, told = null, lit = null, dirty = false, frame = 0
  let scroll = 0, glide = 0, hits = [], hover = null, trail = new Map(), signs = [], signsAt = 0
  const labels = new Map(), sheets = new Map()

  /* --- sizes that depend on the screen --- */
  function setType() {
    const phone = W < 700, said = clamp(Math.min(W, H) / 60, 13, 17), body = phone ? 16 : clamp(Math.min(W, H) / 50, 16, 18)
    type = { phone, said, name: Math.round(said * (phone ? 1.16 : 1.28) * 2) / 2, body, h1: phone ? 27 : 33, h2: phone ? 20 : 22, gutter: 32, pad: phone ? 18 : 30, sheet: { width: Math.max(200, W > H && W > 730 ? Math.min(W - 292, 690) : Math.min(W - (phone ? 14 : 40), 690)) } }
    type.read = Math.hypot(W, H) / 2 * 1.03
    type.mini = type.read * .36
    type.area = areaR()
  }
  function lay() {
    type.k = 0
    for (let i = 0; i < 6; i++) { arrange(P, W / H, type, label); const k = wholeK(); type.k = type.k ? (type.k + k) / 2 : k }
    layRoads(P)
    sheets.clear(); plans.clear()
    for (const p of P.list) p.own_ = null
  }
  const wholeK = () => Math.min(W / P.box.w, H / P.box.h) * .985
  const label = p => { let l = labels.get(p); if (!l) labels.set(p, l = makeLabel(p, type)); return l }
  const openLine = p => cur.page === p && cur.line != null ? cur.line : null
  function sheet(p) {
    const open = openLine(p); let s = sheets.get(p)
    if (!s || s.open !== open) { s = makeSheet(p, type, { label: label(p), open, buttons: buttonsOf }); s.open = open; sheets.set(p, s) }
    return s
  }
  const single = () => !P.root.kids.length
  const readK = p => type.read / p.r0
  const areaR = () => Math.min(W, H) / 2 * .95
  const isLeaf = p => !p.kids.length

  /* --- the names at the other ends of a page's roads --- */
  function wordsThatLead(from, to) {
    for (const b of from.blocks) for (const runs of b.cells || [b.runs || []]) {
      const i = runs.findIndex(r => r.href && resolve(from.id, r.href) === to.id)
      if (i < 0) continue
      const all = (b.cells && b.cells[0] !== runs ? plain(b.cells[0]) + ': ' : '') + plain(runs), at = all.length - plain(runs).length + plain(runs.slice(0, i)).length
      let a = 0, z = all.length
      for (const m of all.matchAll(/[.!?](?=\s)/g)) { if (m.index < at) a = m.index + 1; else if (m.index >= at + runs[i].text.length) { z = m.index + 1; break } }
      let s = all.slice(a, z), n = at - a
      if (s.length > 92) { // the words right around the link
        let x = Math.max(0, n - 44), y = Math.min(s.length, Math.max(x + 92, n + runs[i].text.length))
        if (y === s.length) x = Math.max(0, Math.min(x, y - 92))
        while (x > 0 && s[x - 1] !== ' ') x++
        while (y < s.length && s[y] !== ' ') y--
        s = (x > 0 ? '… ' : '') + s.slice(x, y).trim() + (y < s.length ? ' …' : '')
      }
      return s.trim()
    }
    return ''
  }
  function makeSigns(p, width, bare) {
    const list = []
    for (const q of new Set([...p.out, ...p.in])) {
      const out = p.out.has(q), w = wordsThatLead(out ? p : q, out ? q : p)
      const s = { page: q, out, words: w, w: width }
      s.title = wrap(tokens([{ text: plainTitle(q), bold: true }]), width - 24, type.said + 1)
      s.text = w && !bare ? wrap(tokens([{ text: out ? '“' + w + '”' : 'It says: “' + w + '”' }]), width - 24, type.said) : []
      s.h = 16 + s.title.length * (type.said + 1) * 1.25 + s.text.length * type.said * 1.28 + (s.text.length ? 2 : 0)
      list.push(s)
    }
    return list
  }
  const plainTitle = p => p.head ? plain(p.head.runs) : p.title
  // Where the signs stand: beside the page on a wide screen, above and below on a tall one. Where there is too little
  // room for the words that lead there, only the names are shown. The rest of them follow after the sheet.
  const plans = new Map()
  function plan(p, reading) {
    const key = p.id + (reading ? ' read' : ' area'); let got = plans.get(key)
    if (got) return got
    const full = areaR(), n = p === P.root && !reading ? 0 : new Set([...p.out, ...p.in]).size, half = Math.min(W, H) / 2
    got = { R: full, signs: [], pad: reading ? Math.max(10, W - type.sheet.width > 250 ? Math.min(40, H * .05) : 0) : 0, foot: 0 }
    plans.set(key, got)
    if (!n) return got
    const sides = (inner, bare) => { // two columns
      const w = Math.min(W / 2 - inner - 36, 250), list = makeSigns(p, w, bare), cols = [[], []], tall = [0, 0]
      if (w < 106) return null
      for (const s of list.sort((a, b) => a.page.x - b.page.x)) { let c = s.page.x < p.x ? 0 : 1; if (tall[c] + s.h > H * .5 && tall[1 - c] + s.h < tall[c]) c = 1 - c; cols[c].push(s); tall[c] += s.h + 14 }
      if (Math.max(...tall) > H - 16) { cols[0] = []; cols[1] = []; tall[0] = tall[1] = 0; for (const s of list) { const c = tall[0] <= tall[1] ? 0 : 1; cols[c].push(s); tall[c] += s.h + 14 } }
      if (Math.max(...tall) > H - 16 && !bare) return null
      const out = []
      cols.forEach((col, c) => {
        col.sort((a, b) => a.page.y - b.page.y)
        let y = Math.max(8, H / 2 - (tall[c] - 14) / 2)
        for (const s of col) { s.x = c ? W - 12 - w : 12; s.y = y; s.side = c ? 1 : -1; y += s.h + 14; if (y < H + 14) out.push(s) }
      })
      return out
    }
    const rowsOf = bare => { // one under the other, or two side by side
      const two = (n > 2 || bare && n > 1) && W > 300, w = Math.min(two ? (W - 24) / 2 : W - 16, 330), x0 = (W - (two ? 2 * w + 8 : w)) / 2
      const list = makeSigns(p, w, bare).sort((a, b) => a.page.y - b.page.y || a.page.x - b.page.x), rows = []
      for (let i = 0; i < list.length; i += two ? 2 : 1) { const r = list.slice(i, i + (two ? 2 : 1)); r.forEach((s, j) => { s.x = x0 + j * (w + 8); s.side = 0 }); r.h = Math.max(...r.map(s => s.h)) + 8; for (const s of r) s.h = r.h - 8; rows.push(r) }
      return rows
    }
    const sum = rows => rows.reduce((t, r) => t + r.h, 0)
    if (reading) {
      const beside = W - type.sheet.width > 250 && (sides(type.sheet.width / 2, false) || sides(type.sheet.width / 2, true))
      if (beside) { got.signs = beside; return got }
      let rows = rowsOf(false); if (sum(rows) > H * .46) rows = rowsOf(true)
      let y = 12, below = 26
      for (const r of rows) {
        if (y + r.h < H * .46) { for (const s of r) s.y = y; y += r.h }
        else { for (const s of r) { s.below = true; s.y = below } below += r.h }
        got.signs.push(...r)
      }
      got.pad = y + 14; got.foot = below > 26 ? below : 0
      return got
    }
    const tries = []
    for (const bare of [false, true]) {
      for (const inner of [full, W / 2 - 144]) if (inner > half * .5 && inner <= full) { const signs = sides(inner, bare); if (signs) tries.push({ R: inner, signs, bare }) }
      const rows = rowsOf(bare), top = [], half1 = sum(rows) / 2; let up = 0
      while (rows.length > 1 && up + rows[0].h / 2 <= half1) { up += rows[0].h; top.push(rows.shift()) }
      const low = sum(rows), space = H - up - low - (up ? 14 : 4) - (low ? 16 : 4), R = Math.min(full, space / 2), cy = up + (up ? 14 : 4) + space / 2
      let y = cy - R - 14 - up
      for (const r of top) { for (const s of r) { s.y = y; s.up = true } y += r.h }
      y = cy + R + 16
      for (const r of rows) { for (const s of r) s.y = y; y += r.h }
      tries.push({ R, signs: [...top, ...rows].flat(), bare, dy: cy - H / 2 })
    }
    // The largest circle for which the words that lead there fit as well, unless it would become too small.
    const good = tries.filter(t => t.R >= full * (t.bare ? .72 : .8)).sort((a, b) => a.bare - b.bare || b.R - a.R)[0]
    if (good) { got.R = good.R; got.signs = good.signs; got.dy = good.dy || 0 }
    return got
  }
  function placeSigns() { const p = cur.page; signs = p && (cur.kind === 'read' || cur.kind === 'area') ? plan(p, cur.kind === 'read').signs : [] }
  const topPad = p => plan(p, true).pad // where a sheet begins, when it is read from its beginning
  const maxScroll = p => Math.max(0, Math.round(topPad(p) + sheet(p).h + (plan(p, true).foot || 24) - H))

  /* --- places, as text --- */
  function parsePlace(place) {
    place = place == null ? '' : String(place)
    if (place === '') return { kind: single() ? 'read' : 'whole', page: single() ? P.root : undefined }
    let page = P.pages.get(place)
    if (page) return isLeaf(page) || page === P.root ? { kind: 'read', page } : { kind: 'area', page }
    let id = null
    for (const k of P.pages.keys()) if ((place.startsWith(k + ':') || place.startsWith(k + '~')) && (id == null || k.length > id.length)) id = k
    if (id == null) return { kind: single() ? 'read' : 'whole', page: single() ? P.root : undefined }
    page = P.pages.get(id)
    const rest = place.slice(id.length); let m
    if ((m = /^:(\d+)/.exec(rest))) {
      const n = +m[1], at = /~(\d+)\+(-?[\d.]+)$/.exec(rest)
      if (!page.lines.some(l => l.number === n)) return parsePlace(id)
      return { kind: 'read', page, line: n, row: at && +at[1], off: at && +at[2] }
    }
    if ((m = /^~words(?:~(\d+)\+(-?[\d.]+))?$/.exec(rest))) return { kind: 'read', page, row: m[1] && +m[1], off: m[2] && +m[2] }
    if ((m = /^~at~(-?[\d.e-]+),(-?[\d.e-]+),([\d.e-]+)$/.exec(rest))) return { kind: 'free', page, rel: { x: +m[1], y: +m[2], k: +m[3] } }
    return parsePlace(id)
  }
  function placeOf() {
    if (cur.kind === 'whole') return ''
    const id = cur.page.id
    if (cur.kind === 'area') return id
    if (cur.kind === 'free') { const r = relative(cur.page, cam); return `${id}~at~${+r.x.toFixed(5)},${+r.y.toFixed(5)},${+r.k.toFixed(5)}` }
    let at = ''
    const s = sheet(cur.page), usual = cur.line != null ? lineScroll(cur.page, cur.line) : 0
    if (Math.abs(scroll - usual) > 1) { const y = scroll - topPad(cur.page); let row = null; for (const r of s.rows) if (!row || r.y <= y) row = r; if (row) at = `~${row.row}+${+(y - row.y).toFixed(1)}` }
    if (cur.line != null) return `${id}:${cur.line}${at}`
    if (single() && !at) return ''
    return isLeaf(cur.page) || cur.page === P.root ? (at ? `${id}~words${at}` : id) : `${id}~words${at}`
  }
  const relative = (p, c) => { const m = p === P.root ? { x: 0, y: 0 } : p; return { x: (c.x - m.x) / p.R, y: (c.y - m.y) / p.R, k: c.k * p.R / Math.min(W, H) } }
  const absolute = (p, r) => ({ x: (p === P.root ? 0 : p.x) + r.x * p.R, y: (p === P.root ? 0 : p.y) + r.y * p.R, k: r.k * Math.min(W, H) / p.R })
  function lineScroll(p, n) {
    const b = sheet(p).beads.find(b => b.line.number === n)
    return b ? Math.round(clamp(topPad(p) + b.from - H * .16, 0, maxScroll(p))) : 0
  }
  function camOf(to) {
    if (to.kind === 'whole') return { x: 0, y: 0, k: wholeK() }
    if (to.kind === 'area') { const { R, dy = 0 } = plan(to.page, false), k = R / to.page.R; return { x: to.page.x, y: to.page.y - dy / k, k } }
    if (to.kind === 'read') return { x: to.page.cx, y: to.page.cy, k: readK(to.page) }
    return to.cam || absolute(to.page, to.rel)
  }
  function scrollOf(to) {
    if (to.kind !== 'read') return 0
    if (to.row != null) { const s = sheet(to.page); let row = null; for (const r of s.rows) if (!row || r.row <= to.row) row = r; if (row) return Math.round(clamp(topPad(to.page) + row.y + to.off, 0, maxScroll(to.page))) }
    return to.line != null ? lineScroll(to.page, to.line) : 0
  }

  /* --- movement --- */
  function goTo(to, { quick } = {}) {
    if (!ready) { waiting = to; return }
    const was = cur
    glide = 0; roll = null; aimed = null; hover = null; clearTimeout(settling)
    const same = was.kind === 'read' && to.kind === 'read' && was.page === to.page
    const before = same ? { s: scroll } : null
    cur = { kind: to.kind, page: to.page, line: to.line }
    if (was.line != null && was.page) sheets.delete(was.page)
    if (to.page) sheets.delete(to.page)
    const c = camOf(to), s = scrollOf(to)
    cur.cam = c
    if (!same) signsAt = 0
    placeSigns()
    const still = quick || stillQuery.matches
    if (same) { move = { from: { ...cam }, path: flight(cam, c, Math.min(W, H)), t0: 0, ms: still ? 1 : 260 + Math.min(500, Math.abs(s - before.s) * .25), s0: before.s, s1: s, page: to.page } }
    else {
      const path = flight(cam, c, Math.min(W, H))
      const leaving = was.kind === 'read' ? was.page : null
      move = { path, t0: 0, ms: still ? 1 : clamp(path.S * 370, 300, 1700), s0: scroll, s1: s, page: to.page, leaving }
      if (leaving) { scrolls.clear(); scrolls.set(leaving, scroll) }
      if (to.kind === 'read') scrolls.set(to.page, s)
    }
    wake()
  }
  const scrolls = new Map() // while flying: how far each sheet was read
  function step(now) {
    frame = 0
    if (!ready) return
    let more = false
    if (move) {
      if (!move.t0) move.t0 = now
      const t = clamp((now - move.t0) / move.ms, 0, 1), e = t < 1 ? t * t * t * (t * (6 * t - 15) + 10) : 1
      cam = move.path.at(e)
      if (!move.leaving && cur.kind === 'read' && move.s0 !== move.s1 && !scrolls.size) scroll = lerp(move.s0, move.s1, e)
      if (t >= 1) { scroll = cur.kind === 'read' ? move.s1 : 0; cam = { ...cur.cam }; move = null; scrolls.clear(); rest() } else more = true
    } else if (aimed) {
      const f = 1 - Math.exp(-(now - (aimed.last || now - 16)) / 55); aimed.last = now
      const z = Math.log(aimed.k / cam.k)
      if (Math.abs(z) < .002) { zoomAt(aimed.x, aimed.y, aimed.k / cam.k); aimed = null } else { zoomAt(aimed.x, aimed.y, Math.exp(z * f)); more = true }
    } else if (roll != null && cur.kind === 'read') {
      scroll += (roll - scroll) * (1 - Math.exp(-Math.min(50, now - rolled) / 60)); rolled = now
      if (Math.abs(roll - scroll) < .5) { scroll = roll; roll = null; rest() } else more = true
    } else if (glide && cur.kind === 'read') {
      const dt = Math.min(40, now - (glide.last || now - 16)); glide.last = now
      const s = clamp(scroll + glide.v * dt, 0, maxScroll(cur.page)); glide.v *= Math.exp(-dt / 330)
      if (s === scroll || Math.abs(glide.v) < .02) { scroll = s; glide = 0; rest() } else { scroll = s; more = true }
    }
    if (signsAt < 1 && !move && signs.length) { signsAt = Math.min(1, signsAt + (stillQuery.matches ? 1 : .09)); more = more || signsAt < 1 }
    draw()
    more ||= busy
    if (!move && !aimed && !glide && roll == null && !busy && !fingers.size) overlay(); else quiet()
    if (more) wake()
  }
  let ahead = 0
  function prepare() { // one sheet at a time, while nothing else happens
    clearTimeout(ahead)
    ahead = setTimeout(() => {
      if (move || fingers.size || aimed) return prepare()
      const p = P.list.find(p => !sheets.has(p)); if (!p || sheets.size > 400) return
      sheet(p); prepare()
    }, 30)
  }
  function wake() { if (!frame) frame = requestAnimationFrame(step) }
  function rest() {
    scroll = Math.round(scroll)
    signsAt = Math.max(signsAt, .01)
    const place = placeOf()
    if (place !== told) {
      told = place
      const page = cur.kind === 'whole' ? P.root : cur.page
      if (options.moved) { const info = { place, page: page.id, reading: cur.kind === 'read' }; queueMicrotask(() => options.moved(info)) }
    }
    mirror()
    wake(); prepare()
  }

  /* --- free movement with fingers, wheel and mouse --- */
  let aimed = null, settling = 0, lastDir = 0, roll = null, rolled = 0
  const fingers = new Map()
  const nearest = () => { // the words nearest to the middle of the view
    let best = null, d = 1e18
    const see = p => {
      if (p.r0) { const e = Math.max(0, Math.hypot(p.cx - cam.x, p.cy - cam.y) - p.r0) + Math.hypot(p.cx - cam.x, p.cy - cam.y) * .01; if (e < d) { d = e; best = p } }
      for (const k of p.kids) if (Math.hypot(k.x - cam.x, k.y - cam.y) - k.R < d) see(k)
    }
    see(P.root); return best
  }
  // How far a sheet has opened: 0 in miniature, 1 when it is read. Only the one in the middle of the view opens.
  const reach = p => { const t = rawReach(p); return t && t * (1 - smooth(Math.hypot(p.cx - cam.x, p.cy - cam.y) / p.r0, .85, 1.2)) }
  const rawReach = p => clamp(Math.log(p.r0 * cam.k / type.mini) / Math.log(type.read / type.mini), 0, 1)
  function loosen() { // from a fixed place to free movement
    move = null; glide = 0; roll = null
    if (cur.kind === 'read') { scrolls.clear(); scrolls.set(cur.page, scroll); cur.at = { ...here(cur.page), line: cur.line } }
    if (cur.kind !== 'free') { cur = { kind: 'free', page: cur.page || P.root, was: cur }; signs = []; signsAt = 0 }
  }
  function zoomAt(x, y, f) {
    const q = nearest(), k = clamp(cam.k * f, wholeK() * .8, q ? readK(q) : 1e9)
    const wx = cam.x + (x - W / 2) / cam.k, wy = cam.y + (y - H / 2) / cam.k
    cam = { x: wx - (x - W / 2) / k, y: wy - (y - H / 2) / k, k }
    hold()
  }
  function hold() { // never lose the picture, and find the middle of a page when coming close
    const w = P.box.w / 2, h = P.box.h / 2, loose = smooth(cam.k / wholeK(), 1, 2.5)
    cam.x = clamp(cam.x, -w * loose, w * loose); cam.y = clamp(cam.y, -h * loose, h * loose)
    const q = nearest(); if (!q) return
    const r = q.r0 * cam.k
    if (r > type.mini) {
      const free = (type.read - r) * .9 / cam.k, dx = cam.x - q.cx, dy = cam.y - q.cy, d = Math.hypot(dx, dy)
      if (d > free) { cam.x = q.cx + dx * free / d; cam.y = q.cy + dy * free / d }
    }
  }
  function settle() { // every movement ends where something can be read
    settling = 0
    if (cur.kind !== 'free') return
    const q = nearest(), t = q ? rawReach(q) : 0, wk = wholeK()
    if (q && t > 0) { const again = cur.was && cur.was.kind === 'read' && cur.was.page === q ? cur.was.at : {}; if (t > (lastDir > 0 ? .12 : .85)) return goTo({ kind: 'read', page: q, ...again }); if (lastDir > 0 || t > .02) { const p = isLeaf(q) ? q.parent || q : q; if (lastDir < 0) return goTo(p === P.root ? { kind: 'whole' } : { kind: 'area', page: p }); return goTo({ kind: 'read', page: q }) } }
    if (cam.k < wk * 1.12) return goTo(parsePlace(''))
    const home = inside()
    for (const p of [home, ...home.kids]) if (p !== P.root && !isLeaf(p)) {
      const k = plan(p, false).R / p.R
      if (Math.abs(Math.log(cam.k / k)) < .14 && Math.hypot(cam.x - p.x, cam.y - p.y) * cam.k < Math.min(W, H) * .16) return goTo({ kind: 'area', page: p })
    }
    // Between the circles there is nothing to read: go to what is nearest.
    let words = 0
    for (const h of hits) if (h.kind === 'page' && h.named && h.x > 0 && h.x < W && h.y > 0 && h.y < H) words++
    if (!words && q) { const f = (Math.hypot(q.cx - cam.x, q.cy - cam.y) * cam.k + q.r0 * cam.k) > Math.min(W, H) * .6; if (f) return goTo({ kind: 'free', page: q, cam: { x: q.cx, y: q.cy, k: Math.min(cam.k, type.mini * .98 / q.r0) } }) }
    cur = { kind: 'free', page: home, cam: { ...cam } }
    rest()
  }
  function inside() { // the page that somebody is in
    let p = P.root
    for (;;) {
      const k = p.kids.find(k => Math.hypot(k.x - cam.x, k.y - cam.y) < k.R && k.R * cam.k > areaR() * (isLeaf(k) ? .55 : .7))
      if (!k) return p
      p = k; if (isLeaf(p)) return p
    }
  }

  /* --- drawing --- */
  const X = x => (x - cam.x) * cam.k + W / 2, Y = y => (y - cam.y) * cam.k + H / 2
  // What appears and goes as somebody comes closer does so at a certain size, in a fifth of a second. So nothing is ever left half visible.
  let tick = 0, tickAt = 0, tickMs = 16, busy = false
  function ease(p, key, on) {
    const e = p.eases ||= {}, v = e[key], want = on ? 1 : 0
    if (!v || v.tick < tick - 1 || stillQuery.matches) { e[key] = { tick, at: want }; return want }
    if (v.tick !== tick) { v.tick = tick; const d = tickMs / 190; v.at = v.at < want ? Math.min(want, v.at + d) : Math.max(want, v.at - d) }
    if (v.at !== want) busy = true
    return v.at * v.at * (3 - 2 * v.at)
  }
  const openness = p => p === P.root ? 1 : isLeaf(p) ? 0 : ease(p, 'open', p === cur.page && cur.kind === 'area' ? p.R * cam.k > plan(p, false).R * .7 : p.R * cam.k > areaR() * .74 && p.r0 * cam.k > label(p).bare.need * .68)
  const circle = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, TAU) }
  const rounded = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, Math.min(r, w / 2, h / 2))) }
  const faded = (a, f) => { if (a <= .004) return; const o = ctx.globalAlpha; ctx.globalAlpha = o * Math.min(1, a); f(); ctx.globalAlpha = o }
  const isLit = p => !lit || lit.pages.has(p)
  const holdsLit = p => !lit || lit.around.has(p)
  const veil = p => isLit(p) ? 1 : .22

  function draw() {
    const now = performance.now(); tick++; tickMs = clamp(now - tickAt, 4, 50); tickAt = now; busy = false
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1
    ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, W, H)
    hits = []
    const late = [], root = P.root, b = P.box, k = cam.k
    if (!single()) {
      const w = b.w * k, h = b.h * k
      rounded(X(0) - w / 2, Y(0) - h / 2, w, h, b.corner * k)
      ctx.fillStyle = theme.whole; ctx.fill(); ctx.strokeStyle = theme.edge; ctx.lineWidth = 1; ctx.stroke()
      hits.push({ kind: 'page', page: root, key: 'whole', label: '', x: X(0), y: Y(0), w, h, act: () => goTo({ kind: 'whole' }), back: true })
      inner(root, 1, late)
    } else { late.push([root, () => words(root, 1)]); ctx.fillStyle = tone(theme, HUES[0], 1); ctx.fillRect(0, 0, W, H) }
    const at = cur.kind === 'whole' || cur.kind === 'free' && !cur.page ? null : cur.page
    if (at && cur.kind === 'area' && !lit) { circle(X(at.x), Y(at.y), at.R * k); ctx.strokeStyle = theme.ink; ctx.lineWidth = 2.5; ctx.stroke() }
    if (hover && cur.kind !== 'read' && hover !== root) { circle(X(hover.x), Y(hover.y), hover.R * k); ctx.strokeStyle = theme.ink; ctx.lineWidth = 1.5; ctx.stroke() }
    const signed = signs.length && signsAt > 0 && !lit
    // First what lies elsewhere, then the signs, and on top the page that somebody is at.
    const here = signed && cur.kind === 'area' ? new Set(P.list.filter(p => chain(p).includes(cur.page))) : null
    const lay = test => { for (const n of [1, 2]) for (const l of late) if (l[n] && test(l[0])) l[n]() }
    if (here) { lay(p => !here.has(p)); faded(signsAt, drawSigns); lay(p => here.has(p)) } else lay(() => true)
    if (signed && cur.kind === 'read') faded(signsAt, drawSigns)
    slots()
  }

  // What lies inside a page: its middle, the roads around that, and the pages that belong to it.
  function inner(p, vis, late) {
    const k = cam.k, o = openness(p), x = X(p.cx), y = Y(p.cy), r = p.r0 * k
    const seen = lerp(.55, 1, o) * vis
    faded(seen, () => {
      if (x + r > 0 && x - r < W && y + r > 0 && y - r < H) {
        ctx.fillStyle = tone(theme, p.hue, p.depth + 1)
        circle(x, y, r); ctx.fill()
        if (o > 0) faded(o, () => { ctx.strokeStyle = theme.edge; ctx.lineWidth = 1; ctx.stroke() })
        if (p.kids.length > 1 && o > 0 && r > 24) faded(o * .8, () => { // a hand, as on a clock, that points to where one begins
          const a = p.kids[0].spot.a, q = clamp(r * .1, 4.5, 8), at = (d, t) => [x + Math.cos(a) * d - Math.sin(a) * t, y + Math.sin(a) * d + Math.cos(a) * t]
          ctx.beginPath(); ctx.moveTo(...at(r - 3, 0)); ctx.lineTo(...at(r - 3 - q, q * .95)); ctx.lineTo(...at(r - 3 - q, -q * .95)); ctx.closePath(); ctx.fillStyle = deep(theme, p.hue); ctx.fill()
        })
        if (o >= .5) hits.push({ kind: 'page', page: p, key: 'words:' + p.id, named: true, x, y, r, middle: true, act: () => goTo({ kind: 'read', page: p }) })
      }
    })
    if (o > .02 && p.roads.length) faded(o * (lit ? .35 : 1), () => {
      for (const strong of [false, true]) for (const q of p.roads) {
        const on = hover && (q.x === hover || q.y === hover)
        if (on !== strong && !(on === null && !strong)) continue
        ctx.strokeStyle = on ? theme.ink : theme.dark ? 'rgba(235,225,255,.34)' : 'rgba(74,58,92,.36)'
        line(q.pts, 0, Math.max(1, Math.min(p.laneStep * k * .85, 9) * (.25 + .75 * Math.sqrt(q.n / P.busiest))))
      }
    })
    // The roads of the page that somebody is at, or points to. The circles are drawn over them, so they never cross words.
    const at = cur.kind === 'whole' ? null : cur.page
    if (o > .5 && !lit) for (const [q, alpha] of [[at, 1], [hover !== at && hover, .9]]) if (q && q !== P.root) {
      ctx.save(); if (p !== P.root) { circle(X(p.x), Y(p.y), p.R * k); ctx.clip() }
      ownRoads(q, alpha * smooth(o, .5, 1)); ctx.restore()
    }
    for (const c of p.kids) {
      const cx = X(c.x), cy = Y(c.y), cr = c.R * k
      if (cr < .7 || cx + cr < -60 || cx - cr > W + 60 || cy + cr < -40 || cy - cr > H + 60) continue
      const v = lerp(.5, 1, o) * vis * (holdsLit(c) ? 1 : .35)
      faded(v, () => {
        circle(cx, cy, cr); ctx.fillStyle = tone(theme, c.hue, c.depth); ctx.fill()
        ctx.strokeStyle = theme.edge; ctx.lineWidth = 1; if (cr > 4) ctx.stroke()
      })
      if (o >= .5) hits.push({ kind: 'page', page: c, key: 'page:' + c.id, named: true, x: cx, y: cy, r: cr, act: () => visit(c) })
      if (c.kids.length && cr > 7) inner(c, v, late)
      if (lit && isLit(c) && !(c.kids.length && openness(c) > .5)) late.push([c, () => { circle(cx, cy, cr + 2); ctx.strokeStyle = theme.dark ? '#ffd84d' : '#e0a100'; ctx.lineWidth = 4; ctx.stroke() }])
      late.push([c, () => words(c, lit && isLit(c) ? 1 : vis * o)])
      if (cr > 7) late.push([c, null, () => marks(c, cx, cy, cr, c.marks, vis * lerp(.0, 1, o) * (c.r0 && isLeaf(c) ? 1 - smooth(reach(c), .1, .6) : 1), 'mark:')])
    }
    if (lit && isLit(p) && o > .5) late.push([p, () => { circle(x, y, r + 2); ctx.strokeStyle = theme.dark ? '#ffd84d' : '#e0a100'; ctx.lineWidth = 4; ctx.stroke() }])
    if (o > .5) late.push([p, null, () => marks(p, x, y, r, p.own, vis * o * (1 - smooth(reach(p), .1, .6)), 'own:')])
    if (p === P.root) late.push([p, () => words(p, 1)])
  }
  function visit(p) {
    if (cur.page === p.parent || cur.kind === 'whole') trail.delete((p.parent || p).id); else trail.clear()
    if (isLeaf(p)) return goTo({ kind: 'read', page: p })
    goTo({ kind: 'area', page: p })
  }
  function line(pts, off, width) {
    if (pts.length < 2) return
    ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.beginPath()
    let px = 0, py = 0
    for (let i = 0; i < pts.length; i++) {
      let x = X(pts[i].x), y = Y(pts[i].y)
      if (off) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1
        x += -(b.y - a.y) / l * off; y += (b.x - a.x) / l * off
      }
      if (!i) ctx.moveTo(x, y); else if (i === 1 || Math.abs(x - px) + Math.abs(y - py) > .7 || i === pts.length - 1) ctx.lineTo(x, y); else continue
      px = x; py = y
    }
    ctx.stroke()
  }
  function ownRoads(p, alpha) {
    if (reach(p) >= .999) return
    p.own_ ||= [...new Set([...p.out, ...p.in])].map(q => ({ q, pts: road(p, q) }))
    const n = p.own_.length
    faded(alpha * (1 - smooth(reach(p), .5, 1)), () => p.own_.forEach((r, i) => {
      const off = (i - (n - 1) / 2) * Math.min(4.5, (type.phone ? 12 : 18) / n)
      ctx.strokeStyle = theme.halo; line(r.pts, off, type.phone ? 3.2 : 4.6)
      ctx.strokeStyle = deep(theme, r.q.hue); line(r.pts, off, type.phone ? 1.8 : 2.6)
    }))
  }
  // Signs of what needs somebody: a cross that isn't true, a question that is open, a star for what is new.
  function icon(kind, x, y, r) {
    if (kind === 'wrong' || kind === 'ask' || kind === 'fresh') {
      if (kind === 'fresh') { ctx.beginPath(); for (let i = 0; i < 16; i++) { const a = i * TAU / 16 - Math.PI / 2, d = i % 2 ? r * .74 : r * 1.12; ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d) } ctx.closePath() }
      else if (kind === 'ask') rounded(x - r, y - r, r * 2, r * 2, r * .62)
      else circle(x, y, r)
      ctx.fillStyle = kind === 'wrong' ? theme.red : kind === 'ask' ? theme.ask : theme.fresh; ctx.fill()
      const light = theme.dark && kind !== 'wrong' ? '#17151d' : '#fff'
      ctx.strokeStyle = light; ctx.fillStyle = light; ctx.lineCap = 'round'
      if (kind === 'wrong') { const d = r * .38; ctx.lineWidth = Math.max(1, r * .26); ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d); ctx.stroke() }
      else if (kind === 'ask') { ctx.font = `700 ${r * 1.5}px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('?', x, y + r * .54); ctx.textAlign = 'left' }
      else { ctx.beginPath(); for (let i = 0; i < 8; i++) { const a = i * TAU / 8 - Math.PI / 2, d = i % 2 ? r * .2 : r * .62; ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d) } ctx.fill() }
    }
  }
  const TELL = { wrong: 'Something here isn’t true', ask: 'Something here is still open', fresh: 'Something here is new' }
  function marks(p, x, y, r, which, alpha, key) {
    const list = ['wrong', 'ask', 'fresh'].filter(m => which[m])
    if (!list.length || alpha < .02 || (lit && !isLit(p))) return
    const b = clamp(r * .15, 4.5, type.phone ? 10 : 12)
    if (r > type.read) return
    list.forEach((m, i) => {
      const a = Math.PI / 2 - (i - (list.length - 1) / 2) * 2.5 * b / r, bx = x + Math.cos(a) * r, by = y + Math.sin(a) * r
      if (bx < -20 || bx > W + 20 || by < -20 || by > H + 20) return
      faded(alpha, () => { circle(bx, by, b + 1.8); ctx.fillStyle = theme.halo; ctx.fill(); icon(m, bx, by, b) })
      if (alpha > .5 && b >= 6) hits.push({ kind: 'mark', key: key + m + ':' + p.id, label: `${TELL[m]}: ${plainTitle(p)}`, x: bx, y: by, r: b + 2, act: () => findMark(p, m, key === 'own:') })
    })
  }
  function findMark(p, m, own) { // straight to the first thing that a sign is about
    const has = q => m === 'wrong' ? q.wrong.length : m === 'ask' ? q.open.length : q.fresh || q.newLines.length
    const look = q => { if (has(q)) return q; if (own) return null; for (const c of q.kids) { const f = look(c); if (f) return f } return null }
    const q = look(p); if (!q) return
    if (m === 'wrong') goTo({ kind: 'read', page: q, line: q.wrong[0].number })
    else if (m === 'fresh' && !q.fresh) goTo({ kind: 'read', page: q, line: q.newLines[0].number })
    else goTo({ kind: 'read', page: q })
  }
  // True is full, not true is a red cross, can't tell is half full, not tried is empty. Firm lines are square.
  function bead(l, x, y, r, hue, lift) {
    const shape = q => { if (l.firm) { ctx.beginPath(); ctx.rect(x - q * .92, y - q * .92, q * 1.84, q * 1.84) } else circle(x, y, q) }
    const ink = deep(theme, hue)
    if (lift) { shape(r + 3.5); ctx.fillStyle = theme.dark ? '#ffd84d' : '#ffc400'; ctx.fill() }
    shape(r); ctx.fillStyle = l.answer === 'true' ? ink : l.answer === 'not_true' ? theme.red : theme.paper; ctx.fill()
    ctx.strokeStyle = l.answer === 'not_true' ? theme.red : ink; ctx.lineWidth = Math.max(1, r * .24); ctx.stroke()
    const light = theme.dark && l.answer !== 'not_true' ? '#17151d' : '#fff'
    if (l.answer === 'not_true') { const d = r * .42; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, r * .3); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d); ctx.stroke() }
    if (l.answer === 'true' && r > 5) { ctx.strokeStyle = light; ctx.lineWidth = r * .28; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(x - r * .42, y + r * .02); ctx.lineTo(x - r * .1, y + r * .36); ctx.lineTo(x + r * .45, y - r * .34); ctx.stroke() }
    if (l.answer === 'cannot_tell') { ctx.save(); shape(r); ctx.clip(); ctx.fillStyle = ink; ctx.fillRect(x - r, y - r, r, r * 2); ctx.restore() }
  }
  const beadTells = l => ({ true: 'True', not_true: 'Not true', cannot_tell: 'Can’t tell' }[l.answer] || 'Not tried yet') + ': ' + l.text.replace(/[*`]|\]\([^)]*\)|\[/g, '')

  /* The words of a page: from its name alone, over its sheet in miniature, to the sheet that is read.
     Everything moves from one to the other, and nothing is swapped. */
  function words(p, vis) {
    if (vis < .01) return
    const k = cam.k, root = p === P.root, leaf = isLeaf(p), l = label(p)
    const o = leaf ? 0 : openness(p), R = p.R * k, rho = (p.r0 || p.R) * k
    let x = X(leaf ? p.x : lerp(p.x, p.cx, o)), y = Y(leaf ? p.y : lerp(p.y, p.cy, o))
    const size = leaf ? R : lerp(R, rho, o)
    if (x + size < -80 || x - size > W + 80 || y + size < -60 || y - size > H + 60) return
    const fits = (r, need, key) => ease(p, key, r > need)
    const marked = leaf && (p.marks.wrong || p.marks.ask || p.marks.fresh) ? 9 : 0, raise = marked ? clamp(l.full ? l.full.need * 1.3 - R : 0, 0, marked) : 0
    const nameFar = fits(R, l.bare.need, 'name'), nameNear = leaf ? 0 : fits(rho, 0, 'near')
    let na = leaf ? nameFar : lerp(nameFar, root ? 1 : nameNear, o)
    let beside = 0
    if (p.perch && nameFar < 1 && (p.parent === P.root || p.parent.R * k > type.area * .97)) { beside = 1 - nameFar; na = lerp(1, na, o) }
    else if (p.depth === 1) na = Math.max(na, 1 - o) // the parts of the whole always have their names
    const l1 = l.full || l.bare, s0 = Math.max(7.2 * type.said, (l1.h + 62) / 1.42, (l1.w + 16) / 1.18) // from this size on the sheet can be seen
    const farSaid = l.full ? fits(R, l.full.need + marked, 'said') : 0
    let q = leaf || !l.full ? farSaid : lerp(farSaid, fits(rho, l.full.need, 'nearSaid'), o)
    const near = leaf || root ? 1 : smooth(o, .6, 1), t = near ? reach(p) : 0, e = smooth(t)
    const pp = ease(p, 'sheet', near > .5 && rho > s0) * near
    const dim = veil(p), h = lerp(l.bare.h, l.full ? l.full.h : l.bare.h, q)
    const wp = 1.18 * rho, sh = pp > 0 ? sheet(p) : null, padT = Math.max(8, rho * .08)
    // The sheet in miniature is as high as what is on it.
    const issues = sh ? attention(p, x, 0, rho, 0) * (1 - smooth(t, 0, .3)) : 0, fold = sh ? folded(p, sh, wp - padT * 2, Math.max(16, 1.42 * rho - padT * 2 - h - 10 - issues)) : null
    const hp = sh ? padT * 2 + h + issues + (fold.h ? 10 + fold.h : 0) : 0
    const s = scrolls.has(p) ? scrolls.get(p) : cur.page === p && cur.kind === 'read' ? scroll : 0
    const sx = x - type.sheet.width / 2, sy = sh ? y - H / 2 + topPad(p) - s : 0
    if (beside) { x += p.perch[0] * (R + l.bare.w / 2 + 5) * beside; y += p.perch[1] * (R + l.bare.h / 2 + 2) * beside }
    const clip = sh && t > 0 && t < 1
    let ly = y - raise * farSaid
    if (t === 0 && !pp) {
      // Where the sentence would be cut off by the edge of the screen, the name alone moves to where it can be read.
      const lw = lerp(l.bare.w, l.full ? l.full.w : l.bare.w, farSaid || q) / 2, inside = Math.min(x - lw, W - x - lw, ly - h / 2, H - ly - h / 2) > 1
      const whole = ease(p, 'whole', inside), bw = l.bare.w / 2 + 6, bh = l.bare.h / 2 + 5
      if (whole < 1) {
        const nx = clamp(x, bw, W - bw), ny = clamp(y, bh, H - bh), free = Math.hypot(nx - x, ny - y) + Math.min(l.bare.need, size) * .9 < size && !beside
        vis *= Math.max(whole, ease(p, 'moved', free))
        x = lerp(nx, x, whole); ly = lerp(ny, ly, whole); q *= whole
      }
    }
    if (signs.length && signsAt > 0 && cur.kind === 'area' && t === 0) { // nor does a name show under a sign
      const lw = lerp(l.bare.w, l.full ? l.full.w : l.bare.w, q) / 2, cy = sh ? lerp(ly, y - hp / 2 + padT + h / 2, pp) : ly
      for (const g of signs) if (g.x < x + lw && g.x + g.w > x - lw && g.y < cy + h / 2 && g.y + g.h > cy - h / 2) { vis *= 1 - signsAt; break }
    }
    if (vis < .01) return
    if (sh) {
      const top = y - hp / 2
      ly = lerp(y, top + padT + h / 2, pp)
      if (clip) { ctx.save(); circle(x, y, rho - 1); ctx.clip() }
      const px = lerp(x - wp / 2, sx, e), py = lerp(top, sy, e), pw = lerp(wp, type.sheet.width, e), ph = lerp(hp, sh.h, e * e)
      faded(pp * vis * lerp(1, dim, .7), () => {
        rounded(px, py, pw, ph, 5); ctx.fillStyle = theme.paper; ctx.fill()
        if (t >= 1) { ctx.strokeStyle = theme.edge; ctx.lineWidth = 1; ctx.stroke() }
      })
      attention(p, x, top + padT + h + 8, rho, pp * vis * (1 - smooth(t, 0, .3)))
      faded(pp * vis * dim, () => body(p, sh, { x, y, t, e, sx, sy, top: top + padT + h + 10 + issues, s0: fold.s }))
    }
    // The name and the first sentence, word by word
    const ink = theme.ink, draws = (toks, bare, full, to, from, size1, mix, alpha) => {
      if (alpha < .01) return
      ctx.fillStyle = ink
      faded(alpha * vis * (lit && t < .5 ? Math.max(dim, .3) : lit ? .35 : 1), () => {
        const f = lerp(1, size1 / from, e)
        toks.forEach((tk, i) => {
          const a = bare ? bare[i] : full[i], b = full ? full[i] : a, w = to && to[i]
          if (!a || !b) return
          let wx = x + lerp(a.x, b.x, mix), wy = ly + lerp(a.y, b.y, mix)
          if (w && e) { wx = lerp(wx, sx + w.x, e); wy = lerp(wy, sy + w.y, e) }
          if (wy < -30 || wy > H + 40) return
          if (f === 1) { ctx.font = fontOf(from, tk.run); ink_(tk.run, e, wx, wy, tk.text, a.w) }
          else { ctx.save(); ctx.translate(wx, wy); ctx.scale(f, f); ctx.font = fontOf(from, tk.run); ink_(tk.run, e, 0, 0, tk.text, a.w); ctx.restore() }
        })
      })
    }
    const halo = beside && (p.perch[0] || p.perch[1]) ? tone_(p.parent) : null
    const ink_ = (run, e, wx, wy, text, w) => {
      if (halo) { ctx.strokeStyle = halo; ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.strokeText(text, wx, wy) }
      const go = run.href && e > .5 && target(p, run.href)
      if (go) { ctx.fillStyle = theme.link; ctx.fillRect(wx, wy + 2, w, 1) } else ctx.fillStyle = ink
      ctx.fillText(text, wx, wy)
    }
    draws(l.title, l.bare.pos[0], l.full && l.full.pos[0], sh && sh.title, type.name, sh ? sh.h1 : type.name, q, Math.max(na, pp))
    if (l.full) draws(l.said, null, l.full.pos[1], sh && sh.said, type.said, type.body, 1, smooth(q, .35, 1) || (t > .5 ? 1 : 0))
    if (clip) ctx.restore()
    if (t >= 1 && l.full) l.said.forEach((tk, i) => { const go = tk.run.href && target(p, tk.run.href), w = sh.said[i]; if (go && w) linkHit(go, tk.text, sx + w.x, sy + w.y - type.body, w.w, type.body * 1.5) })
    if (sh) beads(p, sh, { x, y, rho, t, e, alpha: pp * vis })
    else if (lit && isLit(p)) beads(p, null, { x, y, rho: leaf ? R : lerp(R, rho, o), t: 0, e: 0, alpha: 1 })
  }
  const tone_ = p => p === P.root ? theme.whole : tone(theme, p.hue, p.depth)
  // On a sheet in miniature: what it is that needs somebody.
  const lineText = (l, x, y) => { for (const i of l.items) ctx.fillText(i.text, x + i.x, y) }
  function attention(p, x, y, rho, alpha) {
    if (!(p.own.wrong || p.own.ask || p.own.fresh) || rho < type.mini * .5) return 0
    if (!p.about || p.about.type !== type) {
      const cut = s => { s = s.replace(/[*`]|\]\([^)]*\)|\[/g, ''); if (s.length <= 74) return s; return s.slice(0, s.lastIndexOf(' ', 70)) + ' …' }
      const list = []
      if (p.wrong[0]) list.push(['wrong', 'Not true: ' + cut(p.wrong[0].text)])
      if (p.open[0]) list.push(['ask', cut(String(p.open[0].text))])
      if (p.fresh) list.push(['fresh', 'This page is new.']); else if (p.newLines[0]) list.push(['fresh', 'New: ' + cut(p.newLines[0].text)])
      p.about = list.slice(0, 2).map(([kind, t]) => ({ kind, lines: wrap(tokens([{ text: t }]), type.mini * .66, type.said) })); p.about.type = type
    }
    // As many as there is room for, with some of the sheet still to be seen.
    const lh = type.said * 1.25, l = label(p), room = 1.42 * rho - 26 - (l.full || l.bare).h - 34, some = []
    let tall = 0
    for (const a of p.about) if (tall + a.lines.length * lh + 5 < room) { some.push(a); tall += a.lines.length * lh + 5 }
    const show = ease(p, 'about', some.length > 0)
    if (!some.length) return 0
    let h = 0
    faded(alpha * show, () => { for (const a of some) {
      const w = Math.max(...a.lines.map(l => l.w)) + 24, x0 = x - w / 2
      icon(a.kind, x0 + 8, y + h + lh * .55, 7.5); ctx.fillStyle = theme.ink; ctx.font = fontOf(type.said, {})
      for (const l of a.lines) { lineText(l, x0 + 24, y + h + lh * .82); h += lh }
      h += 5
    } })
    return (tall + 4) * show
  }
  // Everything on a sheet apart from its name and first sentence. Small, it is folded into columns; coming closer, these slide under each other.
  function folded(p, sh, wide, room) {
    if (!sh.small) return { s: .1, h: 0 }
    if (!sh.cols) {
      const w = type.mini * 1.18 - 20, h = Math.max(40, type.mini * 1.32 - (label(p).full || label(p).bare).h - 26)
      const c = clamp(Math.ceil(Math.sqrt(sh.small * w / (sh.w * h)) - .15), 1, 6)
      sh.cols = [sh.from]
      for (let j = 1; j < c; j++) { const ideal = sh.from + sh.small * j / c, l = sh.lines.find(l => l.top >= ideal - 2); if (l && l.top > sh.cols[sh.cols.length - 1]) sh.cols.push(l.top) }
      sh.cols.push(sh.h)
    }
    const c = sh.cols.length - 1, tall = Math.max(...sh.cols.slice(1).map((y, j) => Math.min(y, sh.h - type.pad) - sh.cols[j]))
    const s = Math.max(.01, Math.min(wide / (c * sh.w), room / tall, .8))
    return { s, h: tall * s }
  }
  function body(p, sh, v) {
    if (!sh.small) return
    const s0 = v.s0, c = sh.cols.length - 1
    const s = v.t >= 1 ? 1 : Math.exp(lerp(Math.log(s0), 0, v.e)), tx = smooth(v.t, .4, .95), ty = smooth(v.t, 0, .55)
    const x0 = lerp(v.x - c * sh.w * s0 / 2, v.sx, v.e), y0 = lerp(v.top, v.sy + sh.from, v.e), colour = { red: theme.red, fresh: theme.fresh }
    const lines = lit && lit.pages.get(p)
    for (let j = 0; j < c; j++) {
      const a = sh.cols[j], z = sh.cols[j + 1], cx = x0 + j * sh.w * s * (1 - tx), cy = y0 + (a - sh.from) * s * ty
      if (cy > H || cy + (z - a) * s < 0 || cx > W || cx + sh.w * s < 0) continue
      const sy = y => cy + (y - a) * s
      if (j && v.t > 0 && v.t < 1) { ctx.fillStyle = theme.paper; ctx.fillRect(cx + 1, cy - 2 * s, sh.w * s - 2, (z - a) * s) }
      for (const b of sh.boxes) {
        const from = Math.max(b.y, a), to = Math.min(b.y + b.h, z); if (to <= from || sy(from) > H || sy(to) < 0) continue
        const bx = cx + b.x * s, bw = Math.max(b.w * s, .6), bh = Math.max((to - from) * s, .6)
        if (b.kind === 'quote' || b.kind === 'rule') { ctx.fillStyle = b.kind === 'rule' ? theme.edge : tone(theme, p.hue || HUES[6], 3); ctx.fillRect(bx, sy(from), bw, bh) }
        else {
          rounded(bx, sy(from), bw, bh, 9 * s); ctx.fillStyle = b.kind === 'code' ? theme.code : tone(theme, p.hue || [.93, .02, 80], 1, theme.dark ? .75 : .38); ctx.fill()
          if (b.kind === 'wrong' || b.kind === 'ask' || b.kind === 'unsure') { ctx.fillStyle = b.kind === 'wrong' ? theme.red : theme.ask; ctx.fillRect(bx, sy(from), Math.max(4 * s, .8), bh) }
        }
      }
      if (lines) for (const b of sh.beads) if (lines.has(b.line.number) && b.from >= a && b.from < z) { ctx.fillStyle = theme.lit; rounded(cx + 28 * s, sy(b.from) - 3 * s, (sh.w - 28 - type.pad * .5) * s, Math.max(3, (Math.min(b.to, z) - b.from - 4) * s), 6 * s); ctx.fill() }
      for (const b of sh.beads) if (b.line.new && v.t > 0 && b.from >= a && b.from < z && !lit) { ctx.fillStyle = theme.fresh; ctx.fillRect(cx + 1 * s, sy(b.from), 4 * s, (Math.min(b.to, z) - b.from - 8) * s) }
      let on = null
      for (const l of sh.lines) {
        if (l.top < a || l.top >= z) continue
        const y = sy(l.base), px = l.size * s
        if (y < -6 || y - px > H + 6) continue
        let dim = 1
        if (lines) { on = sh.beads.find(b => lines.has(b.line.number) && l.top >= b.from - 4 && l.top < b.to - 4); dim = on ? 1 : .35 }
        const ta = s === 1 ? 1 : smooth(px, 4, 5.6)
        if (ta < 1) faded((1 - ta) * dim, () => { ctx.fillStyle = theme.line; const g = l.segs[0], n = l.segs[l.segs.length - 1], th = Math.max(.7, px * (l.size > type.body * 1.1 ? .6 : .36)); ctx.fillRect(cx + g.x * s, y - px * .34 - th / 2, Math.max(1, (n.x + n.w - g.x) * s), th) })
        if (ta > 0) faded(ta * dim, () => {
          if (s !== 1) { ctx.save(); ctx.translate(cx, y); ctx.scale(s, s) }
          const ox = s === 1 ? cx : 0, oy = s === 1 ? y : 0
          for (const g of l.segs) {
            const go = g.run.href && target(p, g.run.href)
            ctx.font = fontOf(l.size, g.run)
            if (g.run.code && g.w && l.size >= type.body * .9) { ctx.fillStyle = theme.code; ctx.beginPath(); ctx.roundRect(ox + g.x - 2, oy - l.size * .82, g.w + 4, l.size * 1.12, 4); ctx.fill() }
            ctx.fillStyle = go ? theme.link : g.colour ? colour[g.colour] : g.soft ? theme.soft : theme.ink
            ctx.fillText(g.text, ox + g.x, oy)
            if (go) { ctx.fillRect(ox + g.x, oy + 2.5, g.w, 1); if (s === 1) linkHit(go, g.text, cx + g.x, y - l.size, g.w, l.size * 1.45) }
          }
          if (s !== 1) ctx.restore()
        })
      }
      if (v.t > .3) for (const i of sh.icons) if (i.y >= a - 40 && i.y < z) faded(smooth(v.t, .3, .7), () => { if (i.kind === 'wrong' || i.kind === 'ask' || i.kind === 'fresh') icon(i.kind, cx + i.x * s, sy(i.y), 9 * s); else bead({ answer: { true: 'true', unsure: 'cannot_tell' }[i.kind] }, cx + i.x * s, sy(i.y), 7 * s, p.hue) })
    }
  }
  function target(p, href) { // what a link in the words leads to, if it leads anywhere
    const id = resolve(p.id, href)
    if (id != null && P.pages.has(id)) return P.pages.get(id)
    return /^(https?:|mailto:)/i.test(href) ? href : null
  }
  function linkHit(go, text, x, y, w, h) {
    if (y > H || y + h < 0) return
    hits.push({ kind: 'link', key: `link:${hits.length}`, label: typeof go === 'string' ? `${text}, a website` : text, x: x + w / 2, y: y + h / 2, w, h, box: true, act: () => typeof go === 'string' ? open(go, '_blank', 'noopener,noreferrer') : visitLink(go) })
  }
  const visitLink = q => goTo(q === P.root ? { kind: 'whole' } : isLeaf(q) ? { kind: 'read', page: q } : { kind: 'area', page: q })
  function beads(p, sh, v) {
    const n = p.lines.length; if (!n || v.alpha < .02) return
    const e = smooth(v.t, .2, .8), lines = lit && lit.pages.get(p), step = TAU / n
    const small = clamp(v.rho * step * .34, 1.6, type.phone ? 4.2 : 5), big = 7.5
    p.lines.forEach((l, i) => {
      const on = lines && lines.has(l.number); if (lit && !on && !sh) return
      const a = -Math.PI / 2 + (i + .5) * step
      let x = v.x + Math.cos(a) * v.rho, y = v.y + Math.sin(a) * v.rho, r = on ? Math.max(small, 4) : small
      if (sh && e) { const b = sh.beads.find(b => b.line === l); if (b) { x = lerp(x, v.x - type.sheet.width / 2 + b.x, e); y = lerp(y, v.y - H / 2 + topPad(p) - (scrolls.has(p) ? scrolls.get(p) : cur.page === p && cur.kind === 'read' ? scroll : 0) + b.y, e); r = lerp(r, big, e) } else r *= 1 - e }
      if (x < -20 || x > W + 20 || y < -20 || y > H + 20 || r < .5) return
      faded(v.alpha * (lit && !on ? .3 : 1), () => bead(l, x, y, r, p.hue, on))
      if (v.alpha > .6 && r > 2.4) hits.push({ kind: 'bead', key: `bead:${p.id}:${l.number}`, label: beadTells(l), x, y, r: Math.max(r + 2, 6), act: () => goTo(cur.kind === 'read' && cur.page === p && cur.line === l.number ? { kind: 'read', page: p, ...here(p) } : { kind: 'read', page: p, line: l.number, ...(cur.kind === 'read' && cur.page === p ? here(p) : {}) }) })
    })
  }
  const here = p => { const s = sheet(p), y = scroll - topPad(p); let row = null; for (const r of s.rows) if (!row || r.y <= y + 80) row = r; return row ? { row: row.row, off: y - row.y } : {} }

  function drawSigns() {
    const p = cur.page, reading = cur.kind === 'read', px = X(p.x), py = Y(p.y), R = p.R * cam.k, sheetW = type.sheet.width / 2
    const shift = s => s.side || !reading ? 0 : s.below ? topPad(p) + sheet(p).h - scroll : -scroll
    for (const s of signs) { // the road from the page to the sign, and on to where it leads
      const y = s.y + shift(s) + s.h / 2, near = s.side < 0 ? s.x + s.w : s.x, far = s.side < 0 ? 0 : W
      ctx.beginPath()
      if (reading && s.side) { ctx.moveTo(W / 2 + s.side * sheetW, y); ctx.lineTo(far, y) }
      else if (reading) { ctx.moveTo(s.x + s.w / 2, topPad(p) - scroll + (s.below ? sheet(p).h : 0)); ctx.lineTo(s.x + s.w / 2, y) }
      else if (s.side) { const a = Math.atan2(y - py, near - px), rx = px + Math.cos(a) * R, ry = py + Math.sin(a) * R; ctx.moveTo(rx, ry); ctx.bezierCurveTo((rx + near) / 2, ry, (rx + near) / 2, y, near, y); ctx.lineTo(far, y) }
      else { const mx = s.x + s.w / 2, d = Math.sqrt(Math.max(0, R * R - (mx - px) ** 2)); ctx.moveTo(mx, py + (s.up ? -d : d)); ctx.lineTo(mx, y) }
      ctx.lineCap = 'butt'; ctx.strokeStyle = theme.halo; ctx.lineWidth = 5.5; ctx.stroke(); ctx.strokeStyle = deep(theme, s.page.hue); ctx.lineWidth = 3; ctx.stroke()
    }
    for (const s of signs) {
      const y = s.y + shift(s)
      if (y > H || y + s.h < 0) continue
      rounded(s.x, y, s.w, s.h, 10); ctx.fillStyle = tone(theme, s.page.hue, 1); ctx.fill(); ctx.strokeStyle = deep(theme, s.page.hue); ctx.lineWidth = hoverSign === s ? 3 : 1.5; ctx.stroke()
      ctx.fillStyle = theme.ink
      let ty = y + 8
      for (const l of s.title) { ty += (type.said + 1) * 1.25; ctx.font = fontOf(type.said + 1, { bold: true }); lineText(l, s.x + 12, ty - type.said * .32) }
      ty += 2
      for (const l of s.text) { ty += type.said * 1.28; ctx.font = fontOf(type.said, {}); lineText(l, s.x + 12, ty - type.said * .32) }
      hits.push({ kind: 'sign', key: 'sign:' + s.page.id, sign: s, label: `${plainTitle(s.page)}. ${s.words}`, x: s.x + s.w / 2, y: y + s.h / 2, w: s.w, h: s.h, box: true, act: () => visitLink(s.page) })
    }
  }
  let hoverSign = null

  /* --- real buttons, for the keyboard, for reading aloud, and for whoever uses the picture --- */
  const slotEls = new Map(), hitEls = new Map()
  function slots() {
    const want = new Set(), p = cur.page
    if (cur.kind === 'read' && reach(p) > .97) {
      const s = sheet(p), x0 = X(p.cx) - type.sheet.width / 2, y0 = Y(p.cy) - H / 2 + topPad(p) - (scrolls.get(p) ?? scroll)
      for (const b of s.slots) {
        const y = y0 + b.y; if (y > H || y + b.h < 0) continue
        const key = `${p.id} ${b.line} ${b.word}`; want.add(key)
        let el = slotEls.get(key)
        if (!el) {
          el = document.createElement('button'); el.type = 'button'; el.className = 'press'; el.textContent = b.word
          el.addEventListener('click', () => { if (dragged) return; if (options.press) { if (b.line == null) options.press(b.word, p.id); else options.press(b.word, p.id, b.line) } })
          slotEls.set(key, el); over.appendChild(el)
        }
        el.style.cssText = `left:${x0 + b.x}px;top:${y}px;width:${b.w}px;height:${b.h}px;font-size:${type.said}px`
      }
    }
    for (const [key, el] of slotEls) if (!want.has(key)) { if (el === shade.activeElement) box.focus({ preventScroll: true }); el.remove(); slotEls.delete(key) }
  }
  function overlay() {
    over.style.opacity = 1
    const want = new Set(), up = new Set(cur.page && cur.kind !== 'free' ? chain(cur.page).map(p => 'page:' + p.id) : [])
    if (cur.kind === 'read') { up.add('words:' + cur.page.id); up.add('page:' + cur.page.id) }
    const list = hits.filter(h => h.label !== '' && !up.has(h.key) && h.x > 0 && h.x < W && h.y > 0 && h.y < H && !(cur.kind === 'read' && h.kind === 'page'))
    if (cur.kind === 'read') list.sort((a, b) => a.y - b.y)
    let before = null
    for (const h of list) {
      if (want.has(h.key)) continue
      want.add(h.key)
      let el = hitEls.get(h.key)
      if (!el) { el = document.createElement('button'); el.type = 'button'; hitEls.set(h.key, el); el.addEventListener('click', e => { if (e.detail === 0) { el.act(); box.focus({ preventScroll: true }) } }); el.addEventListener('focus', () => { if (el.hit.kind === 'page' && el.matches(':focus-visible')) { hover = el.hit.middle ? null : el.hit.page; wake() } }) }
      el.act = h.act; el.hit = h; el.className = h.box ? 'on' : 'on round'
      el.setAttribute('aria-label', h.label || [plainTitle(h.page), h.page.sentence, ...Object.keys(TELL).filter(m => (h.middle ? h.page.own : h.page.marks)[m]).map(m => TELL[m])].join('. '))
      const w = h.box || h.w ? h.w : h.r * 2, t = h.box || h.w ? h.h : h.r * 2
      el.style.cssText = `left:${h.x - w / 2}px;top:${h.y - t / 2}px;width:${w}px;height:${t}px`
      const at = before ? before.nextSibling : over.firstChild
      if (at !== el) { if (el !== shade.activeElement) over.insertBefore(el, at) }
      before = el
    }
    for (const [key, el] of hitEls) if (!want.has(key)) { if (el === shade.activeElement) box.focus({ preventScroll: true }); el.remove(); hitEls.delete(key) }
  }
  function quiet() { over.style.opacity = cur.kind === 'read' && !move ? 1 : 0 }
  // What the picture says, as text.
  function mirror() {
    said.textContent = ''
    box.setAttribute('role', 'group'); box.setAttribute('aria-label', `${P.name}. The arrow keys go from one circle to the next, Enter goes closer, and Escape goes back out.`)
    const add = (tag, text) => { if (!text) return; const el = document.createElement(tag); el.textContent = text; said.appendChild(el) }
    const p = cur.kind === 'whole' ? P.root : cur.page
    said.setAttribute('role', 'region'); said.setAttribute('aria-label', plainTitle(p))
    if (cur.kind === 'read') {
      if (!p.head) add('h1', p.title)
      const by = new Map(p.lines.map(l => [l.row, l]))
      for (const b of p.blocks) {
        const text = b.code ? b.code.join('\n') : b.cells ? b.cells.map(plain).join(': ') : plain(b.runs)
        add(b.type === 'h' ? 'h' + Math.min(6, b.level) : b.code ? 'pre' : 'p', (b.marker && b.marker !== '•' ? b.marker + ' ' : '') + text)
        const l = by.get(b.row)
        if (l && l.answer) add('p', `${{ true: 'True', not_true: 'Not true', cannot_tell: 'Can’t tell' }[l.answer]}. ${l.saw || ''}`)
      }
      for (const q of p.questions) add('p', q.decided == null ? `Still open: ${q.text}` : `${q.text} Chosen: ${q.decided}`)
    } else {
      add('h1', plainTitle(p)); add('p', p.sentence)
      for (const k of p.kids) add('p', `${plainTitle(k)}. ${k.sentence}`)
    }
  }

  /* --- fingers, mouse, wheel and keys --- */
  let dragged = false, down = null, pinch = null
  const spot = e => { const r = box.getBoundingClientRect(); return { x: (e.clientX - r.left) * (W / (r.width || W)), y: (e.clientY - r.top) * (H / (r.height || H)) } }
  function pick(x, y, slop) {
    let best = null, d = slop + .01
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i]; if (h.kind === 'page') continue
      const e = h.box ? Math.hypot(Math.max(0, Math.abs(x - h.x) - h.w / 2), Math.max(0, Math.abs(y - h.y) - h.h / 2)) : Math.max(0, Math.hypot(x - h.x, y - h.y) - h.r)
      if (e < d) { d = e; best = h }
    }
    if (best) return best
    let least = 1e12
    for (const h of hits) if (h.kind === 'page') {
      const r = h.w ? Math.max(h.w, h.h) * 9 : h.r, inIt = h.w ? Math.abs(x - h.x) < h.w / 2 && Math.abs(y - h.y) < h.h / 2 : Math.hypot(x - h.x, y - h.y) <= Math.max(h.r, 14)
      if (inIt && r < least) { least = r; best = h }
    }
    return best
  }
  const onSheet = x => Math.abs(x - W / 2) <= type.sheet.width / 2
  function tap(x, y, touch) {
    const h = pick(x, y, touch ? 14 : 4)
    if (cur.kind === 'read' && !move) { if (h && h.kind !== 'page') h.act(); else if (!onSheet(x)) api.back(); return }
    if (h) h.act()
    else if (cur.kind !== 'whole') api.back()
  }
  box.addEventListener('pointerdown', e => {
    if (!ready || (e.pointerType === 'mouse' && e.button !== 0)) return
    const s = spot(e)
    fingers.set(e.pointerId, s); clearTimeout(settling)
    if (fingers.size === 1) { dragged = false; const gliding = !!glide; glide = 0; roll = null; down = { ...s, t: e.timeStamp, press: e.composedPath().some(n => n.classList && n.classList.contains('press')), vy: 0, last: e.timeStamp, gliding }; const h = !move && pick(s.x, s.y, 14); hover = h && h.kind === 'page' && !h.middle && !h.back && cur.kind !== 'read' && h.page !== cur.page ? h.page : null; hoverSign = h && h.sign || null; wake() }
    else if (fingers.size === 2) { dragged = true; loosen(); aimed = null; const [a, b] = [...fingers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; capture() }
  })
  const capture = () => { for (const id of fingers.keys()) try { box.setPointerCapture(id) } catch {} }
  box.addEventListener('pointermove', e => {
    if (!ready) return
    const s = spot(e), old = fingers.get(e.pointerId)
    if (!old) {
      if (e.pointerType === 'mouse') {
        const h = move ? null : pick(s.x, s.y, 4), pg = h && h.kind === 'page' && cur.kind !== 'read' && !h.middle && !h.back && h.page !== cur.page ? h.page : null, sg = h && h.sign || null
        box.style.cursor = h && !(cur.kind === 'read' && h.kind === 'page') && !(h.page && h.kind === 'page' && h.page === cur.page && !h.middle) && !(h.back && cur.kind === 'whole') ? 'pointer' : 'default'
        if (pg !== hover || sg !== hoverSign) { hover = pg; hoverSign = sg; wake() }
      }
      return
    }
    if (fingers.size === 1) {
      if (!dragged && Math.hypot(s.x - down.x, s.y - down.y) < (e.pointerType === 'mouse' ? 4 : 8)) return
      if (!dragged) { dragged = true; capture(); hover = null }
      const dx = s.x - old.x, dy = s.y - old.y
      fingers.set(e.pointerId, s)
      if (cur.kind === 'read') {
        if (move) return
        scroll = clamp(scroll - dy, 0, maxScroll(cur.page))
        const dt = Math.max(1, e.timeStamp - down.last); down.vy = lerp(down.vy, -dy / dt, Math.min(1, dt / 40)); down.last = e.timeStamp
      } else { loosen(); aimed = null; lastDir = 0; cam.x -= dx / cam.k; cam.y -= dy / cam.k; hold() }
      wake()
    } else if (pinch) {
      fingers.set(e.pointerId, s)
      const [a, b] = [...fingers.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, x = (a.x + b.x) / 2, y = (a.y + b.y) / 2
      cam.x -= (x - pinch.x) / cam.k; cam.y -= (y - pinch.y) / cam.k
      if (Math.abs(d / pinch.d - 1) > .001) lastDir = Math.sign(d - pinch.d)
      zoomAt(x, y, d / pinch.d); pinch = { d, x, y }; wake()
    }
  })
  const lift = e => {
    if (!fingers.has(e.pointerId)) return
    const s = fingers.get(e.pointerId); fingers.delete(e.pointerId)
    if (fingers.size) { pinch = null; return }
    if (e.type === 'pointercancel') { dragged = true }
    if (e.pointerType !== 'mouse') hover = hoverSign = null
    if (!dragged) { if (!down.press && !down.gliding) { tap(s.x, s.y, e.pointerType !== 'mouse') } else if (down.gliding) rest(); return }
    pinch = null
    if (cur.kind === 'read') { if (e.timeStamp - down.last < 60 && Math.abs(down.vy) > .08) { glide = { v: down.vy } } else rest(); wake() } else { settling = setTimeout(settle, 60); wake() }
  }
  box.addEventListener('pointerup', lift); box.addEventListener('pointercancel', lift)
  box.addEventListener('pointerleave', () => { if (hover || hoverSign) { hover = hoverSign = null; wake() } })
  box.addEventListener('wheel', e => {
    if (!ready) return
    e.preventDefault()
    const s = spot(e), dy = e.deltaY * (e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? H : 1)
    if (cur.kind === 'read' && !e.ctrlKey && (onSheet(s.x) || move)) {
      if (move) return
      roll = clamp((roll ?? scroll) + dy, 0, maxScroll(cur.page)); rolled = performance.now() - 16; glide = 0; wake(); return
    }
    if (move && cur.kind === 'read' && dy < 0) return
    const base = aimed ? aimed.k : cam.k; loosen()
    lastDir = dy < 0 ? 1 : -1
    aimed = { x: s.x, y: s.y, k: clamp(base * Math.exp(-dy * (e.ctrlKey ? .010 : .0024)), wholeK() * .9, base * 8), last: aimed && aimed.last }
    clearTimeout(settling); settling = setTimeout(() => { aimed = null; settle() }, 240); wake()
  }, { passive: false })
  box.addEventListener('keydown', e => {
    if (!ready || e.altKey || e.metaKey || e.ctrlKey) return
    const key = e.key, on = shade.activeElement, reading = cur.kind === 'read'
    const roll_ = d => { roll = clamp((roll ?? scroll) + d, 0, maxScroll(cur.page)); rolled = performance.now() - 16; wake() }
    let done = true
    if (key === 'Escape' || key === 'Backspace') api.back()
    else if (key === '+' || key === '=') api.closer()
    else if (key === '-') api.back()
    else if (key === 'Enter' && on === box) api.closer()
    else if (reading && key === 'ArrowDown') roll_(70)
    else if (reading && key === 'ArrowUp') roll_(-70)
    else if (reading && (key === 'PageDown' || key === ' ' && on === box && !e.shiftKey)) roll_(H * .85)
    else if (reading && (key === 'PageUp' || key === ' ' && on === box && e.shiftKey)) roll_(-H * .85)
    else if (reading && key === 'Home') roll_(-1e9)
    else if (reading && key === 'End') roll_(1e9)
    else if (/^Arrow/.test(key)) { // from one circle to the next, in their order
      const els = [...hitEls.values()].filter(el => el.isConnected && el.hit.kind === 'page')
      const i = els.indexOf(on), d = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1
      if (els.length) els[i < 0 ? (d > 0 ? 0 : els.length - 1) : (i + d + els.length) % els.length].focus()
    } else done = false
    if (done) { e.preventDefault(); e.stopPropagation() }
  })
  box.addEventListener('focusout', () => { if (hover && !fingers.size) { hover = null; wake() } })
  for (const n of ['gesturestart', 'gesturechange', 'contextmenu']) box.addEventListener(n, e => { if (n !== 'contextmenu' || e.pointerType === 'touch') e.preventDefault() })

  /* --- new information, another size, other colours --- */
  function renew(make) {
    const old = cur, was = P, oldW = W, rel = P && ready && cur.page ? relative(cur.page, cam) : null
    let at = null
    if (P && ready && old.kind === 'read') { at = here(old.page); const b = old.page.blocks.find(b => b.row === at.row); at.text = b && JSON.stringify(b.runs || b.cells || b.code) }
    const flying = !!move, wasScroll = scroll
    make()
    if (!ready) return
    labels.clear()
    move = null; aimed = null; glide = 0; roll = null; scrolls.clear()
    let page = old.page && P.pages.get(old.page.id)
    for (let q = old.page; !page && q; q = q.parent) page = P.pages.get(q.id)
    const lost = old.page && page && page.id !== old.page.id
    if (lit && was !== P) { const m = new Map(); for (const [p, s] of lit.pages) { const n = P.pages.get(p.id); if (n) m.set(n, s) } light(m) }
    if (old.kind === 'whole' && single()) cur = { kind: 'read', page: P.root }
    else if (old.kind === 'whole' || !page || (lost && page === P.root) || (old.kind !== 'read' && page === P.root && old.kind !== 'free')) cur = { kind: 'whole' }
    else if (lost || (old.kind === 'area' && isLeaf(page))) cur = isLeaf(page) ? { kind: 'read', page } : { kind: 'area', page }
    else { cur = { kind: old.kind, page, line: page.lines.some(l => l.number === old.line) ? old.line : undefined }; if (cur.kind === 'free') cur.cam = absolute(page, rel) }
    cam = camOf(cur); cur.cam = { ...cam }
    scroll = 0
    if (cur.kind === 'read' && !lost && at && at.row != null) {
      const same = page.blocks.filter(b => JSON.stringify(b.runs || b.cells || b.code) === at.text).sort((a, b) => Math.abs(a.row - at.row) - Math.abs(b.row - at.row))[0]
      const s = sheet(page), row = same ? same.row : at.row; let r = null
      for (const x of s.rows) if (!r || x.row <= row) r = x
      if (r && wasScroll > 0) scroll = clamp(topPad(page) + r.y + at.off, 0, maxScroll(page))
    }
    placeSigns(); signsAt = signs.length ? 1 : 0
    if (flying || lost) rest()
    mirror(); wake()
  }
  function light(m) { const around = new Set(); for (const p of m.keys()) for (const q of chain(p)) around.add(q); lit = m.size ? { pages: m, around } : null }
  function resize() {
    const r = host.getBoundingClientRect(), w = host.clientWidth || r.width, h = host.clientHeight || r.height, d = Math.min(3, window.devicePixelRatio || 1)
    if (w < 40 || h < 40 || (w === W && h === H && d === dpr && ready)) return
    renew(() => {
      W = w; H = h; dpr = d; canvas.width = Math.round(w * d); canvas.height = Math.round(h * d)
      setType(); labels.clear(); lay()
    })
    if (!ready) {
      ready = true; cam = { x: 0, y: 0, k: wholeK() }; told = ''
      cur = parsePlace(''); cam = camOf(cur); cur.cam = { ...cam }
      if (single()) { told = null; placeSigns(); signsAt = 1 }
      if (waiting) { const to = waiting; waiting = null; goTo(to, { quick: true }) } else if (single()) rest(); else mirror()
      wake(); prepare()
    }
  }
  function colours() { theme = darkQuery.matches ? DARK : LIGHT; box.style.setProperty('--ink', theme.ink); box.style.setProperty('--paper', theme.paper); wake() }

  const api = {
    go(place) { trail.clear(); goTo(parsePlace(place)) },
    closer() {
      if (!ready) return
      if (cur.kind === 'read') return
      const again = cur.kind !== 'free' && P.pages.get(trail.get((cur.page || P.root).id)) // where somebody has just come back from
      if (again && again !== P.root) { trail.delete((cur.page || P.root).id); return visit(again) }
      if (cur.kind !== 'free') return goTo({ kind: 'read', page: cur.page || P.root })
      const p = inside(); if (isLeaf(p)) return goTo({ kind: 'read', page: p })
      const c = p.kids.map(k => [k, Math.hypot(k.x - cam.x, k.y - cam.y) - k.R]).concat([[p, Math.hypot(p.cx - cam.x, p.cy - cam.y) - p.r0]]).sort((a, b) => a[1] - b[1])[0][0]
      if (c === p) goTo({ kind: 'read', page: p }); else visit(c)
    },
    back() {
      if (!ready || cur.kind === 'whole') return
      const out = p => { const q = p.parent; if (q) trail.set(q.id, p.id); goTo(!q || q === P.root ? (single() ? { kind: 'read', page: P.root } : { kind: 'whole' }) : { kind: 'area', page: q }) }
      if (cur.kind === 'read') { if (cur.page === P.root) return single() ? undefined : goTo({ kind: 'whole' }); if (isLeaf(cur.page)) return out(cur.page); return goTo({ kind: 'area', page: cur.page }) }
      if (cur.kind === 'area') return out(cur.page)
      const p = inside(); if (p === P.root) return goTo({ kind: 'whole' })
      if (!isLeaf(p) && cam.k > plan(p, false).R / p.R * 1.1) return goTo({ kind: 'area', page: p })
      out(p)
    },
    update(next) { renew(() => { P = read(next); roadsInside(P); labels.clear(); if (ready) lay() }) },
    show(list) {
      if (!ready) { waitingShow = list; return }
      if (!list || !list.length) { lit = null; wake(); return }
      const m = new Map()
      for (const e of list) { const p = P.pages.get(e && e.page); if (!p) continue; if (!m.has(p)) m.set(p, new Set()); if (e.line != null) m.get(p).add(Number(e.line)) }
      light(m); if (!lit) { wake(); return }
      const ps = [...m.keys()]
      if (ps.length === 1) { // one page: at the size at which it is read, if all the lines fit
        const p = ps[0], b = sheet(p).beads.filter(b => m.get(p).has(b.line.number)), from = Math.min(...b.map(b => b.from)), to = Math.max(...b.map(b => b.to))
        if (b.length && to - from < H * .82) {
          const want = clamp(topPad(p) + (from + to) / 2 - H / 2, 0, maxScroll(p)), s = sheet(p); let r = null
          for (const x of s.rows) if (!r || topPad(p) + x.y <= want + 80) r = x
          return goTo({ kind: 'read', page: p, row: r ? r.row : null, off: r ? want - topPad(p) - r.y : 0 })
        }
        return goTo({ kind: 'free', page: p, cam: { x: p.cx, y: p.cy, k: Math.min(type.mini * .99, H * .9 / 1.42, W * .9 / 1.18) / p.r0 } })
      }
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, top = 1e9
      for (const p of ps) { x0 = Math.min(x0, p.cx - p.r0); x1 = Math.max(x1, p.cx + p.r0); y0 = Math.min(y0, p.cy - p.r0); y1 = Math.max(y1, p.cy + p.r0); top = Math.min(top, type.mini * .99 / p.r0) }
      const chains = ps.map(chain); let i = 0; while (chains.every(c => c[i + 1] && c[i + 1] === chains[0][i + 1])) i++
      goTo({ kind: 'free', page: chains[0][i], cam: { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.min((W - 36) / (x1 - x0), (H - 36) / (y1 - y0), top) } })
    },
  }
  let waitingShow = null
  P = read(project); roadsInside(P)
  colours(); darkQuery.addEventListener('change', colours)
  resize()
  new ResizeObserver(() => { resize(); if (ready && waitingShow) { const l = waitingShow; waitingShow = null; api.show(l) } }).observe(host)
  return api
}
