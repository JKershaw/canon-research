// The one next step, and what has happened: sentences that the app writes from what it knows.
import { inUse, lineState, lightOf, ownStays } from './model.js'
import { isPack } from './pages.js'
import { neighbours } from './parts.js'

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
export const count = n => WORDS[n] ?? String(n)
const Up = s => s[0].toUpperCase() + s.slice(1)
export const list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1))
/** Parts in a sentence: up to three by name, and more than that only counted. `of` is how many there are in all. */
const some = (names, of) => names.length > 3 ? `${names.length === of ? 'all ' : ''}${count(names.length)} parts` : list(names)
export const dollars = n => `$${n.toFixed(2)}`
const KIND = { build: 'Building', check: 'Checking', read: 'Reading', sort: 'Sorting', say: 'Taking in what you said about', light: 'Asking others about', explain: 'Explaining' }

/** What a project of somebody else's is, where it is from and of which day. */
export function whatThisIs(m) {
  const { asOf, branch } = m.source, day = asOf && new Date(asOf).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  return `This is ${m.pages.get(m.first).title}, from ${m.place.replace(/^https:\/\//, '')}${branch ? `, branch ${branch}` : ''}, ${day ? `as it was on ${day}` : 'as it came with the app'}, and it is only for looking.`
}
/** What others found when they tried the lines, or nothing if nobody has. */
function found(o) {
  const n = state => o.list.flatMap(s => s.lines).filter(l => l.answer !== undefined && lineState(l) === state).length, good = n('done'), bad = n('not_true'), open = n('to_look_at')
  const said = [good && `${good} ${good === 1 ? 'is' : 'are'} true`, bad && `${bad} ${bad === 1 ? 'isn\'t' : 'aren\'t'} yet`, open && `about ${open} nobody could tell`].filter(Boolean)
  return said.length ? ` Others have tried its lines: ${list(said)}.` : ''
}
/** The pages that lie loose in a folder, as a question. */
const areThese = pages => { const names = pages.map(p => p.title); return `There ${names.length === 1 ? 'is a page' : 'are pages'} here: ${list(names.length > 6 ? [...names.slice(0, 5), `${count(names.length - 5)} more`] : names)}. ${names.length === 1 ? 'Is it' : 'Are they'} your description?` }

