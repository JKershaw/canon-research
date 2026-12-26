// `canon review` and `canon compare`: they only show what Asking and doing answers to `review` and `compare`.
// The text, the JSON and the page are all made from that one object, so that they agree number for number
// with each other and with the window. Nothing here makes a snapshot of its own.
import fs from 'node:fs'
import path from 'node:path'
import { Refusal } from './project.js'
import { allow } from './readonly.js'
import { clean, money, plain, stamp } from './show.js'

/** The lists of a snapshot, in the order in which the page counts them. */
export const LISTS = ['works', 'fails', 'conflicting', 'unclear', 'untried', 'stale']
const WORDS = { works: 'works', fails: 'fails', conflicting: 'conflicting', unclear: 'nobody could tell', untried: 'not tried', stale: 'stale, to be tried again' }
const COUNTED = { works: 'work', fails: 'fail', conflicting: 'conflict', unclear: 'nobody could tell', untried: 'not tried', stale: 'stale' }
const TITLES = { works: 'Work', fails: 'Fail', conflicting: 'Conflicting: the evidence disagrees', unclear: 'Nobody could tell', untried: 'Not tried', stale: 'Stale, to be tried again' }
const ANSWERS = { yes: 'yes, it is so', no: 'no, it isn\'t so', unclear: 'nobody could tell', accepted: 'accepted by the owner' }
const NR = 'not recorded'
const NO_EVIDENCE = 'It wasn\'t tried, so there is no evidence.'

