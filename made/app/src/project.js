// A project: its pages, its parts, and how far each is true. Everything is read from its files each time they change.
import fs from 'node:fs';
import path from 'node:path';
import * as T from '../ui/text.js';
import { APP, CANON, HOME, SHIPPED, Problem, change, get, hash, homeDir, readJson, real, realDeep, within, workerHere, writeJson, alive } from './home.js';
import { FolderSource, GitSource } from './source.js';
import * as git from './git.js';

const posix = path.posix;
export const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const goodPath = p => typeof p === 'string' && p !== '' && !p.startsWith('/') && !/[\\\0]/.test(p) && !/^[a-z]:/i.test(p) && p.split('/').every(s => s && s !== '.' && s !== '..');
export const goodPage = p => goodPath(p) && p.endsWith('.md') && !p.split('/').some(s => s.startsWith('.'));

// Canon's own packs, which come with the app.
let own;
export function shipped() {
  if (!own) { own = new Map(); for (const f of fs.readdirSync(path.join(SHIPPED, 'packs'))) if (f.endsWith('.md')) own.set(f.slice(0, -3), fs.readFileSync(path.join(SHIPPED, 'packs', f), 'utf8')); }
  return own;
}
export function personShelf() {
  const d = path.join(HOME, 'shelf'), m = new Map();
  try { for (const f of fs.readdirSync(d)) if (f.endsWith('.md')) m.set(f.slice(0, -3), fs.readFileSync(path.join(d, f), 'utf8')); } catch { /* none yet */ }
  return m;
}

class ShippedSource extends FolderSource {
  constructor() { super(APP); }
  async walk(dir, o) { return dir === 'canon' ? (await super.walk('pages', o)).map(p => 'canon' + p.slice(5)) : []; }
  read(p) { return p.startsWith('canon/') ? super.read('pages' + p.slice(5)) : null; }
  mark() { return 'shipped'; }
}

export function packsOn(text, page, shelf) {
  const use = [], without = [];
  for (const b of T.pieces(T.blocks(text))) {
    if (!b.text || b.type === 'heading' || b.type === 'code' || !T.onlyPacks(b.text)) continue;
    const not = /^Made without\s/i.test(b.text);
    const names = T.linksIn(b.text).map(l => T.resolve(page, l.href)).filter(p => p && T.isPackPath(p)).map(p => posix.basename(p, '.md'));
    for (const w of b.text.replace(/!?\[[^\]]*\]\([^)]*\)/g, ',').replace(/^Made with(out)?\b/i, '').split(/,|\band\b|\.|;/)) { const s = slug(w); if (s && (shelf.has(s) || not)) names.push(s); }
    (not ? without : use).push(...names);
  }
  return { use, without };
}
const withoutPackLines = text => T.normal(text).split('\n').map(l => l.trimEnd()).filter(l => l && !T.onlyPacks(l)).join('\n');

export class Project {
  constructor({ folder, address, branch }) {
    if (address) {
      this.kind = 'repo'; this.address = address; this.branch = branch; this.id = git.repoId(address);
      this.state = path.join(HOME, 'repos', this.id, 'state');
      this.name = address === CANON ? 'Canon' : address.split(/[/:]/).slice(-1)[0];
    } else {
      this.kind = 'folder'; this.folder = real(folder); this.name = path.basename(this.folder) || this.folder;
      this.id = (slug(this.name) || 'project') + '-' + hash(this.folder, 6);
      this.state = path.join(this.folder, '.canon');
    }
  }
  get looking() { return this.kind === 'repo'; }
  get shipped() { return this.looking && this.address === CANON && !git.fetched(CANON)?.when; }
  source() {
    if (!this.looking) return this.src ??= new FolderSource(this.folder);
    if (this.shipped) return this.shippedSrc ??= new ShippedSource();
    if (this.src?.wanted !== this.branch) this.src = null;
    return this.src ??= new GitSource(this.address, this.branch);
  }
  mark() {
    let s = this.source().mark([['canon', 9], ['.canon', 0], ['.canon/builds', 1], [this.madeDir || 'made', 1]]);
    if (this.looking) s += new FolderSource(path.dirname(this.state)).mark([['state', 3]]);
    for (const f of ['seen/' + this.id + '.json', 'first.json', 'shelf', 'chosen.json']) try { const t = fs.statSync(path.join(HOME, f)); s += t.mtimeMs + ':' + t.ino + ';'; } catch { s += '-'; }
    if (!this.looking) try { s += fs.readdirSync(this.folder).join(); } catch { s += 'gone'; }
    return hash(s);
  }
  async facts() {
    const m = this.mark();
    if (this.cached?.mark !== m) this.cached = { mark: m, facts: await this.read() };
    return this.cached.facts;
  }

