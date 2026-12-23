// The app while it runs: its projects, who is at work for each, and the address that only this computer can reach.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { APP, CANON, HOME, Problem, alive, change, dropSecret, get, hash, keepSecret, readJson, real, secretOf } from './home.js';
import { Project, readRunning, isHere } from './project.js';
import { Engine } from './engine.js';
import { goodHost } from './open.js';
import * as git from './git.js';
import * as pages from './pages.js';
import * as packs from './packs.js';
import { view, liveJobs, software, farFromSoftware, nextStep, news, besides } from './view.js';
import * as T from '../ui/text.js';

const FILES = { 'app.js': 'text/javascript; charset=utf-8', 'text.js': 'text/javascript; charset=utf-8', 'style.css': 'text/css; charset=utf-8' };
const WORK = new Set(['plan', 'start', 'stop', 'use', 'accept', 'open', 'shut', 'opened']);

async function ping(address) {
  try { const r = await fetch(address + 'ping', { signal: AbortSignal.timeout(3000) }); return await r.json(); } catch (e) { return e.name === 'TimeoutError' ? { slow: true } : null; }
}
// Who is at work for a project now, if anybody is.
export async function ownerOf(project) {
  const r = readRunning(project);
  if (!r || !alive(r.pid) || !/^http:\/\/(127\.0\.0\.1|localhost):\d+\/$/.test(r.address || '')) return null;
  const p = await ping(r.address);
  return p && (p.slow || p.pid === r.pid) ? { ...r, window: !!p.window } : null;
}

