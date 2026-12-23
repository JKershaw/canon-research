// Making parts of the page out of text. Everything that comes from a page, a note or an answer stays text.
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), e = document.createElement(name || 'div'); if (cls.length) e.className = cls.join(' ')
  for (const [k, v] of Object.entries(props || {})) { if (v === undefined || v === null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') e.style.cssText = v; else if (k in e && !k.startsWith('aria') && k !== 'list' && k !== 'form') e[k] = v; else e.setAttribute(k, v === true ? '' : v) }
  e.append(...kids.flat(9).filter(k => k !== null && k !== undefined && k !== false)); return e
}
export function svg(size, inner, label) { const e = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) e.setAttribute(k, v); if (label) { e.setAttribute('role', 'img'); e.setAttribute('aria-label', label) } else e.setAttribute('aria-hidden', 'true'); for (const [n, a] of inner) { const c = document.createElementNS('http://www.w3.org/2000/svg', n); for (const k in a) c.setAttribute(k, a[k]); e.append(c) } return e }
const P = d => ['path', { d }]
export const icon = { back: () => svg(20, [P('M17 10H3M9 4l-6 6 6 6')]), close: () => svg(20, [P('M4 4l12 12M16 4L4 16')]), down: () => svg(16, [P('M4 7l6 6 6-6')]), up: () => svg(16, [P('M4 13l6-6 6 6')]), folder: () => svg(30, [P('M3 5.500h5l1.500 2H17v8H3z')]) }
export const LINK = /!?\[((?:[^[\]\\]|\\.|\[[^\]]*\])*)\]\(\s*<?([^)\s>]*)>?(?:\s+["'][^)]*)?\)/
export const plain = s => String(s || '').replace(new RegExp(LINK, 'g'), '$1').replace(/(\*\*|__)(\S[\s\S]*?\S|\S)\1/g, '$2').replace(/(^|[^\w*])\*(\S[^*]*?)\*(?!\w)/g, '$1$2').replace(/`/g, '').replace(/\s+/g, ' ').trim()
function inline(s) {
  const out = []; let buf = ''; const push = () => { if (buf) out.push(buf); buf = '' }
  for (let i = 0; i < s.length;) {
    const r = s.slice(i); let m
    if ((m = /^`([^`]+)`/.exec(r))) { push(); out.push(h('code', null, m[1])) }
    else if ((m = /^\*\*(\S[\s\S]*?)\*\*/.exec(r))) { push(); out.push(h('b', null, inline(m[1]))) }
    else if ((m = /^\*(\S[^*]*)\*/.exec(r)) && !/\w/.test(s[i - 1] || ' ')) { push(); out.push(h('i', null, inline(m[1]))) }
    else if ((m = LINK.exec(r)) && m.index === 0) { push(); out.push(/^https?:\/\//.test(m[2]) ? h('a', { href: m[2], target: '_blank', rel: 'noopener noreferrer' }, plain(m[1])) : h('span', null, inline(m[1]))) }
    else if ((m = /^https?:\/\/[^\s)<>"”]+[^\s)<>"”.,;:!?]/.exec(r))) { push(); out.push(h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0])) }
    else { buf += s[i++]; continue }
    i += m[0].length
  }
  push(); return out
}
export function markdown(text) {
  const rows = String(text || '').replace(/\r/g, '').split('\n'), box = h('div.text'), stack = [{ at: -1, e: box }]
  for (let i = 0; i < rows.length; i++) {
    const s = rows[i]; let m; if (!s.trim()) continue
    if ((m = /^\s*(```+|~~~+)/.exec(s))) { const c = []; for (i++; i < rows.length && !rows[i].trim().startsWith(m[1]); i++) c.push(rows[i]); stack.at(-1).e.append(h('span.code', null, c.join('\n'))); continue }
    if ((m = /^#{1,6}\s+(.*)$/.exec(s))) { stack.length = 1; box.append(h('h4', null, inline(m[1]))); continue }
    if (/^\s*\|/.test(s)) { const t = h('table'); stack.length = 1; for (; i < rows.length && /^\s*\|/.test(rows[i]); i++) if (!/^\s*\|?[\s:|-]+$/.test(rows[i])) t.append(h('tr', null, rows[i].trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => h('td', null, inline(c.trim()))))); i--; box.append(t); continue }
    if ((m = /^\s*>\s?(.*)$/.exec(s))) { stack.length = 1; const q = []; for (; i < rows.length && /^\s*>/.test(rows[i]); i++) q.push(rows[i].replace(/^\s*>\s?/, '')); i--; const b = h('blockquote'); b.append(...markdown(q.join('\n')).childNodes); box.append(b); continue }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(s))) {
      const at = m[1].length; while (stack.at(-1).at > at) stack.pop()
      if (stack.at(-1).at === at && (stack.at(-1).e.tagName === 'OL') !== /\d/.test(m[2])) stack.pop() // another kind of list
      if (stack.at(-1).at < at) { const l = h(/\d/.test(m[2]) ? 'ol' : 'ul'); if (/\d/.test(m[2])) l.start = parseInt(m[2]); (stack.at(-1).li || stack.at(-1).e).append(l); stack.push({ at, e: l }) }
      const li = h('li', null, inline(m[3])); stack.at(-1).e.append(li); stack.at(-1).li = li; continue
    }
    if (stack.length > 1 && /^\s/.test(s)) { stack.at(-1).li.append(' ', ...inline(s.trim())); continue }
    stack.length = 1; const p = [s.trim()]; while (rows[i + 1]?.trim() && !/^\s*(#|```|>|\||[-*+]\s|\d+[.)]\s)/.test(rows[i + 1])) p.push(rows[++i].trim()); box.append(h('p', null, inline(p.join(' '))))
  }
  return box
}
export const difference = lines => h('div.diff', null, (lines || []).map(d => h('p.' + d.is, null, d.words ? d.words.map(w => w.is === 'came' ? h('ins', null, w.text) : w.is === 'went' ? h('del', null, w.text) : w.text) : d.text)))
export const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
export const count = (n, one, many) => `${NUMBERS[n] || n} ${n === 1 ? one : many}`
export const list = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1)
export const money = n => typeof n === 'number' ? '$' + n.toFixed(2) : 'not known'
export function day(iso, now = new Date()) { const d = new Date(iso); if (isNaN(d)) return 'a while ago'; const s = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), n = Math.round((s(now) - s(d)) / 864e5); if (n <= 0) return 'today'; if (n === 1) return 'yesterday'; if (n < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' }); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }) }
export const Day = iso => { const d = day(iso); return d[0].toUpperCase() + d.slice(1) }
export const ago = iso => { const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)); return s < 5 ? 'just now' : s < 90 ? s + ' seconds' : s < 5400 ? Math.round(s / 60) + ' minutes' : Math.round(s / 3600) + ' hours' }
