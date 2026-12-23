// The command `canon`.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import * as T from '../ui/text.js';
import { SHIPPED, Problem, readJson, inBrowser, writeJson, HOME } from './home.js';
import { Project, isHere } from './project.js';
import { Host, allProjects, forget, ownerOf, projectFrom, remember, wrong } from './host.js';
import { NO_WORKERS, record } from './engine.js';
import { besides, farFromSoftware, liveJobs, news, nextStep, software, totals } from './view.js';
import { shelfOf, lookAt, usedElsewhere } from './packs.js';
import { share, READ_FIRST } from './share.js';
import * as git from './git.js';
import { kind } from './workers.js';

const COMMANDS = {
  new: ['"SENTENCE"', 'Makes a description out of one sentence. It starts no worker'],
  status: ['', 'The next step, the parts, how each stands, what isn’t true, what is going on, and the cost'],
  build: ['[PART...]', 'Builds these parts from nothing. Without a name, those that need it'],
  check: ['[PART...]', 'Has the lines tried that have no answer yet. --again tries all of them'],
  notes: ['[PART]', 'What the builder wrote down'],
  open: ['[PART]', 'Starts what was made, and prints its address if it has one'],
  use: ['PART [NUMBER]', 'Puts an earlier build in its place'],
  accept: ['PART LINE "WHY"', 'Accepts a line as it is'],
  pack: ['[NAME]', 'Shows a pack, or lists all of them. --keep PART, --from ADDRESS, --update'],
  stop: ['', 'Stops the work that is going on'],
  projects: ['', 'The list of projects. --forget NAME takes one off'],
  changes: ['[PART]', 'What has changed in the description. --since DAY, --seen'],
  explain: ['', 'Has a worker explain what this is and what has been going on'],
  share: ['FOLDER', 'Writes a copy to show, as plain files'],
  guide: ['[PAGE]', 'How to work with Canon, for an AI that has never heard of it'],
};
const OPTIONS = { in: 1, branch: 1, first: 1, json: 0, help: 0, version: 0, yes: 0, trust: 0, replace: 0, max: 1, minutes: 1, model: 1, worker: 1, again: 0, keep: 1, from: 1, update: 0, forget: 1, since: 1, seen: 0 };
const WORKER = ['yes', 'trust', 'max', 'minutes', 'model', 'worker'], ONLY = { build: [...WORKER, 'replace'], check: [...WORKER, 'again'], explain: WORKER, open: ['trust'], use: ['replace'], pack: ['keep', 'from', 'update'], projects: ['forget'], changes: ['since', 'seen'] };
const MOST = { new: 1, status: 0, notes: 1, open: 1, use: 2, accept: 3, pack: 1, stop: 0, projects: 0, changes: 1, explain: 0, share: 1, guide: 1 }, LEAST = { new: 1, use: 1, accept: 3, share: 1 };

class Misuse extends Error {}
for (const s of [process.stdout, process.stderr]) s.on('error', e => { if (e.code !== 'EPIPE') throw e; process.exit(0); });
const out = s => { process.stdout.write(s + '\n'); }, aside = s => { process.stderr.write(s + '\n'); };

export function help() {
  return `canon: read, write, build and check a description on this computer.\n\n  canon                      Opens the window for this folder, and prints its address\n${Object.entries(COMMANDS).map(([k, [a, w]]) => `  ${`canon ${k} ${a}`.padEnd(26)} ${w}`).join('\n')}\n
Options
  --in FOLDER       Another folder, or the address of a repository to look at (--branch NAME for another branch)
  --first PAGE      The page that is about the whole, if that isn't clear. It is written down
  --json            Prints one JSON object and nothing else
  --yes             Agrees to the cost, and to nothing else
  --trust           Agrees to run a command that this folder names
  --replace         Agrees to replace files that the app didn't put there. They are kept
  --max DOLLARS     The most that everything started by this command may cost together
  --minutes N       The most time for each part
  --model NAME      Another model.   --worker COMMAND   Another worker`;
}

