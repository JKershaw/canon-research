// The light: one reader, and others who say what they would make of the words.
import { tmpdir } from 'node:os'
import { now, many, cents, hash, random, readJson, readText, fs, path } from './util.js'
import * as say from './messages.js'
import * as found from './findings.js'

export function light(t) {
  const { p, keep, keeper, changed, begin, topUp, slot, guarded, folder, send, finish, stateOf } = t

  async function lights(work) {
    const jobs = []
    for (const piece of work.plan.pieces) jobs.push(await begin(work, piece, await lightMessage(work.plan, piece)))
    return () => Promise.all(jobs.map(async job => {
      const free = await slot(job)
      await guarded(job, async () => { await topUp(job, piece => lightMessage(work.plan, piece)); await light(job) }, free)
    }))
  }

  async function oldThings(pages) {
    const { rounds = [] } = await readJson(p.at('.canon', 'light', 'light.json'), {})
    return pages.flatMap(page => (rounds.filter(round => round.pages && page in round.pages).at(-1)?.things ?? []).filter(thing => thing.page === page).map(({ id, page, kind, name, ask }) => ({ id, page, kind, name, ask })))
  }

  /** The first message. A page of a part that was built can be compared with what is there. */
  async function lightMessage(plan, piece) {
    const built = (await p.parts()).filter(part => !['never_built', 'unknown'].includes(part.state))
    const about = built.some(part => part.name === '*' || piece.pages.includes(part.page) || part.lines.some(line => piece.pages.includes(line.page)))
    piece.compare = about
    return say.lightFirst({ thing: plan.project.name, how: about ? await t.howToStart(plan) : null, pages: piece.pages, old: await oldThings(piece.pages), limits: shares(piece).reader })
  }

  // Everybody together keeps to the limit: the reader has two fifths for finding out, and three tenths for comparing.
  const shares = ({ dollars, minutes }, others = 4) => ({
    reader: { dollars: cents(dollars * 0.4), minutes: minutes * 0.4 },
    other: { dollars: cents(dollars * 0.3 / others), minutes: minutes * 0.3 },
    last: { dollars: cents(dollars * 0.3), minutes: minutes * 0.3 },
  })

  async function light(job) {
    const { plan } = job.work, { pages } = job.piece, { others } = plan
    const limit = shares(job, others.length)
    if (job.stopped) return finish(job, stateOf(job, { how: 'stopped' }))
    await folder(job)
    const canon = path.join(job.folder, 'canon')
    // Pages that nothing was built from can't be compared with anything.
    if (!job.piece.compare) await fs.rm(path.join(job.folder, 'made'), { recursive: true, force: true })
    const old = await oldThings(pages)
    const first = await send(job, job.message, limit.reader)
    job.answer = first.answer
    let state = stateOf(job, first)
    if (state[0] !== 'done') return finish(job, state)
    const things = [], ids = new Set()
    for (const one of (await found.result(job.folder, first.answer))?.things ?? []) {
      const page = String(one?.page ?? '').replace(/^canon\//, '')
      if (!pages.includes(page) || !found.words(one.ask)) continue
      const before = old.find(thing => thing.id === one.id && thing.page === page)
      let id = before && !ids.has(before.id) ? before.id : `t${random(4)}`
      ids.add(id)
      const text = job.piece.compare ? found.words(one.now?.text) : null
      const place = Array.isArray(one.now?.place) && one.now.place.length === 4 && one.now.place.every(Number.isFinite) ? one.now.place : null
      const picture = text ? await found.pictureIn(job.folder, one.now?.picture) : null
      things.push({ id, page, kind: ['sees', 'happens', 'says', 'keeps', 'promises', 'means'].includes(one.kind) ? one.kind : 'means', name: found.words(one.name) ?? one.ask, ask: before?.ask ?? one.ask.trim(), now: text ? { text, ...(picture ? { picture } : {}), ...(place ? { place } : {}) } : null })
    }
    if (!things.length) return finish(job, ['failed', 'It asked no question that the app can read.'])

    const questions = things.map(({ id, page, kind, ask }) => ({ id, page, kind, ask }))
    const given = await Promise.all(others.map(async worker => {
      const at = await fs.mkdtemp(path.join(tmpdir(), 'canon-light-'))
      try {
        await fs.cp(canon, path.join(at, 'canon'), { recursive: true })
        await fs.writeFile(path.join(at, 'questions.json'), JSON.stringify(questions, null, 1) + '\n')
        await fs.writeFile(path.join(at, '.canon-worker'), 'This folder belongs to an AI that is at work. From here, Canon starts no other.\n')
        const result = await send(job, say.lightOther({ thing: plan.project.name, limits: limit.other }), { worker, at, ...limit.other, silent: true })
        if (result.how === 'stopped' || result.how === 'time' || result.failed) return { why: result.why ?? 'its time was up' }
        const list = (await found.result(at, result.answer))?.answers
        if (!Array.isArray(list)) return { why: 'its answers can\'t be read' }
        return { answers: things.map(thing => { const one = list.find(answer => answer?.id === thing.id); return { text: found.words(one?.text), own: one?.own === true } }) }
      } finally { await fs.rm(at, { recursive: true, force: true }).catch(() => {}) }
    }))
    if (job.stopped) return finish(job, stateOf(job, { how: 'stopped' }))
    const sheets = given.filter(one => one.answers), lost = given.filter(one => !one.answers)
    if (sheets.length < 2) return finish(job, ['failed', `Only ${sheets.length} of the ${others.length} others answered, and it takes two. ${lost[0].why}`])

    const asked = things.map((thing, at) => ({ id: thing.id, page: thing.page, question: thing.ask, now: thing.now?.text ?? null, answers: sheets.map(sheet => sheet.answers[at].text) }))
    for (const old of ['result.json', 'tries/result.json']) await fs.rm(path.join(job.folder, old), { force: true })
    const message = say.lightLast({ answers: asked, limits: limit.last })
    const last = await send(job, message, limit.last)
    state = stateOf(job, last)
    if (state[0] !== 'done') return finish(job, state)
    const compared = (await found.result(job.folder, last.answer))?.things
    if (!Array.isArray(compared)) return finish(job, ['failed', 'How the answers were put together can\'t be read.'])
    const text = found.pagesIn(canon)
    const all = (await p.parts()).flatMap(part => part.lines)
    for (const [at, thing] of things.entries()) {
      const one = compared.find(other => other?.id === thing.id) ?? {}
      const lines = []
      for (const line of Array.isArray(one.lines) ? one.lines : []) { const same = await text.line(thing.page, line, all); if (same && !lines.includes(same)) lines.push(same) }
      // An answer that nobody has put anywhere is one of its own, and without the original there is no group 0.
      let free = Math.max(0, ...(Array.isArray(one.sheets) ? one.sheets.filter(Number.isInteger) : [])) + 1
      thing.lines = lines
      thing.sheets = sheets.map((sheet, by) => {
        const answer = sheet.answers[at], group = one.sheets?.[by]
        return { text: answer.text, group: Number.isInteger(group) && group >= 0 && (group !== 0 || thing.now) ? group : free++, own: answer.own }
      })
      const used = new Set([...(thing.now ? [0] : []), ...thing.sheets.map(sheet => sheet.group)])
      thing.groups = (Array.isArray(one.groups) ? one.groups : []).filter(group => used.has(group?.group) && found.words(group.sentence)).map(({ group, sentence }) => ({ group, sentence }))
    }
    job.answer = [first.answer, last.answer].filter(Boolean).join('\n\n---\n\n')
    const prints = {}
    for (const page of pages) prints[page] = hash(await fs.readFile(path.join(canon, page)))
    // The Keeper gives the number, because another round of the light can be ending at the same time.
    await keep('lit', { job: job.number, when: now(), how: 'asked', by: sheets.length, cost: job.unknown ? null : cents(job.cost * 100) / 100, pages: prints, things })
    await looseOnes(job, things)
    changed('bench', 'project', 'status', 'decide')
    return finish(job, ['done', lost.length ? `${many(lost.length, 'of the others', 'of the others')} gave no answer, and it went on with the rest: ${lost[0].why}` : null])
  }

  /** The sentences for what others understood differently, for the owner's list: at most three, the loosest first. */
  async function looseOnes(job, things) {
    const open = ((await keeper.ask('decide'))?.list ?? []).filter(one => one.kind === 'light' && one.state !== 'settled')
    const items = []
    for (const thing of things) {
      const sizes = new Map()
      for (const { group } of thing.sheets) sizes.set(group, (sizes.get(group) ?? 0) + 1)
      const all = thing.sheets.length, largest = [...sizes].sort((a, b) => b[1] - a[1])[0]
      const apart = Math.max(1 - largest[1] / all, thing.now ? 1 - (sizes.get(0) ?? 0) / all : 0)
      const wanted = thing.groups.find(one => one.group === (thing.now ? 0 : largest[0]))
      if (apart < 0.5 || !wanted || open.some(one => one.text.includes(thing.ask) && one.about?.[0]?.page === thing.page)) continue
      const text = await readText(path.join(job.folder, 'canon', thing.page), '')
      const row = text.split('\n').find(row => thing.lines[0] && row.includes(thing.lines[0])) ?? text.trimEnd().split('\n').at(-1)
      const sign = /^\s*[-*+]\s+/.exec(row)?.[0]
      if (!row.trim() || /^\s*\|/.test(row) || row.startsWith('#')) continue
      const made = [...sizes].sort((a, b) => b[1] - a[1]).map(([group, count]) => `${count} would make: ${thing.sheets.find(sheet => sheet.group === group).text ?? 'nothing of the kind'}`)
      items.push({ apart, item: {
        kind: 'light', about: [{ page: thing.page, line: thing.lines[0] ?? null }],
        text: `Others understood this differently. ${thing.ask}${thing.now ? ` Now it is: ${thing.now.text}` : ''}`, seen: made.join('\n'), picture: null,
        answers: [{ letter: 'a', text: 'Yes, put this sentence on the page.', does: thing.now ? 'keep' : 'change', changes: [{ page: thing.page, old: row, new: `${row}${sign ? `\n${sign}` : '\n\n'}${wanted.sentence}` }] }, { letter: 'b', text: 'Leave it open.', does: 'nothing' }], state: 'open', answer: null, job: job.number,
      } })
    }
    items.sort((a, b) => b.apart - a.apart)
    if (items.length) await keep('sorted', { decide: items.slice(0, 3).map(one => one.item), other: [], job: job.number })
  }

  return { lights }
}