  async read() {
    const src = this.source();
    if (this.looking && !this.shipped && !git.fetched(this.address)?.when) return { missing: true, pages: new Map(), parts: [], jobs: [], answers: {}, shelf: shipped(), config: {} };
    const f = { config: {}, pages: new Map(), parts: [], jobs: [], answers: {}, problem: null };
    const raw = (await src.readAll(['canon/canon.json'])).get('canon/canon.json');
    if (raw != null) {
      try { f.config = JSON.parse(raw); if (!f.config || typeof f.config !== 'object' || Array.isArray(f.config)) throw 0; } catch { f.config = {}; f.problem = '`canon/canon.json` is damaged: it isn’t a JSON object. It was left alone. Mend it with any editor.'; }
    } else if (this.address === CANON) f.config = this.shipped ? { first: 'canon.md' } : { first: 'canon.md', pages: 'tree' };
    const c = f.config, bad = w => { f.problem ??= '`canon/canon.json`: ' + w; };
    let sub = c.pages;
    if (sub != null && !goodPath(String(sub).replace(/\/+$/, ''))) { bad('`pages` has to be a folder inside `canon/`.'); sub = null; }
    f.base = 'canon' + (sub ? '/' + String(sub).replace(/\/+$/, '') : '');
    const all = (await src.walk(f.base)).filter(p => goodPage(p.slice(f.base.length + 1)));
    for (const [p, t] of await src.readAll(all)) f.pages.set(p.slice(f.base.length + 1), t);

    // Which page is about the whole.
    const top = [...f.pages.keys()].filter(p => !p.includes('/'));
    const chosen = c.first || get('first', {})[this.id];
    if (c.first && !f.pages.has(c.first) && f.pages.size) bad(`\`first\` is \`${c.first}\`, and there is no such page.`);
    if (chosen && f.pages.has(chosen)) f.first = chosen;
    else {
      const own = top.filter(p => [...f.pages.keys()].some(q => q.startsWith(p.slice(0, -3) + '/')));
      f.first = own.length === 1 ? own[0] : top.length === 1 ? top[0] : undefined;
      if (!f.first && f.pages.size) f.choose = (own.length ? [...own, ...top.filter(p => !own.includes(p))] : top.length ? top : [...f.pages.keys()].filter(p => !p.startsWith('packs/')));
    }
    f.shelf = new Map([...shipped()].map(([n, text]) => [n, { name: n, text, from: 'canon' }]));
    for (const [n, text] of personShelf()) if (!f.shelf.has(n)) f.shelf.set(n, { name: n, text, from: 'elsewhere' });
    for (const [p, text] of f.pages) if (/^packs\/[^/]+\.md$/.test(p)) f.shelf.set(p.slice(6, -3), { name: p.slice(6, -3), text, from: 'project' });
    this.settings(f, bad);
    if (f.first) { this.grow(f); this.divide(f, bad); }
    await this.remembered(f, src);
    for (const p of f.parts) this.judge(f, p);
    return f;
  }