function parse(argv) {
  const o = {}, words = []; let only = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (only || !a.startsWith('-') || a === '-') { words.push(a); continue; }
    if (a === '--') { only = true; continue; }
    const m = /^--([a-z]+)(?:=([\s\S]*))?$/.exec(a), k = a === '-h' ? 'help' : a === '-v' ? 'version' : m?.[1];
    if (!(k in OPTIONS)) throw new Misuse(`There is no option ${a}. \`canon help\` lists them.`);
    if (OPTIONS[k]) { const v = m?.[2] ?? argv[++i]; if (v == null || v === '') throw new Misuse(`--${k} needs something after it.`); o[k] = v; }
    else { if (m?.[2] != null) throw new Misuse(`--${k} takes nothing after it.`); o[k] = true; }
  }
  for (const k of ['max', 'minutes']) if (k in o) { const n = Number(String(o[k]).replace(/^\$/, '')); if (!(n > 0) || !isFinite(n)) throw new Misuse(`--${k} needs a number above 0.`); o[k] = n; }
  return { o, words };
}

export async function main(argv) {
  let json = argv.includes('--json');
  try { process.exitCode = await go(argv) ?? 0; }
  catch (e) {
    const misuse = e instanceof Misuse, text = misuse || e.known ? e.message : wrong(e);
    if (json) out(JSON.stringify({ error: text })); else aside(text);
    if (!misuse && !e.known && process.env.CANON_DEBUG) aside(e.stack);
    process.exitCode = misuse ? 2 : 1;
  }
}

async function go(argv) {
  const { o, words } = parse(argv), cmd = words.shift();
  if (o.version) { const v = readJson(path.join(import.meta.dirname, '../package.json')).version; out(o.json ? JSON.stringify({ version: v }) : v); return; }
  if (o.help || cmd === 'help') { out(o.json ? JSON.stringify({ help: help() }) : help()); return; }
  if (cmd && !Object.hasOwn(COMMANDS, cmd)) throw new Misuse(`There is no command ${cmd}. \`canon help\` lists them.`);
  if (words.length > (cmd ? MOST[cmd] ?? Infinity : 0)) throw new Misuse(`That is more than \`canon ${cmd}\` takes. ${cmd === 'new' || cmd === 'accept' ? 'Put the sentence in quotes. ' : ''}It is used as: canon ${cmd} ${COMMANDS[cmd][0]}`);
  if (words.length < (LEAST[cmd] || 0)) throw new Misuse(`Something is missing. It is used as: canon ${cmd} ${COMMANDS[cmd][0]}`);
  for (const k of new Set(Object.values(ONLY).flat())) if (k in o && !ONLY[cmd]?.includes(k)) throw new Misuse(`--${k} means nothing to ${cmd ? `\`canon ${cmd}\`` : '`canon` by itself'}.`);
  if (o.branch && !o.in) throw new Misuse('--branch goes with --in ADDRESS.');
  const print = v => out(JSON.stringify(v)), say = o.json ? () => {} : out;

  if (cmd === 'guide') { const t = guide(words[0]); o.json ? print({ guide: t }) : out(t); return; }
  if (cmd === 'projects') {
    if (o.forget) { const r = forget(o.forget); o.json ? print({ forgot: r.forgot }) : out(`${r.forgot} is off the list. Nothing was deleted.`); return; }
    const l = await allProjects(); if (o.json) return print({ projects: l });
    for (const p of l) out(`${p.name}\n  ${p.place}\n  ${p.how}${p.changed ? `, last changed ${T.dayName(p.changed)}` : ''}`); return;
  }

  const p = o.in ? projectFrom(o.in, { branch: o.branch }) : new Project({ folder: process.cwd() });
  if (o.branch && !p.looking) throw new Misuse('--branch is for a repository that is opened by its address.');
  const host = new Host({ window: !cmd });
  if (p.looking) {
    if (['new', 'build', 'check', 'use', 'accept', 'open'].includes(cmd)) throw new Problem(`${p.address} is only for looking: nothing in it can be changed, built or started. To work on it, get a folder of your own with \`git clone ${p.address}\`, and run \`canon\` there.`);
    if (cmd) { try { await git.fetchRepo(p.address); } catch (e) { if (!git.fetched(p.address)?.when && !p.shipped) throw e; aside(e.message + '\nThis is how it was when it was last fetched.'); } if (o.branch && !git.fetched(p.address).branches.includes(o.branch)) throw new Problem(`There is no branch ${o.branch}. There are: ${git.fetched(p.address).branches.join(', ')}.`); }
  }
  if (['build', 'check', 'explain'].includes(cmd) && isHere(p)) throw new Problem(NO_WORKERS);
  if (cmd === 'new') { const r = await host.ask(p, 'new', { sentence: words[0] }).finally(() => host.close()); o.json ? print(r) : out(`${r.file} is written. Read it and add to it with any editor, or type \`canon\`. \`canon build\` has it built.`); return; }

  let f = await p.facts();
  if (o.first) { await host.ask(p, 'first', { page: o.first }); f = await p.facts(); }
  if (!cmd) return window_(p, host, o, print, say);
  if (f.choose) { const t = `It isn't clear which page is about the whole. Choose one of these with --first PAGE, and it is written down: ${f.choose.join(', ')}`; throw new Problem(t); }
  if (f.pages.size) remember(p);

  // Whoever comes next clears up after an app that went off in the middle.
  if (f.jobs.concat(f.own || []).some(j => ['running', 'waiting'].includes(j.state)) || fs.existsSync(path.join(p.state, 'swap.json'))) if (!await ownerOf(p)) {
    await host.listen(); const e = host.entry(p); await host.own(e, true);
    for (const j of e.found || []) aside(`${T.cap(j.kind)} ${j.number}${j.part ? ` of ${j.part}` : ''} was cut off. ${j.why}`);
    f = await p.facts();
  }
  try { return await COMMAND[cmd]({ p, f, o, words, host, print, say }); } finally { await host.close(); }
}

