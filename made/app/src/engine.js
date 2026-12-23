// Does the work for one project: builds, checks, puts builds in their place. One app at a time has this for a folder.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import * as T from '../ui/text.js';
import { Problem, HOME, hash, homeDir, readJson, trust, trusted, within, writeJson, writeSafely, real } from './home.js';
import { Project, buildDir, goodPage, isHere } from './project.js';
import * as workers from './workers.js';
import * as say from './messages.js';
import { Opened, startOf } from './open.js';
import * as packs from './packs.js';

const now = () => new Date().toISOString();
const IGNORE = '# Written by Canon. Git gets the answers, what is known about each build, and the notes.\n*\n!answers.json\n!builds/\n!builds/*/\n!builds/*/job.json\n!builds/*/notes.md\n';
export const NO_WORKERS = 'This is the folder of a worker, and a worker can’t start workers. Run this in a folder of your own.';
const recordFile = (p, n) => path.join(HOME, 'work', `${p.id}-${n}.json`);
export const record = (p, n) => { try { return readJson(recordFile(p, n), null); } catch { return null; } };

// What the app put into a folder, so that it can tell later what it didn't.
function listing(dir) {
  const out = {};
  const go = (d, r) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name), q = r + e.name;
      if (e.isDirectory()) go(p, q + '/');
      else if (e.isSymbolicLink()) out[q] = 'link:' + fs.readlinkSync(p);
      else if (e.isFile()) out[q] = hash(fs.readFileSync(p), 24);
    }
  };
  if (fs.existsSync(dir)) go(dir, '');
  return out;
}
const different = (dir, was) => Object.entries(listing(dir)).filter(([p, h]) => was?.[p] !== h).map(([p]) => ({ path: p, how: was && p in was ? 'changed' : 'new' }));
const filled = d => { try { return fs.readdirSync(d).length > 0; } catch { return false; } };
const rm = d => fsp.rm(d, { recursive: true, force: true, maxRetries: 3 });
const copy = (a, b) => fsp.cp(a, b, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, filter: async p => { const s = await fsp.lstat(p); return s.isFile() || s.isDirectory() || s.isSymbolicLink(); } });
async function move(a, b) { await fsp.mkdir(path.dirname(b), { recursive: true }); try { await fsp.rename(a, b); } catch (e) { if (e.code !== 'EXDEV') throw e; await copy(a, b); await rm(a); } }

export class Engine {
  constructor(project, { window = false } = {}) {
    this.project = project; this.window = window; this.running = new Map(); this.waiting = []; this.opened = new Opened(project); this.busy = Promise.resolve();
  }
  dir(n) { return buildDir(this.project, n); }
  job(n) { return readJson(path.join(this.dir(n), 'job.json')); }
  save(job) { writeJson(path.join(this.dir(job.number), 'job.json'), job); }
  // One after the other, for whatever moves folders.
  alone(fn) { const r = this.busy.then(fn, fn); this.busy = r.catch(() => {}); return r; }

  prepare() { fs.mkdirSync(path.join(this.project.state, 'builds'), { recursive: true }); const g = path.join(this.project.state, '.gitignore'); if (!fs.existsSync(g)) writeSafely(g, IGNORE); }

