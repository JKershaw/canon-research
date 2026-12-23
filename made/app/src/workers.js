// Which worker does the work. What a kind can do is in its own file in workers/.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { get, hash, trusted, change } from './home.js';

export async function kind(name = 'command') {
  if (!/^[a-z][a-z0-9-]*$/.test(name) || !fs.existsSync(path.join(import.meta.dirname, 'workers', name + '.js'))) return null;
  return import(`./workers/${name}.js`);
}
export function findClaude() {
  const names = process.platform === 'win32' ? ['claude.cmd', 'claude.exe'] : ['claude'];
  const dirs = [...(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local/bin'), path.join(os.homedir(), '.claude/local')];
  for (const d of dirs) for (const n of names) { const p = path.join(d || '.', n); try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile() && d) return p; } catch { /* not here */ } }
  return null;
}
const quote = s => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
export const claudeCommand = p => `${quote(p)} -p --output-format json --permission-mode auto --tools "Bash,Read,Write,Edit,Glob,Grep" --max-budget-usd "$CANON_DOLLARS" --setting-sources "" --strict-mcp-config --disable-slash-commands --no-session-persistence \${CANON_MODEL:+--model "$CANON_MODEL"}`;
export const HOW_TO_GET = 'There is no Claude Code on this computer. Get it from https://code.claude.com, start `claude` once and sign in. Any other command that reads a message and prints an answer will do too: name it with `--worker COMMAND`, or type it in the window.';

const nameOf = c => `your own command (${path.basename(c.trim().split(/\s+/)[0] || c)})`;

// -> { kind, command, name, model, from, ask } or { error }
export async function choose(project, config, what, { worker, model } = {}) {
  const mine = get('chosen', {})[project.id];
  const set = config.workers && typeof config.workers === 'object' ? config.workers[what === 'check' ? 'check' : 'build'] : null;
  const same = mine && mine.settings === hash(JSON.stringify(config.workers ?? null));
  const m = model || (same && mine[what]?.model) || (typeof set?.model === 'string' ? set.model : undefined);
  const own = worker || (same && mine[what]?.command);
  if (own) return { kind: 'command', command: own, name: nameOf(own), model: m, from: 'person' };
  if (set && !project.looking && (set.command || (set.kind && set.kind !== 'command'))) {
    const k = set.kind || 'command';
    if (!await kind(k)) return { error: `\`canon/canon.json\` names a worker of the kind \`${k}\`, which this version doesn't know. It knows \`command\`.` };
    if (typeof set.command !== 'string' || !set.command.trim()) return { error: '`canon/canon.json` names a worker without a `command`.' };
    return { kind: k, command: set.command, name: typeof set.name === 'string' && set.name ? set.name : nameOf(set.command), model: m, from: 'project', ask: !trusted(project.folder, set.command) };
  }
  const c = findClaude();
  if (!c) return { error: HOW_TO_GET, none: true };
  return { kind: 'command', command: claudeCommand(c), name: 'Claude Code', model: m, from: 'claude' };
}
// What was typed in the window is remembered for the next time.
export const remember = (project, config, what, { worker, model }) => change('chosen', {}, c => {
  const settings = hash(JSON.stringify(config.workers ?? null)), old = c[project.id]?.settings === settings ? c[project.id] : {};
  c[project.id] = { ...old, settings, [what]: { command: worker ?? old[what]?.command, model: model === undefined ? old[what]?.model : model || undefined } };
});
