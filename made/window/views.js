// Everything that opens as a surface over the picture.
import { stillHere, S, P, can, pageOf, titleOf, partOf, partName, inPart, lineOf, below, show, close, back, goTo, load, say, wrong, press, agree, agreeing, withPaid, PAID, openPart, putBack, swatch, news, placeOf, doing, VERB, margin, svg, renew, follow } from './window.js'
import { ask, act, picture, Refused } from './api.js'
import { h, add, plain, rich, cut, upper, many, count, tally, dollars, minutes, day, on, clock, span, difference, changed } from './help.js'
import { drafts, openEdit, editView, moveView, removeView } from './edit.js'
import { openBench } from './light.js'
import { start, projects, visit, ownCopy } from './open.js'

/* ---------- signs ---------- */
const STATES = ['never_built', 'changed', 'perhaps_changed', 'not_true', 'not_checked', 'to_look_at', 'unknown', 'done']
const SAYS = { never_built: 'never built', changed: 'changed since it was built', perhaps_changed: 'perhaps changed', not_true: 'something isn’t true', not_checked: 'built, not checked', to_look_at: 'something to look at yourself', done: 'done', unknown: 'not known' }
const SIGN = {
  never_built: '<circle cx="9" cy="9" r="6.500" class="o"/>', changed: '<circle cx="9" cy="9" r="6.500" class="o red"/><path d="M5.500 7.300h7M5.500 10.700h7M11 5 7 13" class="o red"/>',
  perhaps_changed: '<circle cx="9" cy="9" r="6.500" class="o"/><path d="M5.500 9.700q1.800-2.400 3.500-.7t3.500-.7" class="o"/>', not_true: '<circle cx="9" cy="9" r="7.500" class="f red"/><path d="m6.200 6.200 5.600 5.600m0-5.600-5.600 5.600" class="w"/>',
  not_checked: '<circle cx="9" cy="9" r="6.500" class="o"/><circle cx="9" cy="9" r="2.200" class="f"/>', to_look_at: '<circle cx="9" cy="9" r="6.500" class="o"/><path d="M9 2.500a6.500 6.500 0 0 1 0 13z" class="f"/>',
  done: '<circle cx="9" cy="9" r="7.500" class="f good"/><path d="m5.500 9.300 2.400 2.400 4.700-5" class="w"/>', unknown: '<path d="M5 9h8" class="o"/>',
}
/** How something stands, in a few words. What was there before the app was made by somebody, and isn't called "never built". */
export const saysOf = st => st === 'never_built' && S.project.own ? 'your own stays as it is' : st === 'unknown' && can() ? 'there already, nobody has tried it' : SAYS[st]
export const sign = state => { const s = svg('0 0 18 18'); s.classList.add('sign'); s.innerHTML = SIGN[state] || ''; return s }
const stateOf = id => { const all = below(id).map(p => p.state).filter(Boolean); return STATES.find(s => all.includes(s)) || null } // counts everything below a page

/* ---------- small pieces ---------- */
const link_ = (label, f, more) => h('button.link', { press: f, ...more }, label)
const item = (title, soft, f, before) => h(f ? 'button.item' : 'div.item', f ? { press: f } : {}, before, h('span', h('b', title), soft && h('small', soft)))
const lines = p => p.lines?.length ?? 0
export const howPart = p => {
  const n = lines(p), t = (p.true || 0) + (p.accepted || 0)
  if (p.state === 'never_built') return [S.project.own ? 'Your own stays as it is, and there is no second one yet' : 'Never built']
  if (p.state === 'unknown') return [can() ? 'It was there already, and nobody has tried it yet' : 'It isn’t known what was built and what is true']
  const said = [p.not_true || p.cannot_tell ? (n === 1 ? (p.not_true ? 'Its line isn’t true' : 'Nobody could tell about its line') : tally({ all: n, good: t, not: p.not_true, cant: p.cannot_tell })) : n && t === n ? (p.accepted ? `${p.true} of ${n} lines are true, and ${p.accepted === 1 ? 'one was' : count(p.accepted) + ' were'} accepted` : n === 1 ? 'Its line is true' : `All ${n} lines are true`) : t ? `${t} of ${n} lines are true, the others weren’t tried` : 'Built, and nobody has tried it yet']
  if (p.state === 'changed') said.push('Changed since it was built'); if (p.state === 'perhaps_changed') said.push(list(p.replaced).length ? `${upper(someParts(p.replaced))}, which it uses, ${p.replaced.length === 1 ? 'is another one' : 'are others'} now` : 'The page about the whole has changed since')
  return said
}
const goLine = (page, number) => () => goTo(number != null ? `${page}:${number}` : page)
const shot = name => { const src = picture(name); return src && h('a.shot', { href: src, target: '_blank', rel: 'noopener', 'aria-label': 'What was seen, larger' }, h('img', { src, alt: 'What was seen', loading: 'lazy' })) }
const list = v => Array.isArray(v) ? v : []
const field = (label, input, soft) => h('label', label, input, soft && h('small', soft))

/* ---------- the project's name ---------- */
const menu = {
  title: () => S.project.name, names: ['project', 'status', 'decide', 'jobs', 'changes', 'packs', 'explained', 'projects'],
  async render() {
    const get = n => ask(n).catch(e => { if (e.code === 'gone') throw e; return null }), copy = S.copy
    const [decide, jobs, changes, packs, explained, projects] = await Promise.all([get('decide'), get('jobs'), get('changes'), get('packs'), get('explained'), copy ? null : get('projects')])
    const s = S.status || {}, out = [], open = list(decide?.list).filter(d => !d.state || d.state === 'open'), used = list(packs).filter(p => pageOf(`packs/${p.name}.md`) || list(p.used_by).length || p.chosen)
    const box = (title, ...kids) => out.push(h('section', h('h3', title), kids))
    if (open.length || list(decide?.happened).length) box('Yours to decide', open.length ? [h('p', cut(open[0].text, 130)), link_(open.length === 1 ? 'Look at it' : `Look at all ${count(open.length)}`, () => show('decide'))] : link_('What has happened', () => show('decide')))
    if (list(s.parts).length) box('The parts', h('div.items', s.parts.map(p => item(partName(p.name), howPart(p).map((t, i) => [i ? '. ' : '', h('span' + (p.not_true && !i ? '.red' : ''), t)]), () => show('part', p.name), swatch(p.page)))))
    if (list(changes).length) box('What has changed', h('div.items', changes.slice(0, 3).map(c => item(changeName(c), changeWhen(c), () => show('changes', c.id)))), link_(changes.length > 3 ? `All ${changes.length}${changes.length > 99 ? ' or more' : ''} changes` : 'See what is different', () => show('changes')))
    if (used.length) { const fits = used.filter(p => p.chosen && !pageOf(`packs/${p.name}.md`)), made = used.filter(p => !fits.includes(p)); box('Packs', made.length ? h('p', `Made with ${and(made.slice(0, 4).map(p => p.title || p.name).concat(made.length > 4 ? [`${count(made.length - 4)} more`] : []))}.`) : null, fits.length ? h('p', `${and(fits.map(p => p.title || p.name))} ${fits.length === 1 ? 'was' : 'were'} chosen by the builder.`) : null, used.some(p => p.newer) && h('p', 'One of them has a newer version.'), link_('Look at the packs', () => show('packs'))) }
    if (list(jobs).length || s.cost) box('Work and what it cost', h('p', costOf(list(jobs), s)), PAID(), link_('See each of them', () => show('jobs')))
    if (explained) box('Explained in short', h('p', '“' + cut(explained.text, 260) + '”'), h('small', upper(day(explained.when))), link_('Read it', () => show('explained')))
    else if (!copy) box('Explained in short', h('p', 'An AI can read all of it and say what this is and what has been going on.'), link_('Have it explained', () => show('offer', { kind: 'explain' })))
    if (!copy) {
      box('Other projects', list(projects).length ? h('div.items', projects.filter(p => p.place !== S.project.place).slice(0, 4).map(p => item(p.name, [p.how, p.when && `. Changed ${day(p.when)}`, p.looking && '. Only for looking', p.open && '. Open now'], press(() => visit(p.place, { branch: p.branch, name: p.name }))))) : null, link_('Open another one', () => show('projects')))
      if (S.project.looking) box('Only for looking', h('p', h('code', S.project.place), S.project.as_of ? `, as it was ${on(S.project.as_of)}, ${clock(S.project.as_of)}` : ''), h('button.btn', { press: ownCopy }, 'Make my own copy'), branches())
      box('Settings', link_('Who does the work, and messages', () => show('settings')))
    }
    return [h('div.columns', out), !copy && h('p.last', 'To take Canon off this computer, type ', h('code', 'canon remove'), '.')]
  },
}
/** Parts in a sentence: up to three by name, and more than that only counted. */
const someParts = names => names.length > 3 ? `${count(names.length)} parts` : and(names.map(partName))
const and = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1)
function costOf(jobs, s) {
  const m = new Date().toISOString().slice(0, 7), now = jobs.filter(j => String(j.started).startsWith(m)), n = k => now.filter(j => j.kind === k).length, sum = now.reduce((a, j) => a + (j.cost || 0), 0), what = [n('build') && many(n('build'), 'build'), n('check') && many(n('check'), 'check')].filter(Boolean)
  const month = new Date().toLocaleDateString('en-GB', { month: 'long' }), unknown = now.some(j => j.cost == null && j.state === 'done')
  return [s.cost != null && `${dollars(s.cost)} in all. `, sum ? `${dollars(sum)} of it in ${month}${what.length ? ', for ' + and(what) : ''}. ` : '', unknown && 'What some of the work cost isn’t known. ', s.left != null && `${dollars(s.left)} may still be spent.`]
}
const branches = () => { const b = h('input', { placeholder: 'The name of a branch', autocomplete: 'off', autocapitalize: 'none' }); return h('div', h('button.btn', { press: press(async () => { await act('fetch'); S.unfetched = false; say('This is the newest.') }) }, 'Get the newest'), field('Another branch', b), h('button.btn', { press: press(() => b.value.trim() ? visit(S.project.place, { branch: b.value.trim() }) : b.focus()) }, 'Show this branch')) }

