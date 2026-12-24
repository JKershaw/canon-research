// Checking: how to start what is tried, one go after the other, and taking over what was found.
import { many, path, existsSync } from './util.js'
import * as say from './messages.js'
import * as found from './findings.js'
import { spare } from './money.js'

export function checking(t) {
  const { p, keep, changed, begin, topUp, slot, guarded, folder, send, finish, stateOf } = t

  async function howToStart(plan, builds = []) {
    const { cfg } = plan
    const ways = []
    const stands = new Map(builds.map(job => [job.part, job.number]))
    for (const part of cfg.parts?.map(one => one.name) ?? [(plan.before ?? await p.parts())[0]?.name]) {
      const number = stands.get(part) ?? (await p.inUse(part))?.number
      const at = number && path.join(p.buildFolder(number), 'made')
      const start = await p.startOf(at && existsSync(at) ? at : p.folderOf(cfg, part), number && path.join(p.buildFolder(number), 'notes.md'))
      const where = path.posix.join('made', cfg.parts ? path.relative(cfg.made, p.folderOf(cfg, part)) : '')
      if (start) ways.push(`${cfg.parts ? `${part}: ` : ''}${start.page ? `open \`${where}/${start.page}\` in a browser. It is a web page that needs no server of its own` : `\`${start.command}\`, in the folder \`${where}/\``}`)
      else if (existsSync(p.folderOf(cfg, part)) || number) ways.push(`${cfg.parts ? `${part}: ` : ''}its builder hasn't said. It is in \`${where}/\``)
    }
    if (cfg.start && cfg.parts) ways.unshift(`the whole: \`${cfg.start}\`, in the folder \`made/\``)
    return (ways.join('; ') || 'nobody has said') + '.'
  }

  async function checkMessage(plan, piece, builds) {
    if (piece.missed) return say.missed({ thing: plan.cfg.parts && piece.part !== '*' ? `the part ${piece.part} of ${plan.project.name}` : plan.project.name, how: await howToStart(plan, builds), lines: piece.lines, known: piece.known, limits: piece })
    return say.check({ thing: plan.cfg.parts && piece.part !== '*' ? `the part ${piece.part} of ${plan.project.name}` : plan.project.name, how: await howToStart(plan, builds), lines: piece.lines, limits: piece })
  }

  /** One go of a check. `job.answers` is what came of it. */
  async function check(job, sender = send, builds = []) {
    await folder(job, builds)
    const result = await sender(job, job.message)
    job.answer = result.answer
    let state = stateOf(job, result)
    state = await tried(job, state)
    return state
  }

  /** Takes over what a checker has found so far, whether it could finish or not. */
  async function tried(job, state) {
    job.answers = await found.answers(job.folder, job.lines)
    if (job.answers.length) {
      const { pictures } = await keep('tried', job.number, job.answers)
      // The worker's folder goes away. From now on a picture is the one that was kept.
      for (const answer of job.answers) answer.picture = pictures[answer.number] ?? null
    }
    else if (state[0] === 'done' && job.piece?.missed && job.answer) return state
    else if (state[0] === 'done') state = ['failed', `It has answered no line.${job.answer ? ` It said: ${job.answer.slice(0, 400)}` : ''}`]
    const rest = job.lines.length - job.answers.length
    if (state[0] === 'done' && rest) state = ['done', `${many(rest, 'line')} ${rest === 1 ? 'wasn\'t' : 'weren\'t'} tried.`]
    else if (state[0] !== 'done' && job.answers.length) state = [state[0], `${state[1] ?? ''} What it had found by then is kept: ${many(job.answers.length, 'line')}.`.trim()]
    changed('project', 'status', 'decide')
    return state
  }

  async function checks(work) {
    const { plan } = work
    const pieces = plan.pieces.filter(piece => piece.kind === 'check')
    const sorter = plan.pieces.find(piece => piece.kind === 'sort')
    const jobs = []
    for (const piece of pieces) jobs.push(await begin(work, piece, await checkMessage(plan, piece)))
    return async () => {
      const before = await p.parts()
      if (plan.cfg.tests && jobs[0]) { jobs[0].tests = await t.tests(jobs[0], []); if (jobs[0].tests) await keep('job', jobs[0].number, { tests: jobs[0].tests }) }
      await Promise.all(jobs.map(async job => {
        const free = await slot(job)
        await guarded(job, async () => { await topUp(job, piece => checkMessage(plan, piece)); await finish(job, job.stopped ? stateOf(job, { how: 'stopped' }) : await check(job), job.tests ? { tests: job.tests } : {}) }, free)
      }))
      if (sorter) spare(sorter)
      // Of somebody who looked for what was missed, only what isn't true is new.
      const found = jobs.flatMap(job => (job.answers ?? []).map(answer => ({ ...answer, part: job.part }))).filter(answer => !plan.input.missed || answer.answer === false)
      if (sorter && !work.stopped && (found.length || !plan.input.missed)) await t.sorting(work, sorter, found, { before, tests: jobs[0]?.tests })
    }
  }

  return { howToStart, checkMessage, check, tried, checks }
}