const listOf = (review, ref) => LISTS.find(one => (review[one] ?? []).some(line => line.ref === ref))
const lineOf = (review, ref) => { const list = listOf(review, ref); return list ? { ...review[list].find(line => line.ref === ref), list } : null }
const short = id => (id ? String(id).slice(0, 12) : null)
const revisionText = s => s.revision ? `${short(s.revision)}${s.dirty ? ', with not committed changes' : ''}` : 'not in git'
const spendText = review => [`The workers reported ${money(review.spend?.reported ?? 0)}.`, review.spend?.limit === 'none' || review.spend?.left == null ? 'There is no budget.' : `${money(review.spend.left)} may still be spent, as \`canon budget\` says.`, 'Neither is an amount charged to anyone.']
const total = (t, list) => t?.[list] ?? 0
/** The lines with an observation whose revision is null, as the Keeper counts them for what isn't known, each with its list. */
const unrecordedOf = review => LISTS.flatMap(list => (review[list] ?? []).filter(line => (line.observations ?? []).some(o => o.revision === null)).map(line => ({ line, list })))
/** The Keeper's sentence about them: its number becomes the link to their list. */
const UNRECORDED = /^(One line|\d+ lines)( (?:has|have) evidence whose revision wasn't recorded\.)$/
/** What a decision recommends, then the sorter's reason in its own words as a sentence of its own, with one full stop at its end. */
const recommends = one => one.recommended ? `Recommended: ${one.recommended}.` : 'There is no recommendation.'
const reasonOf = one => { const said = one.reason == null ? '' : plain(one.reason).trim().replace(/[.\s]+$/, ''); return said ? `The sorter's reason: ${said}.` : null }

/** What `canon review` prints: the top of the page, as text. */
export function text(review) {
  const s = review.snapshot ?? {}, t = review.totals ?? {}, out = []
  out.push(`${clean(review.project?.name ?? 'This project')}, revision ${revisionText(s)}`)
  out.push(`Snapshot ${short(s.id) ?? NR}, taken ${s.taken ? stamp(s.taken) : 'at a time not recorded'} by Canon ${s.app ?? '(version not known)'}. It is only a snapshot, and doesn't change by itself.`, '')
  out.push(`${t.lines ?? 0} lines: ${LISTS.map(list => `${total(t, list)} ${COUNTED[list]}`).join(', ')}.`)
  out.push('', review.gaps?.length ? 'Gaps:' : 'Gaps: none.')
  for (const ref of review.gaps ?? []) { const line = lineOf(review, ref); out.push(`  ${ref}  ${line ? WORDS[line.list] : 'not in the lists'}${line?.firm ? ', firm' : ''}: ${line ? plain(line.text) : ''}`) }
  out.push('', review.decisions?.length ? 'Yours to decide:' : 'Yours to decide: nothing.')
  for (const one of review.decisions ?? []) {
    out.push(`  ${one.number}. ${plain(one.question)}`, ...(one.options ?? []).map(option => `     ${option.letter}) ${plain(option.text)}${one.recommended === option.letter ? ' (recommended)' : ''}`))
    out.push(`     ${[recommends(one), reasonOf(one)].filter(Boolean).join(' ')}`)
    if (one.continues) out.push(`     Without an answer, this can go on: ${plain(one.continues)}`)
    if (one.about?.length) out.push(`     About ${one.about.join(', ')}.`)
  }
  out.push('', review.working?.length ? 'Going on when it was taken:' : 'Nothing was going on when it was taken.')
  for (const job of review.working ?? []) out.push(`  ${job.number}  ${job.kind}${job.part ? ' ' + job.part : ''}${job.started ? `, since ${stamp(job.started)}` : ', waiting'}${job.dispatch ? `, Harbour dispatch ${job.dispatch}` : ''}`)
  out.push('', 'Spent:', ...spendText(review).map(row => `  ${row}`))
  out.push('', 'Not known:', ...(review.unknown ?? []).map(row => `  ${plain(row)}`))
  return out.join('\n')
}

// ---- pages

const esc = value => clean(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const anchor = ref => 'line-' + String(ref).replace(/[^\w-]/g, c => '_' + c.codePointAt(0).toString(16))
const or = value => (value == null || value === '' ? `<i>${NR}</i>` : esc(value))
/** The object as it is, in a script that a browser doesn't run. */
const embedded = (id, object) => `<script type="application/json" id="${id}">${JSON.stringify(object).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}</script>`

const STYLE = `
:root { --bg: #fbfaf7; --fg: #1d1c1a; --soft: #5d5a54; --line: #dcd8cf; --card: #ffffff; --fail: #a1261b; --ok: #2c6b2f; --wait: #7a5a00; --link: #1f4f9c; color-scheme: light dark }
@media (prefers-color-scheme: dark) { :root { --bg: #171614; --fg: #ecebe7; --soft: #a9a59c; --line: #3a3833; --card: #211f1c; --fail: #f08a7e; --ok: #8fd18f; --wait: #e8c260; --link: #9cc0ff } }
* { box-sizing: border-box }
html, body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; overflow-x: hidden }
main { max-width: 52rem; margin: 0 auto; padding: 16px }
h1 { font-size: 1.5rem; margin: .5rem 0 } h2 { font-size: 1.15rem; margin: 1.5rem 0 .5rem } h3 { font-size: 1rem; margin: 1rem 0 .25rem }
p, li, dd, dt, code, h1, h2, h3, summary { overflow-wrap: anywhere; word-break: break-word }
a { color: var(--link) }
.meta, .who, .page, .note, .soft { color: var(--soft) }
.note { border-left: 3px solid var(--line); padding-left: .75rem }
.counts { display: flex; flex-wrap: wrap; gap: .5rem; list-style: none; padding: 0 }
.counts a { display: block; padding: .5rem .75rem; border: 1px solid var(--line); border-radius: 6px; background: var(--card); text-decoration: none }
.counts .n { font-weight: 700; font-size: 1.2rem }
ul.lines, ul.obs { list-style: none; padding: 0 } .line, .card { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: .5rem .75rem; margin: .5rem 0 }
.line p, .card p { margin: .25rem 0 } .state, .firm { font-weight: 600 }
.fails .state, .removed .state { color: var(--fail) } .works .state, .added .state { color: var(--ok) } .unclear .state, .stale .state, .conflicting .state, .edited .state { color: var(--wait) }
.obs li { border-top: 1px solid var(--line); padding: .25rem 0 } .obs .old { opacity: .8 }
dl { display: grid; grid-template-columns: minmax(6rem, max-content) minmax(0, 1fr); gap: 0 .75rem; margin: .25rem 0 } dt { color: var(--soft) } dd { margin: 0 }
.sides { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: .5rem }
.line:target, .card:target { outline: 2px solid var(--link) }
details { margin: .5rem 0 } summary { cursor: pointer; font-weight: 600 }
`

/** Opens the list that the address names, after `#`, and writes the one that somebody opens into the address. */
const SCRIPT = `
(function () {
  function show() {
    var id = decodeURIComponent(location.hash.slice(1)); if (!id) return;
    var at = document.getElementById(id); if (!at) return;
    if (at.hasAttribute('data-all')) at.querySelectorAll('details').forEach(function (one) { one.open = true });
    for (var up = at; up; up = up.parentElement) if (up.tagName === 'DETAILS') up.open = true;
    at.scrollIntoView();
  }
  document.querySelectorAll('details[id]').forEach(function (one) {
    one.addEventListener('toggle', function () {
      if (!one.open) return;
      var at = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (!at || (at !== one && !one.contains(at) && !at.contains(one))) history.replaceState(null, '', '#' + one.id);
    });
  });
  // A link to what the address names already opens it again, also when it was closed since.
  document.addEventListener('click', function (event) {
    var a = event.target.closest && event.target.closest('a[href^="#"]');
    if (a && a.getAttribute('href') === location.hash) setTimeout(show);
  });
  window.addEventListener('hashchange', show); show();
})();
`
const html = (title, body, data) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
${data}
<script>${SCRIPT}</script>
</body>
</html>
`

function observation(o) {
  const superseded = o.superseded ? `superseded${o.superseded.by ? ` by ${esc(o.superseded.by)}` : ''}` : 'not superseded'
  return `<li class="${o.superseded ? 'old' : ''}"><p><b>${esc(ANSWERS[o.answer] ?? o.answer ?? NR)}</b>, ${superseded}</p><dl>`
    + `<dt>Who</dt><dd>${or(o.by === 'person' ? 'the owner' : o.by)}</dd><dt>Where from</dt><dd>${or(o.source)}</dd>`
    + `<dt>Revision</dt><dd>${o.revision ? `${esc(short(o.revision))}${o.dirty ? ', with not committed changes' : ''}` : or(null)}</dd>`
    + `<dt>When</dt><dd>${o.when ? esc(stamp(o.when)) : or(null)}</dd><dt>Why it counts</dt><dd>${or(o.basis)}</dd><dt>What was seen</dt><dd>${o.saw ? esc(plain(o.saw)) : or(null)}</dd></dl></li>`
}
// `at` is the line's own place; a line that is shown in a second list gets one of its own there, so that no id is there twice.
function lineHtml(line, list, at = anchor(line.ref)) {
  const obs = line.observations ?? []
  return `<li id="${at}" class="line ${list}"><p class="head"><a href="#${at}"><code>${esc(line.ref)}</code></a> <span class="state">${esc(WORDS[list])}</span>${line.firm ? ' <span class="firm">firm</span>' : ''}</p>`
    + `<p>${esc(plain(line.text))}</p><p class="page">${esc(line.page)}, line <a href="#${at}">${line.number}</a></p>`
    + (obs.length ? `${line.why ? `<p class="who">${esc(plain(line.why))}</p>` : ''}<ul class="obs">${obs.map(observation).join('')}</ul>` : `<p class="who">${esc(NO_EVIDENCE)}</p>`)
    + '</li>'
}

/** The snapshot as one HTML file that needs nothing else. */
export function page(review) {
  const s = review.snapshot ?? {}, t = review.totals ?? {}, unrecorded = unrecordedOf(review)
  const link = ref => `<a href="#${anchor(ref)}">${esc(ref)}</a>`
  const count = list => `<li><a href="#${list}"><span class="n">${total(t, list)}</span> ${COUNTED[list]}</a></li>`
  const gaps = (review.gaps ?? []).map(ref => { const line = lineOf(review, ref); return `<li>${link(ref)}: ${line ? `${esc(WORDS[line.list])}${line.firm ? ', firm' : ''}. ${esc(plain(line.text))}` : 'not in the lists'}</li>` })
  const decisions = (review.decisions ?? []).map(one => `<li id="decision-${one.number}" class="card"><p><b>${one.number}. ${esc(plain(one.question))}</b></p>`
    + `<ul>${(one.options ?? []).map(option => `<li>${esc(option.letter)}) ${esc(plain(option.text))}${one.recommended === option.letter ? ' <b>(recommended)</b>' : ''}</li>`).join('')}</ul>`
    + `<p>${one.recommended ? `Recommended: <b>${esc(one.recommended)}</b>.` : 'There is no recommendation.'}${reasonOf(one) ? ` ${esc(reasonOf(one))}` : ''}</p>`
    + `<p>${one.continues ? `Without an answer, this can go on: ${esc(plain(one.continues))}` : 'It isn\'t said what can go on without an answer.'}</p>`
    + `<p class="soft">${one.about?.length ? `About ${one.about.map(link).join(', ')}.` : 'It isn\'t said which lines it is about.'}</p></li>`)
  const body = `<h1>${esc(review.project?.name ?? 'Review')}</h1>
<p class="meta">Revision ${esc(revisionText(s))}. Snapshot <code>${esc(short(s.id) ?? NR)}</code>, taken ${s.taken ? esc(stamp(s.taken)) : 'at a time not recorded'} by Canon ${esc(s.app ?? '(version not known)')}.</p>
<p class="note">This is only a snapshot: it doesn't change by itself, and shows no work as going on that wasn't going on when it was taken.</p>
<h2>Lines</h2>
<p><a href="#lines">${t.lines ?? 0} lines in all</a>.</p>
<ul class="counts">${LISTS.map(count).join('')}</ul>
<h2>Gaps</h2>
${gaps.length ? `<ol>${gaps.join('')}</ol>` : '<p>None.</p>'}
<h2>Yours to decide</h2>
${decisions.length ? `<ul class="lines">${decisions.join('')}</ul>` : '<p>Nothing.</p>'}
<h2>Going on when it was taken</h2>
${review.working?.length ? `<ul>${review.working.map(job => `<li>${job.number}: ${esc(job.kind)}${job.part ? ' ' + esc(job.part) : ''}${job.started ? `, since ${esc(stamp(job.started))}` : ', waiting'}${job.dispatch ? `, Harbour dispatch ${esc(job.dispatch)}` : ''}</li>`).join('')}</ul>` : '<p>Nothing was going on.</p>'}
<p class="note">Whatever is going on now isn't shown here.</p>
<h2>Spent</h2>
<p>${spendText(review).map(esc).join(' ')}</p>
<h2>Not known</h2>
<ul>${(review.unknown ?? []).map(row => { const said = plain(row), m = said.match(UNRECORDED); return `<li>${m ? `<a href="#unrecorded">${esc(m[1])}</a>${esc(m[2])}` : esc(said)}</li>` }).join('')}</ul>
<section id="lines" data-all>
<h2>The lines behind the numbers</h2>
${LISTS.map(list => `<details id="${list}"><summary>${esc(TITLES[list])}: <a href="#${list}">${total(t, list)}</a></summary>${review[list]?.length ? `<ul class="lines">${review[list].map(line => lineHtml(line, list)).join('')}</ul>` : '<p>None.</p>'}</details>`).join('\n')}
</section>
<details id="unrecorded"><summary>Evidence whose revision wasn't recorded: <a href="#unrecorded">${unrecorded.length}</a></summary>${unrecorded.length ? `<ul class="lines">${unrecorded.map(({ line, list }) => lineHtml(line, list, 'unrecorded-' + anchor(line.ref))).join('')}</ul>` : '<p>None.</p>'}</details>`
  return html(`Review of ${esc(review.project?.name ?? 'a project')}`, body, embedded('canon-review', review))
}

// ---- two versions side by side

const CHANGES = ['added', 'removed', 'edited', 'unchanged']
const CHANGED = { added: 'added', removed: 'removed', edited: 'edited', unchanged: 'unchanged' }
const KINDS = { agreed: 'Agreed: the last commit', proposed: 'Proposed: the folder as it is now', revision: 'A revision', snapshot: 'A saved snapshot' }
const STATE_WORDS = { works: 'works', fails: 'fails', conflicting: 'conflicting', unclear: 'nobody could tell', untried: 'not tried', stale: 'stale' }
const NOT_BUILT = 'It is a proposal without a build, so nothing can be known about how it behaves.'
const sideRows = (about = {}) => [KINDS[about.kind] ?? about.kind ?? NR, `revision ${about.revision ? `${short(about.revision)}${about.dirty ? ', with not committed changes' : ''}` : 'none'}`, `snapshot ${short(about.snapshot) ?? 'none'}`]
const sideSays = (about = {}) => [about.label ? plain(about.label) : null, about.built === false && !/not built/i.test(about.label ?? '') ? NOT_BUILT : null].filter(Boolean)
const changeWords = row => row.change === 'added' ? `Added: “${plain(row.is)}”` : row.change === 'removed' ? `Removed: “${plain(row.was)}”` : row.change === 'edited' ? `Edited: it said “${plain(row.was)}”, and now says “${plain(row.is)}”` : `Unchanged: “${plain(row.is)}”`

/** The comparison as a FILE side: what `canon review --json` wrote, or the snapshot in a page of `canon review --page`. */
export function sideOf(given) {
  if (given === undefined || ['agreed', 'proposed'].includes(given)) return given
  const file = path.resolve(given.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'))
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return given
  const words = fs.readFileSync(file, 'utf8')
  const inside = /<script type="application\/json" id="canon-review">([\s\S]*?)<\/script>/.exec(words)?.[1]
  let object = null
  try { object = JSON.parse(inside ?? words) } catch {}
  if (!object?.snapshot || !Array.isArray(object.works)) throw new Refusal('bad_input', `${file} isn't a snapshot that \`canon review --json\` wrote.`, 'Name such a file, or agreed, proposed or a git revision.')
  return object
}

/** What `canon compare` prints. Of the lines that changed, only the first few, because the page has all of them. */
const SHOWN = 12
/** The number of lines in a sentence of what isn't known, which becomes the link to their list. */
const LINES = /\b(?:one line|\d+ lines)\b/i
export function compareText(c) {
  const n = c.counts ?? {}, out = []
  for (const [name, about] of [['From', c.from], ['To', c.to]]) out.push(`${name}: ${sideRows(about).join(', ')}.`, ...sideSays(about).map(row => `  ${row}`))
  out.push('', `Lines: ${CHANGES.map(one => `${n[one] ?? 0} ${CHANGED[one]}`).join(', ')}.`)
  const changed = (c.pages ?? []).flatMap(p => (p.lines ?? []).filter(row => row.change !== 'unchanged').map(row => `  ${p.page}${row.ref ? ` (${row.ref})` : ''}  ${changeWords(row)}`))
  out.push(...changed.slice(0, SHOWN), ...(changed.length > SHOWN ? [`  And ${changed.length - SHOWN} more. \`--page FILE\` shows all of them.`] : []))
  out.push('', c.behaviour?.length ? 'Behaves differently:' : 'Behaves differently: nothing.', ...(c.behaviour ?? []).map(one => `  ${one.ref}  ${plain(one.says)}`))
  out.push('', c.evidence?.length ? 'Known differently:' : 'Known differently: nothing.', ...(c.evidence ?? []).map(one => `  ${one.ref}  ${plain(one.says)}`))
  out.push('', c.disagreements?.length ? 'Disagreements:' : 'Disagreements: none.', ...(c.disagreements ?? []).map(one => `  ${one.ref}  ${plain(one.says)} ${plain(one.text)}`))
  out.push('', c.unknowns?.length ? 'Not known:' : 'Not known: nothing.', ...(c.unknowns ?? []).map(row => `  ${plain(row)}`))
  return out.join('\n')
}

/** The comparison as one HTML file that needs nothing else, in the same way as the review's page. */
export function comparePage(c) {
  const n = c.counts ?? {}
  const rows = CHANGES.map(one => [one, (c.pages ?? []).flatMap(p => (p.lines ?? []).filter(row => row.change === one).map(row => ({ ...row, page: p.page })))])
  const at = (list, i) => `${list}-${i + 1}`
  const side = (name, about) => `<div class="card"><h3>${name}</h3><p>${sideRows(about).map(esc).join(', ')}.</p>${sideSays(about).map(row => `<p${about?.built === false ? ' class="state"' : ''}>${esc(row)}</p>`).join('')}</div>`
  // Each row of what isn't known, with the refs of its lines from `unknownLines`, row for row, and an id of its own for their list.
  const unknowns = (c.unknowns ?? []).map((row, i) => ({ said: plain(row), id: `unknown-${i + 1}`, lines: c.unknownLines?.[i] ?? [] }))
  const refs = (id, title, list, words) => `<details id="${id}"><summary>${title}: <a href="#${id}">${list.length}</a></summary>${list.length ? `<ul class="lines">${list.map(words).join('')}</ul>` : '<p>None.</p>'}</details>`
  const body = `<h1>Two versions side by side</h1>
<p class="note">Neither side is replaced. This page doesn't change by itself.</p>
<div class="sides">${side('From', c.from)}${side('To', c.to)}</div>
<h2>Lines</h2>
<ul class="counts">${CHANGES.map(one => `<li><a href="#${one}"><span class="n">${n[one] ?? 0}</span> ${CHANGED[one]}</a></li>`).join('')}<li><a href="#behaviour"><span class="n">${c.behaviour?.length ?? 0}</span> behave differently</a></li><li><a href="#evidence"><span class="n">${c.evidence?.length ?? 0}</span> known differently</a></li><li><a href="#disagreements"><span class="n">${c.disagreements?.length ?? 0}</span> disagreements</a></li></ul>
<section id="changes" data-all>
${rows.map(([one, list]) => refs(one, `${CHANGED[one][0].toUpperCase()}${CHANGED[one].slice(1)}`, list, (row, i) => `<li id="${at(one, i)}" class="line ${one}"><p><span class="state">${esc(CHANGED[one])}</span>${row.ref ? ` <code>${esc(row.ref)}</code>` : ''} <span class="page">${esc(row.page)}</span></p><p>${esc(changeWords(row))}</p></li>`)).join('\n')}
${refs('behaviour', 'Behaves differently', c.behaviour ?? [], one => `<li class="line"><p><code>${esc(one.ref)}</code> was <span class="state">${esc(STATE_WORDS[one.was] ?? one.was)}</span>, is <span class="state">${esc(STATE_WORDS[one.is] ?? one.is)}</span></p><p>${esc(plain(one.says))}</p></li>`)}
${refs('evidence', 'Known differently', c.evidence ?? [], one => `<li class="line"><p><code>${esc(one.ref)}</code></p><p>${esc(plain(one.says))}</p>${one.added?.length ? `<p>Only on the side it goes to:</p><ul class="obs">${one.added.map(observation).join('')}</ul>` : ''}${one.removed?.length ? `<p>Only on the side it comes from:</p><ul class="obs">${one.removed.map(observation).join('')}</ul>` : ''}</li>`)}
${refs('disagreements', 'Disagreements', c.disagreements ?? [], one => `<li class="line conflicting"><p><code>${esc(one.ref)}</code> <span class="state">conflicting</span> <span class="page">${esc(one.page)}</span></p><p>${esc(plain(one.text))}</p><p>${esc(plain(one.says))}</p></li>`)}
</section>
<h2>Not known</h2>
${unknowns.length ? `<ul>${unknowns.map(({ said, id, lines }) => { const m = lines.length ? said.match(LINES) : null; return `<li>${!lines.length ? esc(said) : m ? `${esc(said.slice(0, m.index))}<a href="#${id}">${esc(m[0])}</a>${esc(said.slice(m.index + m[0].length))}` : `${esc(said)} (<a href="#${id}">${lines.length}</a>)`}</li>` }).join('')}</ul>` : '<p>Nothing.</p>'}
${unknowns.filter(row => row.lines.length).map(({ said, id, lines }) => refs(id, `The lines of “${esc(said)}”`, lines, (ref, i) => `<li id="${id}-${i + 1}" class="line"><p><code>${esc(ref)}</code></p></li>`)).join('\n')}`
  return html('Two versions side by side', body, embedded('canon-compare', c))
}

/** Writes a page. Only the file that was named is written. */
export function writePage(file, words) {
  const full = path.resolve(file)
  if (!fs.statSync(path.dirname(full), { throwIfNoEntry: false })?.isDirectory()) throw new Refusal('not_found', `There is no folder ${path.dirname(full)} to write the page into.`, 'Name a file in a folder that is there.')
  if (fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()) throw new Refusal('bad_input', `${full} is a folder.`, 'Name a file, such as review.html.')
  allow(full)
  fs.writeFileSync(full, words)
  return full
}
