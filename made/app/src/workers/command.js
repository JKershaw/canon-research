// The kind `command`: any command on this computer that reads a message and prints an answer.
//
// A kind offers: start({ folder, message, dollars, minutes, model, command }, told) -> { done, stop }
//   told(handle) is called once, with what is needed to find this work again after the app has gone.
//   done gives { state, why, answer, cost }, where state is done, failed, stopped or cut_off.
//   progress(handle) -> { files, last }     recover(handle) ends what is left of it.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { money } from '../../ui/text.js';

const linux = fs.existsSync('/proc/self/environ');
const wait = ms => new Promise(r => setTimeout(r, ms));

export function start({ folder, message, dollars, minutes, model, command, env: extra = {}, output }, told = () => {}) {
  const id = crypto.randomBytes(8).toString('hex');
  const env = { ...process.env, ...extra, CANON_DOLLARS: String(dollars), CANON_MINUTES: String(minutes), CANON_WORKER: '1', CANON_JOB_ID: id };
  delete env.CANON_MODEL; delete env.PORT; delete env.DATA_DIR; Object.assign(env, extra);
  if (model) env.CANON_MODEL = model;
  let out = '', err = '', ending = null, settle;
  const done = new Promise(r => { settle = r; });
  const child = spawn(command, { shell: true, cwd: folder, env, stdio: ['pipe', 'pipe', 'pipe'], detached: !process.versions.webcontainer });
  const handle = { id, pid: child.pid, folder, known: {} };
  told(handle);
  child.stdin.on('error', () => {}); child.stdin.end(message);
  const watch = setInterval(() => family(handle), 1000);
  const limit = setTimeout(() => end('cut_off', `The ${minutes} minutes were up.`), Math.min(minutes * 60000, 2 ** 31 - 1));
  let quiet, seen = '';
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', d => {
    out += d; if (out.length > 8e6) out = out.slice(-6e6);
    clearTimeout(quiet);
    if (lastLine(out)) quiet = setTimeout(() => end('done'), 10000);
  });
  child.stderr.on('data', d => { err = (err + d).slice(-20000); });
  child.on('error', e => finish(null, e.message));
  child.on('exit', (code, signal) => { setTimeout(() => finish(code, signal && `It was ended by ${signal}.`), 150); });

  let over = false;
  function end(state, why) { if (ending || over) return done; ending = { state, why }; endAll(handle).then(() => finish(null)); return done; }
  async function finish(code, why) {
    if (over) return; over = true;
    clearInterval(watch); clearTimeout(limit); clearTimeout(quiet);
    await endAll(handle);
    const last = lastLine(out), text = last ? String(last.result ?? last.text ?? '') : out.trim();
    const cost = last ? [last.total_cost_usd, last.cost].find(c => typeof c === 'number' && c >= 0 && isFinite(c)) ?? null : null;
    let r = { state: 'done' };
    if (ending && ending.state !== 'done') r = ending;
    else if (last?.is_error) r = { state: 'failed', why: reason(last, text, dollars) };
    else if (!ending && code !== 0) r = { state: 'failed', why: reason(last, text, dollars) || firstWords(err) || firstWords(text) || why || `The command ended with ${code} and didn’t say why.` };
    if (r.state === 'failed' && code === 127) r.why = `The command wasn’t found: ${firstWords(err)} Check how it is written.`;
    settle({ ...r, answer: text || (r.state === 'done' ? '' : err.trim()), cost });
  }
  return { done, stop: (state = 'stopped', why = 'Somebody stopped it.') => end(state, why) };
}