/* ---------- finding ---------- */
const find = {
  title: 'Find', shape: 'find', names: ['project'], quietKeys: true,
  render(arg, body) {
    const q = h('input', { type: 'search', autofocus: true, placeholder: 'Words in a line', 'aria-label': 'Words to find', value: arg || S.litWords || '', autocomplete: 'off', enterkeyhint: 'search' }), out = h('div'), showIt = h('div')
    let t = 0, turn = 0
    const tree = () => {
      if (S.lit) { S.lit = null; P?.show(); margin() } S.litWords = ''; showIt.replaceChildren()
      const all = S.project.pages, mine = new Set(drafts().map(d => d.page)), kids = id => all.filter(p => p.parent === id), done = new Set()
      const row = (p, depth) => { if (done.has(p.id)) return []; done.add(p.id); const st = stateOf(p.id), k = kids(p.id), said = [st && saysOf(st), mine.has(p.id) && 'not saved', p.new && 'new'].filter(Boolean).join(', '); return [h('li', { style: `--deep:${Math.min(depth, 5)}` }, h('button.leaf' + (S.page === p.id ? '.here' : ''), { press: () => goTo(p.id === S.project.first ? '' : p.id, { keep: !S.phone }) }, st ? sign(st) : h('span.sign'), h('span', p.title, said && h('small', said)))), ...k.flatMap(c => row(c, depth + 1))] }
      const top = pageOf(S.project.first), rows = top ? row(top, 0) : []
      const loose = [...mine].filter(id => !pageOf(id)).map(id => h('li', { style: '--deep:1' }, h('button.leaf', { press: () => openEdit(id) }, h('span.sign'), h('span', titleOf(id), h('small', 'not saved yet')))))
      out.replaceChildren(h('ul.tree', rows, all.filter(p => !done.has(p.id)).flatMap(p => row(p, 1)), loose))
    }
    const look = async () => {
      const words = q.value.trim(), me = ++turn
      if (!words) return tree()
      let got; try { got = list(await ask('find', { words })) } catch (e) { return wrong(e) }
      if (me !== turn || !q.isConnected) return
      const by = new Map(); for (const g of got) { if (!by.has(g.page)) by.set(g.page, []); by.get(g.page).push(g) }
      out.replaceChildren(got.length ? h('div', h('p.soft', `${upper(many(got.length, 'line'))}, ${by.size === 1 ? 'on one page' : `on ${count(by.size)} pages`}`), [...by].map(([page, l]) => h('section.found', h('h3', swatch(page), titleOf(page)), l.map(g => h('button.hit', { press: () => goTo(`${g.page}:${g.line}`, { keep: !S.phone }) }, mark(g.text, words)))))) : h('p', `No line has “${words}”.`))
      S.lit = got.length ? got.map(g => ({ page: g.page, line: g.line })) : null; S.litWords = got.length ? words : ''
      showIt.replaceChildren(...(got.length && S.phone ? [h('button.btn', { press: async () => { const l = S.lit; await close(); S.lit = l; S.litWords = words; P.show(l); margin() } }, 'Show them in the picture')] : []))
      if (S.lit) P?.show(S.lit); else P?.show(); margin()
    }
    q.oninput = () => { clearTimeout(t); t = setTimeout(look, 180) }; q.onkeydown = e => { if (e.key === 'Enter') { clearTimeout(t); look(); if (S.phone) q.blur() } }
    setTimeout(q.value.trim() ? look : tree)
    return [q, showIt, out]
  },
}
function mark(text, words) {
  const s = plain(text), w = words.split(/\s+/).filter(Boolean).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), i = Math.min(...words.toLowerCase().split(/\s+/).map(x => s.toLowerCase().indexOf(x)).filter(i => i >= 0), s.length), a = i > 90 ? s.lastIndexOf(' ', i - 50) + 1 : 0
  return h('span', a ? '… ' : '', s.slice(a, a + 220).split(new RegExp(`(${w.join('|')})`, 'gi')).map((p, i) => i % 2 ? h('mark', p) : p), s.length > a + 220 ? ' …' : '')
}

