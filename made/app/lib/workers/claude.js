// The kind `claude`: Claude Code, if it is on this computer.
import fs from 'node:fs'
import path from 'node:path'
import { run } from './process.js'

export const kind = 'claude'
export function find() {
  for (const d of (process.env.PATH || '').split(path.delimiter)) for (const n of process.platform === 'win32' ? ['claude.cmd', 'claude.exe'] : ['claude']) { const p = path.join(d || '.', n); try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p } catch { /* not here */ } }
  return null
}
export const MISSING = 'There is no Claude Code on this computer. Get it from https://code.claude.com, start it once with “claude” and sign in. Or name another command that reads a message and works in its folder.'
export function start({ folder, message, dollars, minutes, model, effort, env, mark }) {
  const args = ['-p', '--output-format', 'json', '--permission-mode', 'auto', '--tools', 'Bash,Read,Write,Edit,Glob,Grep', '--max-budget-usd', String(dollars), '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']
  if (model) args.push('--model', model); if (effort) args.push('--effort', effort)
  const clean = { ...env }; for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) delete clean[k]
  return run({ command: find() || 'claude', args, folder, message, minutes, mark, env: { ...clean, CANON_DOLLARS: String(dollars), CANON_MINUTES: String(minutes) } })
}
export const models = () => ['haiku', 'sonnet', 'opus'] // from the smallest to the largest
export const name = () => 'Claude Code'
export function explain(why) {
  if (/not logged in|\/login|invalid api key|authentication/i.test(why)) return 'Claude Code isn’t signed in. Type “claude” in a terminal, sign in there, and then try again.'
  if (/max_budget|budget/i.test(why)) return 'It had used up the money that it was allowed. Allow more, or cut the part into smaller ones.'
  if (/limit reached|usage limit|rate limit/i.test(why)) return why + ' Try again later.'
  return why
}
