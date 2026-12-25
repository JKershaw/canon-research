// What would be done, and the most it could cost. Nothing that costs money starts without this.
import { Refusal, cents, money, span, many, random, readText, readJson, hash, filesIn, path } from './util.js'
import { team, guard } from './workers.js'
import { divide, enough as enoughFor, lowest, together, changeCosts } from './money.js'
import { numbersIn } from './building.js'

const KINDS = ['round', 'read', 'build', 'check', 'say', 'light', 'explain', 'sort']
export const MOST_LINES = 60
const MOST_PAGES = 12
export const name = part => part === '*' ? 'the whole' : part
/** Parts in a sentence: up to three by name, and more than that only counted. */
export const someParts = (parts, all = parts.filter(part => part !== '*')) => all.length > 3 ? `${all.length} parts${all.length < parts.length ? ' and the whole' : ''}` : parts.map(name).join(', ')

/** Whether nobody has to try a line. It has to be tried again if a part that this one uses is another one since.
 *  What the owner has said about an earlier build holds on, and is tried all the same, so that somebody can see whether it is still the same. */
export const answered = line => line.carried !== 'untried' && !line.stale && (line.answer === true || line.answer === false || line.answer === null || Boolean(line.accepted))

/** Work with nothing to do for it is refused, with what one could do instead. */
const nothing = (message, next) => new Refusal('bad_input', message, next)