const firstWords = s => { s = String(s || '').trim(); const l = s.split('\n').filter(x => x.trim()).slice(-3).join(' '); return l.length > 300 ? l.slice(0, 300) + '…' : l; };
function reason(last, text, dollars) {
  if (!last) return '';
  if (/not logged in|\/login/i.test(text)) return 'Claude Code isn’t signed in. Open a terminal, start `claude` once, sign in, and try again.';
  if (last.subtype === 'error_max_budget_usd') return `It reached its limit of ${money(dollars)}. Allow more in \`canon/canon.json\` under \`limits\`, or cut the description into smaller parts.`;
  return firstWords(text) || (last.subtype ? `It ended with "${last.subtype}".` : 'It said that it failed, and not why.');
}
function lastLine(out) {
  const l = out.trimEnd(), s = l.slice(l.lastIndexOf('\n') + 1).trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  try { const j = JSON.parse(s); return ['result', 'text', 'total_cost_usd', 'cost', 'is_error'].some(k => k in j) ? j : null; } catch { return null; }
}

// Everything that it started: its group, whatever carries its mark, and whatever descends from it.
const stat = pid => { try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'), r = s.slice(s.lastIndexOf(')') + 2).split(' '); return { state: r[0], ppid: +r[1], group: +r[2], began: r[19] }; } catch { return null; } };
async function family(h) {
  const found = new Set();
  if (linux) {
    const all = fs.readdirSync('/proc').filter(n => /^\d+$/.test(n)).map(Number), s = new Map();
    for (const p of all) { const x = stat(p); if (x && x.state !== 'Z') s.set(p, x); }
    for (const [p, x] of s) {
      if (p === process.pid) continue;
      if (h.known[p] === x.began) found.add(p);
      else if (h.pid && x.group === h.pid && (h.known[h.pid] || p === h.pid)) found.add(p);
      else { try { if (fs.readFileSync(`/proc/${p}/environ`, 'latin1').includes('CANON_JOB_ID=' + h.id)) found.add(p); } catch { /* not ours */ } }
    }
    for (let more = true; more;) { more = false; for (const [p, x] of s) if (!found.has(p) && p !== process.pid && found.has(x.ppid)) { found.add(p); more = true; } }
    for (const p of found) h.known[p] = s.get(p).began;
  } else if (!process.versions.webcontainer) {
    const t = await new Promise(r => { let o = ''; try { const p = spawn('ps', ['-axEww', '-o', 'pid=,ppid=,command='], { stdio: ['ignore', 'pipe', 'ignore'] }); p.stdout.on('data', d => { o += d; }); p.on('close', () => r(o)); p.on('error', () => r('')); } catch { r(''); } });
    const rows = t.split('\n').map(l => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean);
    for (const m of rows) if (m[3].includes('CANON_JOB_ID=' + h.id)) found.add(+m[1]);
    for (let more = true; more;) { more = false; for (const m of rows) if (!found.has(+m[1]) && found.has(+m[2])) { found.add(+m[1]); more = true; } }
    found.delete(process.pid);
  }
  return found;
}
async function endAll(h) {
  const send = async sig => {
    const f = await family(h);
    if (!linux && h.pid) { try { process.kill(-h.pid, sig); } catch { try { process.kill(h.pid, sig); } catch { /* gone */ } } }
    for (const p of f) try { process.kill(p, sig); } catch { /* gone */ }
    return f.size;
  };
  if (!await send('SIGTERM') && linux) return;
  for (let i = 0; i < 50; i++) { await wait(100); if (!(await family(h)).size) return; }
  await send('SIGKILL'); await wait(50); await send('SIGKILL');
}
export async function recover(h) { if (h && (linux || !process.versions.webcontainer)) await endAll({ ...h, pid: null, known: {} }); }

export function progress(h, sub) {
  const files = []; let last = 0;
  const go = (d, r, deep) => {
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (files.length >= 500) return;
      if (e.isDirectory()) { if (deep < 8 && e.name !== 'node_modules' && e.name !== '.git') go(path.join(d, e.name), r + e.name + '/', deep + 1); }
      else try { const t = fs.statSync(path.join(d, e.name)).mtimeMs; files.push(r + e.name); last = Math.max(last, t); } catch { /* gone */ }
    }
  };
  go(path.join(h.folder, sub), '', 0);
  return { files, last: last ? new Date(last).toISOString() : null };
}
