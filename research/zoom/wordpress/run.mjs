// node run.mjs wordpress WORDPRESS_DIR FRESH_DB_DIR   ask real WordPress every question → answers.json
// node run.mjs observe [--form a|b] BUILD_DIR...       ask each build, compare with answers.json → JSON
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url'; import { execFile } from 'node:child_process'; import { promisify } from 'node:util';
// Set SET=fresh to use fresh.mjs and fresh-answers.json instead.
const set = process.env.SET ?? 'questions', { questions, T0 } = await import(`./${set}.mjs`), ANSWERS = set === 'questions' ? 'answers.json' : `${set}-answers.json`; const here = import.meta.dirname;
// Turn the raw results of one question into its answer. IDs become the number of the step that made them.
function answer(q, res) {
  const kind = (m) => (m === 'addUser' ? 'user' : m === 'comment' ? 'comment' : m === 'save' ? 'item' : null), made = { user: {}, item: {}, comment: {} };
  q.steps.forEach(([m, o], i) => { if (kind(m) && res[i]?.id != null && !(m === 'save' && o.id)) made[kind(m)][String(res[i].id)] = '#' + i; });
  const name = (k, v) => (v == null || v === 0 || v === '' ? v || null : made[k][String(v)] ?? '?' + v);
  return q.show.map((s) => { const [, n, , f] = s.match(/^\$(\d+)(\.(.+))?$/), r = res[n], op = q.steps[n][0]; if (r === undefined) return 'undefined'; if (r === null) return 'refused';
    if (f === 'length') return r.length; if (f?.startsWith('*.')) return r.map((x) => x[f.slice(2)]); if (!f) return op === 'list' ? r.map((x) => name('item', x)) : typeof r === 'object' ? 'ok' : r;
    return f === 'parent' ? name('item', r.parent) : f === 'author' ? name('user', r.author) : f === 'slug' && made.item[r.slug] ? made.item[r.slug] : r[f]; });
}
const [cmd, ...args] = process.argv.slice(2), show = (v) => JSON.stringify(v);
if (cmd === 'wordpress') {
  const [wp, db] = args.map((x) => path.resolve(x)), run = promisify(execFile), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-')), qf = path.join(tmp, 'q.json'); fs.writeFileSync(qf, JSON.stringify({ T0, questions })); const out = [];
  let next = 0; await Promise.all(Array.from({ length: 4 }, async () => { for (let i; (i = next++) < questions.length;) { const d = path.join(tmp, String(i)); fs.cpSync(db, d, { recursive: true }); const { stdout } = await run('php', ['-d', 'display_errors=stderr', path.join(here, 'oracle/ask.php'), wp, qf, String(i)], { env: { ...process.env, WP_DB_DIR: d } }); out[i] = { id: questions[i].id, form: questions[i].form, answer: answer(questions[i], JSON.parse(stdout.trim().split('\n').pop()).results) }; } }));
  fs.writeFileSync(path.join(here, ANSWERS), '[\n' + out.map((o) => JSON.stringify(o)).join(',\n') + '\n]\n'); fs.rmSync(tmp, { recursive: true });
} else if (cmd === 'observe') {
  const form = args[0] === '--form' ? args.splice(0, 2)[1] : null, answers = JSON.parse(fs.readFileSync(path.join(here, ANSWERS))), builds = {};
  for (const dir of args) { const text = fs.readFileSync(path.join(dir, 'response.md'), 'utf8'), m = [...text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map((x) => x[1]).filter((x) => x.includes('createSite')); if (m.length !== 1) throw Error(`${dir}: ${m.length} blocks`); const f = path.join(dir, 'site.mjs'); fs.writeFileSync(f, m[0]); builds[path.relative(here, path.resolve(dir))] = (await import(pathToFileURL(path.resolve(f)))).createSite; }
  const names = Object.keys(builds), rows = questions.flatMap((q, i) => { if (form && q.form !== form) return []; const want = show(answers[i].answer);
    const got = names.map((b) => { let t = T0; const site = builds[b]({ now: () => t }), res = []; try { const ref = (v) => (Array.isArray(v) ? v.map(ref) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ref(x)])) : typeof v === 'string' && /^\$\d+$/.test(v) ? res[v.slice(1)]?.id ?? null : v); for (const [m, ...a] of q.steps) { if (m === 'wait') { t += a[0] * 1000; res.push(null); } else { t += 1; const r = site[m](...a.map(ref)); res.push(r == null ? r : structuredClone(r)); } } return show(answer(q, res)); } catch (e) { return 'threw: ' + e.message.slice(0, 80); } });
    return [{ id: q.id, form: q.form, want, got, right: got.filter((g) => g === want).length }]; });
  const per = Object.fromEntries(names.map((n, i) => [n, rows.filter((r) => r.got[i] === r.want).length]));
  console.log(JSON.stringify({ node: process.version, form: form ?? 'a+b', questions: rows.length, builds: names.length, matches: rows.reduce((s, r) => s + r.right, 0), of: rows.length * names.length, everyBuildRight: rows.filter((r) => r.right === names.length).length, noBuildRight: rows.filter((r) => !r.right).length, per, rows }, null, 1));
}
