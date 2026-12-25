// Which worker does what, whether somebody has agreed to its command, and who may start one at all.
import { Refusal, readJson, existsSync, fs, path, inside } from './util.js'
import * as claude from './kinds/claude.js'

/** A kind is one file in kinds/. Whoever adds one changes nothing else. */
const kinds = new Map()
export async function kindOf(name) {
  // What was loaded once is there, also while another version is being put in the place of this one.
  if (kinds.has(name)) return kinds.get(name)
  if (/^[a-z][a-z0-9-]*$/.test(name ?? '') && existsSync(new URL(`./kinds/${name}.js`, import.meta.url))) { kinds.set(name, await import(`./kinds/${name}.js`)); return kinds.get(name) }
  throw new Refusal('bad_input', `The app knows no worker of the kind "${name}".`, 'Choose `claude`, or `command` with a command of your own.')
}

/** The folder above a place in which a worker's file lies, or null. */
function workersFolder(from) {
  for (let at = path.resolve(from); ; at = path.dirname(at)) {
    if (existsSync(path.join(at, '.canon-worker'))) return at
    if (path.dirname(at) === at) return null
  }
}

/** Refuses whatever would start a worker from a worker's folder, except a pretend one that lies in it. */
export async function guard(place, given) {
  const folders = [workersFolder(process.cwd()), place && existsSync(place) ? workersFolder(place) : null].filter(Boolean)
  if (!folders.length && process.env.CANON_WORKER !== '1') return
  if (typeof given === 'string' && given.trim()) {
    for (const from of [process.cwd(), ...folders, place].filter(Boolean)) {
      const file = await fs.realpath(path.resolve(from, given.trim())).catch(() => null)
      if (!file || !(await fs.stat(file)).isFile()) continue
      for (const folder of folders) if (inside(await fs.realpath(folder), file)) return
    }
  }
  throw new Refusal('worker', 'This is the folder of an AI that is at work already, and no other is started from here.', 'To try something here, name a pretend one with `--worker FILE`. The file has to lie in this same folder.')
}

export async function team(p, cfg, input = {}) {
  const person = (await readJson(path.join(p.home, 'settings.json'), {})).workers ?? {}
  const own = p.here ? cfg.workers ?? {} : {}
  const looking = !p.here

  /** A command that is a file may be named from the project; it runs somewhere else. */
  const runnable = command => {
    if (/^[^\s/]+$/.test(command)) return command
    for (const from of [p.here ? p.place : null, process.cwd()].filter(Boolean)) {
      const file = path.resolve(from, command)
      if (existsSync(file) && !file.endsWith(path.sep)) return `'${file.replaceAll("'", `'\\''`)}'`
    }
    return command
  }

  async function complete(one, theirs) {
    const kind = one.kind || (one.command ? 'command' : 'claude')
    const module = await kindOf(kind)
    if (kind === 'command' && !(typeof one.command === 'string' && one.command.trim())) throw new Refusal('bad_input', 'A worker of the kind `command` was chosen, and no command.', 'Name the command as well, or choose Claude Code.')
    if (kind === 'harbour') { try { module.spool() } catch (error) { throw new Refusal('not_found', error.message, error.next) } }
    if (kind === 'claude' && !await claude.found()) throw new Refusal('not_found', claude.missing.message, claude.missing.next)
    return {
      kind, name: one.name || module.name,
      command: kind === 'command' ? runnable(one.command.trim()) : undefined,
      model: input.model || one.model || null, effort: input.effort || one.effort || null,
      /** The command as it stands in canon.json, if somebody has to agree to it first. */
      trust: theirs && one.command ? one.command : null,
      told: !module.keepsToMoney,
    }
  }

  const given = input.worker && (typeof input.worker === 'object' ? input.worker
    : input.worker === 'claude' ? { kind: 'claude' } : { kind: 'command', command: String(input.worker) })

  async function role(name) {
    if (given) return complete(given, false)
    const chosen = person[name]
    if (chosen?.kind || chosen?.command) return complete(chosen, false)
    const theirs = own[name] ?? {}
    if (theirs.kind || theirs.command) return complete({ ...theirs, ...chosen }, true)
    // Nobody has said who checks, and there is no Claude Code: whoever builds can do it as well.
    if (name === 'check' && !await claude.found()) {
      if (person.build?.command) return complete({ ...person.build, ...chosen }, false)
      if (own.build?.command) return complete({ ...own.build, ...chosen }, true)
    }
    return complete({ ...theirs, ...chosen }, false)
  }

  async function others() {
    if (given) {
      const one = await complete(given, false)
      return one.kind === 'claude' && !input.model ? Promise.all(claude.others.map(other => complete({ ...other }, false))) : [one, one, one, one]
    }
    for (const [list, theirs] of [[person.others, false], [own.others, true]]) {
      if (!Array.isArray(list) || !list.length) continue
      if (list.length < 2 || list.length > 6) throw new Refusal('bad_input', '`others` names two to six who are asked.', 'Change `workers.others` in canon/canon.json, or in what you have chosen.')
      return Promise.all(list.map(one => complete(one, theirs)))
    }
    const reader = await role('check')
    return reader.kind === 'claude' ? Promise.all(claude.others.map(one => complete(one, false))) : [reader, reader, reader, reader]
  }

  return { role, others, looking }
}
