// Has things done: starts workers, watches over them, and gives the Keeper what came of it.
// What a kind of work does with them is in a file of its own: building, checking, sorting, reading, light and round.
import { Refusal, now, span, many, readJson, writeWhole, filesIn, fs, path, existsSync, idOf, inside } from './util.js'
import { kindOf } from './workers.js'
import { alive, stampOf } from './processes.js'
import * as found from './findings.js'
import { spare } from './money.js'
import { building } from './building.js'
import { checking } from './checking.js'
import { sorting } from './sorting.js'
import { reading } from './reading.js'
import { light } from './light.js'
import { round as runRound } from './round.js'

const NOTES = /^(NOTES\.md|decided\.jsonl)$/i
const money = why => /budget|money|\$|turns/i.test(why)
export const passes = why => !money(why ?? '') && /(rate|usage|session|weekly|hourly|5-hour)[ -]?limit|limit (was |has been )?reached|hit your .*limit|overloaded|too many requests|(error|status|code|http)\W{0,12}(429|5\d\d)\b|temporar|try again later|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|socket hang up|connection (was |is )?(lost|error|reset|refused|closed|failed)|(lost|no) connection|network|fetch failed|timed out/i.test(why ?? '')

export function engine({ p, keeper, changed, notify }) {
  const works = new Map(), active = new Map()
  const records = path.join(p.home, 'work', `${idOf(p.place)}.json`)
  let nextWork = 1, slots = 0, ending = false, lastEnd = Date.now()
  const queue = []
  // Builds that are finished and are just being put in use. Nobody is told that they are done before that.
  const settling = new Set()

  // The Keeper is asked for one thing after the other, so that two jobs never write at once.
  let chain = Promise.resolve()
  const keep = (what, ...args) => { const done = chain.then(() => keeper[what](...args)); chain = done.catch(() => {}); return done }

  async function slot(job) {
    const { at_once } = job.work.plan.cfg.limits
    while (slots >= at_once && !job.stopped) await new Promise(free => queue.push(free))
    if (job.stopped) return () => queue.shift()?.()
    slots++
    let given = false
    return () => { if (given) return; given = true; slots--; queue.shift()?.() }
  }

  // What is going on is also written down for the next start, in case the computer goes off.
  let writing = Promise.resolve()
  function record() {
    writing = writing.then(async () => {
      const jobs = [...active.values()].filter(job => !job.over).map(job => ({ number: job.number, kind: job.kind, part: job.part, folder: job.folder, lines: job.lines, list: job.list, worker: { kind: job.worker.kind, name: job.worker.name, model: job.worker.model }, handles: job.handles, dollars: job.dollars, minutes: job.minutes, foreign: job.foreign, round: job.round ?? null }))
      const rounds = [...works.values()].filter(work => work.round && !work.over).map(work => work.round.round)
      if (!jobs.length && (ending || !works.size)) await fs.rm(records, { force: true })
      else await writeWhole(records, JSON.stringify({ place: p.place, pid: process.pid, stamp: await stampOf(process.pid), jobs, rounds }), 0o600)
    }).catch(error => console.error(error))
    return writing
  }

  const spentOf = job => job.unknown ? Math.max(job.dollars, job.cost) : job.cost

  /** Begins a job: from now on it has a number. */
  async function begin(work, piece, message) {
    const { worker } = piece
    const { number, folder: kept } = await keep('begin', {
      kind: piece.kind, part: piece.part ?? null, pages: piece.pages, lines: piece.lines?.map(line => line.number), message, from: piece.from ?? undefined, about: piece.about, missed: piece.missed, state: 'waiting',
      worker: worker.name, model: worker.model, dollars: piece.dollars, minutes: piece.minutes, round: work.round?.round,
    })
    const job = { number, kept, kind: piece.kind, part: piece.part ?? null, piece, work, worker, dollars: piece.dollars, minutes: piece.minutes, message, lines: piece.lines?.map(({ number, page, text, firm }) => ({ number, page, text, firm })), round: work.round?.round, foreign: work.plan.foreign?.[piece.part], cost: 0, unknown: false, used: 0, handles: [], runs: new Set(), said: new Set([message]), stopped: false, state: 'waiting' }
    job.done = new Promise(done => { job.settle = done })
    active.set(number, job)
    work.jobs.push(job)
    if (ending || work.stopped) job.stopped = true
    await record()
    changed('status', 'jobs', 'job')
    return job
  }

  /** Gives a job its share of what those before it haven't used, just before it is done. `message` says again what the worker is told. */
  async function topUp(job, message) {
    if (!spare(job.piece)) return
    job.dollars = job.piece.dollars
    job.message = await message(job.piece)
    job.said = new Set([job.message])
    await keep('job', job.number, { dollars: job.dollars, message: job.message })
  }

  /** The folder that the worker gets, somewhere else on the computer. */
  async function folder(job, builds = []) {
    job.folder = await keep('folder', job.number, { builds })
    for (const sub of ['canon', ...(job.kind === 'build' ? ['made'] : ['check', 'light', 'sort', 'read', 'say', 'explain'].includes(job.kind) ? ['tries'] : [])]) await fs.mkdir(path.join(job.folder, sub), { recursive: true })
    if (!existsSync(path.join(job.folder, '.canon-worker'))) await fs.writeFile(path.join(job.folder, '.canon-worker'), 'This folder belongs to an AI that is at work. From here, Canon starts no other.\n')
    if (job.kind === 'build') await ownLines(job)
    if (job.kind === 'check' || job.kind === 'light') await withoutNotes(job)
    await record()
    return job.folder
  }

  /** Every line of the part, with nothing beside it. */
  async function ownLines(job) {
    const file = path.join(job.folder, 'lines.json')
    let lines = await readJson(file).catch(() => null)
    if (!Array.isArray(lines)) {
      const part = (await p.parts()).find(part => part.name === job.part)
      lines = (part?.lines ?? []).map(line => ({ number: line.number, page: line.page, line: line.text, seen: '', open: '' }))
      await fs.writeFile(file, JSON.stringify(lines, null, 1) + '\n')
    }
    // Whoever changes something has to see to the lines that it is about. What was seen at the others came along.
    const about = job.piece.from == null ? null : new Set(job.piece.about)
    job.list = lines.filter(line => !about || about.has(line.number)).map(({ number, page, line }) => ({ number, page, line }))
  }

  /** Whoever checks doesn't get what the builders say about their work. */
  async function withoutNotes(job) {
    const { cfg } = job.work.plan
    const made = path.join(job.folder, 'made')
    for (const part of cfg.parts?.map(part => part.name) ?? [null]) {
      const at = path.join(made, part ? path.relative(cfg.made, p.folderOf(cfg, part)) : '')
      for (const file of ['NOTES.md', 'decided.jsonl']) await fs.rm(path.join(at, file), { force: true })
    }
  }

  /** Gives a worker a message, and waits for what comes of it. */
  async function send(job, message, { worker = job.worker, at = job.folder, dollars = job.dollars, minutes = job.minutes, session, readonly, silent } = {}) {
    if (job.stopped) return { how: 'stopped', answer: '', cost: 0, failed: false }
    const kind = await kindOf(worker.kind)
    if (job.state !== 'running') {
      job.state = 'running'
      job.started ??= now()
      await keep('job', job.number, { state: 'running', started: job.started, why: null })
    }
    if (!job.said.has(message)) {
      // Whoever looks at the work can read everything that was said, also what came later.
      job.said.add(message)
      await keep('job', job.number, { message: [...job.said].join('\n---\n\n') })
    }
    const began = Date.now()
    const going = kind.start({ folder: at, message, dollars: Math.floor(dollars * 100) / 100 || dollars, minutes: Math.round(minutes * 100) / 100, model: worker.model, effort: worker.effort, command: worker.command, task: job.kind, session, readonly, env: { CANON_WORKER: '1' }, linked: handle => linked(job, handle) })
    job.runs.add(going)
    job.handles.push(going.handle)
    if (going.handle?.kind === 'harbour') { job.harbour = going.handle; job.harbourGoing = going; await keep('job', job.number, { harbour: harbourOf(job) }) }
    await record()
    changed('status', 'jobs', 'job')
    if (job.stopped) going.stop()
    const watching = setInterval(async () => {
      const seen = JSON.stringify(await files(job))
      if (seen !== job.seen) { job.seen = seen; changed('job') }
    }, 2000)
    let result
    try { result = await going.finished; if (job.left) await new Promise(() => {}) } finally { clearInterval(watching); job.runs.delete(going); job.handles = job.handles.filter(one => one !== going.handle) }
    if (result.refused) job.refused = true
    if (job.stopped && result.how !== 'ended') result.how = 'stopped'
    // Work somewhere else may only have been asked to stop. What its kind says about that is kept, and not covered over.
    if (result.how === 'stopped' && result.why) { job.stopWhy = result.why; if (result.asked) job.asked = true }
    if (!silent) job.used += (Date.now() - began) / 60000
    if (result.cost == null) job.unknown = true
    else job.cost += result.cost
    return { ...result, session: going.session }
  }

  /** What the job's record says about Harbour: the link, the IDs that the owner refused, and whether Stop was only asked for or confirmed. */
  const harbourOf = (job, more = {}) => ({ job: job.harbour.job, dispatch_id: job.harbour.dispatch_id ?? null, spool: job.harbour.spool ?? null, refused: job.harbour.refused ?? [], stop: job.stopped ? (job.asked ? 'asked' : 'confirmed') : null, ...more })

  /** The one link between a Canon job and its Harbour dispatch, written into the job's record when the driver names it. */
  async function linked(job, handle) {
    job.harbour ??= handle
    await keep('job', job.number, { harbour: harbourOf(job) }).catch(error => console.error(error))
    await record().catch(() => {})
    changed('status', 'jobs', 'job')
  }

  /** The owner refuses a wrong link of a Harbour job, before anything that came back was taken in. Another ID than the link is refused as before. */
  async function refuseLink(number) {
    const job = active.get(Number(number))
    if (!job) {
      const known = (await p.jobs()).find(one => one.number === Number(number))
      if (!known) throw new Refusal('not_found', `There is no job ${number}.`, 'Look at the numbers with `canon status`.')
      throw new Refusal('bad_input', `Job ${number} isn't going on any more, so its link can't be refused.`, known.harbour ? 'What came of it is in `canon wait ' + number + '`.' : 'It isn\'t a Harbour job.')
    }
    if (!job.harbour) throw new Refusal('bad_input', `Job ${number} isn't a Harbour job, so it has no link.`, 'Look at it with `canon wait ' + number + '`.')
    const kind = await kindOf('harbour')
    const said = await kind.refuse(job.harbour)
    if (!said.refused) throw new Refusal(said.late ? 'too_late' : 'bad_input', said.why, said.late ? `Stop it with \`canon stop ${number}\`.` : 'Wait until it is linked: `canon link ' + number + '`.')
    await keep('job', job.number, { harbour: harbourOf(job) })
    await record().catch(() => {})
    changed('status', 'jobs', 'job')
    return { number: job.number, refused: said.refused }
  }

  /** A stop.confirmed that comes later counts all the same: the record, the status and outcome.json say so from then on. */
  let confirming = null
  async function lateConfirmed() {
    if (!p.here) return
    const kind = await kindOf('harbour').catch(() => null)
    if (!kind?.confirmed) return
    let root = null
    try { root = kind.spool() } catch {}
    for (const one of await p.jobs().catch(() => [])) {
      if (one.harbour?.stop !== 'asked' || !one.harbour.job) continue
      const going = active.get(one.number)
      const at = kind.confirmed(one.harbour, root)
      if (!at) continue
      const why = `Harbour has confirmed that it stopped, at ${at}, after the app had said that Stop was only asked for. Whatever came back from it is not used, and what was in use stays.`
      if (going) { going.asked = false; going.stopWhy = why }
      if (going && !going.over) continue
      await keep('job', one.number, { why, harbour: { ...one.harbour, stop: 'confirmed', confirmed: at } })
      await kind.retell?.(one.harbour, root, { stop: 'confirmed', confirmed: at, why })
      changed('status', 'jobs', 'job')
    }
  }
  const sweep = setInterval(() => { confirming ??= lateConfirmed().catch(error => console.error(error)).finally(() => { confirming = null }) }, Math.max(Number(process.env.CANON_HARBOUR_POLL_MS) || 0, 3000))
  sweep.unref?.()

  /** Tells work somewhere else what came of it, once everything has been decided. */
  async function tellDriver(job) {
    if (!job.harbour) return
    const kind = await kindOf('harbour').catch(() => null)
    const tests = job.tests ? { passed: job.tests.passed, not_ok: job.tests.not_ok.length } : null
    await kind?.tell?.(job.harbour, { canon_job: job.number, kind: job.kind, part: job.part ?? null, state: job.state ?? null, stop: harbourOf(job).stop, refused_dispatches: job.harbour.refused ?? [], in_use: job.kind === 'build' ? Boolean(job.inUse) : null, kept: job.kind === 'build' ? Boolean(job.kept_build) : null, refused: Boolean(job.refused), why: job.why ?? null, tests }).catch(error => console.error(error))
  }

  /** What a worker has written so far. */
  async function files(job) {
    if (!job.folder) return []
    const sub = job.kind === 'build' ? 'made' : 'tries'
    const names = (await filesIn(path.join(job.folder, sub), file => /(^|\/)(node_modules|\.git)$/.test(file))).slice(0, 2000)
    const all = await Promise.all(names.map(async file => { try { const { size, mtime } = await fs.stat(path.join(job.folder, sub, file)); return { name: file, size, when: mtime.toISOString() } } catch { return null } }))
    return all.filter(Boolean)
  }

  const stateOf = (job, result) => result.how === 'stopped' ? ['stopped', job.ended ? 'The app was ended.' : job.stopWhy ?? 'Somebody stopped it.']
    : result.how === 'time' ? ['cut_off', `The ${span(job.minutes)} for it were up.`]
      : result.failed ? ['failed', result.why] : ['done', null]

  /** Writes down how a job ended. */
  async function finish(job, [state, why], more = {}) {
    if (job.over) return job
    if (state === 'stopped' && job.cutOff) [state, why] = ['cut_off', 'The app was ended while this was going on.']
    await keep('job', job.number, { state, why: why ?? null, started: job.started ?? null, ended: now(), cost: job.unknown ? null : Math.round(job.cost * 1e6) / 1e6, ...(job.answer != null ? { answer: job.answer } : {}), ...(job.harbour ? { harbour: harbourOf(job) } : {}), ...more })
    Object.assign(job, { over: true, state, why })
    const spent = job.started ? spentOf(job) : 0
    job.work.spent += spent
    if (job.piece?.group) job.piece.group.pot += job.dollars - spent
    active.delete(job.number)
    lastEnd = Date.now()
    await record()
    changed('status', 'jobs', 'job', 'decide')
    return job
  }

  /** Removes what nobody needs any more. What came of the work is kept by then. */
  const clear = async job => { if (job.folder && !inside(p.place, job.folder)) await fs.rm(job.folder, { recursive: true, force: true }).catch(() => {}) }

  /** Every job ends, whatever goes wrong in it. */
  async function guarded(job, f, free = () => {}) {
    try { await f() } catch (error) {
      if (!job.over) await finish(job, ['failed', `Something went wrong in the app: ${error.message}`]).catch(one => console.error(one))
      if (!(error instanceof Refusal)) console.error(error)
    } finally { free(); await tellDriver(job); job.settle(job); await clear(job) }
    return job
  }

  // ---- Works

  async function start(plan) {
    if (ending) throw new Refusal('busy', 'The app is just ending.', 'Start it again.')
    const work = { id: nextWork++, plan, jobs: [], spent: 0, stopped: false, over: false, dollars: plan.dollars }
    works.set(work.id, work)
    // Written down before anything has begun, so that nobody takes it for something that was left behind.
    await record()
    let go
    try {
      go = await { build: t.builds, check: t.checks, light: t.lights, say: t.saying, explain: t.explaining, sort: t.sortsAgain, round: work => runRound(work, t), read: async work => (await t.reading(work, plan.pieces[0])).go }[plan.kind](work)
    } catch (error) {
      for (const job of work.jobs) await finish(job, ['failed', error.message]).catch(() => {})
      works.delete(work.id)
      await record()
      throw error
    }
    work.done = Promise.resolve().then(go).catch(error => console.error(error)).then(async () => {
      work.over = true
      works.delete(work.id)
      lastEnd = Date.now()
      await record()
      changed('status', 'jobs', 'rounds', 'decide')
    })
    return { jobs: work.jobs.map(job => job.number), round: work.round?.round ?? null }
  }

  function halt(job) {
    job.stopped = true
    const ends = [...job.runs].map(run => run.stop())
    // The answer from Harbour can have come already while what came back is started or tried. Its driver hears of the stop all the same.
    if (job.harbour && !job.over && !job.stopWhy && !job.runs.has(job.harbourGoing)) ends.push(kindOf('harbour').then(kind => kind.request?.(job.harbour)).then(said => {
      if (!said || job.stopWhy) return
      job.stopWhy = said.asked ? 'Stop was asked for after Harbour\'s answer had come, while it was started or tried. Harbour hasn\'t confirmed it yet. It isn\'t put in use, and what was in use stays.' : 'Harbour has confirmed that it stopped. It isn\'t put in use, and what was in use stays.'
      if (said.asked) job.asked = true
    }).catch(error => console.error(error)))
    for (const free of queue.splice(0)) free()
    return Promise.all(ends)
  }

  async function stop(number) {
    await recovering?.catch(() => {})
    let jobs
    if (number != null) {
      const job = active.get(Number(number))
      if (!job) {
        const known = (await p.jobs()).find(one => one.number === Number(number))
        if (!known) throw new Refusal('not_found', `There is no job ${number}.`, 'Look at the numbers with `canon status`.')
        return { stopped: [] }
      }
      jobs = job.work.round ? [job.work] : [job]
    } else jobs = [...works.values()]
    const stopped = [], halted = []
    await Promise.all(jobs.map(async one => {
      if (one.jobs) {
        one.stopped = true
        one.wake?.()
        const its = one.jobs.filter(job => !job.over)
        stopped.push(...its.map(job => job.number)); halted.push(...its)
        await Promise.all([...its, ...(one.extra ? [one.extra] : [])].map(halt))
        await one.done
      } else {
        stopped.push(one.number); halted.push(one)
        await halt(one)
        await one.done
      }
    }))
    // Those that go on somewhere else and haven't confirmed it were only asked.
    return { stopped, asked: halted.filter(job => job.asked).map(job => job.number) }
  }

  /** Whether a worker goes on somewhere else without the app, so that the next start can fetch what it made. */
  const goesOn = async (kind, handle, job) => Boolean((await kindOf(kind).catch(() => null))?.rejoin && handle && ['build', 'check', 'read'].includes(job.kind))

  /** Stops everything on this computer, because the app ends. What was going on was cut off, except for what goes on somewhere else. */
  async function end() {
    ending = true
    clearInterval(sweep)
    for (const job of active.values()) if (job.state === 'running' && await goesOn(job.worker.kind, job.handles[0], job)) job.left = true
    for (const job of active.values()) if (!job.left) job.cutOff = true
    const left = [...works.values()].filter(work => work.jobs.some(job => job.left))
    for (const work of works.values()) if (!left.includes(work)) work.cutOff = true
    // Of a work with something that goes on, only the others are ended.
    // A round itself doesn't go on without the app. What it has on its way elsewhere does, and is fetched.
    await Promise.all(left.map(async work => { work.stopped = true; if (work.round) work.cutOff = true; const others = work.jobs.filter(job => !job.over && !job.left); await Promise.all(others.map(halt)); await Promise.all(others.map(job => job.done)) }))
    for (const work of left) works.delete(work.id)
    await stop()
    await record()
  }

  /** After the computer went off: ends what is left here, and says that it was cut off. Stop waits for it. */
  let recovering = null
  const recover = () => (recovering = recoverNow())
  async function recoverNow() {
    const left = await readJson(records).catch(() => null)
    if (left && left.pid !== process.pid && await alive(left.pid, left.stamp)) return
    if (left?.pid === process.pid) return
    const old = new Map((left?.jobs ?? []).map(job => [job.number, job]))
    const cfg = await p.config().catch(() => null)
    for (const job of p.here ? await p.jobs() : []) {
      if (!['running', 'waiting'].includes(job.state) || active.has(job.number)) continue
      const one = old.get(job.number)
      const kind = one && await kindOf(one.worker.kind).catch(() => null)
      if (cfg && one && await goesOn(one.worker.kind, one.handles[0], one)) { rejoin(kind, one, job, cfg); continue }
      for (const handle of one?.handles ?? []) await kind?.end?.(handle)
      const why = ['The app was ended, or the computer went off, while this was going on.']
      const there = one?.folder && existsSync(one.folder)
      if (there && one.kind === 'build' && (await filesIn(path.join(one.folder, 'made'))).some(file => !NOTES.test(file))) {
        await keep('keep', job.number, one.folder).then(() => why.push('What it had made by then is kept, and not in use.'), () => {})
      }
      if (there && one.kind === 'check') {
        const answers = await found.answers(one.folder, one.lines ?? [])
        if (answers.length) { await keep('tried', job.number, answers); why.push(`What it had found by then is kept: ${many(answers.length, 'line')}.`) }
      }
      await keep('job', job.number, { state: 'cut_off', ended: now(), why: why.join(' ') })
      if (there && !inside(p.place, one.folder)) await fs.rm(one.folder, { recursive: true, force: true }).catch(() => {})
    }
    if (p.here) for (const round of await keeper.ask('rounds') ?? []) {
      if (['running', 'waiting'].includes(round.state)) await keep('round', { ...round, state: 'cut_off', ended: now(), why: 'The app was ended, or the computer went off, while this round was going on. What was in use stays in use.' })
    }
    await record()
    changed('status', 'jobs', 'rounds')
  }

  /** Goes on with work that went on somewhere else while the app was closed. */
  function rejoin(kind, one, written, cfg) {
    const work = { id: nextWork++, plan: { cfg, project: {} }, jobs: [], spent: 0, stopped: false, dollars: one.dollars }
    const job = { ...one, kept: p.buildFolder(one.number), work, cost: 0, unknown: false, used: 0, handles: one.handles, runs: new Set(), said: new Set(), started: written.started, state: 'running' }
    // The same link as before the app was ended: what the job's record says goes before what was written down in a hurry.
    const handle = one.handles[0]
    if (handle?.kind === 'harbour') { if (written.harbour?.dispatch_id && !handle.dispatch_id) handle.dispatch_id = written.harbour.dispatch_id; handle.refused = [...new Set([...(handle.refused ?? []), ...(written.harbour?.refused ?? [])])]; job.harbour = handle }
    job.done = new Promise(done => { job.settle = done })
    works.set(work.id, work)
    active.set(job.number, job)
    work.jobs.push(job)
    work.done = guarded(job, async () => {
      const going = kind.rejoin(handle, { linked: one => linked(job, one) })
      job.runs.add(going)
      job.harbourGoing = going
      const result = await going.finished
      job.runs.delete(going)
      if (result.refused) job.refused = true
      // As in send: what the kind says about a stop is kept, so that a stop that was only asked for isn't called stopped after a restart.
      if (job.stopped && result.how !== 'ended') result.how = 'stopped'
      if (result.how === 'stopped' && result.why) { job.stopWhy = result.why; if (result.asked) job.asked = true }
      job.answer = result.answer
      if (result.cost == null) job.unknown = true; else job.cost = result.cost
      let state = stateOf(job, result)
      if (job.kind === 'check') return finish(job, await t.tried(job, state))
      if (job.kind === 'read') { if (state[0] === 'done') await t.wasRead(job, state); return finish(job, state) }
      // Of a round, only all of it together takes its place, so this is kept and offered.
      if (job.round != null) {
        if (await t.hasMade(job)) await keep('keep', job.number, job.folder)
        else if (state[0] === 'done') state = ['failed', 'It left nothing in the folder for what it makes.']
        return finish(job, state)
      }
      // The same checks as when the app was open the whole time, so that what doesn't start isn't put in use.
      if (!job.list) job.list = ((await readJson(path.join(job.folder, 'lines.json')).catch(() => null)) ?? []).map(({ number, page, line }) => ({ number, page, line }))
      await t.finishBuild(job, await t.fetched(job, state))
    }).then(() => { work.over = true; works.delete(work.id) })
  }

  /** Whoever builds what a part is made with, in other work that is going on. */
  const buildersOf = (parts, not) => [...active.values()].filter(job => job.kind === 'build' && parts.includes(job.part) && job.work !== not && !job.over && !job.stopped)

  /** What is promised to work that is going on, and not yet spent. */
  const reserved = () => [...works.values()].reduce((sum, work) => sum + Math.max(0, work.dollars - work.spent), 0)

  /** Whether a part is being built, also by work that has only just been agreed to and has no number yet. */
  const isBuilding = part => [...works.values()].some(({ plan, round, over, jobs }) => !over && (plan.kind === 'round' ? plan.parts.includes(part)
    : (plan.pieces ?? []).some(piece => piece.kind === 'build' && piece.part === part) && !jobs.some(job => job.part === part && job.over))) || [...active.values()].some(job => job.kind === 'build' && job.part === part)

  // Everything that a kind of work needs. Each adds what the others may use.
  const t = { buildersOf: (...args) => buildersOf(...args), p, keeper, keep, changed, notify, begin, topUp, slot, guarded, folder, send, finish, stateOf, settling, record, spentOf, NOTES }
  for (const part of [building, checking, sorting, reading, light]) Object.assign(t, part(t))

  return {
    start, stop, end, recover, files, reserved, refuse: refuseLink, lateConfirmed,
    job: number => active.get(number),
    running: () => [...active.values()],
    busy: () => works.size > 0,
    lastEnd: () => lastEnd,
    building: isBuilding,
    inRound: () => [...works.values()].some(work => work.plan.kind === 'round' && !work.over),
    settling: number => settling.has(number),
    lastCheck: t.lastCheck,
    keep,
  }
}