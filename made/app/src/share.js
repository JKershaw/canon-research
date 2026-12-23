// Writes a copy to show: the same window, with everything it needs in project.json.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { APP, Problem, hash, real, within, writeSafely } from './home.js';
import { view } from './view.js';

const LIST = 'canon-copy.json';
export const READ_FIRST = 'Everything in the pages, the notes and the first lines of the changes will be in this copy word for word. Read them before you put it where others can see it.';

export async function share(project, to) {
  const f = await project.facts();
  if (f.problem) throw new Problem(f.problem);
  if (!f.first) throw new Problem(f.pages.size ? 'It isn’t clear which page is about the whole.' : 'There is no description here yet, so there is nothing to show.');
  let up = path.resolve(to); while (!fs.existsSync(up)) up = path.dirname(up);
  const out = path.join(real(up), path.relative(up, path.resolve(to)));
  if (project.folder && (out === project.folder || ['canon', '.canon', '.git', f.made, f.data].some(d => within(real(path.join(project.folder, d)), out)))) throw new Problem('A copy can’t be written into the project’s own folders. Name a new folder, such as `copy`.');
  if (fs.existsSync(out) && !fs.statSync(out).isDirectory()) throw new Problem(`${to} is a file. Name a folder.`);

  // Whatever leads back to this computer is taken out of what the app and its workers wrote. Pages and notes stay word for word.
  const here = [project.folder, project.state, process.env.HOME, os.homedir()].filter(x => x && x !== '/').sort((a, b) => b.length - a.length);
  const clean = s => { if (typeof s !== 'string') return s; for (const h of here) s = s.split(h).join('…'); return s.replace(/(?<![\w:/.])\/(?:tmp|private|var|home|Users|root|mnt|opt|usr|etc)\/[^\s"'`),;]*/g, '…'); };
  const v = await view(project, { share: true });
  for (const p of Object.values(v.pages)) for (const l of p.lines) { l.saw = clean(l.saw); l.accepted = clean(l.accepted); if (l.was) { l.was.saw = clean(l.was.saw); l.was.accepted = clean(l.was.accepted); } }
  v.jobs = v.jobs.filter(j => !['running', 'waiting'].includes(j.state)).map(j => ({ number: j.number, kind: j.kind, part: j.part, worker: /^your own command/.test(j.worker || '') ? 'an own command' : clean(j.worker), model: j.model, started: j.started, ended: j.ended, state: j.state, why: clean(j.why), cost: j.cost, in_use: j.in_use }));
  if (v.explained) { v.explained.text = clean(v.explained.text); if (/^your own/.test(v.explained.worker)) v.explained.worker = 'an own command'; }
  for (const p of v.shelf) { delete p.origin; delete p.newer; delete p.mine; }
  v.problem = undefined; delete v.next.command; v.next = { text: `Read what it is, beginning with “${v.title}”.`, do: 'page', page: v.first, label: 'Read' };
  const c = await project.changes();
  v.changes = { none: c.none && 'This project had no history to show.', list: c.list.map(x => ({ when: x.when, what: x.what.split('\n')[0], made: x.made, pages: x.pages })) };
  v.kind = 'copy'; v.day = new Date().toISOString(); v.id = 'copy'; if (project.shipped) v.name = 'Canon';

  const files = { 'project.json': JSON.stringify(v) };
  for (const n of ['app.js', 'text.js', 'style.css']) files['ui/' + n] = fs.readFileSync(path.join(APP, 'ui', n), 'utf8');
  files['index.html'] = fs.readFileSync(path.join(APP, 'ui/index.html'), 'utf8').replaceAll('{{UI}}', 'ui/').replace('{{SECRET}}', '').replace('{{MODE}}', 'copy').replace('{{ID}}', '');

  let mine = {};
  try { mine = JSON.parse(fs.readFileSync(path.join(out, LIST), 'utf8')).files || {}; } catch (e) { if (e.code !== 'ENOENT') throw new Problem(`${path.join(to, LIST)} is damaged, so the app can't tell which files there are its own. Nothing was written. Use a new folder.`); }
  const state = n => { try { const p = path.join(out, n); if (!within(out, real(p))) return 'other'; const s = fs.lstatSync(p); return s.isFile() && mine[n] === hash(fs.readFileSync(p)) ? 'mine' : 'other'; } catch (e) { return e.code === 'ENOENT' ? null : 'other'; } };
  const taken = [...Object.keys(files), LIST].filter(n => n === LIST ? state(n) && !Object.keys(mine).length : state(n) === 'other');
  if (fs.existsSync(path.join(out, 'ui')) && !within(out, real(path.join(out, 'ui')))) taken.push('ui');
  if (taken.length) throw new Problem(`In ${to} there ${taken.length === 1 ? 'is a file' : 'are files'} that this app didn't write, or that changed since: ${taken.join(', ')}. Nothing was written. Move ${taken.length === 1 ? 'it' : 'them'} away, or name another folder.`);
  for (const n of Object.keys(mine)) if (!(n in files) && /^[\w./-]+$/.test(n) && !n.includes('..') && state(n) === 'mine') fs.unlinkSync(path.join(out, n));
  writeSafely(path.join(out, LIST), JSON.stringify({ about: 'Written by Canon. It lists the files that Canon may replace here.', files: { ...mine, ...Object.fromEntries(Object.entries(files).map(([n, t]) => [n, hash(t)])) } }, null, 1) + '\n');
  for (const [n, t] of Object.entries(files)) writeSafely(path.join(out, n), t);
  return { folder: out, files: Object.keys(files) };
}
