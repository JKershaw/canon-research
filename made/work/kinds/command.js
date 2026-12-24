// A worker that is any command: the message is its input, and what it prints is its answer.
import { run, endAll } from '../processes.js'

export const name = 'a command of your own'
/** It can only be told what it may cost. */
export const keepsToMoney = false

/** The last line, if it is a JSON object that says something about the work. */
export function lastLine(out) {
  const line = out.trimEnd().split('\n').at(-1)?.trim() ?? ''
  if (!line.startsWith('{')) return null
  try { const value = JSON.parse(line); return value && typeof value === 'object' ? value : null } catch { return null }
}

const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

/** What a finished program tells: { how, answer, cost, failed, why }. */
export function outcome({ how, code, out, err }) {
  const end = lastLine(out)
  const words = end ? end.result ?? end.text : null
  const answer = end ? (typeof words === 'string' ? words : words == null ? '' : JSON.stringify(words)) : out.trim()
  const cost = end ? amount(end.total_cost_usd) ?? amount(end.cost) : null
  const failed = Boolean(end?.is_error) || (how === 'ended' && code !== 0)
  let why = null
  if (failed) {
    why = (answer || err.trim().split('\n').slice(-5).join('\n') || end?.subtype || '').trim().slice(-600)
    if (!why) why = code === 127 ? 'The command was not found.' : `It ended with ${code} and said nothing.`
  }
  return { how, answer, cost, failed, why }
}

export function start({ folder, message, dollars, minutes, model, effort, command, env }) {
  const all = { ...env, CANON_DOLLARS: String(dollars), CANON_MINUTES: String(minutes) }
  delete all.CANON_MODEL
  if (model) all.CANON_MODEL = model
  if (effort) all.CANON_EFFORT = effort
  const going = run({ command, cwd: folder, env: all, input: message, minutes, enough: lastLine })
  return { handle: { mark: going.mark, pid: going.pid }, finished: going.finished.then(outcome), stop: going.stop }
}

/** Ends what is left of it on this computer, after the app was cut off. */
export const end = handle => endAll(handle?.mark, handle?.pid)
