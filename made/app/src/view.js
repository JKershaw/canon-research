// What the window shows, as one object. The copy to show has the same one in project.json.
import fs from 'node:fs';
import path from 'node:path';
import * as T from '../ui/text.js';
import { workerHere, inBrowser, homeDir, get } from './home.js';
import { Project, isHere } from './project.js';
import { record } from './engine.js';
import { kind } from './workers.js';
import { startOf } from './open.js';
import { shelfOf } from './packs.js';
import * as git from './git.js';

const are = (n, one = 'line') => `${T.cap(T.count(n, one))} ${n === 1 ? 'isn’t' : 'aren’t'} true.`;

export function nextStep(p, f, live = [], news = { count: 0 }) {
  if (f.missing) return { text: f.failed || 'This project hasn’t been fetched yet. Fetch it.', do: 'fetch', label: 'Fetch' };
  if (f.problem) return { text: f.problem, do: null };
  if (!f.pages.size) return p.looking ? { text: 'There is no description in this repository: no folder canon/ with pages in it.', do: null } : { text: 'Say what you would like to make.', do: 'new', label: 'Begin', command: 'canon new "SENTENCE"' };
  if (!f.first) return { text: 'Choose the page that is about the whole.', do: 'choose', label: 'Choose', command: 'canon status --first PAGE' };
  if (live.length) { const j = live[0]; return { text: `${{ build: 'Building', check: 'Checking', explain: 'Explaining' }[j.kind]} ${j.part || p.name}${live.length > 1 ? ` and ${T.count(live.length - 1, 'other')}` : ''}. You can go on reading and writing.`, do: 'work', label: 'See how it goes'}; }
  if (p.looking || f.unknown && !p.looking && !f.madeThere) {
    if (news.count) return { text: `${T.cap(T.count(news.pages.length, 'page'))} ${news.pages.length === 1 ? 'is' : 'are'} new since ${T.dayName(news.since)}. Read ${news.pages.length === 1 ? 'it' : 'them'}.`, do: 'news', label: 'Read', command: 'canon changes' };
    return { text: `Nothing is new${news.since && Date.now() - Date.parse(news.since) > 864e5 ? ` since ${T.dayName(news.since)}` : ''}. Read the first page.`, do: 'page', page: f.first, label: 'Read' };
  }
  const own = f.parts.filter(q => !q.together), one = !f.several, of = q => (one ? '' : ` of ${q.name}`);
  const build = (q, text, label = 'Build') => ({ text, do: 'build', part: q.name, label, command: `canon build${one ? '' : ' ' + q.name}` });
  if (one && f.unknown) return build(own[0], 'It isn’t known what was built here. Have it built, or read the pages first.');
  // The last try went wrong, and nothing has come of it since.
  for (const q of own) {
    const j = q.jobs.filter(j => j.kind === 'build' && j.worker != null).at(-1);
    if (j && ['failed', 'stopped', 'cut_off'].includes(j.state) && ['never_built', 'changed'].includes(q.state)) return build(q, `The last build${of(q)} ${{ failed: 'failed', stopped: 'was stopped', cut_off: 'was cut off' }[j.state]}${j.state === 'stopped' ? '.' : ': ' + j.why} Try it again.`, 'Build again');
    if (j && j.state === 'done' && !j.in_use && (!q.use || j.number > q.use.number) && /not in use/.test(j.why)) return { text: `${j.why.split('`canon use')[0].trim()} Look at it, and put it in its place.`, do: 'builds', part: q.name, label: 'Look', command: `canon use ${q.name} ${j.number}` };
  }
  const never = own.filter(q => q.state === 'never_built'), changed = own.filter(q => q.state === 'changed');
  if (never.length === own.length) return { ...build(never[0], one ? 'Nothing is built yet. Have it built.' : `None of the ${T.count(own.length, 'part')} is built yet. Have them built.`), ...(one ? {} : { part: f.parts[0].name, command: 'canon build' }) };
  if (never.length) return build(never[0], `${T.listed(never.slice(0, 3).map(q => q.name))} ${never.length > 1 ? 'were' : 'was'} never built. Build ${never.length > 1 ? 'the first one' : 'it'}.`);
  if (changed.length) { const q = changed[0]; return build(q, q.changedLines ? `You changed ${T.count(q.changedLines, 'line')}${of(q)} since this was built. Build it again.` : `${one ? '' : q.name + ': '}${q.why} Build it again.`, 'Build again'); }
  const wrong = f.parts.filter(q => q.not_true);
  if (wrong.length) { const n = wrong.reduce((s, q) => s + q.not_true, 0), l = wrong[0].lines.find(l => l.answer === false && !l.accepted); return { text: `${are(n)} Look at ${n === 1 ? 'it' : 'the first one'}.`, do: 'line', part: wrong[0].name, page: l.page, line: l.number, label: 'Look'}; }
  const maybe = own.filter(q => q.state === 'perhaps_changed');
  const un = f.parts.filter(q => q.allBuilt && q.untried);
  if (un.length) { const q = un[0], n = q.untried, last = q.jobs.filter(j => j.kind === 'check').at(-1), bad = last && ['failed', 'cut_off'].includes(last.state) ? `The last check ${last.state === 'failed' ? 'failed' : 'was cut off'}: ${last.why} ` : ''; return { text: `${bad}${T.cap(T.count(n, 'line'))}${of(q)} ${n === 1 ? 'hasn’t' : 'haven’t'} been tried. Have ${n === 1 ? 'it' : 'them'} checked.`, do: 'check', part: q.name, label: 'Check', command: `canon check${one ? '' : ' ' + q.name}` }; }
  const look = f.parts.filter(q => q.cannot_tell);
  if (look.length) { const n = look.reduce((s, q) => s + q.cannot_tell, 0), l = look[0].lines.find(l => l.answer === null && !l.accepted); return { text: `Nobody could tell whether ${T.count(n, 'line')} ${n === 1 ? 'is' : 'are'} true. Look at ${n === 1 ? 'it' : 'the first one'} yourself.`, do: 'line', part: look[0].name, page: l.page, line: l.number, label: 'Look'}; }
  if (maybe.length) return build(maybe[0], `The page about the whole, or about how the parts meet, has changed since ${T.listed(maybe.map(q => q.name))} ${maybe.length > 1 ? 'were' : 'was'} built. Decide whether to build ${maybe.length > 1 ? 'them' : 'it'} again.`, 'Look');
  const beside = f.parts.find(q => q.beside);
  if (beside) return { text: `${beside.beside} was built again since ${beside.name} was checked. Check ${beside.name} too, because something in it may have stopped working.`, do: 'check', again: true, part: beside.name, label: 'Check', command: `canon check ${beside.name} --again` };
  return { text: 'Everything is true. Use it, and write down what you miss.', do: 'open', label: 'Open', command: 'canon open' };
}

// Parts that may have stopped working because one beside them was built again.
export function besides(f) {
  if (!f.several) return;
  for (const q of f.parts) {
    q.beside = undefined; if (!q.allBuilt || q.untried) continue;
    const checked = q.jobs.filter(j => j.kind === 'check' && j.state === 'done').at(-1); if (!checked) continue;
    const o = f.parts.find(o => o !== q && !o.together && o.use && o.use.ended > checked.started && o.jobs.some(j => j.kind === 'build' && j.state === 'done' && j.worker != null && j.number < o.use.number));
    if (o) q.beside = o.name;
  }
}

export function news(p, f) {
  const s = p.seen(), pages = {}; let n = 0;
  if (!s) return { count: 0, pages: [], at: {}, since: null };
  for (const [page, t] of f.pages) {
    const had = new Set(s.pages[page] || []), at = Project.piecesOf(t).flatMap((h, i) => (had.has(h) ? [] : [i]));
    if (at.length) { pages[page] = at; n += at.length; }
  }
  const order = []; const go = q => { if (pages[q]) order.push(q); f.kids?.get(q)?.forEach(go); };
  if (f.first) go(f.first); for (const q of Object.keys(pages)) if (!order.includes(q)) order.push(q);
  return { count: n, pages: order, at: pages, since: s.at };
}

const RANK = ['done', 'to_look_at', 'not_checked', 'not_true', 'perhaps_changed', 'changed', 'never_built', 'unknown'];
export function pageSigns(f) {
  const own = new Map();
  for (const [page] of f.pages) {
    const q = f.partOf?.get(page); if (!q) continue;
    const L = q.lines.filter(l => l.page === page), c = { true: 0, not_true: 0, cannot_tell: 0, accepted: 0, untried: 0 };
    for (const l of L) c[l.accepted ? 'accepted' : l.answer === true ? 'true' : l.answer === false ? 'not_true' : l.answer === null ? 'cannot_tell' : 'untried']++;
    let s = q.state;
    if (!['unknown', 'never_built', 'perhaps_changed'].includes(s) && !(s === 'changed' && (!q.changedPages?.length || q.changedPages.includes(page)))) s = c.not_true ? 'not_true' : c.untried ? 'not_checked' : c.cannot_tell ? 'to_look_at' : 'done';
    own.set(page, { state: s, counts: c });
  }
  const all = new Map(), go = p => {
    if (all.has(p)) return all.get(p); all.set(p, null);
    const r = { state: own.get(p)?.state ?? null, counts: { ...(own.get(p)?.counts || { true: 0, not_true: 0, cannot_tell: 0, accepted: 0, untried: 0 }) } };
    for (const k of f.kids.get(p) || []) { const s = go(k); if (!s) continue; if (s.state && (r.state == null || RANK.indexOf(s.state) > RANK.indexOf(r.state))) r.state = s.state; for (const c in r.counts) r.counts[c] += s.counts[c]; }
    all.set(p, r); return r;
  };
  for (const p of f.pages.keys()) go(p);
  return all;
}

export async function liveJobs(p, f) {
  const out = [];
  for (const j of [...f.jobs, ...(f.own || [])].filter(j => j.state === 'running' || j.state === 'waiting').sort((a, b) => (a.state === 'running' ? 0 : 1) - (b.state === 'running' ? 0 : 1) || a.number - b.number)) {
    const r = j.state === 'running' && record(p, j.number); let g = null;
    if (r) try { g = (await kind(r.kind)).progress(r.handle, r.sub); } catch { /* not known */ }
    out.push({ ...j, progress: g });
  }
  return out;
}

export async function view(p, { share = false } = {}) {
  const f = await p.facts(), info = p.looking ? git.fetched(p.address) : null;
  besides(f);
  const here = isHere(p), fresh = share ? { count: 0, pages: [], at: {}, since: null } : news(p, f);
  const ok = !!f.first;
  const v = {
    id: p.id, name: p.name, kind: p.kind, first: f.first ?? null, choose: f.choose, problem: f.problem, missing: f.missing, several: !!f.several, base: f.base, unknown: !!f.unknown,
    title: ok ? T.titleOf(f.pages.get(f.first), f.first) : p.name, about: ok ? T.openingOf(f.pages.get(f.first)) : '',
    can: share ? {} : { change: !p.looking, build: !p.looking && !here, explain: !here, open: !p.looking, look: p.looking }, worker_here: !share && here,
    pages: {}, parts: [], loose: f.loose || [], new: fresh, made: f.made, data: f.data, meet: f.meet ?? null,
  };
  if (!share) { v.place = p.address || p.folder; v.branch = p.looking ? p.source().branch : null; v.branches = info?.branches; v.fetched = info?.when; v.fetch_failed = info?.failed && (!info.when || info.failed.when > info.when) ? info.failed : null; v.shipped = !!p.shipped; v.in_browser = inBrowser; if (f.missing) f.failed = info?.failed ? `It couldn't be fetched. git said: ${info.failed.said}` : null; }
  if (!f.pages.size && !p.looking) v.empty = { software: software(p.folder), home: farFromSoftware(p.folder) };
  const signs = ok ? pageSigns(f) : new Map();
  for (const [page, text] of f.pages) {
    const q = f.partOf?.get(page), s = signs.get(page);
    v.pages[page] = { title: T.titleOf(text, page), text, kids: f.kids?.get(page) || [], parent: f.parent?.get(page) ?? null, part: q?.name ?? null, state: s?.state ?? null, counts: s?.counts, ...(fresh.at[page] ? { new: fresh.at[page] } : {}),
      lines: q ? q.lines.filter(l => l.page === page).map(({ page: _, line, ...l }) => l) : [] };
  }
  for (const q of f.parts) {
    const notes = q.use && (f.notesOf(q.use.number) ?? null), s = !share && !q.together && q.built ? startOf(p, q) : null;
    v.parts.push({ name: q.name, page: q.page, folder: share ? undefined : q.folder, state: q.state, why: q.why, whole: !!q.whole, together: !!q.together, built: q.built, all_built: q.allBuilt, changed_lines: q.changedLines, true: q.true, not_true: q.not_true, cannot_tell: q.cannot_tell, accepted: q.accepted, untried: q.untried, total: q.lines.length, cost: q.cost, build: q.build, beside: q.beside,
      notes, start: s ? s.command || s.page : null, runs: !!s?.command, packs: (q.use?.packs || []).map(x => ({ ...x, kept: q.packs.includes(x.name), not: q.without.includes(x.name) })), named: q.packs,
      kept: share ? [] : q.jobs.filter(j => j.kind === 'build' && fs.existsSync(path.join(p.state, 'builds', String(j.number), 'made'))).map(j => j.number) });
  }
  const jobs = [...f.jobs, ...(f.own || [])], paid = jobs.filter(j => j.worker != null && j.started && j.ended);
  v.jobs = jobs.map(({ page, packs, ...j }) => j).reverse();
  v.cost = totals(paid);
  const ex = jobs.filter(j => j.kind === 'explain' && j.state === 'done').sort((a, b) => (a.ended < b.ended ? -1 : 1)).at(-1);
  if (ex) try { v.explained = { when: ex.ended, worker: ex.worker, text: fs.readFileSync(path.join(p.state, 'builds', String(ex.number), 'answer.md'), 'utf8') }; } catch { /* only its cost is known here */ }
  v.shelf = await shelfOf(p, f);
  v.next = nextStep(p, f, share ? [] : await liveJobs(p, f), fresh);
  return v;
}
export const totals = paid => ({ total: paid.reduce((s, j) => s + (j.cost || 0), 0), unknown: paid.filter(j => j.cost == null).length, count: paid.length });

const SOFTWARE = /^(package\.json|Cargo\.toml|pyproject\.toml|setup\.py|requirements\.txt|go\.mod|Makefile|CMakeLists\.txt|pom\.xml|build\.gradle(\.kts)?|composer\.json|Gemfile|deno\.json|index\.html?|index\.php|src|\.git|.*\.(js|mjs|ts|py|rb|rs|go|c|cpp|java|php|swift|sln|csproj|html|sh))$/i;
export function software(folder) { try { return fs.readdirSync(folder).some(n => SOFTWARE.test(n) && n !== '.git'); } catch { return false; } }
// A folder like the home folder, where nobody would want a project to begin.
export function farFromSoftware(folder) {
  const home = process.env.HOME || '', names = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Videos', 'Library', 'Public'];
  let real = home; try { real = fs.realpathSync(home); } catch { /* as it is */ }
  if ([home, real, path.parse(folder).root, '/tmp', '/home', '/Users', '/usr', '/etc', '/var', '/opt', ...names.map(n => path.join(real, n))].includes(folder)) return true;
  if (fs.existsSync(path.join(folder, 'bin/canon.js')) && fs.existsSync(path.join(folder, 'src/engine.js'))) return true;
  try { const there = fs.readdirSync(folder).filter(n => !n.startsWith('.')); return there.length > 0 && !software(folder) && !there.some(n => ['canon', 'made', 'data'].includes(n)); } catch { return false; }
}
