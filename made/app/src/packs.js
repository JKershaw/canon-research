// The shelf of packs: what is on it, and how one gets into a project.
import fs from 'node:fs';
import path from 'node:path';
import * as T from '../ui/text.js';
import { CANON, HOME, SHIPPED, Problem, get, hash, homeDir, readJson, real, writeJson, writeSafely } from './home.js';
import { Project, packsOn, shipped, slug } from './project.js';
import { saveConfig, savePage, pageHash } from './pages.js';
import * as git from './git.js';

let list;
const saidOf = () => list ??= Object.fromEntries([...fs.readFileSync(path.join(SHIPPED, 'packs.md'), 'utf8').matchAll(/^- \[[^\]]+\]\(packs\/([\w-]+)\.md\): (.+)$/gm)].map(m => [m[1], m[2]]));
export const aboutPack = p => (p.from === 'canon' && saidOf()[p.name]) || T.plain(T.openingOf(p.text)).split('\n').join(' ');

export function writeShelf(f, folder, project) {
  let t = '# Packs\n\nEvery pack there is, and when somebody would want it.\n\n';
  for (const p of [...f.shelf.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    writeSafely(path.join(folder, 'shelf', p.name === 'packs' ? 'packs-pack.md' : p.name + '.md'), p.text);
    t += `- [${T.titleOf(p.text, p.name)}](${p.name === 'packs' ? 'packs-pack' : p.name}.md): ${aboutPack(p)}\n`;
    const code = p.from === 'canon' ? path.join(SHIPPED, 'packs', p.name) : p.from === 'elsewhere' ? path.join(HOME, 'shelf', p.name) : !project.looking && path.join(project.folder, f.base, 'packs', p.name);
    if (code && fs.existsSync(code)) fs.cpSync(code, path.join(folder, 'shelf', p.name), { recursive: true, filter: s => !fs.lstatSync(s).isSymbolicLink() });
  }
  writeSafely(path.join(folder, 'shelf', 'packs.md'), t);
}

const base = p => { try { return readJson(path.join(p.state, 'packs.json'), {}); } catch { return {}; } };
const keepBase = (p, name, text) => { const b = base(p); b[name] = { text }; writeJson(path.join(p.state, 'packs.json'), b); };

// The pages of the project that a pack came from, if they can be read without the internet.
async function elsewhere(address, { fetch } = {}) {
  if (address === CANON || address === CANON + '.git') return name => shipped().get(name);
  const a = git.address(address), folder = address.startsWith('~') ? path.join(process.env.HOME || '', address.slice(1)) : address;
  if (fs.existsSync(folder)) {
    const p = new Project({ folder }), f = await p.facts();
    return name => f.pages.get(`packs/${name}.md`) ?? read(path.join(folder, 'packs', name + '.md')) ?? read(path.join(folder, name + '.md'));
  }
  if (!a) throw new Problem(`${git.hidePasswords(address)} is neither a folder here nor an address that starts with https:// or git@.`);
  if (fetch) await git.fetchRepo(a); else if (!git.fetched(a)?.when) return null;
  const f = await new Project({ address: a }).facts();
  return name => f.pages.get(`packs/${name}.md`);
}
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return undefined; } };