/* ---------- yours to decide ---------- */
/** What an answer means for the software, in one sentence, or null if there is nothing to say. */
export const tellAnswer = (r, changes) => r?.already ? 'These words are on the page already, so nothing had to be changed.' : r?.besides ? 'It does that already, but something else on the page has changed, so it has to be built.' : changes && r?.needs ? r.needs === 'check' ? 'The page says now what the software does already. It only has to be checked.' : 'The page asks for something new now, so the software has to be built.' : null
const decide = {
  title: 'Yours to decide', names: ['decide', 'status'],
  async render(arg) {
    const d = await ask('decide'), all = list(d?.list).filter(x => !x.state || x.state === 'open').slice(0, 10), happened = this.happened = list(d?.happened).length ? d.happened : this.happened || [], out = []
    if (happened.length) { out.push(h('section', h('h3', 'What has happened'), happened.map(t => h('p', t)), withPaid(...happened))); if (!S.copy && list(d?.happened).length && !this.told) { this.told = true; act('looked').catch(() => {}) } }
    const at = Math.max(0, all.findIndex(x => x.number === this.at)), t = all[at]
    if (t) {
      const about = list(t.about).filter(a => a.line), words = new Map(list(t.answers).map(a => [a.letter, list(a.changes).map(c => ({ ...c }))])), edited = new Set(), later = async answer => { this.at = all[at + 1]?.number; await act('decide', { number: t.number, answer }) }
      const give = async answer => { this.changed = null; for (const n of document.querySelectorAll('#notes .note')) n.remove(); this.at = all[at + 1]?.number; try { const r = await act('decide', { number: t.number, answer, ...(edited.has(answer) && { changes: words.get(answer) }) }); const told = tellAnswer(r, words.get(answer)?.length); if (told) say(told) } catch (e) { if (e.code !== 'changed') throw e; this.changed = this.at = t.number } renew(true, { top: true }) }
      const own = h('input', { placeholder: 'Or in your own words', 'aria-label': 'Your own answer', autocomplete: 'off', on: { keydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.nextSibling.click() } } } })
      out.push(h('article.thing', h('p.soft', all.length > 1 ? `${upper(count(at + 1))} of ${count(all.length)}` : 'The only thing'), h('p.say', plain(t.text)), withPaid(t.text, t.seen),
        about.map(a => { const l = pageOf(a.page)?.lines?.find(l => l.text === a.line); return h('blockquote', rich(a.line), h('small', link_(titleOf(a.page), goLine(a.page, l?.number)))) }), !about.length && list(t.about)[0]?.page ? h('p.soft', 'It is about ', link_(titleOf(t.about[0].page), goLine(t.about[0].page))) : null,
        t.seen && h('p', h('b', 'Seen: '), plain(t.seen)), t.picture && shot(/\//.test(t.picture) ? t.picture : 'seen/' + t.picture),
        this.changed === t.number && h('p.bad', { role: 'alert' }, 'The page has changed in the meantime. Under “Was” is what it says now. Choose again if that is right.'),
        can() ? h('div.answers', list(t.answers).map((a, i) => h('div.answer', h('button.btn' + (i ? '' : '.main'), { press: press(() => give(a.letter)) }, a.text), words.get(a.letter).map(c => { const box = h('div', difference({ was: c.old || undefined, is: c.new })); const edit = h('textarea', { rows: 3, 'aria-label': 'The new words', value: c.new }); edit.oninput = () => { c.new = edit.value; edited.add(a.letter); box.replaceChildren(difference({ was: c.old || undefined, is: c.new })) }; return h('div.change', h('small', 'On ' + titleOf(c.page)), box, h('details', h('summary', 'Change the new words first'), edit)) }), !words.get(a.letter).length && h('small', (a.does === 'build' ? 'It is marked to be built again. Nothing starts yet, and no' : 'No') + ' page changes.'))),
          h('div.own', own, h('button.btn', { press: press(() => own.value.trim() ? give(own.value.trim()) : own.focus()) }, 'Answer')), h('div.row', link_('Leave it for later', press(async () => { await later('later'); renew(true, { top: true }) })), link_('Throw it away', press(async () => { await later('drop'); renew(true, { top: true }) })), all.length > 1 && link_('Look at the next one', () => { this.at = all[(at + 1) % all.length].number; renew(true, { top: true }) }))) : [list(t.answers).length ? h('ul', t.answers.map(a => h('li', a.text))) : null, all.length > 1 && h('button.btn.main', { press: () => { this.at = all[(at + 1) % all.length].number; renew(true, { top: true }) } }, 'The next one')]))
    } else out.push(h('p.say', 'Nothing is waiting for you.'))
    const more = list(d?.more)
    if (more.length) out.push(h('details.more', { open: this.open, on: { toggle: e => { this.open = e.target.open } } }, h('summary', more.length === 1 ? 'One more thing was decided for you' : `${upper(count(more.length))} more things were decided for you`), more.map(x => h('div.answer', h('p', plain(x.text)), can() && h('div.row', list(x.answers).map(a => h('button.btn', { press: press(async () => { await act('decide', { number: x.number, answer: a.letter }); renew(true) }) }, a.text)))))))
    const again = list(S.status?.parts).filter(p => p.again)
    if (again.length && can()) out.push(h('section', h('p', `${upper(someParts(again.map(p => p.name)))} only ${again.length === 1 ? 'has' : 'have'} to be built again.`), h('button.btn', { press: () => show('offer', { kind: 'build', parts: again.map(p => p.name) }) }, again.length === 1 ? 'Build it again' : 'Build them again')))
    return out
  },
}

/* ---------- a part ---------- */
const buildOf = (jobs, name) => list(jobs).find(j => j.kind === 'build' && j.part === name && j.in_use)
const part = {
  title: name => partName(name), names: ['status', 'jobs'],
  async render(name) {
    const p = partOf(name); if (!p) return h('p', 'This part isn’t there any more.')
    const jobs = await ask('jobs').catch(() => []), b = buildOf(jobs, name), r = b && await ask('job', { number: b.number }).catch(() => null), title = partName(name), bad = list(p.lines).filter(l => l.accepted == null && (l.answer === false || l.answer === null)), notes = r?.notes
    return [h('p', howPart(p).map((t, i) => [i ? '. ' : '', t]), '.', p.why && ' ' + p.why), list(p.tests).length ? h('section', h('h3', 'What the project’s own tests found'), h('ul', p.tests.map(x => h('li', x)))) : null, p.built && h('p.soft', `Built ${on(p.built)}${b?.worker ? ' by ' + b.worker : ''}. ${p.cost != null ? 'All work on it cost ' + dollars(p.cost) + '.' : ''}`), p.cost != null && PAID(),
      h('div.row', h('button.btn', { press: () => goTo(p.page === S.project.first ? '' : p.page) }, 'Go to its page'),
        can() && p.built && h('button.btn.main', { press: press(() => openPart(name)) }, 'Open'), can() && h('button.btn', { press: () => show('offer', { kind: 'build', parts: [name] }) }, 'Build ' + title), can() && p.built && h('button.btn', { press: () => show('offer', { kind: 'check', parts: [name] }) }, 'Check ' + title)),
      can() && p.back && h('div.row', link_('What is different', () => show('different', name)), link_(`Put the earlier one back, from ${day(p.back)}`, press(() => putBack(name)))),
      bad.length ? h('section', h('h3', 'What isn’t true'), bad.map(l => h('button.hit', { press: goLine(l.page, l.number) }, sign(l.answer === false ? 'not_true' : 'to_look_at'), h('span', cut(l.text, 180), l.saw && h('small', cut(l.saw, 160)))))) : null,
      list(b?.packs).length ? h('section', h('h3', 'Packs it was made with'), h('ul', b.packs.map(k => h('li', S.shelf.find(x => x.name === k.name)?.title || k.name, k.chosen ? ', which the builder chose' : '')))) : null,
      notes && h('section', h('h3', 'The builder’s notes'), h('div.text', notes), withPaid(notes))]
  },
}
const different = {
  title: name => 'What is different in ' + partName(name), names: ['status'],
  async render(name) {
    const p = partOf(name), jobs = await ask('jobs'), old = list(jobs).filter(j => j.kind === 'build' && j.part === name && !j.in_use && j.was_in_use).sort((a, b) => a.was_in_use < b.was_in_use ? 1 : -1)[0]
    const lost = list(p?.lines).filter(l => l.before === true && l.answer !== true), won = list(p?.lines).filter(l => l.before !== undefined && l.before !== true && l.answer === true), tried = list(p?.lines).some(l => l.answer !== undefined)
    const group = (t, l) => l.length ? h('section', h('h3', t), l.map(x => h('button.hit', { press: goLine(x.page, x.number) }, h('span', cut(x.text, 200), x.saw && h('small', cut(x.saw, 200)))))) : null
    return [h('p', old ? `The one before was in use until ${day(old.was_in_use)}. Open both and lay them side by side.` : 'The one before isn’t kept any more.'), h('div.row', h('button.btn.main', { press: press(() => openPart(name)) }, 'Open the one in use'), old && h('button.btn', { press: press(() => openPart(name, old.number)) }, 'Open the one before'), old && h('button.btn', { press: press(() => putBack(name)) }, `Put it back, from ${day(old.was_in_use)}`)),
      group('True before, and not now', lost), group('True now, and not before', won), !lost.length && h('p', tried ? 'No line that was true before is wrong now.' : 'Nobody has tried the new one yet. Check it, and this says which lines were true before and aren’t now.')]
  },
}
const opened = {
  title: a => partName(a.part) + ' has run', names: [],
  async render(a) {
    const jobs = await ask('jobs').catch(() => []), b = a.number != null ? { number: a.number } : buildOf(jobs, a.part), notes = b && (await ask('job', { number: b.number }).catch(() => null))?.notes, how = /^Start:\s*(.+)$/m.exec(notes || '')?.[1], one = partOf(a.part)?.page === S.project.first
    return [h('p', 'It has no page of its own to look at. This is what it printed:'), h('pre.code', a.printed || 'Nothing.'), h('p', 'To use it, type this in a terminal, in the folder of the project:'), h('pre.code', `canon open${one ? '' : ' ' + (a.part === '*' ? '' : a.part)}`.trimEnd()), how && [h('p', 'Its builder says that it is started like this, in its own folder:'), h('pre.code', how)]]
  },
}

