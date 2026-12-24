// The picture: a whole project as one picture that you can fly into.
// One canvas draws everything that is seen. Over it lies plain HTML, so that everything can also be
// pressed, reached with the keyboard, selected, and read by a machine. It loads nothing else.

const TAU = Math.PI * 2
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const lerp = (a, b, t) => a + (b - a) * t
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296 }
const rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(lerp(v, y[i], clamp(t, 0, 1))).toString(16).padStart(2, '0')).join('') }
const fade = (h, a) => `rgba(${rgb(h).join(',')},${clamp(a, 0, 1).toFixed(3)})`
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

// ---------------------------------------------------------------- how it looks

// One soft, flat colour for each part, and the strong tone that what lies deeper in it goes towards.
// Neighbours differ in lightness too, so that nobody needs to tell the hues apart.
const HUES = [
  ['#a9d1ff', '#5c9bea'], ['#f8bd6a', '#dd8d1f'], ['#86c2bd', '#2f918a'], ['#fbd6ea', '#e48fc0'],
  ['#ab9fdf', '#7a68c4'], ['#dbf4b6', '#9ccb5b'], ['#8db7d6', '#4c86b0'], ['#f3d9bd', '#d2a071'],
  ['#a5d6ae', '#57a868'], ['#dccdf5', '#a489d8'], ['#cdbb98', '#9c8453'], ['#c5eef0', '#6bbfc6'],
]
const SAND = ['#eee6d9', '#c9b690']
// More parts than that get tones of their own, made in the same way: light and warm, and far enough from all before them.
const hsl = (h, s, l) => { const f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0') }; return '#' + f(0) + f(8) + f(4) }
const apart = (a, b) => { const x = rgb(a), y = rgb(b); return Math.hypot(...x.map((v, i) => v - y[i])) }
function hueOf(i) {
  for (let far = 34, n = 0; HUES.length <= i; n++) {
    const h = (n * 137.508 + 20) % 360, l = [.8, .7, .87][n % 3], next = [hsl(h, .52, l), hsl(h, .45, l - .25)]
    if (![SAND, ...HUES].some(x => apart(x[0], next[0]) < far)) HUES.push(next)
    if (n % 40 === 39) far *= .8
  }
  return HUES[i]
}
const LIGHT = {
  dark: false, around: '#f3eee8', ground: '#fffef9', edge: '#d9d2c8', ink: '#211c2b', soft: '#5f586b', sheet: '#fffefb',
  bar: '#211c2b', road: '#5b4e6b', link: '#1a55a3', red: '#bf2318', redSoft: '#fdeae6', lit: '#ffe58a', litEdge: '#b98a00',
  green: '#1c6e52', ask: '#28243f', fresh: '#1d5fc4', code: '#f2eee7', line: '#d8d3ca', onSign: '#ffffff', unknown: '#6b6478',
}
const DARK = {
  dark: true, around: '#131118', ground: '#1d1a24', edge: '#3a3545', ink: '#f3eef6', soft: '#b7afc4', sheet: '#24202c',
  bar: '#f3eef6', road: '#c3b8d6', link: '#9cc4ff', red: '#ff7a6b', redSoft: '#47221f', lit: '#6b5510', litEdge: '#ffd84d',
  green: '#6fd0a8', ask: '#efe9ff', fresh: '#8fbaff', code: '#322d3c', line: '#443e50', onSign: '#17141d', unknown: '#a79fb6',
}

const SAYS = {
  true: ['True.', 'Somebody tried this, and it is so.'],
  not_true: ['Not true.', 'Somebody tried this, and it isn’t so.'],
  cannot_tell: ['Can’t tell.', 'Somebody tried this, and couldn’t say whether it is so.'],
  none: ['Not tried.', 'Nobody has tried this line yet.'],
}
const FIRM = 'It is firm: it has to be exactly as it is written, because others depend on it.'

// ---------------------------------------------------------------- reading Markdown

// Words are pieces { t, s, href, gap }: the text, its style, where it leads, and whether a space comes before it.
function inline(src) {
  const out = []
  let gap = false
  const put = (text, s, href) => {
    for (const bit of text.split(/(\s+)/)) {
      if (!bit) continue
      if (/^\s+$/.test(bit)) { gap = true; continue }
      out.push({ t: bit, s, href, gap: gap && out.length > 0 }); gap = false
    }
  }
  const walk = (str, s, href) => {
    let plain = ''
    const flush = () => { if (plain) put(plain, s, href); plain = '' }
    for (let i = 0; i < str.length;) {
      const rest = str.slice(i)
      let m
      if ((m = /^\\([\\`*_{}\[\]()#+\-.!|<>~])/.exec(rest))) { plain += m[1]; i += 2; continue }
      if ((m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest))) { flush(); put(m[2].trim(), s | 4, href); i += m[0].length; continue }
      if ((m = /^!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/.exec(rest))) { flush(); put(m[1] || 'picture', s | 2, href); i += m[0].length; continue }
      if ((m = /^\[((?:[^\[\]]|\[[^\]]*\])*)\]\(<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+"[^"]*")?\)/.exec(rest))) { flush(); walk(m[1], s, m[2]); i += m[0].length; continue }
      if ((m = /^<(https?:\/\/[^>\s]+)>/.exec(rest))) { flush(); put(m[1], s, m[1]); i += m[0].length; continue }
      if ((m = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest))) { flush(); walk(m[2], s | 1, href); i += m[0].length; continue }
      if ((m = /^\*(?=[^\s*])([^*]*?[^\s*])\*(?!\*)/.exec(rest)) || (!/\w$/.test(str.slice(0, i)) && (m = /^_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/.exec(rest)))) { flush(); walk(m[1], s | 2, href); i += m[0].length; continue }
      plain += str[i++]
    }
    flush()
  }
  walk(src, 0, null)
  return out
}
const plainOf = (words) => words.map((w, i) => (w.gap && i ? ' ' : '') + w.t).join('')

// A page becomes blocks { kind, words, row, depth, mark }, in the order they are read. Rows count from 1.
function blocksOf(text) {
  const rows = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let para = null, lists = []
  const end = () => { if (para) { para.words = inline(para.src); out.push(para); para = null } }
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i], row = i + 1, line = raw.trim()
    let m
    if (!line) { end(); continue }
    if ((m = /^\s*(```+|~~~+)/.exec(raw))) {
      end(); const code = []
      for (i++; i < rows.length && !rows[i].trim().startsWith(m[1]); i++) code.push(rows[i])
      out.push({ kind: 'code', code, row, depth: lists.length }); continue
    }
    if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line)) && !/^\s{4}/.test(raw)) { end(); lists = []; out.push({ kind: 'head', level: m[1].length, words: inline(m[2]), row, depth: 0 }); continue }
    if (/^([-*_])(\s*\1){2,}$/.test(line)) { end(); lists = []; out.push({ kind: 'rule', row, depth: 0 }); continue }
    if (line.startsWith('|') || (/\|/.test(line) && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(rows[i + 1] || ''))) {
      end(); lists = []
      const cells = (s) => s.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => inline(c.trim().replace(/\\\|/g, '|')))
      const head = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(rows[i + 1] || '') ? cells(line) : null
      const table = { kind: 'table', head, rows: [], row, depth: 0 }
      if (head) i += 2
      for (; i < rows.length && rows[i].includes('|') && rows[i].trim(); i++) table.rows.push({ row: i + 1, cells: cells(rows[i]) })
      i--; out.push(table); continue
    }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw))) {
      end(); const ind = m[1].replace(/\t/g, '    ').length
      while (lists.length && lists[lists.length - 1] > ind) lists.pop()
      if (!lists.length || lists[lists.length - 1] < ind) lists.push(ind)
      para = { kind: 'item', mark: /\d/.test(m[2]) ? m[2] : '•', src: m[3], row, depth: lists.length }; continue
    }
    if (/^>/.test(line)) {
      const t = line.replace(/^>\s?/, ''), item = /^([-*+]|\d+[.)])\s+(.*)$/.exec(t)
      if (!t) { end(); continue }
      if (para && para.kind === 'quote' && !item) { para.src += ' ' + t; continue }
      end(); para = { kind: 'quote', mark: item ? (/\d/.test(item[1]) ? item[1] : '•') : null, src: item ? item[2] : t, row, depth: 1 }; continue
    }
    // Set in by four spaces more than the words around it, after an empty row, it is code as well.
    const deep = /^\s*/.exec(raw)[0].replace(/\t/g, '    ').length, words = lists.length ? lists[lists.length - 1] + 2 : 0
    if (!para && deep >= words + 4) {
      const code = []; let last = i
      for (let j = i; j < rows.length && (!rows[j].trim() || /^\s*/.exec(rows[j])[0].replace(/\t/g, '    ').length >= words + 4); j++) if (rows[j].trim()) last = j
      for (; i <= last; i++) code.push(rows[i].replace(/\t/g, '    ').slice(words + 4))
      i--; out.push({ kind: 'code', code, row, depth: lists.length }); continue
    }
    if (para) { para.src += (/ {2}$/.test(rows[i - 1]) ? ' ' : ' ') + line; continue }
    if (!/^\s/.test(raw)) lists = []
    para = { kind: 'para', src: line, row, depth: lists.length }
  }
  end()
  return out
}