const mark = l => (l.accepted ? 'accepted' : l.answer === true ? 'true' : l.answer === false ? 'not true' : l.answer === null ? 'can’t tell' : 'not tried');
const short = s => { const t = T.plain(s).replace(/\s+/g, ' '); return t.length > 110 ? t.slice(0, 109) + '…' : t; };
const need = (f, p) => { if (f.problem) throw new Problem(f.problem); if (!f.first && p?.looking) throw new Problem('There is no description in this repository: no folder canon/ with pages in it.'); if (!f.first) throw new Problem('There is no description here yet. `canon new "SENTENCE"` makes one.'); };
const jobOnly = ({ progress, here, ...j }) => j;
const costText = c => `${T.money(c.total)}${c.unknown ? `, and ${T.count(c.unknown, 'time')} it isn't known` : ''}. ${T.NOTE_COST}`;
function going(j) { const g = j.progress; return `${j.kind} ${j.number}${j.part ? ` of ${j.part}` : ''}: ${j.state === 'waiting' ? 'waiting for its turn' : `${T.ago(j.started)} so far${g ? `, ${T.count(g.files.length, 'file')}${g.last ? `, the last one ${T.ago(g.last)} ago` : ''}` : ''}`}`; }

const COMMAND = {
  async status({ p, f, o, print, say }) {
    besides(f); const live = await liveJobs(p, f), n = nextStep(p, f, live, news(p, f)), paid = [...f.jobs, ...(f.own || [])].filter(j => j.worker != null && j.started && j.ended), c = totals(paid);
    if (o.json) return print({
      first: f.first ?? null, next: n.text + (n.command ? ` (${n.command})` : ''),
      parts: f.parts.map(q => ({ name: q.name, page: q.page, state: q.state, why: q.why, lines: q.lines.map(({ number, page, line, answer, saw, accepted }) => ({ number, page, line, answer, saw, accepted })), true: q.true, not_true: q.not_true, cannot_tell: q.cannot_tell, accepted: q.accepted, cost: q.cost })),
      working: live.map(jobOnly), cost: c.count && c.unknown === c.count ? null : c.total,
    });
    say(n.text + (n.command ? `\n  ${n.command}` : ''));
    if (!f.first) { if (!p.looking && software(p.folder)) say('\nThere is software in this folder and no description. Nothing that is there will be touched.'); return; }
    say('');
    for (const q of f.parts) {
      say(`${q.name}: ${T.STATES[q.state]}. ${q.why}`);
      if (q.built) say(`  ${q.true} true, ${q.not_true} not true, ${q.cannot_tell} can’t tell, ${q.accepted} accepted, ${q.untried} not tried. Cost: ${T.money(q.cost)}`);
      for (const l of q.lines) if (!l.accepted && (l.answer === false || l.answer === null)) say(`  ${l.number}. ${mark(l)}: ${short(l.line)}\n     ${short(l.saw || '')}`);
      if (q.beside) say(`  ${q.beside} was built again since this was checked. \`canon check ${q.name} --again\` tries it again.`);
    }
    if (live.length) { say('\nGoing on now:'); for (const j of live) say('  ' + going(j)); }
    say(`\nCost: ${costText(c)}`);
  },
  build: x => work('build', x), check: x => work('check', x), explain: x => work('explain', x),
  async notes({ p, f, o, words, print, say }) {
    need(f, p); let qs = f.parts.filter(q => !q.together); if (words[0]) { const q = find(f, words[0]); qs = q.together ? qs : [q]; }
    const list = qs.filter(q => q.use).map(q => ({ part: q.name, build: q.use.number, notes: f.notesOf(q.use.number) ?? null, packs: q.use.packs || [] }));
    if (o.json) return print({ notes: list });
    if (!list.length) throw new Problem('Nothing has been built yet, so there are no notes. `canon build` builds it.');
    for (const n of list) { say(`${n.part}, build ${n.build}\n`); say(n.notes ?? 'The builder left no notes.'); const c = n.packs.filter(x => x.chosen).map(x => x.name); if (c.length) say(`\nThe builder chose these packs by itself: ${c.join(', ')}. \`canon pack NAME --keep ${n.part}\` keeps one.`); }
  },
  async open({ p, f, o, words, host, print, say }) {
    need(f, p); const other = await ownerOf(p); if (!other) await host.listen();
    const attach = other ? undefined : o.json ? 'quiet' : 'terminal', ask = (trust) => host.ask(p, 'open', { part: words[0], trust, attach });
    let r; try { r = await ask(o.trust); } catch (e) { if (!e.command) throw e; if (!o.json && tty()) { aside(e.message.replace(/ `--trust`.*/, '')); if (!await yes('Start it?')) throw new Problem('Nothing was started.'); r = await ask(e.command); } else throw new Problem(e.message + '\nNothing was started. This is missing: --trust'); }
    const { exit, ...rest } = r;
    if (o.json) print(rest); else if (r.address) say(r.address); else if (other) say(r.output || 'It was started. It has no address.');
    if (r.ended != null) return r.ended ? 1 : 0;
    if (other) return;
    if (!o.json && r.address) aside('It runs until you press Ctrl+C.');
    const stopped = onSignal(); return await Promise.race([exit ?? new Promise(() => {}), stopped.then(() => 0)]) ? 1 : 0;
  },
  async use({ p, f, o, words, host, print, say }) {
    need(f, p); const number = words[1] == null ? undefined : Number(words[1]); if (words[1] != null && !Number.isInteger(number)) throw new Misuse(`${words[1]} isn't the number of a build.`);
    await host.listen(); let r;
    try { r = await host.ask(p, 'use', { part: words[0], number, agree: { replace: !!o.replace } }); }
    catch (e) { if (!e.replace || o.json || !tty()) throw e; aside(e.message.replace(/ `--replace`.*/, '')); if (!await yes('Put the other build in its place?')) throw new Problem('Nothing was changed.'); r = await host.ask(p, 'use', { part: words[0], number, agree: { replace: true, mark: e.mark } }); }
    o.json ? print(r) : say(r.already ? `Build ${r.number} of ${r.part} is in use already.` : `Build ${r.number} of ${r.part} is in use now.${r.kept && r.kept !== r.number ? ` What was there is kept as build ${r.kept}: \`canon use ${r.part} ${r.kept}\` brings it back.` : ''}`);
  },
  async accept({ p, f, o, words, host, print, say }) { need(f, p); if (!/^\d+$/.test(words[1])) throw new Misuse(`LINE is a number, as \`canon status\` shows it, and not ${words[1]}.`); await host.listen(); const r = await host.ask(p, 'accept', { part: words[0], line: Number(words[1]), why: words[2] }); o.json ? print(r) : say(`Line ${r.line} of ${r.part} is accepted as it is: ${r.accepted}`); },
  async stop({ p, o, host, print, say }) { if (!await ownerOf(p)) { o.json ? print({ stopped: [] }) : say('Nothing is going on.'); return; } const r = await host.ask(p, 'stop', {}); o.json ? print(r) : say(r.stopped.length ? `Stopped: ${r.stopped.join(', ')}.` : 'Nothing is going on.'); },
  async pack({ p, f, o, words, host, print, say }) {
    const name = words[0]; if ((o.keep || o.from) && !name) throw new Misuse('Name the pack.');
    if (f.problem && (o.keep || o.from || o.update)) throw new Problem(f.problem);
    if (o.keep || o.from) {
      const r = {};
      if (o.from) {
        const l = await lookAt({ name, address: o.from });
        if (!o.json) { say(`From ${git.hidePasswords(o.from)}. A pack tells an AI what to do on this computer, so read it before you use it.\n`); for (const x of l.packs) say(`--- ${x.name}\n${x.text}`); if (tty() && !await yes('Copy this into the project?')) throw new Problem('Nothing was copied.'); }
        Object.assign(r, await host.ask(p, 'takepack', { name, address: o.from, mark: l.mark })); say(r.copied.length ? `Copied into ${f.base}/packs/: ${r.copied.join(', ')}.` : 'It was here already.');
      }
      if (o.keep) { Object.assign(r, await host.ask(p, 'keep', { name, part: o.keep })); say(`${r.pack} is named on ${r.page}, and copied into ${f.base}/packs/. Every builder uses it from now on.`); }
      if (o.json) print(r); return;
    }
    if (o.update) { const r = await host.ask(p, 'updatepack', { name }); if (o.json) print(r); else { for (const x of r.updated) { say(`${x.name} is taken over. What is different:`); showLines(x.lines, say); } for (const x of r.yours) { say(`${x.name} has changed where it came from, and here too. Yours was left alone. The difference:`); showLines(x.lines, say); } for (const x of r.failed) say(`${x.name}: ${x.why}`); if (!r.updated.length && !r.yours.length && !r.failed.length) say('Every pack is up to date.'); } return r.failed.length || r.yours.length ? 1 : 0; }
    const all = await shelfOf(p, f);
    if (!name) { if (o.json) return print({ packs: all.map(({ text, newer, ...x }) => ({ ...x, newer: !!newer })) }); for (const x of all) say(`${x.name.padEnd(18)} ${x.about}${x.from === 'project' ? ' [in this project]' : ''}${x.newer ? ' [there is a newer one: canon pack ' + x.name + ' --update]' : ''}`); return; }
    const x = all.find(x => x.name === name || x.title.toLowerCase() === name.toLowerCase()); if (!x) throw new Problem(`There is no pack called ${name}. There are: ${all.map(x => x.name).join(', ')}.`);
    const used = await usedElsewhere(p, x.name); if (o.json) return print({ ...x, used_elsewhere: used });
    say(x.text); say(`Leads to: ${x.leads.join(', ') || 'nothing else'}`); say(`Named on: ${[...x.used_by, ...used.map(u => `${u.page} in ${u.project}`)].join(', ') || 'no page'}`); if (x.parts.length) say(`Built with it: ${x.parts.join(', ')}`); if (x.origin) say(`Comes from: ${x.origin}`); if (x.newer) { say(`There is a newer one where it came from. ${x.newer.mine ? 'You have changed yours, so it is left alone.' : `\`canon pack ${x.name} --update\` takes it over.`} What is different:`); showLines(x.newer.lines, say); }
  },
  async changes({ p, f, o, words, host, print, say }) {
    if (o.seen) { await host.ask(p, 'seen'); o.json ? print({ seen: true }) : say('The marks are taken away.'); return; }
    need(f, p); let since; if (o.since) { since = day(o.since); if (!since) throw new Misuse(`${o.since} isn't a day. Write it as 2026-12-24, or as yesterday or Monday.`); }
    const n = news(p, f), c = await p.changes({ since, limit: since ? 1000 : 100 }); p.look(f);
    let list = c.list; if (words[0]) { const q = find(f, words[0]); list = list.map(x => ({ ...x, pages: x.pages.filter(y => q.pages.includes(y.page) || (!q.together && y.page.startsWith(q.page.replace(/\.md$/, '/')))) })).filter(x => x.pages.length); }
    if (o.json) return print({ changes: list, ...(c.none ? { why: c.none } : {}), new: { count: n.count, pages: n.pages, since: n.since } });
    if (n.count) say(`${T.cap(T.count(n.count, 'line'))} ${n.count === 1 ? 'is' : 'are'} new since ${T.dayName(n.since)}, on ${n.pages.join(', ')}. \`canon changes --seen\` takes the marks away.\n`);
    if (c.none) return say(c.none); if (!list.length) return say(since ? 'Nothing has changed since then.' : 'Nothing has changed yet.');
    for (const x of list) { say(`${x.when ? T.dayName(x.when) + ': ' : ''}${x.what.split('\n')[0]}`); for (const y of x.pages) { say(`  ${y.page}${y.kind === 'new' ? ' (new)' : y.kind === 'gone' ? ' (removed)' : ''}`); showLines(y.lines, s => say('  ' + s)); } if (x.made) say('  What was built changed too.'); say(''); }
  },
  async share({ p, f, o, words, print, say }) { need(f, p); aside(READ_FIRST); const r = await share(p, words[0]); o.json ? print(r) : say(`The copy is in ${r.folder}. Any web host can serve it. To look at it here: npx serve, or any other small web server, in that folder.`); },
};
function showLines(lines, say) { for (const l of lines) { if (l.del) say(`  - ${l.del}`); if (l.add) say(`  + ${l.add}`); } }
const find = (f, n) => { const q = f.parts.find(q => q.name === n) || f.parts.find(q => q.page === n || q.page === n + '.md') || f.parts.find(q => q.name.toLowerCase() === n.toLowerCase()); if (!q) throw new Problem(`There is no part called ${n}. The parts are: ${f.parts.map(q => q.name).join(', ')}.`); return q; };
function day(s) {
  const t = String(s).trim().toLowerCase(), d = new Date(); d.setHours(0, 0, 0, 0);
  if (t === 'today') return d; if (t === 'yesterday') { d.setDate(d.getDate() - 1); return d; }
  const w = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(t); if (w >= 0) { d.setDate(d.getDate() - ((d.getDay() - w + 7) % 7 || 7)); return d; }
  const m = /^(\d{4})-(\d\d?)-(\d\d?)$/.exec(t); if (m) { const x = new Date(+m[1], m[2] - 1, +m[3]); return x.getMonth() === m[2] - 1 ? x : null; }
  const x = new Date(s); return isNaN(x) || !/\d/.test(t) ? null : x;
}
const tty = () => !!(process.stdin.isTTY && process.stderr.isTTY);
function yes(q) { return new Promise(r => { const l = readline.createInterface({ input: process.stdin, output: process.stderr }); let a = ''; l.question(`${q} [y/N] `, x => { a = x; l.close(); }); l.on('close', () => r(/^y(es)?$/i.test(a.trim()))); l.on('SIGINT', () => l.close()); }); }
let signalled; const onSignal = () => signalled ??= new Promise(r => { for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => r(s)); });