/* ---------- what it would cost, and Start ---------- */
const KIND = { sort: 'Make the list to decide once more', build: 'Build', check: 'Check', round: 'Until it’s right', light: 'Ask others about', explain: 'Have it explained', read: 'Have the pages read', say: 'Say it' }
const offerName = a => a.missed ? 'Look for what was missed' + (list(a.parts).length ? ' in ' + someParts(a.parts) : '') : a.kind === 'light' ? `Ask others about ${list(a.pages).map(titleOf).join(', ') || 'these pages'}` : ['build', 'check', 'round'].includes(a.kind) ? `${KIND[a.kind]}${a.kind === 'round' ? ':' : ''} ${list(a.parts).length ? someParts(a.parts) : S.project.name}` : KIND[a.kind] || 'The work'
const jobName = j => ({ build: j.from != null ? 'Change' : 'Build', check: 'Check', sort: 'Sort what came out', read: 'Read the pages', light: 'Ask others', explain: 'Explain', say: 'Read what you said' }[j.kind] || j.kind) + (j.part != null ? ' ' + partName(j.part) : '')
const offer = {
  title: offerName, names: [],
  async render(arg, body) {
    const settings = await ask('settings').catch(() => null) || {}, role = arg.kind === 'build' || arg.kind === 'round' ? 'build' : 'check', known = settings.workers?.[role] || {}
    const now = { ...arg }, state = { kind: known.kind || (known.command ? 'command' : ''), command: known.command || '', model: known.model || '', effort: known.effort || '' }, first = JSON.stringify(state)
    // Who does it when nobody has chosen is in canon.json or up to the app, and only the offer says it.
    let lacks = false
    const missing = () => lacks, box = h('div'), problem = h('div', { role: 'alert' }); let o = null, turn = 0
    const get = async () => {
      const me = ++turn; body.dataset.dirty = ''
      const want = { ...now, ...(JSON.stringify(state) !== first && { ...(state.kind === 'command' && state.command ? { worker: state.command } : state.kind === 'claude' && first !== JSON.stringify({ ...state, kind: 'claude' }) ? { worker: 'claude' } : {}), ...(state.model && { model: state.model }), ...(state.effort && { effort: state.effort }) }) }
      if (state.kind === 'command' && !state.command.trim()) { o = null; lacks = false; return paint() }
      try { const r = await ask('offer', want); if (me === turn) { o = r; lacks = false; problem.replaceChildren(); chosenBy(); paint() } } catch (e) { if (me === turn) { o = null; lacks = settings.found === null && e.code === 'not_found' && /Claude Code/.test(e.message); if (lacks) worker.open = true; paint(); problem.replaceChildren(...(lacks ? [] : [h('p.bad', e.message, ' ', typeof e.next === 'string' ? e.next : '')])) } }
    }
    const start = press(async () => {
      const mine = o, here = stillHere()
      let r; try { r = await agreeing(agreed => act('start', { offer: mine.offer, agreed }), list(mine.needs).includes('cost') ? ['cost'] : []) } catch (e) { if (e.code === 'not_found' || e.code === 'changed') { await get(); return problem.replaceChildren(h('p.bad', 'The pages have changed, so this was worked out anew. Look at it and press Start again.')) } throw e }
      if (!r) return
      if (JSON.stringify(state) !== first) remember()
      delete body.dataset.dirty; await load(); if (here()) close(); say(`${offerName(now)}: it has begun.`)
    })
    const remember = () => { const w = { ...known }; for (const k of ['kind', 'command', 'model', 'effort']) if (state[k]) w[k] = state[k]; else delete w[k]; if (state.kind === 'claude') { delete w.command; delete w.name } const workers = { ...settings.workers, [role]: w }; if (now.kind === 'round') workers.check = { ...settings.workers?.check, kind: w.kind, ...(w.command ? { command: w.command } : {}) }; act('settings', { workers, messages: settings.messages }).then(() => { S.settings = { ...settings, workers } }).catch(wrong) }
    const amount = h('input', { inputmode: 'decimal', autocomplete: 'off' }), builders = h('select', [1, 2, 3, 4].map(n => h('option', { value: n }, n === 1 ? 'one' : count(n))))
    amount.onchange = () => { const n = parseFloat(amount.value.replace(',', '.')); if (n > 0) { now.dollars = n; get() } }; builders.onchange = () => { now.builders = +builders.value; get() }
    const worker = h('details.worker'), who = h('span')
    const cmd = h('input', { value: state.command, autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', placeholder: 'my-agent --quiet' }), model = h('input', { value: state.model, placeholder: 'the usual one', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' }), effort = h('select', [['', 'the usual'], ['low', 'little'], ['medium', 'middle'], ['high', 'much']].map(([v, t]) => h('option', { value: v }, t))); effort.value = state.effort
    /** Without a choice of this person's, the sign stands at what the offer says. A command that the project names is a third way. */
    const theirs = h('span'), project = h('label.pick', { hidden: true }, h('input', { type: 'radio', name: 'who', on: { change: () => { state.kind = ''; cmdField.hidden = true; get() } } }), theirs)
    const chosenBy = () => { const by = o.jobs.find(j => (j.kind === 'build') === (role === 'build'))?.worker ?? o.jobs[0]?.worker; if (state.kind) return; const own = by !== 'Claude Code'; if (own) { project.hidden = false; theirs.textContent = `What this project names: ${by}` } ; (own ? project : worker.querySelector('input[name=who]').closest('label')).querySelector('input').checked = true }
    const pick = (v, t) => h('label.pick', h('input', { type: 'radio', name: 'who', checked: state.kind === v, on: { change: () => { state.kind = v; cmdField.hidden = v !== 'command'; if (v === 'command') cmd.focus(); get() } } }), t), cmdField = field('The command', cmd, 'It is started in the folder of the work, and gets the message as its input.'); cmdField.hidden = state.kind !== 'command'
    cmd.onchange = () => { state.command = cmd.value.trim(); get() }; model.onchange = () => { state.model = model.value.trim(); get() }; effort.onchange = () => { state.effort = effort.value; get() }
    worker.append(h('summary', who), h('fieldset', h('legend', 'Who does it'), pick('claude', 'Claude Code'), project, pick('command', 'Another command')), cmdField, field('The model', model), field('How much it thinks', effort), h('p.soft', 'This is remembered for the next time.'))
    const once = arg.kind === 'build' || arg.kind === 'round' ? h('fieldset.how', h('legend', 'How far'), [['build', 'Build it once'], ['round', 'Until it’s right']].map(([k, t]) => h('label.pick', h('input', { type: 'radio', name: 'far', checked: now.kind === k, on: { change: () => { now.kind = k; delete now.dollars; if (k === 'build') delete now.builders; get() } } }), t))) : null
    /** For each part that could be changed as well as made anew: what is done, and the other to choose. */
    const ways = h('div'), chosen = new Map()
    const choose = (part, way) => { chosen.set(part, way); const of = w => [...chosen].filter(([, x]) => x === w).map(([p]) => p); now.new = of('new'); now.change = of('change'); get() }
    const paintWays = () => {
      const had = ways.contains(document.activeElement) && document.activeElement.dataset.way
      const parts = [...new Map(list(o?.jobs).filter(j => j.kind === 'build' && j.other).map(j => [j.part, j])).values()]
      ways.replaceChildren(...parts.map(j => {
        const way = j.from != null ? 'change' : 'new', made = (way === 'new' ? j : j.other).last, cost = (x, w) => `At most ${dollars(x.dollars)}. ${x.last?.dollars != null ? `Last time it was ${dollars(x.last.dollars)}.` : w === 'change' && made?.dollars != null ? 'Elsewhere it was a quarter to a third of making it.' : 'It wasn’t done here before.'}`
        const row = (w, words) => { const mine = w === way; return h('label.pick', h('input', { type: 'radio', name: 'way ' + j.part, 'data-way': `${j.part} ${w}`, checked: mine, on: { change: () => choose(j.part, w) } }), h('span', words, h('small', cost(mine ? j : j.other, w)))) }
        return h('fieldset.how.choice', h('legend', parts.length > 1 || S.project.pages.some(p => p.part === '*') ? partName(j.part) : 'How'), row('change', 'Change what is there'), row('new', 'Make it anew'))
      }))
      if (had) [...ways.querySelectorAll('input')].find(i => i.dataset.way === had)?.focus()
    }
    // A check that has been done already can be done anew, or somebody goes after the last one.
    const mine = list(S.status?.parts).filter(p => !list(arg.parts).length || arg.parts.includes(p.name)).flatMap(p => list(p.lines)), done = arg.kind === 'check' && mine.some(l => l.answer === true && !l.accepted), open = mine.some(l => l.answer === undefined && !l.accepted || l.stale || l.carried === 'untried')
    const which = done ? h('fieldset.how', h('legend', 'What is tried'), [open && ['', 'What nobody has tried yet'], ['again', 'All of it again'], ['missed', 'Look for what was missed']].filter(Boolean).map(([k, t], i, all) => { const on = arg.again ? k === 'again' : arg.missed ? k === 'missed' : open ? !k : k === 'again'; if (on) { delete now.again; delete now.missed; if (k) now[k] = true } return h('label.pick', h('input', { type: 'radio', name: 'what', checked: on, on: { change: () => { delete now.again; delete now.missed; if (k) now[k] = true; get() } } }), t) })) : null
    const go = h('button.btn.main', { press: start }), roundBox = h('div', h('p', 'It is built, tried by somebody else and built again until nothing is left that can be mended without you, or the money is used. What is in use stays until then.'), h('div.two', field('At most, in dollars', amount), field('Builders for each part', builders, 'With more than one, the best is taken.')))
    const paint = () => {
      const by = o ? [...new Set(list(o.jobs).map(j => `${j.worker || 'an AI'}${j.model ? ', ' + j.model : ''}`))].join(' and ') : state.kind === 'command' ? state.command || 'another command' : 'Claude Code'
      who.replaceChildren('By ', h('b', by), '. Change it'); roundBox.hidden = now.kind !== 'round'; if (o && now.kind === 'round' && document.activeElement !== amount) amount.value = o.dollars
      if (o) paintWays()
      go.disabled = !o; go.textContent = o ? `Start, for at most ${dollars(o.dollars)}` : 'Start'
      const last = o?.last, lastText = last == null ? 'Nothing like this was done here before.' : typeof last === 'object' ? `Last time it was ${dollars(last.dollars ?? last.cost)} and ${last.minutes != null ? minutes(last.minutes) : 'a time that isn’t known'}.` : typeof last === 'number' ? `Last time it was ${dollars(last)}.` : String(last)
      box.replaceChildren(); add(box, (o ? [h('p.say', `At most ${dollars(o.dollars)} and ${minutes(o.minutes)}.`), h('p', lastText), PAID(), list(o.jobs).length > 0 && h('table.costs', h('tbody', o.jobs.map(j => h('tr', h('td', jobName(j)), h('td', [j.worker, j.model].filter(Boolean).join(', ')), h('td', dollars(j.dollars)), h('td', minutes(j.minutes)))))), list(o.says).map(s => h('p', s))] : missing() ? [h('p.say', 'Claude Code isn’t on this computer.'), h('p', 'It is the AI that does the work. To get it, type this in a terminal, and then ', h('code', 'claude'), ' once, to sign in:'), h('pre.code', 'npm install -g @anthropic-ai/claude-code'), h('p', 'Or choose another command below.')] : []))
      if (missing()) box.append(h('button.btn', { press: press(async () => { const s = await ask('settings'); Object.assign(settings, s); get() }) }, 'I have it now'))
    }
    get(); paint()
    return [once, which, ways, roundBox, box, problem, h('div.row', go, h('button.btn', { press: back }, 'Not now')), worker]
  },
}

