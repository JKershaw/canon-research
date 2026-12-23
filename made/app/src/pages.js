// Changes a page, or canon.json, without losing what somebody else wrote there.
import fs from 'node:fs';
import path from 'node:path';
import { Problem, hash, readJson, real, within, writeJson, writeSafely, change } from './home.js';
import { goodPage } from './project.js';
import { normal } from '../ui/text.js';

export const pageHash = t => (t == null ? 'none' : hash(normal(t)));

export async function savePage(project, { page, text, base, over }) {
  if (project.looking) throw new Problem('This project is only for looking. Nothing in it can be changed.');
  const f = await project.facts();
  if (!goodPage(page) || page.length > 300) throw new Problem(`\`${page}\` can't be the name of a page. It is made of folders and a name that ends in .md.`);
  const root = path.join(project.folder, f.base), file = path.join(root, page);
  let up = file; while (!fs.existsSync(up)) up = path.dirname(up);
  if (!within(real(project.folder), real(up))) throw new Problem(`\`${page}\` leads out of this folder.`);
  let now = null; try { now = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (pageHash(now) !== base && normal(now ?? '') !== normal(text)) {
    if (over !== pageHash(now)) throw new Problem('This page was changed elsewhere since you began. Neither version is lost: yours is still in the box, and the other one is shown beside it.', { conflict: true, now, hash: pageHash(now) });
    if (now != null) {
      const kept = path.join(project.state, 'kept', page.replace(/\.md$/, '') + '.' + new Date().toISOString().replace(/[:.]/g, '-') + '.md');
      writeSafely(kept, now); var said = path.relative(project.folder, kept);
    }
  }
  const crlf = now && /\r\n/.test(now) && !/[^\r]\n/.test(now);
  const t = normal(text).replace(/\n*$/, '\n');
  writeSafely(file, crlf ? t.replace(/\n/g, '\r\n') : t);
  project.sawMine(page, now, t);
  // A second page beside the first one would leave it open which of them is about the whole.
  if (now == null && f.first && !(await project.facts()).first) saveConfig(project, c => { c.first = f.first; });
  return { page, hash: pageHash(t), kept: said };
}

export function saveConfig(project, fn) {
  const file = path.join(project.folder, 'canon', 'canon.json'), c = readJson(file, {});
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Problem('`canon/canon.json` is damaged: it isn’t a JSON object. It was left alone. Mend it with any editor.');
  fn(c); writeJson(file, c);
}

export async function chooseFirst(project, page) {
  const f = await project.facts(), p = [page, page + '.md', String(page).replace(/^canon\//, '')].find(p => f.pages.has(p));
  if (!p) throw new Problem(`There is no page called ${page}. The pages are: ${(f.choose || [...f.pages.keys()]).join(', ')}.`);
  if (project.looking) change('first', {}, x => { x[project.id] = p; }); else saveConfig(project, c => { c.first = p; });
  return { first: p };
}

const pretty = s => { const t = s.replace(/[-_.]+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : 'Start'; };
export async function newDescription(project, sentence) {
  const f = await project.facts();
  if (f.pages.size) throw new Problem(`There is a description here already, in \`${f.base}/\`. Change its pages, or use an empty folder.`);
  if (f.problem) throw new Problem(f.problem);
  const s = normal(sentence || '').trim();
  if (!s) throw new Problem('Write a sentence that says what you would like to make.');
  const base = path.basename(project.folder), name = base.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'start';
  const page = (name === 'packs' ? 'start' : name) + '.md', text = /^#\s/.test(s) ? s : `# ${pretty(base)}\n\n${s}`;
  const file = path.join(project.folder, f.base, page);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeSafely(file, text + '\n');
  project.look({ pages: new Map([[page, text + '\n']]) });
  return { first: page, file: path.join(f.base, page) };
}
