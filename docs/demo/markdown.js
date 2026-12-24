// Reads a page: its Markdown becomes blocks with the rows that they begin on, for the plain view.
// The picture has a reader of its own, because either of the two can be replaced without the other.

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

// A page becomes blocks { kind, words, row, depth, mark }, in the order they are read. Rows count from 1.
export function blocksOf(text) {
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

/** The page that a link leads to, or null if it leads out of the description. */
export const resolve = (from, href) => {
  const clean = href.replace(/[#?].*$/, '')
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null
  const at = clean.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const p of clean.split('/')) { if (p === '..') at.pop(); else if (p && p !== '.') at.push(p) }
  try { return decodeURIComponent(at.join('/')) } catch { return at.join('/') }
}
