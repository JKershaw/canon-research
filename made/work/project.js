// What Work has to know about a project before it starts something. It only reads.
import { Refusal, readJson, readText, filesIn, hash, homeOf, isFolder, inside, existsSync, fs, path } from './util.js'

const DEFAULTS = { dollars: 10, minutes: 45, at_once: 3 }
const amount = (value, otherwise) => typeof value === 'number' && value > 0 ? value : otherwise
/** Names that programs on the computer put into any folder by themselves. */
const LITTER = /(^|\/)(\.DS_Store|Thumbs\.db)$/

export function project({ keeper, place, home }) {
  const here = isFolder(place)
  const at = (...way) => path.join(place, ...way)
  const ask = (name, input) => keeper.ask(name, input)

  async function config() {
    const file = here ? await readJson(at('canon', 'canon.json'), {}) : {}
    const pages = at('canon', typeof file.pages === 'string' ? file.pages : '')
    const made = typeof file.made === 'string' && file.made ? file.made : 'made'
    const data = typeof file.data === 'string' && file.data ? file.data : 'data'
    for (const [what, name] of [['made', made], ['data', data]]) {
      const full = path.resolve(place, name)
      const wrong = full === path.resolve(place) || !inside(place, full) || ['canon', '.canon', '.git'].some(one => inside(at(one), full))
      if (here && wrong) throw new Refusal('bad_input', `\`${what}\` in canon.json names "${name}", which can't be used for that.`, `Name another folder inside this one as \`${what}\` in canon/canon.json.`)
    }
    if (here && inside(path.resolve(place, made), path.resolve(place, data))) throw new Refusal('bad_input', '`data` in canon.json lies inside the folder for what was built, where the next build would replace it.', 'Name a folder beside it as `data` in canon/canon.json.')
    const parts = Array.isArray(file.parts) && file.parts.length ? file.parts : null
    const limits = { dollars: amount(file.limits?.dollars, DEFAULTS.dollars), minutes: amount(file.limits?.minutes, DEFAULTS.minutes), at_once: Math.max(1, Math.floor(amount(file.limits?.at_once, DEFAULTS.at_once))) }
    return { ...file, pages, made: path.resolve(place, made), data: path.resolve(place, data), parts, limits }
  }

  /** The limits of one piece of work. None is ever more than for a part. */
  function limitsFor(kind, limits) {
    const own = { light: { dollars: 4, minutes: 30 }, read: { dollars: 2, minutes: 10 } }
    const most = kind === 'build' || kind === 'check' ? limits : kind === 'light' ? own.light : own.read
    return { dollars: Math.min(most.dollars, limits.dollars), minutes: Math.min(most.minutes, limits.minutes) }
  }

  /** The parts with their lines, in one form: { name, page, state, lines: [{ number, page, text, firm, answer, … }] }. */
  async function parts() {
    const status = await ask('status')
    return (status.parts ?? []).map(part => ({ ...part, lines: (part.lines ?? []).map(line => ({
      ...line, number: line.number ?? line.line, text: line.text ?? line.line,
    })) }))
  }

  function folderOf(cfg, part) {
    if (!cfg.parts || part === '*') return cfg.made
    const own = cfg.parts.find(one => one.name === part)
    if (!own) throw new Refusal('not_found', `There is no part called "${part}".`, `These are the parts: ${cfg.parts.map(one => one.name).join(', ')}.`)
    const folder = path.resolve(cfg.made, own.folder || own.name)
    if (!inside(cfg.made, folder)) throw new Refusal('bad_input', `The folder of the part "${part}" lies outside the one for what is built.`, 'Name another folder for it in canon/canon.json.')
    return folder
  }

  const dataOf = (cfg, part) => !cfg.parts || part === '*' ? cfg.data : path.join(cfg.data, part)

  /** Every job that was written down, the oldest first. */
  async function jobs() {
    if (!here) return [...await ask('jobs')].reverse()
    const names = await fs.readdir(at('.canon', 'builds')).catch(() => [])
    const all = await Promise.all(names.filter(name => /^\d+$/.test(name)).map(name =>
      readJson(at('.canon', 'builds', name, 'job.json')).catch(() => null)))
    // An earlier version of the app called the build that somebody had mended `mends`.
    return all.filter(Boolean).map(job => job.mends != null ? { ...job, from: job.from ?? job.mends } : job).sort((a, b) => a.number - b.number)
  }

  const buildFolder = number => at('.canon', 'builds', String(number))
  const inUse = async part => (await jobs()).filter(job => job.kind === 'build' && job.part === part && job.in_use).at(-1) ?? null

  /** Files in the folder for a part that the app didn't put there, or that have changed since: { name: hash }. */
  async function foreign(cfg, part) {
    const folder = folderOf(cfg, part)
    if (!existsSync(folder)) return {}
    // The folders of other parts can lie inside this one, and are theirs.
    const others = (cfg.parts ?? []).filter(one => one.name !== part).map(one => path.relative(folder, folderOf(cfg, one.name))).filter(way => way && !way.startsWith('..'))
    const build = await inUse(part)
    const from = build && path.join(buildFolder(build.number), 'made')
    const found = {}
    for (const name of await filesIn(folder, name => LITTER.test(name) || others.includes(name))) {
      const file = path.join(folder, name)
      const [is, was] = await Promise.all([file, from && path.join(from, name)].map(async one => {
        if (!one) return null
        try { return (await fs.lstat(one)).isSymbolicLink() ? 'link ' + await fs.readlink(one) : hash(await fs.readFile(one)) } catch { return null }
      }))
      // The builder's notes are kept under another name, and may only be found there.
      if (is === was || (is && /^NOTES\.md$/.test(name) && build && is === hash(await readText(path.join(buildFolder(build.number), 'notes.md'), '')))) continue
      found[path.relative(place, file)] = is
    }
    return found
  }

  /** What an offer was made from. When it is another one, the offer no longer holds. */
  async function print() {
    if (!here) return hash(JSON.stringify(((await ask('project')).pages ?? []).map(page => [page.id, page.text])))
    const names = await filesIn(at('canon'))
    const all = await Promise.all(names.map(async name => `${name} ${hash(await fs.readFile(at('canon', name)).catch(() => ''))}`))
    return hash(all.join('\n'))
  }

  /** How a builder says that its thing is started, from its notes: { page } or { command }, or null. */
  async function startOf(folder, notes) {
    const text = await readText(path.join(folder, 'NOTES.md')) ?? (notes ? await readText(notes) : null)
    const said = /^\W*Start:\W*?[ \t]*(.+)$/im.exec((text ?? '').split('\n').slice(0, 12).join('\n'))?.[1].trim()
    // It may stand in a code span, with an example after it.
    const start = said && (/^`([^`]+)`/.exec(said)?.[1] ?? said.replace(/\*\*$/, '')).trim()
    if (start && /^[^\s"'|;&<>$]+\.html?$/i.test(start) && existsSync(path.join(folder, start))) return { page: start.replace(/^\.\//, '') }
    if (start) return { command: start }
    return existsSync(path.join(folder, 'index.html')) ? { page: 'index.html' } : null
  }

  return { place, home: homeOf(home), here, at, ask, config, limitsFor, parts, folderOf, dataOf, jobs, buildFolder, inUse, foreign, print, startOf }
}