/** How many lines somebody has changed since it was built, or null if it is something else, or nobody knows. */
function whatChanged(s, others) {
  const n = others?.get(s.part.name)?.length
  return n ? `You changed ${n === 1 ? 'one line' : `${count(n)} lines`} since this was built. Build it again.` : null
}
export function nextStep(m, o, { page, fresh, open, problem, others } = {}) {
  const step = (text, button = null, to = null) => ({ text, button, to })
  if (m.loose.length) return step(areThese(m.loose))
  if (m.kind !== 'described') return {
    unclear: step('It isn\'t clear which page is about the whole. Choose one.', null, null),
    empty: m.looking ? step('There is no description in this project.') : step('What would you like to make?'),
    software: step('There is software in this folder and no description yet. Nothing that is there will be touched. What is this software for, in one sentence?'),
    elsewhere: step('This folder has nothing to do with software. Which folder do you want to use?', null, { show: 'projects' }),
  }[m.kind]
  const title = m.pages.get(m.first).title
  const under = id => { for (let p = id; p; p = m.parent.get(p)) if (p === page) return true; return !page }
  let parts = o.list
  if (page) {
    parts = parts.filter(s => s.part.pages.some(under))
    if (!parts.length) return isPack(page) ? step('This is a pack. The parts that are made with it follow it.') : step('No part is made from this page. Only its words can be looked at.')
  }
  const name = s => (s.part.whole || !m.whole ? title : s.part.name)
  const has = s => s.part.name
  const about = (job) => !page || parts.some(s => s.part.name === job.part) || job.pages?.some(under)
  const busy = new Set(m.jobs.filter(j => ['waiting', 'running'].includes(j.state)).map(j => j.part))
  const call = part => (part === '*' || !part ? title : m.whole ? part : title)
  if (m.looking) {
    const what = page ? '' : whatThisIs(m) + ' '
    // A newcomer sees at once that some lines are true and some aren't yet, whether or not the newest could be fetched.
    const first = page ? null : o.list.flatMap(s => s.lines).find(l => lineState(l) === 'not_true')
    const whole = more => step(what.trim() + found(o) + more, first ? 'Look at one that isn\'t true yet' : null, first ? { go: `${first.page}:${first.number}` } : null)
    if (problem && !page) return whole(` ${problem.message.replace(/[^.!?]$/, '$&.')} This is how it was before. Fetch it again when that is mended.`)
    if (fresh.lines) return step(`${what}${Up(count(fresh.lines))} ${fresh.lines === 1 ? 'line is' : 'lines are'} new since you last looked.`, 'Show what has changed', { show: 'changes' })
    if (page && parts.every(s => s.state === 'unknown')) return step('It isn\'t known what was built from this page, and what is true.')
    if (!page) return whole('')
  }

  if (!m.looking) {
    // After another check, nobody needs what the one before had left to go through.
    const over = j => j.kind === 'sort' ? m.jobs.some(k => k.kind === 'check' && k.number > j.number) : j.kind === 'say' && !m.said.some(s => s.state === 'waiting')
    const failed = m.jobs.findLast(j => ['failed', 'cut_off'].includes(j.state) && !over(j) && about(j) && !m.jobs.some(k => k.number > j.number && k.kind === j.kind && (k.part ?? null) === (j.part ?? null)) && !busy.has(j.part))
    if (failed?.kind === 'sort') return step(`Nobody went through what was found${failed.why ? `: ${failed.why.trim().replace(/[^.!?]$/, '$&.')}` : '.'} What was found is kept.`, 'Try again', { offer: { kind: 'sort' } })
    if (failed) return step(`${KIND[failed.kind] ?? 'Working on'} ${call(failed.part)} ${failed.state === 'failed' ? 'failed' : 'was cut off'}${failed.why ? ': ' + failed.why : '.'}`, 'Try again', { offer: { kind: failed.kind, ...(failed.kind === 'say' ? { text: m.said.findLast(s => s.state === 'waiting').text } : {}), ...(failed.part ? { parts: [failed.part] } : {}), ...(failed.pages ? { pages: failed.pages } : {}) } })
    // A round that waited goes on before anything else, once everything that it asked has been answered.
    const asking = !page && m.rounds.at(-1)?.state === 'asking' ? m.rounds.at(-1) : null
    if (asking && !m.decide.some(i => ['open', 'later'].includes(i.state) && i.must !== false && i.job && m.job(i.job)?.round === asking.round)) return step('Everything that the round waited for is answered.', 'Go on with it', { offer: { kind: 'round', round: asking.round } })
    // A part that is to be mended is built first. Nothing says that it is built and to open it while that is due.
    const mending = parts.filter(s => s.use && !s.part.whole && !busy.has(s.part.name) && s.lines.some(l => l.mend && lineState(l) === 'not_true'))
    if (mending.length) {
      const n = mending.reduce((a, s) => a + s.lines.filter(l => l.mend && lineState(l) === 'not_true').length, 0)
      return step(`${Up(count(n))} ${n === 1 ? 'line' : 'lines'} in ${some(mending.map(name))} ${n === 1 ? 'isn\'t' : 'aren\'t'} true, and the software is to be mended. Build ${mending.length === 1 ? name(mending[0]) : 'them'} again.`, `Build ${mending.length === 1 ? name(mending[0]) : 'them'}`, { offer: { kind: 'build', parts: mending.map(has) } })
    }
    const unseen = parts.find(s => s.use && !s.use.opened && s.use.worker && !mending.includes(s))
    if (unseen) return step(`${Up(name(unseen))} is built. Open it.`, 'Open', { open: has(unseen) })
    const waits = parts.map(s => m.jobs.findLast(j => j.kind === 'build' && j.part === s.part.name && j.state === 'done')).find(j => j && !j.in_use && !j.was_in_use && !(j.round && m.jobs.some(k => k.round === j.round && k.part === j.part && k.in_use)) && !busy.has(j.part) && !m.rounds.some(r => r.round === j.round && ['running', 'waiting'].includes(r.state)) && !(j.round && m.decide.some(i => i.kind === 'round' && i.round === j.round)))
    if (waits) return step(`A new build of ${call(waits.part)} is finished and isn't in use yet. What is in use stays until you decide.`, 'Look at it', { show: 'jobs' })
  }
  if (open.length && !m.looking) {
    const mine = page ? open.filter(i => i.about?.some(a => a.page && under(a.page))) : open
    if (mine.length) return step(`${Up(count(mine.length))} ${mine.length === 1 ? 'thing is' : 'things are'} yours to decide.${mine.length > 1 ? ' Look at the first one.' : ''}`, mine.length > 1 ? 'Look at the first one' : 'Look at it', { show: 'decide' })
  }
  if (!m.looking) {
    if (fresh.lines) return step(`${Up(count(fresh.lines))} ${fresh.lines === 1 ? 'line is' : 'lines are'} new since you last looked.`, 'Show what has changed', { show: 'changes' })
    const free = parts.filter(s => !busy.has(s.part.name) && !s.part.whole)
    // What was there before the app is tried, and building it again is somebody's own choice.
    const before = s => s.state === 'unknown' || (s.use && !s.use.worker), untried = s => s.lines.some(l => lineState(l) === 'not_checked')
    const changed = free.filter(s => s.state === 'changed' && !before(s)), never = free.filter(s => s.state === 'never_built')
    const wrong = free.filter(s => s.state === 'not_true')
    const build = l => ({ offer: { kind: 'build', parts: l.map(has) } })
    if (changed.length) return step(changed.length === 1 ? whatChanged(changed[0], others) ?? `${Up(changed[0].why)} Build ${name(changed[0])} again.` : `${Up(count(changed.length))} parts have changed since they were built${changed.length > 3 ? '' : ': ' + list(changed.map(name))}.`, changed.length === 1 ? `Build ${name(changed[0])}` : 'Build them again', build(changed))
    if (never.length && m.own) return step(ownStays(m), `Build ${never.length === 1 ? name(never[0]) : title}`, build(never))
    if (never.length) return step(never.length === 1 ? `${Up(name(never[0]))} isn't built yet.` : never.length === m.parts.length ? 'Nothing is built yet.' : `${Up(count(never.length))} parts aren't built yet${never.length > 3 ? '' : ': ' + list(never.map(name))}.`, never.length === 1 ? `Build ${name(never[0])}` : 'Build them', build(never))
    const mine = wrong.find(before), at = mine?.lines.find(l => lineState(l) === 'not_true')
    if (at) return step(`${Up(count(mine.lines.filter(l => lineState(l) === 'not_true').length))} ${mine.lines.filter(l => lineState(l) === 'not_true').length === 1 ? 'line' : 'lines'} in ${name(mine)} ${mine.lines.filter(l => lineState(l) === 'not_true').length === 1 ? 'isn\'t' : 'aren\'t'} true.`, 'Look at the first one', { go: `${at.page}:${at.number}` })
    if (wrong.length) { const n = wrong.reduce((a, s) => a + s.lines.filter(l => lineState(l) === 'not_true').length, 0); return step(n ? `${Up(count(n))} ${n === 1 ? 'line' : 'lines'} in ${some(wrong.map(name))} ${n === 1 ? 'isn\'t' : 'aren\'t'} true.` : wrong[0].why, 'Build ' + (wrong.length === 1 ? name(wrong[0]) : 'them') + ' again', build(wrong)) }
    const wholeWrong = parts.find(s => s.part.whole && s.state === 'not_true')
    if (wholeWrong) { const l = wholeWrong.lines.find(l => lineState(l) === 'not_true'); return step(`About the whole: ${wholeWrong.why}`, 'Look at it', { go: l ? `${l.page}:${l.number}` : m.first }) }
    const there = free.filter(s => before(s) && s.lines.length && !s.lines.some(l => l.answer !== undefined))
    if (there.length) return step(`${Up(some(there.map(name), m.parts.length))} ${there.length === 1 ? 'is' : 'are'} there already, and nobody has tried ${there.length === 1 ? 'it' : 'them'} yet.`, there.length === 1 ? `Check ${name(there[0])}` : 'Check them', { offer: { kind: 'check', parts: there.map(has) } })
    const check = parts.filter(s => (s.state === 'not_checked' || (s.state === 'changed' && before(s) && untried(s))) && !busy.has(s.part.name))
    if (check.length) return step(check.length === 1 ? `${Up(name(check[0]))} isn't checked yet. ${check[0].why}` : `${Up(count(check.length))} parts have lines that nobody has tried${check.length > 3 ? '' : ': ' + list(check.map(name))}.`, check.length === 1 ? `Check ${name(check[0])}` : 'Check them', { offer: { kind: 'check', parts: check.map(has) } })
    // What was built again can have broken what is beside it.
    const lastly = (kind, part) => m.jobs.findLast(j => j.kind === kind && j.part === part && j.state === 'done')?.number ?? 0
    const again = m.parts.filter(p => { const u = inUse(m, p.name); return u && m.jobs.some(j => j.kind === 'build' && j.part === p.name && j.number < u.number && j.was_in_use) })
    const beside = parts.filter(s => s.use && !busy.has(s.part.name)).map(s => ({ s, by: again.filter(p => p.name !== s.part.name && (neighbours(m, s.part).includes(p.name) || neighbours(m, p).includes(s.part.name)) && inUse(m, p.name).number > Math.max(lastly('check', s.part.name), s.use.number)) })).filter(b => b.by.length)
    if (beside.length) return step(`${Up(some([...new Set(beside.flatMap(b => b.by.map(p => p.name)))]))} ${beside.flatMap(b => b.by).length === 1 ? 'was' : 'were'} built again, and something beside may have stopped working.`, beside.length > 3 ? 'Check them' : `Check ${list(beside.map(b => name(b.s)))}`, { offer: { kind: 'check', parts: beside.map(b => has(b.s)), again: true } })
    // What uses a part that was replaced is tried again, also what was true before.
    const other = free.filter(s => s.state === 'perhaps_changed' && s.replaced.length)
    if (other.length) return step(other.length === 1 ? `${Up(some(other[0].replaced))}, which ${name(other[0])} uses, ${other[0].replaced.length === 1 ? 'is another one' : 'are others'} now. Something may have stopped working, so check it again.` : `Something may have stopped working in ${some(other.map(name))}: parts that they use are others now.`, other.length === 1 ? `Check ${name(other[0])}` : 'Check them', { offer: { kind: 'check', parts: other.map(has), again: true } })
    const perhaps = free.filter(s => s.state === 'perhaps_changed')
    if (perhaps.length) return step(`The page about the whole, or about how the parts meet, has changed. You decide whether ${some(perhaps.map(name))} ${perhaps.length === 1 ? 'has' : 'have'} to be built again.`, 'Choose', build(perhaps))
    const look = parts.find(s => s.state === 'to_look_at')
    if (look) { const l = look.lines.find(l => lineState(l) === 'to_look_at'); return step('There is a line that only you can judge.', 'Look at it', { go: `${l.page}:${l.number}` }) }
  }
  const loose = [...m.pages.keys()].filter(under).map(id => ({ id, l: lightOf(m, id) })).filter(x => x.l && !x.l.stale && x.l.loose >= 0.25).sort((a, b) => b.l.loose - a.l.loose)[0]
  if (loose) return step(`Others understood ${m.pages.get(loose.id).title} in different ways.`, 'Look at it', { go: loose.id })
  if (m.looking) return step('This is only for looking. Nothing in it can be changed here.')
  if (busy.size) return step('Work is going on. Nothing else has to be done until it is finished.')
  return step('Everything is true. Use it, and say what you miss.')
}

