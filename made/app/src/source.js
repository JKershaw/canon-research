// Where the files of a project are read from: a folder, or a commit in a repository that is only looked at.
import fs from 'node:fs';
import path from 'node:path';
import { real, within } from './home.js';
import * as git from './git.js';

const MOST = 4e6;

export class FolderSource {
  constructor(folder) { this.folder = real(folder); }
  async walk(dir, { deep = true } = {}) {
    const out = [];
    const go = d => {
      let es; try { es = fs.readdirSync(path.join(this.folder, d), { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const p = d ? d + '/' + e.name : e.name;
        if (e.isDirectory()) { if (deep) go(p); }
        else if (e.isFile()) out.push(p);
        else if (e.isSymbolicLink()) { const r = real(path.join(this.folder, p)); try { if (within(this.folder, r) && fs.statSync(r).isFile()) out.push(p); } catch { /* leads nowhere */ } }
      }
    };
    if (within(this.folder, real(path.join(this.folder, dir)))) go(dir);
    return out.sort();
  }
  async readAll(paths) {
    const m = new Map();
    for (const p of paths) { const t = this.read(p); if (t != null) m.set(p, t); }
    return m;
  }
  read(p) {
    const f = path.join(this.folder, p);
    try { if (!within(this.folder, real(f)) || fs.statSync(f).size > MOST) return null; return fs.readFileSync(f, 'utf8'); } catch { return null; }
  }
  // Changes whenever something that is shown has changed.
  mark(dirs) {
    let s = '';
    const go = (d, deep) => {
      let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (deep) go(p, deep - 1); }
        else { try { const t = fs.statSync(p); s += `${p}:${t.mtimeMs}:${t.size}:${t.ino};`; } catch { /* gone */ } }
      }
    };
    for (const [d, deep] of dirs) go(path.join(this.folder, d), deep);
    return s;
  }
}

export class GitSource {
  constructor(address, branch) { this.address = address; this.dir = git.repoDir(address); this.wanted = branch; }
  get info() { return git.fetched(this.address) || {}; }
  get branch() { const i = this.info; return this.wanted && i.branches?.includes(this.wanted) ? this.wanted : i.usual; }
  async files() {
    const b = this.branch, when = this.info.when;
    if (!b) return new Map();
    if (this.at !== b + when) { this.map = new Map((await git.tree(this.dir, 'refs/heads/' + b)).map(f => [f.path, f])); this.at = b + when; }
    return this.map;
  }
  async walk(dir, { deep = true } = {}) {
    return [...(await this.files()).keys()].filter(p => (!dir || p.startsWith(dir + '/')) && (deep || !p.slice(dir ? dir.length + 1 : 0).includes('/'))).sort();
  }
  async readAll(paths) {
    const fs = await this.files(), ps = paths.filter(p => fs.has(p) && fs.get(p).size <= MOST);
    const b = await git.blobs(this.dir, ps.map(p => fs.get(p).id));
    return new Map(ps.map(p => [p, b.get(fs.get(p).id)?.toString('utf8') ?? '']));
  }
  mark() { return `${this.branch}:${this.info.when}:${this.info.failed?.when}`; }
}