export function planText(plan) {
  const w = plan.worker, many = plan.jobs.length > 1, t = [], verb = { build: 'Build', check: 'Check', explain: 'Explain' }[plan.kind];
  for (const j of plan.jobs) t.push(`${verb}${j.part ? ' ' + j.part : ' what this is and what has changed'}${j.lines ? `, ${T.count(j.lines.length, 'line')}${j.goes > 1 ? ` in ${T.num(j.goes)} goes` : ''}` : ''}: at most ${T.money(j.dollars)} and ${+(+j.minutes).toFixed(1)} minutes. ${j.last ? `Last time it cost ${T.money(j.last.cost)}, ${T.dayName(j.last.when)}.` : 'It hasn’t been done before, so there is no earlier cost.'}`);
  if (w) t.push(`By ${w.name}, ${w.model ? `model ${w.model}` : 'with the model that it chooses by itself'}.`);
  t.push(`${many ? 'All together it' : 'It'} costs about ${T.money(plan.most)} at the most. ${T.NOTE_COST}`);
  if (plan.kind === 'build' && plan.jobs.some(j => j.last) || plan.kind === 'build') t.push('What is there now is replaced only when the new one is finished, and is kept.');
  if (plan.first_build) t.push('What the pages say, an AI does on this computer. So read them before you go on, all of them, if you haven’t written them yourself.');
  for (const r of plan.replace) t.push(`In ${r.folder}/ ${r.files.length === 1 ? 'is a file' : `are ${r.files.length} files`} that the app didn’t put there, or that changed since: ${r.files.slice(0, 8).map(x => x.path).join(', ')}${r.files.length > 8 ? '…' : ''}. ${r.known ? 'If the software has saved that, the next build won’t have it. ' : ''}It will be kept, and won’t be in use.`);
  if (plan.storage) t.push(`The pack Storage says how software saves things where the next build finds them: \`canon pack storage --keep ${plan.saved[0]}\`.`);
  if (plan.trust) t.push(`\`canon/canon.json\` names this command, and it runs on this computer:\n  ${plan.trust}`);
  return t.join('\n');
}
async function work(k, { p, f, o, words, host, print, say }) {
  need(f, p);
  const other = await ownerOf(p); if (!other) await host.listen();
  const args = { kind: k, parts: words, again: o.again, model: o.model, worker: o.worker, max: o.max, minutes: o.minutes };
  const { plan } = await host.ask(p, 'plan', args);
  for (const l of plan.left_out) (o.json ? aside : say)(`${l.name} was left out: ${l.why} \`canon build ${l.name}\` builds it again.`);
  let numbers = plan.joined;
  if (numbers.length) aside(`This is being done already: ${numbers.join(', ')}. Nothing is started twice.`);
  if (!plan.jobs.length && !numbers.length) { if (o.json) print({ jobs: [] }); else say(k === 'build' ? (plan.left_out.length ? 'Nothing else needs building.' : 'Nothing needs building. Name a part to build it all the same.') : f.parts.some(q => q.built) ? 'Nothing needs checking. `--again` tries every line again.' : 'Nothing has been built yet, so there is nothing to check. `canon build` builds it.'); return verdict(k, p, f.parts.map(q => q.name)); }
  if (plan.jobs.length) {
    if (plan.error) throw new Problem(plan.error);
    (o.json ? aside : say)(planText(plan));
    const missing = [!o.yes && '--yes', plan.trust && !o.trust && '--trust', plan.replace.length && !o.replace && '--replace'].filter(Boolean);
    if (missing.length) { if (!tty()) throw new Problem(`Nothing was started, because this wasn't agreed to: ${missing.join(', ')}. Add ${missing.length > 1 ? 'them' : 'it'} if you agree.`); if (!await yes({ '--yes': 'Start?', '--trust': 'Run this command?', '--replace': 'Replace what is there?' }[missing[0]] + (missing.length > 1 ? ' This agrees to all of the above.' : ''))) throw new Problem('Nothing was started.'); }
    numbers = (await host.ask(p, 'start', { ...args, mark: plan.mark, agree: { cost: true, trust: true, replace: true } })).jobs;
  }
  let stop = false; onSignal().then(async () => { stop = true; aside('Stopping…'); if (other) await host.ask(p, 'stop', { jobs: numbers }).catch(() => {}); else await host.entry(p).engine?.stop(); });
  const file = n => path.join(p.state, 'builds', String(n), 'job.json'), told = {}; let jobs, last = Date.now(), gone = 0;
  for (;;) {
    jobs = numbers.map(n => readJson(file(n)));
    for (const j of jobs) if (told[j.number] !== j.state) { told[j.number] = j.state; const w = `${j.kind} ${j.number}${j.part ? ` of ${j.part}` : ''}`; if (j.state !== 'waiting') aside(j.state === 'running' ? `Started ${w}.` : `${T.cap(w)}: ${{ done: 'done', failed: 'failed', stopped: 'stopped', cut_off: 'cut off' }[j.state]} after ${j.started ? T.ago(j.started, new Date(j.ended)) : 'no time'}. ${j.started ? `Cost: ${T.money(j.cost)}. ` : ''}${j.why}`); }
    if (jobs.every(j => !['running', 'waiting'].includes(j.state))) break;
    if (Date.now() - last > 30000) { last = Date.now(); for (const j of await liveJobs(p, await p.facts())) if (numbers.includes(j.number) && j.state === 'running') aside(going(j)); if (other && !await ownerOf(p) && ++gone > 1) throw new Problem('The window that was doing the work has gone. `canon status` says how it stands.'); }
    await new Promise(r => setTimeout(r, 200));
  }
  const good = jobs.every(j => j.state === 'done');
  if (o.json) print({ jobs });
  else if (k === 'explain' && good) say('\n' + fs.readFileSync(path.join(path.dirname(file(numbers[0])), 'answer.md'), 'utf8').trim());
  else if (k === 'build') { const f = await p.facts(); for (const j of jobs.filter(j => j.in_use)) say(`${j.part} is in \`${f.parts.find(q => q.name === j.part)?.folder}/\`. \`canon open ${j.part}\` starts it, \`canon notes ${j.part}\` shows what the builder wrote down, and \`canon check ${j.part}\` has it checked.`); besides(f); for (const q of f.parts) if (q.beside) say(`${q.beside} was built again. Check ${q.name} too, because something in it may have stopped working: \`canon check ${q.name} --again\``); }
  const v = await verdict(k, p, jobs.map(j => j.part), !o.json && k === 'check' ? say : null);
  return !good || (k === 'build' && jobs.some(j => !j.in_use)) || stop ? 1 : v;
}
async function verdict(k, p, parts, say) {
  if (k !== 'check') return 0;
  const f = await p.facts(); let bad = 0;
  for (const q of f.parts.filter(q => parts.includes(q.name))) {
    bad += q.not_true;
    say?.(`\n${q.name}: ${q.true} true, ${q.not_true} not true, ${q.cannot_tell} can’t tell, ${q.accepted} accepted, ${q.untried} not tried.`);
    for (const l of q.lines) if (l.answer !== true) say?.(`  ${l.number}. ${mark(l)}: ${short(l.line)}${l.saw ? `\n     ${short(l.saw)}` : ''}`);
  }
  return bad ? 1 : 0;
}