  newJob(j) {
    this.prepare();
    const root = path.join(this.project.state, 'builds');
    let n = Math.max(0, ...fs.readdirSync(root).filter(x => /^\d+$/.test(x)).map(Number)) + 1;
    for (;; n++) try { fs.mkdirSync(path.join(root, String(n))); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const job = { number: n, kind: j.kind, part: j.part ?? null, worker: j.worker ?? null, model: j.model ?? null, started: null, ended: null, state: 'waiting', why: '', cost: null, dollars: j.dollars ?? null, minutes: j.minutes ?? null, in_use: false, page: j.page ?? null, packs: j.packs ?? [] };
    this.save(job); return job;
  }

  // --- before anything costs money
  find(f, name) {
    const w = String(name).replace(/^\.?\/?canon\//, ''), low = w.toLowerCase();
    const p = f.parts.find(p => p.name === w) || f.parts.find(p => p.page === w || p.page === w + '.md') || f.parts.find(p => p.name.toLowerCase() === low);
    if (!p) throw new Problem(`There is no part called ${name}. The parts are: ${f.parts.map(p => p.name).join(', ')}.`);
    return p;
  }
  foreign(f, part) {
    const dir = path.join(this.project.folder, part.folder);
    if (!filled(dir)) return [];
    return different(dir, part.use ? readJson(path.join(this.dir(part.use.number), 'files.json'), {}) : {});
  }

  async plan({ kind, parts = [], again, model, worker, max, minutes } = {}) {
    const p = this.project, f = await p.facts();
    if (isHere(p)) throw new Problem(NO_WORKERS, { worker: true });
    if (!f.first) throw new Problem(f.pages.size ? 'It isn’t clear which page is about the whole.' : 'There is no description here yet. `canon new "SENTENCE"` makes one.');
    if (f.problem) throw new Problem(f.problem);
    if (kind !== 'explain' && p.looking) throw new Problem('This project is only for looking. To work on it, get a folder of your own with `git clone`, and open that.');
    const w = await workers.choose(p, f.config, kind, { worker, model });
    const going = this.live().filter(j => j.kind === kind);
    let list = [], left = [], joined = [];
    if (kind === 'explain') list = [{ name: f.parts[0].name, page: f.first }];
    else {
      if (parts.length) for (const n of parts) {
        const q = this.find(f, n), many = kind === 'build' && q.together ? f.parts.filter(x => !x.whole) : [q];
        if (!many.length) throw new Problem('No part could be read from `canon/canon.json`.');
        for (const x of many) if (!list.includes(x)) list.push(x);
      } else if (kind === 'build') {
        list = f.parts.filter(q => !q.together && ['never_built', 'changed', 'unknown'].includes(q.state));
        left = f.parts.filter(q => !q.together && q.state === 'perhaps_changed').map(q => ({ name: q.name, why: q.why }));
      } else list = f.parts.filter(q => q.allBuilt && (again || q.untried));
      joined = going.filter(j => list.some(q => q.name === j.part)).map(j => j.number);
      list = list.filter(q => !going.some(j => j.part === q.name));
    }
    const limit = Math.min(f.limits.dollars, max ?? Infinity), mins = minutes ?? f.limits.minutes;
    const jobs = [], replace = [], saved = [];
    for (const q of list) {
      const before = f.jobs.concat(f.own || []).filter(j => j.kind === kind && (kind === 'explain' || j.part === q.name) && j.worker != null && j.started && j.ended).at(-1);
      const x = { part: kind === 'explain' ? null : q.name, page: q.page, dollars: limit, minutes: mins, last: before ? { cost: before.cost, when: before.started, worker: before.worker, state: before.state } : null };
      if (kind === 'check') {
        if (!q.built) throw new Problem(`${q.name} hasn't been built yet, so there is nothing to check. \`canon build ${q.name}\` builds it.`);
        const gone = (q.together ? f.parts.filter(z => !z.whole && z.use) : [q]).find(z => !filled(path.join(p.folder, z.folder)));
        if (gone) throw new Problem(`What was built of ${gone.name} isn't in \`${gone.folder}/\` any more. \`canon use ${gone.name} ${gone.use.number}\` puts it back, if it is still kept, and \`canon build ${gone.name}\` builds it again.`);
        const lines = q.lines.filter(l => again || l.answer === undefined), keys = new Set();
        x.lines = lines.filter(l => { const k = l.page + '\0' + l.line; return !keys.has(k) && keys.add(k); }).map(l => l.number);
        x.goes = Math.ceil(x.lines.length / 60);
        if (!x.lines.length) continue;
      }
      if (kind === 'build') {
        const files = this.foreign(f, q);
        if (files.length) { replace.push({ part: q.name, folder: q.folder, files, known: !!q.use }); if (q.use) saved.push(q.name); }
      }
      jobs.push(x);
    }
    const most = Math.min(jobs.reduce((s, j) => s + j.dollars, 0), max ?? Infinity);
    const plan = {
      kind, jobs, left_out: left, joined, most, max: max ?? null, minutes: mins, worker: w.error ? null : { name: w.name, model: w.model ?? null, command: w.command, from: w.from },
      error: w.error, no_worker: w.none, trust: w.ask ? w.command : null, replace, saved, storage: saved.length && !f.pages.has('packs/storage.md'),
      first_build: kind === 'build' && !f.jobs.some(j => j.kind === 'build' && j.worker != null),
    };
    plan.mark = hash(JSON.stringify([jobs.map(j => [j.part, j.dollars, j.minutes, j.lines]), w.command, w.model, max, replace.map(r => [r.part, r.files]), kind === 'build' ? jobs.map(j => f.parts.find(q => q.name === j.part).marks) : 0]));
    return { plan, w, f };
  }

  async start(args) {
    const { plan, w, f } = await this.plan(args), p = this.project;
    if (!plan.jobs.length) return { jobs: plan.joined };
    if (plan.error) throw new Problem(plan.error);
    if (args.mark !== plan.mark) throw new Problem('Something has changed since you were asked, so nothing was started. Look at what it says now, and agree again.', { again: true });
    const a = args.agree || {}, missing = [];
    if (!a.cost) missing.push('--yes'); if (plan.trust && !a.trust) missing.push('--trust'); if (plan.replace.length && !a.replace) missing.push('--replace');
    if (missing.length) throw new Problem(`Nothing was started, because this wasn't agreed to: ${missing.join(', ')}.`, { missing });
    if (plan.trust) trust(p.folder, plan.trust);
    if (args.remember) workers.remember(p, f.config, args.kind, { worker: args.worker, model: args.model });
    const group = { max: args.max ?? Infinity, spent: 0, held: 0 }, numbers = [];
    for (const x of plan.jobs) {
      const q = f.parts.find(z => z.name === x.part);
      const names = q && args.kind === 'build' ? q.packs : [];
      const job = this.newJob({ kind: args.kind, part: x.part, worker: w.name, model: w.model, dollars: x.dollars, minutes: x.minutes, page: q ? p.pageMark(f, q, names) : null, packs: names.map(name => ({ name, chosen: false })) });
      for (const [page, text] of f.pages) writeSafely(path.join(this.dir(job.number), 'pages', page), text);
      const agreed = plan.replace.find(r => r.part === x.part)?.files || [];
      this.waiting.push({ job, x, q, f, w, group, agreed }); numbers.push(job.number);
    }
    this.next();
    return { jobs: [...plan.joined, ...numbers] };
  }
  live() { return [...this.waiting.map(t => t.job), ...[...this.running.values()].map(t => t.job)]; }
  next() {
    if (this.closing) return;
    for (const t of [...this.waiting]) {
      if (this.running.size >= t.f.limits.at_once) return;
      const g = t.group, need = t.job.dollars;
      if (g.spent + g.held + need > g.max + 1e-9) {
        if (g.held) continue;
        this.waiting.splice(this.waiting.indexOf(t), 1);
        Object.assign(t.job, { state: 'stopped', ended: now(), why: `It wasn't started: ${T.money(g.spent)} of the most you allowed, ${T.money(g.max)}, is spent, and its limit of ${T.money(need)} doesn't fit into the rest.` }); this.save(t.job); continue;
      }
      this.waiting.splice(this.waiting.indexOf(t), 1);
      g.held += need; this.running.set(t.job.number, t);
      Object.assign(t.job, { state: 'running', started: now() }); this.save(t.job);
      t.done = this[{ build: 'build', check: 'check', explain: 'explain' }[t.job.kind]](t).catch(e => ({ state: t.stopped?.state || 'failed', why: t.stopped?.why || (e.known ? e.message : `The app ran into a fault: ${e.message}`) })).then(async r => {
        g.held -= need; g.spent += t.job.cost ?? need;
        const { answer, cost, ...rest } = r;
        Object.assign(t.job, { why: '', ...rest, ended: now() }); this.save(t.job);
        try { fs.unlinkSync(recordFile(this.project, t.job.number)); } catch { /* none */ }
        this.running.delete(t.job.number); this.next();
      });
    }
  }

  // Gives a folder and a message to a worker, and waits.
  async hand(t, fill, message, { dollars, minutes, sub, more }) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-work-')), k = await workers.kind(t.w.kind);
    try {
      writeSafely(path.join(folder, '.canon-worker'), 'A worker works here.\n');
      for (const [p, text] of t.f.pages) writeSafely(path.join(folder, 'canon', p), text);
      if (!this.project.looking) this.carried(path.join(this.project.folder, t.f.base), path.join(folder, 'canon'));
      await fill(folder);
      if (t.stopped) return { ...t.stopped, answer: '', cost: 0, folder };
      homeDir('work');
      const h = k.start({ folder, message, dollars, minutes, model: t.w.model, command: t.w.command }, handle => writeJson(recordFile(this.project, t.job.number), { project: this.project.id, number: t.job.number, kind: t.w.kind, sub, folder, handle, ...more }, 0o600));
      t.stop = h.stop;
      if (t.stopped) h.stop(t.stopped.state, t.stopped.why);
      return { ...await h.done, folder };
    } catch (e) { await rm(folder); throw e; } finally { t.stop = null; }
  }
  // Whatever else lies beside the pages, such as finished code that comes with a pack.
  carried(from, to) {
    const go = (d, r) => { let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { if (e.name.startsWith('.')) continue; const p = path.join(d, e.name), q = path.join(r, e.name); if (e.isDirectory()) go(p, q); else if (e.isFile() && !e.name.endsWith('.md') && !(r === '' && e.name === 'canon.json')) { fs.mkdirSync(path.join(to, r), { recursive: true }); fs.copyFileSync(p, path.join(to, q)); } } };
    go(from, '');
  }

  async build(t) {
    const { job, f, q } = t, dir = this.dir(job.number);
    const message = say.toBuild(f, q, job.dollars, job.minutes);
    writeSafely(path.join(dir, 'message.md'), message);
    const r = await this.hand(t, folder => { fs.mkdirSync(path.join(folder, 'made')); packs.writeShelf(f, folder, this.project); }, message, { dollars: job.dollars, minutes: job.minutes, sub: 'made' });
    job.cost = r.cost;
    try {
      writeSafely(path.join(dir, 'answer.md'), r.answer || '');
      const something = await this.collect(job, path.join(r.folder, 'made'), f);
      if (r.state === 'done' && !something) return { state: 'failed', why: 'It left nothing in the folder except perhaps notes. What it answered is kept with the build.' };
      if (r.state !== 'done') return r;
    } finally { await rm(r.folder); }
    return this.alone(async () => {
      const f2 = await this.project.facts(), q2 = f2.parts.find(z => z.name === q.name && !z.together);
      if (!q2) return { state: 'done', why: 'It is finished and not in use, because this part isn’t in the description any more.' };
      if (f2.problem) return { state: 'done', why: `It is finished and not in use. ${f2.problem} Then \`canon use ${q.name} ${job.number}\` puts it in its place.` };
      const known = new Set(t.agreed.map(x => x.path)), more = this.foreign(f2, q2).filter(x => !known.has(x.path));
      if (more.length) return { state: 'done', why: `It is finished and not in use yet, because ${T.listed(more.slice(0, 3).map(x => x.path))} in \`${q2.folder}/\` ${more.length === 1 ? 'was' : 'were'} saved or changed in the meantime. \`canon use ${q.name} ${job.number}\` puts it in its place, and keeps what is there.` };
      await this.putInUse(f2, q2, job.number, job);
      return { state: 'done' };
    });
  }
  // Takes over what a builder left: the files, a list of them, the notes, and the packs that it chose.
  async collect(job, made, f) {
    const dir = this.dir(job.number), files = listing(made);
    const something = Object.keys(files).some(p => p !== 'NOTES.md');
    let notes; try { if (fs.lstatSync(path.join(made, 'NOTES.md')).isFile()) notes = fs.readFileSync(path.join(made, 'NOTES.md'), 'utf8'); } catch { /* none */ }
    if (notes) {
      writeSafely(path.join(dir, 'notes.md'), notes);
      const said = /^\W*Packs:\W*(.*)$/im.exec(notes.split('\n').slice(0, 8).join('\n'))?.[1] || '';
      for (const s of said.split(/[,;]|\band\b/)) { const n = s.toLowerCase().replace(/\(.*?\)|`|\*/g, '').trim().replace(/\s+/g, '-').replace(/\.(md)?$/, ''); if (f.shelf.has(n) && !job.packs.some(p => p.name === n)) job.packs.push({ name: n, chosen: true }); }
      if (job.page) { const m = this.project.packMark(f, job.packs.map(p => p.name)); job.page = job.page.replace(/packs:\w+$/, 'packs:' + m); }
    }
    for (const p of job.packs) { const to = path.join(dir, 'pages', 'packs', p.name + '.md'); if (!fs.existsSync(to) && f.shelf.has(p.name)) writeSafely(to, f.shelf.get(p.name).text); }
    if (Object.keys(files).length) { writeJson(path.join(dir, 'files.json'), files); await move(made, path.join(dir, 'made')); }
    this.save(job);
    return something;
  }

  // Puts a build in its place. What was there is kept, with everything in it.
  async putInUse(f, part, n, job = this.job(n)) {
    const p = this.project, target = path.join(p.folder, part.folder), from = path.join(this.dir(n), 'made'), staged = path.join(p.state, 'next');
    if (!filled(from)) throw new Problem(`Build ${n} of ${part.name} isn't kept any more. The last five are, and those in which something was saved.`);
    await this.opened.stop(part.name);
    await rm(staged); await copy(from, staged);
    let old = part.use?.number ?? null;
    const there = fs.existsSync(target);
    if (there && filled(target)) {
      if (old == null) {
        const j = this.newJob({ kind: 'build', part: part.name }); old = j.number;
        Object.assign(j, { state: 'done', started: now(), ended: now(), why: `What was in \`${part.folder}/\` before build ${n}. The app didn't make it.` }); this.save(j);
        writeJson(path.join(this.dir(old), 'files.json'), {});
      }
    }
    const journal = path.join(p.state, 'swap.json');
    writeJson(journal, { part: part.name, folder: part.folder, to: n, from: old });
    if (there) {
      if (filled(target)) {
        const keep = path.join(this.dir(old), 'made'), aside = path.join(this.dir(old), 'made.old');
        await rm(aside); if (fs.existsSync(keep)) await fsp.rename(keep, aside);
        await move(target, keep); if (old !== n) await rm(aside);
      } else await rm(target);
    }
    await move(staged, target);
    this.flags(part.name, n, job); await rm(path.join(this.dir(n), 'made.old'));
    fs.unlinkSync(journal);
    await this.prune(part.name);
    return old;
  }
  flags(name, n, job) {
    for (const d of fs.readdirSync(path.join(this.project.state, 'builds'))) {
      if (!/^\d+$/.test(d) || +d === n) continue;
      let j; try { j = this.job(+d); } catch { continue; }
      if (j?.part === name && j.in_use) this.save({ ...j, in_use: false });
    }
    const j = job || this.job(n); j.in_use = true; this.save(j);
  }
  // Throws away old builds, but never one in which something was saved.
  async prune(name) {
    const all = [];
    for (const d of fs.readdirSync(path.join(this.project.state, 'builds'))) try { const j = this.job(+d); if (j?.part === name && j.kind === 'build' && j.worker != null) all.push(j); } catch { /* damaged: left alone */ }
    const keep = all.filter(j => j.state === 'done' && j.ended || j.state === 'running').sort((a, b) => b.number - a.number).slice(0, 5);
    if (keep.length < 5) return;
    for (const j of all) {
      const made = path.join(this.dir(j.number), 'made');
      if (keep.includes(j) || j.in_use || j.state === 'running' || j.state === 'waiting' || j.number > keep.at(-1).number || !fs.existsSync(made)) continue;
      const was = readJson(path.join(this.dir(j.number), 'files.json'), null);
      if (was && !different(made, was).length) await rm(made);
    }
  }

  async check(t) {
    const { job, f, q, x } = t, p = this.project, dir = this.dir(job.number);
    const lines = q.lines.filter(l => x.lines.includes(l.number)), build = q.build;
    if (q.together) writeJson(path.join(dir, 'tried.json'), q.now);
    const used = f.parts.filter(z => !z.together && z.use), how = this.howToStart(f, used), until = Date.now() + job.minutes * 60000;
    let left = job.dollars, cost = 0, tried = 0, messages = '', answers = '';
    for (let go = 1; go <= x.goes; go++) {
      const some = lines.slice((go - 1) * 60, go * 60), minutes = Math.max(0.05, (until - Date.now()) / 60000), dollars = left / (x.goes - go + 1);
      const message = say.toCheck(f, q, some, how, dollars, Math.round(minutes * 10) / 10, go, x.goes);
      messages += (messages ? '\n\n---\n\n' : '') + message; writeSafely(path.join(dir, 'message.md'), messages);
      const seen = { got: new Map() }, map = some.map(l => ({ number: l.number, page: l.page, line: l.line }));
      let folder;
      const take = () => { if (folder) this.take(seen, folder, map, { part: q.name, build, check: job.number }); };
      const every = setInterval(() => { try { take(); } catch { /* said at the end */ } }, 1000);
      let r;
      try {
        r = await this.hand(t, async d => {
          folder = d; fs.mkdirSync(path.join(d, 'tries')); fs.mkdirSync(path.join(d, 'made'));
          await this.alone(async () => { for (const z of used) { const to = path.join(d, z.folder === f.made ? 'made' : path.join('made', path.relative(f.made, z.folder))); await copy(path.join(p.folder, z.folder), to); await rm(path.join(to, 'NOTES.md')); } });
        }, message, { dollars, minutes, sub: 'tries', more: { lines: map, part: q.name, build } });
      } finally { clearInterval(every); }
      try { take(); } finally { await rm(folder); }
      tried += seen.got.size; answers += (answers ? '\n\n---\n\n' : '') + (r.answer || ''); writeSafely(path.join(dir, 'answer.md'), answers);
      cost = r.cost == null || cost == null ? null : cost + r.cost; left -= r.cost ?? dollars; job.cost = cost; this.save(job);
      if (r.state !== 'done') return { ...r, why: r.why + (tried ? ` The ${T.count(tried, 'answer')} it had found ${tried === 1 ? 'is' : 'are'} kept.` : '') };
      if (go < x.goes && (left <= 0.001 || Date.now() > until)) return { state: 'failed', why: `The limit was reached after ${go} of ${x.goes} goes. The answers so far are kept. Check again for the rest.` };
    }
    if (!tried) return { state: 'failed', why: 'It ended without writing down a single answer. What it said is kept with the check.' };
    return { state: 'done', why: tried < lines.length ? `${T.cap(T.count(lines.length - tried, 'line'))} got no answer.` : '' };
  }
  // Reads the answers that a checker has written so far.
  take(seen, folder, map, { part, build, check }) {
    const file = path.join(folder, 'tries', 'answers.jsonl');
    let t; try { if (!fs.lstatSync(file).isFile()) return; t = fs.readFileSync(file, 'utf8'); } catch { return; }
    if (t === seen.text) return;
    const plain = s => s.split(real(folder) + '/').join('').split(folder + '/').join('').split(folder).join('its folder');
    const got = new Map();
    for (const l of t.split('\n')) {
      let a; try { a = JSON.parse(l.trim().replace(/,$/, '')); } catch { continue; }
      const m = a && map.find(x => x.number === Number(a.line));
      if (m && (a.answer === true || a.answer === false || a.answer === null)) got.set(m.number, { ...m, answer: a.answer, saw: plain(typeof a.saw === 'string' ? a.saw : a.saw == null ? '' : JSON.stringify(a.saw)) });
    }
    if (got.size) this.answers(all => {
      const list = all[part] ??= [];
      for (const g of got.values()) {
        const i = list.findIndex(o => o.page === g.page && o.line === g.line && o.build === build);
        const old = i >= 0 ? list[i] : null, e = { page: g.page, line: g.line, answer: g.answer, saw: g.saw, build, check, ...(old?.accepted && old.answer === g.answer ? { accepted: old.accepted } : {}) };
        if (old) list.splice(i, 1);
        list.push(e);
      }
    });
    seen.text = t; seen.got = got;
  }
  answers(fn) {
    const file = path.join(this.project.state, 'answers.json'), a = readJson(file, {});
    if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Problem('`.canon/answers.json` is damaged. It was left alone. Move it away to start afresh.');
    fn(a); this.prepare(); writeJson(file, a);
  }
  howToStart(f, used) {
    return used.map(q => {
      const s = startOf(this.project, q), where = q.folder === f.made ? 'made/' : 'made/' + path.relative(f.made, q.folder) + '/';
      const how = !s ? `it isn't written down; look in ${where}` : s.page ? `open ${where}${s.page} in a browser` : `run \`${s.command}\` in ${where}`;
      return f.several ? `for "${q.name}", ${how}` : how;
    }).join('; ');
  }

  async explain(t) {
    const { job, f } = t, c = await this.project.changes({ limit: 30 }), message = say.toExplain(f, c);
    writeSafely(path.join(this.dir(job.number), 'message.md'), message);
    const r = await this.hand(t, () => {}, message, { dollars: job.dollars, minutes: job.minutes, sub: '.' });
    job.cost = r.cost; writeSafely(path.join(this.dir(job.number), 'answer.md'), r.answer || ''); await rm(r.folder);
    return r.state === 'done' && !r.answer?.trim() ? { state: 'failed', why: 'It gave no answer.' } : r;
  }

  async stop({ jobs, state = 'stopped', why = 'Somebody stopped it.' } = {}) {
    const mine = t => !jobs || jobs.includes(t.job.number), stopped = [];
    for (const t of this.waiting.filter(mine)) { this.waiting.splice(this.waiting.indexOf(t), 1); Object.assign(t.job, { state, why: why + ' It hadn’t begun.', ended: now() }); this.save(t.job); stopped.push(t.job.number); }
    const run = [...this.running.values()].filter(mine);
    await Promise.all(run.map(t => { stopped.push(t.job.number); t.stopped ??= { state, why }; t.stop?.(state, why); return t.done; }));
    return { stopped };
  }

  async use({ part, number, agree = {} }) {
    this.mayChange();
    return this.alone(async () => {
      const f = await this.project.facts(); if (f.problem) throw new Problem(f.problem);
      const q = this.find(f, part);
      if (q.together) throw new Problem(`${q.name} is the whole. Name one of its parts: ${f.parts.filter(x => !x.whole).map(x => x.name).join(', ')}.`);
      const kept = q.jobs.filter(j => j.kind === 'build' && filled(path.join(this.dir(j.number), 'made')));
      const n = number ?? kept.filter(j => j.number !== q.use?.number && j.state === 'done' && (!q.use || j.ended < q.use.ended)).sort((a, b) => (a.ended < b.ended ? -1 : 1)).at(-1)?.number;
      if (n == null) throw new Problem(`There is no earlier build of ${q.name} to go back to.`);
      const j = q.jobs.find(j => j.number === n && j.kind === 'build');
      if (!j) throw new Problem(`${n} isn't a build of ${q.name}. ${kept.length ? 'Those that are kept: ' + kept.map(j => j.number).join(', ') + '.' : ''}`);
      if (j.state === 'running' || j.state === 'waiting') throw new Problem(`Build ${n} is still being made.`);
      if (q.use?.number === n && filled(path.join(this.project.folder, q.folder))) return { part: q.name, number: n, already: true };
      const files = this.foreign(f, q), mark = hash(JSON.stringify([n, files]));
      if (files.length && !(agree.replace && (!agree.mark || agree.mark === mark))) throw new Problem(`In \`${q.folder}/\` ${files.length === 1 ? 'is something' : `are ${files.length} files`} that the app didn't put there, or that ${files.length === 1 ? 'has' : 'have'} changed since: ${T.listed(files.slice(0, 8).map(x => x.path))}${files.length > 8 ? '…' : ''}. It would be kept with ${q.use ? `build ${q.use.number}` : 'a number of its own'}, and wouldn't be in use. \`--replace\` agrees to that.`, { missing: ['--replace'], replace: [{ part: q.name, folder: q.folder, files }], mark });
      const old = await this.putInUse(f, q, n);
      return { part: q.name, number: n, kept: old };
    });
  }

  async accept({ part, line, page, text, why }) {
    this.mayChange();
    const f = await this.project.facts(), q = this.find(f, part);
    const l = q.lines.find(l => l.number === Number(line));
    if (!l || (text != null && l.line !== text)) throw new Problem(text != null ? 'The page has changed in the meantime. Look at the line again.' : `${q.name} has no line ${line}. It has ${q.lines.length}.`);
    if (l.answer === undefined) throw new Problem(`Nobody has tried line ${l.number} since it was built or changed, so there is nothing to accept yet. \`canon check ${q.name}\` has it tried.`);
    if (why != null && !String(why).trim()) throw new Problem('Say why you accept it, so that others can read it later.');
    if (why != null && l.answer === true) throw new Problem(`Line ${l.number} is true already. There is nothing to accept.`);
    this.answers(a => { const e = (a[q.name] || []).filter(e => e.page === l.page && e.line === l.line && e.build === l.build && e.check === l.check).at(-1); if (!e) throw new Problem('That answer isn’t there any more.'); if (why == null) delete e.accepted; else e.accepted = String(why).trim(); });
    return { part: q.name, line: l.number, text: l.line, accepted: why ?? null };
  }

  mayChange() { if (this.project.looking) throw new Problem('This project is only for looking. Nothing in it can be changed.'); }

  async open({ part, trust: yes, attach }) {
    this.mayChange();
    const f = await this.project.facts(); if (f.problem) throw new Problem(f.problem);
    let q = part ? this.find(f, part) : null;
    if (!q || q.together) { const able = f.parts.filter(z => !z.together && startOf(this.project, z)); q = able.find(z => q && z.page === q.page) || able[0] || f.parts.find(z => !z.together && z.use) || f.parts.find(z => !z.together); }
    if (!q) throw new Problem('There is no part to open.');
    if (!filled(path.join(this.project.folder, q.folder))) throw new Problem(`${q.name} hasn't been built yet. \`canon build ${q.name}\` builds it.`);
    const s = startOf(this.project, q);
    if (!s) throw new Problem(`The builder didn't write down how to start ${q.name}. \`canon notes ${q.name}\` shows what it wrote.`);
    const key = `${q.name}: ${s.command}`;
    if (s.command && !trusted(this.project.folder, key)) {
      if (!yes || (yes !== true && yes !== s.command)) throw new Problem(`An AI wrote this command to start ${q.name}: ${s.command}\nIt would run on this computer, in \`${q.folder}/\`. \`--trust\` agrees to that.`, { missing: ['--trust'], command: s.command, part: q.name });
      trust(this.project.folder, key);
    }
    const data = path.join(this.project.folder, f.several ? path.join(f.data, q.name) : f.data);
    return { part: q.name, ...await this.opened.start(q, s, data, attach) };
  }
  async shut({ part }) { await this.opened.stop(part); return {}; }

  // --- when the app comes back after it was gone in the middle of something
  async recover() {
    const p = this.project, root = path.join(p.state, 'builds'), found = [];
    if (!fs.existsSync(p.state)) return found;
    if (!p.looking) this.prepare();
    let s = null; try { s = readJson(path.join(p.state, 'swap.json'), null); } catch { /* half written: the swap hadn't begun */ }
    if (s && !p.looking) {
      const f = await p.facts(), q = f.parts.find(z => z.name === s.part), staged = path.join(p.state, 'next');
      if (q && q.folder === s.folder) {
        const target = path.join(p.folder, q.folder), keep = s.from != null && path.join(this.dir(s.from), 'made'), aside = keep && path.join(this.dir(s.from), 'made.old');
        if (fs.existsSync(staged) && filled(target)) { if (keep && !fs.existsSync(keep) && fs.existsSync(aside)) await fsp.rename(aside, keep); }
        else { if (fs.existsSync(staged)) { await rm(target); await move(staged, target); } this.flags(s.part, s.to); this.finishedSwap = s.to; if (aside && keep && fs.existsSync(keep)) await rm(aside); }
      }
      await rm(path.join(p.state, 'next')); await rm(path.join(p.state, 'swap.json'));
    }
    if (!fs.existsSync(root)) return found;
    for (const n of fs.readdirSync(root).filter(x => /^\d+$/.test(x)).map(Number)) {
      let j; try { j = this.job(n); } catch { continue; }
      if (!j || !['running', 'waiting'].includes(j.state)) continue;
      const r = record(p, n);
      let more = '';
      if (r) {
        const k = await workers.kind(r.kind); await k?.recover(r.handle);
        const f = await p.facts();
        try {
          if (j.kind === 'build' && fs.existsSync(path.join(r.folder, 'made'))) await this.collect(j, path.join(r.folder, 'made'), f);
          if (j.kind === 'check') { const seen = { got: new Map() }; this.take(seen, r.folder, r.lines || [], { part: r.part, build: r.build, check: n }); if (seen.got.size) more = ` The ${T.count(seen.got.size, 'answer')} it had found ${seen.got.size === 1 ? 'is' : 'are'} kept.`; }
        } catch { /* what is there stays there */ }
        if (path.basename(r.folder || '').startsWith('canon-work-')) await rm(r.folder);
        await rm(recordFile(p, n));
      }
      const whole = this.finishedSwap === n || j.in_use;
      Object.assign(j, whole ? { state: 'done', in_use: true, why: '' } : { state: 'cut_off', in_use: false, why: 'The app or the computer went off while it was going on.' + (j.kind === 'build' && filled(path.join(this.dir(n), 'made')) ? ` What it had made is kept. \`canon use ${j.part} ${n}\` puts it in use.` : more) }, { ended: j.ended || now() });
      this.save(j); found.push(j);
    }
    return found;
  }
  async close() {
    this.closing = true;
    await this.stop({ state: 'cut_off', why: 'The app was closed while it was going on.' });
    await this.opened.stopAll(); await this.busy;
  }
}
