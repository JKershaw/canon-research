// Sorting: somebody goes through what came of a check, and writes what is the owner's to decide.
import { readText, readJson, short, path } from './util.js'
import * as say from './messages.js'
import * as found from './findings.js'

export function sorting(t) {
  const { p, keep, keeper, changed, begin, slot, guarded, folder, send, finish, stateOf } = t

  /** Everything that came of a check, as a text, or null if there is nothing to go through. */
  async function findingsOf(work, answers, { before = [], tests, builds = [], again = false }) {
    const { cfg } = work.plan
    const lines = new Map(before.flatMap(part => part.lines.map(line => [`${part.name} ${line.number}`, line])))
    const row = one => { const line = lines.get(`${one.part} ${one.number}`); return `- ${one.part}, line ${one.number} on ${one.page}${line?.firm ? ' (firm)' : ''}: ${one.text}\n  What was seen: ${one.saw || 'nothing was written down'}` }
    const settled = one => { const line = lines.get(`${one.part} ${one.number}`); return line && (line.accepted || line.by === 'person') ? line : null }
    const bad = answers.filter(one => one.answer !== true)
    const old = bad.filter(settled)
    const parts = [...new Set(answers.map(one => one.part))].filter(part => part !== '*')
    const decided = await readJson(p.at('.canon', 'decided.json'), {}).catch(() => ({}))
    const open = parts.flatMap(part => (decided[part] ?? []).filter(one => one.answer == null).map(one => ({ part, ...one })))
    const said = (await keeper.ask('said') ?? []).filter(one => one.state !== 'settled')
    if (!bad.length && !open.length && !tests?.not_ok?.length) return null
    const notes = []
    for (const part of parts) {
      const number = builds.find(job => job.part === part)?.number ?? (await p.inUse(part))?.number
      const text = number && await readText(path.join(p.buildFolder(number), 'notes.md'))
      if (text) notes.push(`### ${part}\n\n${short(text.trim(), 12000)}`)
    }
    // What is made once more doesn't count as being there already.
    const sorts = again ? new Set((await p.jobs()).filter(job => job.kind === 'sort').map(job => job.number)) : new Set()
    const list = ((await keeper.ask('decide'))?.list ?? []).filter(one => one.job != null && one.state !== 'dropped' && !(again && one.state === 'open' && sorts.has(one.job)))
    const block = (title, rows) => rows.length ? `## ${title}\n\n${rows.join('\n')}` : null
    return [
      block('Lines that aren\'t true', bad.filter(one => one.answer === false).map(row)),
      block('Lines that nobody could tell', bad.filter(one => one.answer === null).map(row)),
      block('What the owner has said about some of these lines before', old.map(one => { const line = settled(one); return `- ${one.part}, line ${one.number}: ${line.accepted ? `accepted as it is, because: ${line.accepted}` : `answered ${JSON.stringify(line.answer)}`}. What had been seen then: ${line.saw || 'not written down'}` })),
      block('What the project\'s own tests say', tests?.not_ok ?? []),
      block('What the builders had to decide', open.map(one => `- ${one.part}, ${one.page ?? ''}${one.line ? `, "${one.line}"` : ''}: ${one.asked} ${one.decided}`)),
      block('What people have said in their own words', said.map(one => `- ${one.when}: ${one.text}`)),
      block('What is on the owner\'s list already, and doesn\'t have to come again', list.map(one => `- ${one.number}: ${one.text}`)),
      notes.length ? `## The builders' notes\n\n${notes.join('\n\n')}` : null,
      cfg.meet ? `The page about how the parts meet is ${cfg.meet}.` : null,
    ].filter(Boolean).join('\n\n')
  }

  /** What the last check found, with everything that goes with it, or null if there is nothing to go through. */
  async function lastCheck(parts) {
    const jobs = await p.jobs(), last = jobs.findLast(job => job.kind === 'check' && job.state !== 'waiting' && job.state !== 'running')
    if (!last) return null
    // A check has several jobs if there is much to try. They were begun one after the other.
    const its = [last]
    for (let number = last.number - 1; ; number--) { const job = jobs.find(one => one.number === number); if (job?.kind !== 'check' || (job.round ?? null) !== (last.round ?? null)) break; its.unshift(job) }
    const all = await readJson(p.at('.canon', 'answers.json'), {}).catch(() => ({})), numbers = new Set(its.map(job => job.number)), answers = []
    for (const part of parts) for (const line of part.lines) {
      const one = (all[part.name] ?? []).findLast(answer => answer.page === line.page && answer.line === line.text && answer.check != null)
      if (one && numbers.has(one.check)) answers.push({ part: part.name, page: line.page, text: line.text, number: line.number, answer: one.answer ?? null, saw: one.saw ?? '', picture: one.picture ?? null })
    }
    const found = { answers, before: parts, tests: its.map(job => job.tests).find(Boolean), again: true }
    return await findingsOf({ plan: { cfg: await p.config() } }, answers, found) ? found : null
  }

  /** The list once more, from what the last check found. */
  async function sortsAgain(work) {
    const { answers, ...more } = work.plan.sort
    const { go } = await prepared(work, work.plan.pieces[0], answers, more)
    return go
  }

  /** Has somebody go through what came of a check. Gives { again, job }, or null if there is nothing to go through. */
  const sorting = async (...all) => (await prepared(...all))?.go() ?? null

  async function prepared(work, piece, answers, { before, tests, builds, sender = send, hold, again } = {}) {
    const findings = await findingsOf(work, answers, { before, tests, builds, again })
    if (!findings) return null
    const job = await begin(work, piece, say.sort({ thing: work.plan.project.name, findings, limits: piece }))
    const list = { things: [], again: null, other: [], job }
    return { job, go: async () => {
      const free = await slot(job)
      await guarded(job, async () => {
        if (job.stopped) return finish(job, stateOf(job, { how: 'stopped' }))
        await folder(job)
        const result = await sender(job, job.message)
        job.answer = result.answer
        let state = stateOf(job, result)
        if (state[0] === 'done') {
          const value = await found.result(job.folder, job.answer)
          if (!Array.isArray(value?.things)) state = ['failed', 'What it wrote down can\'t be read, so the list holds only what the app knows by itself.']
          else {
            const pages = found.pagesIn(path.join(job.folder, 'canon'))
            const lines = before.flatMap(part => part.lines)
            for (const one of value.things) {
              const kind = ['not_true', 'cannot_tell', 'decided', 'contradiction'].includes(one?.kind) ? one.kind : 'not_true'
              const item = await found.thing(one, { pages, lines, kind, job: job.number })
              // Nothing that the sorter names is dropped. What doesn't fit among the ten waits below the list, and is counted there.
              if (!item) continue
              const seen = item.about.map(about => answers.find(answer => answer.page === about.page && answer.text === about.line)).filter(Boolean)
              item.seen ??= seen.map(answer => answer.saw).filter(Boolean).join('\n') || null
              item.picture = seen.find(answer => answer.picture)?.picture ?? null
              list.things.push(item)
            }
            const named = rows => (Array.isArray(rows) ? rows : []).map(one => {
              const answer = answers.find(answer => answer.part === one?.part && answer.number === Number(one.line))
              return answer && { ...answer, build: work.plan.cfg.parts?.some(part => part.name === one.build) ? one.build : undefined }
            }).filter(Boolean)
            list.again = named(value.again)
            list.other = named(value.other).map(one => ({ part: one.part, page: one.page, line: one.text, text: one.text, number: one.number }))
            // What the page says clearly and only the software gets wrong is a mend, which the Keeper writes beside the check's answer. Building it is agreed to as any build.
            const mend = list.again.map(one => ({ part: one.part, page: one.page, line: one.text, number: one.number }))
            if (!hold) await keep('sorted', { decide: list.things, other: list.other, mend, job: job.number, again })
          }
        }
        await finish(job, state)
      }, free)
      changed('decide', 'status')
      return list
    } }
  }

  return { sorting, sortsAgain, lastCheck }
}