export async function shelfOf(project, f) {
  const out = [], origins = f.config.packs && typeof f.config.packs === 'object' ? f.config.packs : {}, b = project.looking ? {} : base(project);
  for (const p of [...f.shelf.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const e = { name: p.name, title: T.titleOf(p.text, p.name), about: aboutPack(p), from: p.from, text: p.text, leads: f.first ? packsOn(p.text, `packs/${p.name}.md`, f.shelf).use.filter(n => f.shelf.has(n)) : [] };
    e.used_by = f.first ? [...f.pages].filter(([q, t]) => !q.startsWith('packs/') && packsOn(t, q, f.shelf).use.includes(p.name)).map(([q]) => q) : [];
    e.parts = f.parts.filter(q => !q.together && (q.use?.packs || []).some(x => x.name === p.name)).map(q => q.name);
    if (p.from === 'project' && !project.looking) {
      const address = typeof origins[p.name] === 'string' ? origins[p.name] : null;
      if (address) {
        e.origin = git.hidePasswords(address);
        let theirs; try { theirs = (await elsewhere(address))?.(p.name); } catch { /* not to be had now */ }
        const was = b[p.name]?.text;
        if (theirs != null && T.normal(theirs) !== T.normal(p.text) && T.normal(theirs) !== T.normal(was ?? '')) { e.newer = { lines: T.changesBetween(p.text, theirs), mine: was == null || T.normal(was) !== T.normal(p.text) }; }
        e.mine = was != null && T.normal(was) !== T.normal(p.text);
      }
    }
    out.push(e);
  }
  return out;
}
// Which pages of the other projects on the list use a pack.
export async function usedElsewhere(project, name) {
  const out = [];
  for (const x of get('projects', [])) {
    const p = new Project(x); if (p.id === project.id) continue;
    try { const f = await p.facts(); for (const [q, t] of f.pages) if (!q.startsWith('packs/') && f.first && packsOn(t, q, f.shelf).use.includes(name)) out.push({ project: p.name, id: p.id, page: q }); } catch { /* it is gone */ }
  }
  return out;
}

async function put(project, f, name, text, address, force) {
  const file = `packs/${name}.md`, there = f.pages.get(file);
  if (there != null && !force) return false;
  await savePage(project, { page: file, text, base: pageHash(there ?? null) });
  saveConfig(project, c => { c.packs = { ...(c.packs || {}), [name]: address }; });
  keepBase(project, name, T.normal(text).replace(/\n*$/, '\n'));
  return true;
}
const mine = project => { if (project.looking) throw new Problem('This project is only for looking. Nothing in it can be changed.'); };
const known = (f, name) => { const p = f.shelf.get(name) || [...f.shelf.values()].find(p => T.titleOf(p.text).toLowerCase() === String(name).toLowerCase()) || f.shelf.get(slug(name)); if (!p) throw new Problem(`There is no pack called ${name}. There are: ${[...f.shelf.keys()].sort().join(', ')}.`); return p; };
const originOf = p => (p.from === 'canon' ? CANON : readJson(path.join(HOME, 'shelf', 'from.json'), {})[p.name] || CANON);

export async function copyPack(project, name) {
  mine(project); const f = await project.facts(), p = known(f, name), done = [];
  for (const n of project.leads(f, [p.name])) { const q = f.shelf.get(n); if (q && q.from !== 'project' && await put(project, f, n, q.text, originOf(q))) { bring(project, f, q); done.push(n); } }
  return { copied: done };
}
function bring(project, f, p) { const code = path.join(p.from === 'canon' ? path.join(SHIPPED, 'packs') : path.join(HOME, 'shelf'), p.name); if (fs.existsSync(code)) fs.cpSync(code, path.join(project.folder, f.base, 'packs', p.name), { recursive: true }); }

// Rewrites the "Made with" and "Made without" lines of a page.
function rename(text, page, f, change) {
  const L = T.normal(text).replace(/\n*$/, '').split('\n'), at = re => L.findIndex(l => re.test(l) && T.onlyPacks(l));
  const lists = { with: [], without: [] };
  const w = at(/^Made with\s/i), o = at(/^Made without\s/i);
  const names = packsOn((w >= 0 ? L[w] : '') + '\n\n' + (o >= 0 ? L[o] : ''), page, f.shelf);
  lists.with = [...new Set(names.use)]; lists.without = [...new Set(names.without)];
  change(lists);
  const title = n => { const p = f.shelf.get(n); return p ? T.titleOf(p.text, n) : n; };
  const made = lists.with.length ? `Made with ${T.listed(lists.with.map(n => `[${title(n)}](${T.relative(page, `packs/${n}.md`)})`))}.` : null;
  const not = lists.without.length ? `Made without ${T.listed(lists.without.map(n => (slug(title(n)) === n ? title(n) : n)))}.` : null;
  const set = (i, line) => { if (i >= 0) L[i] = line; else if (line != null) L.push('', line); };
  if (w >= 0 || made) set(w, made); if (o >= 0 || not) set(o, not);
  return L.filter(l => l != null).join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');
}
export async function keep(project, { name, part, not }) {
  mine(project);
  let f = await project.facts(); if (!f.first) throw new Problem('There is no description here yet.');
  const p = known(f, name), q = f.parts.find(x => x.name === part || x.page === part || x.page === part + '.md');
  if (!q) throw new Problem(`There is no part called ${part}. The parts are: ${f.parts.map(x => x.name).join(', ')}.`);
  if (!not) await copyPack(project, p.name);
  f = await project.facts(); const was = f.pages.get(q.page);
  const text = rename(was, q.page, f, l => { l.with = l.with.filter(n => n !== p.name); l.without = l.without.filter(n => n !== p.name); (not ? l.without : l.with).push(p.name); });
  await savePage(project, { page: q.page, text, base: pageHash(was) });
  return { page: q.page, pack: p.name };
}

export async function lookAt({ name, address }) {
  const find = await elsewhere(address, { fetch: true }), out = [];
  const go = n => { if (out.some(x => x.name === n)) return; const t = find(n); if (t == null) { if (!out.length) throw new Problem(`There is no pack called ${n} in ${git.hidePasswords(address)}. It would be \`canon/packs/${n}.md\` there.`); return; } out.push({ name: n, text: t }); packsOn(t, `packs/${n}.md`, new Map()).use.forEach(go); };
  if (!/^[\w][\w.-]*$/.test(name || '')) throw new Problem('Name the pack, as its file is called without .md.');
  go(name); return { packs: out, mark: hash(JSON.stringify(out)), address: git.address(address) && !fs.existsSync(address) ? git.address(address) : address };
}
export async function take(project, { name, address, mark }) {
  mine(project); const l = await lookAt({ name, address });
  if (mark && mark !== l.mark) throw new Problem('The pack has changed since it was shown. Look at it again.');
  const f = await project.facts(), from = fs.existsSync(address) ? real(address) : l.address;
  const old = l.packs[0] && f.pages.get(`packs/${name}.md`);
  if (old != null && T.normal(old) !== T.normal(l.packs[0].text)) throw new Problem(`There is another pack called ${name} in this project already. Rename or remove \`${f.base}/packs/${name}.md\` first.`);
  homeDir('shelf'); const list = readJson(path.join(HOME, 'shelf', 'from.json'), {}), copied = [];
  for (const p of l.packs) { if (await put(project, f, p.name, p.text, from)) copied.push(p.name); writeSafely(path.join(HOME, 'shelf', p.name + '.md'), p.text, 0o600); list[p.name] = from; }
  writeJson(path.join(HOME, 'shelf', 'from.json'), list, 0o600);
  return { copied, address: from };
}
export async function update(project, { name }) {
  mine(project);
  const f = await project.facts(), origins = f.config.packs || {}, names = name ? [known(f, name).name] : Object.keys(origins).filter(n => f.pages.has(`packs/${n}.md`)), out = { updated: [], same: [], yours: [], failed: [] }, b = base(project);
  for (const n of names) {
    if (typeof origins[n] !== 'string') { if (name) throw new Problem(`It isn't written down where ${n} came from, so there is nothing to compare it with.`); continue; }
    let theirs; try { theirs = (await elsewhere(origins[n], { fetch: true }))(n); } catch (e) { out.failed.push({ name: n, why: e.message }); continue; }
    const here = f.pages.get(`packs/${n}.md`);
    if (theirs == null) out.failed.push({ name: n, why: 'It isn’t there any more, where it came from.' });
    else if (T.normal(theirs) === T.normal(here)) { out.same.push(n); if (!b[n]) keepBase(project, n, here); }
    else if (b[n] && T.normal(b[n].text) === T.normal(here)) { const lines = T.changesBetween(here, theirs); await put(project, f, n, theirs, origins[n], true); out.updated.push({ name: n, lines }); }
    else if (b[n] && T.normal(b[n].text) === T.normal(theirs)) out.same.push(n);
    else out.yours.push({ name: n, lines: T.changesBetween(here, theirs) });
  }
  return out;
}