export function offers({ p, keeper, engine }) {
  const kept = new Map()

  /** What the same work cost and took the time before. */
  function lastOf(jobs, kind, part, changed = false) {
    const job = jobs.filter(one => one.kind === kind && (one.from != null) === changed && (one.part ?? null) === (part ?? null) && one.state === 'done' && one.ended && one.started).at(-1)
    return job ? { number: job.number, dollars: job.cost ?? null, minutes: (new Date(job.ended) - new Date(job.started)) / 60000 } : null
  }

  /** Divides an amount among pieces, if it is less than all their limits. */
  async function handOut(pieces, most, parts) {
    for (const piece of pieces) {
      piece.limit = piece.dollars
      piece.weight = piece.lines?.length ?? piece.pages?.length ?? (piece.from != null ? Math.max(1, piece.about.length) : piece.kind === 'build' ? parts.find(part => part.name === piece.part)?.lines.length ?? 1 : 0)
      piece.before = piece.last?.dollars ?? (piece.from != null ? changeCosts(piece.other.last?.dollars) : null)
      // Somebody may have tried only a few of the lines last time, and all of them now.
      if (piece.kind === 'check' && piece.before != null) {
        const then = await readJson(path.join(p.buildFolder(piece.last.number), 'lines.json')).catch(() => null)
        if (then?.length) piece.before *= piece.weight / then.length
      }
    }
    if (pieces.reduce((sum, one) => sum + one.limit, 0) <= most + 1e-9) return { taken: pieces, leftOut: [] }
    divide(pieces, most).forEach((dollars, at) => { pieces[at].dollars = dollars })
    const taken = pieces.filter(one => one.dollars != null)
    together(taken)
    return { taken, leftOut: pieces.filter(one => one.dollars == null) }
  }

  /** What is left out, each part once, with how many of its lines if some of them are tried. */
  function namesOf(leftOut, taken) {
    const parts = [...new Set(leftOut.filter(one => one.part != null).map(one => one.part))].map(part => {
      const of = list => list.filter(one => one.part === part).reduce((sum, one) => sum + (one.lines?.length ?? 0), 0)
      return of(taken) ? `${many(of(leftOut), 'line')} of ${name(part)}` : name(part)
    })
    return [...parts, ...leftOut.flatMap(one => one.pages ?? []), ...(leftOut.some(one => one.kind === 'sort') ? ['going through the answers'] : [])]
  }

  /** The longest that pieces can take, with so many at once and some waiting for others. */
  function longest(pieces, atOnce, needs = {}) {
    const ends = new Map(), busy = Array(atOnce).fill(0)
    for (const piece of pieces) {
      const slot = busy.indexOf(Math.min(...busy))
      const from = Math.max(busy[slot], piece.after ? Math.max(0, ...ends.values()) : 0, ...(needs[piece.part] ?? []).map(one => ends.get(one) ?? 0), piece.kind === 'check' ? ends.get(piece.part) ?? 0 : 0)
      busy[slot] = from + piece.minutes
      ends.set(piece.part ?? piece.kind, Math.max(ends.get(piece.part ?? piece.kind) ?? 0, busy[slot]))
    }
    return Math.max(0, ...busy)
  }

  /** The parts that need building, and those of which a person has to say it. */
  async function needing(parts) {
    const own = parts.filter(part => part.name !== '*')
    return {
      build: own.filter(part => part.state === 'never_built' || part.again),
      perhaps: own.filter(part => part.state === 'perhaps_changed'),
    }
  }

  const isBuilt = part => !['never_built', 'unknown'].includes(part.state)
  /** What was there before the app can be tried as well. It counts as built from the pages as they are then. */
  const isThere = part => part.state === 'unknown' && p.here && part.name !== '*'
  const canTry = part => isBuilt(part) || isThere(part)

  /** Notes which parts were there before the app, so that they count as built from the pages when they are tried. */
  function adopting(plan, says, parts) {
    plan.adopt = parts.filter(isThere).map(part => part.name)
    if (plan.adopt.length) says.push(`${someParts(plan.adopt)} ${plan.adopt.length === 1 ? 'was' : 'were'} there already. From now on ${plan.adopt.length === 1 ? 'it counts' : 'they count'} as made from the pages as they are. Nothing in ${plan.adopt.length === 1 ? 'it' : 'them'} is changed.`)
  }

  function choose(parts, names) {
    if (names == null) return null
    if (!Array.isArray(names) || names.some(one => typeof one !== 'string')) throw new Refusal('bad_input', '`parts` is a list of names.', 'Name the parts as they stand in the status.')
    return names.length ? names.map(one => {
      const found = parts.find(part => part.name === one) ?? parts.find(part => part.page === one)
      if (!found) throw new Refusal('not_found', `There is no part called "${one}".`, `These are the parts: ${parts.map(part => part.name).join(', ')}.`)
      return found
    }) : null
  }

  const listed = names => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

  /** Whether each part is changed or made anew: what the Keeper suggests, unless somebody has chosen the other way. */
  async function waysOf(names, input, known) {
    const wants = (value, part) => value === true || (Array.isArray(value) && value.includes(part))
    for (const key of ['new', 'change']) if (input[key] != null && typeof input[key] !== 'boolean') choose(known, input[key])
    const ways = {}
    for (const part of names) {
      const way = ways[part] = await keeper.since(part), suggested = way.way
      if (input.everything || wants(input.new, part)) way.way = 'new'
      else if (wants(input.change, part)) {
        if (!way.can) throw nothing(`${part} can't be changed, because ${way.why}.`, way.adopt ? `Have it made from nothing. Or, if you know that it was built from the pages as they are now, say so with \`canon adopt ${part}\`. From then on it can be changed.` : 'Have it made from nothing.')
        way.way = 'change'
      }
      way.chosen = way.way !== suggested
    }
    return ways
  }
  /** What a piece needs to know if it is one of building: the build that it changes, and what the other way was. */
  function wayFor(part, way, jobs, limits) {
    const changed = way.way === 'change', other = changed ? 'new' : 'change'
    return {
      ...(changed ? { from: way.from, about: numbersIn(way) } : {}), last: lastOf(jobs, 'build', part, changed), why: way.why,
      other: changed || way.can ? { way: other, dollars: limits.dollars, last: lastOf(jobs, 'build', part, !changed) } : null,
    }
  }
  /** Says which of the two is done, and why. What each may cost stands beside its piece. */
  const saysWay = (piece, way) => `${name(piece.part)} is ${piece.from != null ? 'changed and not made anew' : 'built from nothing'}${way.chosen ? `, as you have chosen. ${way.why[0].toUpperCase()}${way.why.slice(1)}` : `: ${way.why}`}.`

  const isTrue = line => line.answer === true && !line.accepted

  /** The parts in the order in which they are needed. */
  function inOrder(cfg, names) {
    const done = []
    const visit = (one, way) => {
      if (done.includes(one) || way.includes(one)) return
      for (const need of cfg.parts?.find(part => part.name === one)?.needs ?? []) if (names.includes(need)) visit(need, [...way, one])
      done.push(one)
    }
    for (const one of names) visit(one, [])
    return done
  }

  /** The pieces of a check: several goes if there are many lines, and the sorting after them. */
  function checkPieces(todo, { worker, limits, jobs, minutes }) {
    const pieces = []
    for (const { part, lines } of todo) {
      const goes = Math.ceil(lines.length / MOST_LINES)
      const last = lastOf(jobs, 'check', part.name)
      const size = Math.ceil(lines.length / goes)
      for (let go = 0; go < goes; go++) pieces.push({
        kind: 'check', part: part.name, worker, lines: lines.slice(go * size, (go + 1) * size), last,
        dollars: Math.floor(limits.dollars / goes * 100) / 100, minutes: (minutes ?? limits.minutes) / goes, go, goes,
      })
    }
    return pieces
  }

  async function offer(input = {}) {
    const { kind } = input
    if (!KINDS.includes(kind)) throw new Refusal('bad_input', `"${kind}" is nothing that can be offered.`, `These can: ${KINDS.join(', ')}.`)
    for (const key of ['dollars', 'minutes']) if (input[key] != null && !(typeof input[key] === 'number' && input[key] > 0 && Number.isFinite(input[key]))) throw new Refusal('bad_input', `\`${key}\` has to be a number above 0.`, 'Name an amount, or leave it out.')
    if (!p.here && kind !== 'explain') throw new Refusal('looking', 'This project is only for looking. Nothing in it can be changed, built or checked.', `To work on it, make a copy of your own: with "Make my own copy" in the window, or with \`canon copy --in ${p.place}\`.`)
    await guard(p.here ? p.place : null, typeof input.worker === 'object' ? input.worker?.command : input.worker)

    const cfg = await p.config()
    const crew = await team(p, cfg, input)
    const jobs = await p.jobs()
    const status = await keeper.ask('status')
    const parts = await p.parts()
    const project = await keeper.ask('project')
    const says = []
    const plan = { kind, input, cfg, project: { name: project.name, first: project.first ?? status.first }, commands: [], pieces: [] }
    if (kind !== 'explain' && !plan.project.first) throw new Refusal('bad_input', project.kind === 'unclear' ? 'It isn\'t clear which page is about the whole.' : 'There is no description here yet.', project.kind === 'unclear' ? `Choose the first page: ${(project.choose ?? []).map(one => one.id ?? one).join(', ')}.` : 'Say in a sentence what you would like to make: `canon new "SENTENCE"`.')

    const has = status.left != null
    const left = has ? Math.max(0, status.left - engine.reserved()) : null
    const most = Math.min(input.dollars ?? Infinity, left ?? Infinity)
    const helper = p.limitsFor('read', cfg.limits)
    const busy = part => { if (engine.building(part)) throw new Refusal('busy', `${name(part)} is being built already.`, 'Wait for it with `canon wait`, or stop it.') }
    const commandsOf = []
    let minutes, last

    if (kind === 'build' || kind === 'round') {
      const need = await needing(parts)
      const named = choose(parts, input.parts)
      const own = parts.filter(part => part.name !== '*')
      let chosen
      if (named) chosen = named.some(part => part.name === '*') ? own : named
      else if (input.everything) chosen = own
      else chosen = need.build
      plan.parts = inOrder(cfg, chosen.map(part => part.name))
      plan.before = parts
      if (!input.everything && !named && need.perhaps.length) says.push(`${[...new Set(need.perhaps.map(part => part.replaced?.length ? `${part.replaced.length > 3 ? someParts(part.replaced) : listed(part.replaced)} ${part.replaced.length === 1 ? 'is another one' : 'are others'} now than when ${part.name} was built or last checked.` : 'The page about the whole has changed, or the one that says how the parts meet.'))].join(' ')} That may matter for ${someParts(need.perhaps.map(part => part.name))}. ${need.perhaps.length === 1 ? 'It is' : 'They are'} not built unless you name ${need.perhaps.length === 1 ? 'it' : 'them'}.`)
      if (input.builders != null && !(Number.isInteger(input.builders) && input.builders >= 1 && input.builders <= 10)) throw new Refusal('bad_input', '`builders` is a whole number from 1 to 10.', 'Name how many should build each part.')
      if (kind === 'build' && input.builders > 1) throw new Refusal('bad_input', 'Several builders for one part are only possible in a whole round, where each result is tried and the best one is taken.', 'Order a round with so many builders.')
      if (kind === 'build' && !plan.parts.length) throw nothing('Nothing needs building.' + (says.length ? ' ' + says.join(' ') : ''), 'Name a part to build it all the same, or check what is there.')
      plan.parts.forEach(busy)
      if (kind === 'build') plan.ways = await waysOf(plan.parts, input, parts)
      plan.foreign = {}
      const saved = []
      for (const part of plan.parts) {
        const found = await p.foreign(cfg, part)
        plan.foreign[part] = found
        saved.push(...Object.keys(found))
      }
      plan.files = saved
      if (saved.length) says.push(`The app didn't put ${saved.length === 1 ? 'this file' : `these ${saved.length} files`} there, or ${saved.length === 1 ? 'it has' : 'they have'} changed since: ${saved.slice(0, 12).join(', ')}${saved.length > 12 ? ' and more' : ''}. ${kind === 'build' && plan.parts.every(part => plan.ways[part].way === 'change' || !Object.keys(plan.foreign[part]).length) ? 'They go along to whoever changes it, who may change them too.' : 'The new build takes their place. If the software saved something there, the new one won\'t have it.'} The pack Storage says how it is kept outside: \`canon pack storage --keep ${plan.parts[0]}\` puts it on the page.`)
      if (!jobs.some(job => job.kind === 'build')) says.push('What the pages say, an AI does on this computer. So read them before this first build, also the packs.')
    }

    if (kind === 'build') {
      const worker = await crew.role('build')
      const limits = p.limitsFor('build', cfg.limits)
      plan.pieces = plan.parts.map(part => ({ kind: 'build', part, worker, dollars: limits.dollars, minutes: input.minutes ?? limits.minutes, ...wayFor(part, plan.ways[part], jobs, limits) }))
      commandsOf.push(worker)
    }

    if (kind === 'check') {
      const named = choose(parts, input.parts)
      const chosen = named ?? parts.filter(part => (part.name === '*' ? parts.some(canTry) : canTry(part)) && (input.missed ? part.lines.some(isTrue) : input.again || part.lines.some(line => !answered(line))))
      const unbuilt = chosen.filter(part => part.name === '*' ? !parts.some(canTry) : !canTry(part))
      if (unbuilt.length) throw nothing(`There is nothing to try yet: ${unbuilt[0].why ?? `${name(unbuilt[0].name)} was never built.`}`, 'Build first.')
      let todo
      if (input.lines != null) {
        if (!Array.isArray(input.lines) || !input.lines.length) throw new Refusal('bad_input', '`lines` is a list of numbers.', 'Name the numbers that the status shows.')
        const from = named ?? (parts.length === 1 ? parts : null)
        if (from?.length !== 1) throw new Refusal('bad_input', 'It isn\'t clear which part these lines belong to.', 'Name one part together with the lines.')
        const lines = [...new Set(input.lines.map(Number))].map(number => from[0].lines.find(line => line.number === number) ?? (() => { throw new Refusal('not_found', `${name(from[0].name)} has no line ${number}.`, `Its lines go from 1 to ${from[0].lines.length}.`) })())
        todo = [{ part: from[0], lines: input.missed ? lines.filter(isTrue) : lines }].filter(one => one.lines.length)
      } else if (input.missed) todo = chosen.map(part => ({ part, lines: part.lines.filter(isTrue) })).filter(one => one.lines.length)
      else todo = chosen.map(part => ({ part, lines: input.again ? part.lines : part.lines.filter(line => !answered(line)) })).filter(one => one.lines.length)
      if (!todo.length && input.missed) throw nothing('Nobody has called a line true here yet, so nothing can have been missed.', 'Have it checked first.')
      if (!todo.length) throw nothing('Every line has an answer already.', 'To have them all tried again, by somebody new, say `--again`.')
      adopting(plan, says, todo.map(one => one.part))
      const worker = await crew.role('check')
      const limits = p.limitsFor('check', cfg.limits)
      const checks = checkPieces(todo, { worker, limits, jobs, minutes: input.minutes })
      if (input.missed) for (const piece of checks) Object.assign(piece, { missed: true, known: todo.find(one => one.part.name === piece.part).part.lines.filter(line => line.accepted || line.answer === false || line.answer === null) })
      const sorter = { kind: 'sort', part: null, worker, ...helper, last: lastOf(jobs, 'sort', null), after: true }
      plan.pieces = [...checks, sorter]
      plan.tests = cfg.tests
      commandsOf.push(worker)
      says.push(`${todo.length > 3 ? `${todo.reduce((sum, one) => sum + one.lines.length, 0)} lines of ${someParts(todo.map(one => one.part.name))}` : todo.map(one => `${many(one.lines.length, 'line')} of ${name(one.part.name)}`).join(', ')} ${todo.length === 1 && todo[0].lines.length === 1 ? 'is' : 'are'} ${input.missed ? 'gone through once more by somebody who knows what the last one found, and looks only for what was missed' : 'tried by somebody who didn\'t make it'}. After that an AI goes through what came of it, and writes down what is yours to decide.`)
    }

    if (kind === 'sort') {
      plan.sort = await engine.lastCheck(parts)
      if (!plan.sort) throw nothing('Nothing was found that somebody would have to go through.', 'Have it checked first.')
      const worker = await crew.role('check')
      plan.pieces = [{ kind, part: null, worker, ...helper, minutes: input.minutes ?? helper.minutes, last: lastOf(jobs, kind, null) }]
      commandsOf.push(worker)
      says.push('An AI goes once more through what the last check found, and makes the list of what is yours to decide. No line is tried again.')
    }

    if (kind === 'read' || kind === 'say' || kind === 'explain') {
      const worker = await crew.role('check')
      if (kind === 'say') {
        if (typeof input.text !== 'string' || !input.text.trim()) throw new Refusal('bad_input', 'Nothing was said.', 'Say in your own words what is wrong, or what you would like.')
        if (input.picture != null && !/^data:image\/(png|jpeg|webp|gif);base64,/.test(input.picture)) throw new Refusal('bad_input', 'The picture isn\'t one that the app can read.', 'Give it as PNG, JPEG, WebP or GIF.')
      }
      plan.pieces = [{ kind, part: null, worker, ...helper, minutes: input.minutes ?? helper.minutes, last: lastOf(jobs, kind, null) }]
      if (!p.here && worker.kind !== 'claude') says.push('The words of somebody else go to the command that you have chosen. They could ask it to do something on this computer.')
      commandsOf.push(worker)
      says.push({ read: 'An AI reads all the pages. It lists what contradicts itself, what a builder would have to guess and what can\'t work. It changes nothing.', say: 'An AI reads this together with the pages, and what comes of it is yours to decide.', explain: 'An AI reads the pages and the latest changes, and says in a few sentences what this is and what has been going on.' }[kind])
    }

    if (kind === 'light') {
      const known = new Map((project.pages ?? []).filter(page => typeof page.text === 'string').map(page => [page.id, page]))
      const light = await readJson(p.at('.canon', 'light', 'light.json'), { rounds: [] })
      let pages = input.pages
      if (pages != null && (!Array.isArray(pages) || !pages.length)) pages = null
      const prints = {}
      const print = async page => prints[page] ??= hash(await readText(path.join(cfg.pages, page), ''))
      if (pages) { for (const page of pages) if (!known.has(page)) throw new Refusal('not_found', `There is no page "${page}".`, 'Look for it with `canon pages`.') }
      else {
        pages = []
        for (const page of known.keys()) {
          if (page.startsWith('packs/')) continue
          const round = (light.rounds ?? []).filter(one => one.pages && page in one.pages).at(-1)
          if (!round || round.pages[page] !== await print(page)) pages.push(page)
        }
      }
      if (!pages.length) throw nothing('Somebody has looked at every page since it was changed.', 'Name a page to have it looked at again.')
      const reader = await crew.role('check')
      plan.others = await crew.others()
      const limits = p.limitsFor('light', cfg.limits)
      for (let at = 0; at < pages.length; at += MOST_PAGES) plan.pieces.push({ kind: 'light', part: null, pages: pages.slice(at, at + MOST_PAGES), worker: reader, ...limits, minutes: input.minutes ?? limits.minutes, last: lastOf(jobs, 'light', null) })
      commandsOf.push(reader, ...plan.others)
      says.push(`${many(pages.length, 'page')}: one AI asks about each, ${plan.others.length} others say what they would make of the words, and the first one compares.`)
    }

    if (kind === 'round') {
      const builder = await crew.role('build'), checker = await crew.role('check')
      commandsOf.push(builder, checker)
      await planRound({ plan, input, parts, jobs, cfg, builder, checker, helper, most, left, says })
      minutes = plan.minutes
      last = plan.last
    }

    let pieces = plan.pieces
    if (kind !== 'round') {
      const all = pieces.reduce((sum, one) => sum + one.dollars, 0), { taken, leftOut } = await handOut(pieces, most, parts)
      if (!taken.some(piece => piece.kind !== 'sort' || kind === 'sort')) {
        const least = pieces.filter(one => one.kind !== 'sort' || kind === 'sort').sort((a, b) => lowest(a) - lowest(b))[0], after = kind === 'sort' ? [] : pieces.filter(one => one.kind === 'sort')
        throw new Refusal('budget', `It doesn't fit into the ${money(most)} that may still be spent. It needs at least ${money(enoughFor([least, ...after]))}, and can cost ${money(all)}.`, 'Ask for a larger amount, or choose less work.')
      }
      if (leftOut.length) says.push(`The money isn't enough for everything. These are left out: ${namesOf(leftOut, taken).join('; ')}. ${money(enoughFor(pieces))} would be enough for all of it.`)
      pieces = taken
      if (kind === 'build') says.push(...pieces.map(piece => saysWay(piece, plan.ways[piece.part])), 'What is there now is kept and can be had back.')
      plan.pieces = pieces
      minutes = longest(pieces, cfg.limits.at_once, Object.fromEntries((cfg.parts ?? []).map(part => [part.name, part.needs ?? []])))
      const known = pieces.map(piece => piece.last).filter(Boolean)
      last = known.length ? { dollars: known.some(one => one.dollars == null) ? null : cents(known.reduce((sum, one) => sum + one.dollars, 0)), minutes: Math.round(known.reduce((sum, one) => sum + one.minutes, 0) * 10) / 10 } : null
    }

    const dollars = kind === 'round' ? plan.dollars : cents(pieces.reduce((sum, one) => sum + one.dollars, 0))
    plan.dollars = dollars
    if (commandsOf.some(one => one.told)) says.push('This worker is told what it may cost. Whether it keeps to that is up to the worker: the app can only end it when the time is up.')
    if (cfg.tests && ['build', 'check', 'round'].includes(kind)) plan.commands.push(cfg.tests)
    for (const one of commandsOf) if (one.trust && !plan.commands.includes(one.trust)) plan.commands.push(one.trust)
    const unknown = []
    for (const command of plan.commands) if (!await keeper.agreed(command)) unknown.push(command)
    if (unknown.length) says.push(`${unknown.length === 1 ? 'This command comes' : 'These commands come'} from canon.json, and nobody has agreed to ${unknown.length === 1 ? 'it' : 'them'} here yet: ${unknown.join(' ; ')}`)

    const needs = []
    if (!has && !plan.agreed) needs.push('cost')
    if (unknown.length) needs.push('trust')
    if (plan.files?.length) needs.push('replace')
    Object.assign(plan, { id: random(9), made: Date.now(), print: await p.print(), unknown, needs, says, minutes })
    for (const [id, one] of kept) if (Date.now() - one.made > 3600000) kept.delete(id)
    kept.set(plan.id, plan)
    // What goes out to each builder and checker, worked out by the Keeper by the same rules as the folder.
    const goes = await Promise.all(pieces.map(piece => ['build', 'check'].includes(piece.kind) && piece.part != null && keeper.goes ? keeper.goes({ kind: piece.kind, part: piece.part, ...(piece.from != null ? { from: piece.from } : {}) }).catch(() => null) : null))
    return {
      offer: plan.id,
      jobs: pieces.map((piece, at) => ({ kind: piece.kind, part: piece.part ?? null, ...(piece.pages ? { pages: piece.pages } : {}), worker: piece.worker.name, model: piece.worker.model, dollars: piece.dollars, minutes: Math.round(piece.minutes * 10) / 10, ...(goes[at] ? { goes: goes[at] } : {}), ...(piece.kind === 'build' ? { ...(piece.from != null ? { from: piece.from } : {}), why: piece.why, last: piece.last && { dollars: piece.last.dollars }, other: piece.other && { ...piece.other, dollars: Math.min(piece.other.dollars, most), last: piece.other.last && { dollars: piece.other.last.dollars } } } : {}) })),
      dollars, minutes: Math.ceil(minutes), last, needs, says,
    }
  }

  /** What a round will do, in which order, and how its amount is handed out. */
  async function planRound({ plan, input, parts, jobs, cfg, builder, checker, helper, most, left, says }) {
    const rounds = await keeper.ask('rounds') ?? []
    let waiting = null
    if (input.round != null) {
      waiting = rounds.find(one => one.round === input.round)
      if (!waiting) throw new Refusal('not_found', `There is no round ${input.round}.`, 'Begin a new one.')
      if (waiting.state !== 'asking') throw new Refusal('bad_input', `Round ${input.round} isn't waiting for anything.`, 'Begin a new one.')
      plan.parts = inOrder(cfg, waiting.parts)
      plan.foreign = Object.fromEntries(await Promise.all(plan.parts.map(async part => [part, await p.foreign(cfg, part)])))
      plan.files = Object.values(plan.foreign).flatMap(Object.keys)
    }
    if (engine.inRound()) throw new Refusal('busy', 'A round is going on already.', 'Wait for it with `canon wait`, or stop it.')
    // One that goes on keeps what somebody chose when it began.
    plan.chosen = waiting ? waiting.ways ?? null : input.everything || input.new || input.change ? { everything: input.everything, new: input.new, change: input.change } : null
    plan.ways = await waysOf(plan.parts, plan.chosen ?? {}, parts)
    const builders = waiting?.builders ?? input.builders ?? 1
    const perBuild = p.limitsFor('build', cfg.limits), perCheck = p.limitsFor('check', cfg.limits)
    const minutesEach = input.minutes ?? perBuild.minutes
    const whole = parts.find(part => part.name === '*')
    const unchecked = parts.filter(part => part.name !== '*' && canTry(part) && !plan.parts.includes(part.name) && part.lines.some(line => !answered(line)))
    // Whatever uses one of those that are built is tried again, also what was true before.
    const users = parts.filter(part => part.name !== '*' && isBuilt(part) && !plan.parts.includes(part.name) && part.uses?.some(one => plan.parts.includes(one))).map(part => part.name)
    // Parts beside those that are built are checked as well, if they have lines that nobody has tried.
    plan.check = [...plan.parts, ...new Set([...users, ...(input.parts?.length ? [] : unchecked.map(part => part.name))]), ...(whole && (plan.parts.length || whole.lines.some(line => !answered(line))) && (plan.parts.length || parts.some(part => part !== whole && canTry(part))) ? ['*'] : [])]
    adopting(plan, says, unchecked.filter(part => plan.check.includes(part.name)))
    if (!plan.check.length) throw nothing('Everything is built and tried already.', 'Use it, and say what you miss. A whole new version is built with `--everything`.')

    const once = [], turn = []
    if (!waiting && (plan.parts.length > 1 || (plan.parts.length && !parts.some(isBuilt)))) once.push({ kind: 'read', part: null, worker: checker, ...helper, last: lastOf(jobs, 'read', null) })
    for (const part of plan.parts) for (let one = 0; one < builders; one++) turn.push({ kind: 'build', part, worker: builder, dollars: perBuild.dollars, minutes: minutesEach, ...wayFor(part, plan.ways[part], jobs, perBuild) })
    const linesOf = name => { const part = parts.find(one => one.name === name); return plan.parts.includes(name) || users.includes(name) || name === '*' ? part.lines : part.lines.filter(line => !answered(line)) }
    for (const part of plan.check) {
      if (!linesOf(part).length) continue
      for (let one = 0; one < (builders > 1 && plan.parts.includes(part) ? builders : 1); one++) turn.push(...checkPieces([{ part: { name: part }, lines: linesOf(part) }], { worker: checker, limits: { ...perCheck, minutes: minutesEach }, jobs }))
    }
    turn.push({ kind: 'sort', part: null, worker: checker, ...helper, last: lastOf(jobs, 'sort', null), after: true })
    const before = rounds.filter(one => one.state !== 'running' && one.state !== 'asking' && one.spent).at(-1)
    const suggested = before ? before.spent * 1.25 : 2 * (plan.parts.length || plan.check.length) * cfg.limits.dollars
    let dollars = waiting ? waiting.dollars - (waiting.spent ?? 0) : input.dollars ?? Math.min(suggested, left ?? Infinity)
    if (left != null && dollars > left) {
      if (input.dollars != null || waiting) throw new Refusal('budget', `${money(dollars)} is more than the ${money(left)} that may still be spent.`, 'Name a smaller amount, or ask for a larger budget.')
      dollars = left
    }
    plan.dollars = Math.floor(dollars * 100) / 100
    const wanted = turn.find(piece => piece.kind === 'build') ?? turn[0]
    // Trying and sorting it is set aside before anything is built.
    const aside = (limit, last) => last?.dollars != null ? Math.min(last.dollars * 1.25, limit) : limit / 3
    const tryFirst = wanted.kind === 'build' ? [wanted.part, ...(whole?.lines.length ? ['*'] : [])] : []
    const enough = (wanted.kind === 'build' ? builders : 1) * lowest({ kind: wanted.kind, limit: wanted.dollars, weight: wanted.from != null ? Math.max(1, wanted.about.length) : wanted.lines?.length ?? linesOf(wanted.part)?.length ?? 1, before: wanted.last?.dollars ?? (wanted.from != null ? changeCosts(wanted.other.last?.dollars) : null) }) + tryFirst.reduce((sum, part) => sum + aside(perCheck.dollars, lastOf(jobs, 'check', part)), 0) + aside(helper.dollars, lastOf(jobs, 'sort', null))
    if (plan.dollars * 0.95 + 0.001 < enough) throw new Refusal('budget', `${money(plan.dollars)} isn't enough to begin. ${wanted.kind === 'build' ? 'Building one part, trying it and going through what came of it' : 'Trying it and going through what came of it'} needs at least ${money(enough / 0.95 + 0.005)}.`, 'Name a larger amount.')
    const needs = Object.fromEntries((cfg.parts ?? []).map(part => [part.name, part.needs ?? []]))
    const one = longest([...once, ...turn], cfg.limits.at_once, needs)
    const turnMinutes = longest(turn, cfg.limits.at_once, needs)
    // A worker goes a little over its limit now and then, so a twentieth is never handed out.
    plan.turnMinutes = turnMinutes
    plan.minutes = once.reduce((sum, piece) => sum + piece.minutes, 0) + turnMinutes * 3
    plan.last = before ? { dollars: before.spent, minutes: before.ended ? Math.round((new Date(before.ended) - new Date(before.started)) / 6000) / 10 : null } : null
    plan.agreed = Boolean(waiting)
    Object.assign(plan, { waiting, builders, builder, checker, helper, perBuild, perCheck, minutesEach, read: once.length > 0, pieces: [...once, ...turn] })
    shown(plan, aside)
    const steps = []
    if (plan.read) steps.push('an AI reads all the pages, and the round stops and asks if something can\'t be left to a builder')
    const changed = plan.parts.filter(part => plan.ways[part].way === 'change'), anew = plan.parts.filter(part => !changed.includes(part))
    const doneTo = [changed.length && `${someParts(changed)} ${changed.length === 1 ? 'is' : 'are'} changed`, anew.length && `${someParts(anew)} ${anew.length === 1 ? 'is' : 'are'} built from nothing`].filter(Boolean).join(', and ')
    if (plan.parts.length) steps.push(`${doneTo}${builders > 1 ? `, by ${builders} each, and the best one is taken` : ''}`)
    steps.push(`${someParts(plan.check)} ${plan.check.length === 1 ? 'is' : 'are'} tried by somebody else`, 'an AI goes through what came out wrong')
    steps.push('what the pages say clearly is mended if it is a few lines, and otherwise built again, and tried again, as long as the money lasts')
    says.push(`First ${steps.join('. Then ')}. What is left is yours to decide.`)
    // Why, and the other way, are only worth a word where there is something that could be changed.
    for (const part of plan.parts) if (plan.ways[part].from != null) says.push(saysWay(plan.pieces.find(piece => piece.kind === 'build' && piece.part === part), plan.ways[part]))
    says.push(`All of it costs at most ${money(plan.dollars)} and takes at most ${span(plan.minutes)}. What is in use stays in use until it is over. No page is changed.`)
  }

  /** What is shown for each step, handed out as the round does it. All of them together are never more than the whole. */
  function shown({ pieces, dollars, waiting }, aside) {
    const down = amount => Math.floor(amount * 100 + 1e-6) / 100, sum = list => list.reduce((all, one) => all + one.dollars, 0)
    const builds = pieces.filter(one => one.kind === 'build'), others = pieces.filter(one => one.kind !== 'build')
    for (const one of pieces) one.limit = one.dollars
    if (sum(pieces) > dollars) {
      // First what is set aside for trying and sorting, and then the rest for building.
      for (const one of others) if (one.kind !== 'read') one.dollars = down(aside(one.dollars, one.last))
      const rest = Math.max(0, dollars - sum(others)), each = divide(builds.map(one => ({ kind: 'build', limit: one.dollars, weight: Math.max(1, one.about?.length ?? 1), before: one.last?.dollars ?? null })), rest)
      builds.forEach((one, at) => { one.dollars = each[at] ?? down(rest / builds.length) })
      // If that leaves too little for a builder, all of them get a share by what they need at the least. No step that will be done costs nothing.
      const least = pieces.map(one => Math.max(0.01, lowest({ kind: one.kind, limit: one.limit, weight: Math.max(1, one.about?.length ?? one.weight ?? one.lines?.length ?? 1), before: one.last?.dollars ?? null })))
      if (builds.some(one => one.dollars < least[pieces.indexOf(one)])) { const by = Math.min(1, dollars / least.reduce((all, one) => all + one, 0)); pieces.forEach((one, at) => { one.dollars = Math.max(0.01, down(least[at] * by)) }) ; const rest = dollars - sum(pieces); if (rest > 0) for (const one of builds) one.dollars = Math.min(one.limit, down(one.dollars + rest / builds.length)) }
      const over = sum(pieces) / dollars
      if (over > 1) for (const one of pieces) one.dollars = Math.max(0.01, down(one.dollars / over))
    }
  }

  // One start after the other. Between looking whether an offer holds and beginning its jobs, much is waited for, and
  // meanwhile the next start would find the offer, the part and the money still free.
  let chain = Promise.resolve(), latest = null
  /** Does what was offered. Whoever starts the same offer at almost the same moment gets what the first one got. */
  function start(input = {}) {
    const one = chain.then(async () => {
      if (latest && input?.offer && latest.offer === input.offer && Date.now() - latest.when < 10000) return latest.answer
      const plan = await take(input)
      if (plan.adopt?.length) await keeper.do('adopt', { parts: plan.cfg.parts ? plan.adopt : [] })
      const answer = await engine.start(plan)
      latest = { offer: input.offer, answer, when: Date.now() }
      return answer
    })
    chain = one.catch(() => {})
    return one
  }

  /** What somebody agrees to, for `start`. */
  async function take(input = {}) {
    if (typeof input?.offer !== 'string' || !input.offer) throw new Refusal('bad_input', 'It isn\'t said what to start.', 'Ask for an offer first, and start that one by its name.')
    const plan = kept.get(input.offer)
    if (!plan || Date.now() - plan.made > 3600000) throw new Refusal('not_found', 'This offer doesn\'t hold any more. An offer holds for an hour.', 'Ask for a new one.')
    if (await p.print() !== plan.print) { kept.delete(plan.id); throw new Refusal('changed', 'The pages have changed since this was offered.', 'Look at the new offer, and start that.', { text: '' }) }
    const agreed = Array.isArray(input.agreed) ? input.agreed : []
    const next = what => `If you agree, start it again and say so: \`${what}\`.`
    if (plan.needs.includes('cost') && !agreed.includes('cost')) throw new Refusal('cost', `This can cost up to ${money(plan.dollars)}, and nobody has agreed to that.`, next('--yes'), { dollars: plan.dollars })
    if (plan.needs.includes('trust') && !agreed.includes('trust')) throw new Refusal('trust', `This runs a command that came with the project: ${plan.unknown.join(' ; ')}`, next('--trust'), { command: plan.unknown.join('\n') })
    if (plan.needs.includes('replace') && !agreed.includes('replace')) throw new Refusal('replace', `This takes the place of files that the app didn't put there: ${plan.files.slice(0, 12).join(', ')}${plan.files.length > 12 ? ' and more' : ''}`, next('--replace'), { files: plan.files })
    if (!plan.needs.includes('cost') && !plan.agreed) {
      const { left } = await keeper.ask('status')
      if (left == null) throw new Refusal('cost', `This can cost up to ${money(plan.dollars)}. The budget that covered it is no longer there.`, next('--yes'), { dollars: plan.dollars })
      if (plan.dollars > left - engine.reserved() + 0.005) throw new Refusal('budget', `This can cost up to ${money(plan.dollars)}, and ${money(Math.max(0, left - engine.reserved()))} may still be spent.`, 'Ask for a new offer. It fits what is left, if that is enough.')
    }
    if (['build', 'round'].includes(plan.kind)) for (const part of plan.parts) if (engine.building(part)) throw new Refusal('busy', `${name(part)} is being built already.`, 'Wait for it with `canon wait`, or stop it.')
    if (plan.kind === 'round' && engine.inRound()) throw new Refusal('busy', 'A round is going on already.', 'Wait for it with `canon wait`, or stop it.')
    kept.delete(plan.id)
    for (const command of plan.unknown) await keeper.agree(command)
    return plan
  }

  return { offer, start }
}
