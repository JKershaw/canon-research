// Whatever has an AI do work: what it will do and cost, who agrees to that, and waiting for what comes of it.
import { Refusal, inBrowser } from './project.js'
import { print, live, attended, yes, question } from './terminal.js'
import { money, paid, many, list, minutes, since, doing, going, ENDED, plain, harbourText } from './show.js'

const sleep = ms => new Promise(done => setTimeout(done, ms))
const FLAGS = { cost: 'yes', trust: 'trust', replace: 'replace' }
const WHAT = {
  cost: one => `It can cost up to ${money(one.dollars)}.`,
  trust: one => `This command runs on this computer: ${one.command}`,
  replace: one => `These files aren't from the app, or have changed since, and are replaced: ${list((one.files ?? []).slice(0, 12))}${one.files?.length > 12 ? ' and more' : ''}`,
}
const ASK = { cost: 'Agree to that and start?', trust: 'Run it?', replace: 'Replace them?' }
const NEXT = { cost: '`--yes` agrees to the cost. A person decides about money, so ask for one amount, set it with `canon budget DOLLARS --yes`, and work within it.', trust: '`--trust` agrees to running that command.', replace: '`--replace` agrees to replacing them.' }

/** Who agreed to what: from what was typed, or from somebody who is there. Refuses if anything is missing. */
export async function agree(needs, about, options, said) {
  const what = need => said ?? WHAT[need](about)
  const missing = needs.filter(need => !options[FLAGS[need]])
  if (missing.length && attended()) {
    // What is asked last is the money, when everything else is clear.
    for (const need of missing.sort((a, b) => (a === 'cost') - (b === 'cost'))) {
      print('', what(need))
      if (!await yes(said && need === 'cost' ? 'Agree to that?' : ASK[need])) throw new Refusal(need, 'Nothing was started or changed.', 'When you want it, type the same again.', about)
    }
  } else if (missing.length) {
    const cost = needs.includes('cost') || !about.dollars ? '' : ` It can cost up to ${money(about.dollars)}.`
    throw new Refusal(missing[0], `Nobody has agreed to this yet, so nothing was started or changed. Missing: ${list(missing.map(need => `--${FLAGS[need]}`))}. ${missing.map(what).join(' ')}${cost}`, missing.map(need => NEXT[need]).join(' '), about)
  }
  return needs
}

/** Does something that may be refused until somebody agrees. */
export async function agreeing(options, f) {
  const agreed = []
  for (;;) {
    try { return await f(agreed) } catch (error) {
      if (!FLAGS[error.code] || agreed.includes(error.code)) throw error
      const { dollars, command, files } = error
      const about = JSON.parse(JSON.stringify({ dollars, command, files }))
      agreed.push(...await agree([error.code], about, options, error.message + (dollars == null || error.message.includes('from now on') ? '' : ` ${money(dollars)} may be spent then, if you agree.`)))
    }
  }
}

const rowOf = (job, name) => `  ${doing({ ...job, part: job.part }, name)}${job.pages ? ` about ${many(job.pages.length, 'page')}` : ''}: ${[job.worker, job.model].filter(Boolean).join(', ')}, at most ${money(job.dollars)} and ${minutes(job.minutes)}`

/** What the other way costs, for each part that can be changed as well as made anew. */
const otherWays = (jobs, name) => [...new Map(jobs.filter(job => job.other).map(job => [job.part, job])).values()].map(({ part, last, other }) => {
  const changing = other.way === 'change', made = changing ? last : other.last
  const cost = other.last?.dollars != null ? `It was ${money(other.last.dollars)} the last time.` : changing && made?.dollars != null ? 'Elsewhere that was a quarter to a third of making it.' : 'It wasn\'t done here before.'
  return `  \`${changing ? '--change' : '--new'}\` ${changing ? `has ${name(part)} changed` : `makes ${name(part)} anew`} instead, for at most ${money(other.dollars)}. ${cost}`
})