  settings(f, bad) {
    const c = f.config, clean = s => String(s).replace(/^\.\//, '').replace(/\/+$/, '');
    const inside = (v, what) => {
      const p = clean(v);
      const real_ = this.folder && realDeep(path.join(this.folder, p));
      if (!goodPath(p) || ['canon', '.canon', '.git'].includes(p.split('/')[0].toLowerCase()) || (this.folder && (real_ === this.folder || !within(this.folder, real_) || ['canon', '.canon', '.git'].some(d => within(path.join(this.folder, d), real_))))) {
        bad(`${what} is \`${v}\`. It has to be a folder inside this one, and not in \`canon/\`, \`.canon/\` or \`.git/\`.`); return null;
      }
      return p;
    };
    f.made = inside(c.made ?? 'made', '`made`') || 'made'; this.madeDir = f.made;
    f.data = inside(c.data ?? 'data', '`data`') || 'data';
    if (within(f.made, f.data)) bad('`data` can’t be inside the folder for what was built, because that is thrown away.');
    if (within(f.data, f.made)) bad('The folder for what was built can’t be inside `data`.');
    const l = c.limits || {}, n = (v, d) => (typeof v === 'number' && v > 0 && isFinite(v) ? v : d);
    f.limits = { dollars: n(l.dollars, 10), minutes: n(l.minutes, 45), at_once: Math.max(1, Math.floor(n(l.at_once, 3))) };
    f.meet = c.meet;
    if (f.meet && !f.pages.has(f.meet)) { bad(`\`meet\` is \`${f.meet}\`, and there is no such page.`); f.meet = undefined; }
    f.inside = inside;
  }

  // Which page belongs to which.
  grow(f) {
    const parent = new Map(), order = new Map(), kids = new Map([...f.pages.keys()].map(p => [p, []]));
    const owner = p => { const s = p.split('/'); while (s.length > 1) { s.pop(); const q = s.join('/') + '.md'; if (f.pages.has(q)) return q; } return null; };
    f.links = new Map([...f.pages].map(([p, t]) => [p, [...new Set(T.linksIn(t).map(l => T.resolve(p, l.href)).filter(Boolean))]]));
    for (const p of f.pages.keys()) { const o = owner(p); if (o && p !== f.first) parent.set(p, o); }
    const seen = new Set([f.first]), queue = [f.first]; let n = 0;
    const loops = (p, to) => { for (let q = to; q; q = parent.get(q)) if (q === p) return true; return false; };
    while (queue.length) {
      const p = queue.shift(); order.set(p, n++);
      for (const q of [...f.links.get(p), ...[...parent].filter(([, o]) => o === p).map(([k]) => k)]) {
        if (!f.pages.has(q) || seen.has(q)) continue;
        seen.add(q); queue.push(q);
        if (!parent.has(q)) parent.set(q, loops(q, p) ? f.first : p);
      }
    }
    for (const p of f.pages.keys()) { const seen2 = new Set([p]); for (let q = parent.get(p); q; q = parent.get(q)) { if (seen2.has(q)) { parent.set(p, f.first); break; } seen2.add(q); } }
    f.loose = [];
    for (const p of f.pages.keys()) { if (parent.has(p)) kids.get(parent.get(p)).push(p); else if (p !== f.first) f.loose.push(p); }
    for (const [p, k] of kids) { const at = q => { const i = f.links.get(p).indexOf(q); return i < 0 ? 1e6 : i; }; k.sort((a, b) => at(a) - at(b) || (a < b ? -1 : 1)); }
    f.parent = parent; f.kids = kids;
  }

  divide(f, bad) {
    const c = f.config, base = posix.basename(f.first, '.md');
    const isPack = p => p.startsWith('packs/');
    const list = [];
    if (Array.isArray(c.parts) && c.parts.length) {
      for (const p of c.parts) {
        const name = p?.name;
        if (typeof name !== 'string' || !/^[\w][\w .-]*$/.test(name) || name.includes('..')) { bad(`a part has the name ${JSON.stringify(name ?? null)}. A name is made of letters, numbers, spaces, dots and dashes.`); continue; }
        if (list.some(q => q.name === name)) { bad(`two parts are called \`${name}\`.`); continue; }
        if (!f.pages.has(p.page)) { bad(`the page of the part \`${name}\`, \`${p.page}\`, isn't there.`); }
        const folder = f.inside(posix.join(f.made, String(p.folder ?? name)), `the folder of the part \`${name}\``);
        if (!folder) continue;
        if (!within(f.made, folder) || folder === f.made) { bad(`the folder of the part \`${name}\` has to be inside \`${f.made}/\`.`); continue; }
        if (list.some(q => within(q.folder, folder) || within(folder, q.folder))) { bad(`the folder of the part \`${name}\` lies in that of another part.`); continue; }
        list.push({ name, page: p.page, folder });
      }
    }
    f.several = Array.isArray(c.parts) && c.parts.length > 0;
    if (!f.several) list.push({ name: base, page: f.first, folder: f.made, whole: true });
    else list.unshift({ name: list.some(q => q.name === base) ? base + '-whole' : base, page: f.first, folder: f.made, whole: true, together: true });
    f.parts = list;
    const heads = new Set(f.several ? list.map(p => p.page) : []);
    f.partOf = new Map();
    for (const part of list) {
      part.pages = [];
      if (part.together) part.pages.push(f.first, ...(f.meet && f.meet !== f.first && !list.some(p => !p.whole && p.page === f.meet) ? [f.meet] : []));
      else if (f.pages.has(part.page)) {
        const go = p => { if (part.pages.includes(p)) return; part.pages.push(p); for (const k of f.kids.get(p)) if (!isPack(k) && !heads.has(k) && !(f.several && k === f.meet)) go(k); };
        go(part.page);
        if (!f.several) { for (const l of f.loose) if (!isPack(l)) go(l); }
      }
      for (const p of part.pages) if (!f.partOf.has(p)) f.partOf.set(p, part);
      let n = 0;
      part.lines = part.pages.flatMap(page => T.linesOf(f.pages.get(page)).map(line => ({ number: ++n, page, line })));
      const named = new Set(), without = new Set(), up = [];
      for (let q = part.page; q; q = f.parent.get(q)) if (!part.pages.includes(q)) up.push(q);
      for (const p of [...part.pages, ...up]) { const r = packsOn(f.pages.get(p) || '', p, f.shelf); r.use.forEach(x => named.add(x)); r.without.forEach(x => without.add(x)); }
      without.forEach(x => named.delete(x));
      part.packs = this.leads(f, [...named]).filter(x => !without.has(x)); part.without = [...without];
      part.marks = { p: hash(part.pages.map(p => p + '\n' + withoutPackLines(f.pages.get(p))).join('\0')), m: hash([f.first, f.meet].filter(p => p && !part.pages.includes(p)).map(p => withoutPackLines(f.pages.get(p))).join('\0')) };
    }
  }
  // Those packs, with all that they lead to.
  leads(f, names) {
    const out = [];
    const go = n => { if (out.includes(n)) return; out.push(n); const p = f.shelf.get(n); if (p) packsOn(p.text, 'packs/' + n + '.md', f.shelf).use.forEach(go); };
    names.forEach(go); return out;
  }
  packMark(f, names) { return hash([...names].sort().map(n => n + '\n' + withoutPackLines(f.shelf.get(n)?.text ?? '')).join('\0')); }
  // `page` in job.json: marks of the part's own pages, of the first page and the one about how the parts meet, and of the packs.
  pageMark(f, part, names) { return `pages:${part.marks.p} whole:${part.marks.m} packs:${this.packMark(f, names)}`; }

  async remembered(f, src) {
    const js = (await src.walk('.canon/builds')).filter(p => /^\.canon\/builds\/\d+\/(job\.json|notes\.md|tried\.json)$/.test(p));
    f.known = js.length > 0;
    const texts = await src.readAll([...js, '.canon/answers.json']);
    const add = (n, t) => { try { const j = JSON.parse(t); if (j && typeof j === 'object') f.jobs.push({ ...j, number: n }); } catch { f.problem ??= `\`.canon/builds/${n}/job.json\` is damaged. It was left alone.`; } };
    for (const [p, t] of texts) if (p.endsWith('job.json')) add(+p.split('/')[2], t);
    f.notesOf = n => texts.get(`.canon/builds/${n}/notes.md`);
    f.triedOf = n => { try { return JSON.parse(texts.get(`.canon/builds/${n}/tried.json`)); } catch { return null; } };
    if (this.looking) try { for (const n of fs.readdirSync(path.join(this.state, 'builds'))) { const j = readJson(path.join(this.state, 'builds', n, 'job.json')); if (j) f.own = [...(f.own || []), { ...j, number: +n, here: true }]; } } catch { /* none yet */ }
    f.jobs.sort((a, b) => a.number - b.number);
    const a = texts.get('.canon/answers.json');
    if (a != null) try { f.answers = JSON.parse(a); if (!f.answers || typeof f.answers !== 'object') throw 0; } catch { f.answers = {}; f.problem ??= '`.canon/answers.json` is damaged. It was left alone, so no answers can be shown or kept. Mend it, or move it away to start afresh.'; f.answersDamaged = true; }
    if (!this.looking) { f.madeThere = fs.existsSync(path.join(this.folder, f.made)) && fs.readdirSync(path.join(this.folder, f.made)).length > 0; }
    f.unknown = !f.known && (this.looking || (f.madeThere && !fs.existsSync(this.state)));
  }

  judge(f, part) {
    const jobs = f.jobs.filter(j => j.part === part.name);
    part.jobs = jobs;
    const inUse = p => f.jobs.filter(j => j.part === p.name && j.kind === 'build' && j.in_use).at(-1);
    let use = inUse(part), counts;
    if (part.together) {
      const now = Object.fromEntries(f.parts.filter(p => !p.whole).map(p => [p.name, inUse(p)?.number ?? null]));
      const got = Object.values(now).filter(n => n != null);
      part.now = now; part.built = got.length > 0; part.allBuilt = got.length === Object.keys(now).length;
      part.build = got.length ? Math.max(...got) : null;
      counts = a => { const t = f.triedOf(a.check); return t ? Object.keys(now).every(k => (t[k] ?? null) === now[k]) : a.build === part.build; };
    } else { part.use = use; part.built = part.allBuilt = !!use; part.build = use?.number ?? null; counts = a => a.build === part.build; }
    const known = Array.isArray(f.answers[part.name]) ? f.answers[part.name] : [];
    const byLine = new Map();
    for (const a of known) if (a && typeof a === 'object') { const k = a.page + '\0' + a.line; byLine.set(k, [...(byLine.get(k) || []), a]); }
    for (const l of part.lines) {
      const as = byLine.get(l.page + '\0' + l.line) || [];
      const a = part.built ? as.filter(counts).at(-1) : undefined;
      if (a) Object.assign(l, { answer: a.answer ?? null, saw: a.saw, build: a.build, check: a.check, ...(a.accepted ? { accepted: a.accepted } : {}) });
      else if (as.length) { const w = as.at(-1); l.was = { answer: w.answer ?? null, saw: w.saw, build: w.build, ...(w.accepted ? { accepted: w.accepted } : {}) }; }
    }
    const L = part.lines, n = t => L.filter(t).length;
    part.accepted = n(l => l.accepted); part.true = n(l => !l.accepted && l.answer === true); part.not_true = n(l => !l.accepted && l.answer === false);
    part.cannot_tell = n(l => !l.accepted && l.answer === null); part.untried = n(l => l.answer === undefined);
    const paid = jobs.filter(j => j.worker != null && j.started), some = paid.filter(j => typeof j.cost === 'number');
    part.cost = some.length ? some.reduce((s, j) => s + j.cost, 0) : paid.some(j => j.ended) ? null : 0;
    const say = (state, why) => { part.state = state; part.why = why; };
    const m = use && /^pages:(\w+) whole:(\w+) packs:(\w+)$/.exec(use.page || '');
    if (f.unknown) return say('unknown', 'Nobody has written down what was built here, or what is true.');
    if (!part.built) return say('never_built', part.together ? 'None of its parts has been built.' : 'It was never built.');
    if (m) {
      const was = (use.packs || []).map(p => p.name), chosen = new Set((use.packs || []).filter(p => p.chosen).map(p => p.name));
      const come = part.packs.filter(p => !was.includes(p)), gone = was.filter(p => part.without.includes(p) || (!chosen.has(p) && !part.packs.includes(p)));
      part.ownChanged = m[1] !== part.marks.p; part.changedLines = part.ownChanged ? this.sinceBuilt(f, part, use) : 0;
      if (part.ownChanged) return say('changed', part.changedLines ? `${T.cap(T.count(part.changedLines, 'line'))} changed since it was built.` : 'Its pages have changed since it was built.');
      if (come.length || gone.length) return say('changed', [come.length && `${T.listed(come)} ${come.length > 1 ? 'were' : 'was'} added to its packs`, gone.length && `${T.listed(gone)} ${gone.length > 1 ? 'are' : 'is'} not to be used`].filter(Boolean).join(', and ').replace(/^./, c => c.toUpperCase()) + '.');
      if (m[3] !== this.packMark(f, was)) return say('changed', 'A pack that it was made with has changed since.');
      if (m[2] !== part.marks.m) return say('perhaps_changed', 'The page about the whole, or the one about how the parts meet, has changed since it was built.');
    }
    if (part.not_true) return say('not_true', `${T.cap(T.count(part.not_true, 'line'))} ${part.not_true === 1 ? 'isn’t' : 'aren’t'} true.`);
    if (part.untried) return say('not_checked', `${T.cap(T.count(part.untried, 'line'))} ${part.untried === 1 ? 'hasn’t' : 'haven’t'} been tried.`);
    if (part.cannot_tell) return say('to_look_at', `Nobody could tell about ${T.count(part.cannot_tell, 'line')}.`);
    say('done', part.accepted ? `Every line is true or accepted.` : 'Every line is true.');
  }
  // How many lines are new or different compared with the copy that the build was made from.
  sinceBuilt(f, part, job) {
    const d = path.join(this.state, 'builds', String(job.number), 'pages');
    if (this.looking || !fs.existsSync(d)) return 0;
    let n = 0; part.changedPages = [];
    for (const p of part.pages) {
      let was = ''; try { was = fs.readFileSync(path.join(d, p), 'utf8'); } catch { /* it is new */ }
      if (withoutPackLines(was) === withoutPackLines(f.pages.get(p))) continue;
      part.changedPages.push(p); const a = T.linesOf(was), b = T.linesOf(f.pages.get(p));
      const added = b.filter(l => !a.includes(l)).length, gone = a.filter(l => !b.includes(l)).length;
      n += Math.max(added, gone);
    }
    return n;
  }

  // --- what is new since last time
  seenFile() { return path.join(HOME, 'seen', this.id + '.json'); }
  seen() { return readJson(this.seenFile(), null); }
  static piecesOf(text) { return T.pieces(T.blocks(text)).map(b => hash(b.text ?? '', 10)); }
  look(f, force) {
    if (!force && (this.seen() || !f.pages.size)) return;
    homeDir('seen');
    writeJson(this.seenFile(), { at: new Date().toISOString(), pages: Object.fromEntries([...f.pages].map(([p, t]) => [p, Project.piecesOf(t)])) }, 0o600);
  }
  sawMine(page, before, after) {
    const s = this.seen(); if (!s) return;
    const had = new Set(Project.piecesOf(before || '')), old = new Set(s.pages[page] || []);
    s.pages[page] = [...new Set([...old, ...Project.piecesOf(after).filter(h => !had.has(h))])];
    writeJson(this.seenFile(), s, 0o600);
  }

  // --- what has changed, from git
  async changes({ since, limit = 100 } = {}) {
    const f = await this.facts();
    let cwd, rev, prefix = '', now = null;
    if (this.shipped) return { none: 'These are the pages that came with the app. The history is there once Canon has been fetched.', list: [] };
    if (this.looking) { const s = this.source(); if (!s.branch) return { none: 'There is nothing in this repository yet.', list: [] }; cwd = s.dir; rev = 'refs/heads/' + s.branch; }
    else { const w = await git.where(this.folder); if (w.none) return { none: w.none, list: [] }; cwd = this.folder; rev = w.head; prefix = w.prefix; now = true; }
    const k = [this.cached.mark, rev, since, limit].join();
    if (this.cachedChanges?.k === k) return this.cachedChanges.v;
    const list = [], hist = rev ? await git.history(cwd, rev, prefix, { pages: f.base, made: f.made, limit }) : [];
    if (now) {
      const was = rev ? (await git.tree(cwd, rev, prefix + f.base + '/')).filter(x => goodPage(x.path.slice(prefix.length + f.base.length + 1))) : [];
      const t = await git.blobs(cwd, was.map(x => x.id)), old = new Map(was.map(x => [x.path.slice(prefix.length + f.base.length + 1), t.get(x.id)?.toString('utf8') ?? '']));
      const pages = [...new Set([...f.pages.keys(), ...old.keys()])].map(p => this.onePage(p, old.get(p), f.pages.get(p))).filter(p => p.lines.length);
      if (pages.length) list.push({ id: 'now', when: null, what: 'Not in git yet', pages, made: false });
    }
    const ids = [...new Set(hist.flatMap(h => h.files.flatMap(x => [x.was, x.now])).filter(Boolean))], b = await git.blobs(cwd, ids);
    const get_ = id => (id ? b.get(id)?.toString('utf8') ?? '' : undefined);
    for (const h of hist) if (!since || new Date(h.when) >= since) list.push({ id: h.id, when: h.when, what: h.what, made: h.made, pages: h.files.map(x => this.onePage(x.path, get_(x.was), get_(x.now))) });
    const v = { list }; this.cachedChanges = { k, v }; return v;
  }
  onePage(page, was, now) { return { page, kind: was === undefined ? 'new' : now === undefined ? 'gone' : 'changed', lines: T.changesBetween(was, now) }; }
}

// --- who is at work for this project, and what is going on
export const buildDir = (project, n) => path.join(project.state, 'builds', String(n));
export const readRunning = p => { try { return readJson(path.join(p.state, 'running.json'), null); } catch { return null; } };
export const isHere = p => !p.looking && workerHere(p.folder) || (p.looking && !!process.env.CANON_WORKER);
export { alive };