export class Host {
  constructor({ window = false } = {}) { this.window = window; this.secret = crypto.randomBytes(24).toString('hex'); this.map = new Map(); this.tried = new Map(); }
  async listen(port) {
    this.server = http.createServer((req, res) => this.serve(req, res).catch(e => { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); }));
    this.server.keepAliveTimeout = 5000;
    await new Promise((ok, no) => { this.server.once('error', no); this.server.listen(port || 0, '127.0.0.1', ok); });
    this.address = `http://127.0.0.1:${this.server.address().port}/`;
    keepSecret(this.address, this.secret);
    if (this.window) { this.timer = setInterval(() => { for (const e of this.map.values()) if (!e.engine && !e.closed) this.own(e).catch(() => {}); }, 3000); this.timer.unref(); }
  }
  entry(project) { let e = this.map.get(project.id); if (!e) this.map.set(project.id, e = { project }); return e; }
  addressOf(project) { return `${this.address}p/${project.id}/`; }

  // Takes the work for a folder, unless somebody else has it.
  own(e, must) {
    return e.owning ??= (async () => {
      if (e.engine) return null;
      const p = e.project;
      if (!must) { if (p.looking || isHere(p) || farFromSoftware(p.folder)) return null; const f = await p.facts(); if (!f.pages.size && software(p.folder)) return null; }
      for (let i = 0; i < 20; i++) {
        const file = path.join(p.state, 'running.json'), tmp = path.join(p.state, `running.${process.pid}.${Math.random().toString(36).slice(2)}`);
        let was = null; try { was = fs.readFileSync(file, 'utf8'); } catch (x) { if (x.code !== 'ENOENT' && x.code !== 'ENOTDIR') throw x; }
        const o = await ownerOf(p); if (o) return o;
        const engine = new Engine(p, { window: this.window }); engine.prepare();
        if (was != null) { // It was left by an app that has gone. It is moved aside, and put back if it turns out to be somebody else's by now.
          try { fs.renameSync(file, tmp + '.old'); } catch (x) { if (x.code === 'ENOENT') continue; throw x; }
          const got = fs.readFileSync(tmp + '.old', 'utf8');
          if (got !== was) { try { fs.linkSync(tmp + '.old', file); } catch { /* taken */ } fs.unlinkSync(tmp + '.old'); continue; }
          fs.unlinkSync(tmp + '.old');
        }
        const text = JSON.stringify({ pid: process.pid, address: this.address }) + '\n';
        try {
          fs.writeFileSync(tmp, text);
          try { fs.linkSync(tmp, file); } catch (x) { if (x.code === 'EEXIST') continue; fs.writeFileSync(file, text, { flag: 'wx' }); }
        } catch (x) { if (x.code === 'EEXIST') continue; throw x; } finally { try { fs.unlinkSync(tmp); } catch { /* none */ } }
        e.engine = engine; e.found = await engine.recover(); return null;
      }
      throw new Problem('Another app is starting for this folder at the same time. Try again.');
    })().finally(() => { e.owning = null; });
  }
  async release(e) {
    if (!e.engine) return;
    const g = e.engine; await g.close(); e.engine = null;
    const r = readRunning(e.project); if (r?.pid === process.pid) try { fs.unlinkSync(path.join(e.project.state, 'running.json')); } catch { /* gone */ }
  }
  async close() {
    clearInterval(this.timer); this.closing = true;
    await Promise.all([...this.map.values()].map(e => this.release(e).catch(x => console.error(x.message))));
    this.server?.closeAllConnections?.(); this.server?.close(); if (this.address) dropSecret(this.address);
  }

  // Asks whoever is at work for the folder, or does it here.
  async ask(project, action, args = {}) {
    const e = this.entry(project);
    if (WORK.has(action)) {
      for (let i = 0; ; i++) {
        if (e.engine) return action === 'opened' ? e.engine.opened.list() : e.engine[action](args);
        if (action === 'opened') { const o = await ownerOf(project); return o ? this.pass(o, project, action, args) : {}; }
        const o = await this.own(e, true); if (!o) continue;
        try { return await this.pass(o, project, action, args); } catch (x) { if (x.known || i > 5) throw x; await new Promise(r => setTimeout(r, 300)); }
      }
    }
    if (!Object.hasOwn(ACTIONS, action)) throw new Problem('There is no such thing to do.');
    return ACTIONS[action].call(this, project, args, e);
  }
  async pass(o, project, action, args) {
    const secret = secretOf(o.address); if (!secret) throw new Problem(`Canon is open for this folder at ${o.address}, but it was started by somebody else on this computer, or its secret word can't be found. Close it, and try again.`);
    const r = await fetch(`${o.address}api/${project.id}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Canon-Secret': secret }, body: JSON.stringify(args) });
    const j = await r.json(); if (!r.ok) throw new Problem(j.error, j.more); return j;
  }

  // Looks at the newest of a repository: when it is opened, every five minutes while it is in view, and on a press.
  fetchSometimes(p) {
    if (!p.looking) return;
    const t = this.tried.get(p.id);
    if (t && (t.failed || Date.now() - t.at < 300000)) return;
    this.fetchNow(p).catch(() => {});
  }
  async fetchNow(p) {
    const t = { at: Date.now(), going: true }; this.tried.set(p.id, t);
    try { await git.fetchRepo(p.address); } catch (e) { t.failed = e.message; throw e; } finally { t.going = false; t.at = Date.now(); }
  }

  async serve(req, res) {
    const send = (code, type, body, more = {}) => { res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...more }); res.end(req.method === 'HEAD' ? undefined : body); };
    const json = (code, v) => send(code, 'application/json; charset=utf-8', JSON.stringify(v));
    if (!goodHost(req.headers.host)) return send(403, 'text/plain', 'Only this computer can use this address, as localhost or 127.0.0.1.');
    const url = new URL(req.url, 'http://127.0.0.1'), at = url.pathname;
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (at === '/ping') return json(200, { app: 'canon', pid: process.pid, window: this.window });
      const ui = /^\/ui\/([\w.]+)$/.exec(at)?.[1];
      if (FILES[ui]) return send(200, FILES[ui], fs.readFileSync(path.join(APP, 'ui', ui)));
      const m = /^\/p\/([\w-]+)(\/?)$/.exec(at);
      if (at === '/' || (m && !m[2])) return send(302, 'text/plain', '', { Location: m ? at + '/' : this.main ? `/p/${this.main.id}/` : '/projects/' });
      if (m || at === '/projects/') {
        const id = m ? m[1] : '', there = !m || this.projectOf(id);
        const html = fs.readFileSync(path.join(APP, 'ui/index.html'), 'utf8').replaceAll('{{UI}}', '/ui/').replace('{{SECRET}}', this.secret).replace('{{MODE}}', there ? (m ? 'project' : 'list') : 'gone').replace('{{ID}}', id);
        return send(there ? 200 : 404, 'text/html; charset=utf-8', html, { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'" + (process.versions.webcontainer ? '' : "; frame-ancestors 'none'") });
      }
      return send(404, 'text/plain', 'There is nothing here.');
    }
    const m = /^\/api\/([\w-]+)\/([\w-]+)$/.exec(at);
    if (req.method !== 'POST' || !m) return send(req.method === 'POST' ? 404 : 405, 'text/plain', 'There is nothing here.');
    const word = Buffer.from(String(req.headers['x-canon-secret'] || '')), own = Buffer.from(this.secret);
    if (word.length !== own.length || !crypto.timingSafeEqual(word, own)) return json(403, { error: 'This window belongs to an app that was closed or started again. Open the address that `canon` prints now.', more: { old: true } });
    let body = ''; req.setEncoding('utf8');
    for await (const d of req) { body += d; if (body.length > 8e6) return json(413, { error: 'That is too long.' }); }
    try {
      let args; try { args = JSON.parse(body || '{}'); } catch { throw new Problem('That isn’t JSON.'); }
      if (this.closing) throw new Problem('The app is being closed.');
      if (m[1] === 'app') { if (!Object.hasOwn(APPWIDE, m[2])) throw new Problem('There is no such thing to do.'); return json(200, await APPWIDE[m[2]].call(this, args) ?? {}); }
      let project = this.projectOf(m[1]);
      if (!project) { const f = [...this.map.values()].find(e => e.project.id === m[1]); project = f?.project; }
      if (!project) throw new Problem('This project isn’t on the list any more. Open it again.');
      json(200, await this.ask(project, m[2], args) ?? {});
    } catch (e) { if (!e.known) console.error(e); json(e.conflict || e.again ? 409 : 400, { error: e.known ? e.message : wrong(e), more: e.known ? { ...e, known: undefined } : undefined }); }
  }
  projectOf(id) {
    const e = this.map.get(id); if (e) return e.closed ? null : e.project;
    const x = listed().find(x => new Project(x).id === id); if (!x) return null;
    return this.entry(new Project(x)).project;
  }
}
export function wrong(e) {
  if (e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'EROFS') return `This computer doesn't allow it: ${e.path || e.message}. Look at who may write there.`;
  if (e.code === 'ENOSPC') return 'The disk is full. Nothing was put in place. Make room, and try again.';
  return `Something went wrong in the app: ${e.message}. Try again. If it stays like this, start the app again.`;
}

// --- the list of projects
export function listed() { const l = get('projects', []); return l.some(x => x.address === CANON) ? l.filter(x => !x.gone) : [...l, { address: CANON }]; }
export const remember = p => change('projects', [], l => {
  const same = x => (p.looking ? x.address === p.address : x.folder === p.folder), i = l.findIndex(same), old = i >= 0 ? l.splice(i, 1)[0] : {};
  l.unshift(p.looking ? { address: p.address, branch: p.branch ?? old.branch } : { folder: p.folder });
});
export function forget(name) {
  const ps = listed().map(x => ({ x, p: new Project(x) })), low = String(name).toLowerCase();
  const m = ps.filter(({ p }) => p.id === name || p.folder === name || p.address === name); const by = m.length ? m : ps.filter(({ p }) => p.name.toLowerCase() === low || (p.address === CANON && low === 'canon'));
  if (!by.length) throw new Problem(`There is no project called ${name} on the list.`);
  if (by.length > 1) throw new Problem(`There are ${by.length} called ${name}. Name one of these: ${by.map(({ p }) => p.folder || p.address).join(', ')}.`);
  const { p } = by[0];
  change('projects', [], l => { const i = l.findIndex(x => (p.looking ? x.address === p.address : x.folder === p.folder)); if (i >= 0) l.splice(i, 1); if (p.address === CANON) l.push({ address: CANON, gone: true }); });
  return { forgot: p.name, id: p.id };
}
export function projectFrom(what, { branch, cwd = process.cwd() } = {}) {
  const s = String(what || '').trim(), folder = path.resolve(cwd, s.replace(/^~(?=\/|$)/, os.homedir()));
  if (!s) throw new Problem('Name a folder, or the address of a repository.');
  if (fs.existsSync(folder)) { if (!fs.statSync(folder).isDirectory()) throw new Problem(`${s} is a file. Name the folder that it is in.`); return new Project({ folder }); }
  const a = git.address(s);
  if (a) { const known = get('projects', []).find(x => x.address === a); return new Project({ address: a, branch: branch ?? known?.branch }); }
  if (git.looksLikeAddress(s)) throw new Problem('Only addresses that start with https:// or git@ can be opened.');
  throw new Problem(`There is no folder ${s} here. Check how it is written. A repository is named by its address, or as NAME/PROJECT.`);
}
export async function allProjects() {
  return Promise.all(listed().map(async x => {
    const p = new Project(x), e = { id: p.id, name: p.name, place: p.folder || p.address, kind: p.kind };
    try {
      if (p.folder && !fs.existsSync(p.folder)) return { ...e, how: 'the folder isn’t there', changed: null };
      const f = await p.facts(); besides(f); e.how = inShort(p, f);
      if (p.looking) e.changed = p.shipped ? null : (await p.changes({ limit: 1 })).list[0]?.when ?? null;
      else { let t = 0; for (const q of f.pages.keys()) try { t = Math.max(t, fs.statSync(path.join(p.folder, f.base, q)).mtimeMs); } catch { /* gone */ } e.changed = t ? new Date(t).toISOString() : null; }
    } catch (x) { e.how = x.message.split('\n')[0]; e.changed = null; }
    return e;
  }));
}
export function inShort(p, f) {
  if (f.missing) return 'not fetched yet'; if (f.problem) return 'something is wrong with its files'; if (!f.pages.size) return 'no description yet'; if (!f.first) return 'its first page isn’t chosen yet';
  if (p.shipped) return 'the pages that came with the app'; if (f.unknown) return 'not known what was built';
  const own = f.parts.filter(q => !q.together), n = k => f.parts.reduce((s, q) => s + q[k], 0), built = own.filter(q => q.built).length;
  if (!built) return 'not built yet';
  if (own.every(q => q.state === 'done') && f.parts.every(q => q.state === 'done')) return 'everything is true';
  return [own.length > 1 && built < own.length && `${built} of ${own.length} parts built`, own.some(q => q.state === 'changed') && 'changed since it was built', n('not_true') && `${T.count(n('not_true'), 'line')} not true`, n('cannot_tell') && `${T.count(n('cannot_tell'), 'line')} to look at`, n('untried') && `${T.count(n('untried'), 'line')} not tried`].filter(Boolean).slice(0, 3).join(', ') || 'built';
}

const APPWIDE = {
  async projects() { return { projects: (await allProjects()).map(x => ({ ...x, open: !!this.map.get(x.id) && !this.map.get(x.id).closed, busy: this.map.get(x.id)?.engine?.live().length || 0 })) }; },
  forget({ id }) { return forget(id); },
  async open({ what, branch }) { const p = projectFrom(what, { branch }); remember(p); const e = this.entry(p); e.closed = false; if (p.looking && branch) e.project.branch = branch; this.own(e).catch(() => {}); return { id: p.id }; },
  async close({ id }) { const e = this.map.get(id); if (e) { e.closed = true; await this.release(e); this.map.delete(id); } return {}; },
  browse({ folder }) {
    const d = real(folder ? path.resolve(folder.replace(/^~(?=\/|$)/, os.homedir())) : os.homedir());
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { throw new Problem(`${d} can't be looked into.`); }
    return { folder: d, up: path.dirname(d) === d ? null : path.dirname(d), folders: es.filter(e => !e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && fs.statSync(path.join(d, e.name), { throwIfNoEntry: false })?.isDirectory()))).map(e => ({ name: e.name, path: path.join(d, e.name), described: fs.existsSync(path.join(d, e.name, 'canon')) })).sort((a, b) => a.name.localeCompare(b.name)) };
  },
  example: () => ({ text: fs.readFileSync(path.join(APP, 'pages/examples/bakery.md'), 'utf8') }),
  makeFolder({ folder, name }) { if (!/^[^/\\\0]+$/.test(name || '') || /^\.+$/.test(name)) throw new Problem('That can’t be the name of a folder.'); const p = path.join(real(folder), name); if (fs.existsSync(p)) throw new Problem(`${name} is there already.`); fs.mkdirSync(p); return { folder: p }; },
};
const ACTIONS = {
  async view(p, { mark }, e) {
    this.fetchSometimes(p);
    const f = await p.facts(); if (this.window) p.look(f);
    const live = await liveJobs(p, f), opened = await this.ask(p, 'opened').catch(() => ({})), t = this.tried.get(p.id);
    // An app that has gone in the middle of something is cleared up after.
    if (live.length && !e.engine && !await ownerOf(p)) this.own(e, true).catch(() => {});
    const m = hash([p.mark(), p.branch, live.map(j => j.number + j.state).join(), JSON.stringify(opened), t?.failed, new Date().toDateString()].join('|')), out = { mark: m, live, opened, fetching: !!t?.going, now: new Date().toISOString() };
    if (m !== mark) { out.view = await view(p); out.view.open_here = true; if (e.found?.length) { out.view.found = e.found.map(j => ({ number: j.number, kind: j.kind, part: j.part, why: j.why })); } }
    return out;
  },
  changes: (p, { since }) => p.changes({ since: since ? new Date(since) : undefined }),
  message(p, { number }) { const d = path.join(p.state, 'builds', String(Number(number))), r = n => { try { return fs.readFileSync(path.join(d, n), 'utf8'); } catch { return null; } }; return { message: r('message.md'), answer: r('answer.md'), notes: r('notes.md') }; },
  save: (p, a) => pages.savePage(p, a),
  first: (p, { page }) => pages.chooseFirst(p, page),
  async new(p, { sentence }) { const r = await pages.newDescription(p, sentence); remember(p); this.own(this.entry(p)).catch(() => {}); return r; },
  async seen(p) { p.look(await p.facts(), true); return {}; },
  found(p, a, e) { e.found = []; return {}; },
  keep: (p, a) => packs.keep(p, a), copypack: (p, { name }) => packs.copyPack(p, name), lookpack: (p, a) => packs.lookAt(a), takepack: (p, a) => packs.take(p, a), updatepack: (p, a) => packs.update(p, a), usedpack: async (p, { name }) => ({ used: await packs.usedElsewhere(p, name) }),
  async fetch(p) { await this.fetchNow(p); return {}; },
  async branch(p, { branch }) { p.branch = branch; remember(p); return {}; },
  async wait(p, { jobs }) { return { jobs: jobs.map(n => readJson(path.join(p.state, 'builds', String(Number(n)), 'job.json'))) }; },
};