const WHO = { build: 'builder', check: 'checker' }
const fromWords = folder => folder.from === null ? 'empty' : folder.from === 'here' ? 'as it lies in the project' : `build ${folder.from}`
const naming = (paths, most = 3) => paths.length > most ? `${list(paths.slice(0, most))} and ${paths.length - most} more` : list(paths)
/** What goes out to one worker, in a few rows, or file by file. */
export function goesRows(job, name, { files = false } = {}) {
  const g = job.goes
  if (!g) return []
  const rows = [`What goes out to the ${WHO[job.kind]} of ${name(job.part)}:`]
  rows.push(`  canon/: ${many(g.pages.length, 'page')}${job.kind === 'build' ? `, shelf/: ${many(g.packs.length, 'pack')}${g.packs.length ? ` (${naming(g.packs, 6)})` : ''}, lines.json: ${many(g.lines, 'line')}` : `, tries/: empty. The part has ${many(g.lines, 'line')}`}`)
  for (const folder of g.folders) {
    const kept = [folder.notes.length && `with notes or decisions: ${naming(folder.notes)}`, folder.tests.length && `with ${many(folder.tests.length, 'test')}: ${naming(folder.tests)}`].filter(Boolean)
    rows.push(`  ${folder.at}: ${fromWords(folder)}${folder.from === null && !folder.files.length ? '' : ', ' + many(folder.files.length, 'file')}${kept.length ? ', ' + kept.join(', ') : ''}${folder.left.length ? `. Left out: ${naming(folder.left)}` : ''}`)
    if (files) rows.push(...folder.files.map(one => `    ${folder.at}${one}`), ...folder.left.map(one => `    left out: ${folder.at}${one}`))
  }
  // Everything else that the worker finds in its folder: canon.json, what comes with the pages and the packs, lines.json and shelf/packs.md.
  const also = g.also ?? []
  if (files) rows.push(...g.pages.map(one => `    canon/${one}`), ...g.packs.map(one => `    shelf/${one}.md`), ...also.map(one => `    ${one}`))
  else if (also.length) rows.push(`  Also: ${naming(also, 4)}`)
  const missing = g.missing.map(one => one.part ? `${name(one.part)} isn't built, so it doesn't go along` : `${one.page} leads to ${one.to}, which isn't there`)
  if (missing.length) rows.push(`  Missing: ${missing.join('. ')}.`)
  return rows
}

/** Says what would be done, has somebody agree, and starts it: { jobs, round, sorts }. */
export async function begin(project, input, options, name) {
  await project.start()
  const offer = await project.ask('offer', input)
  print(offer.says.map(plain), '')
  // Several of the same kind are one row, so that a large check can still be read.
  const rows = new Map()
  for (const job of offer.jobs) { const row = rowOf(job, name); rows.set(row, (rows.get(row) ?? 0) + 1) }
  print([...rows].map(([row, times]) => times > 1 ? `${row}, ${times} times` : row))
  print(otherWays(offer.jobs, name))
  // A check in several goes sends the same to each of them, and that is said once.
  const blocks = new Map()
  for (const job of offer.jobs) if (job.goes) { const rows = goesRows(job, name, { files: !!options.inputs }), key = rows.join('\n'); blocks.set(key, [rows, (blocks.get(key)?.[1] ?? 0) + 1]) }
  for (const [rows, times] of blocks.values()) print('', times > 1 ? [rows[0].replace(/:$/, `, the same for each of its ${times} goes:`), ...rows.slice(1)] : rows)
  if (options.inputs) { print('', 'Nothing was started.'); return { jobs: [], shown: true } }
  print('', `At most ${money(offer.dollars)} and ${minutes(offer.minutes)} for all of it.${offer.last ? ` Last time: ${paid(offer.last.dollars)}, ${minutes(offer.last.minutes)}.` : ' This wasn\'t done here before.'}`)
  if (!offer.needs.includes('cost')) print(input.round != null ? 'It goes on with what is left of its money, which was agreed to.' : 'It fits into the budget, so nobody has to agree again.')
  else print('It is what the worker reports. With a subscription, such as Claude Pro, you don\'t pay it on top: it counts towards that and isn\'t charged.')
  let about = { dollars: offer.dollars }
  const others = offer.needs.filter(need => need !== 'cost')
  if (others.length) {
    // Which command or which files it is, only the refusal says.
    for (const need of others) {
      const agreed = offer.needs.filter(one => one !== need)
      let error = null, begun = null
      try { begun = await project.do('start', { offer: offer.offer, agreed }) } catch (one) { error = one }
      if (begun) {
        // This is always refused. If it ever isn't, nothing goes on that nobody has agreed to.
        await project.do('stop', { number: begun.jobs[0] })
        throw new Refusal('failed', 'It was started although nobody had agreed, and was stopped at once.', 'Look at `canon status`, and tell whoever makes the app.')
      }
      if (error.code !== need) throw error
      about = { ...about, ...(error.command ? { command: error.command } : {}), ...(error.files ? { files: error.files } : {}) }
    }
  }
  const agreed = await agree(offer.needs, about, options)
  const begun = await project.do('start', { offer: offer.offer, agreed })
  return { ...begun, sorts: input.kind === 'check' && offer.jobs.some(job => job.kind === 'sort') }
}

const over = one => !['waiting', 'running'].includes(one.state)

/** The jobs with these numbers, also those that are older than the last hundred. */
async function jobsOf(project, numbers, round) {
  const all = await project.ask('jobs')
  if (round != null) return all.filter(job => job.round === round).reverse()
  return Promise.all(numbers.map(async number => all.find(job => job.number === number) ?? (await project.ask('job', { number })).job))
}

export const endedAs = (job, name) => `${job.number}  ${doing(job, name)}: ${ENDED[job.state] ?? job.state}${job.started && job.ended ? ` after ${since(job.started, job.ended)}` : ''}, ${paid(job.cost)}${job.why ? `. ${plain(job.why)}` : ''}${job.harbour ? `${job.why ? '' : '.'} ${harbourText(job).replace(/^./, c => c.toUpperCase())}.` : ''}`