// How many of the words belong to the first sentence.
function sentence(words) {
  let chars = 0
  for (let i = 0; i < words.length; i++) {
    chars += words[i].t.length + 1
    const next = words[i + 1]
    if (/[.!?…]["”’')\]]*$/.test(words[i].t) && (!next || next.gap) && !/^(e\.g|i\.e|etc|vs|Dr|Mr|Mrs|St|No)\.$/i.test(words[i].t)) return i + 1
    if (chars > 170 && /[,;:]$/.test(words[i].t)) return i + 1
    if (chars > 230) return i + 1
  }
  return words.length
}

const resolve = (from, href) => {
  const clean = href.replace(/[#?].*$/, '')
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null
  const at = clean.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const p of clean.split('/')) { if (p === '..') at.pop(); else if (p && p !== '.') at.push(p) }
  try { return decodeURIComponent(at.join('/')) } catch { return at.join('/') }
}

// ---------------------------------------------------------------- what belongs where

function understand(project) {
  const list = (project && project.pages) || []
  const nodes = new Map()
  for (const page of list) if (!nodes.has(page.id)) nodes.set(page.id, { id: page.id, page, kids: [], parent: null, blocks: blocksOf(page.text), lines: page.lines || [], questions: page.questions || [] })
  const root = nodes.get(project && project.first) || nodes.values().next().value
  if (!root) return null
  // An address that names a page, however it is written.
  const find = (from, href) => { const id = resolve(from, href); return id && (nodes.has(id) ? id : nodes.has(id + '.md') ? id + '.md' : null) }
  for (const n of nodes.values()) {
    if (n === root) continue
    let up = nodes.get(n.page.parent) || root
    for (let a = up, i = 0; a; a = a.parent, i++) if (a === n || i > 200) { up = root; break }
    n.parent = up
  }
  const order = new Map([...nodes.keys()].map((id, i) => [id, i]))
  for (const n of nodes.values()) if (n.parent) n.parent.kids.push(n)
  for (const n of nodes.values()) {
    n.names = new Map() // the pages that this one leads to, with the block where it does
    const see = (words, b) => words && words.forEach((w, i) => { if (!w.href) return; const id = find(n.id, w.href); if (!id && !/^(https?:|mailto:)/i.test(w.href)) { w.href = null; w.s |= 8 } if (id && !n.names.has(id)) n.names.set(id, { words, at: i, block: b }) })
    for (const b of n.blocks) { see(b.words, b); if (b.kind === 'table') { b.head && b.head.forEach(c => see(c, b)); b.rows.forEach(r => r.cells.forEach(c => see(c, b))) } }
    const named = [...n.names.keys()]
    n.kids.sort((a, b) => {
      const x = named.indexOf(a.id), y = named.indexOf(b.id)
      return (x < 0 ? 1e6 + order.get(a.id) : x) - (y < 0 ? 1e6 + order.get(b.id) : y)
    })
  }
  const walk = (n, depth, top) => {
    n.depth = depth; n.top = top
    n.own = Math.max(1, String(n.page.text || '').length)
    n.total = n.own
    n.kids.forEach((k, i) => { walk(k, depth + 1, depth === 0 ? i : top); n.total += k.total })
    const marks = { not_true: null, ask: null, fresh: null }
    const bad = n.lines.find(l => l.answer === 'not_true'), ask = n.questions.find(q => q.decided == null)
    if (bad) marks.not_true = { id: n.id, line: bad.number }
    if (ask) marks.ask = { id: n.id, ask: n.questions.indexOf(ask) }
    if (n.page.new) marks.fresh = { id: n.id }
    else { const l = n.lines.find(l => l.new); if (l) marks.fresh = { id: n.id, line: l.number } }
    n.ownMarks = marks; n.marks = { ...marks }
    const li = n.page.light
    n.light = li ? { by: Math.max(1, Math.round(li.by || 1)), loose: +li.loose || 0, red: li.red == null ? null : +li.red } : null
    n.allLight = n.light && { ...n.light }
    for (const k of n.kids) {
      for (const m in marks) if (!n.marks[m]) n.marks[m] = k.marks[m]
      // As loose as the loosest thing inside, so that the way there can be followed from afar.
      if (k.allLight) n.allLight = !n.allLight ? { ...k.allLight } : {
        by: Math.max(n.allLight.by, k.allLight.by), loose: Math.max(n.allLight.loose, k.allLight.loose),
        red: n.allLight.red == null ? k.allLight.red : k.allLight.red == null ? n.allLight.red : Math.max(n.allLight.red, k.allLight.red),
      }
    }
    // The name, and the sentence that the page begins with.
    n.title = String(n.page.title || n.id)
    n.nameAll = n.name = inline(n.title.replace(/([\\`*_\[\]<])/g, '\\$1'))
    const first = n.blocks[0], hasTitle = first && first.kind === 'head' && first.level === 1
    n.body = hasTitle ? n.blocks.slice(1) : n.blocks.slice()
    const open = n.body.find(b => b.words && b.kind !== 'head')
    n.openInline = !!open && open === n.body[0] && open.kind === 'para'
    n.openingAll = n.opening = open ? open.words : []
    n.openBlock = n.openInline ? n.body.shift() : null
    n.says = sentence(n.opening)
  }
  walk(root, 0, 0)
  // Roads: which pages lead to each other, once for each two.
  const roads = new Map()
  for (const n of nodes.values()) for (const id of new Set(n.page.links || [])) {
    const to = nodes.get(id)
    if (!to || to === n) continue
    const key = [n.id, id].sort().join('\n')
    if (!roads.has(key)) roads.set(key, { a: nodes.get(key.split('\n')[0]), b: nodes.get(key.split('\n')[1]), n: 0, out: new Set() })
    const r = roads.get(key); r.n++; r.out.add(n.id)
  }
  const up = (n) => { const a = []; for (; n; n = n.parent) a.unshift(n); return a }
  for (const n of nodes.values()) { n.roads = []; n.pairs = new Map() }
  for (const r of roads.values()) {
    r.a.roads.push({ road: r, to: r.b, out: r.out.has(r.a.id) }); r.b.roads.push({ road: r, to: r.a, out: r.out.has(r.b.id) })
    const pa = up(r.a), pb = up(r.b)
    let i = 0
    while (pa[i] && pa[i] === pb[i]) i++
    if (!pa[i] || !pb[i]) continue // one lies inside the other, and that needs no road
    const at = pa[i - 1], x = at.kids.indexOf(pa[i]), y = at.kids.indexOf(pb[i]), k = Math.min(x, y) + '-' + Math.max(x, y)
    if (!at.pairs.has(k)) at.pairs.set(k, { x: Math.min(x, y), y: Math.max(x, y), n: 0, ids: new Set() })
    const p = at.pairs.get(k); p.n += r.n; p.ids.add(r.a.id + '\n' + r.b.id)
  }
  for (const n of nodes.values()) n.roads.sort((a, b) => (b.out - a.out) || order.get(a.to.id) - order.get(b.to.id))
  return { name: (project && project.name) || root.title, root, nodes, find }
}

// The words that lead from one page to another: as much of the sentence around them as `ok` finds room for.
function leading(from, to, ok = (t) => t.length < 100) {
  const hit = from.names.get(to.id)
  if (!hit) return ''
  const w = hit.words, ends = (t) => /[.!?]["”’')]*$/.test(t)
  let a = hit.at, b = hit.at, s0 = a, s1 = b
  while (w[b + 1] && w[b + 1].href === w[hit.at].href) b++
  while (s0 > 0 && !ends(w[s0 - 1].t)) s0--
  s1 = b; while (s1 + 1 < w.length && !ends(w[s1].t)) s1++
  const text = (x, y) => (x > s0 ? '… ' : '') + plainOf(w.slice(x, y + 1)).trim().replace(x > s0 ? /^[,;:.)\]]+\s*/ : /^$/, '').replace(/[,;:]$/, '') + (y < s1 ? ' …' : '')
  if (ok(text(s0, s1))) return text(s0, s1)
  if (ok(text(s0, b))) { while (b < s1 && ok(text(s0, b + 1))) b++; return text(s0, b) }
  for (let grew = true; grew;) {
    grew = false
    if (a > s0 && ok(text(a - 1, b))) { a--; grew = true }
    if (b < s1 && ok(text(a, b + 1))) { b++; grew = true }
  }
  return text(a, b)
}

// ---------------------------------------------------------------- letters

const pen = document.createElement('canvas').getContext('2d')
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace'
class Letters {
  constructor(family) { this.family = family; this.known = new Map() }
  font(s, size) { return `${s & 2 ? 'italic ' : ''}${s & 1 ? '650 ' : '400 '}${size}px ${s & 4 ? MONO : this.family}` }
  // Widths are measured once, at 100, so that lines break the same at every distance.
  wide(t, s) {
    const key = s + t
    let w = this.known.get(key)
    if (w == null) { pen.font = this.font(s, 100); w = pen.measureText(t).width / 100 * (s & 4 ? .92 : 1); this.known.set(key, w) }
    return w
  }
  size(s, size) { return s & 4 ? size * .92 : size }
  // Break words into lines. `room(i)` is how wide line i may be. Pieces without a space between stay together.
  lines(words, size, room, bold = 0) {
    const out = [[]]
    let x = 0
    for (let i = 0; i < words.length;) {
      let j = i, w = 0
      do { w += this.wide(words[j].t, words[j].s | bold) * size; j++ } while (j < words.length && !words[j].gap)
      const code = i && words[i].s & words[i - 1].s & 4, space = words[i].gap ? this.wide(' ', (code ? words[i].s : words[i].s & ~4) | bold) * size : 0
      const max = room(out.length - 1)
      if (x > 0 && x + space + w > max) { out[out.length - 1].w = x; out.push([]); x = 0 }
      else if (x > 0) x += space
      for (; i < j; i++) {
        const ww = this.wide(words[i].t, words[i].s | bold) * size
        if (x > 0 && x + ww > max && ww <= max) { out[out.length - 1].w = x; out.push([]); x = 0 }
        out[out.length - 1].push({ i, x, w: ww }); x += ww
      }
    }
    out[out.length - 1].w = x
    return out[0].length ? out : []
  }
}

// A name, and under it a sentence, inside a circle. Nothing if there is no room.
function inCircle(L, name, says, r, nameSize, saysSize, most = 14) {
  const nh = nameSize * 1.22, sh = saysSize * (saysSize < 14 ? 1.32 : 1.36), gap = says.length ? nameSize * .22 : 0
  const inner = r * .93 - 1
  for (let total = 1 + (says.length ? 1 : 0); total <= most; total++) {
    for (let nl = 1; nl <= Math.min(3, total); nl++) {
      const sl = total - nl
      if (says.length ? !sl : sl) continue
      const h = nl * nh + sl * sh + gap
      if (h > inner * 2) continue
      const room = (y0, y1) => { const y = Math.max(Math.abs(y0), Math.abs(y1)); return y < inner ? 2 * Math.sqrt(inner * inner - y * y) : 0 }
      const top = -h / 2, top2 = top + nl * nh + gap
      const a = L.lines(name, nameSize, i => room(top + i * nh + nh * .15, top + (i + 1) * nh - nh * .1), 1)
      if (a.length > nl || a.some((l, i) => l.w > room(top + i * nh + nh * .15, top + (i + 1) * nh - nh * .1) + .5)) continue
      const b = says.length ? L.lines(says, saysSize, i => room(top2 + i * sh, top2 + (i + 1) * sh)) : []
      if (b.length > sl || b.some((l, i) => l.w > room(top2 + i * sh, top2 + (i + 1) * sh) + .5)) continue
      const out = { name: [], says: [], box: null }
      let bw = 0
      a.forEach((l, i) => { bw = Math.max(bw, l.w); l.forEach(w => out.name[w.i] = [w.x - l.w / 2, top + (i + .78) * nh]) })
      b.forEach((l, i) => { bw = Math.max(bw, l.w); l.forEach(w => out.says[w.i] = [w.x - l.w / 2, top2 + (i + .74) * sh]) })
      out.rows = [...a.map((l, i) => [-l.w / 2, top + i * nh, l.w / 2, top + (i + 1) * nh]), ...b.map((l, i) => [-l.w / 2, top2 + i * sh, l.w / 2, top2 + (i + 1) * sh])]
      out.box = [-bw / 2, top, bw / 2, top2 + b.length * sh - (b.length ? 0 : gap)]
      return out
    }
  }
  return null
}
// The smallest circle that has room for both.
function roomFor(L, name, says, nameSize, saysSize) {
  let a = 8, b = 400
  for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (inCircle(L, name, says, m, nameSize, saysSize)) b = m; else a = m }
  return b
}

// ---------------------------------------------------------------- where the circles are

// A small change to a page changes no size: amounts are taken in steps of about four in a hundred.
const amount = (v) => Math.exp(Math.round(Math.log(v) * 24) / 24)
// Whoever has more to read is never smaller, also when a circle is made larger for its words.
function never(sizes, amounts) {
  const order = amounts.map((a, i) => i).sort((x, y) => amounts[x] - amounts[y] || sizes[x] - sizes[y])
  let most = 0
  for (let i = 0; i < order.length;) {
    let j = i, m = most
    while (j < order.length && amounts[order[j]] === amounts[order[i]]) m = Math.max(m, sizes[order[j++]])
    for (; i < j; i++) sizes[order[i]] = m
    most = m
  }
  return sizes
}

// The inside of a circle: the page's own words in the middle, and what belongs to it around them, clockwise from the top.
function ring(kids, need, coreNeed) {
  const n = kids.length, g = .02
  const am = kids.map(k => amount(k.total)), top = Math.max(...am)
  const f = am.map(a => Math.pow((a + .05 * top) / (1.05 * top), .36))
  const coreMin = clamp(coreNeed, .25, n < 3 ? .42 : n < 9 ? .37 : .4)
  const turn = (rs) => {
    if (n < 2) return [0]
    return rs.map((r, i) => {
      const q = rs[(i + 1) % n], a = 1 - g - r, b = 1 - g - q, c = r + q + g
      return Math.acos(clamp((a * a + b * b - c * c) / (2 * a * b), -1, 1))
    })
  }
  const fits = (rs) => rs.every(r => 1 - (n > 2 ? .062 + g : 2.3 * g) - 2 * r >= coreMin) && turn(rs).reduce((a, b) => a + b, 0) <= TAU - 1e-6
  const best = (make) => { let a = 0, b = .5; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (fits(make(m))) a = m; else b = m } return a }
  const plain = best(k => f.map(v => v * k))
  let rs = f.map(v => v * plain)
  // If all their sentences have room at the first look into this circle, the small ones are made a little larger for them.
  const lift = never(need.slice(), am)
  const up = am.map((a, i) => i).sort((x, y) => am[x] - am[y] || x - y)
  const lifted = (k, much) => { // but whoever has much more to read stays much larger
    const rs = never(f.map((v, i) => Math.max(v * k, lift[i])), am)
    up.forEach((i, q) => { for (const j of up.slice(0, q)) rs[i] = Math.max(rs[i], rs[j] * Math.pow(f[i] / f[j], much)) })
    return rs
  }
  const much = [.5, .42, .35].find(m => fits(lifted(0, m)))
  if (much) { const k = best(k => lifted(k, much)); if (k > plain * .7) rs = lifted(k, much) }
  const t = turn(rs), spare = n > 1 ? (TAU - t.reduce((a, b) => a + b, 0)) / n : 0
  let a = -Math.PI / 2, core = .5
  const at = rs.map((r, i) => {
    const d = 1 - g - r, p = { x: Math.cos(a) * d, y: Math.sin(a) * d, r }
    core = Math.min(core, d - r - (n > 2 ? Math.max(g * 1.3, .062) : g * 1.3)); a += t[i] + spare
    return p
  })
  return { core: { x: 0, y: 0, r: core }, at }
}

// The whole takes the shape of the screen. The parts are blown up around the middle until nothing has room to grow.
// It is tried from several beginnings, always the same ones, and the fullest result is taken.
function pack(kids, W, H, need, coreNeed, gap) {
  const n = kids.length, coarse = (v) => Math.exp(Math.round(Math.log(v) * 9) / 9) // small changes shouldn't move the parts at all
  const am = kids.map(k => coarse(k.total)), top = Math.max(...am)
  const f = am.map(a => Math.pow((a + .004 * top) / (1.004 * top), n > 14 ? .3 : .36))
  const hw = W / 2, hh = H / 2, corner = Math.min(W, H) * .3, side = gap * .6
  const small = am.indexOf(Math.min(...am))
  need = need.map(v => Math.ceil(v / 3) * 3); coreNeed = Math.ceil(coreNeed / 3) * 3
  const lift = never(need.map((v, i) => i === small && n > 2 ? 0 : v), am)
  const inside = (p) => { // push a circle back into the shape
    let moved = 0
    for (let i = 0; i < 2; i++) {
      const lim = p.r + side, ax = Math.max(0, hw - lim), ay = Math.max(0, hh - lim), x = p.x, y = p.y
      p.x = clamp(p.x, -ax, ax); p.y = clamp(p.y, -ay, ay)
      const qx = Math.abs(p.x) - (hw - corner), qy = Math.abs(p.y) - (hh - corner)
      if (qx > 0 && qy > 0) { const d = Math.hypot(qx, qy), over = d + lim - corner; if (over > 0) { p.x -= Math.sign(p.x) * qx / d * over; p.y -= Math.sign(p.y) * qy / d * over } }
      if (!i) moved = Math.abs(p.x - x) + Math.abs(p.y - y)
    }
    return moved
  }
  // Whoever has much more to read stays much larger, also where the small ones are made larger for their sentences.
  const rising = am.map((a, i) => i).sort((x, y) => am[x] - am[y] || x - y)
  let much = 0
  const sizes = (s, w) => {
    const rs = never(f.map((v, i) => Math.max(v * s, lift[i] * w)), am)
    if (much) rising.forEach((i, q) => { for (const j of rising.slice(0, q)) rs[i] = Math.max(rs[i], rs[j] * Math.pow(f[i] / f[j], much)) })
    return rs
  }
  const ordered = (core, ps) => { // clockwise, in the order in which the page names them, and the first one near the top
    let round = 0
    for (let i = 0; i < n && n > 2; i++) {
      const p = ps[i], q = ps[(i + 1) % n]
      let d = Math.atan2(q.y - core.y, q.x - core.x) - Math.atan2(p.y - core.y, p.x - core.x)
      while (d < 0) d += TAU
      round += d
    }
    return (n < 3 || Math.abs(round - TAU) < .01) && Math.abs(Math.atan2(ps[0].y - core.y, ps[0].x - core.x) + Math.PI / 2) < 1.2
  }
  // Is there room for circles of this size? They begin small, and push each other to their places.
  const attempt = (s, w, from, turn, far, seed) => {
    const rs = sizes(s, w), core = { x: 0, y: 0, r: Math.max(coreNeed * (w >= .5 ? 1 : Math.max(w * 1.6, .4)), Math.min(s * .55, coreNeed * 1.7)) }
    let ps
    if (from) { ps = from.ps.map((p, i) => ({ x: p.x, y: p.y, r: rs[i] })); core.x = from.core.x; core.y = from.core.y }
    else {
      const sum = rs.reduce((a, r) => a + r + gap, 0)
      let a = -Math.PI / 2 + turn
      ps = rs.map((r, i) => {
        const next = rs[(i + 1) % n], d = 1 / Math.max(Math.abs(Math.cos(a)) / Math.max(20, hw - r), Math.abs(Math.sin(a)) / Math.max(20, hh - r))
        const p = { x: Math.cos(a) * d * far + (hash(seed + i) - .5) * 8, y: Math.sin(a) * d * far + (hash(i + 'y' + seed) - .5) * 8, r }
        a += (r + next + 2 * gap) / 2 / sum * TAU
        return p
      })
    }
    const all = [core, ...ps], steps = from ? 150 : 240, mx = hw * .22, my = hh * .2
    let bad = 0
    for (let k = 0; k < steps; k++) {
      const grow = from ? 1 : clamp(.4 + k / steps, 0, 1)
      bad = 0
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j], want = (a.r + b.r) * grow + gap
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy
        if (d2 >= want * want) continue
        let d = Math.sqrt(d2)
        if (d < 1e-6) { dx = 1; dy = 0; d = 1 }
        const over = (want - d) / d, wa = i === 0 ? .3 : b.r / (a.r + b.r), wb = 1 - wa
        a.x -= dx * over * wa; a.y -= dy * over * wa; b.x += dx * over * wb; b.y += dy * over * wb
        bad = Math.max(bad, want - d)
      }
      core.x = clamp(core.x * .985, -mx, mx); core.y = clamp(core.y * .985, -my, my)
      for (const p of all) bad = Math.max(bad, inside(p))
      if (bad < .25 && grow === 1) break
    }
    if (bad > .7) return null
    if (!ordered(core, ps)) return null
    return { core, ps, s, w }
  }
  // What still has room around it grows into it, the largest first, and none outgrows one that has more to read.
  const by = am.map((a, i) => i).sort((x, y) => am[y] - am[x] || x - y)
  const swell = (got, rounds) => {
    const { core, ps, s } = got, keep = JSON.stringify([core, ps])
    const free = (p) => {
      let r = Math.min(hw - side - Math.abs(p.x), hh - side - Math.abs(p.y))
      const qx = Math.abs(p.x) - (hw - corner), qy = Math.abs(p.y) - (hh - corner)
      if (qx > 0 && qy > 0) r = Math.min(r, corner - side - Math.hypot(qx, qy))
      if (core !== p) r = Math.min(r, Math.hypot(core.x - p.x, core.y - p.y) - core.r - gap)
      for (const q of ps) if (q !== p) r = Math.min(r, Math.hypot(q.x - p.x, q.y - p.y) - q.r - gap)
      return r
    }
    const nudge = (p, limit) => { // grow, and look for a little more room beside
      let r0 = Math.min(free(p), limit), x = p.x, y = p.y
      for (const step of [3, 1]) for (let t = 0; t < 8; t++) { const sx = p.x, sy = p.y; p.x = x + Math.cos(t / 8 * TAU) * step; p.y = y + Math.sin(t / 8 * TAU) * step; const r = Math.min(free(p), limit); if (r > r0 + .02) { r0 = r; x = p.x; y = p.y } p.x = sx; p.y = sy }
      if (r0 > p.r + .01) { p.x = x; p.y = y; p.r = r0 }
    }
    for (let k = 0; k < rounds; k++) {
      let last = Infinity
      for (let j = 0; j < by.length;) { // those with as much to read stay the same size
        const same = by.filter(i => am[i] === am[by[j]]), before = same.map(i => ({ ...ps[i] }))
        const cap = Math.max(f[by[j]] * s * (n > 2 && same.includes(small) ? 1.2 : 1.4), lift[by[j]] * got.w)
        const under = j ? Math.max(last * Math.min(1, f[by[j]] / f[by[j - 1]] * 1.12), lift[by[j]] * got.w) : last // and whoever has much more stays much larger
        for (const i of same) nudge(ps[i], Math.max(ps[i].r, Math.min(last, under, cap, ps[i].r * 1.08)))
        const r = Math.min(...same.map(i => ps[i].r)); same.forEach((i, q) => { if (ps[i].r > r) { ps[i].r = Math.max(r, before[q].r) } })
        last = Math.min(...same.map(i => ps[i].r)); j += same.length
      }
      const x = core.x, y = core.y; nudge(core, Math.max(coreNeed * 1.7, core.r))
      if (Math.abs(core.x) > hw * .24 || Math.abs(core.y) > hh * .22) { core.x = x; core.y = y; core.r = Math.min(core.r, free(core)) }
    }
    if (!ordered(core, ps)) { const [c, q] = JSON.parse(keep); Object.assign(core, c); ps.forEach((p, i) => Object.assign(p, q[i])) }
    got.fill = [core, ...ps].reduce((v, p) => v + p.r * p.r, 0) * (1 - .15 * Math.abs(Math.atan2(ps[0].y - core.y, ps[0].x - core.x) + Math.PI / 2)) // best with the first one at the top
    return got
  }
  const starts = []
  for (const far of [.9, .75, .6, .45]) for (const turn of [0, -.2, .2, -.4, .4, -.65, .65, .9, 1.1]) starts.push([turn, far, starts.length])
  for (const [w, m] of [[1, .6], [1, .5], [1, .4], [1, .3], [1, 0], [.93, 0], [.86, 0], [.78, 0], [.69, 0], [.6, 0], [.5, 0], [.3, 0], [0, 0]]) {
    much = m
    const good = []
    for (const [turn, far, seed] of starts) {
      let a = 0, b = Math.min(W, H) * .5 / Math.max(...f), got = attempt(0, w, null, turn, far, seed)
      if (!got && w) continue
      for (let i = 0; i < 8; i++) {
        const m = (a + b) / 2, t = (got && attempt(m, w, got)) || attempt(m, w, null, turn, far, seed)
        if (t) { got = t; a = m } else b = m
      }
      if (got) { swell(got, 12); good.push(got) }
    }
    if (!good.length) continue
    good.sort((p, q) => q.fill - p.fill)
    const { core, ps } = good.slice(0, 3).map(g => swell(g, 40)).sort((p, q) => q.fill - p.fill)[0]
    return { core, at: ps }
  }
  return null
}

// ---------------------------------------------------------------- roads

// Roads run in the space between the circles. Those that go the same way run side by side.
// `discs` are { x, y, r }, `pairs` are { x, y, n }, `gap` is the space between two circles, `has(x, y, m)` says what is inside.
function layRoads(discs, pairs, gap, has) {
  const nodes = [], M = discs.length > 24 ? 9 : discs.length > 12 ? 14 : 20
  const clear = (x, y, m, not) => discs.every((d, i) => i === not || Math.hypot(x - d.x, y - d.y) >= d.r + m)
  discs.forEach((d, i) => {
    const m = Math.max(8, Math.round(M * Math.min(1.4, Math.sqrt(d.r / discs[0].r) + .1)))
    for (let k = 0; k < m; k++) {
      const a = k / m * TAU, x = d.x + Math.cos(a) * (d.r + gap / 2), y = d.y + Math.sin(a) * (d.r + gap / 2)
      if (clear(x, y, gap * .28, i) && has(x, y, gap * .3)) nodes.push({ x, y, d: i })
    }
  })
  const N = nodes.length, cost = new Float32Array(N * N).fill(-1), used = new Map()
  const link = (i, j) => {
    const at = i < j ? i * N + j : j * N + i
    if (cost[at] !== -1) return cost[at]
    const a = nodes[i], b = nodes[j], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy)
    let c = len
    for (const d of discs) {
      const t = clamp(((d.x - a.x) * dx + (d.y - a.y) * dy) / (len * len || 1), 0, 1)
      if (Math.hypot(a.x + dx * t - d.x, a.y + dy * t - d.y) < d.r + gap * .16) { c = Infinity; break }
    }
    return cost[at] = c
  }
  const out = []
  for (const p of [...pairs].sort((a, b) => b.n - a.n || a.x - b.x || a.y - b.y)) {
    const dist = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N)
    nodes.forEach((n, i) => { if (n.d === p.x) dist[i] = 0 })
    let end = -1
    for (;;) {
      let i = -1
      for (let k = 0; k < N; k++) if (!done[k] && dist[k] < Infinity && (i < 0 || dist[k] < dist[i])) i = k
      if (i < 0) break
      done[i] = 1
      if (nodes[i].d === p.y) { end = i; break }
      for (let k = 0; k < N; k++) {
        if (done[k]) continue
        const c = link(i, k)
        if (c === Infinity) continue
        const v = dist[i] + c * (used.has(Math.min(i, k) + '-' + Math.max(i, k)) ? .7 : 1) + gap * .05
        if (v < dist[k]) { dist[k] = v; from[k] = i }
      }
    }
    if (end < 0) continue
    const path = []
    for (let i = end; i >= 0; i = from[i]) path.unshift(i)
    const road = { ...p, path }
    out.push(road)
    for (let i = 1; i < path.length; i++) { const k = Math.min(path[i - 1], path[i]) + '-' + Math.max(path[i - 1], path[i]); if (!used.has(k)) used.set(k, []); used.get(k).push(road) }
  }
  const width = (n) => Math.min(7, 1.1 + 1.15 * Math.sqrt(n))
  const shiftOn = (i, j, road) => { // how far to the side, on the way from i to j
    const all = used.get(Math.min(i, j) + '-' + Math.max(i, j))
    const total = all.reduce((v, r) => v + width(r.n) + 1.6, -1.6), k = Math.min(1, gap * .8 / total)
    let at = -total / 2
    for (const r of all) { const w = width(r.n); if (r === road) return [(at + w / 2) * k * (i < j ? 1 : -1), k]; at += w + 1.6 }
    return [0, 1]
  }
  for (const road of out) {
    const { path } = road, pts = [], legs = []
    const rim = (d, a) => { const c = discs[d], l = Math.hypot(a[0] - c.x, a[1] - c.y); return [c.x + (a[0] - c.x) / l * c.r, c.y + (a[1] - c.y) / l * c.r] }
    let thin = 1
    for (let i = 1; i < path.length; i++) {
      const a = nodes[path[i - 1]], b = nodes[path[i]], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, [s, k] = shiftOn(path[i - 1], path[i], road)
      thin = Math.min(thin, k); legs.push([-(b.y - a.y) / l * s, (b.x - a.x) / l * s])
    }
    path.forEach((id, i) => {
      const n = nodes[id], p = legs[i - 1], q = legs[i], s = p && q ? [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] : p || q || [0, 0]
      pts.push([n.x + s[0], n.y + s[1]])
    })
    const A = discs[road.x], B = discs[road.y]
    let line
    if (path.length <= 2) line = Math.hypot(A.x - B.x, A.y - B.y) - A.r - B.r < gap * 5 ? [rim(road.x, [B.x, B.y]), rim(road.y, [A.x, A.y])] : [rim(road.x, pts[pts.length - 1]), rim(road.y, pts[0])]
    else {
      const mid = pts.slice(1, -1); line = [rim(road.x, mid[0]), ...mid, rim(road.y, mid[mid.length - 1])]
      for (let k = 0; k < 3; k++) { // round the corners
        const next = [line[0]]
        for (let i = 0; i < line.length - 1; i++) { const [p, q] = [line[i], line[i + 1]]; next.push([p[0] * .75 + q[0] * .25, p[1] * .75 + q[1] * .25], [p[0] * .25 + q[0] * .75, p[1] * .25 + q[1] * .75]) }
        next.push(line[line.length - 1]); line = next
      }
    }
    road.line = line; road.w = Math.max(1, width(road.n) * thin); delete road.path
  }
  return out
}

// Inside a circle, roads run around the middle in a ring that is kept free for them, each in a lane of its own as far as there is room.
function ringRoads(core, kids, pairs, most) {
  const n = kids.length, ang = kids.map(c => Math.atan2(c.y, c.x)), want = []
  for (const p of [...pairs].sort((a, b) => a.x - b.x || a.y - b.y)) {
    let d = ang[p.y] - ang[p.x]
    while (d <= -Math.PI) d += TAU
    while (d > Math.PI) d -= TAU
    want.push({ ...p, a: d >= 0 ? p.x : p.y, b: d >= 0 ? p.y : p.x, turn: Math.abs(d) })
  }
  const inner = Math.min(...kids.map(c => Math.hypot(c.x, c.y) - c.r)), free = Math.max(2, inner - core.r), step = Math.min(4, free / 3), lanes = Math.max(1, Math.floor((free - step) / step))
  // Short ways lie outside, long ones close to the middle.
  want.sort((p, q) => p.turn - q.turn || p.a - q.a)
  const use = []
  for (const r of want) {
    const from = ang[r.a], hits = (l) => (use[l] || []).some(q => { let d = (from - q.from) % TAU; if (d < 0) d += TAU; let e = (q.from - from) % TAU; if (e < 0) e += TAU; return d < q.turn + .02 || e < r.turn + .02 })
    let l = 0
    while (l < lanes && hits(l)) l++
    if (l >= lanes) l = lanes - 1
    ;(use[l] = use[l] || []).push({ from, turn: r.turn }); r.lane = l
  }
  // Where they leave their circle, they stand beside each other: those that go left on the left, those that go right on the right.
  const doors = kids.map(() => [])
  for (const r of want) { doors[r.a].push([r, 1]); doors[r.b].push([r, -1]) }
  const gate = new Map()
  doors.forEach((list, i) => {
    list.sort((p, q) => p[1] - q[1] || (p[1] > 0 ? q[0].lane - p[0].lane : p[0].lane - q[0].lane) || p[0].turn - q[0].turn)
    const gap = Math.min(step * 1.05, kids[i].r * 1.1 / Math.max(1, list.length))
    list.forEach(([r], k) => gate.set(r, { ...gate.get(r), [i]: (k - (list.length - 1) / 2) * gap }))
  })
  return want.map(r => {
    const rad = inner - step * (r.lane + 1) + step * .15, pts = []
    const end = (i) => { // from the rim of a circle straight towards the middle
      const c = kids[i], off = gate.get(r)[i], ux = Math.cos(ang[i]), uy = Math.sin(ang[i]), d = Math.hypot(c.x, c.y), out = d - Math.sqrt(Math.max(0, c.r * c.r - off * off))
      const down = Math.sqrt(Math.max(0, rad * rad - off * off))
      return { rim: [ux * out - uy * off, uy * out + ux * off], a: ang[i] + Math.atan2(off, down), out }
    }
    const A = end(r.a), B = end(r.b); let turn = B.a - A.a
    while (turn < 0) turn += TAU
    if (turn > Math.PI * 1.5) turn -= TAU
    const bend = Math.min(Math.abs(turn) / 2, step * 1.6 / rad) * Math.sign(turn), steps = Math.max(2, Math.ceil(Math.abs(turn) * rad / 6))
    pts.push(A.rim)
    const corner = (e, s) => { const rr = Math.min(e.out, rad + step * 1.6), p = [Math.cos(e.a) * rr, Math.sin(e.a) * rr], c = [Math.cos(e.a) * rad, Math.sin(e.a) * rad], q = [Math.cos(e.a + s * bend) * rad, Math.sin(e.a + s * bend) * rad]; const o = []; for (let t = 0; t <= 1; t += .2) o.push([p[0] * (1 - t) ** 2 + 2 * c[0] * t * (1 - t) + q[0] * t * t, p[1] * (1 - t) ** 2 + 2 * c[1] * t * (1 - t) + q[1] * t * t]); return o }
    pts.push(...corner(A, 1))
    for (let i = 1; i < steps; i++) { const a = A.a + bend + (turn - 2 * bend) * i / steps; pts.push([Math.cos(a) * rad, Math.sin(a) * rad]) }
    pts.push(...corner(B, -1).reverse(), B.rim)
    return { ...r, line: pts, w: Math.min(step * .72, .9 + .55 * Math.sqrt(r.n)) }
  })
}

// ---------------------------------------------------------------- the picture itself

const CSS = `
.cnv{position:relative;width:100%;height:100%;min-height:0;overflow:hidden;outline:none;touch-action:none;-webkit-tap-highlight-color:transparent;cursor:default;text-align:left;font-weight:400;font-style:normal;letter-spacing:normal;word-spacing:normal;text-transform:none;line-height:1.35;contain:strict}
.cnv *{box-sizing:border-box}
.cnv>canvas{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none}
.cnv button{user-select:none;-webkit-user-select:none;font:inherit;color:inherit;margin:0;padding:0;border:0;background:none;text-align:inherit;cursor:pointer;touch-action:inherit;letter-spacing:inherit}
.cnv-spots,.cnv-layer{position:absolute;left:0;top:0;width:0;height:0}
.cnv-spot{position:absolute;display:block;border-radius:50%}
.cnv-spot:hover{box-shadow:inset 0 0 0 2px var(--soft)}
.cnv-spot:active,.cnv-sign:active,.cnv-bead:active{background:#80708040}
@media (hover:none){.cnv-spot:hover{box-shadow:none}}
.cnv-sign{position:absolute;display:block;border-radius:12px}
.cnv-layer{transform-origin:0 0;opacity:0;visibility:hidden;transition:opacity .16s}
.cnv-on.cnv-layer{opacity:1;visibility:visible}
.cnv-t{position:absolute;white-space:pre;color:transparent;user-select:text;-webkit-user-select:text;cursor:text;line-height:1.6;margin:0;font-weight:400;font-size:inherit}
.cnv-t::selection{background:#4c8dff55;color:transparent}
.cnv-t a{color:inherit;text-decoration:none}
a.cnv-t{cursor:pointer;padding:8px 5px;margin:-8px -5px;border-radius:8px;text-decoration:none}
.cnv-bead{position:absolute;display:block;border-radius:10px}
.cnv button.cnv-b{min-height:44px;min-width:44px;padding:8px 16px;border-radius:9px;border:1.5px solid var(--ink);background:var(--sheet);color:var(--ink);font-weight:600;text-align:center;font-size:.94em;line-height:1.25}
.cnv button.cnv-b:hover{background:var(--code)}
.cnv button:active,.cnv a:active{filter:brightness(.93)}
.cnv-sheetb{position:absolute}
.cnv-cards{position:absolute;display:flex;opacity:0;visibility:hidden;transition:opacity .2s,visibility .2s;scrollbar-width:thin}
.cnv-on.cnv-cards{opacity:1;visibility:visible}
.cnv-side{flex-direction:column;gap:10px;overflow-y:auto;touch-action:pan-y;padding:4px}
.cnv-side:before,.cnv-side:after{content:"";flex:1 1 0}
.cnv-rows{display:grid;grid-auto-flow:row;grid-template-columns:1fr 1fr;gap:8px;overflow:visible;padding:0;align-items:stretch}
.cnv-rows.cnv-far{grid-auto-flow:column;grid-template-columns:none;overflow-x:auto;touch-action:pan-x;scrollbar-width:none;scroll-snap-type:x mandatory}
.cnv-far::-webkit-scrollbar{display:none}
.cnv-far .cnv-card{scroll-snap-align:start}
.cnv-more{position:absolute;left:0;right:0;height:0;display:none;pointer-events:none}
.cnv-far.cnv-on+.cnv-more{display:block}
.cnv .cnv-more button{pointer-events:auto;position:absolute;top:0;bottom:0;min-height:44px;width:44px;text-align:center;font-size:1.9em;line-height:1;left:2px}
.cnv .cnv-more button+button{left:auto;right:2px}
.cnv .cnv-more button:disabled{opacity:0;pointer-events:none}
.cnv button.cnv-card{display:block;flex:none;min-height:44px;padding:8px 12px;border-radius:10px;border:1.5px solid var(--e);background:var(--c);color:var(--ink);font-size:.9em;line-height:1.32;overflow:hidden;touch-action:inherit}
.cnv-close{gap:8px 6px}
.cnv-close .cnv-card{padding:4px 9px!important;font-size:.84em!important;line-height:1.24!important}
.cnv button.cnv-card:hover{filter:brightness(1.04)}
.cnv-card b{display:block;font-weight:650;overflow-wrap:break-word}
.cnv-card span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:var(--n,4);overflow:hidden;margin-top:1px}
.cnv-0 .cnv-card span{display:none}
.cnv-note{position:absolute;z-index:5;width:min(348px,calc(100% - 16px));max-height:calc(100% - 16px);overflow:auto;padding:14px 16px;border-radius:12px;background:var(--sheet);color:var(--ink);border:1.5px solid var(--ink);font-size:.95em;line-height:1.45;touch-action:pan-y;opacity:0;transition:opacity .14s;user-select:text;-webkit-user-select:text}
.cnv-note.cnv-on{opacity:1}
.cnv-note p{margin:0 0 8px;overflow-wrap:anywhere}
.cnv-note .cnv-top{display:flex;gap:10px;align-items:center;min-height:44px;margin:-8px -10px 4px 0}
.cnv-note .cnv-top strong{flex:1;font-weight:650;font-size:1.06em}
.cnv-note q{quotes:none;display:block;padding-left:10px;border-left:3px solid var(--line)}
.cnv-note .cnv-saw{padding:8px 10px;background:var(--code);border-radius:8px}
.cnv-note .cnv-bad{background:var(--redsoft)}
.cnv-note .cnv-soft{color:var(--soft)}
.cnv-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.cnv button.cnv-x{width:44px;height:44px;flex:none;text-align:center;font-size:1.3em;border-radius:9px}
.cnv :focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.cnv:focus-visible{outline-offset:-4px}
.cnv-read{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;margin:0;padding:0}
@media (prefers-reduced-motion:reduce){.cnv *{transition:none!important}}
`
const PW = 1, PH = 1.6 // how wide and high a sheet is in its circle, in radii
const OPENS = .68 // how large its letters have to be, of their full size, before the lines of a sheet spread out and become words

export function picture(element, project, options = {}) {
  const { press, moved } = options
  const wordsFor = (id, line) => {
    if (typeof options.buttons !== 'function') return []
    const got = line == null ? options.buttons(id) : options.buttons(id, line)
    return Array.isArray(got) ? got.map(String) : []
  }

  // ---- what is on the page
  const box = el('div', 'cnv'), style = el('style', null, CSS), canvas = el('canvas')
  const spots = el('div', 'cnv-spots'), layer = el('div', 'cnv-layer'), told = el('div', 'cnv-read')
  const cardsA = el('div', 'cnv-cards'), cardsB = el('div', 'cnv-cards')
  box.tabIndex = 0; box.setAttribute('role', 'group'); canvas.setAttribute('aria-hidden', 'true')
  // Where not all names have room beside each other, an arrow on each side leads on to the others.
  const onward = [cardsA, cardsB].map(c => {
    const both = el('div', 'cnv-more')
    for (const [way, sign, says] of [[-1, '‹', 'The names before these'], [1, '›', 'More names']]) { const b = el('button', null, sign); b.type = 'button'; b.setAttribute('aria-label', says); b.title = says; b.act = () => c.scrollBy({ left: way * (c.clientWidth + 8), behavior: less.matches ? 'auto' : 'smooth' }); both.append(b) }
    c.addEventListener('scroll', () => arrows(), { passive: true })
    return both
  })
  function arrows() {
    [cardsA, cardsB].forEach((c, i) => {
      if (!c.classList.contains('cnv-far')) return
      onward[i].style.top = c.offsetTop + 'px'; onward[i].style.height = c.offsetHeight + 'px'
      const [before, after] = onward[i].children
      before.disabled = c.scrollLeft < 4; after.disabled = c.scrollLeft > c.scrollWidth - c.clientWidth - 4
    })
  }
  box.append(style, canvas, told, spots, layer, cardsA, onward[0], cardsB, onward[1])
  element.append(box)
  let ctx = canvas.getContext('2d')
  const less = matchMedia('(prefers-reduced-motion: reduce)'), night = matchMedia('(prefers-color-scheme: dark)')

  // ---- what is known
  let W = 0, H = 0, dpr = 1, em = 16, C = LIGHT, L = null, M = null, model = null
  let cam = { x: 0, y: 0, k: 1 }
  let cur = { node: null, stage: 'whole', place: '' }   // where somebody is
  let aim = null                                         // where the flight leads, while there is one
  let fly = null, tween = null, glide = null, wheel = { zoom: 0, scroll: 0, x: 0, y: 0, last: 0, timer: 0 }
  let trail = [], told1 = null, lit = null, dim = 0, lightOn = false, lightA = 0, mark = null, cardA = 0, cardRects = []
  let busy = false, dirty = true, frameId = 0, lastT = 0, resting = true, note = null, seenPlace = null, byKeys = false
  const scrolls = new Map() // how far each sheet has been moved up, for reading; the circles behind it stay where they are
  const views = new Map() // for each page, where its words are at the moment
  const opens = new Map() // for each circle, how far it has opened, from 0 to 1

  const colour = () => {
    const s = getComputedStyle(element).colorScheme || ''
    C = (/dark/.test(s) && !/light/.test(s)) || (!(/light/.test(s) && !/dark/.test(s)) && night.matches) ? DARK : LIGHT
    for (const [k, v] of Object.entries({ ink: C.ink, soft: C.soft, sheet: C.sheet, code: C.code, line: C.line, redsoft: C.redSoft, focus: C.link })) box.style.setProperty('--' + k, v)
    box.style.background = C.around; box.style.color = C.ink
  }
  const hue = (n) => n === model.root ? SAND : hueOf(n.top)
  const tone = (n, deeper = 0) => {
    const [a, b] = hue(n), t = 1 - Math.pow(.74, Math.max(0, n.depth - 1) + deeper)
    if (!C.dark) return mix(a, b, t)
    return mix(mix(b, '#17141d', .58), mix(b, '#17141d', .26), t * .9)
  }
  const partOf = (n) => { while (n.depth > 1) n = n.parent; return n } // the circle in the whole that a page lies in
  const strong = (n) => C.dark ? mix(hue(n)[0], '#ffffff', .1) : mix(hue(n)[1], '#1b1626', .52)

  // ---- sizes
  let newLetters = false // a font has arrived: until everything is measured again, the old measures hold
  function measure() {
    const cs = getComputedStyle(element)
    em = parseFloat(cs.fontSize) || 16
    let fam = cs.fontFamily || 'sans-serif'
    if (/^\s*("?Times New Roman"?|Times|serif)\s*$/i.test(fam)) fam = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
    box.style.fontFamily = fam; box.style.fontSize = em + 'px'
    if (!L || L.family !== fam || newLetters) { L = new Letters(fam); newLetters = false }
    // Whoever has set letters twice as large reads them so. The names in the picture grow half as much, or nothing would have room.
    const b = em / 16, soft = b > 1 ? 1 + (b - 1) * .5 : b, wide = W / b >= 740 && W > H * 1.15
    const sheet = wide ? clamp(W - 2 * 200 * b, 440 * b, 690 * b) : Math.min(W - 12, 640 * b)
    M = {
      b, wide, w: sheet, pl: (wide ? 52 : 40) * Math.min(b, 1.3), pr: (wide ? 36 : 14) * Math.min(b, 1.2), pt: (wide ? 34 : 22) * b, fs: (wide ? 17 : 16) * b, lh: 1.6,
      h1: (wide ? 36 : 28) * b, s: Math.min(b, 1.3), name: (W < 600 ? 15 : 17) * soft, says: (W < 600 && H < 660 ? 12 : W < 385 ? 13 : W < 600 ? 13.5 : H < 940 ? 14 : 15) * soft, small: (wide ? 14.5 : 14) * b,
      side: wide ? 200 * b : 0, bead: (wide ? 9 : 8.5) * Math.min(b, 1.3),
    }
  }
  // How large a circle is when somebody has gone to it.
  const around = () => Math.max(60, M.wide ? Math.min(H / 2 - 16, W / 2 - M.side - 10) : Math.min(W / 2 - 5, H / 2 - 62 * M.b))
  const alone = () => Math.max(60, Math.min(Math.min(W / 2, H / 2) - 20, M.w / PW * (OPENS - .03))) // a sheet in miniature, as a whole
  const discOf = (n) => n.kids.length ? n.core : n
  const reads = (n) => M.w / (PW * discOf(n).r) // how close one has to be to read
  const kids = (n) => n.kids.length > 0
  const lone = () => !model.none && !kids(model.root) // one page: there is nothing to fly into, and its words are the whole

  function layout() {
    const root = model.root, gap = (W / M.b < 600 ? 9 : 14)
    const fit = around()
    for (const n of model.nodes.values()) {
      const room = M.w - M.pl - M.pr // no word is wider than a sheet
      n.h1 = clamp(room / Math.max(...n.nameAll.map(w => L.wide(w.t, w.s | 1)), 1), Math.min(M.h1, M.fs * 1.15), M.h1); n.btn = undefined
      n.name = cut(n.nameAll, n.h1, room); n.opening = cut(n.openingAll, M.fs, room); n.says = sentence(n.opening)
      n.need = roomFor(L, n.name, n.opening.slice(0, n.says), M.name, M.says)
      n.sheet = null; n.foot = null; n.fits = new Map(); n.roadLines = null; n.names1 = null; n.from = null
    }
    const inset = W / M.b < 600 ? 5 : 8
    const shape = { w: Math.max(40, W - inset * 2), h: Math.max(40, H - inset * 2) }
    root.shape = shape; root.x = 0; root.y = 0; root.r = Math.min(shape.w, shape.h) / 2; root.gap = gap
    if (!root.kids.length) { root.core = root; Object.assign(root, { r: Math.min(shape.w, shape.h) / 2 - 4 }) }
    else {
      let p = pack(root.kids, shape.w, shape.h, root.kids.map(k => k.need + 1), Math.min(root.need + 1, Math.min(shape.w, shape.h) * .3), gap)
      if (!p) { const r = ring(root.kids, root.kids.map(() => 0), .3), s = root.r; p = { core: { x: 0, y: 0, r: r.core.r * s }, at: r.at.map(a => ({ x: a.x * s, y: a.y * s, r: a.r * s })) } }
      root.core = p.core
      root.kids.forEach((k, i) => Object.assign(k, { x: p.at[i].x, y: p.at[i].y, r: p.at[i].r }))
    }
    const into = (n) => {
      if (!n.kids.length) { n.core = null; return }
      if (n !== root) {
        const p = ring(n.kids, n.kids.map(k => (k.need + 1) / fit), (n.need + 1) / fit)
        n.core = { x: n.x, y: n.y, r: p.core.r * n.r }
        n.kids.forEach((k, i) => Object.assign(k, { x: n.x + p.at[i].x * n.r, y: n.y + p.at[i].y * n.r, r: p.at[i].r * n.r }))
      }
      // How large each of them is at the first look at this neighbourhood: until it is larger than that, it stays closed.
      const k0 = n === root ? 1 : fit / n.r
      n.kids.forEach(k => { k.first = k.r * k0; into(k) })
      n.coreFirst = n.core.r * k0
    }
    if (root.kids.length) into(root)
    root.first = 0
    for (const n of model.nodes.values()) {
      // From here on there is room for a sheet with the name, the sentence, and something of the lines below them.
      let a = 60, b = 420 * M.b
      for (let i = 0; i < 10; i++) { const m = (a + b) / 2; if (header(n, m * PW / M.w).h < m * PH * .6) b = m; else a = m }
      n.paper0 = Math.max(Math.min(b, M.w / PW * .64), Math.min(104 * M.b, M.w / PW * .6), n === root && kids(n) ? n.coreFirst * 1.15 : n.parent === root ? n.first * 1.1 : 0)
    }
  }

  // ---- a sheet
  // Its top: the name and the first words. It keeps a size that can be read, until the sheet itself is as large as that.
  function header(n, sx) {
    const near = smooth(.5, OPENS, sx), all = sx >= .82
    const btn = n.btn === undefined ? (n.btn = sheetButtons(wordsFor(n.id), M.w - M.pl - M.pr)) : n.btn
    const ns = Math.max(M.name, n.h1 * sx), ss = Math.max(M.says, M.fs * sx)
    const x0 = lerp(10 * M.b, M.pl * sx, near), room = M.w * sx - x0 - lerp(8 * M.b, M.pr * sx, near)
    let y = lerp(9 * M.b, (M.pt + (btn.h ? btn.h + 14 * M.b : 0)) * sx, near)
    const out = { x0, name: [], says: [], ns, ss, h: 0, top: y, says0: 0 }
    const signs = near * topSigns(n).length * 52 * M.b * sx // room for the signs beside the name
    L.lines(n.name, ns, () => room - signs, 1).forEach(l => { y += ns * 1.2; for (const w of l) out.name[w.i] = [x0 + w.x, y - ns * .27] })
    y += ns * .16; out.says0 = y
    const words = n.openInline ? n.opening : n.opening.slice(0, n.says), lh = lerp(1.38, M.lh, near)
    const shown = !n.openInline ? (sx < .7 ? n.says : 0) : all ? words.length : n.says
    const lines = L.lines(words, ss, () => room)
    let last = y
    lines.forEach(l => { y += ss * lh; for (const w of l) out.says[w.i] = [x0 + w.x, y - ss * (lh - 1) / 2 - ss * .24]; if (l[0].i < shown) last = y })
    out.shown = shown; out.h = Math.max(last + lerp(8 * M.b, M.fs * .62 * sx, near), n.openInline ? out.says0 + 46 * M.b * sx * near : 0)
    return out
  }
  // Words that are too long for the line are broken, so that nothing is wider than the sheet.
  function cut(words, size, room) {
    if (!words.some(w => L.wide(w.t, w.s | 1) * size > room)) return words
    return words.flatMap(w => {
      const wide = L.wide(w.t, w.s) * size
      if (wide <= room) return [w]
      const n = Math.max(1, Math.floor(w.t.length * room / wide * .92)), out = []
      for (let i = 0; i < w.t.length; i += n) out.push({ ...w, t: w.t.slice(i, i + n), gap: i ? false : w.gap })
      return out
    })
  }
  function sheetButtons(words, room) {
    let x = 0, y = 0
    const out = words.map(t => {
      const w = Math.max(44 * M.b, L.wide(t, 1) * em * .94 + 36 * M.b)
      if (x > 0 && x + w > room) { x = 0; y += 52 * M.b }
      const p = { t, x, y, w: Math.min(w, room) }; x += w + 8 * M.b
      return p
    })
    return { list: out, h: words.length ? y + 44 * M.b : 0 }
  }
  // The rest of a sheet, at the size at which it is read.
  function sheetOf(n) {
    if (n.sheet) return n.sheet
    const s = n.sheet = { runs: [], boxes: [], rules: [], beads: [], units: [], buttons: [], asks: [], notes: [], h: 0 }
    const { fs, lh, pl, pr } = M, right = M.w - pr
    let y = 0, line = null, bead = null, seen = null
    const lines = n.lines.filter(l => l && l.row != null).slice().sort((a, b) => a.row - b.row)
    const put = (words, x, size, o = {}) => {
      const w = cut(words, size, (o.right || right) - x), lead = o.lh || lh
      for (const l of L.lines(w, size, () => (o.right || right) - x, o.bold || 0)) {
        let run = null
        for (const q of l) {
          const a = w[q.i], st = a.s | (o.bold || 0)
          if (run && run.s === st && run.href === a.href) { run.text += (a.gap ? ' ' : '') + a.t; run.w = x + q.x + q.w - run.x }
          else { if (run) run.sp = a.gap; run = { x: x + q.x, y: y + size * lead, h: size * lead, base: y + size * (lead / 2 + .26), size, s: st, href: a.href, text: a.t, w: q.w, soft: o.soft, head: o.head, unit: s.units.length, first: !run }; s.runs.push(run) }
        }
        if (run) { run.sp = true; run.wide = (o.right || right) - run.x }
        y += size * lead
      }
    }
    const says = (l) => { // what was seen, written under a line that isn't true or that nobody could tell
      if (!l || (l.answer !== 'not_true' && l.answer !== 'cannot_tell')) return
      const bad = l.answer === 'not_true', x = pl + 12 * M.b, y0 = (y += 4 * M.b)
      y += 8 * M.b
      const t = [{ t: SAYS[l.answer][0], s: 1, href: null, gap: false }, ...inline(String(l.saw || SAYS[l.answer][1]).replace(/([\\`*_\[\]<])/g, '\\$1')).map((w, i) => i ? w : { ...w, gap: true })]
      s.units.push({ key: 'saw' + l.number, y: y0, kind: 'note' })
      put(t, x + 12 * M.b, fs * .94, { lh: 1.5, right: right - 10 * M.b })
      const b = sheetButtons(wordsFor(n.id, l.number), right - x - 22 * M.b)
      if (b.h) { y += 10 * M.b; for (const q of b.list) s.buttons.push({ ...q, x: q.x + x + 12 * M.b, y: q.y + y, line: l.number }); y += b.h }
      y += 10 * M.b
      s.notes.push({ x, y: y0, w: right - x, h: y - y0, bad, line: l.number }); y += 12 * M.b
    }
    const at = (row) => { // a new block begins: does a new line begin with it?
      let l = null
      for (const q of lines) if (q.row <= row) l = q; else break
      if (l === seen) return
      if (bead) bead.end = y
      says(line); line = seen = l; bead = null
      if (l) s.beads.push(bead = { line: l, y, end: y, head: false })
    }
    if (n.openBlock) {
      at(n.openBlock.row)
      if (bead) { bead.head = true; bead = null }
    } else if (n.openInline) at(1)
    const gapAfter = (b) => b.kind === 'item' ? .62 : .9
    let before = null
    for (const b of n.body) {
      if (b.kind === 'head') {
        if (bead) bead.end = y
        says(line); line = bead = null
        if (before) y += fs * (b.level <= 2 ? 1.1 : .6)
        s.units.push({ key: plainOf(b.words), y, kind: 'head', level: b.level })
        put(b.words, pl, fs * (b.level <= 2 ? 1.36 : 1.1), { lh: 1.3, bold: 1, head: true })
        y += fs * .55; before = b; continue
      }
      if (b.kind === 'rule') { s.rules.push({ x: pl, y: y + fs * .5, w: right - pl }); y += fs * 1.2; before = b; continue }
      if (b.kind === 'code') {
        at(b.row); s.units.push({ key: b.code[0] || '', y, kind: 'code' })
        const x = pl + 12 * M.b, size = fs * .82, per = Math.max(8, Math.floor((right - x - 10 * M.b) / (L.wide('0', 4) / .92 * size)))
        const y0 = y; y += fs * .6
        for (const c of b.code.length ? b.code : ['']) {
          for (let i = 0; i === 0 || i < c.length; i += per) {
            const t = c.replace(/\t/g, '  ').slice(i, i + per), ind = t.length - t.trimStart().length, cw = L.wide('0', 4) / .92 * size
            s.runs.push({ x: x + ind * cw, y: y + size * 1.55, h: size * 1.55, base: y + size * 1.1, size: size / .92, s: 4, href: null, text: t.trim(), w: t.trim().length * cw, unit: s.units.length, first: true, pre: true })
            y += size * 1.55
          }
        }
        y += fs * .6; s.boxes.push({ x: pl, y: y0, w: right - pl, h: y - y0 }); y += fs * .9; before = b; continue
      }
      if (b.kind === 'table') {
        if (b.rows[0] && lines.some(l => l !== seen && l.row <= b.rows[0].row && (!seen || l.row > seen.row))) { if (bead) bead.end = y; says(line); line = bead = null }
        const cols = Math.max(b.head ? b.head.length : 0, ...b.rows.map(r => r.cells.length)), room = right - pl
        const all = b.head ? [b.head, ...b.rows.map(r => r.cells)] : b.rows.map(r => r.cells)
        const long = Array(cols).fill(0), most = Array(cols).fill(0)
        for (const r of all) r.forEach((c, i) => { let w = 0; for (const q of c) { const v = L.wide(q.t, q.s) * fs; long[i] = Math.max(long[i], v); w += v + 5 } most[i] = Math.max(most[i], w) })
        const g = 20 * M.b, sum = (a) => a.reduce((x, v) => x + v, 0)
        const side = M.wide && sum(long.map(v => Math.min(v, room / cols))) + g * (cols - 1) < room
        if (side) {
          const free = room - g * (cols - 1), weight = most.map((v, i) => Math.max(long[i], Math.min(v, free * .62))), tot = sum(weight)
          const cw = tot <= free ? weight.map(v => v + (free - tot) / cols) : (() => { const over = weight.map((v, i) => v - Math.min(long[i], free / cols)), o = sum(over) || 1; return weight.map((v, i) => v - (tot - free) * over[i] / o) })()
          const row = (cells, o) => { const y0 = y; let end = y, x = pl; cells.forEach((c, i) => { y = y0; put(c, x, o.size || fs, { ...o, right: x + cw[i] + 2 }); end = Math.max(end, y); x += cw[i] + g }); y = end }
          if (b.head && b.head.some(c => c.length)) { s.units.push({ key: 'head', y, kind: 'row' }); row(b.head, { soft: true, bold: 1, size: fs * .88 }); y += fs * .3; s.rules.push({ x: pl, y, w: room }); y += fs * .45 }
          for (const r of b.rows) { at(r.row); s.units.push({ key: r.cells.map(plainOf).join(), y, kind: 'row' }); row(r.cells, {}); if (y - (bead ? bead.y : y) < 34 * M.b && bead) y = Math.max(y, bead.y + 34 * M.b); y += fs * .3; s.rules.push({ x: pl, y, w: room }); y += fs * .45 }
        } else {
          if (b.head && b.head.some(c => c.length)) { s.units.push({ key: 'head', y, kind: 'row' }); put(b.head.filter(c => c.length).flatMap((c, i, a) => c.map((w, j) => ({ ...w, gap: j ? w.gap : i > 0, t: w.t + (j === c.length - 1 && i < a.length - 1 ? ',' : '') }))), pl, fs * .88, { soft: true }); y += fs * .4 }
          for (const r of b.rows) {
            at(r.row); s.units.push({ key: r.cells.map(plainOf).join(), y, kind: 'row' })
            r.cells.forEach((c, i) => put(c, pl, fs, i ? {} : { bold: 1 }))
            y += fs * .9
          }
        }
        y += fs * .5; before = b; continue
      }
      // A paragraph, a point of a list, or a quotation.
      at(b.row)
      const step = 20 * M.b, x = b.kind === 'item' ? pl + b.depth * step - 2 * M.b : pl + (b.depth ? b.depth * step : 0) + (b.mark ? 14 * M.b : 0), y0 = y
      s.units.push({ key: plainOf(b.words), y, kind: b.kind })
      if (b.mark) { const mw = L.wide(b.mark, 0) * fs; s.runs.push({ x: x - mw - 7 * M.b, y: y + fs * lh, h: fs * lh, base: y + fs * (lh / 2 + .26), size: fs, s: 0, href: null, text: b.mark, w: mw, unit: s.units.length, soft: true, sign: true }) }
      put(b.words, x, fs)
      if (b.kind === 'quote') s.rules.push({ x: pl + b.depth * step - 12 * M.b, y: y0, h: y - y0 })
      y = Math.max(y, y0 + (lines.length ? 44 * M.b - fs * gapAfter(b) : 0)); y += fs * gapAfter(b); before = b
    }
    if (bead) bead.end = y
    says(line)
    if (n.questions.length) {
      y += fs * .9; s.units.push({ key: '?', y, kind: 'head', level: 2 })
      put(inline(n.questions.some(q => q.decided == null) ? 'What this page leaves open' : 'What this page didn’t say'), pl, fs * 1.36, { lh: 1.3, bold: 1, head: true }); y += fs * .55
      n.questions.forEach((q, i) => {
        const y0 = y; s.units.push({ key: '?' + q.text, y, kind: 'item' })
        put(inline(String(q.text)), pl, fs); const mid = y
        put(q.decided == null ? inline('Nobody has decided this yet.') : inline('It was decided: ' + q.decided), pl, fs * .94, { soft: true })
        s.asks.push({ y: y0, end: y, mid, open: q.decided == null, i }); y += fs * .9
      })
    }
    s.h = y + 14 * M.b
    for (const r of s.beads) r.end = Math.max(r.end, r.y + fs * lh)
    return s
  }
  // Where the sheet begins and ends, seen from the middle of its circle, in points on the screen.
  function sheetAt(n, dp, short, still, open) {
    const sx = PW * dp / M.w, h = header(n, sx), s = sheetOf(n), foot = lerp(8, 30, smooth(.5, OPENS, sx)) * M.b * Math.min(1, sx + .3)
    const full = s.h * sx, h0 = PH * dp
    const q0 = full > 0 ? clamp((h0 - h.h - foot) / full, .02, 1) : 1, u = open ?? (sx >= OPENS ? 1 : 0), q = lerp(q0, 1, u)
    const small = Math.min(h0, h.h + full * q0 + foot), ext = short ? 0 : smooth(.8, .95, sx), high = lerp(small, h.h + full + foot, ext)
    return { sx, head: h, q, u, w: PW * dp, h: high, top: -small / 2 - (still || !ext ? 0 : (scrolls.get(n.id) || 0) * sx * ext), s }
  }

  // ---- where the names stand
  // Every page of a neighbourhood has its name. Where a circle is too small for it, the name stands across or beside it.
  function namesIn(n, k, short) {
    const step = Math.round(Math.log(k) / Math.log(1.05)), key = step
    if (!n.names1) n.names1 = new Map()
    if (!short && n.names1.has(key)) return n.names1.get(key)
    k = Math.pow(1.05, step)
    const out = new Map(), hard = [], done = [], list = n.kids
    const R = n === model.root ? 0 : n.r * k
    const bx = n === model.root ? Math.max(n.shape.w / 2 * k, W / 2 - 3) : R + 4, by = n === model.root ? Math.max(n.shape.h / 2 * k, H / 2 - 3) : R + 4
    list.forEach(c => {
      const at = inCircle(L, c.name, [], c.r * k * 1.04, M.name, M.says)
      const X = (c.x - n.x) * k, Y = (c.y - n.y) * k
      if (at) done.push({ c, b: [X + at.box[0], Y + at.box[1], X + at.box[2], Y + at.box[3]] })
      else hard.push(c)
    })
    if (hard.length) {
      const nh = M.name * 1.2, disc = n.core.r * k, roomy = !short && disc >= n.need * .95
      const own = inCircle(L, n.name, roomy ? n.opening.slice(0, n.says) : [], roomy ? Math.max(disc, n.need) : disc, M.name, M.says)
      out.quiet = !roomy
      if (own) done.push({ c: null, b: own.box })
      const picks = hard.map(c => {
        const X = (c.x - n.x) * k, Y = (c.y - n.y) * k, r = c.r * k, ways = []
        const words = c.name, whole = L.lines(words, M.name, () => 1e9, 1)[0].w, longest = Math.max(...words.map(w => L.wide(w.t, w.s | 1) * M.name))
        const seenW = new Set()
        for (const parts of [1, 2, 3]) {
          let width = Math.max(longest, whole / parts * 1.08) + 1, lines = L.lines(words, M.name, () => width, 1)
          for (let i = 0; lines.length > parts && i < 12; i++) { width *= 1.1; lines = L.lines(words, M.name, () => width, 1) }
          if (seenW.has(lines.length)) continue
          seenW.add(lines.length)
          const w = Math.max(...lines.map(l => l.w)), h = lines.length * nh
          const spots = [[0, 0, 0]]
          for (const f of [.3, .6, 1]) spots.push([0, -f * (r + h / 2), f], [0, f * (r + h / 2), f], [f * (r + w / 2 + 4), 0, f], [-f * (r + w / 2 + 4), 0, f])
          for (const f of [.4, .75]) spots.push([f * (r + w / 2), -f * (r + h / 2), f + .2], [f * (r + w / 2), f * (r + h / 2), f + .2], [-f * (r + w / 2), -f * (r + h / 2), f + .2], [-f * (r + w / 2), f * (r + h / 2), f + .2])
          for (const [dx, dy, far] of spots) ways.push({ lines, w, h, dx, dy, b: [X + dx - w / 2 - 2, Y + dy - h / 2, X + dx + w / 2 + 2, Y + dy + h / 2], own: far * 9 + (lines.length - 1) * 1.5, r })
        }
        for (const v of ways) { // what a place costs by itself: leaving the circle, and lying across another circle's edge
          v.own += (Math.max(0, -bx - v.b[0]) + Math.max(0, v.b[2] - bx) + Math.max(0, -by - v.b[1]) + Math.max(0, v.b[3] - by)) * 60
          const inside = Math.abs(v.dx) + v.w / 2 < r * .98 && Math.abs(v.dy) + v.h / 2 < r * .98
          if (Math.hypot(v.dx, v.dy) < 1) v.own += Math.max(0, v.w / 2 - r) * .3 + Math.max(0, v.h / 2 - r) * .8
          if (!inside && Math.hypot(v.dx, v.dy) > 1 && Math.hypot(v.dx, v.dy) < r + Math.min(v.w, v.h) / 2) v.own += 12
          for (const q of list) if (q !== c) { const qx = clamp((q.x - n.x) * k, v.b[0], v.b[2]), qy = clamp((q.y - n.y) * k, v.b[1], v.b[3]), d = q.r * k - Math.hypot(qx - (q.x - n.x) * k, qy - (q.y - n.y) * k); if (d > 0) v.own += 3 + d * .8 }
        }
        return { c, X, Y, ways, now: ways.reduce((a, b) => b.own < a.own ? b : a) }
      })
      const over = (a, b, m = 2) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + m) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]) + m)
      for (let turn = 0; turn < 12; turn++) {
        let still = true
        for (const p of picks) {
          let best = null, cost = Infinity
          for (const v of p.ways) {
            let c = v.own
            for (const d of done) { const o = over(v.b, d.b); if (o > 0) c += 50 + o * 3 }
            for (const q of picks) if (q !== p) { const o = over(v.b, q.now.b); if (o > 0) c += 50 + o * 3 }
            if (c < cost - 1e-6) { cost = c; best = v }
          }
          if (best !== p.now) { p.now = best; still = false }
        }
        if (still) break
      }
      // If the names need the middle, the sentence there gives way.
      if (roomy && own && picks.some(p => over(p.now.b, own.box, 0) > 0)) return namesIn(n, k, true)
      for (const p of picks) {
        const v = p.now, name = []
        v.lines.forEach((l, i) => { for (const w of l) name[w.i] = [v.dx + w.x - l.w / 2, v.dy - v.h / 2 + (i + .78) * nh] })
        out.set(p.c, { name, says: [], box: [v.dx - v.w / 2, v.dy - v.h / 2, v.dx + v.w / 2, v.dy + v.h / 2] })
      }
    }
    if (n.names1.size > 60) n.names1.clear()
    n.names1.set(key, out)
    return out
  }

  function roadsOf(n) {
    if (n.roadLines) return n.roadLines
    const pairs = [...n.pairs.values()]
    if (!pairs.length) return n.roadLines = []
    const u = n === model.root ? 1 : around() / n.r, gap = n.gap
    const discs = [n.core, ...n.kids].map(c => ({ x: (c.x - n.x) * u, y: (c.y - n.y) * u, r: c.r * u }))
    const has = (x, y, m) => Math.abs(x) < n.shape.w / 2 - m && Math.abs(y) < n.shape.h / 2 - m
    const lines = n !== model.root ? ringRoads(discs[0], discs.slice(1), pairs) : layRoads(discs, pairs.map(p => ({ x: p.x + 1, y: p.y + 1, n: p.n, ids: p.ids })), gap, has)
    for (const r of lines) r.u = 1 / u
    return n.roadLines = lines
  }

  // A name, with or without its sentence, in a circle of this size. It is worked out once for each point of size.
  function labelIn(n, says, r) {
    const key = says ? Math.floor(r) : -Math.floor(r) - 1
    if (!n.fits.has(key)) { if (n.fits.size > 800) n.fits.clear(); n.fits.set(key, inCircle(L, n.name, says ? n.opening.slice(0, n.says) : [], Math.floor(r), M.name, M.says)) }
    return n.fits.get(key)
  }

  // ---- what there is to be seen from here
  let seen = [], labels = []
  function look() {
    seen = []; labels = []
    const ahead = aim && aim.p ? aim.p.node : cur.stage === 'words' || cur.stage === 'free' ? focusAt() : cur.node // only this sheet is laid out in its full length
    const cx = W / 2, cy = H / 2, fit = around(), k = cam.k
    const visit = (n, shown, closed, there) => { // `shown`: how far the circle around it has opened, and `there`: whether it is open once everything stands still
      const X = (n.x - cam.x) * k + cx, Y = (n.y - cam.y) * k + cy, isRoot = n === model.root, R = n.r * k
      const hx = isRoot ? n.shape.w / 2 * k : R, hy = isRoot ? n.shape.h / 2 * k : R
      if (X + hx < -30 || X - hx > W + 30 || Y + hy < -30 || Y - hy > H + 30 || (!isRoot && R < .6)) return
      // A neighbourhood is closed, or open with every name in it. It is never at rest half open, wherever somebody stops.
      let open = 0, opened = false
      if (n.kids.length) { const l0 = Math.max(fit * .5, n.first * 1.08); opened = isRoot || R >= Math.min(fit * .97, Math.max(l0 * 1.12, Math.min(l0 * 1.4, fit * .93))); open = isRoot || less.matches ? +opened : opens.get(n.id) ?? +opened }
      const v = { n, X, Y, R, shown, open, opened, closed, there }
      seen.push(v)
      if (n.kids.length) {
        const all = isRoot || n.kids.every(c => c.r * k >= c.need)
        for (const c of n.kids) visit(c, open, { by: n, all }, there && opened)
      }
      if (!there && shown < .05) return
      const own = !n.kids.length || opened, d = own ? discOf(n) : n, dp = d.r * k
      const DX = (d.x - cam.x) * k + cx, DY = (d.y - cam.y) * k + cy
      if (DX + dp < -10 || DX - dp > W + 10 || DY + dp < -10 || DY - dp > H + 10) return
      const l = { v, n, X: DX, Y: DY, R: dp, own, paper: 0 }
      labels.push(l)
      // The sheets of a neighbourhood come together, except for one that is already much larger than it needs to be.
      const big = (c) => { const e = discOf(c); return kids(c) || e.r * k >= c.paper0 }
      l.sheeted = own && dp >= n.paper0 && (kids(n) ? dp > n.coreFirst * 1.1 : n === ahead || dp > n.paper0 * 1.7 || !n.parent || n.parent.kids.every(big))
      const was = views.get(n), spread = was && was.paper > .01 && was.open != null ? was.open : undefined
      if (l.sheeted || (was && was.paper > .01)) l.paper = 1
      if (l.sheeted) {
        const s = l.sheet = sheetAt(n, dp, n !== ahead, false, spread), x0 = -s.w / 2
        l.name = s.head.name.map(p => [p[0] + x0, p[1] + s.top]); l.says = s.head.says.map(p => [p[0] + x0, p[1] + s.top])
        l.ns = s.head.ns; l.ss = s.head.ss; l.shownWords = s.head.shown; l.box = null
        l.whole = [-s.w / 2, s.top, s.w / 2, s.top + s.h]
      } else {
        if (l.paper) l.sheet = sheetAt(n, dp, true, false, spread)
        const ok = own && n.kids.length ? dp >= n.need && !namesIn(n, k).quiet : closed && (closed.all && dp >= n.need)
        // While the picture moves, lines stay broken as they were for as long as they fit, so that words don't dance.
        const wrap = l.wrap = !resting && was && was.wrap && was.wrap <= dp && was.wrap >= n.need && ok ? was.wrap : dp
        const fits = (ok && labelIn(n, true, wrap)) || labelIn(n, false, dp * (own && n.kids.length ? 1 : 1.04))
        l.within = !!fits
        const at = fits
          || (n.parent && !(own && n.kids.length) && namesIn(n.parent, k).get(n))
          || across(n)
        l.name = at.name; l.says = at.says; l.ns = M.name; l.ss = M.says; l.box = at.box; l.rows = at.rows; l.shownWords = at.says.length
      }
    }
    visit(model.root, 1, null, true)
    // A name that would be cut off, or would lie under a card, is left out for now.
    const stage = aim && aim.p ? aim.p.stage : cur.stage, at = aim && aim.p ? aim.p.node : cur.node
    const big = (n) => { const d = discOf(n); return PW * d.r * k / M.w > .8 && Math.abs(cam.x - d.x) < d.r * .6 && onSheet(n) }
    const reads0 = stage === 'words' || (stage === 'free' && big(ahead)), at2 = stage === 'free' ? ahead : at
    const read = reads0 && stage === 'free' && labels.find(l => l.n === at2 && l.sheeted)
    const lies = (a, b, m = 1) => a[0] < b[2] - m && a[2] > b[0] + m && a[1] < b[3] - m && a[3] > b[1] + m
    const boxOf = (l, q = l.box) => [l.X + q[0], l.Y + q[1], l.X + q[2], l.Y + q[3]]
    const aside = []
    for (const l of labels) {
      l.on = 1
      if (!l.v.there) { l.on = 0; continue }
      // While somebody reads, or looks at one page, the sheets beside it don't push in with half of their words.
      if (l.n !== at2 && reads0 && !(read && l.box && !lies(boxOf(l), boxOf(read, read.whole)))) { l.on = 0; continue }
      const own = stage === 'free' || stage === 'whole' || outer(at, l.n) && stage === 'around' || l.n === at
      if ((stage === 'around' || stage === 'sheet') && !outer(at, l.n) && !(l.n.parent && outer(l.n.parent, at)) && !outer(l.n, at)) { l.on = 0; continue }
      const q = l.box || (own ? null : l.whole)
      if (!q) continue
      if (l.box && l.X > 0 && l.X < W && l.Y > 0 && l.Y < H && intoView(l)) aside.push(l)
      const p = l.box || q, b = [l.X + p[0], l.Y + p[1], l.X + p[2], l.Y + p[3]]
      if (b[0] < -3 || b[1] < -3 || b[2] > W + 3 || b[3] > H + 3) l.on = 0
      else if (cardsUp()) for (const c of cardRects) if (b[0] < c.x + c.w + 3 && b[2] > c.x - 3 && b[1] < c.y + c.h + 3 && b[3] > c.y - 3) { l.on = 0; break }
    }
    // Two names on top of each other are none.
    for (const l of aside) if (l.on && labels.some(o => o !== l && o.on && o.box && lies(boxOf(l), boxOf(o)))) l.on = 0
  }
  // Whether the middle of the view lies on the sheet of this page.
  function onSheet(n) {
    const d = discOf(n), a = sheetAt(n, d.r * cam.k), y = (cam.y - d.y) * cam.k
    return y > a.top - H * .1 && y < a.top + a.h + H * .1
  }
  // At the edge of the view, the words of a circle whose middle can still be seen move aside, as far as they stay in it. If the sentence can't, the name goes alone.
  function intoView(l) {
    const shift = () => [clamp(0, 2 - l.X - l.box[0], Math.max(2 - l.X - l.box[0], W - 2 - l.X - l.box[2])), clamp(0, 2 - l.Y - l.box[1], Math.max(2 - l.Y - l.box[1], H - 2 - l.Y - l.box[3]))]
    let [dx, dy] = shift()
    if (!dx && !dy) return
    // A name that is wider than its circle still has to touch it.
    const stays = () => l.within ? (l.rows || [l.box]).every(b => [b[0], b[2]].every(x => [b[1], b[3]].every(y => Math.hypot(x + dx, y + dy) < l.R * .97))) : l.box[0] + dx < l.R && l.box[2] + dx > -l.R && l.box[1] + dy < l.R && l.box[3] + dy > -l.R
    if (l.says.length && !stays()) { const a = labelIn(l.n, false, l.R); if (!a) return; l.name = a.name; l.says = a.says; l.box = a.box; l.rows = a.rows; l.shownWords = 0; [dx, dy] = shift() }
    if (!stays()) return
    const by = (p) => p && [p[0] + dx, p[1] + dy], row = (b) => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy]
    l.name = l.name.map(by); l.says = l.says.map(by); l.box = row(l.box); l.rows = l.rows && l.rows.map(row)
    return true
  }
  const across = (n) => { // a name in the middle of its circle, wider than the circle
    const nh = M.name * 1.2, room = Math.max(90 * M.b, ...n.name.map(w => L.wide(w.t, w.s | 1) * M.name + 1)), lines = L.lines(n.name, M.name, () => room, 1), h = lines.length * nh, name = []
    lines.forEach((l, i) => { for (const w of l) name[w.i] = [w.x - l.w / 2, -h / 2 + (i + .78) * nh] })
    const w = Math.max(...lines.map(l => l.w))
    return { name, says: [], box: [-w / 2, -h / 2, w / 2, h / 2] }
  }
  const cardsUp = () => cardRects.length > 0 && cardsOn

  // Words move to their new places instead of jumping there. Places are kept in radii, so that they grow with the circle.
  function ease(dt) {
    const quick = less.matches ? 1 : 1 - Math.exp(-dt / 65), slow = less.matches ? 1 : 1 - Math.exp(-dt / 90)
    let moving = false
    const now = new Set()
    const go = (o, key, to, f, tiny) => { const d = to - o[key]; if (Math.abs(d) <= tiny) { o[key] = to; return } o[key] += d * f; if (Math.abs(to - o[key]) > tiny) moving = true; else o[key] = to }
    for (const l of labels) {
      now.add(l.n)
      let s = views.get(l.n)
      const fresh = !s || s.a < .02
      if (!s) views.set(l.n, s = { a: 0, says: 0, name: [], words: [], ns: 0, ss: 0, by: 0, paper: 0, rest: 0 })
      const R = l.R, tiny = .08 / R; s.wrap = l.sheeted ? 0 : l.wrap
      if (s.own != null && s.own !== l.own && l.n.kids.length) { // from the whole circle to the one in its middle, or back: the words stay where they are
        const f = l.own ? l.n.r / l.n.core.r : l.n.core.r / l.n.r
        for (const p of [...s.name, ...s.words]) if (p) { p[0] *= f; p[1] *= f }
        s.ns *= f; s.ss *= f; s.by *= f
      }
      s.own = l.own
      if (fresh || s.name.length !== l.n.name.length) { s.name = l.name.map(p => [p[0] / R, p[1] / R]); s.words = []; s.ns = l.ns / R; s.ss = l.ss / R; s.says = 0; if (l.sheet) s.by = (l.sheet.top + l.sheet.head.h) / R }
      const step = (from, to) => { for (let i = 0; i < to.length; i++) { if (!to[i]) continue; const x = to[i][0] / R, y = to[i][1] / R; if (!from[i]) { from[i] = [x, y]; continue } go(from[i], 0, x, quick, tiny); go(from[i], 1, y, quick, tiny) } }
      step(s.name, l.name)
      if (l.says.length) { if (s.says < .02) s.words = []; step(s.words, l.says) }
      go(s, 'ns', l.ns / R, quick, tiny / 4); go(s, 'ss', l.ss / R, quick, tiny / 4)
      if (l.sheet) { if (s.paper < .01) s.by = (l.sheet.top + l.sheet.head.h) / R; go(s, 'by', (l.sheet.top + l.sheet.head.h) / R, quick, tiny) }
      go(s, 'a', l.on, slow, .01); go(s, 'says', l.says.length ? 1 : 0, slow, .01)
      s.shown = l.says.length ? l.shownWords : s.shown; go(s, 'rest', l.sheeted && l.shownWords !== l.n.says ? 1 : 0, slow, .01)
      if (l.sheet) { if (s.open == null || s.paper < .01) s.open = l.sheet.sx >= OPENS ? 1 : 0; else go(s, 'open', l.sheet.sx >= OPENS ? 1 : 0, slow, .004) } else s.open = null
      go(s, 'paper', l.sheeted ? 1 : 0, slow, .01); l.paper = s.paper; l.s = s
    }
    for (const [n, s] of views) if (!now.has(n)) views.delete(n)
    for (const v of seen) if (v.n.kids.length && v.n !== model.root) { const o = { open: v.open }; go(o, 'open', +v.opened, slow, .01); opens.set(v.n.id, o.open) }
    const o = { lightA, cardA, dim }
    go(o, 'lightA', lightOn ? 1 : 0, slow, .01); go(o, 'cardA', cardsUp() ? 1 : 0, slow, .01); go(o, 'dim', lit ? 1 : 0, slow, .01)
    lightA = o.lightA; cardA = o.cardA; dim = o.dim
    return moving
  }

  // ---- drawing
  function rounded(x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.roundRect(x, y, w, h, r) }
  function disc(X, Y, R) {
    // A circle that reaches beyond every edge is only its colour.
    const far = Math.max(Math.hypot(X, Y), Math.hypot(W - X, Y), Math.hypot(X, H - Y), Math.hypot(W - X, H - Y))
    ctx.beginPath(); if (far < R - 2) ctx.rect(-2, -2, W + 4, H + 4); else ctx.arc(X, Y, R, 0, TAU)
    return far < R - 2
  }
  function word(text, st, size, x, y) { ctx.font = L.font(st, L.size(st, size)); ctx.fillText(text, x, y) }

  function draw(t) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = C.around; ctx.fillRect(0, 0, W, H)
    ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round'; ctx.lineCap = 'butt'
    const pale = (c, yes) => yes && lightA ? mix(c, C.ground, .66 * lightA) : c
    // Circles, the outer ones first. What lies deeper is only a breath of its colour until somebody goes there.
    const edges = []
    for (const v of seen) {
      const { n, X, Y, R } = v
      if (n === model.root) {
        const w = n.shape.w * cam.k, h = n.shape.h * cam.k, r = Math.min(w, h) * .36
        rounded(X - w / 2, Y - h / 2, w, h, r); ctx.fillStyle = C.ground; ctx.fill(); ctx.strokeStyle = C.edge; ctx.lineWidth = 1.2; ctx.stroke()
        if (!n.kids.length) { disc(X, Y, R); ctx.fillStyle = pale(tone(n), !n.light); ctx.fill() }
      } else {
        ctx.globalAlpha = lerp(.34, 1, v.shown) * (v.closed.a ?? 1)
        const all = disc(X, Y, R)
        ctx.fillStyle = pale(tone(n), !n.allLight); ctx.fill()
        if (v.shown > .02 && !all) edges.push([X, Y, R, v.shown])
      }
      if (n.kids.length) {
        const c = n.core, x = (c.x - cam.x) * cam.k + W / 2, y = (c.y - cam.y) * cam.k + H / 2, r = c.r * cam.k
        ctx.globalAlpha = lerp(0, 1, v.open)
        const all = disc(x, y, r)
        ctx.fillStyle = pale(tone(n, n === model.root ? 0 : .8), !n.light); ctx.fill()
        if (!all) edges.push([x, y, r, v.open])
        // Where to begin: a small arrow from the middle to the first page.
        if (n.kids.length > 1 && v.open > .3 && r > 20) {
          const f = n.kids[0], a = Math.atan2(f.y - c.y, f.x - c.x), q = Math.min(7, r * .1), d = r - q * .9
          ctx.save(); ctx.translate(x + Math.cos(a) * d, y + Math.sin(a) * d); ctx.rotate(a); ctx.beginPath(); ctx.moveTo(q * .7, 0); ctx.lineTo(-q * .5, q * .9); ctx.lineTo(-q * .5, -q * .9); ctx.closePath()
          ctx.fillStyle = fade(C.ink, .55); ctx.fill(); ctx.restore()
        }
      }
      ctx.globalAlpha = 1
    }
    // Nothing is drawn across words.
    ctx.save()
    ctx.beginPath(); ctx.rect(-5, -5, W + 10, H + 10)
    for (const l of labels) if (l.box && l.s.a > .05) for (const b of (l.within && l.rows) || [l.box]) ctx.rect(l.X + b[0] - 3, l.Y + b[1], b[2] - b[0] + 6, b[3] - b[1])
    ctx.clip('evenodd')
    ctx.strokeStyle = fade(C.dark ? '#ffffff' : '#2b2140', C.dark ? .2 : .26); ctx.lineWidth = 1
    for (const [x, y, r, a] of edges) { ctx.globalAlpha = a; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke() }
    ctx.globalAlpha = 1
    if (!tween) for (const v of seen) if (v.n.kids.length && v.open > .05 && v.n.pairs.size) drawRoads(v)
    drawTies()
    ctx.restore()
    if (lightA > .01) {
      ctx.save(); ctx.beginPath(); ctx.rect(-5, -5, W + 10, H + 10)
      for (const l of labels) if (l.box && l.s.a > .3) for (const b of l.rows || [l.box]) ctx.rect(l.X + b[0] - 3, l.Y + b[1], b[2] - b[0] + 6, b[3] - b[1])
      ctx.clip('evenodd')
      for (const v of seen) rings(v, t)
      ctx.restore()
    }
    if (dim > .01 && lit) { // the rest steps back
      ctx.beginPath(); ctx.rect(-5, -5, W + 10, H + 10)
      for (const l of labels) if (lit.has(l.n.id)) { ctx.moveTo(l.X + l.R, l.Y); ctx.arc(l.X, l.Y, l.R + 1, 0, TAU) }
      ctx.fillStyle = fade(C.ground, .62 * dim); ctx.fill('evenodd')
    }
    for (const l of labels) if (l.paper > 0) paper(l)
    for (const l of labels) drawLabel(l)
    for (const v of seen) signs(v)
    if (dim > .01 && lit) drawLit()
  }

  function drawLabel(l) {
    const { s, n, X, Y, R } = l
    if (s.a < .02) return
    const back = lit && !lit.has(n.id) ? 1 - .6 * dim : 1
    if (Y + s.name[0][1] * R > H + 80 && l.sheet) return
    ctx.fillStyle = C.ink; ctx.globalAlpha = s.a * back * (lit && l.sheet && l.sheet.sx > .7 ? 1 - .45 * dim : 1)
    const ns = s.ns * R
    n.name.forEach((w, i) => { const p = s.name[i]; if (p) word(w.t, w.s | 1, ns, X + p[0] * R, Y + p[1] * R) })
    if (s.says > .02 && s.words.length) {
      const ss = s.ss * R, base = ctx.globalAlpha * s.says, linkish = l.sheet ? smooth(.6, .85, l.sheet.sx) : 0
      n.opening.forEach((w, i) => {
        const p = s.words[i]
        if (!p) return
        const y = Y + p[1] * R, on = i < n.says && n.openInline ? 1 : i < n.says ? (l.sheet ? 1 - s.rest : 1) : l.sheet && n.openInline ? s.rest : 0
        if (on < .02 || y < -30 || y > H + 30) return
        ctx.globalAlpha = base * on
        const led = w.href && linkish > .5
        ctx.fillStyle = led ? C.link : C.ink
        word(w.t, w.s, ss, X + p[0] * R, y)
        if (led) { const ww = L.wide(w.t, w.s) * ss, nx = n.opening[i + 1], q = s.words[i + 1], on2 = nx && nx.href === w.href && q && Math.abs(q[1] - p[1]) * R < 1; ctx.fillRect(X + p[0] * R, y + ss * .16, on2 ? (q[0] - p[0]) * R : ww, Math.max(1, ss * .06)) }
      })
    }
    ctx.globalAlpha = 1
  }

  function paper(l) {
    const { n, X, Y, R, s } = l, a = l.sheet, sx = a.sx, aside = lit && !lit.has(n.id) ? 1 - .6 * dim : 1, seenAs = l.paper * s.a * aside
    if (seenAs < .01) return
    ctx.globalAlpha = seenAs
    const x = X - a.w / 2, y = Y + a.top, top = Y + s.by * R
    const y0 = Math.max(y, -40), y1 = Math.min(y + a.h, H + 40)
    if (y1 > y0) {
      rounded(x, y0, a.w, y1 - y0, 5 * M.b); ctx.fillStyle = C.sheet; ctx.fill()
      ctx.strokeStyle = fade(C.ink, C.dark ? .2 : .12); ctx.lineWidth = 1; ctx.stroke()
      ctx.save(); ctx.beginPath(); ctx.rect(x, y0, a.w, y1 - y0); ctx.clip()
      const v = sx * a.q, sheet = a.s, words = a.u, Yof = (q) => top + q * v
      const lits = lit && lit.get(n.id), picked = (mark && mark.id === n.id) ? mark.line : null
      const isLit = (b) => (lits && lits.has(b.line.number)) || b.line.number === picked
      for (const b of sheet.beads) if (isLit(b)) {
        const ya = b.head ? Y + a.top + (a.head.says0) - 3 : Yof(b.y) - 3 * sx, yb = b.head ? top - 2 : Yof(b.end) + 2 * sx
        ctx.fillStyle = C.lit; ctx.fillRect(x + (M.pl - 10 * M.b) * sx, ya, a.w - (M.pl - 10 * M.b + 6 * M.b) * sx, Math.max(3, yb - ya))
      }
      const back = lits ? 1 - .5 * dim : 1
      for (const b of sheet.beads) if (b.line.new) { const ya = b.head ? Y + a.top + a.head.says0 : Yof(b.y), yb = b.head ? top - 4 : Yof(b.end) - 4 * sx; ctx.fillStyle = C.fresh; ctx.fillRect(x + (M.pl - 12 * M.s) * sx, ya, Math.max(1.5, 3 * sx), Math.max(3, yb - ya)) }
      for (const b of sheet.notes) { const ya = Yof(b.y), h = b.h * v; if (ya > H || ya + h < 0) continue; ctx.fillStyle = b.bad ? C.redSoft : C.code; ctx.fillRect(x + b.x * sx, ya, b.w * sx, h); ctx.fillStyle = b.bad ? C.red : C.unknown; ctx.fillRect(x + b.x * sx, ya, Math.max(1.5, 4 * M.b * sx), h) }
      for (const b of sheet.boxes) { ctx.fillStyle = C.code; ctx.fillRect(x + b.x * sx, Yof(b.y), b.w * sx, b.h * v) }
      for (const b of sheet.rules) { ctx.fillStyle = C.line; if (b.h) ctx.fillRect(x + b.x * sx, Yof(b.y), Math.max(1, 3 * sx), b.h * v); else ctx.fillRect(x + b.x * sx, Yof(b.y), b.w * sx, 1) }
      const bad = new Set()
      for (const b of sheet.beads) if (b.line.answer === 'not_true') bad.add(b)
      for (const r of sheet.runs) {
        const yy = Yof(r.y)
        if (yy < -20 || yy - r.h * v > H + 20) continue
        if (words < 1) {
          const wrong = bad.size && [...bad].some(b => !b.head && r.y > b.y && r.y <= b.end + 1)
          const h = Math.max(.7, Math.min(r.size * .42 * sx, r.h * v * .55))
          ctx.globalAlpha = seenAs * (1 - words) * (r.head ? .72 : r.sign ? .2 : r.soft ? .2 : .3) * (wrong ? 2 : 1); ctx.fillStyle = wrong ? C.red : C.bar
          ctx.fillRect(x + r.x * sx, yy - r.h * v * .5 - h / 2, Math.max(1, r.w * sx), h)
        }
        if (words > 0) {
          const inLit = lits && sheet.beads.some(b => !b.head && lits.has(b.line.number) && r.y > b.y && r.y <= b.end + 1)
          ctx.globalAlpha = seenAs * words * (inLit ? 1 : back) * (r.soft ? .72 : 1); ctx.fillStyle = r.href ? C.link : C.ink
          const base = Yof(r.y - r.h) + (r.base - (r.y - r.h)) * sx
          word(r.text, r.s, r.size * sx, x + r.x * sx, base)
          if (r.s & 8) { ctx.fillStyle = C.unknown; ctx.fillRect(x + r.x * sx, base + r.size * .16 * sx, r.w * sx, 1) } // it leads nowhere
          if (r.href) ctx.fillRect(x + r.x * sx, base + r.size * .16 * sx, r.w * sx, Math.max(1, r.size * .06 * sx))
        }
      }
      ctx.globalAlpha = seenAs
      for (const q of sheet.asks) { const near = smooth(.5, .75, sx); if (q.open || near > .3) sign(q.open ? 'ask' : 'was', x + M.pl * .45 * sx, Yof(q.y) + M.fs * M.lh / 2 * v, lerp(3.4, 9.5 * M.s, near)) }
      if (sx > .8) for (const q of topSigns(n)) { ctx.globalAlpha = seenAs * smooth(.8, .95, sx); sign(q.kind, x + q.x * sx, y + q.y * sx, 11 * M.s * sx) }
      ctx.restore()
    }
    // The beads: first on the rim, then at the beginning of their lines.
    const beads = a.s.beads, t = a.u
    ctx.globalAlpha = seenAs
    if (beads.length) {
      const room = signRoom(n) / R, rr = clamp(TAU * R / beads.length * .36, 2, 6.5 * M.s), lits = lit && lit.get(n.id)
      beads.forEach((b, i) => {
        const p = beadAt(l, b, i, beads.length, t, room)
        if (t > .9 && (p[1] < y - 4 || p[1] > y + a.h + 2)) return // its line isn't in view yet
        if (p[0] < -20 || p[0] > W + 20 || p[1] < -20 || p[1] > H + 20) return
        const on = (lits && lits.has(b.line.number)) || (mark && mark.id === n.id && mark.line === b.line.number)
        ctx.globalAlpha = seenAs * (lits && !on ? 1 - .6 * dim : 1)
        bead(p[0], p[1], lerp(rr, M.bead * Math.min(1.25, sx), t) * (on && t < .5 ? 1.5 : 1), b.line, on)
      })
    }
    ctx.globalAlpha = 1
  }
  // What needs somebody on this page stands at the top of its sheet too, and leads to its place.
  const topSigns = (n) => ['not_true', 'ask', 'fresh'].filter(m => n.ownMarks[m]).reverse().map((kind, i) => ({ kind, to: n.ownMarks[kind], x: M.w - M.pr - 14 * M.b - i * 52 * M.b, y: M.pt + (n.btn && n.btn.h ? n.btn.h + 14 * M.b : 0) + n.h1 * .6 }))
  const signRoom = (n) => { const c = Object.values(n.ownMarks).filter(Boolean).length; return c ? c * 26 * M.s + 26 * M.s : 0 }
  function beadAt(l, b, i, count, t, room) {
    const u = (i + .5) / count, half = (TAU - room) / 2, ang = u < .5 ? -Math.PI / 2 + u * 2 * half : -Math.PI / 2 - (1 - u) * 2 * half
    const rx = l.X + Math.cos(ang) * l.R, ry = l.Y + Math.sin(ang) * l.R, a = l.sheet
    if (t <= 0) return [rx, ry]
    const y = b.head ? l.Y + a.top + a.head.says0 + a.head.ss * lerp(1.38, M.lh, t) / 2 : l.Y + l.s.by * l.R + (b.y + M.fs * M.lh / 2) * a.sx * a.q
    return [lerp(rx, l.X - a.w / 2 + M.pl * .42 * a.sx, t), lerp(ry, y, t)]
  }
  // A bead. True, not true, can't tell and not tried differ in sign and in colour. Firm lines have corners.
  function bead(x, y, r, line, on) {
    const shape = (q) => { ctx.beginPath(); if (line.firm) { const d = q * 1.22; ctx.moveTo(x, y - d); ctx.lineTo(x + d, y); ctx.lineTo(x, y + d); ctx.lineTo(x - d, y); ctx.closePath() } else ctx.arc(x, y, q, 0, TAU) }
    if (on) { shape(r + 3.5); ctx.fillStyle = C.lit; ctx.fill(); ctx.strokeStyle = C.litEdge; ctx.lineWidth = 1.5; ctx.stroke() }
    const w = Math.max(1, r * .2), a = line.answer
    shape(r); ctx.fillStyle = a === 'true' ? C.green : a === 'not_true' ? C.red : C.sheet; ctx.fill()
    ctx.lineWidth = w; ctx.strokeStyle = a === 'true' ? C.green : a === 'not_true' ? C.red : a ? C.ink : C.unknown
    if (!a || a === 'cannot_tell') ctx.stroke()
    if (a === 'cannot_tell') { ctx.save(); shape(r); ctx.clip(); ctx.fillStyle = C.ink; ctx.fillRect(x - r * 1.3, y - r * 1.3, r * 1.3, r * 2.6); ctx.restore() }
    if (r > 3.2 && (a === 'true' || a === 'not_true')) {
      ctx.strokeStyle = C.onSign; ctx.lineWidth = Math.max(1, r * .26); ctx.lineCap = 'round'; ctx.beginPath()
      if (a === 'true') { ctx.moveTo(x - r * .42, y + r * .04); ctx.lineTo(x - r * .1, y + r * .36); ctx.lineTo(x + r * .44, y - r * .3) }
      else { const d = r * .36; ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d) }
      ctx.stroke(); ctx.lineCap = 'butt'
    }
    if (line.new) star(x + r * .95, y - r * .95, Math.max(3.4, r * .62))
  }
  function star(x, y, r) {
    ctx.beginPath()
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * .46 : r * 1.08; ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q) }
    ctx.closePath(); ctx.strokeStyle = C.sheet; ctx.lineWidth = Math.max(2, r * .42); ctx.stroke(); ctx.fillStyle = C.fresh; ctx.fill()
  }
  // The three signs for what needs somebody: a red cross, a dark square with a question mark, and a blue star.
  function sign(kind, x, y, r) {
    if (kind === 'fresh') return star(x, y, r * 1.12)
    ctx.beginPath()
    if (kind === 'not_true') ctx.arc(x, y, r, 0, TAU); else ctx.roundRect(x - r, y - r, r * 2, r * 2, r * .42)
    ctx.strokeStyle = C.sheet; ctx.lineWidth = Math.max(1.5, r * .3); ctx.stroke()
    ctx.fillStyle = kind === 'not_true' ? C.red : kind === 'ask' ? C.ask : C.sheet; ctx.fill()
    if (kind === 'was') { ctx.strokeStyle = C.unknown; ctx.lineWidth = Math.max(1, r * .15); ctx.stroke() }
    if (kind === 'not_true') { const d = r * .38; ctx.strokeStyle = C.onSign; ctx.lineWidth = Math.max(1.2, r * .24); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d); ctx.stroke(); ctx.lineCap = 'butt' }
    else if (r > 3) { ctx.fillStyle = kind === 'ask' ? C.onSign : C.unknown; ctx.textAlign = 'center'; word('?', 1, r * 1.55, x, y + r * .56); ctx.textAlign = 'left' }
  }
  // Signs stand at the foot of every circle around what they are about.
  let signSpots = []
  function footOf(n) { // at the foot of the whole, where no other sign stands
    const w = n.shape.w / 2, h = n.shape.h / 2, c = Math.min(w, h) * .72, own = 40 * M.s
    const spots = [0, -.12, .12, -.25, .25, -.4, .4, -.55, .55, -.7, .7].map(f => { const x = f * w, over = Math.abs(x) - (w - c); return [x, over > 0 ? h - c + Math.sqrt(c * c - over * over) : h] })
    const free = spots.find(([x, y]) => n.kids.every(k => Math.hypot(k.x - x, k.y - y + 12) > k.r + 12 * M.s && Math.hypot(k.x - x, k.y + k.r - y + 12) > own * 2.7))
    return free || spots[0]
  }
  function signsAt(v) {
    const { n, X, Y, R } = v, out = [], add = (marks, x, y, r, inner) => {
      const list = ['not_true', 'ask', 'fresh'].filter(m => marks[m])
      if (!list.length || r < 9) return
      const q = clamp(r * .32, 5.5, 10.5) * M.s, w = q * 2.45
      list.forEach((m, i) => out.push({ kind: m, to: marks[m], x: x + (i - (list.length - 1) / 2) * w, y, q, n, inner }))
    }
    if (n === model.root) { if (n.kids.length) { const p = n.foot || (n.foot = footOf(n)); add(n.marks, X + p[0] * cam.k, Y + p[1] * cam.k - 12 * M.s, 60) } }
    else if (v.there) add(n.marks, X, Y + R, R, false)
    if (n.kids.length && v.opened && v.there || n === model.root) { const c = discOf(n); add(n.ownMarks, (c.x - cam.x) * cam.k + W / 2, (c.y - cam.y) * cam.k + H / 2 + c.r * cam.k, c.r * cam.k, true) }
    return out
  }
  function signs(v) {
    // While a page is read, the signs of the circles around and behind it would lie on its words. They stand at the top of its sheet.
    const at = aim && aim.p ? aim.p.node : cur.node, opened = at ? smooth(.8, .98, PW * discOf(at).r * cam.k / M.w) : 0
    const back = (lit ? 1 - .6 * dim : 1) * (1 - opened)
    if (opened > .98) return
    ctx.globalAlpha = back
    for (const s of signsAt(v)) if (s.x > -20 && s.x < W + 20 && s.y > -20 && s.y < H + 20) { sign(s.kind, s.x, s.y, s.q); signSpots.push(s) }
    ctx.globalAlpha = 1
  }

  function drawRoads(v) {
    const { n, X, Y } = v, here = cur.node && cur.stage !== 'whole' ? cur.node.id : null
    const roads = roadsOf(n), list = roads.map(r => ({ r, own: here && [...r.ids].some(i => i.split('\n').includes(here)) })).sort((a, b) => a.own - b.own)
    for (const { r, own } of list) {
      const s = r.u * cam.k
      ctx.beginPath()
      r.line.forEach((p, i) => { const x = X + p[0] * s, y = Y + p[1] * s; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y) })
      ctx.globalAlpha = smooth(.05, .8, v.open) * (lit ? 1 - .5 * dim : 1)
      ctx.strokeStyle = mix(n === model.root ? C.ground : tone(n), own ? C.ink : C.road, own ? .66 : n === model.root ? .42 : .3); ctx.lineWidth = Math.max(1, r.w * clamp(s, .6, 1.5)) * (own ? 1.2 : 1); ctx.stroke()
    }
    ctx.globalAlpha = 1
  }
  // From the page that somebody is at to the names at the other ends of its roads.
  function drawTies() {
    if (cardA < .02 || !cur.node) return
    const n = cur.node, l = labels.find(q => q.n === n), words = cur.stage === 'words'
    const O = cur.stage === 'around' ? n : discOf(n), X = (O.x - cam.x) * cam.k + W / 2, Y = (O.y - cam.y) * cam.k + H / 2, R = O.r * cam.k
    ctx.lineWidth = 2.5 * M.b; ctx.globalAlpha = cardA
    for (const c of cardRects) {
      ctx.strokeStyle = strong(c.n); ctx.beginPath()
      if (c.side === 'l' || c.side === 'r') {
        const s = c.side === 'l' ? -1 : 1, y = c.y + c.h / 2, x = s < 0 ? c.x + c.w : c.x, dy = clamp(y - Y, -R * .96, R * .96)
        const to = words && l && l.sheet ? X + s * l.sheet.w / 2 : X + s * Math.sqrt(R * R - dy * dy), ty = words ? y : Y + dy
        ctx.moveTo(x, y); ctx.bezierCurveTo((x + to) / 2, y, (x + to) / 2, ty, to, ty)
        ctx.moveTo(s < 0 ? c.x : c.x + c.w, y); ctx.lineTo(s < 0 ? -5 : W + 5, y)
      } else {
        const x = clamp(c.x + c.w / 2, 4, W - 4), y = c.side === 't' ? c.y + c.h : c.y, dx = clamp(x - X, -R * .96, R * .96)
        const to = words && l && l.sheet ? l.Y + l.sheet.top : Y + (c.side === 't' ? -1 : 1) * Math.sqrt(R * R - dx * dx)
        ctx.moveTo(x, y); ctx.lineTo(x, to)
      }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  // Held to the light: each builder's circle in thin lines. The more they differ, the further the lines lie apart.
  function rings(v, t) {
    const { n, X, Y, R } = v, still = less.matches
    const one = (x, y, r, li, seed, calm = 1) => {
      if (!li || r < 4) return
      const far = li.loose > 0 ? Math.min(.12 * Math.pow(li.loose, .7) * r, 40) * calm : 0, time = still ? 0 : t / 1000
      for (const red of [false, true]) for (let i = 0; i < li.by; i++) {
        const h = hash(seed + i), a = (i + h * .7) / li.by * TAU + Math.sin(time * .23 + h * 9) * .7, breath = 1 + .28 * Math.sin(time * (.5 + h * .25) + h * 20)
        const d = far * (.6 + .4 * hash(seed + 'd' + i)) * breath, q = r + far * (.5 + .4 * Math.sin(h * 31 + time * .31))
        const cut = clamp(li.red || 0, 0, 1) * TAU, from = hash(seed) * TAU
        ctx.beginPath()
        if (red) { if (!cut) continue; ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, q, from, from + cut); ctx.strokeStyle = C.red; ctx.lineWidth = 2 }
        else { ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, q, from + cut, from + TAU); ctx.strokeStyle = li.red == null ? fade(C.unknown, .9) : fade(C.ink, .85); ctx.lineWidth = 1.3 }
        ctx.stroke()
      }
    }
    ctx.globalAlpha = lightA * Math.max(v.shown * .999, .0)
    if (n !== model.root && v.shown > .05) one(X, Y, R, n.allLight, n.id, 1 - .75 * v.open)
    if (n === model.root && !n.kids.length) one(X, Y, R, n.light, n.id)
    if (n.kids.length && v.open > .05) { ctx.globalAlpha = lightA * v.open; const c = n.core; one((c.x - cam.x) * cam.k + W / 2, (c.y - cam.y) * cam.k + H / 2, c.r * cam.k, n.light, n.id + ' own') }
    ctx.globalAlpha = 1
  }

  // The lines that somebody wanted to see, also where their sheets are still too small.
  function besideWords() { // whatever is drawn after this leaves out the words
    for (const l of labels) if (l.s.a > .3 && l.box) for (const b of l.rows || [l.box]) { ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(l.X + b[0] - 3, l.Y + b[1] - 1, b[2] - b[0] + 6, b[3] - b[1] + 2); ctx.clip('evenodd') }
  }
  function drawLit() {
    const taken = labels.filter(l => l.box && l.s.a > .5).map(l => [l.X + l.box[0], l.Y + l.box[1], l.X + l.box[2], l.Y + l.box[3]])
    for (const [id, nums] of lit) {
      const n = model.nodes.get(id)
      if (!n) continue
      const c = discOf(n), X = (c.x - cam.x) * cam.k + W / 2, Y = (c.y - cam.y) * cam.k + H / 2, R = c.r * cam.k, l = labels.find(q => q.n === n)
      ctx.globalAlpha = dim
      if (!l || l.paper < .9) {
        const beads = sheetOf(n).beads, on = beads.map((b, i) => [b, i]).filter(([b]) => nums.has(b.line.number))
        ctx.save(); besideWords(); ctx.beginPath(); ctx.arc(X, Y, Math.max(R, 5) + 2, 0, TAU); ctx.strokeStyle = C.litEdge; ctx.lineWidth = 6; ctx.stroke(); ctx.strokeStyle = C.lit; ctx.lineWidth = 3.5; ctx.stroke(); ctx.restore()
        on.forEach(([b, i]) => { const a = -Math.PI / 2 + (i + .5) / beads.length * TAU, r = Math.max(R, 5) + 2; bead(X + Math.cos(a) * r, Y + Math.sin(a) * r, R < 16 ? 3 : 5, b.line, true) })
      }
      if (!l || l.s.a < .5) { // whose lines they are
        const w = L.lines(n.name, M.name, () => 1e9, 1)[0].w, h = M.name * 1.3, r = Math.max(R, 5) + 9
        const tries = [[X, Y + r + h / 2], [X, Y - r - h / 2], [X + r + w / 2 + 4, Y], [X - r - w / 2 - 4, Y], [X, Y + r + h * 1.6], [X, Y - r - h * 1.6]].map(([x, y]) => [clamp(x, w / 2 + 6, W - w / 2 - 6), y])
        const free = tries.find(([x, y]) => taken.every(b => x + w / 2 < b[0] || x - w / 2 > b[2] || y + h / 2 < b[1] || y - h / 2 > b[3])) || tries[0]
        const b = [free[0] - w / 2 - 4, free[1] - h / 2, free[0] + w / 2 + 4, free[1] + h / 2]; taken.push(b)
        rounded(b[0], b[1], b[2] - b[0], b[3] - b[1], 5); ctx.fillStyle = C.lit; ctx.fill(); ctx.fillStyle = C.ink
        L.lines(n.name, M.name, () => 1e9, 1)[0].forEach(q => word(n.name[q.i].t, n.name[q.i].s | 1, M.name, free[0] - w / 2 + q.x, free[1] + M.name * .34))
      }
    }
    ctx.globalAlpha = 1
  }

  // ---- places, and the way there
  const split = (place) => {
    const s = String(place ?? ''), whole = () => lone() ? { node: model.root, stage: 'words', at: null, whole: true } : { node: model.root, stage: 'whole' }
    if (!s) return whole()
    if (model.nodes.has(s)) { const n = model.nodes.get(s); return { node: n, stage: kids(n) && n !== model.root ? 'around' : 'words', at: null } }
    let m = /^(.*):(\d+)(?:@(-?\d+(?:\.\d+)?))?$/.exec(s)
    if (m && model.nodes.has(m[1])) { const n = model.nodes.get(m[1]), line = +m[2]; return { node: n, stage: 'words', at: m[3] || null, line: n.lines.some(l => l.number === line) ? line : null } }
    m = /^([\s\S]*)@([^@]*)$/.exec(s)
    if (m && model.nodes.has(m[1])) {
      const n = model.nodes.get(m[1]), v = m[2]
      if (v === 'words') return { node: n, stage: 'words', at: null }
      if (v === 'sheet') return { node: n, stage: 'sheet' }
      if (v === 'open') return { node: n, stage: 'words', ask: true }
      if (/^-?\d+(\.\d+)?$/.test(v)) return { node: n, stage: 'words', at: v }
      const q = v.split(',').map(Number)
      if ((q.length === 3 || q.length === 4) && q.every(Number.isFinite) && q[2] > 0) return lone() && q[2] * Math.min(W, H) * PW / M.w < OPENS ? whole() : { node: n, stage: 'free', free: q }
    }
    return whole()
  }
  const placeOf = (n, stage) => stage === 'whole' || (stage === 'words' && lone()) ? '' : stage === 'sheet' ? n.id + '@sheet' : stage === 'words' && kids(n) && n !== model.root ? n.id + '@words' : n.id

  // Reading: how far the sheet can be moved, and where it stands.
  let above = 0 // the room that the names above the sheet need, on a phone
  let slack = null // a sheet that stood still while things changed around it may stand a little beyond its ends
  function sheetSpan(n) {
    const d = discOf(n), k = reads(n), a = sheetAt(n, d.r * k, false, true)
    const foot = 28 * M.b, top = above ? above + 8 : M.wide ? Math.max(22 * M.b, Math.min((H - a.h) / 3, 110 * M.b)) : 10
    const held = slack && slack.id === n.id ? slack.y : 0
    return { d, k, a, top, least: Math.min(0, held), most: Math.max(0, a.h + top + foot - H, held) }
  }
  // Rows of a sheet: the top, then each block. A place within a page is a block and how far into it.
  function marksOf(n) {
    const a = sheetSpan(n), s = a.a.s, base = a.a.head.h
    return { ...a, ys: [0, ...s.units.map(u => base + u.y), base + s.h], keys: ['', ...s.units.map(u => u.key)] }
  }
  const camAt = (n, scroll) => { const a = sheetSpan(n); return { x: a.d.x, y: a.d.y + (a.a.top - a.top + H / 2) / a.k, k: a.k, scroll } }
  const scrollOf = (n) => scrolls.get(n.id) || 0
  function lineScroll(n, line) {
    const m = marksOf(n), b = m.a.s.beads.find(b => b.line.number === line)
    if (!b) return 0
    const seen = m.a.s.notes.find(q => q.line === line), end = seen ? seen.y + seen.h : b.end
    const y0 = b.head ? m.a.head.says0 : m.a.head.h + b.y, y1 = b.head && !seen ? m.a.head.h : m.a.head.h + end, high = y1 - y0
    // What was seen is in view together with the line. If both are higher than the view, it is the end of the line.
    if (seen && high > H - 20 * M.b) return clamp(Math.min(y1 + m.top - H + 8 * M.b, m.a.head.h + seen.y + m.top - 2.6 * M.fs * M.lh), 0, m.most)
    return clamp(y0 + m.top - Math.max(24 * M.b, Math.min(H * .24, (H - high) / 2)), 0, m.most)
  }
  function camFor(p) {
    const n = p.node
    if (p.stage === 'whole') return { x: 0, y: 0, k: 1 }
    if (p.stage === 'around') return { x: n.x, y: n.y, k: (n.roads.length ? around() : Math.max(around(), Math.min(W, H) / 2 - 16)) / n.r }
    if (p.stage === 'sheet') { const d = discOf(n); return { x: d.x, y: d.y, k: (n.roads.length ? Math.min(alone(), Math.max(around(), 0)) : alone()) / d.r } }
    if (p.stage === 'free') { const [x, y, z, scroll] = p.free; return { x: n.x + x * n.r, y: n.y + y * n.r, k: z * Math.min(W, H) / n.r, scroll: scroll || 0 } }
    let scroll = 0
    if (p.line != null && p.at == null) scroll = lineScroll(n, p.line)
    else if (p.ask) { const m = marksOf(n), q = m.a.s.asks.find(a => a.open) || m.a.s.asks[0]; if (q) scroll = clamp(m.a.head.h + q.y + m.top - H * .24, 0, m.most) }
    else if (p.at != null && p.at[0] === '-') scroll = marksOf(n).top * (1 + +p.at) // above its beginning: how much of the room there is in view
    else if (p.at != null) {
      const m = marksOf(n), i = Math.min(Math.floor(+p.at), m.ys.length - 2), f = +('0.' + (String(p.at).split('.')[1] || '0'))
      scroll = clamp(lerp(m.ys[Math.max(0, i)], m.ys[Math.max(0, i) + 1], f) + m.top, 0, m.most)
    }
    return camAt(n, scroll)
  }
  // Whether a line that somebody has pressed is in view: all of it with what was seen, or at least some of it.
  function lineInView(n, line, all) {
    const m = marksOf(n), b = m.a.s.beads.find(b => b.line.number === line), seen = m.a.s.notes.find(q => q.line === line)
    if (!b) return false
    const up = m.top - scrollOf(n), y0 = up + (b.head ? m.a.head.says0 : m.a.head.h + b.y), y1 = up + (seen ? m.a.head.h + seen.y + seen.h : b.head ? m.a.head.h : m.a.head.h + b.end)
    return all ? y0 > 0 && y1 < H : y1 > 0 && y0 < H
  }
  function placeNow() {
    const n = cur.node
    if (cur.stage === 'words') {
      const m = marksOf(n), y = scrollOf(n)
      // A line that was pressed belongs to the place until it is let go, or has been left behind.
      if (mark && (mark.id !== n.id || !lineInView(n, mark.line))) mark = null
      const head = mark ? n.id + ':' + mark.line : n.id
      if (mark && Math.abs(y - lineScroll(n, mark.line)) < .6) return head
      if (Math.abs(y) < .6 && !mark) return placeOf(n, 'words')
      const at = y - m.top
      if (at <= 0) return head + '@-' + (-at / m.top).toFixed(6)
      let i = 0
      while (i < m.ys.length - 2 && m.ys[i + 1] <= at) i++
      const f = clamp((at - m.ys[i]) / Math.max(1, m.ys[i + 1] - m.ys[i]), 0, .999999)
      return head + '@' + i + '.' + String(Math.floor(f * 1e6)).padStart(6, '0')
    }
    if (cur.stage === 'free') return `${n.id}@${[(cam.x - n.x) / n.r, (cam.y - n.y) / n.r, cam.k * n.r / Math.min(W, H), ...(scrollOf(n) ? [scrollOf(n)] : [])].map(v => +v.toPrecision(7)).join(',')}`
    return placeOf(n, cur.stage)
  }

  const outer = (a, b) => { for (let n = b; n; n = n.parent) if (n === a) return true; return false }
  function flyTo(place, o = {}) {
    if (!model || !W) { aim = { place, o }; return }
    const p = split(place)
    glide = null; wheel.zoom = wheel.scroll = 0; closeNote(false, true)
    if (!o.keep) { mark = null }
    if (o.step) { // remember the very place, so that the way back leads there
      const from = cur.place
      if (outer(cur.node, p.node) && ORDER[p.stage] >= ORDER[cur.stage === 'free' ? 'around' : cur.stage] && p.stage !== 'whole') trail.push({ place: from, node: cur.node, stage: cur.stage })
      else trail = []
    } else if (!o.back) trail = []
    setRoads(p.stage === 'whole' || p.stage === 'free' ? null : p.node, p.stage)
    hideOver(); slack = null
    if (p.stage === 'words') { const n = p.node, a = wordsFor(n.id); if (n.btn && a.join('\n') !== n.btn.list.map(b => b.t).join('\n')) { n.btn = undefined; layerFor = null } } // the words on its buttons may have changed
    const to = camFor(p)
    if (p.at && p.at[0] === '-') slack = { id: p.node.id, y: to.scroll }
    aim = { place: String(place ?? ''), p, to, o }
    if (p.line != null) mark = { id: p.node.id, line: p.line }
    const d = discOf(p.node), opened = PW * d.r * cam.k / M.w > .8, y0 = opened ? scrollOf(p.node) : to.scroll || 0, y1 = to.scroll || 0
    if (p.stage === 'words' || p.stage === 'free') scrolls.set(p.node.id, y0)
    const far = (p.stage === 'words' ? Math.abs(y1 - y0) : 0) + Math.hypot((to.x - cam.x) * Math.min(to.k, cam.k), (to.y - cam.y) * Math.min(to.k, cam.k)) + Math.abs(Math.log(to.k / cam.k)) * 100
    if (o.now || less.matches || far < .4) { cam = to; if (to.scroll != null) scrolls.set(p.node.id, y1); fly = null; arrive(); wake(); return }
    fly = path(cam, to); fly.scroll = to.scroll != null ? { id: p.node.id, y0, y1 } : null; if (y0 !== y1) fly.ms = clamp(fly.ms, 420, 1250); wake()
  }
  const ORDER = { whole: 0, around: 1, sheet: 2, words: 3 }
  // The smooth way from one view to another: out, across and in, at an even pace (van Wijk and Nuij).
  function path(a, b) {
    const w0 = 1 / a.k, w1 = 1 / b.k, size = Math.min(W, H), dx = (b.x - a.x) / size, dy = (b.y - a.y) / size, d2 = dx * dx + dy * dy, rho = 1.25, r2 = rho * rho
    let S, at
    if (d2 < 1e-14 * w0 * w0 || Math.sqrt(d2) < 1e-6 * Math.max(w0, w1)) {
      S = Math.log(w1 / w0) / rho
      at = (t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), k: 1 / (w0 * Math.exp(rho * t * S)) })
    } else {
      const d1 = Math.sqrt(d2), b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d2) / (2 * w0 * r2 * d1), b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d2) / (2 * w1 * r2 * d1)
      const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1)
      S = (r1 - r0) / rho
      at = (t) => { const s = t * S, c = Math.cosh(r0), u = w0 / (r2 * d1) * (c * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y), k: Math.cosh(rho * s + r0) / (w0 * c) } }
    }
    return { at, to: b, ms: clamp(280 + 210 * Math.abs(S), 320, 1250), t0: 0 }
  }
  function arrive() {
    const p = aim.p
    cur = { node: p.node, stage: p.stage, place: aim.place }
    if (p.whole) cur.place = ''
    if (cur.stage === 'whole') { cur.place = ''; cur.node = model.root }
    if (cur.stage === 'free') cur.node = focusAt()
    const wants = aim.o && aim.o.focus
    for (const id of [...scrolls.keys()]) if (id !== cur.node.id || (cur.stage !== 'words' && cur.stage !== 'free')) scrolls.delete(id)
    aim = null; rest(wants)
  }
  function begin() { // the first thing that somebody sees
    setRoads(null); slack = null; scrolls.clear()
    cur = { node: model.root, stage: lone() ? 'words' : 'whole', place: '' }; cam = lone() ? camAt(model.root, 0) : { x: 0, y: 0, k: 1 }
  }
  // The picture has come to rest.
  function rest(focus) {
    resting = true; touchWay()
    look()
    showOver()
    const at = { place: cur.place, page: cur.node.id, reading: cur.stage === 'words' || (cur.stage === 'free' && readingFree()) }
    const key = JSON.stringify(at)
    if (focus || (byKeys && box.contains(document.activeElement) === false)) focusHere()
    if (key !== seenPlace) { const first = seenPlace === null; seenPlace = key; if (!first && typeof moved === 'function') moved(at) }
  }
  const readingFree = () => { const d = discOf(cur.node), sx = PW * d.r * cam.k / M.w; return sx >= OPENS && Math.abs(cam.x - d.x) < d.r * .6 && onSheet(cur.node) }
  // The page that somebody is at, when they have moved the picture by hand.
  function focusAt() {
    let n = model.root
    const fit = around()
    for (;;) {
      const next = n.kids.find(c => Math.hypot(cam.x - c.x, cam.y - c.y) < c.r && c.r * cam.k > fit * .55)
      if (!next) return n
      n = next
    }
  }
  // After a movement by hand, the picture comes to rest where something can be seen or read as a whole.
  function settle() {
    if (fly) return
    const from = cur.place
    const go = (place) => { flyTo(place, { keep: true, back: true }) }
    if (!lone()) if (cam.k <= 1.03 && Math.hypot(cam.x, cam.y) < Math.min(W, H) * .2 || cam.k <= .97) return go('')
    const n = focusAt(), d = discOf(n), sx = PW * d.r * cam.k / M.w, dp = d.r * cam.k
    const near = Math.abs(cam.x - d.x) * cam.k < Math.max(W, sheetW()) * .5
    if (lone() && (sx <= OPENS || (!near && sx < 1.14))) { // back to the words, where they were, unless lines are lit up all over the page
      if (lit && sx <= OPENS) return go(n.id + '@sheet')
      cur = { node: n, stage: 'words', place: from }; return slide(camAt(n, scrollOf(n)), n, 'words')
    }
    if (near && sx > OPENS && sx < 1.14) { // back to reading, with the same words in the same place
      const now = sheetAt(n, dp), m = sheetSpan(n), y = (d.y - cam.y) * cam.k + H / 2 + now.top // where the top of the sheet is at the moment
      cur = { node: n, stage: 'words', place: from }
      const to = camAt(n, scrolls.has(n.id) ? clamp(m.top - H / 2 - (y - H / 2) / now.sx, 0, m.most) : 0); return slide(to, n, 'words')
    }
    const off = Math.hypot(cam.x - n.x, cam.y - n.y) * cam.k
    if (kids(n) && n !== model.root) { const q = n.r * cam.k / around(); if (q > .82 && q < 1.2 && off < around() * .45) return go(n.id) }
    if (dp / alone() > .85 && dp / alone() < 1.2 && Math.hypot(cam.x - d.x, cam.y - d.y) * cam.k < alone() * .4 && sx < OPENS) return go(n.id + '@sheet')
    // Otherwise it stays, but never beside everything.
    const s = model.root.shape, hx = s.w / 2, hy = s.h / 2
    const to = { x: clamp(cam.x, -hx, hx), y: clamp(cam.y, -hy, hy), k: Math.min(cam.k, reads(n) * 2.2) }
    to.scroll = scrollOf(n)
    if (sx >= 1.14) { const a = sheetAt(n, dp), half = Math.max(0, (a.w - W) / 2 + 12) / cam.k; to.x = clamp(cam.x, d.x - half, d.x + half); const t = d.y + (a.top - 12 + H / 2) / cam.k, b = d.y + (a.top + a.h + 30 - H / 2) / cam.k; to.y = clamp(cam.y, Math.min(t, b), Math.max(t, b)) }
    setRoads(null)
    slide(to, n, 'free')
  }
  const sheetW = () => M.w
  function slide(to, n, stage) {
    const done = () => { cur = { node: n, stage, place: '' }; if (stage === 'words') setRoads(n, 'words'); cur.place = placeNow(); aim = null; rest() }
    const near = Math.hypot(to.x - cam.x, to.y - cam.y) * cam.k < .5 && Math.abs(Math.log(to.k / cam.k)) < 1e-4
    if (stage === 'words' && !(cardsFor && cardsFor.n === n && cardsFor.stage === 'words')) { const was = sheetSpan(n).top; setRoads(n, 'words'); const now = sheetSpan(n); to = camAt(n, clamp(to.scroll + (to.scroll > 1 ? now.top - was : 0), 0, now.most)) }
    const y0 = scrollOf(n), y1 = to.scroll ?? y0
    if ((near && Math.abs(y0 - y1) < .5) || less.matches) { cam = to; scrolls.set(n.id, y1); done(); wake(); return }
    fly = { ...path(cam, to), ms: 260, done, scroll: { id: n.id, y0, y1 } }; wake()
  }
  function out() { // one step out, and where that is
    const n = cur.node, up = (m) => !m || m === model.root ? '' : m.id
    if (cur.stage === 'whole') return null
    if (lone() && cur.stage === 'words') return trail.length ? '' : null
    if (cur.stage === 'around') return up(n.parent)
    if (cur.stage === 'free') return kids(n) && n !== model.root && n.r * cam.k > around() * 1.2 ? n.id : n === model.root ? '' : up(n.parent)
    return kids(n) ? up(n) : up(n.parent)
  }
  function back(o = {}) {
    if (!model || !W) return
    if (aim && aim.p) { cur = { node: aim.p.node, stage: aim.p.stage, place: aim.place } }
    if (lone()) trail = trail.filter(t => (t.stage === 'words' || t.stage === 'free') && t.place !== cur.place) // only where there were words to read
    if (lone() && cur.stage === 'free' && readingFree()) { // from larger letters to those of the usual size, at the same words
      const n = cur.node, d = discOf(n), now = sheetAt(n, d.r * cam.k), m = sheetSpan(n), y = (d.y - cam.y) * cam.k + H / 2 + now.top
      closeNote(); hideOver(); aim = null; trail = []; cur = { node: n, stage: 'words', place: '' }
      return slide(camAt(n, clamp(m.top - H / 2 - (y - H / 2) / now.sx, 0, m.most)), n, 'words')
    }
    const to = out()
    if (to == null) return
    const p = split(to), last = trail[trail.length - 1]
    if (last && last.node === p.node && last.place !== cur.place) { trail.pop(); return flyTo(last.place, { back: true, ...o }) }
    trail = []; flyTo(to, { back: true, ...o })
  }
  function closer(o = {}) {
    if (!model || !W) return
    if (aim && aim.p) { cur = { node: aim.p.node, stage: aim.p.stage, place: aim.place } }
    const n = cur.node
    const step = (place) => flyTo(place, { step: true, ...o })
    if (cur.stage === 'whole') return step(placeOf(n, 'sheet'))
    if (cur.stage === 'around') return step(placeOf(n, 'sheet'))
    if (cur.stage === 'sheet') return step(placeOf(n, 'words'))
    if (cur.stage === 'free') {
      if (readingFree()) return
      return step(kids(n) && n !== model.root && n.r * cam.k < around() * .95 ? n.id : !lone() && discOf(n).r * cam.k < alone() * .9 ? placeOf(n, 'sheet') : placeOf(n, 'words'))
    }
  }
  const enter = (n, o) => flyTo(n === model.root ? placeOf(n, 'words') : n.id, { step: true, ...o })

  // ---- the names at the other ends of the roads
  let cardsFor = null, cardsOn = false
  function setRoads(n, stage) {
    if (!n || !n.roads.length) { cardsFor = null; cardRects = []; above = 0; cardsOn = false; for (const c of [cardsA, cardsB]) { c.classList.remove('cnv-on'); if (n) c.replaceChildren() } return }
    if (cardsFor && cardsFor.n === n && cardsFor.stage === stage && cardsFor.w === W && cardsFor.h === H) return
    cardsFor = { n, stage, w: W, h: H }; above = 0; cardsOn = false
    for (const c of [cardsA, cardsB]) { c.classList.remove('cnv-on'); c.replaceChildren(); c.removeAttribute('style'); c.className = 'cnv-cards' }
    const make = (r) => {
      const b = el('button', 'cnv-card'), words = r.out ? leading(n, r.to) : leading(r.to, n)
      b.road = r
      b.type = 'button'; b.dataset.go = r.to.id; b.style.setProperty('--c', tone(r.to)); b.style.setProperty('--e', strong(r.to))
      b.append(el('b', null, r.to.title))
      if (words) b.append(el('span', null, r.out ? `“${words}”` : `It says: “${words}”`))
      return b
    }
    const d = discOf(n)
    if (M.wide) {
      // Each stands on the side on which its page lies, as far as there is room.
      const list = n.roads.map(r => ({ r, x: r.to.x - n.x, y: r.to.y - n.y })).sort((a, b) => a.x - b.x || a.y - b.y)
      const left = list.filter(q => q.x < 0).length, half = list.length / 2, cutAt = Math.round(clamp(left, Math.floor(half), Math.ceil(half)))
      const both = [list.slice(0, cutAt), list.slice(cutAt)].map(a => a.sort((p, q) => p.y - q.y || p.x - q.x))
      const room = stage === 'words' ? (W - M.w) / 2 : W / 2 - (stage === 'around' ? around() : Math.min(alone(), around()))
      const w = Math.min(236 * M.b, room - 26 * M.b)
      ;[cardsA, cardsB].forEach((c, i) => {
        c.classList.add('cnv-side'); c.append(...both[i].map(q => make(q.r)))
        Object.assign(c.style, { width: w + 8 + 'px', top: '8px', height: H - 16 + 'px', [i ? 'right' : 'left']: 8 + 'px' })
        for (const lines of [5, 4, 3, 2, 1, 0]) { fewer(c, lines); if (c.scrollHeight <= c.clientHeight + 1) break }
      })
    } else {
      const reading = stage === 'words', R = stage === 'sheet' ? Math.min(alone(), around()) : around()
      const room = reading ? Math.max(100 * M.b, H * .39) : H / 2 - R - 14
      const list = n.roads.map(r => make(r)), usual = Math.max(2, Math.floor((W - 8) / (190 * M.b))), most = Math.max(usual, Math.floor((W - 8) / (112 * M.b)))
      const share = (cols) => { const half = reading ? list.length : list.length > cols ? Math.ceil(list.length / cols / 2) * cols : list.length; return [[cardsA, list.slice(0, half)], [cardsB, list.slice(half)]] }
      const lay = (cols) => share(cols).map(([c, part]) => { c.classList.add('cnv-rows'); c.replaceChildren(...part); Object.assign(c.style, { left: '8px', width: W - 16 + 'px', gridTemplateColumns: `repeat(${Math.max(1, Math.min(cols, part.length))},1fr)` }); return c })
      // All of them in sight, with as many of the words as there is room for. Where there are many, they stand closer, and the names come before the words.
      let all = null
      for (const [cols, lines] of [[usual, 4], [usual, 3], [usual, 2], [most, 3], [usual, 1], [most, 2], [most, 1], [usual, 0], [most, 0]].filter(([, lines]) => lines || !reading)) { // whoever reads sees with each name the words that lead there
        const both = lay(cols)
        for (const c of both) { c.classList.toggle('cnv-close', lines < 2 || cols > usual); if (c.children.length) fewer(c, lines) }
        if (both.every(c => !c.children.length || c.scrollHeight <= room)) { all = cols; break }
      }
      share(all ?? usual).forEach(([c, part], i) => {
        if (!part.length) { c.className = 'cnv-cards'; c.replaceChildren(); return }
        if (all == null) { // too many to stand still: they move sideways, and the last one in view is cut to show that it goes on
          if (c.children.length !== part.length) lay(usual)
          c.classList.remove('cnv-close'); c.classList.add('cnv-far'); c.style.gridTemplateColumns = ''; c.scrollLeft = 0
          // As many as fit, and none of them cut off.
          const w = W - 96, n = Math.max(1, Math.floor((w + 8) / (118 * M.b + 8)))
          Object.assign(c.style, { left: '48px', width: w + 'px', gridAutoColumns: `calc((100% - ${(n - 1) * 8}px) / ${n})` })
          for (const [rows, lines] of [[2, 2], [2, 1], [2, 0], [1, 3], [1, 2], [1, 1], [1, 0]].filter(([, lines]) => lines || !reading)) { c.style.gridTemplateRows = `repeat(${rows},auto)`; fewer(c, lines); if (c.offsetHeight <= room) break }
        }
        const h = c.offsetHeight
        if (reading) above = h + 6
        else c.style.top = (i ? H - Math.min(room, h) - 8 - Math.max(0, (room - h) / 2) : 8 + Math.max(0, (room - h) / 2)) + 'px'
      })
    }
    placeCards(); arrows()
  }
  // As many of the words as there is room for, around the ones that lead there.
  function fewer(c, lines) {
    c.style.setProperty('--n', lines); c.classList.toggle('cnv-0', lines === 0)
    if (lines) for (const b of c.children) {
      const r = b.road, n = cardsFor.n, s = b.lastChild, room = b.clientWidth - 30
      if (s === b.firstChild) continue
      const say = (t) => r.out || lines < 2 ? `“${t}”` : `It says: “${t}”`, ok = (t) => L.lines(inline(say(t).replace(/([\\`*_\[\]<])/g, '\\$1')), em * .915, () => room).length <= lines
      s.textContent = say(r.out ? leading(n, r.to, ok) : leading(r.to, n, ok))
    }
  }
  const roadNodes = (c) => [...c.children].map(b => [b, model.nodes.get(b.dataset.go)])
  function placeCards() {
    cardRects = []
    if (!cardsFor) return
    const reading = cardsFor.stage === 'words' && !M.wide
    if (reading) {
      const n = cardsFor.n, a = sheetSpan(n), y = a.top - 8 - above - scrollOf(n) + 8
      cardsA.style.top = y + 'px'; arrows()
    }
    ;[cardsA, cardsB].forEach((c, i) => {
      const x0 = c.offsetLeft, y0 = c.offsetTop, w = c.clientWidth
      for (const [b, n] of roadNodes(c)) {
        const r = { x: x0 + b.offsetLeft - c.scrollLeft, y: y0 + b.offsetTop - c.scrollTop, w: b.offsetWidth, h: b.offsetHeight, n, side: M.wide ? (i ? 'r' : 'l') : i ? 'b' : 't' }
        if (M.wide ? r.y + r.h / 2 < y0 || r.y + r.h / 2 > y0 + c.clientHeight : r.x + r.w / 2 < x0 || r.x + r.w / 2 > x0 + w) continue
        cardRects.push(r)
      }
    })
  }

  // ---- everything that can be pressed or read, as plain HTML over the picture
  let layerFor = null
  function hideOver() {
    resting = false; cardsOn = false
    for (const c of [cardsA, cardsB]) c.classList.remove('cnv-on')
    layer.classList.remove('cnv-on'); spots.replaceChildren()
  }
  function nodeSays(n) {
    const says = plainOf(n.openingAll.slice(0, sentence(n.openingAll))), bits = []
    if (n.marks.not_true) bits.push('something here isn’t true')
    if (n.marks.ask) bits.push('something here is still open')
    if (n.marks.fresh) bits.push('something here is new')
    if (lightOn) { const li = n.allLight; bits.push(!li ? 'nobody has looked at this in the light yet' : li.loose < .02 ? 'the builders understood this the same' : li.loose < .15 ? 'the builders differ a little about this' : 'the builders differ about this'); if (li && li.red) bits.push('some of it doesn’t match what is really there') }
    return [n.title + '.', says, bits.length ? bits.join(', ').replace(/^./, c => c.toUpperCase()) + '.' : ''].filter(Boolean).join(' ')
  }
  function showOver() {
    spots.replaceChildren()
    const reading = cur.stage === 'words' || (cur.stage === 'free' && readingFree())
    if (cardsFor) { cardsOn = true; placeCards(); for (const c of [cardsA, cardsB]) if (c.childElementCount) c.classList.add('cnv-on') }
    look()
    const put = (cls, label, x, y, w, h, on) => {
      const b = el('button', cls); b.type = 'button'; b.setAttribute('aria-label', label)
      Object.assign(b.style, { left: x - w / 2 + 'px', top: y - h / 2 + 'px', width: w + 'px', height: h + 'px' }); b.act = on; spots.append(b)
      return b
    }
    const here = reading ? cur.node : null
    if (!here) {
      for (const l of labels) {
        const n = l.n, whole = !l.own || !kids(n)
        if (!l.v.there) continue
        if (l.X < 0 || l.Y < 0 || l.X > W || l.Y > H) continue
        const size = Math.max(44, l.R * 2), b = put('cnv-spot', (whole ? '' : 'Read ') + nodeSays(n), l.X, l.Y, size, size, () => whole ? enter(n, { focus: byKeys }) : flyTo(placeOf(n, 'words'), { step: true, focus: byKeys }))
        b.dataset.page = n.id
      }
      for (const v of seen) { // the signs of one circle are pressed together, and lead to the first thing that they are about
        const all = signsAt(v), groups = [all.filter(s => !s.inner), all.filter(s => s.inner)]
        for (const g of groups) {
          if (!g.length || (g.length && g === groups[1] && !kids(v.n))) continue
          const x0 = Math.min(...g.map(s => s.x - s.q)), x1 = Math.max(...g.map(s => s.x + s.q)), y = g[0].y
          if (y < 0 || y > H || x1 < 0 || x0 > W || g[0].q < 7) continue
          const what = { not_true: 'a line that isn’t true', ask: 'an open question', fresh: 'something new' }
          put('cnv-sign', `In ${v.n.title}: ${g.map(s => what[s.kind]).join(', ')}. Go there.`, (x0 + x1) / 2, y, Math.max(44, x1 - x0 + 8), 44, () => toMark(g[0].to))
        }
      }
      const l = labels.find(l => l.n === (cur.stage === 'free' ? focusAt() : cur.node) && l.paper > .5)
      if (l && l.sheet.s.beads.length) { // the beads on the rim: whichever is nearest is taken, and from there one goes to the next
        const b = put('cnv-sign', 'The lines of this page, one by one', l.X, l.Y - l.R, 44, 44, (e) => { const near = e && e.clientX ? nearBead(e) : null; pressLine(l.n, near || l.sheet.s.beads[0].line) })
        b.style.borderRadius = '50%'
      }
    }
    buildLayer(here)
    // The same in words, for whoever can't see it.
    const t = cur.stage === 'whole' ? model.root : cur.node, text = [nodeSays(t)]
    const at = kids(t) ? t : t.parent
    if (at && !reading) { for (const p of at.pairs.values()) { const a = at.kids[p.x], b = at.kids[p.y]; text.push(`${a.title} and ${b.title} lead to each other.`) } }
    told.textContent = text.join(' '); box.setAttribute('aria-label', `${model.name}, as a picture`)
  }
  function toMark(to) {
    if (to.line != null) flyTo(to.id + ':' + to.line, { step: true })
    else if (to.ask != null) flyTo(to.id + '@open', { step: true })
    else if (cur.stage === 'words' && cur.node.id === to.id) {
      if (note) return closeNote()
      const e = note = el('div', 'cnv-note'), x = el('button', 'cnv-x', '×'), top = el('div', 'cnv-top'), s = topSigns(cur.node).find(q => q.kind === 'fresh'), l = labels.find(q => q.n === cur.node)
      x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.act = () => closeNote(true)
      top.append(el('strong', null, 'This page is new to you.'), x); top.style.marginBottom = '-8px'; e.append(top); box.append(e)
      e.style.width = 'auto'; e.style.left = clamp(l.X - l.sheet.w / 2 + s.x - e.offsetWidth + 24, 8, W - e.offsetWidth - 8) + 'px'; e.style.top = l.Y + l.sheet.top + s.y + 24 + 'px'
      requestAnimationFrame(() => e.classList.add('cnv-on')); x.focus({ preventScroll: true })
    } else { const n = model.nodes.get(to.id); flyTo(placeOf(n, 'words'), { step: true }) }
  }

  // The words of the page that is being read. They lie, unseen, exactly on those that are drawn.
  function buildLayer(n) {
    if (!n) { layer.classList.remove('cnv-on'); layerFor = null; layer.replaceChildren(); return }
    if (layerFor !== n) {
      layerFor = n; layer.replaceChildren()
      const a = sheetSpan(n).a, s = a.s, x0 = 0, art = el('article'); art.tabIndex = -1; art.setAttribute('aria-label', n.title); art.style.outline = 'none'
      const span = (tag, text, st, size, x, y, w, h, href) => {
        const e = el(tag, 'cnv-t', text); Object.assign(e.style, { left: x + 'px', top: y + 'px', font: L.font(st, L.size(st, size)), lineHeight: h + 'px', minWidth: w + 'px' })
        if (href) link(e, n, href)
        return e
      }
      const holder = (tag, role) => { const e = el(tag); e.style.cssText = 'margin:0;padding:0;font:inherit'; if (role) e.setAttribute('role', role); return e }
      if (n.btn.list.length) for (const b of n.btn.list) art.append(button(b.t, () => tell(b.t, n.id), (M.pl) + b.x, M.pt + b.y, b.w))
      const words = (list, at, size, bold, into) => { // words of one line and one kind stand in one piece
        let i = 0
        while (i < list.length) {
          let j = i, text = list[i].t
          while (list[j + 1] && list[j + 1].s === list[i].s && list[j + 1].href === list[i].href && Math.abs(at[j + 1][1] - at[i][1]) < 1) { j++; text += (list[j].gap ? ' ' : '') + list[j].t }
          const w = at[j][0] - at[i][0] + L.wide(list[j].t, list[j].s | bold) * size, h = size * (bold ? 1.2 : M.lh)
          const end = !list[j + 1] || Math.abs(at[j + 1][1] - at[i][1]) >= 1
          into.append(span(list[i].href ? 'a' : 'span', text + (end || list[j + 1].gap ? ' ' : ''), list[i].s | bold, size, at[i][0], at[i][1] - h / 2 - size * .26, end && !bold && !list[i].href ? M.w - M.pr - at[i][0] : w, h, list[i].href)); i = j + 1
        }
      }
      for (const q of topSigns(n)) { const b = el('button', 'cnv-sign'); b.type = 'button'; b.setAttribute('aria-label', { not_true: 'Go to a line that isn’t true', ask: 'Go to the open question', fresh: 'Go to what is new' }[q.kind]); Object.assign(b.style, { left: q.x - 22 + 'px', top: q.y - 22 + 'px', width: '44px', height: '44px' }); b.act = () => toMark(q.to); art.append(b) }
      const h1 = holder('h1'); words(n.name, a.head.name, a.head.ns, 1, h1); art.append(h1)
      if (n.openInline) { const p = holder('p'); words(n.opening, a.head.says, a.head.ss, 0, p); art.append(p) }
      const y0 = a.head.h, units = s.units.map(u => { const e = u.kind === 'head' ? holder('h' + clamp(u.level, 2, 6)) : u.kind === 'item' ? holder('div', 'listitem') : u.kind === 'code' ? holder('pre') : u.kind === 'note' ? holder('div', 'note') : holder('p'); return e })
      for (const r of s.runs) { const e = units[r.unit - 1]; if (e) e.append(span(r.href ? 'a' : 'span', r.text + (r.pre ? '\n' : r.sp ? ' ' : ''), r.s, r.size, x0 + r.x, y0 + r.y - r.h, r.href ? r.w : r.wide || r.w, r.h, r.href)) }
      const beads = s.beads.map((b, i) => {
        const e = el('button', 'cnv-bead'), y = b.head ? a.head.says0 + a.head.ss * M.lh / 2 : y0 + b.y + M.fs * M.lh / 2
        const next = s.beads[i + 1], prev = s.beads[i - 1], yy = (q) => q.head ? a.head.says0 : y0 + q.y
        const up = prev ? Math.min(22, (yy(b) - yy(prev)) / 2) : 22, down = next ? Math.min(22, (yy(next) - yy(b)) / 2) : 22
        e.type = 'button'; e.setAttribute('aria-label', `${b.line.firm ? 'Firm line. ' : ''}${SAYS[b.line.answer || 'none'][0]} What does that mean?`)
        Object.assign(e.style, { left: (M.pl * .42 - 22) + 'px', top: y - up + 'px', width: '44px', height: Math.max(28, up + down) + 'px' }); e.act = () => pick(n, b.line, true)
        return [b, e]
      })
      if (beads[0] && beads[0][0].head) art.append(beads.shift()[1])
      s.units.forEach((u, i) => { while (beads.length && beads[0][0].y <= u.y + 1) art.append(beads.shift()[1]); art.append(units[i]); if (u.kind === 'note') for (const b of s.buttons) if (b.y >= u.y && 'saw' + b.line === u.key) art.append(button(b.t, () => tell(b.t, n.id, b.line), b.x, y0 + b.y, b.w)) })
      layer.append(art)
    }
    layer.classList.add('cnv-on'); placeLayer()
  }
  function button(text, on, x, y, w) { const b = el('button', 'cnv-b cnv-sheetb', text); b.type = 'button'; Object.assign(b.style, { left: x + 'px', top: y + 'px', width: w + 'px', minHeight: 44 * M.b + 'px', padding: '0 8px' }); b.act = on; return b }
  const tell = (word, id, line) => { if (typeof press === 'function') press(word, id, line) }
  function link(e, n, href) {
    const id = model.find(n.id, href)
    if (id) { e.tabIndex = 0; e.setAttribute('role', 'link'); e.dataset.go = id }
    else if (/^(https?:|mailto:)/i.test(href)) { e.href = href; e.target = '_blank'; e.rel = 'noopener noreferrer' }
  }
  function placeLayer() {
    if (!layerFor) return
    const n = layerFor, d = discOf(n), dp = d.r * cam.k, a = sheetAt(n, dp)
    const x = (d.x - cam.x) * cam.k + W / 2 - a.w / 2, y = (d.y - cam.y) * cam.k + H / 2 + a.top
    layer.style.transform = `translate(${x}px,${y}px) scale(${a.sx})`
  }
  function focusHere() {
    const n = cur.node
    const e = cur.stage === 'words' ? layer.querySelector('article') : [...spots.children].find(b => b.dataset.page && b.dataset.page !== n.id && n.kids.some(k => k.id === b.dataset.page)) || spots.firstElementChild
    ;(e || box).focus({ preventScroll: true })
  }

  // ---- what a line means, and what was seen
  function closeNote(focus, keep) { // `keep` is for the line, which stays what somebody is at while they read on
    if (!note) return
    const had = note.contains(document.activeElement); note.remove(); note = null
    if (!keep && !(aim && aim.p && aim.p.line != null)) letGo()
    if (had && focus) focusHere()
    wake()
  }
  // Nobody is at a line any more.
  function letGo() {
    if (!mark) return
    mark = null; wake()
    if (cur.stage === 'words' && !aim && /:\d+(@.*)?$/.test(cur.place)) { cur.place = placeNow(); tellPlace() }
  }
  const needsAnswer = (line) => line.answer === 'not_true' || line.answer === 'cannot_tell'
  /** Somebody has pressed a line: from then on they are at it, and whoever uses the picture is told. */
  function pick(n, line, again) {
    if (cur.stage !== 'words') return needsAnswer(line) ? flyTo(n.id + ':' + line.number, { step: true }) : pressLine(n, line)
    if (again && mark && mark.id === n.id && mark.line === line.number) return note ? closeNote() : letGo()
    if (note) closeNote(false, true)
    mark = { id: n.id, line: line.number }
    // What was seen at such a line is written below it already, so there is no note that says it again.
    if (!needsAnswer(line)) pressLine(n, line)
    else if (!lineInView(n, line.number, true)) return flyTo(n.id + ':' + line.number)
    cur.place = placeNow(); tellPlace(); wake()
  }
  function pressLine(n, line) {
    const old = note; if (old) { old.remove(); note = null }
    mark = { id: n.id, line: line.number }
    const e = note = el('div', 'cnv-note'); e.setAttribute('role', 'dialog'); e.setAttribute('aria-label', 'About this line'); e.tabIndex = -1
    const say = SAYS[line.answer || 'none'], top = el('div', 'cnv-top'), sg = el('canvas'), size = 26 * M.b
    sg.width = sg.height = size * dpr; sg.style.cssText = `width:${size}px;height:${size}px;flex:none`
    top.append(sg, el('strong', null, say[0])); const x = el('button', 'cnv-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.act = () => closeNote(true); top.append(x); e.append(top)
    if (!line.saw || line.answer !== 'true') e.append(el('p', null, say[1])) // what was seen says more
    if (line.saw) { const p = el('p', 'cnv-saw' + (line.answer === 'not_true' ? ' cnv-bad' : ''), String(line.saw)); e.append(p) }
    if (line.firm) e.append(el('p', null, FIRM))
    if (line.new) e.append(el('p', null, 'This line is new to you.'))
    if (cur.stage !== 'words') { const text = plainOf(inline(String(line.text || ''))); e.append(el('q', null, text.length > 260 ? text.slice(0, 250).replace(/\s+\S*$/, '') + ' …' : text)) }
    const row = el('div', 'cnv-row')
    for (const w of wordsFor(n.id, line.number)) { const b = el('button', 'cnv-b', w); b.type = 'button'; b.act = () => tell(w, n.id, line.number); row.append(b) }
    if (row.childElementCount) e.append(row)
    const list = sheetOf(n).beads, i = list.findIndex(b => b.line === line), nav = el('div', 'cnv-row')
    const step = (label, sign, to) => { const b = el('button', 'cnv-b', sign); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; b.disabled = !to; b.style.opacity = to ? 1 : .4; b.style.fontWeight = 400; b.act = () => to && nextLine(n, to.line); nav.append(b) }
    if (list.length > 1) { step('The line before', '↑', list[i - 1]); step('The next line', '↓', list[i + 1]) }
    if (cur.stage !== 'words') { const b = el('button', 'cnv-b', 'Read it there'); b.type = 'button'; b.act = () => flyTo(n.id + ':' + line.number, { step: true }); nav.prepend(b) }
    e.append(nav); box.append(e)
    const screen = ctx; ctx = sg.getContext('2d'); ctx.scale(dpr, dpr); bead(size / 2, size / 2, 9.5 * M.b, { ...line, new: false }, false); ctx = screen
    placeNote(n, line)
    requestAnimationFrame(() => e.classList.add('cnv-on'))
    e.focus({ preventScroll: true }); wake()
  }
  function nextLine(n, line) {
    if (cur.stage === 'words') { const m = sheetSpan(n), b = m.a.s.beads.find(b => b.line === line), y = (b.head ? m.a.head.says0 : m.a.head.h + b.y) + m.top - scrollOf(n); if (y < 30 || y > H * .5) { scrolls.set(n.id, lineScroll(n, line.number)); cur.place = placeNow(); placeCards(); placeLayer() } }
    pick(n, line)
  }
  function tellPlace() { const at = { place: cur.place, page: cur.node.id, reading: cur.stage === 'words' }, key = JSON.stringify(at); if (key !== seenPlace) { seenPlace = key; if (typeof moved === 'function') moved(at) } }
  function placeNote(n, line) {
    look(); ease(0)
    const l = labels.find(q => q.n === n), w = note.offsetWidth, h = note.offsetHeight
    if (!l || !l.sheet) { note.style.left = (W - w) / 2 + 'px'; note.style.top = H - h - 8 + 'px'; return }
    const i = l.sheet.s.beads.findIndex(b => b.line === line), b = l.sheet.s.beads[i], t = l.sheet.u, p = beadAt(l, b, i, l.sheet.s.beads.length, t, signRoom(n) / l.R)
    if (t > .5) { // under its line, or above it, so that the line stays in view
      const y0 = p[1] - 20, y1 = b.head ? l.Y + l.sheet.top + l.sheet.head.h : l.Y + l.sheet.top + l.sheet.head.h + b.end * l.sheet.sx
      note.style.left = clamp(p[0] + 18, 8, W - w - 8) + 'px'
      note.style.top = (y1 + 6 + h < H - 4 ? y1 + 6 : y0 - 6 - h > 4 ? y0 - 6 - h : clamp(y1 + 6, 8, H - h - 8)) + 'px'
    } else {
      const s = p[0] < W / 2 ? 1 : -1, x = s > 0 ? p[0] + 20 : p[0] - 20 - w
      if (W > w * 1.8) { note.style.left = clamp(x, 8, W - w - 8) + 'px'; note.style.top = clamp(p[1] - h / 2, 8, H - h - 8) + 'px' }
      else { note.style.left = clamp(p[0] - w / 2, 8, W - w - 8) + 'px'; note.style.top = (p[1] < H / 2 ? Math.min(p[1] + 18, H - h - 8) : Math.max(8, p[1] - 18 - h)) + 'px' }
    }
  }

  // ---- fingers, mouse and keys
  const at = (e) => { const r = box.getBoundingClientRect(); return [(e.clientX - r.left) * (W / r.width || 1), (e.clientY - r.top) * (H / r.height || 1)] }
  const fingers = new Map()
  let hold = null, moved0 = false, pinch = null
  // Inside a longer page, the whole picture lets somebody scroll past.
  const inLonger = () => { const d = document.scrollingElement; return d && d.scrollHeight > innerHeight + 2 && H < innerHeight * .95 }
  const allInView = () => { const m = sheetSpan(cur.node); return m.most - m.least < 1 }
  const passes = () => (cur.stage === 'whole' || (lone() && isReading() && allInView())) && inLonger()
  const touchWay = () => { box.style.touchAction = passes() ? 'pan-y' : 'none' }
  function took() { // somebody has taken the picture in their hand
    if (fly || aim) { const a = aim; fly = null; aim = null; if (a && a.p) cur = { node: a.p.node, stage: 'free', place: '' } }
    glide = null; resting = false
  }
  const isReading = () => cur.stage === 'words' && !aim
  function loose() { // from standing still to moving freely
    if (cur.stage !== 'free') { trail = []; cur = { node: cur.node, stage: 'free', place: '' }; closeNote(); setRoads(null); hideOver() }
  }
  function scrollBy(d) {
    const n = cur.node, m = sheetSpan(n), y = scrollOf(n), to = clamp(y + d, m.least, m.most)
    if (note) closeNote(false, true)
    scrolls.set(n.id, to); placeCards(); wake()
    return to !== y
  }
  function zoomAt(x, y, f) {
    const k = clamp(cam.k * f, lone() ? Math.min(cam.k, reads(model.root) * .6) : .82, reads(focusAt()) * 2.4), wx = cam.x + (x - W / 2) / cam.k, wy = cam.y + (y - H / 2) / cam.k
    cam = { x: wx - (x - W / 2) / k, y: wy - (y - H / 2) / k, k }
  }
  function pan(dx, dy) { // a sheet that has been made larger is moved within itself
    cam.x -= dx / cam.k
    const n = cur.node, sx = PW * discOf(n).r * cam.k / M.w
    if (cur.stage === 'free' && sx > .95 && readingFree()) { const m = sheetSpan(n), y = scrollOf(n), to = clamp(y - dy / sx, 0, m.a.h); scrolls.set(n.id, to); if (to !== y) { wake(); return } }
    cam.y -= dy / cam.k; wake()
  }
  box.addEventListener('pointerdown', (e) => {
    byKeys = false
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (e.target.closest('.cnv-note')) return
    if (!fingers.size) moved0 = false
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (fingers.size === 1) {
      const text = e.pointerType === 'mouse' && e.target.closest('.cnv-t')
      hold = text || e.target.closest('.cnv-cards') ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, t: [], on: false, touch: e.pointerType !== 'mouse' }
      if (glide) { glide = null; moved0 = true }
    } else if (fingers.size === 2) {
      const [a, b] = [...fingers.values()]
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; hold = null; moved0 = true
      took(); loose()
    }
  })
  addEventListener('pointermove', onMove, { passive: true })
  function onMove(e) {
    if (!fingers.has(e.pointerId)) return
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch && fingers.size >= 2) {
      const [a, b] = [...fingers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2
      pan(x - pinch.x, y - pinch.y)
      const [px, py] = at({ clientX: x, clientY: y }); zoomAt(px, py, d / Math.max(1, pinch.d)); pinch = { d, x, y }; wake(); return
    }
    if (!hold || hold.id !== e.pointerId) return
    if (!hold.on) {
      if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) < (hold.touch ? 8 : 5)) return
      hold.on = moved0 = true; hold.lx = e.clientX; hold.ly = e.clientY
      if (cur.stage === 'whole' && !aim) { hold = null; return } // the whole is all in view, there is nowhere to move it
      try { box.setPointerCapture(e.pointerId) } catch {}
      if (!isReading()) { took(); loose() }
      return
    }
    const dx = e.clientX - hold.lx, dy = e.clientY - hold.ly; hold.lx = e.clientX; hold.ly = e.clientY
    hold.t.push([performance.now(), dx, dy]); if (hold.t.length > 12) hold.t.shift()
    if (isReading()) scrollBy(-dy)
    else pan(dx, dy)
  }
  const onUp = (e) => {
    if (!fingers.delete(e.pointerId)) return
    if (pinch) { if (fingers.size < 2) { pinch = null; if (!fingers.size) settle(); else { const [id, p] = [...fingers][0]; hold = { id, x: p.x, y: p.y, lx: p.x, ly: p.y, t: [], on: true, touch: true } } } return }
    if (hold && hold.on) {
      const now = performance.now(), last = hold.t.filter(q => now - q[0] < 90), vx = last.reduce((s, q) => s + q[1], 0) / 90, vy = last.reduce((s, q) => s + q[2], 0) / 90
      if (isReading()) { if (Math.abs(vy) > .08 && !less.matches) { glide = { v: -vy, words: true }; wake() } else ended() }
      else if (Math.hypot(vx, vy) > .15 && !less.matches) { glide = { vx, vy }; wake() } else settle()
    }
    hold = null
  }
  addEventListener('pointerup', onUp); addEventListener('pointercancel', onUp)
  function ended() { cur.place = placeNow(); rest() }

  box.addEventListener('wheel', (e) => {
    if (e.target.closest('.cnv-note')) return
    const c = e.target.closest('.cnv-cards')
    if (c && !e.ctrlKey && (c.scrollHeight > c.clientHeight + 2 || c.scrollWidth > c.clientWidth + 2)) return
    if (passes() && !e.ctrlKey) return
    if (lone() && isReading() && !e.ctrlKey && !wheel.scroll && inLonger()) { const m = sheetSpan(cur.node), y = scrollOf(cur.node); if (e.deltaY < 0 ? y <= m.least + .6 : y >= m.most - .6) return } // at its end, the page around it goes on
    e.preventDefault()
    const now = performance.now(), begins = now - wheel.last > 260, d = e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? H * .8 : 1)
    wheel.last = now; byKeys = false
    const [x, y] = at(e)
    if (isReading() && !e.ctrlKey) {
      if (d < 0 && scrollOf(cur.node) < 1 && wheel.scroll >= 0) { if (begins) back(); return }
      if (fly) return
      wheel.scroll += d; wake(); return
    }
    if (aim && !e.ctrlKey && now - wheel.gone < 700) return
    if (cur.stage === 'whole' && d > 0 && !aim) return
    took(); loose()
    wheel.zoom += clamp(-d * (e.ctrlKey ? .011 : .0021), -.9, .9); wheel.x = x; wheel.y = y; wake()
  }, { passive: false })

  function nearBead(e) {
    const [x, y] = at(e)
    let best = null, far = 30
    for (const l of labels) {
      if (l.paper < .5) continue
      const beads = l.sheet.s.beads, t = l.sheet.u, room = signRoom(l.n) / l.R
      beads.forEach((b, i) => { const p = beadAt(l, b, i, beads.length, t, room), d = Math.hypot(p[0] - x, p[1] - y); if (d < far) { far = d; best = { n: l.n, line: b.line } } })
    }
    if (best) nearBead.n = best.n
    return best && best.line
  }
  // What lies under a finger.
  function touch(e) {
    const [x, y] = at(e)
    for (const s of signSpots) if (s.q >= 7 && Math.abs(s.x - x) < 22 && Math.abs(s.y - y) < 22) return toMark(s.to)
    if (cur.stage !== 'words') { const line = nearBead(e); if (line) return pick(nearBead.n, line) }
    for (const l of labels) if (l.box && l.s && l.s.a > .5 && l.own === !kids(l.n) && x > l.X + l.box[0] - 6 && x < l.X + l.box[2] + 6 && y > l.Y + l.box[1] - 6 && y < l.Y + l.box[3] + 6) return enter(l.n)
    let best = null
    for (const v of seen) if (v.there && Math.hypot(x - v.X, y - v.Y) < Math.max(v.R, 20)) best = v
    if (!best) return
    const n = best.n, d = discOf(n), inDisc = Math.hypot((d.x - cam.x) * cam.k + W / 2 - x, (d.y - cam.y) * cam.k + H / 2 - y) < d.r * cam.k
    if (cur.stage === 'words' && n === cur.node) return
    if (kids(n) && best.opened) { if (inDisc) return flyTo(placeOf(n, 'words'), { step: true }); if (n !== cur.node && n !== model.root) enter(n); return }
    if (n !== model.root) enter(n); else if (!kids(n)) flyTo(placeOf(n, 'words'), { step: true })
  }
  box.addEventListener('click', (e) => {
    const real = e.detail > 0
    if (real && moved0) { moved0 = false; e.preventDefault(); return }
    const b = e.target.closest('button, a')
    if (b && box.contains(b)) {
      if (b.dataset.go) { e.preventDefault(); return enter(model.nodes.get(b.dataset.go) || model.root, { focus: !real }) }
      if (b.act) {
        if (note && !note.contains(b) && !b.classList.contains('cnv-bead') && !b.classList.contains('cnv-b') && !layer.contains(b)) { closeNote(); return }
        if (real && b.classList.contains('cnv-spot')) { const [x, y] = at(e); const s = signSpots.find(s => s.q >= 7 && Math.abs(s.x - x) < 22 && Math.abs(s.y - y) < 22); if (s) return toMark(s.to); const line = nearBead(e); if (line) return pick(nearBead.n, line) }
        return b.act(e)
      }
      return
    }
    if (e.target.closest('.cnv-note') || String(getSelection && getSelection()).length) return
    if (note) return closeNote()
    if (mark && cur.stage === 'words') { letGo(); return }
    touch(e)
  })
  box.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    byKeys = true
    const t = e.target, isB = t.closest && t.closest('button, a'), list = [...spots.children]
    const did = () => e.preventDefault()
    if (e.key === 'Enter' && t.dataset && t.dataset.go && t.tagName === 'A') { did(); return enter(model.nodes.get(t.dataset.go), { focus: true }) }
    if (e.key === 'Escape') { did(); return note ? closeNote(true) : back({ focus: true }) }
    if (note && note.contains(t)) return
    if (e.key === '+' || e.key === '=') { did(); return closer({ focus: true }) }
    if (e.key === '-' || e.key === 'Backspace') { did(); return back({ focus: true }) }
    if (isReading()) {
      const page = H * .85, by = { ArrowDown: 70, ArrowUp: -70, PageDown: page, PageUp: -page, Home: -1e9, End: 1e9 }[e.key] ?? (e.key === ' ' && !isB ? (e.shiftKey ? -page : page) : null)
      if (by != null) { did(); if (Math.abs(by) > 1e6) { scrollBy(by); wheel.last = performance.now(); wheel.scroll = .01 } else wheel.scroll += by; wake() }
      return
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (step && list.length) { did(); const i = list.indexOf(document.activeElement); list[(i + step + (i < 0 && step < 0 ? 1 : 0) + list.length) % list.length].focus({ preventScroll: true }) }
  })
  // Whoever goes through the words with the keyboard sees where they are.
  layer.addEventListener('focusin', (e) => {
    if (!byKeys || !isReading() || e.target.tagName === 'ARTICLE') return
    const r = e.target.getBoundingClientRect(), b = box.getBoundingClientRect()
    if (r.top < b.top + 20 || r.bottom > b.bottom - 20) { scrollBy(r.top - b.top - H * .3); ended() }
  })
  addEventListener('keydown', (e) => { if (e.key === 'Tab') byKeys = true }, true)
  for (const c of [cardsA, cardsB]) c.addEventListener('scroll', () => { placeCards(); wake() })
  box.addEventListener('scroll', () => { box.scrollTop = box.scrollLeft = 0 })

  // ---- one picture after another, only while something moves
  function wake() { busy = true; dirty = true; if (!frameId && W) frameId = requestAnimationFrame(frame) }
  function frame(t) {
    frameId = 0
    const dt = lastT && t - lastT < 200 ? t - lastT : 16; lastT = t
    let go = false
    if (tween) {
      if (!tween.t0) tween.t0 = t
      const u = clamp((t - tween.t0) / 420, 0, 1), f = u * u * (3 - 2 * u)
      for (const [o, a, b] of tween.list) { o.x = lerp(a.x, b.x, f); o.y = lerp(a.y, b.y, f); o.r = lerp(a.r, b.r, f) }
      if (u >= 1) tween = null
      go = true
    }
    if (fly) {
      if (!fly.t0) fly.t0 = t
      const u = clamp((t - fly.t0) / fly.ms, 0, 1), f = u < .5 ? 2 * u * u * (1 + (1 - u) * 0) : 1 - Math.pow(-2 * u + 2, 2) / 2
      if (fly.scroll) scrolls.set(fly.scroll.id, lerp(fly.scroll.y0, fly.scroll.y1, f))
      if (u >= 1) { cam = fly.to; const done = fly.done; fly = null; if (done) done(); else arrive() } else { cam = fly.at(f); if (cardsFor && !M.wide && cur.stage === 'words') placeCards() }
      go = true
    } else if (wheel.zoom) {
      const part = Math.abs(wheel.zoom) < .004 || less.matches ? wheel.zoom : wheel.zoom * (1 - Math.exp(-dt / 55))
      zoomAt(wheel.x, wheel.y, Math.exp(part)); wheel.zoom -= part; go = true
      if (!wheel.zoom) wheel.zoom = 0
    } else if (wheel.scroll && isReading()) {
      const part = Math.abs(wheel.scroll) < 1 || less.matches ? wheel.scroll : wheel.scroll * (1 - Math.exp(-dt / 60))
      if (!scrollBy(part)) wheel.scroll = 0; else wheel.scroll -= part
      go = true; if (!wheel.scroll) ended()
    } else if (glide) {
      const f = Math.exp(-dt / 330)
      if (glide.words) { const on = scrollBy(glide.v * dt); glide && (glide.v *= f); if (!on || !glide || Math.abs(glide.v) < .02) { glide = null; ended() } }
      else { pan(glide.vx * dt, glide.vy * dt); glide.vx *= f * .92; glide.vy *= f * .92; if (Math.hypot(glide.vx, glide.vy) < .03) { glide = null; settle() } }
      go = true
    } else if (cur.stage === 'free' && !resting && !fingers.size) {
      if (performance.now() - wheel.last > 240) settle(); else go = true
      if (fly) go = true
    }
    if (go || dirty) { look(); dirty = ease(dt); if (dirty) go = true } // while only the light sways, everything else stands still
    signSpots = []
    draw(t)
    placeLayer()
    if (lightA > .01 && !less.matches) go = true // they sway
    busy = go
    if (go && !frameId) frameId = requestAnimationFrame(frame)
    if (!go) lastT = 0
  }

  // ---- new information, another size, other letters
  function remember() { // where somebody is, in a way that holds when the words have changed
    if (!cur.node || !model || !M) return null
    if (!aim && !lit && lone() && cur.stage === 'free' && PW * discOf(cur.node).r * cam.k / M.w < .95) { // on the way back to the words of the only page
      wheel.zoom = 0; cam = camAt(cur.node, scrollOf(cur.node)); cur = { node: cur.node, stage: 'words', place: '' }; cur.place = placeNow()
    }
    const p = aim ? { place: aim.place, flying: true } : { place: cur.place, node: cur.node, stage: cur.stage }
    p.lone = lone()
    if (!aim && cur.stage === 'words' && (wheel.scroll || glide)) p.place = cur.place = placeNow() // still moving
    if (aim) { if (aim.p && aim.p.stage === 'words') { p.words = true; p.disc = { ...discOf(aim.p.node) } } return p }
    const n = cur.node, d = discOf(n), sx = PW * d.r * cam.k / M.w
    p.large = cur.stage === 'free' && sx > .95 && readingFree()
    if (cur.stage === 'words' || p.large) { // the block at the upper edge, and how far into it
      const m = marksOf(n), at = p.large ? ((cam.y - d.y) * cam.k - H / 2 - sheetAt(n, d.r * cam.k).top) / sx : scrollOf(n) - m.top
      let i = 0; while (i < m.keys.length - 1 && m.ys[i + 1] <= at) i++
      p.lineSeen = !!mark && lineInView(n, mark.line); p.key = m.keys[i]; p.i = i; p.into = at - m.ys[i]; p.exact = cur.place
      if (p.large) p.view = { x: (cam.x - d.x) * cam.k, y: (cam.y - d.y) * cam.k, r: d.r * cam.k, sx }
    }
    return p
  }
  function restore(p, changed) {
    if (!p) return flyTo('', { now: true })
    if (p.flying) {
      const n = model.root
      if (changed && p.words && p.lone !== lone() && model.nodes.has(split(p.place || n.id).node.id)) { // the same sheet, in a circle of another size
        const to = p.lone ? n : split(p.place).node, d = discOf(to), k = cam.k * p.disc.r / d.r
        cam = { x: d.x + (cam.x - p.disc.x) * cam.k / k, y: d.y + (cam.y - p.disc.y) * cam.k / k, k }
      }
      return flyTo(p.words && !p.place ? placeOf(n, 'words') : p.place)
    }
    let node = p.node && model.nodes.get(p.node.id), gone = false
    for (let n = p.node; !node && n; n = n.parent) { gone = true; node = model.nodes.get(n.id) }
    node = node || model.root
    if (gone) return flyTo(node === model.root ? '' : node.id)
    if (changed && lone() && p.key == null && !(lit && lit.has(node.id))) return flyTo('', { now: true })
    if (p.key != null && changed) { // the same words stay in the same place, also when others came in above them
      fly = null; setRoads(node, 'words'); slack = null; const m = marksOf(node)
      let best = -1
      m.keys.forEach((k, i) => { if (k === p.key && (best < 0 || Math.abs(i - p.i) < Math.abs(best - p.i))) best = i })
      if (best < 0) best = Math.min(p.i, m.keys.length - 1)
      if (p.large) {
        const d = discOf(node), k = p.view.r / d.r; scrolls.clear(); setRoads(null)
        const y = (H / 2 - p.view.y + sheetAt(node, p.view.r).top) / p.view.sx + m.ys[best] + p.into
        cam = { x: d.x + p.view.x / k, y: d.y + (p.view.y + Math.min(0, y) * p.view.sx) / k, k }
        if (y > 0) scrolls.set(node.id, y)
        cur = { node, stage: 'free', place: '' }; cur.place = placeNow(); return rest()
      }
      const want = m.ys[best] + p.into + m.top, y = best === 0 && p.into < 0 ? want : clamp(want, 0, m.most)
      if (y < 0 || y > m.most) slack = { id: node.id, y }
      cam = camAt(node, y); scrolls.clear(); scrolls.set(node.id, y); cur = { node, stage: 'words', place: '' }; cur.place = placeNow()
      const e = split(p.exact); if (e.stage === 'words' && e.node === node && (e.line != null || !/:\d+$/.test(p.exact)) && Math.abs(camFor(e).scroll - y) < 1) cur.place = p.exact
      return rest()
    }
    if (p.stage === 'around' && !kids(node)) return flyTo(node.id, { now: true })
    flyTo(p.place, { now: true, keep: true, back: true })
    // The line that somebody is at stays in view when there is less room than before, such as on a phone when its answers appear.
    if (cur.stage === 'words' && mark && p.key != null && p.lineSeen && !lineInView(cur.node, mark.line, true)) flyTo(cur.node.id + ':' + mark.line, { now: true, keep: true, back: true })
  }
  function resize(force) {
    const w = element.clientWidth ? box.clientWidth : 0, h = box.clientHeight, d = Math.min(3, window.devicePixelRatio || 1)
    if (!w || !h || (!force && !newLetters && w === W && h === H && d === dpr)) return
    const p = W ? remember() : null, first = !W, later = !W && aim ? aim : null
    W = w; H = h; dpr = d; canvas.width = Math.round(W * d); canvas.height = Math.round(H * d)
    measure(); colour()
    if (!model) return
    const open = note && mark ? { ...mark } : null, held = trail, marked = mark
    cardsFor = null; layerFor = null; views.clear(); layout(); layer.replaceChildren(); aim = null; fly = null; wheel.zoom = wheel.scroll = 0; glide = null
    if (first) { begin(); seenPlace = null; rest(); if (later) flyTo(later.place, later.o); if (lit) show(litList) }
    else { restore(p, false); trail = held; mark = marked; if (open) { const n = model.nodes.get(open.id), l = n && n.lines.find(l => l.number === open.line); if (l && !aim) pressLine(n, l) } }
    touchWay(); wake()
  }
  let litList = null
  function show(list) {
    if (!list || !list.length) { litList = null; lit = null; if (model && W) { look(); wake() } return }
    litList = list; lit = new Map()
    if (!model || !W) return
    for (const q of list) if (q && model.nodes.has(q.page)) { if (!lit.has(q.page)) lit.set(q.page, new Set()); lit.get(q.page).add(+q.line) }
    if (!lit.size) { lit = null; wake(); return }
    const nodes = [...lit.keys()].map(id => model.nodes.get(id))
    if (nodes.length === 1) {
      const n = nodes[0], m = marksOf(n), on = m.a.s.beads.filter(b => lit.get(n.id).has(b.line.number))
      if (on.length) {
        const y0 = Math.min(...on.map(b => b.head ? m.a.head.says0 : m.a.head.h + b.y)), y1 = Math.max(...on.map(b => b.head ? m.a.head.h : m.a.head.h + b.end))
        if (y1 - y0 < H - 40 * M.b) { // all of them can be read at once
          const place = on.length === 1 ? n.id + ':' + on[0].line.number : null
          if (place) return flyTo(place)
          const m2 = (setRoads(n, 'words'), marksOf(n)), s = clamp(y0 + m2.top - (H - (y1 - y0)) / 2, 0, m2.most)
          const was = { y: scrolls.get(n.id), cur }; scrolls.set(n.id, s); cur = { node: n, stage: 'words', place: '' }; const at = placeNow(); cur = was.cur; if (was.y == null) scrolls.delete(n.id); else scrolls.set(n.id, was.y)
          return flyTo(at)
        }
      }
      return flyTo(placeOf(n, lone() && !on.length ? 'words' : 'sheet'))
    }
    const ds = nodes.map(discOf), x0 = Math.min(...ds.map(d => d.x - d.r)), x1 = Math.max(...ds.map(d => d.x + d.r)), y0 = Math.min(...ds.map(d => d.y - d.r)), y1 = Math.max(...ds.map(d => d.y + d.r))
    let k = Math.min((W - 90 * M.b) / (x1 - x0), (H - 90 * M.b) / (y1 - y0))
    k = Math.max(k, .95)
    let top = nodes[0]
    while (nodes.some(n => !outer(top, n))) top = top.parent
    const v = [((x0 + x1) / 2 - top.x) / top.r, ((y0 + y1) / 2 - top.y) / top.r, k * top.r / Math.min(W, H)].map(v => +v.toPrecision(7))
    if (k <= 1.02) return flyTo('')
    flyTo(top.id + '@' + v.join(','))
  }

  function take(next) {
    if (W) colour()
    const p = model && W ? remember() : null, was = new Map(), c0 = { ...cam }
    if (model && W) for (const n of model.nodes.values()) was.set(n.id, { n: { x: n.x, y: n.y, r: n.r }, core: n.kids.length && n.core ? { ...n.core } : null })
    const open = note && mark ? { ...mark } : null, held = trail, marked = mark, old = marked && model.nodes.get(marked.id).lines.find(l => l.number === marked.line)
    model = understand(next)
    if (mark) { const n = model && model.nodes.get(mark.id), l = n && (n.lines.find(l => l.number === mark.line && (!old || l.text === old.text)) || n.lines.find(l => old && l.text === old.text)); mark = l ? { id: n.id, line: l.number } : null }
    const now = mark
    if (!model) { model = understand({ name: (next && next.name) || '', first: 'x', pages: [{ id: 'x', title: (next && next.name) || 'Nothing here yet', text: '', lines: [], links: [] }] }); model.none = true }
    if (!W) return
    cardsFor = null; layerFor = null; layer.replaceChildren(); tween = null
    layout()
    if (!p) { begin(); rest(); wake(); return }
    if (note) { note.remove(); note = null }
    const active = document.activeElement
    restore(p, true)
    trail = held.map(t => ({ ...t, node: model.nodes.get(t.node.id), place: t.place || (t.stage === 'words' ? placeOf(model.root, 'words') : '') })).filter(t => t.node && !(t.stage === 'free' && p.lone !== lone())); mark = now
    // The circles go to their new places, seen from where somebody is.
    if (!less.matches && !fly) {
      const list = [], put = (o, a) => {
        const b = { x: o.x, y: o.y, r: o.r }, f = { x: cam.x + (a.x - c0.x) * c0.k / cam.k, y: cam.y + (a.y - c0.y) * c0.k / cam.k, r: a.r * c0.k / cam.k }
        if (Math.hypot(f.x - b.x, f.y - b.y) * cam.k > .3 || Math.abs(f.r - b.r) * cam.k > .3) { list.push([o, f, b]) }
      }
      const calm = cur.node && cur.stage !== 'whole'
      for (const n of model.nodes.values()) { const a = was.get(n.id); if (!a || n === model.root || (calm && outer(n, cur.node))) continue; put(n, a.n); if (n.kids.length && a.core) put(n.core, a.core) }
      if (list.length) tween = { list, t0: 0 }
    }
    if (open) { const n = model.nodes.get(open.id), l = n && (n.lines.find(l => l.number === open.line && (!old || l.text === old.text)) || n.lines.find(l => old && l.text === old.text)); if (l) pressLine(n, l) }
    if (lit) { const l = litList; lit = new Map(); for (const q of l) if (model.nodes.has(q.page)) { if (!lit.has(q.page)) lit.set(q.page, new Set()); lit.get(q.page).add(+q.line) } }
    if (active && active !== document.body && !active.isConnected) box.focus({ preventScroll: true })
    wake()
  }

  colour(); take(project)
  new ResizeObserver(() => resize()).observe(box)
  resize()
  night.addEventListener('change', () => { colour(); if (cardsFor) { const { n, stage } = cardsFor; cardsFor = null; setRoads(n, stage); if (!aim) showOver() } wake() })
  if (document.fonts) document.fonts.addEventListener('loadingdone', () => { newLetters = true; resize(true) })

  return {
    go: (place) => { flyTo(place, { focus: false }); touchWay() },
    closer: () => closer(),
    back: () => back(),
    update: (next) => take(next),
    colour: (page) => tone(partOf(model.nodes.get(page) || model.root)),
    show: (list) => show(list),
    light: (on) => { lightOn = !!on; if (model && W && !aim && resting) showOver(); wake() },
  }
}
