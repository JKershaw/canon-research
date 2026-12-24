// A whole round: read, build, check, sort, and again until it is right or the money is used.
import { sleep, now, money, many, cents } from './util.js'
import { passes } from './jobs.js'
import { fewEnough, numbersIn } from './building.js'
import { divide, lowest as lowestOf, together, changeCosts } from './money.js'
import { MOST_LINES, answered, someParts } from './offers.js'

/** So often in a row a build is changed, as in the Keeper's `since`. */
const IN_A_ROW = 5
const SIX_HOURS = 6 * 3600000
const PAUSES = [0.5, 1, 2, 5, 10, 20, 30].map(minutes => minutes * 60000)
const key = line => `${line.part} ${line.page}\n${line.text}`
const count = (list, f) => list.filter(f).length
const clock = time => `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`

export async function round(work, t) {
  const { plan } = work, { keeper, p } = t
  const known = await keeper.ask('rounds') ?? []
  const before = plan.waiting
  const kept = { round: before?.round ?? Math.max(0, ...known.map(one => one.round ?? 0)) + 1, parts: plan.parts, dollars: before?.dollars ?? plan.dollars, spent: before?.spent ?? 0, builders: plan.builders, ...(plan.chosen ? { ways: plan.chosen } : {}), started: before?.started ?? now(), ended: null, state: 'running', why: null }
  work.round = kept
  const base = kept.spent
  const tell = async (changes = {}) => {
    Object.assign(kept, changes, { spent: cents(base + work.spent) })
    await t.keep('round', { ...kept })
    t.changed('rounds', 'status')
  }
  await tell()

  // ---- Money and time

  // A worker can go a little over its limit, so a twentieth stays back for that.
  const free = () => plan.dollars * 0.95 - work.spent - work.jobs.filter(job => !job.over).reduce((sum, job) => sum + Math.max(0, job.dollars), 0)
  const jobs = await p.jobs()
  const last = (kind, part, changed = false) => { const job = jobs.filter(one => one.kind === kind && one.state === 'done' && (part === undefined || one.part === part) && (one.from != null) === changed).at(-1); return job?.cost ?? null }
  const aside = (limit, cost) => cost != null ? Math.min(cost * 1.25, limit) : limit / 3
  const costOf = part => { const job = jobs.filter(one => one.kind === 'check' && one.part === part && one.state === 'done'); return job.length && job.at(-1).cost != null ? job.at(-1).cost * Math.ceil(linesOf(part).length / MOST_LINES || 1) : null }
  const setAside = parts => parts.reduce((sum, part) => sum + aside(plan.perCheck.dollars, costOf(part)), 0) + aside(plan.helper.dollars, last('sort'))

  const waits = { now: 0, since: 0, total: 0 }
  const waited = () => waits.total + (waits.now ? Date.now() - waits.since : 0)
  const began = Date.now()
  const fitsTime = () => (Date.now() - began - waited()) / 60000 + plan.turnMinutes <= plan.minutes + 0.01

  /** Sends a message, and tries again when it failed for a reason that passes. */
  async function sender(job, message, more) {
    for (let again = 0; ; again++) {
      const unknown = job.unknown
      const result = await t.send(job, message, more)
      if (!result.failed || result.spent || !passes(result.why) || job.stopped) return result
      const pause = Math.min(PAUSES[Math.min(again, PAUSES.length - 1)], SIX_HOURS - waited())
      if (pause <= 0) return { ...result, why: `${result.why} It was tried again for six hours.` }
      if (result.cost == null) job.unknown = unknown
      const why = `${result.why.split('\n')[0].slice(0, 300)} That passes. It is tried again at ${clock(new Date(Date.now() + pause))}.`
      if (!waits.now++) waits.since = Date.now()
      job.state = 'waiting'
      await t.keep('job', job.number, { state: 'waiting', why })
      await tell({ state: 'waiting', why })
      for (const until = Date.now() + pause; Date.now() < until && !job.stopped;) await sleep(Math.min(500, until - Date.now()))
      if (!--waits.now) { waits.total += Date.now() - waits.since; await tell({ state: 'running', why: null }) }
    }
  }

  // ---- What has come of it so far

  // `wrong` counts how often a line came out wrong of a build, whether it was made anew or changed for new words, `mended` are the lines that somebody has tried to mend,
  // and `todo` holds for each part what is wrong in it at the moment.
  const best = new Map(), answers = new Map(), wrong = new Map(), mended = new Set(), todo = new Map(), remarks = []
  const retried = new Set() // parts that weren't built and were tried again as a whole
  const inUse = new Map(jobs.filter(job => job.kind === 'build' && job.in_use).map(job => [job.part, job.number]))
  let held = null, testsNow = null, testsBefore = null
  const numbers = (without) => [...best].filter(([part]) => part !== without).map(([, job]) => job.number)
  const linesOf = part => plan.before.find(one => one.name === part)?.lines ?? []
  const isBuilt = part => !['never_built', 'unknown'].includes(part.state)

  const score = (list, tests) => ({ tests: tests ? tests.not_ok.length : 0, firm: count(list, one => one.answer === false && one.firm), right: count(list, one => one.answer === true) })
  const better = (one, other) => one.tests !== other.tests ? one.tests < other.tests : one.firm !== other.firm ? one.firm < other.firm : one.right > other.right

  async function finishAll(state, why) {
    if (work.cutOff) [state, why] = ['cut_off', 'The app was ended while this round was going on. What was in use stays in use.']
    else if (work.stopped) [state, why] = ['stopped', `Somebody stopped it. What was in use stays in use.${best.size ? ` Finished and kept: ${best.size > 3 ? `${best.size} parts` : [...best].map(([part, job]) => `${part} (build ${job.number})`).join(', ')}. \`canon use --round ${kept.round}\` puts that in use.` : ''}`]
    await tell({ state, why, ended: state === 'asking' ? null : now() })
    if (!work.cutOff && !work.stopped) t.notify(state === 'asking' ? `${plan.project.name}: the round needs you. ${why}` : `${plan.project.name}: the round is over. ${why ?? ''}`.trim())
  }

  /** How often in a row a build was changed and not made anew. */
  function inARow(number) {
    const from = new Map([...jobs, ...work.jobs.map(job => job.piece.kind === 'build' ? { number: job.number, from: job.piece.from } : job)].map(job => [job.number, job.from]))
    let row = 0
    for (let one = from.get(number); one != null && row < IN_A_ROW; one = from.get(one)) row++
    return row
  }
  /** What is changed in a part, { from, rows, … }, or null if it is made from nothing. */
  function wayOf(part) {
    // First it is what has changed on the pages, and after that what came out wrong.
    if (!todo.has(part)) return plan.ways[part]?.way === 'change' ? plan.ways[part] : null
    // What was mended in vain is built again.
    const rows = todo.get(part), from = best.get(part)?.number ?? inUse.get(part) ?? null
    if (from == null || !rows.length || !fewEnough(rows.length, linesOf(part).length) || rows.some(one => mended.has(key(one))) || inARow(from) >= IN_A_ROW) return null
    return { from, rows: rows.map(one => ({ page: one.page, number: one.part === part ? one.number : null, whole: one.part !== part, is: one.text, saw: one.saw, wrong: true, key: key(one) })) }
  }
  /** What it takes to make a part or to change it. */
  function pieceOf(part) {
    const way = wayOf(part), built = last('build', part)
    return { kind: 'build', limit: plan.perBuild.dollars, ...(way ? { weight: Math.max(1, way.rows.length), before: last('build', part, true) ?? changeCosts(built) } : { weight: linesOf(part).length, before: built }) }
  }
  // Several builders are ordered for the pages as they are now, and not for mending what one of them got wrong.
  const times = part => wayOf(part) && todo.has(part) ? 1 : plan.builders
  const lowest = part => times(part) * lowestOf(pieceOf(part))

  // ---- The steps

  /** Builds these parts, by as many as were ordered, or has them changed, and gives the ones that were finished. */
  async function building(parts) {
    const all = new Map()
    const ordered = parts.flatMap(part => Array.from({ length: times(part) }, () => ({ part, ...pieceOf(part) })))
    divide(ordered, free() - setAside(checkedWith(parts))).forEach((dollars, at) => { ordered[at].dollars = dollars ?? Math.max(0.01, Math.floor(lowestOf(ordered[at]) * 100) / 100) })
    together(ordered)
    for (const part of parts) {
      const list = [], way = wayOf(part)
      for (const row of way?.rows ?? []) if (row.wrong) mended.add(row.key ?? key({ part, page: row.page, text: row.is }))
      for (const piece of ordered.filter(one => one.part === part)) {
        Object.assign(piece, { worker: plan.builder, minutes: plan.minutesEach })
        if (way) Object.assign(piece, { from: way.from, about: numbersIn(way), mending: todo.has(part) })
        const message = piece => t.messageFor(plan, piece, way)
        const job = await t.begin(work, piece, await message(piece))
        list.push(Object.assign(job, { say: message }))
      }
      all.set(part, list)
    }
    const winners = new Map()
    await Promise.all([...all].map(async ([part, list]) => {
      const needs = plan.cfg.parts?.find(one => one.name === part)?.needs ?? []
      await Promise.all(needs.filter(need => all.has(need) && need !== part && !t.waitsFor(plan.cfg, need, part)).flatMap(need => all.get(need)).map(job => job.done))
      await Promise.all(t.buildersOf(needs.filter(need => !all.has(need) && !t.waitsFor(plan.cfg, need, part)), work).map(job => job.done))
      await Promise.all(list.map(async job => {
        const leave = await t.slot(job)
        await t.guarded(job, async () => {
          await t.topUp(job, job.say)
          if (!job.stopped) {
            const finished = [...all].filter(([other]) => other !== part).map(([other, jobs]) => jobs.find(one => one.over && one.state === 'done') ?? best.get(other)).filter(Boolean)
            const names = new Set(finished.map(one => one.part))
            await t.folder(job, [...finished.map(one => one.number), ...[...best].filter(([other]) => other !== part && !names.has(other)).map(([, one]) => one.number)])
          }
          const state = job.stopped ? t.stateOf(job, { how: 'stopped' }) : await t.make(job, sender)
          await t.finish(job, state, job.tests ? { tests: job.tests } : {})
        }, leave)
        await tell()
      }))
      const done = list.filter(job => job.state === 'done')
      if (done.length) winners.set(part, done)
      else remarks.push(`${part} was left as it was: ${list[0].why}`)
    }))
    return winners
  }

  /** Has the lines of a part tried, in several goes if there are many. Gives the answers. */
  async function checking(part, lines, builds, tests, share) {
    const goes = Math.ceil(lines.length / MOST_LINES), size = Math.ceil(lines.length / goes)
    const jobs = []
    for (let go = 0; go < goes; go++) {
      const dollars = Math.floor(share / goes * 100) / 100
      const piece = { kind: 'check', part, worker: plan.checker, lines: lines.slice(go * size, (go + 1) * size), dollars, minutes: plan.minutesEach / goes }
      jobs.push(await t.begin(work, piece, await t.checkMessage(plan, piece, builds)))
    }
    await Promise.all(jobs.map(async (job, at) => {
      const leave = await t.slot(job)
      await t.guarded(job, async () => t.finish(job, job.stopped ? t.stateOf(job, { how: 'stopped' }) : await t.check(job, sender, builds.map(one => one.number)), at === 0 && tests ? { tests } : {}), leave)
      await tell()
    }))
    const failed = jobs.find(job => job.state !== 'done')
    if (failed && !work.stopped) remarks.push(`${part === '*' ? 'The whole' : part} was not tried to the end: ${failed.why}`)
    return jobs.flatMap(job => (job.answers ?? []).map(answer => ({ ...answer, part, firm: job.lines.find(line => line.number === answer.number)?.firm })))
  }

  /** The parts that were built before and use one of these. What was true in them may not be any more. */
  const usersOf = parts => plan.before.filter(one => one.name !== '*' && !parts.includes(one.name) && (best.has(one.name) || isBuilt(one)) && one.uses?.some(used => parts.includes(used))).map(one => one.name)

  /** What is tried after these parts were built. */
  function checkedWith(parts, first = !answers.size) {
    const users = usersOf(parts)
    const names = first ? plan.check.filter(part => part === '*' || (plan.parts.includes(part) ? parts.includes(part) : users.includes(part) || linesOf(part).some(line => !answered(line)))) : [...parts, ...users, ...(plan.cfg.parts ? ['*'] : [])]
    return names.filter(part => linesOf(part).length)
  }

  // ---- The round

  return async () => {
    if (plan.read) {
      const limit = Math.min(plan.helper.dollars, free())
      const { go } = await t.reading(work, { kind: 'read', part: null, worker: plan.checker, dollars: Math.floor(limit * 100) / 100, minutes: plan.helper.minutes }, sender)
      const { must, job } = await go()
      if (work.stopped) return finishAll()
      if (job.state !== 'done') remarks.push(`Nobody read the pages first: ${job.why}`)
      else if (job.why) remarks.push(job.why)
      if (must.length) return finishAll('asking', `${many(must.length, 'thing')} can't be left to a builder, and ${must.length === 1 ? 'is' : 'are'} yours to decide first. Then the round goes on with what is left of its money, ${money(kept.dollars - base - work.spent)}.`)
    }

    let queue = [...plan.parts]
    for (let turn = 0; ; turn++) {
      // Whatever still fits into the money is built, together with trying and sorting it.
      let parts = queue
      while (parts.length && free() < setAside(checkedWith(parts)) + parts.reduce((sum, part) => sum + lowest(part), 0)) parts = parts.slice(0, -1)
      const leftOut = queue.filter(part => !parts.includes(part))
      if (queue.length && !parts.length) { remarks.push(`The money wasn't enough to build ${someParts(queue)}${turn ? ' again' : ''}.`); break }
      if (turn && !fitsTime()) { remarks.push(`The time wasn't enough to build ${someParts(queue)} again.`); break }
      if (turn && !parts.length) break
      const winners = await building(parts)
      if (work.stopped) { for (const [part, [job]] of winners) best.set(part, job); break }

      const earlier = new Map(best), former = new Map(answers), testsFormer = testsNow
      for (const [part, list] of winners) best.set(part, list[0])
      if (!best.size && plan.parts.length && !plan.before.some(isBuilt)) break
      const toCheck = checkedWith(parts).filter(part => !parts.includes(part) || winners.has(part)).filter(part => part !== '*' || turn === 0 || winners.size)
      const users = usersOf([...winners.keys()])
      for (const part of users) retried.add(part)
      if (!toCheck.length) { if (!winners.size) break }

      // Several builds of one part are tried one beside the other, and the best one is taken.
      const share = () => { const left = free() - aside(plan.helper.dollars, last('sort')); return left }
      const goes = toCheck.reduce((sum, part) => sum + (winners.get(part)?.length ?? 1), 0)
      const untried = part => winners.has(part) || users.includes(part) || part === '*' ? linesOf(part) : linesOf(part).filter(line => !answered(line))
      const pieces = toCheck.flatMap(part => Array.from({ length: winners.get(part)?.length ?? 1 }, () => ({ part, kind: 'check', limit: plan.perCheck.dollars, weight: untried(part).length, before: costOf(part) })))
      const amounts = divide(pieces, Math.max(0, share())), each = part => amounts[pieces.findIndex(one => one.part === part)] ?? Math.max(0.01, share() / goes)
      const several = [...winners].filter(([part, list]) => list.length > 1 && toCheck.includes(part))
      await Promise.all(several.map(async ([part, list]) => {
        const tried = await Promise.all(list.map(async job => ({ job, answers: await checking(part, linesOf(part), [job, ...[...best.values()].filter(one => one.part !== part)], null, each(part)) })))
        tried.sort((a, b) => { const [one, other] = [score(a.answers, a.job.tests), score(b.answers, b.job.tests)]; return better(one, other) ? -1 : better(other, one) ? 1 : 0 })
        best.set(part, tried[0].job)
        answers.set(part, tried[0].answers)
      }))
      if (work.stopped) break
      if (plan.cfg.tests && work.jobs.length) {
        const by = work.extra = { work, stopped: false, runs: new Set() }
        if (plan.before.some(isBuilt)) testsBefore ??= await t.tests(by, [])
        testsNow = await t.tests(by, numbers())
      }
      let first = true
      await Promise.all(toCheck.filter(part => !several.some(([one]) => one === part)).map(async part => {
        const lines = untried(part)
        const tests = first ? testsNow : null
        first = false
        if (lines.length) answers.set(part, await checking(part, lines, [...best.values()], tests, each(part)))
      }))
      if (work.stopped) break

      // A part that came out worse than the one before in this round doesn't take its place.
      for (const part of winners.keys()) {
        if (!earlier.has(part) || !answers.has(part)) continue
        if (better(score(former.get(part) ?? [], null), score(answers.get(part), null))) {
          remarks.push(`${best.get(part).piece.from == null ? `The second build of ${part}` : `What was mended in ${part}`} was worse, so the ${best.get(part).piece.from == null ? 'first one' : 'one before'} was kept.`)
          best.set(part, earlier.get(part))
          answers.set(part, former.get(part))
          for (const other of ['*', ...usersOf([part])]) if (!winners.has(other)) { if (former.has(other)) answers.set(other, former.get(other)); else if (other !== '*') { answers.delete(other); retried.delete(other) } }
          testsNow = testsFormer
        }
      }

      const all = [...answers.values()].flat()
      // Changing a part for new words counts like making it anew. Mending what came out wrong doesn't: that is tried once in between.
      const built = part => !winners.get(part)[0].piece.mending
      const fresh = part => part === '*' ? (turn === 0 && !winners.size) || [...winners.keys()].some(built) : winners.has(part) ? built(part) : turn === 0
      for (const one of all) if (one.answer === false && fresh(one.part)) wrong.set(key(one), (wrong.get(key(one)) ?? 0) + 1)
      const dollars = Math.floor(Math.min(plan.helper.dollars, free()) * 100) / 100
      const sorted = dollars > 0 ? await t.sorting(work, { kind: 'sort', part: null, worker: plan.checker, dollars, minutes: plan.helper.minutes }, all, { before: plan.before, tests: testsNow, builds: [...best.values()], sender, hold: true }) : null
      await tell()
      if (work.stopped) break
      if (sorted?.again) held = sorted
      else if (sorted) remarks.push(`Nobody went through what came out wrong: ${sorted.job.why}`)
      if (sorted === null) held = null

      // Without somebody who sorts, a line that isn't true counts as clear.
      const accepted = new Set(plan.before.flatMap(part => part.lines.filter(line => line.accepted).map(line => key({ ...line, part: part.name }))))
      const again = (sorted ? sorted.again ?? all.filter(one => one.answer === false && !accepted.has(key(one))) : [])
        .map(one => ({ ...one, build: one.build ?? one.part })).filter(one => one.build !== '*' && (wrong.get(key(one)) ?? 0) < 2)
        .filter(one => plan.parts.includes(one.build) || !plan.input.parts?.length)
      const names = [...new Set(again.map(one => one.build))]
      const firm = part => count(again, one => one.build === part && one.firm), rows = part => count(again, one => one.build === part)
      names.sort((a, b) => firm(b) - firm(a) || rows(b) - rows(a))
      for (const part of names) todo.set(part, again.filter(one => one.build === part))
      queue = [...leftOut, ...names.filter(part => !leftOut.includes(part))]
      if (!queue.length) break
    }
    if (work.stopped) return finishAll()
    await end()
  }

  /** What the pages say clearly and is still wrong at the end, although it was mended or built again. That is the owner's now. */
  function leftOver() {
    const listed = new Set(held.things.flatMap(one => one.about.map(about => `${about.page}\n${about.line}`)))
    const accepted = new Set(plan.before.flatMap(part => part.lines.filter(line => line.accepted).map(line => key({ ...line, part: part.name }))))
    return [...answers.values()].flat().filter(one => one.answer === false && !listed.has(`${one.page}\n${one.text}`) && !accepted.has(key(one))).sort((a, b) => Boolean(b.firm) - Boolean(a.firm)).map(one => ({
      kind: 'not_true', about: [{ page: one.page, line: one.text }], seen: one.saw || null, picture: one.picture ?? null,
      text: `This is still not so at the end of the round: "${one.text}"`,
      answers: [{ text: 'The words are right, so build it again.', does: 'build' }, { text: 'It is all right as it is.', does: 'accept' }, { text: 'It is so, I have looked.', does: 'right' }],
    }))
  }

  /** The new parts take their place together, unless the new whole is worse than the old one. */
  async function end() {
    const after = async (state, why) => {
      if (held) await t.keep('sorted', { decide: [...held.things, ...leftOver()], other: held.other, job: held.job.number })
      return finishAll(state, [why, ...remarks].filter(Boolean).join(' ') || null)
    }
    if (!best.size) return after(plan.parts.length ? 'failed' : 'done', plan.parts.length ? 'Nothing new was finished. What was in use stays in use.' : null)
    const worse = []
    const old = plan.before.filter(part => part.lines.some(line => line.answer === true) && (best.has(part.name) || retried.has(part.name) || part.name === '*'))
    const fresh = [...answers.values()].flat()
    const broken = old.flatMap(part => part.lines.filter(line => line.firm && line.answer === true && fresh.some(one => one.part === part.name && one.number === line.number && one.answer === false)).map(line => `${part.name === '*' ? 'the whole' : part.name}, line ${line.number}`))
    if (broken.length) worse.push(`${many(broken.length, 'firm line')} ${broken.length === 1 ? 'isn\'t' : 'aren\'t'} true any more (${broken.slice(0, 6).join('; ')})`)
    const was = old.reduce((sum, part) => sum + count(part.lines, line => line.answer === true), 0)
    const is = old.reduce((sum, part) => sum + count(answers.get(part.name) ?? [], one => one.answer === true), 0)
    if (is < was) worse.push(`${is} lines are true, and it was ${was} before`)
    const failing = testsBefore && testsNow ? testsNow.not_ok.filter(line => !testsBefore.not_ok.includes(line)) : []
    if (failing.length) worse.push(`${many(failing.length, 'test')} ${failing.length === 1 ? 'fails' : 'fail'} that didn't before (${failing.slice(0, 3).join('; ')})`)
    for (const [part, job] of best) if (job.asleep) worse.push(`${part} doesn't start`)
    const builds = best.size > 3 ? `${best.size} parts` : [...best].map(([part, job]) => `${part} as build ${job.number}`).join(', ')
    // It is the owner's to choose, so it is on the list of what waits for them.
    if (worse.length) await t.keep('sorted', { decide: [{ kind: 'round', round: kept.round, about: [], text: `What round ${kept.round} has made is worse than what is in use: ${worse.join(', and ')}.`, seen: `It is kept: ${builds}.`, answers: [{ text: 'Keep the old one', does: 'nothing' }, { text: 'Use the new one all the same', does: 'use' }] }], other: [], job: [...best.values()][0].number, beside: true })
    if (worse.length) return after('done', `The new whole is worse than the old one: ${worse.join(', and ')}. So it hasn't taken its place, and that is yours to choose. It is kept: ${builds}. \`canon use --round ${kept.round}\` puts it in use.`)
    const kept_back = await t.use([...best.values()])
    if (kept_back) return after('done', kept_back)
    const left = [...answers.values()].flat()
    return after('done', `In use now: ${builds}. ${many(count(left, one => one.answer === true), 'line')} of ${left.length} that were tried ${count(left, one => one.answer === true) === 1 ? 'is' : 'are'} true.`)
  }
}
