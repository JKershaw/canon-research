#!/usr/bin/env node
'use strict';
// Map every top-level statement of a real codebase at one commit, move its source to another, pin, audit.
// Usage: node replay.cjs ENGINE REPO FROM TO [PATH_REGEX]
const cp = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const [ENGINE, REPO, FROM, TO, RX = '^(lib|routes|public|bin|server\\.js|dispatcher/[^/]*$)'] = process.argv.slice(2);
const engine = require(path.resolve(ENGINE)), acorn = require(path.join(__dirname, '../../../lab/vendor/acorn.cjs'));
const git = (...a) => cp.execFileSync('git', a, { cwd: REPO, maxBuffer: 1e9 }).toString();
const files = git('diff', '--name-only', '--no-renames', '--diff-filter=M', FROM, TO).trim().split('\n').filter((f) => /\.(js|mjs|cjs)$/.test(f) && RegExp(RX).test(f) && !/vendor|\.min\.|\.test\.|e2e-/.test(f));
const parse = (s) => { for (const t of ['module', 'script']) try { return [acorn.parse(s, { ecmaVersion: 'latest', sourceType: t, locations: true, allowHashBang: true }).body, t]; } catch {} throw Error('parse'); };
const nameOf = (b) => { const d = b.declaration || b; return d.id?.name || d.declarations?.map((x) => x.id.name || 'pattern').join() || null; };
const text = (s, [a, b]) => s.split('\n').slice(a - 1, b).join('\n'), sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-replay-')), nodes = [{ id: 'root', rule: 'Root.', requires: [] }], links = {}, types = {}, info = {};
const put = (rev) => files.forEach((f) => { fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), git('show', `${rev}:${f}`)); });
const after = {}; for (const f of files) after[f] = git('show', `${TO}:${f}`);
for (const f of files) { const s = git('show', `${FROM}:${f}`), [body, t] = parse(s); types[f] = t; body.forEach((b, i) => { const id = `${f}#${i}`, lines = [b.loc.start.line, b.loc.end.line]; nodes[0].requires.push(id); nodes.push({ id, rule: id, requires: [] }); links[id] = [{ file: f, lines, sha256: sha(text(s, lines)) }]; info[id] = { f, name: nameOf(b), old: text(s, lines) }; }); }
fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify({ title: 'replay', root: 'root', nodes })); fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ scope: files, sourceTypes: types, links })); fs.writeFileSync(path.join(dir, 'cases.cjs'), 'module.exports=[]');
const accepted = () => new Map(engine.audit(dir, { runTests: false }).nodes.map((n) => [n.id, n.anchors]));
put(FROM); const before = accepted(); put(TO); const moved = accepted(); const t0 = Date.now(); engine.pin(dir); const pinMs = Date.now() - t0, pinned = accepted();
let stale = 0, followed = 0, wrong = 0, review = 0, reviewUnchanged = 0;
for (const id in info) {
  if (!moved.get(id).length) stale++; const a = pinned.get(id)[0];
  if (!a) { review++; if (('\n' + after[info[id].f] + '\n').includes('\n' + info[id].old + '\n')) reviewUnchanged++; continue; }
  const now = text(after[info[id].f], a.lines);
  if (now === info[id].old) { if (!moved.get(id).length) followed++; } else wrong++;
}
console.log(JSON.stringify({ from: FROM, to: TO, changedFiles: files.length, links: Object.keys(info).length, validBefore: [...before.values()].filter((a) => a.length).length - 0, staleAfterChange: stale, followedToSameCode: followed, acceptedOnDifferentCode: wrong, leftForReview: review, ofWhichTextUnchanged: reviewUnchanged, pinMs }));
fs.rmSync(dir, { recursive: true, force: true });
