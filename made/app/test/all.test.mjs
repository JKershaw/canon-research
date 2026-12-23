// Runs the command as a person would, with a stand-in for the AI. node --test test/
import { test, describe } from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process'; import http from 'node:http';
const BIN = path.resolve(import.meta.dirname, '../bin/canon.js'), W = `node ${path.resolve(import.meta.dirname, 'worker.mjs')}`;
function place() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canon-test-'))), dir = path.join(root, 'shop'); fs.mkdirSync(dir);
  const env = { ...process.env, CANON_HOME: path.join(root, 'home'), CANON_NO_BROWSER: '1' }; for (const k of ['CANON_WORKER', 'CANON_JOB_ID', 'CANON_DOLLARS', 'CANON_MINUTES', 'PORT']) delete env[k];
  const start = (args, more = {}) => { const p = spawn('node', [BIN, ...args], { cwd: more.cwd || dir, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] }); p.out = ''; p.err = ''; p.stdout.on('data', d => p.out += d); p.stderr.on('data', d => p.err += d); p.end = new Promise(r => p.on('close', c => r({ code: c, out: p.out, err: p.err }))); return p; };
  const run = (args, more) => start(args, more).end, json = async (args, more) => JSON.parse((await run([...args, '--json'], more)).out);
  const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), typeof t === 'string' ? t : JSON.stringify(t)); };
  const read = f => fs.readFileSync(path.join(dir, f), 'utf8'), has = f => fs.existsSync(path.join(dir, f));
  return { root, dir, env, start, run, json, write, read, has, build: (...a) => run(['build', '--yes', '--worker', W, ...a]), check: (...a) => run(['check', '--yes', '--worker', W, ...a]), done: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const all = [];
const t = (name, fn) => all.push([name, async () => { const p = place(); try { await fn(p); } finally { p.done(); } }]);
const until = async (f, ms = 8000) => { for (const e = Date.now() + ms; Date.now() < e;) { try { const v = await f(); if (v) return v; } catch { /* not yet */ } await new Promise(r => setTimeout(r, 50)); } throw new Error('it never came'); };
const PAGE = '# Shop\n\nIt sells things.\n\n- One wrong thing.\n';

t('a part with more than 60 lines is checked in several goes, within one limit', async p => {
  p.write('canon/shop.md', '# Shop\n\n' + Array.from({ length: 130 }, (_, i) => `- Line number ${i + 1}`).join('\n')); await p.build();
  const log = path.join(p.root, 'log'), r = await p.run(['check', '--yes', '--worker', W, '--json', '--max', '3'], { STANDIN_LOG: log });
  assert.equal(r.code, 0, r.err); const goes = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse); assert.equal(goes.length, 3); assert.equal(+goes[0].dollars, 1); assert.ok(goes[0].files.includes('tries') && !goes[0].files.includes('shelf'));
  const s = await p.json(['status']); assert.equal(s.parts[0].true, 130); assert.equal(s.parts[0].state, 'done');
});
t('the last five builds keep what was made, and one with something saved stays', async p => {
  p.write('canon/shop.md', PAGE); await p.build(); p.write('made/saved.txt', 'mine'); assert.equal((await p.build('shop')).code, 1); await p.build('shop', '--replace');
  for (let i = 0; i < 6; i++) await p.build('shop');
  const kept = fs.readdirSync(path.join(p.dir, '.canon/builds')).filter(n => p.has(`.canon/builds/${n}/made`)).map(Number).sort((a, b) => a - b); assert.deepEqual(kept, [1, 4, 5, 6, 7, 8]); assert.equal(p.read('.canon/builds/1/made/saved.txt'), 'mine');
  assert.equal((await p.run(['use', 'shop', '1'])).code, 0); assert.equal(p.read('made/saved.txt'), 'mine');
});
t('what is saved while a build goes on isn’t replaced without asking', async p => {
  p.write('canon/shop.md', PAGE); await p.build(); const b = p.start(['build', 'shop', '--yes', '--worker', W, '--json'], { STANDIN_WAIT: '900' });
  await until(() => p.has('.canon/running.json') && p.read('.canon/builds/2/job.json').includes('running')); p.write('made/late.txt', 'late'); const r = await b.end; assert.equal(r.code, 1); assert.equal(p.read('made/late.txt'), 'late'); assert.match(JSON.parse(r.out).jobs[0].why, /late\.txt/); assert.equal(JSON.parse(r.out).jobs[0].in_use, false);
  assert.equal((await p.run(['use', 'shop', '2'])).code, 1); assert.equal((await p.run(['use', 'shop', '2', '--replace'])).code, 0); assert.ok(!p.has('made/late.txt')); assert.equal(p.read('.canon/builds/1/made/late.txt'), 'late');
});
t('without .canon the description and what is in use stay, and are kept by the next build', async p => {
  p.write('canon/shop.md', PAGE); await p.build(); const was = p.read('made/index.html'); fs.rmSync(path.join(p.dir, '.canon'), { recursive: true });
  assert.equal((await p.json(['status'])).parts[0].state, 'unknown'); assert.equal((await p.build('shop')).code, 1); assert.equal((await p.build('shop', '--replace')).code, 0); assert.equal((await p.run(['use', 'shop'])).code, 0, 'the one before'); assert.equal(p.read('made/index.html'), was);
});
t('answers count for the exact text, and again when it is changed back', async p => {
  p.write('canon/shop.md', PAGE); await p.build(); assert.equal((await p.check()).code, 1); assert.equal((await p.json(['status'])).parts[0].state, 'not_true');
  p.write('canon/shop.md', PAGE.replace('One', 'Two')); let s = (await p.json(['status'])).parts[0]; assert.equal(s.state, 'changed'); assert.ok(!('answer' in s.lines[1]));
  p.write('canon/shop.md', PAGE); s = (await p.json(['status'])).parts[0]; assert.equal(s.lines[1].answer, false); assert.equal((await p.run(['accept', 'shop', '2', 'fine'])).code, 0); s = (await p.json(['status'])).parts[0]; assert.equal(s.state, 'done'); assert.equal(s.not_true, 0); assert.equal(s.accepted, 1);
});
t('keeping a pack that was used needs no new build, and refusing it does', async p => {
  p.write('canon/shop.md', PAGE); await p.build(); await p.run(['pack', 'storage', '--keep', 'shop']); assert.match(p.read('canon/shop.md'), /Made with \[Storage\]\(packs\/storage\.md\)\./); assert.equal((await p.json(['status'])).parts[0].state, 'not_checked');
  p.write('canon/packs/storage.md', p.read('canon/packs/storage.md') + '\n- More.\n'); assert.equal((await p.json(['status'])).parts[0].state, 'changed');
});
t('a pack from another project is taken with those it leads to, and kept up to date only on a press', async p => {
  const o = path.join(p.root, 'other'); fs.mkdirSync(o + '/canon/packs', { recursive: true }); fs.writeFileSync(o + '/canon/o.md', '# O\n\nO.\n'); fs.writeFileSync(o + '/canon/packs/red.md', '# Red\n\nRed.\n\nMade with [Dark](dark.md).\n'); fs.writeFileSync(o + '/canon/packs/dark.md', '# Dark\n\nDark.\n');
  p.write('canon/shop.md', PAGE); const r = await p.run(['pack', 'red', '--from', o]); assert.equal(r.code, 0, r.err); assert.match(r.out, /read it before/); assert.ok(p.has('canon/packs/dark.md')); assert.equal(JSON.parse(p.read('canon/canon.json')).packs.red, o);
  fs.writeFileSync(o + '/canon/packs/red.md', '# Red\n\nRedder.\n'); assert.ok((await p.json(['pack'])).packs.find(x => x.name === 'red').newer); assert.match(p.read('canon/packs/red.md'), /Red\.\n/); await p.run(['pack', '--update']); assert.match(p.read('canon/packs/red.md'), /Redder/);
  p.write('canon/packs/red.md', 'mine'); fs.writeFileSync(o + '/canon/packs/red.md', '# Red\n\nReddest.\n'); await p.run(['pack', 'red', '--update']); assert.equal(p.read('canon/packs/red.md'), 'mine');
});
t('folders that lead elsewhere are refused', async p => {
  for (const made of ['..', '.', 'canon/x', '.git', '/tmp/x', '.canon']) { p.write('canon/canon.json', { made }); p.write('canon/shop.md', PAGE); const r = await p.build(); assert.equal(r.code, 1, made); assert.match(r.err, /made/); }
  fs.symlinkSync(p.root, path.join(p.dir, 'link')); p.write('canon/canon.json', { made: 'link/x' }); assert.equal((await p.build()).code, 1); p.write('canon/canon.json', '{ broken'); assert.equal((await p.build()).code, 1); assert.equal(p.read('canon/canon.json'), '{ broken');
});
t('it asks which page is first', async p => {
  p.write('canon/a.md', '# A\n'); p.write('canon/b.md', '# B\n'); const r = await p.run(['status']); assert.equal(r.code, 1); assert.match(r.err, /a\.md, b\.md/); assert.equal((await p.run(['status', '--first', 'b.md'])).code, 0); assert.equal(JSON.parse(p.read('canon/canon.json')).first, 'b.md');
});
t('damaged answers are left alone', async p => { p.write('canon/shop.md', PAGE); await p.build(); p.write('.canon/answers.json', '{"shop": ['); assert.equal((await p.check()).code, 1); assert.equal(p.read('.canon/answers.json'), '{"shop": ['); });
t('git in somebody else’s folder starts no program', async p => {
  const g = (...a) => execFileSync('git', a, { cwd: p.dir, env: { ...p.env, GIT_CONFIG_GLOBAL: '/dev/null' } }), bad = path.join(p.root, 'bad'), sh = path.join(p.root, 'x.sh'); fs.writeFileSync(sh, `#!/bin/sh\necho "$0 $@" >> ${bad}\ncat\n`, { mode: 0o755 });
  g('init', '-q'); g('config', 'user.name', 'x'); g('config', 'user.email', 'x@y'); p.write('canon/shop.md', PAGE); p.write('.gitattributes', '*.md diff=x filter=x\n'); g('add', '.'); g('commit', '-qm', 'One'); p.write('canon/shop.md', PAGE + '- Three\n');
  for (const [k, v] of [['core.fsmonitor', sh], ['core.pager', sh], ['diff.external', sh], ['diff.x.textconv', sh], ['diff.x.command', sh], ['filter.x.clean', sh], ['filter.x.smudge', sh], ['gpg.program', sh], ['log.showSignature', 'true'], ['core.sshCommand', sh], ['credential.helper', sh], ['core.hooksPath', p.root]]) g('config', k, v);
  const c = await p.json(['changes']); assert.equal(c.changes.length, 2, JSON.stringify(c)); assert.equal(c.changes[0].when, null); assert.equal(c.changes[1].what, 'One'); await p.run(['status']); await p.run(['share', path.join(p.root, 'copy')]); assert.ok(!fs.existsSync(bad), fs.existsSync(bad) && fs.readFileSync(bad, 'utf8'));
});
t('a window that is closed during work stops the workers first', async p => {
  p.write('canon/shop.md', PAGE); const w = p.start([], { STANDIN: 'hang' }); await until(() => p.has('.canon/running.json') && /open at/.test(w.out)); const b = p.start(['build', '--yes', '--worker', W]);
  await until(() => p.read('.canon/builds/1/job.json').includes('"running"')); await until(async () => (await p.run(['status'])).out.includes('two files')); w.kill('SIGTERM'); await w.end; const j = JSON.parse(p.read('.canon/builds/1/job.json')); assert.equal(j.state, 'cut_off'); assert.ok(p.has('.canon/builds/1/made/index.html')); assert.equal((await b.end).code, 1); assert.ok(!p.has('.canon/running.json'));
});
t('a second window for the same folder takes over when the first has gone', async p => {
  p.write('canon/shop.md', PAGE); const b = p.start(['build', '--yes', '--worker', W], { STANDIN_WAIT: '1500' }); await until(() => p.has('.canon/running.json')); const w = p.start([]); await until(() => /open at/.test(w.out)); const [r1, r2] = await Promise.all([p.build('shop'), b.end]); assert.match(r1.err, /already/); assert.equal(r2.code, 0); assert.equal(fs.readdirSync(path.join(p.dir, '.canon/builds')).length, 1);
  await until(() => p.has('.canon/running.json') && JSON.parse(p.read('.canon/running.json')).pid === w.pid); w.kill('SIGTERM'); await w.end;
});
t('two builds at the same moment are one', async p => { p.write('canon/shop.md', PAGE); await Promise.all([1, 2, 3].map(() => p.run(['build', '--yes', '--worker', W], { STANDIN_WAIT: '700' }))); assert.equal(fs.readdirSync(path.join(p.dir, '.canon/builds')).length, 1); });
t('a web page is served on a port of its own, and nothing outside it', async p => {
  p.write('canon/shop.md', PAGE); await p.run(['build', '--yes', '--worker', W], { STANDIN: 'page' }); const o = p.start(['open', '--json']); const a = JSON.parse(await until(() => o.out.trim())).address;
  const get = (u, h = {}) => new Promise((r, n) => http.get(a.replace(/\/$/, '') + u, { headers: h }, s => { let b = ''; s.on('data', d => b += d); s.on('end', () => r([s.statusCode, b])); }).on('error', n)); assert.match((await get('/'))[1], /Plants/); assert.equal((await get('/..%2fcanon/shop.md'))[0], 404); assert.equal((await get('/', { Host: 'evil.com' }))[0], 403); o.kill('SIGINT'); assert.equal((await o.end).code, 0);
});
describe('canon', { concurrency: 5 }, () => { for (const [n, f] of all) test(n, f); });