async function window_(p, host, o, print, say) {
  const far = !p.looking && farFromSoftware(p.folder) && !(await p.facts()).pages.size;
  const o2 = far ? null : await ownerOf(p);
  const show = (address, already) => { if (o.json) print({ address, folder: p.folder, already: !!already }); else say(already ? `Canon is open for this folder already: ${address}` : `Canon is open at ${address}\nIt stays open until you press Ctrl+C.`); browser(address); };
  if (o2?.window) { show(`${o2.address}p/${p.id}/`, true); return; }
  const port = process.env.PORT ? Number(process.env.PORT) : 0;
  try { await host.listen(port); } catch (e) { if (e.code === 'EADDRINUSE') throw new Problem(`Something else uses the port ${port} already. Set PORT to another one, or leave it out.`); throw e; }
  const stopped = onSignal();
  if (!far) { host.main = p; const e = host.entry(p); if ((await p.facts()).pages.size || p.looking) remember(p); try { const other = await host.own(e); if (other?.window) { await host.close(); show(`${other.address}p/${p.id}/`, true); return; } } catch (x) { aside(x.known ? x.message : wrong(x)); } for (const j of e.found || []) aside(`${T.cap(j.kind)} ${j.number}${j.part ? ` of ${j.part}` : ''} was cut off. ${j.why}`); }
  show(far ? host.address + 'projects/' : host.addressOf(p));
  await stopped; if (!o.json) aside('Closing…'); await host.close();
}
function browser(address) {
  if (process.env.CANON_NO_BROWSER || inBrowser || (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)) return;
  try { const c = spawn(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [address], { stdio: 'ignore', detached: true }); c.on('error', () => {}); c.unref(); } catch { /* the address was printed */ }
}