/**
 * Waits for work and says how it goes. `until` is a time at which it stops waiting.
 * Gives { jobs, round, how }, where `how` is `over`, `time` or `left`.
 */
export async function follow(project, { jobs: numbers, round = null, sorts = false }, { until = Infinity, name } = {}) {
  numbers = [...numbers]
  const told = new Map(), first = Math.min(...numbers, Infinity)
  let wake, how = null, asking = null, quiet = 0, lost = 0, said = Date.now(), jobs = [], rounds = null
  const endNews = project.app?.news(() => wake?.())
  // With somebody there, Ctrl+C asks. Without, it ends this command like anything else would, and the work goes on.
  const pressed = () => {
    if (asking) return
    asking = (async () => {
      const answer = await question('\nStop the work, or leave it going? [stop / leave / Enter to keep waiting] ')
      if (/^s/i.test(answer ?? '')) { print('It is being stopped.'); await (round != null || numbers.length === 1 ? project.do('stop', { number: jobs.find(job => !over(job))?.number ?? numbers[0] }) : Promise.all(numbers.map(number => project.do('stop', { number })))).catch(error => print(error.message)) }
      else if (answer === null || /^l/i.test(answer)) how = 'left'
    })().finally(() => { asking = null; wake?.() })
  }
  if (attended()) process.on('SIGINT', pressed)
  try {
    for (;;) {
      try {
        jobs = await jobsOf(project, numbers, round)
        rounds = round != null ? (await project.ask('rounds')).find(one => one.round === round) : null
      } catch (error) {
        // The app has ended while it was waited for. What became of the work stands in the files.
        if (!project.app || error.code !== 'failed' || ++lost > 5) throw error
        if (await project.again()) { await sleep(500); continue }
        print('The app has ended.')
        await project.alone()
        // It still writes down how each of them ended, unless it was ended by force.
        for (let again = 0; again < 40; again++) {
          jobs = await jobsOf(project, numbers, round)
          rounds = round != null ? (await project.ask('rounds')).find(one => one.round === round) : null
          if (jobs.every(over)) break
          await sleep(250)
        }
        for (const job of jobs) if (!over(job) || told.get(job.number) !== job.state) print(over(job) ? endedAs(job, name) : `${job.number}  ${doing(job, name)}: the app was ended by force while this was going on. Its next start ends what is left of it.`)
        return { jobs, round: rounds, how: 'over', gone: true }
      }
      for (const job of jobs) {
        // For Harbour, the link is said as soon as it is there, and again when it changes.
        const now = job.state + (job.state === 'waiting' ? job.why ?? '' : '') + harbourText(job)
        if (told.get(job.number) === now) continue
        told.set(job.number, now)
        if (over(job)) print(endedAs(job, name))
        else if (job.state === 'running') print(`${job.number}  ${doing(job, name)}: begun${job.harbour ? `, ${harbourText(job)}` : ''}`)
        else if (job.why) print(`${job.number}  ${doing(job, name)}: ${plain(job.why)}`)
      }
      if (how) return { jobs, round: rounds, how }
      const left = jobs.filter(job => !over(job))
      if (rounds ? over(rounds) : !left.length) {
        if (!sorts || !jobs.some(job => job.state === 'done')) return { jobs, round: rounds, how: 'over' }
        // After a check somebody goes through what came of it. That is a job of its own, which begins now.
        const sorting = (await project.ask('jobs')).findLast(job => job.kind === 'sort' && job.number > first)
        if (sorting) { if (!numbers.includes(sorting.number)) numbers.push(sorting.number); sorts = false; continue }
        if (++quiet > 12) return { jobs, round: rounds, how: 'over' }
        await sleep(200)
        continue
      }
      if (Date.now() >= until) return { jobs, round: rounds, how: 'time' }
      const row = async job => { const files = job.kind === 'build' && project.app ? (await project.ask('job', { number: job.number }).catch(() => null))?.files ?? [] : []; const last = files.map(file => file.when).sort().at(-1); return `${job.number}  ${doing(job, name)}, ${going(job)}${files.length ? `, ${many(files.length, 'file')}, the last one ${since(last)} ago` : ''}` }
      const loud = !attended() && Date.now() - said > 60000
      if (attended() || loud) { const rows = (await Promise.all(left.slice(0, 3).map(row))).join('; '); if (loud) { said = Date.now(); print(rows) } else live(rows) }
      const pause = Math.min(attended() ? 1000 : 3000, Math.max(0, until - Date.now()))
      await Promise.all([sleep(Math.min(250, pause)), new Promise(done => { const timer = setTimeout(done, pause); wake = () => { clearTimeout(timer); done() } })])
      while (asking) await asking
    }
  } finally { endNews?.(); process.off('SIGINT', pressed); live(''); }
}

/** With WebContainers the app ends with the command that started it, so that one stays. */
export async function stay(project) {
  if (!inBrowser() || !project.child) return
  print('This command stays, because the app ends with it. Ctrl+C ends both.')
  const end = () => project.child.kill('SIGTERM')
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, end)
  await project.ended
}
export { over }
