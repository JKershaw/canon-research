// Text for a terminal.
const pad = n => String(n).padStart(2, '0')
/** Words from a page or a worker can't move the cursor or change the colours here. */
export const clean = text => String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
export const money = n => n == null ? 'not known' : n > 0 && n < 0.01 ? 'less than $0.01' : `$${n.toFixed(2)}`
export const paid = n => n == null ? 'the cost isn\'t known' : `${money(n)}, as the worker reports`
export const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`
export const list = all => all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
export const stamp = (iso, seconds = true) => { const d = new Date(iso); return isNaN(d) ? 'not known' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? ':' + pad(d.getSeconds()) : ''}` }
export const minutes = m => m >= 120 ? `${Math.round(m / 6) / 10} hours` : m < 1 ? `${Math.max(1, Math.round(m * 60))} s` : `${Math.round(m)} min`
export const since = (from, to = Date.now()) => minutes(Math.max(0, (new Date(to) - new Date(from)) / 60000))
/** A line of a page without its Markdown, for reading. */
export const plain = text => clean(text).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\s*\n\s*/g, ' ')
export const indent = (text, by = '  ') => clean(text).split('\n').map(row => row ? by + row : row).join('\n')
export const quote = word => /^[\w./:@-]+$/.test(word) ? word : `'${String(word).replaceAll("'", `'\\''`)}'`
export const table = rows => { const wide = []; for (const row of rows) row.forEach((cell, at) => { wide[at] = Math.max(wide[at] ?? 0, cell.length) }); return rows.map(row => '  ' + row.map((cell, at) => at === row.length - 1 ? cell : cell.padEnd(wide[at])).join('  ').trimEnd()) }
/** Old and new words, one below the other. */
export const difference = ({ was, is, old, new: next }) => {
  const [a, b] = [(was ?? old) || null, (is ?? next) || null]
  return [a !== null && clean(a).split('\n').map(row => `- ${row}`).join('\n'), b !== null && clean(b).split('\n').map(row => `+ ${row}`).join('\n')].filter(Boolean).join('\n')
}
export const STATES = { never_built: 'never built', changed: 'changed since it was built', perhaps_changed: 'perhaps changed', not_true: 'something isn\'t true', not_checked: 'built and not checked', to_look_at: 'something to look at yourself', done: 'done', unknown: 'not known what was built' }
/** How long a piece of work has been going on, or that it hasn't begun. */
export const going = job => job.state === 'waiting' || !job.started ? 'waiting' : since(job.started)
const KINDS = { build: 'building', check: 'trying', read: 'reading the pages', sort: 'going through what came of it', say: 'reading what was said', light: 'asking others', explain: 'explaining' }
/** Which Harbour dispatch a job is linked to, the IDs that were refused, and how its Stop stands. Empty for any other job. */
export const harbourText = job => !job?.harbour ? '' : [job.harbour.dispatch_id ? `linked to Harbour dispatch ${job.harbour.dispatch_id}` : 'Harbour, not linked to a dispatch yet', job.harbour.refused?.length ? `refused: ${job.harbour.refused.join(', ')}` : '', job.harbour.stop === 'asked' ? 'Stop was asked for, and Harbour hasn\'t confirmed it yet' : job.harbour.stop === 'confirmed' ? `Harbour has confirmed Stop${job.harbour.confirmed ? ` (${job.harbour.confirmed})` : ''}` : ''].filter(Boolean).join('; ')
export const doing = (job, name = one => one) => `${job.kind === 'build' && job.from != null ? 'changing' : KINDS[job.kind] ?? job.kind}${job.part ? ' ' + name(job.part) : ''}`
export const ENDED = { waiting: 'waiting', running: 'going on', done: 'done', failed: 'failed', stopped: 'stopped', cut_off: 'cut off', asking: 'waiting for you' }
