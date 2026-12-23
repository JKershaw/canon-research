// What is kept for each person, outside all projects.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const HOME = process.env.CANON_HOME || path.join(os.homedir(), '.canon-app');
export const CANON = 'https://github.com/JKershaw/canon-research';
export const APP = path.resolve(import.meta.dirname, '..');
export const SHIPPED = path.join(APP, 'pages');
export const inBrowser = !!process.versions.webcontainer;
export const hash = (s, n = 16) => crypto.createHash('sha256').update(s).digest('hex').slice(0, n);

export class Problem extends Error { constructor(message, more = {}) { super(message); Object.assign(this, more); this.known = true; } }

export function writeSafely(file, data, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx', mode ?? 0o644);
  try { fs.writeFileSync(fd, data); try { fs.fsyncSync(fd); } catch { /* not everywhere */ } } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
export function readJson(file, otherwise) {
  let t;
  try { t = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return otherwise; throw e; }
  try { return JSON.parse(t); } catch { throw new Problem(`${file} is damaged: it isn't JSON. It was left alone. Mend it, or move it away to start afresh.`); }
}
export const writeJson = (file, value, mode) => writeSafely(file, JSON.stringify(value, null, 2) + '\n', mode);

const at = (...p) => path.join(HOME, ...p);
export function homeDir(...p) { const d = at(...p); fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; }
export const get = (name, otherwise) => readJson(at(name + '.json'), otherwise);
export const set = (name, value) => { homeDir(); writeJson(at(name + '.json'), value, 0o600); };
export function change(name, otherwise, fn) { const v = get(name, otherwise); const r = fn(v); set(name, v); return r; }

// The secret word of each app that is running, by its address.
export function keepSecret(address, secret) { homeDir('secrets'); writeJson(at('secrets', hash(address) + '.json'), { address, secret, pid: process.pid }, 0o600); }
export function dropSecret(address) { try { fs.unlinkSync(at('secrets', hash(address) + '.json')); } catch { /* gone */ } }
export function secretOf(address) { try { return readJson(at('secrets', hash(address) + '.json'), {}).secret; } catch { return undefined; } }

// What somebody agreed to run, for a folder. Kept here, because the folder may come from somebody else.
const key = (folder, command) => hash(folder + '\0' + command, 40);
export const trusted = (folder, command) => !!get('agreed', {})[key(folder, command)];
export const trust = (folder, command) => change('agreed', {}, a => { a[key(folder, command)] = { folder, command, when: new Date().toISOString() }; });

export const alive = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function real(p) { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
// The same for a path of which only the beginning is there.
export function realDeep(p) { p = path.resolve(p); const up = path.dirname(p); return fs.existsSync(p) || up === p ? real(p) : path.join(realDeep(up), path.basename(p)); }
export const within = (parent, child) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r)); };

// A worker can't start workers.
export function workerHere(folder) {
  if (process.env.CANON_WORKER) return true;
  for (let d = folder && real(folder); d; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.canon-worker'))) return true;
    if (d === path.dirname(d)) return false;
  }
  return false;
}
