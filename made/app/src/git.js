// Uses the git on this computer, so that nothing in a repository can start a program.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Problem, HOME, homeDir, hash, inBrowser, change, get } from './home.js';

const SAFE = ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.pager=cat', '-c', 'log.showSignature=false',
  '-c', 'diff.external=', '-c', 'core.attributesFile=/dev/null', '-c', 'protocol.ext.allow=never', '-c', 'submodule.recurse=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'core.quotePath=false'];

export const hidePasswords = s => String(s).replace(/(\w+:\/\/)[^\s\/@]+@/g, '$1');

function run(args, { cwd, input, net = false, ms = 60000, max = 400e6 } = {}) {
  return new Promise((ok, no) => {
    const env = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'false', SSH_ASKPASS: 'false', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never',
      GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_ALLOW_PROTOCOL: net ? 'https:ssh' : 'none', GIT_PAGER: 'cat' };
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_EXTERNAL_DIFF', 'GIT_OBJECT_DIRECTORY', 'GIT_NAMESPACE', 'GIT_PREFIX', 'GIT_TRACE']) delete env[k];
    if (net && !env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
    let p;
    try { p = spawn('git', [...SAFE, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return no(e); }
    const out = []; let size = 0, err = '';
    const t = setTimeout(() => { err += `\nIt took longer than ${ms / 1000} seconds.`; p.kill('SIGKILL'); }, ms);
    p.stdout.on('data', d => { size += d.length; if (size > max) { err += '\nIt is too large.'; p.kill('SIGKILL'); } else out.push(d); });
    p.stderr.on('data', d => { if (err.length < 1e5) err += d; });
    p.on('error', e => { clearTimeout(t); no(e.code === 'ENOENT' ? new Problem('There is no git on this computer. Install it from https://git-scm.com.', { noGit: true }) : e); });
    p.on('close', c => { clearTimeout(t); c === 0 ? ok(Buffer.concat(out)) : no(new Problem(hidePasswords(err.trim()) || `git ended with ${c}`, { git: true })); });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}
const text = async (args, o) => (await run(args, o)).toString('utf8');

export async function blobs(cwd, specs) {
  const out = new Map();
  if (!specs.length) return out;
  const b = await run(['cat-file', '--batch'], { cwd, input: specs.join('\n') + '\n' });
  let i = 0;
  for (const s of specs) {
    const e = b.indexOf(10, i); const head = b.subarray(i, e).toString(); i = e + 1;
    const m = /^(\S+) (\w+) (\d+)$/.exec(head);
    if (!m) { out.set(s, null); continue; }
    const n = +m[3]; out.set(s, m[2] === 'blob' ? b.subarray(i, i + n) : null); i += n + 1;
  }
  return out;
}

// Files at a commit, as [{ path, id, size }]. Links and other repositories are left out.
export async function tree(cwd, rev, under = '') {
  const t = await text(['ls-tree', '-r', '-l', '-z', '--full-tree', rev, ...(under ? ['--', under] : [])], { cwd });
  return t.split('\0').filter(Boolean).map(l => /^(\d+) (\w+) (\S+)\s+(\S+)\t([\s\S]*)$/.exec(l)).filter(m => m && m[2] === 'blob' && m[1].startsWith('100')).map(m => ({ path: m[5], id: m[3], size: +m[4] }));
}

export async function where(folder) {
  try {
    const [top, prefix] = (await text(['rev-parse', '--show-toplevel', '--show-prefix'], { cwd: folder })).split('\n');
    let head = null; try { head = (await text(['rev-parse', '--verify', '-q', 'HEAD^{commit}'], { cwd: folder })).trim(); } catch { /* no commit yet */ }
    return { top, prefix, head };
  } catch (e) { if (e.noGit) return { none: inBrowser ? 'There is no git in this browser, so there is no history to show.' : e.message }; return { none: /not a git repository/.test(e.message) ? 'This folder isn’t in git, so there is no history to show. `git init` starts one.' : `git said: ${e.message}` }; }
}

// The history of the pages: [{ id, when, what, files: [{ path, was, now }], made }]
export async function history(cwd, rev, prefix, { pages, made, limit = 100 }) {
  const t = await text(['log', rev, '-n', String(limit), '--no-show-signature', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--raw', '--no-abbrev', '-z', '--full-diff',
    '--format=%x01%H%x02%cI%x02%B%x02', '--', `:(top,literal)${prefix}${pages}`, ...(made ? [`:(top,literal)${prefix}${made}`] : [])], { cwd });
  const out = [];
  for (const c of t.split('\x01').slice(1)) {
    const [id, when, what, rest = ''] = c.split('\x02');
    const f = rest.split('\0').map(s => s.replace(/^\n/, '')); const files = []; let built = false;
    for (let i = 0; i < f.length; i++) {
      const m = /^:(\d+) (\d+) (\w+) (\w+) \w/.exec(f[i]); if (!m) continue;
      const p = f[++i]; if (!p?.startsWith(prefix)) continue;
      const q = p.slice(prefix.length);
      if (made && q.startsWith(made + '/')) built = true;
      else if (q.startsWith(pages + '/') && q.endsWith('.md')) files.push({ path: q.slice(pages.length + 1), was: m[1].startsWith('100') ? m[3] : null, now: m[2].startsWith('100') ? m[4] : null });
    }
    if (files.length || built) out.push({ id, when, what: what.trim(), files, made: built });
  }
  return out;
}

// Repositories that were opened by their address. Bare, so that no file of theirs is put on the disk as a file.
export function address(s) {
  s = String(s).trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(s) && !s.startsWith('.')) s = 'https://github.com/' + s;
  if (/^https:\/\//i.test(s)) {
    let u; try { u = new URL(s); } catch { throw new Problem(`${hidePasswords(s)} isn't an address.`); }
    u.username = ''; u.password = ''; u.hash = ''; u.search = '';
    return u.href.replace(/\/+$/, '').replace(/\.git$/, '');
  }
  if (/^git@[\w.-]+:[^\s-][^\s]*$/.test(s)) return s.replace(/\.git$/, '');
  return null;
}
export const looksLikeAddress = s => /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[\w.-]+@[\w.-]+:/.test(s) || /^[a-z]+::/i.test(s);
export const repoId = a => (a.split(/[/:]/).at(-1).toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'repo') + '-' + hash(a, 6);
export const repoDir = a => path.join(HOME, 'repos', repoId(a), 'git');
export const fetched = a => get('fetched', {})[a];

const going = new Map();
export function fetchRepo(a) {
  if (inBrowser) throw new Problem('There is no git in this browser, so an address can’t be opened here. Open a folder instead, or use Canon on your own computer.');
  if (!going.has(a)) going.set(a, (async () => {
    homeDir('repos', repoId(a));
    const dir = repoDir(a);
    try {
      if (!fs.existsSync(path.join(dir, 'HEAD'))) await run(['init', '-q', '--bare', '--template=', dir]);
      const refs = await text(['ls-remote', '--symref', '--', a, 'HEAD', 'refs/heads/*'], { cwd: dir, net: true });
      const usual = /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(refs)?.[1];
      const branches = [...refs.matchAll(/\srefs\/heads\/(\S+)$/gm)].map(m => m[1]);
      if (branches.length) await run(['fetch', '-q', '--prune', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--', a, '+refs/heads/*:refs/heads/*'], { cwd: dir, net: true, ms: 300000 });
      change('fetched', {}, f => { f[a] = { when: new Date().toISOString(), usual: usual || branches[0], branches }; });
    } catch (e) {
      if (!e.git) throw e;
      const said = e.message;
      const todo = /could not read Username|Authentication failed|Permission denied|terminal prompts|not found|askpass/i.test(said)
        ? 'If the repository is private, sign in to it with git first, for example with `gh auth login` or an SSH key, and check the address. Then try again.'
        : 'Check the address and the internet connection. Then try again.';
      change('fetched', {}, f => { f[a] = { ...f[a], failed: { when: new Date().toISOString(), said } }; });
      throw new Problem(`${a} couldn't be fetched. git said: ${said}\n${todo}`);
    }
  })().finally(() => going.delete(a)));
  return going.get(a);
}
