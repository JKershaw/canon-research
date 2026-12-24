// Claude Code on this computer, as the pack "Claude Code" says.
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { run, endAll } from '../processes.js'
import { lastLine, outcome } from './command.js'

export const name = 'Claude Code'
export const keepsToMoney = true

/** Its two smallest models, each once with little thinking and once with more. */
export const others = [
  { kind: 'claude', model: 'haiku', effort: 'low' }, { kind: 'claude', model: 'haiku', effort: 'high' },
  { kind: 'claude', model: 'sonnet', effort: 'low' }, { kind: 'claude', model: 'sonnet', effort: 'high' },
]

let known = null
/** Its version, or null if it isn't on this computer. */
export function found() {
  if (known && Date.now() - known.when < 60000) return known.version
  const version = new Promise(done => execFile('claude', ['--version'], { timeout: 15000 }, (error, out) =>
    done(error ? null : /\d+\.\d+\.\d+\S*/.exec(out)?.[0] ?? out.trim() ?? null)))
  known = { when: Date.now(), version }
  return version
}

export const missing = {
  message: 'There is no Claude Code on this computer, and no other AI was chosen.',
  next: 'Install it with `npm install -g @anthropic-ai/claude-code` and start `claude` once to sign in. Any other command that reads a message and does the work will do as well: name it with `--worker COMMAND`.',
}

/** `readonly` lets it only read and search. `session` is one that goes on where it was. */
export function start({ folder, message, dollars, minutes, model, effort, env, readonly, session }) {
  const id = session ?? randomUUID()
  const args = ['-p', '--output-format', 'json', '--permission-mode', 'auto',
    '--tools', readonly ? 'Read,Glob,Grep' : 'Bash,Read,Write,Edit,Glob,Grep',
    '--max-budget-usd', String(dollars),
    '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands',
    ...(session ? ['--resume', id] : ['--session-id', id])]
  if (model) args.push('--model', model)
  if (effort) args.push('--effort', effort)
  const going = run({ file: 'claude', args, cwd: folder, input: message, minutes, enough: lastLine,
    env: { ...env, CANON_DOLLARS: String(dollars), CANON_MINUTES: String(minutes) } })
  return {
    handle: { mark: going.mark, pid: going.pid },
    session: id,
    finished: going.finished.then(ended => {
      const result = outcome(ended)
      if (/not logged in|\/login/i.test(result.why ?? '')) result.why = 'Claude Code is not signed in. Start `claude` once by hand and sign in, then do this again.'
      const subtype = lastLine(ended.out)?.subtype
      if (result.failed && subtype === 'error_max_budget_usd') { result.why = 'The money for it was used up before it had finished.'; result.spent = true }
      return result
    }),
    stop: going.stop,
  }
}

export const end = handle => endAll(handle?.mark, handle?.pid)
