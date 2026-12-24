// Changes a JSON file that somebody has written, and leaves everything else in it as it stands: order, spaces and line breaks.

/** Where each value stands in a text that is known to be JSON: { from, to, kids }. */
function read(text) {
  let at = 0
  const space = () => { while (/\s/.test(text[at] ?? '')) at++ }
  const string = () => { const from = at++; while (text[at] !== '"') at += text[at] === '\\' ? 2 : 1; at++; return { from, to: at } }
  const value = () => {
    space()
    const from = at, open = text[at]
    if (open === '"') return string()
    if (open !== '{' && open !== '[') { while (at < text.length && !/[\s,\]}]/.test(text[at])) at++; return { from, to: at } }
    const kids = []
    at++; space()
    while (!/[\]}]/.test(text[at])) {
      const begins = at
      let key = kids.length
      if (open === '{') { const k = string(); key = JSON.parse(text.slice(k.from, k.to)); space(); at++ }
      const its = value()
      kids.push({ key, begins, its })
      space()
      if (text[at] === ',') { at++; space() }
    }
    return { from, to: ++at, kids }
  }
  return value()
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)

/** The text of a JSON file after `next` has taken the place of what it holds. */
export function edit(text, next) {
  const nl = text.includes('\r\n') ? '\r\n' : '\n', pad = /\{ +"/.test(text) || !/\{"/.test(text) ? ' ' : ''
  const step = /\n([ \t]+)\S/.exec(text)?.[1] ?? '  ', edits = []
  const indentAt = at => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', at - 1) + 1))[0]
  const flat = v => Array.isArray(v) ? `[${v.map(flat).join(', ')}]`
    : isObject(v) ? (Object.keys(v).length ? `{${pad}${Object.entries(v).map(([k, one]) => `${JSON.stringify(k)}: ${flat(one)}`).join(', ')}${pad}}` : '{}') : JSON.stringify(v)
  /** New words in the way of the others: in one row if they are short, or if everything around them is. */
  const write = (v, indent, rows) => { const short = flat(v); return !rows || short.length + indent.length <= 100 ? short : JSON.stringify(v, null, step).replace(/\n/g, nl + indent) }

  /** Puts `more` after the last of what stays, or in the place of what goes. */
  function members(node, old, list, isList) {
    // `list` is what is to be there: [{ kid }] for what stays, and [{ key, value }] for what is new and comes last.
    const stay = new Set(list.filter(one => one.kid).map(one => one.kid)), more = list.filter(one => !one.kid), { kids } = node
    const rows = text.slice(node.from, node.to).includes('\n')
    const indent = kids.length ? indentAt(kids[0].begins) : indentAt(node.from) + step
    const words = one => (isList ? '' : JSON.stringify(one.key) + ': ') + write(one.value, indent, rows || !kids.length)
    if (!stay.size) {
      const own = kids.length ? rows : node.from === top.from
      const inner = more.map(words)
      edits.push({ from: node.from + 1, to: node.to - 1, text: !inner.length ? '' : own ? nl + inner.map(row => indent + row).join(',' + nl) + nl + indentAt(node.from) : (isList ? '' : pad) + inner.join(', ') + (isList ? '' : pad) })
      return
    }
    // What goes takes the comma along: the one after it, or, if nothing that stays comes after it, the one before.
    const last = kids.findLast(kid => stay.has(kid))
    kids.forEach((kid, i) => { if (!stay.has(kid) && i < kids.indexOf(last)) edits.push({ from: kid.begins, to: kids[i + 1].begins, text: '' }) })
    const added = more.map(one => ',' + (rows && kids.some((kid, i) => i && text.slice(kids[i - 1].its.to, kid.begins).includes('\n')) || (rows && kids.length === 1) ? nl + indent : ' ') + words(one)).join('')
    if (added || last !== kids.at(-1)) edits.push({ from: last.its.to, to: kids.at(-1).its.to, text: added })
  }

  function lay(node, old, now) {
    if (same(old, now)) return
    if (isObject(old) && isObject(now)) {
      const keys = Object.keys(now), list = [...node.kids.filter(kid => keys.includes(kid.key)).map(kid => ({ kid })), ...keys.filter(key => !Object.hasOwn(old, key)).map(key => ({ key, value: now[key] }))]
      if (list.some(one => !one.kid) || list.length < node.kids.length) members(node, old, list, false)
      if (list.some(one => one.kid)) for (const { kid } of list) if (kid) lay(kid.its, old[kid.key], now[kid.key])
    } else if (Array.isArray(old) && Array.isArray(now)) {
      // What is there as it was stays where it is, and what is left between is changed one by one.
      let from = 0
      while (from < old.length && from < now.length && same(old[from], now[from])) from++
      let back = 0
      while (back < old.length - from && back < now.length - from && same(old.at(-1 - back), now.at(-1 - back))) back++
      const pairs = Math.min(old.length, now.length) - from - back, fresh = now.slice(from + pairs, now.length - back)
      if (fresh.length && back) {
        const at = node.kids[from + pairs].begins, before = from + pairs ? text.slice(node.kids[from + pairs - 1].its.to, at).replace(/^\s*,/, '') || ' ' : text.slice(node.from + 1, at) || ' '
        edits.push({ from: at, to: at, text: fresh.map(one => write(one, indentAt(at), true) + ',' + before).join('') })
      } else if (old.length !== now.length) members(node, old, [...node.kids.filter((_, i) => i < from + pairs || i >= old.length - back).map(kid => ({ kid })), ...fresh.map(value => ({ value }))], true)
      if (now.length) for (let i = from; i < from + pairs; i++) lay(node.kids[i].its, old[i], now[i])
    } else edits.push({ from: node.from, to: node.to, text: write(now, indentAt(node.from), true) })
  }

  const top = read(text), old = JSON.parse(text)
  next = JSON.parse(JSON.stringify(next))
  lay(top, old, next)
  for (const one of edits.sort((a, b) => b.from - a.from || b.to - a.to)) text = text.slice(0, one.from) + one.text + text.slice(one.to)
  return text
}
