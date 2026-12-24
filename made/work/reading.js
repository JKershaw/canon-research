// What somebody only reads for: before anything is built, what was said in somebody's own words, and explaining.
import { now, short, fs, path } from './util.js'
import * as say from './messages.js'
import * as found from './findings.js'

export function reading(t) {
  const { p, keep, keeper, changed, begin, slot, guarded, folder, send, finish, stateOf } = t

  /** Has somebody read before anything is built. Gives what the owner has to decide. */
  async function reading(work, piece, sender = send) {
    const { cfg, project } = work.plan
    const parts = cfg.parts?.map(part => part.name)
    const job = await begin(work, piece, say.read({ thing: project.name, limits: cfg.limits, parts, own: piece }))
    return { job, go: async () => {
      const free = await slot(job)
      let must = []
      await guarded(job, async () => {
        if (job.stopped) return finish(job, stateOf(job, { how: 'stopped' }))
        await folder(job)
        const result = await sender(job, job.message)
        job.answer = result.answer
        const state = stateOf(job, result)
        if (state[0] === 'done') {
          const value = await found.result(job.folder, job.answer)
          const pages = found.pagesIn(path.join(job.folder, 'canon'))
          const lines = (await p.parts()).flatMap(part => part.lines)
          const things = []
          for (const one of Array.isArray(value?.things) ? value.things : []) {
            const item = await found.thing(one, { pages, lines, kind: 'contradiction', job: job.number })
            if (item) things.push({ item, must: one.must === true })
          }
          must = things.filter(one => one.must).map(one => one.item)
          const all = [...must, ...things.filter(one => !one.must).map(one => one.item)].slice(0, Math.max(10, must.length))
          if (all.length) await keep('sorted', { decide: all, other: [], job: job.number })
          if (value?.fits === false) state[1] = `One builder probably can't make it within its limits. ${found.words(value.size) ?? ''}`.trim()
          if (!value) state[1] = 'It said what it found in its answer, and not in a form that the app can put on the list.'
        }
        await finish(job, state)
      }, free)
      return { must, job }
    } }
  }

  async function saying(work) {
    const { plan } = work
    const [piece] = plan.pieces
    const text = plan.input.text.trim()
    // What was said before and never got through is taken up again, and isn't there twice.
    const before = (await keeper.ask('said') ?? []).findLast(one => one.state === 'waiting' && one.text === text)
    const when = before?.when ?? now(), kept = !plan.input.picture && before?.picture ? p.at('.canon', 'seen', path.basename(before.picture)) : null
    const job = await begin(work, piece, say.sort({ thing: plan.project.name, findings: text + (plan.input.picture || kept ? '\n\nA picture belongs to it: `picture` beside `canon/`.' : ''), limits: piece, said: true }))
    await saidList(list => !before ? [...list, { when, text, picture: plan.input.picture ?? null, state: 'waiting', about: null }]
      : plan.input.picture ? list.map(one => one.when === when && one.text === text ? { ...one, picture: plan.input.picture } : one) : list)
    return async () => {
      const free = await slot(job)
      await guarded(job, async () => {
        if (job.stopped) return finish(job, stateOf(job, { how: 'stopped' }))
        await folder(job)
        let picture = null
        if (plan.input.picture) {
          const [, type, data] = /^data:image\/(\w+);base64,(.*)$/s.exec(plan.input.picture)
          picture = path.join(job.folder, `picture.${type === 'jpeg' ? 'jpg' : type}`)
          await fs.writeFile(picture, Buffer.from(data, 'base64'))
        } else if (kept) { picture = path.join(job.folder, `picture${path.extname(kept)}`); await fs.copyFile(kept, picture).catch(() => { picture = null }) }
        const result = await send(job, picture ? job.message.replace('`picture` beside', `\`${path.basename(picture)}\` beside`) : job.message)
        job.answer = result.answer
        let state = stateOf(job, result)
        if (state[0] === 'done') {
          const value = await found.result(job.folder, job.answer)
          if (!Array.isArray(value?.things) || !value.things.length) state = ['failed', 'What it wrote down can\'t be read. What was said is kept.']
          else await took(value.things, { job, when })
        }
        await finish(job, state)
      }, free)
      changed('said', 'decide', 'status')
    }
  }

  /** What came of something that somebody has said, each thing of its own. */
  async function took(things, { job, when }) {
    const name = (await keeper.ask('said') ?? []).find(one => one.when === when)?.picture ?? null
    const pages = found.pagesIn(path.join(job.folder, 'canon'))
    const parts = await p.parts()
    const lines = parts.flatMap(part => part.lines.map(line => ({ ...line, part: part.name })))
    const decide = [], states = []
    for (const one of things.slice(0, 30)) {
      const item = await found.thing({ ...one, text: one?.text ?? one?.saw }, { pages, lines, kind: 'said', job: job.number })
      if (!item) continue
      const about = item.about[0] ?? (() => { const [first] = item.answers.flatMap(answer => answer.changes ?? []); return first ? { page: first.page, line: null } : null })()
      const line = one.what === 'not_done' && about && lines.find(line => line.page === about.page && line.text === about.line)
      if (line) {
        await keeper.do('answer', { part: line.part, line: line.number, text: line.text, mend: true, saw: found.words(one.saw) ?? item.text })
        states.push({ state: 'to_build', about: { page: line.page, line: line.text } })
      } else {
        // It is kept with the words already.
        item.picture = name
        decide.push(item)
        states.push({ state: 'to_decide', about, thing: decide.length - 1 })
      }
    }
    if (decide.length) {
      const { numbers } = await keep('sorted', { decide, other: [], job: job.number })
      for (const state of states) if (state.thing != null) state.thing = numbers[state.thing]
    }
    if (!states.length) return
    // Each thing that was said stays on record on its own. The first keeps the words as they were said.
    await saidList(list => list.flatMap(entry => entry.when !== when ? [entry] : [{ ...entry, ...states[0] },
      ...states.slice(1).map((state, at) => ({ ...entry, when: new Date(+new Date(when) + at + 1).toISOString(), ...state }))]))
  }

  let saidChain = Promise.resolve()
  function saidList(change) {
    const done = saidChain.then(async () => {
      const list = (await keeper.ask('said') ?? []).map(one => ({ ...one, picture: one.picture?.replace?.(/^seen\//, '') ?? null }))
      const next = change(list)
      if (JSON.stringify(next) !== JSON.stringify(list)) { await keep('said', next); changed('said', 'decide', 'status') }
    })
    saidChain = done.catch(() => {})
    return done
  }

  /** What somebody said is settled when its line has been tried and is true. */
  async function settleSaid() {
    const lines = (await p.parts()).flatMap(part => part.lines)
    await saidList(list => list.map(one => one.state !== 'to_build' || !one.about?.line ? one
      : lines.some(line => line.page === one.about.page && line.text === one.about.line && line.answer === true) ? { ...one, state: 'settled' } : one))
  }

  async function explaining(work) {
    const [piece] = work.plan.pieces
    const changes = (await keeper.ask('changes').catch(() => []) ?? []).slice(0, 10)
    const text = changes.map(one => `## ${one.when}${one.what ? `: ${one.what}` : ''}\n\n${(one.pages ?? []).map(page => `${page.page}:\n${(page.lines ?? []).slice(0, 40).map(line => [line.was != null && `- was: ${line.was}`, line.is != null && `- is: ${line.is}`].filter(Boolean).join('\n')).join('\n')}`).join('\n\n')}`).join('\n\n')
    const bad = p.here ? (await p.parts()).flatMap(part => part.lines.filter(line => line.answer === false && !line.accepted).map(line => `- ${line.text}`)).slice(0, 30) : []
    const job = await begin(work, piece, say.explain({ limits: piece, foreign: !p.here, changes: `The latest changes:\n\n${short(text || 'None are known.', 40000)}${bad.length ? `\n\nLines that aren't true at the moment:\n\n${bad.join('\n')}` : ''}` }))
    return async () => {
      const free = await slot(job)
      await guarded(job, async () => {
        if (job.stopped) return finish(job, stateOf(job, { how: 'stopped' }))
        await folder(job)
        const result = await send(job, job.message, { readonly: true })
        job.answer = result.answer
        const state = stateOf(job, result)
        await finish(job, state[0] === 'done' && !job.answer ? ['failed', 'It said nothing.'] : state)
      }, free)
      changed('explained')
    }
  }

  return { reading, saying, settleSaid, explaining }
}
