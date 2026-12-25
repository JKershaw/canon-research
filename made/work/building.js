// Building and mending: from the message to a build that is in use, and the project's own tests.
import { tmpdir } from 'node:os'
import { cents, sleep, many, fs, path, readJson, filesIn, inside } from './util.js'
import { run } from './processes.js'
import { freePort, answersAt } from './ports.js'
import * as say from './messages.js'

/** Whether what is wrong is only a few lines, in something that is good otherwise. */
export const fewEnough = (wrong, all) => wrong <= 5 && wrong * 2 <= all

/** The numbers of the lines that a change is about. */
export const numbersIn = way => way.rows.map(row => row.number).filter(number => number != null)

export function building(t) {
  const { p, keep, changed, begin, topUp, slot, guarded, folder, send, finish, stateOf, settling, NOTES } = t

  /** Starts what was made in a copy, and says what happened if that didn't go well. */
  async function starts(job) {
    const made = path.join(job.folder, 'made')
    const start = await p.startOf(made)
    if (!start) return 'nothing was started, because the first line of `made/NOTES.md` doesn\'t say how, and there is no `index.html`.'
    if (start.page) return null
    const place = await fs.mkdtemp(path.join(tmpdir(), 'canon-start-'))
    try {
      await fs.cp(made, path.join(place, 'made'), { recursive: true, verbatimSymlinks: true })
      // The finished neighbours that went to the builder lie beside it, each where its folder lies from this part's.
      const cfg = job.work?.plan?.cfg, parts = path.join(job.folder, 'parts')
      if (cfg?.parts && job.part && await fs.stat(parts).catch(() => null)) {
        const own = p.folderOf(cfg, job.part)
        for (const name of await fs.readdir(parts)) {
          if (!cfg.parts.some(one => one.name === name)) continue
          const dest = path.resolve(place, 'made', path.relative(own, p.folderOf(cfg, name)))
          // Only beside it, never into what was made, and never outside the new folder.
          if (dest === place || !inside(place, dest) || inside(path.join(place, 'made'), dest)) continue
          await fs.cp(path.join(parts, name), dest, { recursive: true, verbatimSymlinks: true })
        }
      }
      const data = path.join(place, 'data')
      await fs.mkdir(data)
      const port = await freePort()
      const going = run({ command: start.command, cwd: path.join(place, 'made'), env: { PORT: String(port), DATA_DIR: data }, minutes: 1 })
      job.runs.add(going)
      let ended = null
      going.finished.then(one => { ended = one })
      for (let waited = 0; waited < 5000 && !ended && !await answersAt(port); waited += 200) await sleep(200)
      const over = ended
      if (!over) await going.stop()
      job.runs.delete(going)
      if (!over || over.code === 0 || over.how === 'stopped') return null
      return `\`${start.command}\` ended with ${over.code}.${(over.err || over.out).trim() ? ` It printed:\n\n${(over.err || over.out).trim().slice(-1500)}\n` : ''}`
    } finally { await fs.rm(place, { recursive: true, force: true }).catch(() => {}) }
  }

  /** The lines with nothing beside them. One that the builder has lost counts as well. */
  async function openLines(job) {
    const now = await readJson(path.join(job.folder, 'lines.json')).catch(() => null)
    const filled = value => typeof value === 'string' ? value.trim() !== '' : value != null && value !== false
    const seen = new Set((Array.isArray(now) ? now : []).filter(line => filled(line?.seen) || filled(line?.open)).map(line => line.number))
    return job.list.filter(line => !seen.has(line.number))
  }

  const hasMade = async job => (await filesIn(path.join(job.folder, 'made'))).some(file => !NOTES.test(file))

  /** From the message to a build that is kept. Whether it is put in use is somebody else's business. */
  async function make(job, sender = send) {
    let result = await sender(job, job.message)
    job.answer = result.answer
    let state = stateOf(job, result), remark = null
    if (state[0] === 'done' && !await hasMade(job)) state = ['failed', `It left nothing in the folder for what it makes.${result.answer ? ` It said: ${result.answer.slice(0, 400)}` : ''}`]
    for (let again = 0; state[0] === 'done'; again++) {
      const open = await openLines(job), happened = await starts(job)
      job.unaccounted = open.length
      if (job.stopped) { state = stateOf(job, { how: 'stopped' }); break }
      job.asleep = !!happened
      if (!open.length && !happened) { remark = null; break }
      remark = [open.length && `${many(open.length, 'line')} had nothing seen and no reason beside ${open.length === 1 ? 'it' : 'them'}`, happened && `when it was started: ${happened.split('\n')[0]}`].filter(Boolean).join('; ')
      remark = `The AI said that it was finished, but ${remark}`.replace(/([^.])$/, '$1.')
      // What a worker of unknown cost has used isn't known either, so it is told its whole limit again as what all of it may cost.
      const limits = { dollars: cents(job.unknown ? job.dollars : job.dollars - job.cost), minutes: job.minutes - job.used }
      if (again === 2 || limits.minutes < Math.min(1, job.minutes / 20) || limits.dollars < job.dollars / 20) break
      const more = await sender(job, say.goOn({ open, happened, limits }), { ...limits, session: result.session })
      if (more.how === 'stopped' || more.how === 'time') { state = stateOf(job, more); break }
      if (more.failed) { remark += ` It was sent back, and that failed: ${more.why}`; break }
      job.answer = [job.answer, more.answer].filter(Boolean).join('\n\n---\n\n')
      result = { ...more, session: more.session ?? result.session }
    }
    // What came back and couldn't be shown to belong to this job isn't kept: the folder holds only what went out.
    if (!job.refused && await hasMade(job)) { await keep('keep', job.number, job.folder); job.kept_build = true }
    if (state[0] === 'done' && job.work.plan.cfg.tests) job.tests = await tests(job, [job.number])
    // Stopped while it was started or tried: it isn't put in use, and the tests count as not run.
    if (job.stopped && state[0] === 'done') { state = stateOf(job, { how: 'stopped' }); job.tests = null }
    return [state[0], state[1] ?? remark]
  }

  /**
   * A build that went on somewhere else while the app was closed, and was fetched at the next start.
   * It gets the same checks as one that was watched all the time, but it isn't sent back, because that would cost more than was agreed to.
   */
  async function fetched(job, state) {
    let remark = null
    if (state[0] === 'done' && !await hasMade(job)) state = ['failed', 'It left nothing in the folder for what it makes.']
    if (state[0] === 'done') {
      const open = await openLines(job), happened = await starts(job)
      job.unaccounted = open.length
      if (job.stopped) state = stateOf(job, { how: 'stopped' })
      else {
        job.asleep = !!happened
        const wrong = [open.length && `${many(open.length, 'line')} had nothing seen and no reason beside ${open.length === 1 ? 'it' : 'them'}`, happened && `when it was started: ${happened.split('\n')[0]}`].filter(Boolean).join('; ')
        if (wrong) remark = `The AI said that it was finished, but ${wrong}`.replace(/([^.])$/, '$1.') + ' It was fetched after the app was started again, and not sent back.'
      }
    }
    // What came back and couldn't be shown to belong to this job isn't kept: the folder holds only what went out.
    if (!job.refused && await hasMade(job)) { await keep('keep', job.number, job.folder); job.kept_build = true }
    if (state[0] === 'done' && job.work.plan.cfg.tests) job.tests = await tests(job, [job.number])
    // Stopped while it was started or tried: it isn't put in use, and the tests count as not run.
    if (job.stopped && state[0] === 'done') { state = stateOf(job, { how: 'stopped' }); job.tests = null }
    return [state[0], state[1] ?? remark]
  }

  /** Runs the project's own tests with these builds in place. */
  async function tests(job, builds) {
    const { cfg } = job.work.plan
    if (!cfg.tests || job.stopped) return null
    const made = await keep('whole', builds)
    const data = await fs.mkdtemp(path.join(tmpdir(), 'canon-data-'))
    const going = run({ command: cfg.tests, cwd: p.place, env: { MADE: made, DATA_DIR: data }, minutes: cfg.limits.minutes })
    job.runs.add(going)
    const { how, code, out, err } = await going.finished
    job.runs.delete(going)
    await fs.rm(data, { recursive: true, force: true })
    if (!inside(p.place, made)) await fs.rm(made, { recursive: true, force: true })
    // Tests that a stop ended weren't run, and didn't end with anything.
    if (job.stopped || how === 'stopped') return null
    const not_ok = out.split('\n').filter(line => line.startsWith('not ok'))
    const passed = how === 'ended' && code === 0 && !not_ok.length
    if (!passed && !not_ok.length) not_ok.push(how === 'time' ? 'not ok: the time for the tests was up' : `not ok: the tests ended with ${code}${err.trim() ? `: ${err.trim().split('\n').at(-1).slice(0, 300)}` : ''}`)
    return { passed, not_ok }
  }

  /** Puts builds in use together, unless something has appeared that nobody has agreed to replace. */
  async function use(jobs) {
    const { cfg } = jobs[0].work.plan
    const fresh = []
    for (const job of jobs) {
      const agreed = job.foreign ?? {}
      for (const [file, is] of Object.entries(await p.foreign(cfg, job.part))) if (agreed[file] !== is) fresh.push(file)
    }
    if (fresh.length) return `It is kept, but not in use: meanwhile something was saved among the files of the one before, and would be lost: ${fresh.slice(0, 8).join(', ')}${fresh.length > 8 ? ' and more' : ''}. Move it into the folder for data, and then put build ${jobs.map(job => job.number).join(', ')} in use.`
    try { await keep('use', jobs.map(job => job.number), { agreed: ['replace'] }) } catch (error) { return `It is kept, but not in use: ${error.message}` }
    changed('project', 'status', 'packs', 'versions', 'changes', 'decide')
    return null
  }

  function buildMessage(plan, part) {
    const { cfg, project } = plan
    const page = cfg.parts?.find(one => one.name === part)?.page ?? project.first
    const others = cfg.parts?.map(one => one.name).filter(one => one !== part)
    // Only those that this same work builds are made at the same time. The others are there already, or come later.
    const alongside = (plan.kind === 'round' ? plan.parts ?? [] : (plan.pieces ?? []).filter(piece => piece.kind === 'build').map(piece => piece.part)).filter(one => one !== part)
    return limits => say.build({ thing: cfg.parts ? `the part ${part} of ${project.name}` : project.name, first: project.first, page, meet: cfg.meet, parts: others?.length ? others : null, alongside, finished: true, limits })
  }

  /** What somebody who changes a build is told: the old words and the new ones, or what was done and seen. Never what the project's own tests say. */
  async function changeMessage(plan, piece, { rows, others = [], parts = [], packs = [] }) {
    const { cfg, project } = plan
    const where = row => `- ${row.number != null ? `Line ${row.number}` : row.whole ? 'A line about the whole' : 'A line'}, on ${row.page}`
    const words = list => list.map(row => `${where(row)}${row.was == null ? `, is new:\n  ${row.is}` : row.is == null ? `, is gone:\n  ${row.was}` : `:\n  Before: ${row.was}\n  Now: ${row.is}`}`).join('\n')
    return say.mend({
      thing: cfg.parts ? `the part ${piece.part} of ${project.name}` : project.name, how: await t.howToStart(plan, [{ part: piece.part, number: piece.from }]), limits: piece,
      changes: words(rows.filter(row => !row.wrong)), others: words(others), parts,
      packs: packs.map(pack => pack.how === 'new' ? `- ${pack.name} is new. It is in \`shelf/${pack.name}.md\`, and all of it counts.` : pack.how === 'gone' ? `- ${pack.name} isn't named any more, so don't follow it.`
        : `- ${pack.name} has changed, and is in \`shelf/${pack.name}.md\`${pack.rows?.length ? `:\n${pack.rows.map(row => row.was == null ? `  New: ${row.is.trim()}` : row.is == null ? `  Gone: ${row.was.trim()}` : `  Before: ${row.was.trim()}\n  Now: ${row.is.trim()}`).join('\n')}` : '. Its old words aren\'t kept any more, so go through all of it.'}`).join('\n'),
      findings: rows.filter(row => row.wrong).map(row => `${where(row)}: ${row.is}\n  What was done and seen: ${row.saw || 'nobody wrote that down'}`).join('\n'),
    })
  }
  /** What a builder is told, whether they change what is there or make it anew. `way` says what is different, as the Keeper's `since` does. */
  const messageFor = (plan, piece, way) => piece.from == null ? buildMessage(plan, piece.part)(piece) : changeMessage(plan, piece, way)

  async function builds(work) {
    const { plan } = work
    const message = piece => messageFor(plan, piece, plan.ways[piece.part])
    const jobs = new Map()
    for (const piece of plan.pieces) jobs.set(piece.part, await begin(work, piece, await message(piece)))
    return async () => {
      await Promise.all([...jobs.values()].map(async job => {
        const needs = plan.cfg.parts?.find(part => part.name === job.part)?.needs ?? []
        await Promise.all(needs.map(need => jobs.get(need)).filter(one => one && one !== job && !waitsFor(plan.cfg, one.part, job.part)).map(one => one.done))
        // It can also be on its way in work that was started before this one.
        await Promise.all(t.buildersOf(needs.filter(need => !waitsFor(plan.cfg, need, job.part)), work).map(one => one.done))
        const free = await slot(job)
        await guarded(job, async () => {
          await topUp(job, message)
          if (!job.stopped) await folder(job)
          await finishBuild(job, job.stopped ? stateOf(job, { how: 'stopped' }) : await make(job))
        }, free)
      }))
    }
  }

  async function finishBuild(job, state) {
    if (state[0] === 'done') settling.add(job.number)
    try {
      await finish(job, state, job.tests ? { tests: job.tests } : {})
      if (state[0] !== 'done') return
      // What doesn't start isn't put in use. What was there before stays, and this one is offered.
      // What doesn't start, or has a line with nothing beside it, isn't put in use, also when it was fetched after a start.
      const all = ` \`canon use ${job.part} ${job.number}\` puts it in use all the same.`
      const kept = job.asleep ? `It is kept, but not in use, because it doesn't start.${all}`
        : job.unaccounted ? `It is kept, but not in use, because ${many(job.unaccounted, 'line')} ${job.unaccounted === 1 ? 'has' : 'have'} nothing beside ${job.unaccounted === 1 ? 'it' : 'them'}.${all}`
          : await use([job])
      job.inUse = !kept
      if (kept) { job.why = [state[1], kept].filter(Boolean).join(' '); await keep('job', job.number, { why: job.why }) }
    } finally { if (settling.delete(job.number)) changed('status', 'jobs', 'job') }
  }

  /** Whether a part needs another, so that two that need each other don't wait for ever. */
  function waitsFor(cfg, part, other, way = []) {
    const needs = cfg.parts?.find(one => one.name === part)?.needs ?? []
    return !way.includes(part) && needs.some(need => need === other || waitsFor(cfg, need, other, [...way, part]))
  }

  return { make, fetched, tests, use, messageFor, builds, finishBuild, waitsFor, hasMade }
}