function guide(page) {
  if (page) {
    const n = page.replace(/^\/?(canon\/)?/, '').replace(/\.md$/, '') || 'canon', file = path.join(SHIPPED, n + '.md');
    if (/(^|\/)\.\.?(\/|$)/.test(n) || !fs.existsSync(file)) throw new Problem(`There is no page ${page} of Canon. \`canon guide canon\` prints the first one, which leads to the others.`);
    return fs.readFileSync(file, 'utf8').trimEnd();
  }
  const steps = fs.readFileSync(path.join(SHIPPED, 'process.md'), 'utf8').split('\n').filter(l => /^\d\. /.test(l)).map(l => T.plain(l)).join('\n');
  return `Canon is a way to make software by describing it in plain English and having an AI write the code. The description is a folder of pages, canon/, that link to each other. What was built is in made/. Every line of a page can be checked, and is then true, not true, or something that nobody can tell.

How to work with it:
${steps}

Faults go onto the pages and not into the code. Never mend anything in made/: the next build replaces it. Find the line that caused the fault, change it or add one, and have it built again. \`canon guide process/faults\` says more.

A person decides about money, and about what nobody could tell. So don't use --yes, --trust, --replace or \`canon accept\` unless somebody has told you to. \`canon build\`, \`canon check\` and \`canon explain\` say what they cost at most before they start. If you are a worker yourself, you can't start them.

A page is Markdown: a title, an opening paragraph, and one point for each thing that has to be true. Change pages with any editor. A page belongs to the page whose folder it is in, or to the first one that links to it.

${Object.entries(COMMANDS).map(([k, [a, w]]) => `canon ${k} ${a}`.trimEnd() + `: ${w}`).join('\n')}

--json prints one JSON object. --in FOLDER works in another folder. The exit code is 0 when it was done, 1 when it wasn't, and 2 when the command wasn't understood.

Begin with \`canon status\`: it names the next step. More: \`canon guide process\`, \`canon guide process/large\`, \`canon guide mechanics/pages\`, \`canon guide process/checking\`.`;
}
