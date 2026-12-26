// Small things that everything here uses. Whatever comes from a page, a note or an answer goes in as text.
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), e = document.createElement(name || 'div')
  if (cls.length) e.className = cls.join(' ')
  if (name === 'button') e.type = 'button'
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue
    if (k === 'on') for (const [n, f] of Object.entries(v)) e.addEventListener(n, f)
    else if (k === 'press') e.addEventListener('click', f => { f.preventDefault(); v(f.currentTarget) })
    else if (k === 'value' || k === 'checked') e[k] = v
    else if (k === 'style') e.style.cssText = v
    else e.setAttribute(k, v === true ? '' : v)
  }
  add(e, kids); return e
}
export const add = (e, kids) => { for (const k of [kids].flat(9)) if (k != null && k !== false && k !== '') e.append(k); return e }

export const plain = s => String(s ?? '').replace(/!?\[((?:[^[\]]|\[[^\]]*\])*)\]\([^)]*\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')
export const rich = s => String(s ?? '').replace(/!?\[((?:[^[\]]|\[[^\]]*\])*)\]\([^)]*\)/g, '$1').split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean)
  .map(p => /^\*\*[^*]+\*\*$/.test(p) ? h('b', p.slice(2, -2)) : /^`[^`]+`$/.test(p) ? h('code', p.slice(1, -1)) : document.createTextNode(p))
export const cut = (s, n) => { s = plain(s); if (s.length <= n) return s; const c = s.slice(0, n); return c.slice(0, Math.max(c.lastIndexOf(' '), n * .6)) + ' …' }

const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
export const count = n => NUM[n] || String(n)
export const upper = s => { s = String(s ?? ''); return s.charAt(0).toUpperCase() + s.slice(1) }
export const many = (n, one, more = one + 's') => `${count(n)} ${n === 1 ? one : more}`
/** How many of some lines are true, and then in words how many aren't and about how many nobody could tell: "1 of 4 lines are true, 3 aren't". */
export const tally = ({ all, good, not = 0, cant = 0 }, of = '') => [`${good} of ${of}${all} lines are true`, not && `${not} ${not === 1 ? 'isn’t' : 'aren’t'}`, cant && `nobody could tell about ${cant}`].filter(Boolean).join(', ')
export const dollars = n => n == null ? 'not known' : '$' + (n >= 100 || Number.isInteger(n) ? Math.round(n) : Number(n).toFixed(2))
export const minutes = n => n == null ? 'not known' : n < 1 ? 'less than a minute' : n < 91 ? `${Math.round(n)} ${Math.round(n) === 1 ? 'minute' : 'minutes'}` : `${+(n / 60).toFixed(1)} hours`

const start = d => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export function day(iso) {
  const d = new Date(iso); if (!iso || isNaN(d)) return ''
  const n = Math.round((start(new Date()) - start(d)) / 864e5)
  if (n === 0) return 'today'; if (n === 1) return 'yesterday'
  if (n > 1 && n < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
}
export const clock = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export const on = iso => { const d = day(iso); return /^(today|yesterday|)$/.test(d) ? d : 'on ' + d }
export function span(ms) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} ${s === 1 ? 'second' : 'seconds'}` : s < 5400 ? `${Math.floor(s / 60)} min` : `${(s / 3600).toFixed(1)} hours` }

/* ---------- what is different ---------- */
function common(a, b) { // pairs of positions that are the same, in order
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++
  const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e), out = []
  for (let i = 0; i < s; i++) out.push([i, i])
  if (A.length * B.length < 4e6) {
    const L = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1))
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
    for (let i = 0, j = 0; i < A.length && j < B.length;) if (A[i] === B[j]) out.push([s + i++, s + j++]); else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++
  }
  for (let i = e; i > 0; i--) out.push([a.length - i, b.length - i])
  return out
}
export function hunks(was, is) { // [{ at, end, lines }]: which rows of `was` become which others
  const a = was.split('\n'), b = is.split('\n'), out = []; let i = 0, j = 0
  for (const [x, y] of [...common(a, b), [a.length, b.length]]) { if (x > i || y > j) out.push({ at: i, end: x, old: a.slice(i, x), lines: b.slice(j, y) }); i = x + 1; j = y + 1 }
  return out
}
export function changed(was, is) { // [{ was, is, row }], line by line
  return hunks(was, is).flatMap(k => {
    const o = k.old.map((s, n) => [s, n]).filter(x => x[0].trim()), n = k.lines.filter(s => s.trim())
    return Array.from({ length: Math.max(o.length, n.length) }, (_, i) => ({ was: o[i]?.[0], is: n[i], row: o[i] ? k.at + o[i][1] + 1 : null }))
  })
}
export function merge(base, mine, theirs) { // both together, or null if they touch the same lines
  const a = hunks(base, mine), b = hunks(base, theirs)
  for (const x of a) for (const y of b) if (x.at <= y.end && y.at <= x.end) return null
  const rows = base.split('\n')
  for (const k of [...a, ...b].sort((x, y) => y.at - x.at)) rows.splice(k.at, k.end - k.at, ...k.lines)
  return rows.join('\n')
}
export function difference({ was, is }) { // one line, as it was and as it is, with the words that changed
  const box = h('div.diff')
  if (was != null && is != null) {
    const a = was.split(/(\s+)/), b = is.split(/(\s+)/), c = common(a, b), A = new Set(c.map(x => x[0])), B = new Set(c.map(x => x[1]))
    const words = (l, s, tag) => { const out = []; let run = ''; l.forEach((w, i) => { if (s.has(i)) { if (run) out.push(h(tag, run)); run = ''; out.push(w) } else run += w }); if (run) out.push(h(tag, run)); return out }
    return add(box, [h('p.was', h('small', 'Was'), h('span', words(a, A, 'del'))), h('p.is', h('small', 'Is'), h('span', words(b, B, 'ins')))])
  }
  return add(box, was != null ? h('p.was', h('small', 'Gone'), h('span', h('del', was))) : h('p.is', h('small', 'New'), h('span', h('ins', is ?? ''))))
}
export async function sha(text) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')
}
export const safe = a => { try { const u = new URL(a, location.href); return /^https?:$/.test(u.protocol) ? u.href : null } catch { return null } }

/** An address on this computer as this browser reaches it. With WebContainers that is the window's own address, with the other number between its two dashes. */
export const reach = a => {
  const to = safe(a), here = /^(.*--)\d+(--.*)$/.exec(location.host); if (!to || !here) return to
  const u = new URL(to); return `${location.protocol}//${here[1]}${u.port}${here[2]}${u.pathname}${u.search}${u.hash}`
}