/* ---------- saying something ---------- */
const SAY = 'canon-say ' + location.pathname
// A picture as a data: address. It is as large as somebody gave it, or 1280 wide if it was wider, and smaller only if the app refuses that.
const SIZES = [[1280, .85], [1000, .7], [760, .5], [560, .35], [400, .3], [280, .25]]
const load_ = file => new Promise((ok, no) => { const i = new Image(), u = URL.createObjectURL(file); i.onload = () => { URL.revokeObjectURL(u); ok(i) }; i.onerror = () => no(new Refused({ message: 'This picture can’t be read.', next: 'Try another one.' })); i.src = u })
function sized(i, [most, q]) { const k = Math.min(1, most / (most === 1280 ? i.naturalWidth : Math.max(i.naturalWidth, i.naturalHeight))), c = document.createElement('canvas'); c.width = Math.max(1, i.naturalWidth * k); c.height = Math.max(1, i.naturalHeight * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height); const w = c.toDataURL('image/webp', q); return w.startsWith('data:image/webp') ? w : c.toDataURL('image/jpeg', q) }
let fitsAt = 0
async function offerSaid(text, pic) {
  if (!pic) return ask('offer', { kind: 'say', text })
  for (let i = fitsAt; ; i++) {
    const p = sized(pic, SIZES[i]); if (p.length > 1.4e6 && i < SIZES.length - 1) continue
    try { const r = await ask('offer', { kind: 'say', text, picture: p }); if (i > 1 && !fitsAt) say('The picture was made smaller, so that the app can take it.'); fitsAt = i; return r } catch (e) { if (e.code !== 'too_large' || i === SIZES.length - 1) throw e }
  }
}
const SAID = { waiting: 'It is being read', to_decide: 'Yours to decide', to_build: 'It has to be built again', settled: 'That is right now' }
const saying = {
  title: 'Say it', names: ['said'], shape: 'narrow',
  async render(_, body) {
    let kept = ''; try { kept = localStorage.getItem(SAY) || '' } catch {}
    const words = h('textarea', { rows: 6, id: 'said', autofocus: true, value: kept }), file = h('input', { type: 'file', accept: 'image/*', hidden: true, tabindex: '-1' }), pics = h('div'), bad = h('div', { role: 'alert' }), what = h('div'), go = h('button.btn.main', { disabled: true }, 'Say it')
    let pic = null, o = null, shownAt = null, t = 0, turn = 0
    const paint = () => { go.textContent = o ? `Say it, for at most ${dollars(o.dollars)}` : 'Say it'; go.disabled = !o; shownAt = o?.dollars; const l = o?.last; what.replaceChildren(o ? h('p', l != null ? `Last time it cost ${dollars(typeof l === 'object' ? l.dollars ?? l.cost : l)}.` : 'Nobody has said anything here before, so there is no last time.') : '', o ? PAID() : '') }
    const get = async () => { const me = ++turn, text = words.value.trim(); try { const r = await ask('offer', { kind: 'say', text: text || '…' }); if (me === turn) { o = r; bad.replaceChildren(); paint() } } catch (e) { if (me === turn) { o = null; paint(); bad.replaceChildren(h('p.bad', e.message, ' ', typeof e.next === 'string' ? e.next : '')) } } }
    const have = async f => { if (!f) return; try { pic = await load_(f); body.dataset.dirty = ''; pics.replaceChildren(h('div.pic', h('img', { src: sized(pic, SIZES[2]), alt: 'Your picture' }), h('button.btn', { press: () => { pic = null; pics.replaceChildren(); file.value = '' } }, 'Without it'))) } catch (e) { wrong(e) } }
    words.oninput = () => { try { localStorage.setItem(SAY, words.value) } catch {} if (words.value.trim()) bad.replaceChildren(); clearTimeout(t); t = setTimeout(get, 500) }
    body.onpaste = e => { const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); have(f) } }; file.onchange = () => have(file.files[0])
    go.onclick = () => press(async () => {
      if (!words.value.trim()) { bad.replaceChildren(h('p.bad', 'Say in your own words what is wrong, or what you would like.')); return words.focus() }
      clearTimeout(t); turn++; const here = stillHere()
      const r = await offerSaid(words.value.trim(), pic)
      if (r.dollars > (shownAt ?? 0)) { o = r; paint(); return bad.replaceChildren(h('p.bad', 'It can cost more than the button said. Look at it and press again.')) }
      if (!await agreeing(agreed => act('start', { offer: r.offer, agreed }), list(r.needs).includes('cost') ? ['cost'] : [])) return
      try { localStorage.removeItem(SAY) } catch {} delete body.dataset.dirty; words.value = ''; await load(); if (here()) close(); say('An AI reads it now, together with the pages.', 'What comes of it stands under Yours to decide in a minute or two.')
    })(go)
    get()
    const said = list(await ask('said').catch(() => null))
    return [h('label.say', { for: 'said' }, 'What’s wrong, or what would you like?'), words, h('div.row', h('button.btn', { press: () => file.click() }, 'Add a picture'), file, h('small', 'or paste one')), pics, bad, go, what,
      said.length ? h('section', h('h3', 'Said before'), said.slice().reverse().map(s => h('div.item', h('span', h('b', cut(s.text, 160)), h('small', `${upper(day(s.when))}. ${SAID[s.state] || s.state}`))))) : null]
  },
}
const notso = {
  title: 'This isn’t so', names: [], shape: 'narrow',
  render({ page, line }) {
    const l = lineOf(page, line); if (!l) return h('p', 'This line isn’t there any more.')
    const saw = h('textarea', { rows: 4, id: 'saw', autofocus: true })
    return [h('blockquote', rich(l.text)), h('label.say', { for: 'saw' }, 'What did you see?'), saw, h('button.btn.main', { press: press(async () => { const here = stillHere(); await act('answer', { part: l.part, line, text: l.text, is: false, saw: saw.value.trim() }); saw.blur(); await load(); if (here()) goTo(`${page}:${line}`); say('This line is marked as not true.') }) }, 'Mark it as not true'), h('p.soft', 'This costs nothing.')]
  },
}
const accept = {
  title: 'Accept it as it is', names: [], shape: 'narrow',
  render({ page, line }) {
    const l = lineOf(page, line); if (!l) return h('p', 'This line isn’t there any more.')
    const why = h('textarea', { rows: 3, id: 'why', autofocus: true })
    return [h('blockquote', rich(l.text)), l.saw && h('p', h('b', 'Seen: '), plain(l.saw)), h('label.say', { for: 'why' }, 'Why is it fine like this?'), why, h('button.btn.main', { press: press(async () => { if (!why.value.trim()) return why.focus(); const here = stillHere(); await act('answer', { part: l.part, line, text: l.text, accept: why.value.trim() }); why.blur(); await load(); if (here()) goTo(`${page}:${line}`); say('Accepted. Whoever reads the page can see why.') }) }, 'Accept it')]
  },
}

