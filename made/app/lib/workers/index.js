// The kinds of workers. A new one is one more file with start, name, models and explain, and its line here.
import * as command from './command.js'
import * as claude from './claude.js'
import { MARK, marked, end } from './process.js'
import fs from 'node:fs'
import path from 'node:path'
import { mine, inside } from '../store.js'

const KINDS = { command, claude }
export { MARK, marked, end }
export const kindOf = w => KINDS[w.kind]
export const nameOf = w => KINDS[w.kind].name(w)
export const hasClaude = () => !!claude.find()
export const MISSING = claude.MISSING
export const CLAUDE_MODELS = claude.models()

// Which worker does this. Gives { kind, command, model, name, from: 'here' | 'project' | 'person' | 'found' } or { problem }.
export function choose({ role, setting, typed, model, person, look }) {
  const got = (w, from) => {
    const kind = w.kind || (w.command ? 'command' : null), m = model || w.model || undefined
    if (kind && !KINDS[kind]) return { problem: `canon/canon.json names a worker of the kind “${kind}”, and this app doesn’t know that kind. It knows ${Object.keys(KINDS).join(' and ')}.` }
    if (kind === 'command') return w.command ? { kind, command: String(w.command), name: w.name ? String(w.name) : String(w.command), model: m, from } : { problem: 'A worker in canon/canon.json has no command. Add one, or take it out so that Claude Code is used.' }
    return claude.find() ? { kind: 'claude', name: 'Claude Code', model: m, from: 'found' } : { problem: MISSING }
  }
  if (typed) return got(/^claude( code)?$/i.test(typed.trim()) ? { kind: 'claude' } : { command: typed }, 'here')
  if (!look && setting && typeof setting === 'object' && Object.keys(setting).length) return got(setting, 'project')
  if (person && (person.command || person.kind)) return got(person, 'person')
  return got({}, 'found')
}

// A worker can't start workers. It is recognised by its environment, by its folder and by who started it.
export function amWorker(folder) {
  if (process.env[MARK]) return true
  const work = mine('work'), real = p => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }
  for (const d of [folder, process.cwd()].filter(Boolean)) {
    if (inside(real(work), real(d))) return true
    for (let q = real(d); ; q = path.dirname(q)) { if (fs.existsSync(path.join(q, '.canon-worker'))) return true; if (q === path.dirname(q)) break }
  }
  if (process.platform === 'linux') try {
    for (let pid = process.ppid, n = 0; pid > 1 && n < 60; n++) {
      if (fs.readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0').some(v => v.startsWith(MARK + '='))) return true
      pid = +/^\d+ \(.*\) \S (\d+)/s.exec(fs.readFileSync(`/proc/${pid}/stat`, 'latin1'))[1]
    }
  } catch { /* as far as one can see */ }
  return false
}