/** Three or four sentences about what has happened since `since`. */
export function happened(m, o, since) {
  const out = [], late = m.jobs.filter(j => j.ended && (!since || j.ended > since))
  const title = m.pages.get(m.first)?.title ?? 'It'
  const call = part => (part === '*' || !part || !m.whole ? title : part)
  const built = [...new Set(late.filter(j => j.kind === 'build' && j.state === 'done' && j.worker).map(j => call(j.part)))]
  const tried = [...new Set(late.filter(j => j.kind === 'check' && j.state === 'done').map(j => call(j.part)))]
  const n = o.list.reduce((a, s) => { for (const l of s.lines) { if (l.answer === undefined && !l.accepted) continue; a.all++; if (l.accepted || l.answer === true) a.good++ } return a }, { all: 0, good: 0 })
  if (built.length) out.push(`${Up(some(built))} ${built.length === 1 ? 'was' : 'were'} built.`)
  if (tried.length) out.push(`${Up(some(tried))} ${tried.length === 1 ? 'was' : 'were'} tried: ${n.good} of ${n.all} lines are true or accepted.`)
  const short = t => { const s = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'); return s.length > 90 ? s.slice(0, 87).replace(/\s\S*$/, '') + '…' : s }
  if (late.some(j => j.kind === 'build' || j.kind === 'check')) {
    const all = o.list.flatMap(s => s.lines), news = all.filter(l => l.answer === true && l.before !== undefined && l.before !== true), lost = all.filter(l => l.before === true && (l.answer === false || l.answer === null))
    if (news.length) out.push(`${news.length === 1 ? 'This is true now and wasn\'t before' : `${Up(count(news.length))} lines are true now that weren't before, such as`}: "${short(news[0].text)}"`)
    if (lost.length) out.push(`${lost.length === 1 ? 'This was true and isn\'t any more' : `${Up(count(lost.length))} lines were true and aren't any more, such as`}: "${short(lost[0].text)}"`)
  }
  // Everything that somebody has said is told once it is right. Of several things that were said at once, only those that are.
  const settled = [], told = new Set()
  for (const s of m.said) {
    if (s.state !== 'settled' || !s.settled || (since && s.settled <= since) || told.has(s)) continue
    const all = m.said.filter(x => x.text === s.text && Math.abs(new Date(x.when) - new Date(s.when)) < 1000), day = new Date(s.when).toLocaleDateString('en-GB', { weekday: 'long' })
    if (all.every(x => x.state === 'settled')) { for (const x of all) told.add(x); settled.push(`On ${day} you said: "${short(s.text)}" That is right now.`) }
    else settled.push(`Of what you said on ${day}, this is right now: "${short(m.decide.find(i => i.number === s.thing)?.text ?? [s.about ?? []].flat()[0]?.line ?? s.text)}"`)
  }
  const paid = late.filter(j => typeof j.cost === 'number'), secret = late.filter(j => j.cost == null && j.worker).length
  if (paid.length || secret) out.push(paid.length ? `It cost ${dollars(paid.reduce((a, j) => a + j.cost, 0))}, as the worker reports${secret ? `, and for ${count(secret)} more it isn't known` : ''}.` : 'What it cost isn\'t known.')
  const failed = late.filter(j => j.state === 'failed')
  if (failed.length && out.length < 4) out.push(`${Up(count(failed.length))} ${failed.length === 1 ? 'piece' : 'pieces'} of work failed.`)
  // At most four: what it cost comes last, and what is lost isn't left out.
  return [...(out.length > 4 ? [...out.slice(0, 3), out.find(s => /^It cost|^What it cost/.test(s)) ?? out[3]] : out), ...settled]
}