/* ---------- what has changed, and as it was ---------- */
export const changeName = c => c.what?.split('\n')[0] || (c.id == null ? 'Not in git yet' : list(c.pages).map(p => titleOf(p.page)).slice(0, 3).join(', ') || 'A change')
const changeWhen = c => [upper(day(c.when)), list(c.pages).length === 1 ? titleOf(c.pages[0].page) : list(c.pages).length ? many(c.pages.length, 'page') : '', c.made && 'What was built changed too'].filter(Boolean).join('. ')
const changes = {
  title: 'What has changed', names: ['changes', 'project'],
  async render(open) {
    const all = list(await ask('changes', this.all ? { since: '2000-01-01' } : {})), fresh = news()
    const what = c => list(c.pages).map(p => h('div.changedpage', h('h4', pageOf(p.page) ? link_(titleOf(p.page), goLine(p.page)) : titleOf(p.page)), list(p.lines).map(difference)))
    return [fresh.length ? h('section', h('p.say', `${upper(many(fresh.length, 'thing'))} ${fresh.length === 1 ? 'is' : 'are'} new since last time.`), h('div.row', h('button.btn.main', { press: () => goTo(placeOf(fresh[0])) }, 'Go to the first one'), !S.copy && h('button.btn', { press: press(async () => { await act('seen'); await load() }) }, 'Seen'))) : null,
      all.length ? all.map((c, i) => h('details.changeset', { open: open !== undefined && (open === c.id && (open !== null || i === 0)) }, h('summary', h('b', changeName(c)), h('small', changeWhen(c))), c.later && h('p.soft', c.later), what(c)))   : h('p', 'Nothing has changed yet.'),
      // Without git only the last ones were fetched.
      S.project.looking && !S.copy && !this.all && all.length >= 10 ? h('button.btn', { press: press(async () => { this.all = true; await renew(true) }) }, 'Show the earlier ones') : null,
      can() ? asItWas() : null]
  },
}
function asItWas() { // the pages and the software of one day, together
  const d = h('input', { type: 'date', max: new Date().toISOString().slice(0, 10) })
  return h('section', h('h3', 'As it was on a day'), h('p', 'Puts back the software that was in use at the end of that day, and the pages that it was made from. What is there now is kept.'), field('The day', d), h('button.btn', { press: press(async () => {
    if (!d.value) return d.focus()
    if (!await agree({ title: `Put back all of ${day(d.value + 'T12:00')}?`, says: ['The pages and the software of that day take the place of those that are there now. What is there now is kept, and can be put back in the same way.'], yes: 'Put it back' })) return
    if (await agreeing(agreed => act('use', { day: d.value, pages: true, ...(agreed.length && { agreed }) }))) { await load(); say(`This is as it was ${on(d.value + 'T12:00')}.`) }
  }) }, 'Put that day back'))
}
const BY = { app: 'saved here', git: 'from git', elsewhere: 'changed with another program' }
const versions = {
  title: a => titleOf(a.page) + ', as it was', names: ['versions'],
  async render({ page, when }) {
    const all = list(await ask('versions', { page })).sort((a, b) => a.when < b.when ? 1 : -1), now = pageOf(page)?.text ?? '', v = all.find(x => x.when === when)
    if (v) { const same = v.text === now, d = changed(v.text, now); return [h('p.say', `${upper(day(v.when))}, ${clock(v.when)}`), same ? h('p', 'It is as it is now.') : can() && h('button.btn.main', { press: press(async () => { if (!await agree({ title: 'Put this version back?', says: ['The page gets the words of then. The ones of now stay in this list.'], yes: 'Put it back' })) return; await act('back', { page, when: v.when }); await load(); goTo(page); say('The page is as it was ' + on(v.when) + '.') }) }, 'Put this one back'), !same && h('section', h('h3', 'What has changed since'), d.map(difference)), h('section', h('h3', 'All of it, as it was'), h('div.text', v.text))] }
    if (!all.length) return h('p', 'No earlier version of this page is known.')
    let last = ''
    return all.map(x => { const d = upper(day(x.when)), head = d !== last && h('h3', d); last = d; return [head, item(clock(x.when), [BY[x.by] || x.by, x.text === now ? ', as it is now' : `, ${many(changed(x.text, now).length, 'line')} different from now`], () => show('versions', { page, when: x.when }))] })
  },
}

/* ---------- packs ---------- */
const packs = {
  title: 'Packs', names: ['packs', 'project'],
  async render() {
    const all = list(await ask('packs')), here = all.filter(p => pageOf(`packs/${p.name}.md`)), chosen = all.filter(p => p.chosen && !here.includes(p)), rest = all.filter(p => !here.includes(p) && !chosen.includes(p)), row = p => item(p.title || p.name, [plain(p.about || ''), p.newer ? ' There is a newer one.' : ''], () => show('pack', p.name)), from = h('input', { placeholder: 'https://github.com/NAME/PROJECT', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' }), name = h('input', { autocapitalize: 'none', autocomplete: 'off', placeholder: 'till-receipt' })
    const group = (t, l) => l.length ? h('section', h('h3', t), h('div.items', l.map(row))) : null
    return [h('p', 'A pack is a page that many projects can use, for example about how to save things without losing them.'), group('In this project', here), group('Chosen by the builder', chosen), group(S.copy ? 'Others' : 'On the shelf', rest),
      can() ? h('section', h('h3', 'From somewhere else'), field('Its name', name), field('The folder or address of its project', from), h('button.btn', { press: press(async () => { const n = name.value.trim(), f = from.value.trim(); if (!n) return name.focus(); if (!f) return from.focus(); await act('pack', { name: n, from: f }); name.blur(); from.blur(); document.activeElement?.blur(); show('pack', n) }) }, 'Get it, and read it first')) : null]
  },
}
const pack = {
  title: name => S.shelf.find(p => p.name === name)?.title || upper(name), names: ['packs', 'project'],
  async render(name) {
    const p = list(await ask('packs', { name }))[0]; if (!p) return h('p', 'This pack isn’t known.')
    const here = !!pageOf(`packs/${name}.md`), parts = list(S.status?.parts).filter(x => x.name !== '*'), used = list(p.used_by).map(u => typeof u === 'string' ? { page: u } : u), again = new Set(used.map(u => u.page && !u.project && inPart(u.page)?.name).filter(Boolean)), sel = h('select', parts.map(x => h('option', { value: x.name }, partName(x.name))))
    const which = () => parts.length > 1 ? [sel.value] : parts.map(x => x.name)
    const newer = p.newer && p.different && h('section', h('h3', 'It has changed where it came from'), p.different.slice(0, 60).map(difference), can() && h('div.row', h('button.btn.main', { press: press(async () => { await act('pack', { name, update: true }); say('It is the newest now.'); renew(true) }) }, 'Take over what has changed')), h('p.soft', 'What somebody has changed here stays.'))
    return [plain(p.about || '') && h('p.say', plain(p.about)), newer, p.from && h('p.soft', S.copy ? '' : `From ${p.from}.`),
      used.length ? h('section', h('h3', 'What uses it'), h('ul', used.map(u => h('li', u.page && pageOf(u.page) ? link_(titleOf(u.page), goLine(u.page)) : u.page || '', u.project ? ` in ${u.project}` : ''))), again.size && can() ? h('p', `If it is changed, ${many(again.size, 'part')} ${again.size === 1 ? 'has' : 'have'} to be built again.`) : null) : null,
      list(p.made_with).length ? h('section', h('h3', 'It leads to'), h('ul', p.made_with.map(m => h('li', link_(S.shelf.find(x => x.name === m)?.title || m, () => show('pack', m)))))) : null,
      can() && h('div', parts.length > 1 && field('For which part', sel), h('div.row', h('button.btn' + (here ? '' : '.main'), { press: press(async () => { await act('pack', { name, keep: true, parts: which() }); say(`${p.title} is kept. Every builder uses it from now on.`) }) }, 'Keep it'), h('button.btn', { press: press(async () => { await act('pack', { name, keep: false, parts: which() }); say(`The page says now that it is made without ${p.title}.`) }) }, 'Not wanted'), p.newer && !p.different && h('button.btn', { press: press(async () => { await act('pack', { name, update: true }); say('It is the newest now.') }) }, 'Take over what has changed'))),
      h('section', h('h3', 'What it says'), h('div.text', p.text || ''))]
  },
}

/* ---------- the work, and what it cost ---------- */
const ENDED = { waiting: 'Waiting', running: 'Going on', done: 'Finished', failed: 'Failed', stopped: 'Stopped', cut_off: 'Cut off', asking: 'Waits for you' }
const advice = why => /not logged in|\/login|signed in/i.test(why || '') ? ['Claude Code isn’t signed in. Type ', h('code', 'claude'), ' in a terminal once and sign in there. Then try again.'] : /limit|quota|429/i.test(why || '') ? 'A limit was reached. Try again later, or choose another worker or a higher amount.' : /not found|ENOENT|127/i.test(why || '') ? 'The worker couldn’t be started. Look whether it is installed, or choose another one when you try again.' : 'Try it again, or look at what the worker answered.'
const kindName = j => jobName(j).replace(/^Ask others$/, 'Asked others' + (list(j.pages).length ? ' about ' + j.pages.map(titleOf).join(', ') : ''))
/** Which Harbour dispatch a job is linked to, and how its Stop stands, in a few words. Empty for any other job. */
export const harbourLine = j => !j?.harbour ? '' : [j.harbour.dispatch_id ? `Harbour dispatch ${j.harbour.dispatch_id}` : S.copy ? 'done by Harbour' : 'Harbour, not linked to a dispatch yet', list(j.harbour.refused).length ? `refused: ${list(j.harbour.refused).join(', ')}` : '', j.harbour.stop === 'asked' ? 'Stop asked, not confirmed yet' : j.harbour.stop === 'confirmed' ? 'Stop confirmed' + (j.harbour.confirmed ? ' ' + day(j.harbour.confirmed) + ', ' + clock(j.harbour.confirmed) : '') : ''].filter(Boolean).join('; ')
async function refuseLink(j) {
  if (!await agree({ title: `Not dispatch ${j.harbour.dispatch_id}?`, says: ['This job is no longer linked to that dispatch, and nothing that names it is used. The job waits until the driver names the right one.', 'That can only be done while nothing that came back has been taken in.'], yes: 'Not this dispatch' })) return
  const r = await act('refuse', { number: j.number }); say(`The link to dispatch ${r.refused} was refused. Job ${j.number} waits for the right one.`)
}
const jobRow = j => item(kindName(j), [h('span' + (j.state === 'failed' ? '.red' : ''), ENDED[j.state] || j.state), j.harbour ? `, ${harbourLine(j)}` : '', `${j.ended || j.started ? ', ' + day(j.ended || j.started) : ''}, ${j.cost == null ? 'cost not known' : dollars(j.cost)}`, j.state === 'failed' && j.why ? `. ${j.why}` : ''], () => show('job', j.number))
const jobs = {
  title: 'Work and what it cost', names: ['jobs', 'rounds', 'status'],
  async render() {
    const all = list(await ask('jobs')), rounds = list(await ask('rounds').catch(() => null)), s = S.status || {}, max = h('input', { inputmode: 'decimal', autocomplete: 'off', value: s.left != null ? String(s.left) : '' }), bad = all.find(j => j.state === 'failed'), latest = bad && !all.some(j => j.number > bad.number && j.kind === bad.kind && j.part === bad.part)
    return [latest && can() ? h('section', h('p.say', `${kindName(bad)}: that failed.`), h('p', bad.why), h('p', advice(bad.why)), h('div.row', retry(bad, true), h('button.btn', { press: () => show('job', bad.number) }, 'Look at it'))) : null,
      h('p', costOf(all, s)), PAID(),
      rounds.length ? h('section', h('h3', 'Until it’s right'), h('div.items', rounds.slice().reverse().map(r => h('div.item', h('span', h('b', someParts(list(r.parts)) || S.project.name), h('small', `${ENDED[r.state] || r.state}, ${day(r.ended || r.started)}, ${dollars(r.spent)} of ${dollars(r.dollars)}${r.why ? '. ' + r.why : ''}`), can() && h('span.row', r.state === 'asking' && link_('Go on with it', () => show('offer', { kind: 'round', round: r.round })), link_('Put all of it in use', press(() => whole(r, false))), link_('Put back what was before it', press(() => whole(r, true))))))))) : null,
      all.length ? h('section', h('h3', 'Each of them'), h('div.items', all.map(jobRow))) : h('p', 'Nothing has been done here yet.'),
      can() ? h('section', h('h3', 'A budget'), h('p', 'What may be spent from now on. What fits into it needs no asking on the command line, and what doesn’t is refused.'), field('In dollars', max), h('div.row', h('button.btn', { press: press(async () => { const n = parseFloat(max.value.replace(',', '.')); if (!(n >= 0)) return max.focus(); if (await agreeing(agreed => act('budget', { dollars: n, ...(agreed.length && { agreed }) }), [], { budget: n })) { max.blur(); await load(); renew(true); say(`${dollars(n)} may be spent from now on.`) } }) }, 'Set it'), s.left != null && h('button.btn', { press: press(async () => { await act('budget', { dollars: null }); await load(); renew(true); say('There is no budget any more.') }) }, 'End it'))) : null]
  },
}
async function whole(r, before) {
  if (!await agree({ title: before ? 'Put back everything from before?' : 'Put all of it in use?', says: [before ? 'All parts that were in use before this work take their place again.' : 'All parts that were made in this work are used together.'], yes: before ? 'Put it back' : 'Use it' })) return
  if (await agreeing(agreed => act('use', { round: r.round, ...(before && { before: true }), ...(agreed.length && { agreed }) }))) say(before ? 'What was there before is in use again.' : 'All of it is in use.')
}
const retry = (j, main) => ['build', 'check', 'light', 'explain', 'read', 'sort'].includes(j.kind) && h('button.btn' + (main ? '.main' : ''), { press: () => show('offer', { kind: j.kind, ...(j.part != null && { parts: [j.part] }), ...(list(j.pages).length && { pages: j.pages }) }) }, 'Try again')
const job = {
  title: () => 'The work', names: ['job', 'jobs'],
  async render(number) {
    const r = await ask('job', { number }), j = r?.job || list(await ask('jobs').catch(() => null)).find(x => x.number === number); if (!j) return h('p', 'It isn’t known what this was.')
    const going = j.state === 'running' || j.state === 'waiting', files = [...list(r?.files)].sort((a, b) => a.when < b.when ? 1 : -1)
    return [h('p.say', going ? doing(j) : `${kindName(j)}: ${(ENDED[j.state] || j.state).toLowerCase()}.`), j.state === 'failed' || j.state === 'cut_off' ? [h('p', j.why), h('p', advice(j.why))] : j.why && h('p', j.why),
      h('dl', h('dt', 'By'), h('dd', [j.worker, j.model].filter(Boolean).join(', ') || 'not known'), h('dt', 'Begun'), h('dd', j.started ? upper(day(j.started)) + ', ' + clock(j.started) : 'Not yet'), h('dt', going ? 'So far' : 'It took'), h('dd', going ? h('span', { 'data-since': j.started }, span(Date.now() - new Date(j.started))) : j.ended ? span(new Date(j.ended) - new Date(j.started)) : 'not known'), h('dt', 'It cost'), h('dd', dollars(j.cost) + (j.dollars != null ? `, of at most ${dollars(j.dollars)}` : '')), j.harbour && [h('dt', 'Harbour'), h('dd', harbourLine(j))]), PAID(),
      going ? h('p', S.status?.stays === false ? 'Keep this window open until it is finished.' : 'You can close the window meanwhile.') : null,
      can() && h('div.row', going && h('button.btn', { press: press(() => act('stop', { number: j.number })) }, 'Stop'), going && j.harbour?.dispatch_id && h('button.btn', { press: press(() => refuseLink(j)) }, 'Not this dispatch'), ['failed', 'cut_off', 'stopped'].includes(j.state) && retry(j, true), j.kind === 'build' && !going && !j.in_use && j.state !== 'failed' && h('button.btn', { press: press(async () => { if (await agreeing(agreed => act('use', { part: j.part, number: j.number, ...(agreed.length && { agreed }) }))) say('This one is in use now.') }) }, 'Put this one in use')),
      files.length ? h('section', h('h3', 'Files it has written'), h('div.items', files.slice(0, 200).map(f => h('div.item', h('span', h('b', f.name), h('small', size(f.size), f.when && [', ', h('span', { 'data-ago': f.when }, span(Date.now() - new Date(f.when)) + ' ago')])))))) : null,
      j.tests && list(j.tests.not_ok).length ? h('section', h('h3', 'What the project’s tests say'), h('ul', j.tests.not_ok.map(t => h('li', t)))) : null,
      r?.notes && h('section', h('h3', 'The builder’s notes'), h('div.text', r.notes)), r?.answer && h('section', h('h3', 'What it answered'), h('div.text', r.answer)), r?.message && !S.copy && h('details', h('summary', 'What it was told'), h('div.text', r.message))]
  },
}
const size = n => n == null ? '' : n < 1000 ? n + ' bytes' : n < 1e6 ? Math.round(n / 1000) + ' kB' : (n / 1e6).toFixed(1) + ' MB'
const explained = {
  title: 'Explained in short', names: ['explained'],
  async render() { const e = await ask('explained'); return [e ? [h('div.text.large', e.text), h('p.soft', upper(day(e.when)))] : h('p', 'Nobody has explained it yet.'), !S.copy && h('button.btn', { press: () => show('offer', { kind: 'explain' }) }, e ? 'Explain it again' : 'Have it explained')] },
}

/* ---------- other projects, and settings ---------- */
const settings = {
  title: 'Settings', names: ['settings'],
  async render() {
    const s = await ask('settings') || {}, w = s.workers || {}, box = h('input', { type: 'checkbox', checked: !!s.messages }), role = (k, t) => { const v = w[k] || {}; return h('section', h('h3', t), h('p', v.command ? h('code', v.command) : v.kind === 'claude' ? 'Claude Code' : 'You haven’t chosen: what the project names, or else Claude Code', v.model && `, ${v.model}`)) }
    box.onchange = () => press(async () => { if (box.checked && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); await act('settings', { workers: w, messages: box.checked }); S.settings = { ...s, messages: box.checked }; if (box.checked && (!('Notification' in window) || Notification.permission !== 'granted')) say('This browser doesn’t show messages for the window.', 'Allow them for this address in the browser’s own settings. When the window is closed, the app tells you itself.') })(box)
    return [role('build', 'Who builds'), role('check', 'Who checks and reads'), h('p.soft', s.found ? `Claude Code ${s.found} is on this computer.` : 'Claude Code isn’t on this computer.', ' Another worker or model is chosen beside Start, whenever something is built or checked.'), h('label.pick', box, 'Tell me with a message from the computer when work is finished or needs me')]
  },
}

/* ---------- the workbench, where the plain view shows it ---------- */
const bench = { title: a => titleOf(a.page) + ', held to the light', names: [], render({ page, thing }, body) { const el = h('div.benchbox'); body.append(el); openBench(el, page, thing) } }

export const views = { start, bench, menu, find, decide, part, different, opened, offer, say: saying, notso, accept, changes, versions, packs, pack, jobs, rounds: jobs, job, explained, projects, settings, edit: editView, move: moveView, remove: removeView, said: saying, status: menu, project: menu }
