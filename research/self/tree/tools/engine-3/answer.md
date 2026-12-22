```js
// canon/engine.mjs
// Writes the description of an existing project, and spends a budget on finding out
// what the description still leaves out. See tree/mechanics/tools/engine.md.
//
//   node canon/engine.mjs FOLDER

import { spawn, fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const CHILD = '--canon-engine-child';

const TRIES = 1000;
const PROOF_BUILDS = 10;
const TRY_MS = 2000;
const START_MS = 10000;
const CRASH_LIMIT = 5;
const REAL_CRASH_LIMIT = 50;
const MAX_EXAMPLES = 24;
const MAX_ORDINARY = 16;
const USERS = ['ordinary', 'unusual'];
const FENCE = '`'.repeat(3);

// ───────────────────────── The child: runs code nobody has read ─────────────────────────

function seeded(n) {
  let a = (Math.imul(n + 1, 0x9e3779b1) ^ 0x5f356495) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function child() {
  const rawSend = process.send.bind(process);
  const exit = process.exit.bind(process);
  // Waiting for each message to leave means a later hang is blamed on the right try.
  const send = (message) => new Promise((done) => rawSend(message, () => done()));
  const describeError = (e) => {
    try { return String(e?.stack ?? e).slice(0, 1500); } catch { return 'unknown error'; }
  };
  process.on('disconnect', () => exit(0));
  process.once('message', async (job) => {
    try {
      const AsyncFunction = (async () => {}).constructor;
      const runner = await import(pathToFileURL(job.runner).href);
      const open = runner.open ?? runner.default?.open;
      const compiled = new Map();
      await send({ ready: true });
      for (let n = job.from; n < job.to; n++) {
        let message;
        try {
          const opened = await open(job.folder);
          try {
            if (job.check) {
              message = { n, did: '', saw: '' };
            } else {
              const names = Object.keys(opened.args ?? {});
              const key = names.join(',');
              if (!compiled.has(key)) compiled.set(key, new AsyncFunction('random', ...names, job.body));
              const visit = await compiled.get(key)(seeded(n), ...names.map((name) => opened.args[name]));
              const did = visit?.did;
              const saw = visit?.saw;
              if (typeof did !== 'string' || typeof saw !== 'string') {
                throw new Error('A visit must return { did, saw }, two strings.');
              }
              message = { n, did, saw };
            }
          } finally {
            await opened.close?.();
          }
        } catch (e) {
          message = { n, error: describeError(e) };
        }
        await send(message);
      }
    } catch (e) {
      await send({ fatal: describeError(e) });
    }
    exit(0);
  });
}

// ───────────────────────── The parent's side of running code ─────────────────────────

function limiter(size) {
  let active = 0;
  const waiting = [];
  return async (work) => {
    if (active >= size) await new Promise((go) => waiting.push(go));
    else active++;
    try {
      return await work();
    } finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  };
}

const pool = limiter(Math.max(2, os.availableParallelism?.() ?? os.cpus().length));

// Runs tries [0, count). A hole in `results` is a try that was not made.
async function runTries(job, count, crashLimit) {
  const results = new Array(count);
  let next = 0;
  let crashes = 0;
  if (crashLimit <= 0) return { results, crashes };
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'canon-run-'));
  try {
    while (next < count && crashes < crashLimit) {
      await new Promise((resolve) => {
        let finished = false;
        let timer;
        let heard = 0;
        const proc = fork(SELF, [CHILD], {
          cwd: scratch,
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          execArgv: ['--max-old-space-size=512'],
        });
        const finish = () => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          proc.kill('SIGKILL');
          resolve();
        };
        const crash = (reason) => {
          if (finished) return;
          results[next++] = { error: reason };
          crashes++;
          finish();
        };
        const watch = (ms) => {
          clearTimeout(timer);
          const seen = heard;
          timer = setTimeout(() => {
            // Let any message that is already waiting arrive first.
            setImmediate(() => { if (heard === seen) crash(`It had not ended after ${ms / 1000} seconds.`); });
          }, ms);
        };
        proc.on('message', (message) => {
          if (finished || !message || typeof message !== 'object') return;
          heard++;
          if (message.ready) return watch(TRY_MS);
          if (message.fatal) return crash(message.fatal);
          if (message.n !== next) return;
          results[next++] = message;
          if (message.error !== undefined) crashes++;
          if (next >= count || crashes >= crashLimit) finish();
          else watch(TRY_MS);
        });
        proc.on('error', (e) => crash(String(e.message)));
        proc.on('close', () => crash('It crashed.'));
        watch(START_MS);
        proc.send({ ...job, from: next, to: count }, () => {});
      });
    }
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
  return { results, crashes };
}

// ───────────────────────── Small helpers ─────────────────────────

const readText = async (file) => (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
const sum = (list) => list.reduce((a, b) => a + b, 0);
const money = (n) => `$${n.toFixed(4)}`;
const clip = (s, max = 4000) => (s.length > max ? `${s.slice(0, max)} […cut, ${s.length} characters in all]` : s);

async function writeAtomic(file, text) {
  await writeFile(`${file}.tmp`, text);
  await rename(`${file}.tmp`, file);
}

// Runs one builder or reader command. Never rejects.
async function ask(command, message) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'canon-ask-'));
  try {
    return await new Promise((resolve) => {
      const out = [];
      let errors = '';
      const proc = spawn(command, { shell: true, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
      proc.stdout.on('data', (d) => out.push(d));
      proc.stderr.on('data', (d) => { errors = (errors + d).slice(-1000); });
      proc.stdin.on('error', () => {});
      proc.on('error', (e) => resolve({ text: null, cost: 0, why: e.message }));
      proc.on('close', (code) => {
        let reply = null;
        try { reply = JSON.parse(Buffer.concat(out).toString('utf8').trim()); } catch { /* no answer */ }
        const cost = Number.isFinite(reply?.cost) && reply.cost > 0 ? reply.cost : 0;
        const good = code === 0 && typeof reply?.text === 'string' && Number.isFinite(reply?.cost);
        resolve({
          text: good ? reply.text.replace(/\r\n/g, '\n') : null,
          cost,
          why: good ? '' : `the command ended with ${code}. ${errors.trim()}`,
        });
      });
      proc.stdin.end(message);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

function codeBlocks(text) {
  const found = [];
  let fence = null;
  let lines = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^ {0,3}(`{3,}|~{3,})\s*(.*?)\s*$/);
    if (!fence) {
      if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
        fence = m[1];
        lines = [];
      }
    } else if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2]) {
      found.push(lines.join('\n'));
      fence = null;
    } else {
      lines.push(line);
    }
  }
  if (fence) found.push(lines.join('\n'));
  return found;
}

const longestBlock = (text) => codeBlocks(text).sort((a, b) => b.length - a.length)[0] ?? '';

function readJson(text) {
  if (!text) return null;
  const candidates = [longestBlock(text), text];
  for (const c of [...candidates]) candidates.push(c.slice(c.indexOf('{'), c.lastIndexOf('}') + 1));
  for (const c of candidates) {
    try {
      const value = JSON.parse(c);
      if (value && typeof value === 'object') return value;
    } catch { /* try the next */ }
  }
  return null;
}

function fenced(body) {
  const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map((s) => s.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${body.replace(/\n$/, '')}\n${fence}`;
}

const section = (title, body) => `## ${title}\n\n${fenced(body)}`;

async function words(page) {
  const file = path.join(path.dirname(SELF), 'tree', 'mechanics', 'tools', 'engine', `${page}.md`);
  const quoted = (await readText(file)).split('\n').filter((l) => l.startsWith('>'));
  if (!quoted.length) throw new Error(`There are no quoted lines in ${file}`);
  return quoted.map((l) => l.replace(/^> ?/, '')).join('\n');
}

// ───────────────────────── Changing the description ─────────────────────────

const bare = (line) => line.replace(/^\s*[-*]\s+/, '').trim();

function applyChange(description, change) {
  const line = bare(String(change.line ?? '').replace(/\s*\n\s*/g, ' '));
  if (!line) return description;
  const lines = description.replace(/\n+$/, '').split('\n');
  const exists = lines.some((l) => bare(l) === line);
  const old = change.replaces ? bare(String(change.replaces)) : '';
  const at = old ? lines.findIndex((l) => !l.startsWith('#') && bare(l) === old) : -1;

  if (at >= 0) {
    if (old === line) return description;
    if (exists) lines.splice(at, 1);
    else lines[at] = (lines[at].match(/^\s*[-*]\s+/)?.[0] ?? '') + line;
  } else {
    if (exists) return description;
    const head = lines.findIndex((l) => /^##\s+Rules\s*$/.test(l));
    if (head < 0) {
      lines.push('', '## Rules', '', `- ${line}`);
    } else {
      let end = head + 1;
      while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
      let last = end - 1;
      while (last > head && !lines[last].trim()) last--;
      if (last === head) lines.splice(head + 1, 0, '', `- ${line}`);
      else lines.splice(last + 1, 0, `- ${line}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

// ───────────────────────── Settings ─────────────────────────

async function loadSettings(folder) {
  const settings = JSON.parse(await readText(path.join(folder, 'engine.json')));
  const need = (ok, what) => { if (!ok) throw new Error(`engine.json: ${what}`); };
  need(Number.isFinite(settings.budget), '`budget` must be a number of dollars');
  need(Number.isInteger(settings.batch) && settings.batch > 0, '`batch` must be a whole number above 0');
  need(['ordinary', 'unusual'].includes(settings.detail), '`detail` must be "ordinary" or "unusual"');
  need(Number.isFinite(settings.close), '`close` must be a percentage');
  need(typeof settings.ask === 'string', '`ask` is missing');
  need(typeof settings.file === 'string' && settings.file, '`file` is missing');
  need(Array.isArray(settings.builders) && settings.builders.length
    && settings.builders.every((b) => b.name && b.command), '`builders` must list names and commands');
  need(settings.reader?.command, '`reader` needs a command');
  need(settings.runner, '`runner` is missing');
  need(settings.real, '`real` is missing');
  settings.starts = settings.starts?.length ? settings.starts : [{ name: 'plain', text: '' }];
  settings.runner = path.resolve(folder, settings.runner);
  settings.real = path.resolve(folder, settings.real);
  return settings;
}

// ───────────────────────── The real project ─────────────────────────

// Does every try twice with the real project. A try that does not repeat is left out.
async function tryReal(settings, users) {
  const truth = {};
  const problems = [];
  for (const user of USERS) {
    const job = { runner: settings.runner, folder: settings.real, body: users[user] };
    const first = await pool(() => runTries(job, TRIES, REAL_CRASH_LIMIT));
    const second = await pool(() => runTries(job, TRIES, REAL_CRASH_LIMIT));
    truth[user] = Array.from({ length: TRIES }, (_, n) => {
      const a = first.results[n];
      const b = second.results[n];
      const same = a && b && a.error === undefined && b.error === undefined && a.did === b.did && a.saw === b.saw;
      return same ? { did: a.did, saw: a.saw } : null;
    });
    const error = [...first.results, ...second.results].find((r) => r?.error !== undefined)?.error;
    const usable = truth[user].filter(Boolean).length;
    if (first.crashes > CRASH_LIMIT || second.crashes > CRASH_LIMIT) {
      problems.push(`The ${user} user failed on many visits to the real program:\n${error}`);
    } else if (usable < TRIES / 2) {
      problems.push(`The ${user} user saw something different on most visits when they were repeated on the real program. `
        + `Get all chance from random, and leave out what changes by itself.${error ? `\n${error}` : ''}`);
    }
  }
  return { truth, problem: problems.join('\n\n') };
}

// ───────────────────────── Getting ready ─────────────────────────

async function getReady(folder, settings) {
  const ready = path.join(folder, 'ready');
  await mkdir(ready, { recursive: true });
  const description = await readText(path.join(folder, 'description.md'));
  const use = await readText(path.join(folder, 'use.md'));
  const real = await readText(path.join(settings.real, settings.file));
  let cost = 0;

  const consult = async (name, message) => {
    await writeFile(path.join(ready, `${name.replace('#', '-message')}.md`), message);
    const reply = await ask(settings.reader.command, message);
    await writeFile(path.join(ready, `${name.replace('#', '-answer')}.md`), reply.text ?? '');
    cost += reply.cost;
    return reply;
  };

  const describeMessage = [
    await words('describe'),
    section('The description so far', description),
    section(`The real program, ${settings.file}`, real),
  ].join('\n\n');
  const usersMessage = [
    await words('users'),
    section('How the program is used from code', use),
    section('The description', description),
    section(`The real program, ${settings.file}`, real),
  ].join('\n\n');

  console.log('Getting ready: asking for the first description and two pretend users.');

  const getRules = async () => {
    const reply = await consult('describe#', describeMessage);
    if (reply.text === null) throw new Error(`The reader gave no description: ${reply.why}`);
    const block = longestBlock(reply.text) || reply.text;
    const rules = block.split('\n').filter((l) => /^\s*- /.test(l)).map(bare);
    if (!rules.length) throw new Error('The reader returned no rules. See ready/describe-answer.md.');
    return rules;
  };

  const getUsers = async () => {
    let message = usersMessage;
    let problem = '';
    for (const suffix of ['', '-2']) {
      const file = (kind) => path.join(ready, `users-${kind}${suffix}.md`);
      await writeFile(file('message'), message);
      const reply = await ask(settings.reader.command, message);
      await writeFile(file('answer'), reply.text ?? '');
      cost += reply.cost;
      const users = readJson(reply.text);
      let truth;
      if (reply.text === null) {
        problem = `The reader gave no answer: ${reply.why}`;
      } else if (typeof users?.ordinary !== 'string' || typeof users?.unusual !== 'string') {
        problem = 'The answer was not one JSON object with the strings "ordinary" and "unusual".';
      } else {
        ({ truth, problem } = await tryReal(settings, users));
        if (!problem) return { users: { ordinary: users.ordinary, unusual: users.unusual }, truth };
      }
      message = [
        usersMessage,
        section('Your last answer', reply.text ?? ''),
        section('What went wrong with it', problem),
      ].join('\n\n');
    }
    throw new Error(`The pretend users do not work on the real project.\n${problem}`);
  };

  // Both are asked at once. Let both finish before giving up on either.
  const [rules, users] = await Promise.allSettled([getRules(), getUsers()]);
  if (rules.status === 'rejected') throw rules.reason;
  if (users.status === 'rejected') throw users.reason;

  let next = description;
  for (const line of rules.value) next = applyChange(next, { line });
  await writeAtomic(path.join(folder, 'description.md'), next);
  await writeFile(path.join(ready, 'users.json'), JSON.stringify(users.value.users, null, 2));
  return { cost, truth: users.value.truth };
}

// ───────────────────────── Choosing ─────────────────────────

function tally(log, key) {
  const stats = new Map();
  for (const build of log.turns.flatMap((t) => t.builds)) {
    const s = stats.get(build[key]) ?? { builds: 0, cost: 0, points: 0, dearest: 0 };
    s.builds++;
    s.cost += build.cost;
    s.points += build.points;
    s.dearest = Math.max(s.dearest, build.cost);
    stats.set(build[key], s);
  }
  return stats;
}

const builderScore = (s) => (s ? s.points / Math.max(s.cost, 1e-9) : 0);
const startScore = (s) => (s ? s.points / s.builds : 0);

// The highest score, where each earlier choice in this turn has halved it.
function best(candidates, score, uses) {
  const value = (c) => score(c) * 0.5 ** (uses.get(c.name) ?? 0);
  return [...candidates].sort((a, b) => value(b) - value(a) || (uses.get(a.name) ?? 0) - (uses.get(b.name) ?? 0))[0];
}

function chooseBuilders(settings, log, proof, allowNew) {
  const { builders, batch } = settings;
  if (proof) return Array(PROOF_BUILDS).fill(builders[0]);
  if (!log.turns.length) return Array.from({ length: batch }, (_, i) => builders[i % builders.length]);
  const stats = tally(log, 'builder');
  const tried = builders.filter((b) => stats.has(b.name));
  const untried = builders.find((b) => !stats.has(b.name));
  const chosen = [];
  const uses = new Map();
  const take = (b) => {
    chosen.push(b);
    uses.set(b.name, (uses.get(b.name) ?? 0) + 1);
  };
  if (untried && (allowNew || !tried.length)) take(untried);
  while (chosen.length < batch) {
    take(tried.length ? best(tried, (b) => builderScore(stats.get(b.name)), uses) : untried);
  }
  return chosen;
}

function chooseStarts(settings, log, proof, count) {
  const { starts } = settings;
  if (proof) return Array.from({ length: count }, (_, i) => starts[i % starts.length]);
  const stats = tally(log, 'start');
  const untried = starts.filter((s) => !stats.has(s.name));
  const uses = new Map();
  return Array.from({ length: count }, () => {
    const start = untried.shift() ?? best(starts, (s) => startScore(stats.get(s.name)), uses);
    uses.set(start.name, (uses.get(start.name) ?? 0) + 1);
    return start;
  });
}

function expectedCost(log, builders) {
  const stats = tally(log, 'builder');
  const dearest = Math.max(0, ...[...stats.values()].map((s) => s.dearest));
  const builds = sum(builders.map((b) => {
    const s = stats.get(b.name);
    return s ? s.cost / s.builds : 5 * dearest;
  }));
  const readings = [];
  let before = log.ready;
  for (const turn of log.turns) {
    if (turn.examples > 0) readings.push(Math.max(0, turn.spent - before - sum(turn.builds.map((b) => b.cost))));
    before = turn.spent;
  }
  const reader = readings.length ? sum(readings) / readings.length : log.ready / 2;
  return builds + reader;
}

// The builders for the next turn, or null if it would be too dear.
function planTurn(settings, log, proof) {
  const spent = log.turns.at(-1)?.spent ?? log.ready;
  const fits = (builders) => spent + expectedCost(log, builders) <= settings.budget + 1e-9;
  for (const allowNew of [true, false]) {
    const builders = chooseBuilders(settings, log, proof, allowNew);
    if (fits(builders)) return builders;
  }
  return null;
}

// ───────────────────────── Stopping ─────────────────────────

function closeEnough(turn, settings) {
  const working = turn.builds.filter((b) => b.works);
  return working.length >= 2 && working.every((b) => b.ordinary <= settings.close
    && (settings.detail === 'ordinary' || b.unusual <= settings.close));
}

const proofNext = (log, settings) => {
  const last = log.turns.at(-1);
  return Boolean(last && !last.proof && closeEnough(last, settings));
};

// A proof that ended the run was never explained, so it says nothing about being stuck.
const unexplained = (turn) => turn.proof && turn.examples === 0
  && turn.builds.some((b) => b.works && (b.ordinary > 0 || b.unusual > 0));

function stopReason(log, settings) {
  const last = log.turns.at(-1);
  if (!last) return null;
  if (last.proof && closeEnough(last, settings)) return 'settled';
  if (proofNext(log, settings)) return null;
  const two = log.turns.slice(-2);
  if (two.length === 2 && two.every((t) => !t.changed.length && !unexplained(t))) return 'stuck';
  return null;
}

// ───────────────────────── One turn ─────────────────────────

async function compare(settings, users, truth, build) {
  build.results = {};
  build.works = false;
  if (build.hasCode) {
    const opening = await pool(() => runTries(
      { runner: settings.runner, folder: build.dir, check: true }, 1, 1));
    build.works = opening.results[0]?.error === undefined;
  }
  let crashes = 0;
  for (const user of USERS) {
    if (!build.works) {
      build[user] = 100;
      continue;
    }
    const run = await pool(() => runTries(
      { runner: settings.runner, folder: build.dir, body: users[user] }, TRIES, CRASH_LIMIT - crashes));
    crashes += run.crashes;
    build.results[user] = run.results;
    let counted = 0;
    let differs = 0;
    truth[user].forEach((real, n) => {
      if (!real) return;
      counted++;
      if (differsFrom(real, run.results[n])) differs++;
    });
    build[user] = counted ? (100 * differs) / counted : 0;
  }
}

const differsFrom = (real, got) => !got || got.error !== undefined || got.did !== real.did || got.saw !== real.saw;
const answerKey = (got) => (!got || got.error !== undefined ? 'crashed' : `${got.did}\u0000${got.saw}`);

function givePoints(builds, truth) {
  for (const build of builds) build.points = 0;
  const working = builds.filter((b) => b.works);
  for (const user of USERS) {
    truth[user].forEach((real, n) => {
      if (!real) return;
      const answers = new Map();
      for (const build of working) {
        const key = answerKey(build.results[user][n]);
        if (!answers.has(key)) answers.set(key, []);
        answers.get(key).push(build);
      }
      const ordered = [...answers].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
      for (const [, givers] of ordered.slice(1)) {
        for (const build of givers) build.points += 1 / givers.length;
      }
    });
  }
}

function chooseExamples(builds, truth) {
  const working = builds.filter((b) => b.works);
  const chosen = [];
  const seen = new Set();
  for (const user of USERS) {
    const limit = user === 'ordinary' ? MAX_ORDINARY : MAX_EXAMPLES;
    // A try that was not made, after too many crashes, cannot be shown.
    const queues = working.map((build) => truth[user]
      .map((real, n) => ({ user, n, real }))
      .filter(({ real, n }) => real && build.results[user][n] && differsFrom(real, build.results[user][n]))
      .sort((a, b) => a.real.did.length - b.real.did.length || a.n - b.n));
    const at = queues.map(() => 0);
    let more = true;
    while (more && chosen.length < limit) {
      more = false;
      queues.forEach((queue, q) => {
        if (chosen.length >= limit) return;
        while (at[q] < queue.length && seen.has(queue[at[q]].real.did)) at[q]++;
        if (at[q] >= queue.length) return;
        const example = queue[at[q]++];
        seen.add(example.real.did);
        chosen.push(example);
        more = true;
      });
    }
  }
  return chosen;
}

const oneLine = (s) => clip(s.includes('\n') ? JSON.stringify(s) : s, 2000);

function showExample({ user, n, real }, number, builds) {
  const answers = new Map();
  for (const build of builds.filter((b) => b.works)) {
    const got = build.results[user][n];
    if (!got || !differsFrom(real, got)) continue;
    const key = answerKey(got);
    const entry = answers.get(key) ?? { got, count: 0 };
    entry.count++;
    answers.set(key, entry);
  }
  const parts = [
    `### Example ${number} (${user} user)`,
    `What was done: ${oneLine(real.did)}`,
    `The real program showed:\n\n${fenced(clip(real.saw))}`,
  ];
  for (const { got, count } of [...answers.values()].sort((a, b) => b.count - a.count)) {
    const who = `${count} ${count === 1 ? 'build' : 'builds'}`;
    if (got.error !== undefined) {
      parts.push(`${who} crashed or did not end.`);
    } else {
      const done = got.did === real.did ? '' : `, where what was done became: ${oneLine(got.did)}\nIt`;
      parts.push(`${who}${done} showed:\n\n${fenced(clip(got.saw))}`);
    }
  }
  return parts.join('\n\n');
}

async function oneTurn(folder, settings, log, users, truth, builders, proof) {
  const number = log.turns.length + 1;
  const dir = path.join(folder, 'turns', String(number));
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const description = await readText(path.join(folder, 'description.md'));
  await writeFile(path.join(dir, 'description.md'), description);
  let spent = log.turns.at(-1)?.spent ?? log.ready;

  // 1. Build
  const starts = chooseStarts(settings, log, proof, builders.length);
  console.log(`Turn ${number}${proof ? ' (proof)' : ''}: ${builders.length} builds.`);
  const builds = await Promise.all(builders.map(async (builder, i) => {
    const start = starts[i];
    const buildDir = path.join(dir, String(i + 1));
    await mkdir(buildDir, { recursive: true });
    const message = [start.text, settings.ask, description].filter(Boolean).join('\n\n');
    await writeFile(path.join(buildDir, 'message.md'), message);
    const reply = await ask(builder.command, message);
    await writeFile(path.join(buildDir, 'answer.md'), reply.text ?? '');
    const code = longestBlock(reply.text ?? '');
    const hasCode = Boolean(code.trim());
    if (hasCode) {
      const target = path.join(buildDir, settings.file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, `${code}\n`);
    }
    return {
      id: `${number}/${i + 1}`, builder: builder.name, start: start.name, cost: reply.cost, dir: buildDir, hasCode,
    };
  }));
  spent += sum(builds.map((b) => b.cost));

  // 2. Compare
  await Promise.all(builds.map((build) => compare(settings, users, truth, build)));
  givePoints(builds, truth);

  const turn = {
    turn: number,
    proof,
    spent,
    builds: builds.map(({ id, builder, start, cost, works, points, ordinary, unusual }) => (
      { id, builder, start, cost, works, points, ordinary, unusual })),
    examples: 0,
    changed: [],
    offered: [],
  };

  // 3. Stop?
  let next = description;
  if (!(proof && closeEnough(turn, settings))) {
    // 4. Explain
    const examples = chooseExamples(builds, truth);
    turn.examples = examples.length;
    if (examples.length) {
      const message = [
        await words('explain'),
        section('The description', description),
        section(`The real program, ${settings.file}`, await readText(path.join(settings.real, settings.file))),
        `## The examples\n\n${examples.map((e, i) => showExample(e, i + 1, builds)).join('\n\n')}`,
      ].join('\n\n');
      await writeFile(path.join(dir, 'reader-message.md'), message);
      const reply = await ask(settings.reader.command, message);
      await writeFile(path.join(dir, 'reader-answer.md'), reply.text ?? '');
      turn.spent += reply.cost;
      const answer = readJson(reply.text);
      if (!Array.isArray(answer?.changes)) {
        console.log(`  The reader gave no usable answer. ${reply.why}`);
      }

      // 5. Decide
      for (const raw of Array.isArray(answer?.changes) ? answer.changes : []) {
        if (typeof raw?.line !== 'string' || !bare(raw.line)) continue;
        const change = {
          line: bare(raw.line.replace(/\s*\n\s*/g, ' ')),
          ...(typeof raw.replaces === 'string' && raw.replaces.trim() ? { replaces: raw.replaces } : {}),
          examples: (Array.isArray(raw.examples) ? raw.examples : [])
            .map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= examples.length),
        };
        const onlyUnusual = change.examples.length > 0
          && change.examples.every((n) => examples[n - 1].user === 'unusual');
        if (settings.detail === 'ordinary' && onlyUnusual) {
          turn.offered.push(change);
          continue;
        }
        const after = applyChange(next, change);
        if (after !== next) turn.changed.push(change);
        next = after;
      }
    }
  }

  if (next !== description) await writeAtomic(path.join(folder, 'description.md'), next);
  log.turns.push(turn);
  log.spent = turn.spent;
  const working = turn.builds.filter((b) => b.works);
  const worst = (user) => (working.length ? `${Math.max(...working.map((b) => b[user])).toFixed(1)}%` : '-');
  console.log(`  ${working.length} of ${turn.builds.length} work. Worst differences: ordinary ${worst('ordinary')}, `
    + `unusual ${worst('unusual')}. ${turn.changed.length} changes, ${turn.offered.length} offered. `
    + `Spent ${money(turn.spent)}.`);
}

// ───────────────────────── The report ─────────────────────────

const STOPPED = {
  settled: 'Settled: the builds are close enough to the real project, and ten more agreed.',
  stuck: 'Stuck: two turns in a row led to no change in the description.',
  budget: 'Out of budget: another turn was expected to cost more than is left.',
};

async function writeReport(folder, settings, log) {
  const out = ['# Engine report', ''];
  out.push(STOPPED[log.stopped] ?? 'Still running, or interrupted.', '');

  out.push('## How close the builds are', '',
    `Each figure is the share of visits on which a working build differs from the real project: the average, `
    + `then the worst. Close enough means no more than ${settings.close}% for `
    + `${settings.detail === 'ordinary' ? 'the ordinary user' : 'both users'}.`, '',
    '| Turn | Builds that work | Ordinary | Unusual | Lines changed | Spent |',
    '| --- | --- | --- | --- | --- | --- |');
  for (const turn of log.turns) {
    const working = turn.builds.filter((b) => b.works);
    const figure = (user) => (working.length
      ? `${(sum(working.map((b) => b[user])) / working.length).toFixed(1)}% / `
        + `${Math.max(...working.map((b) => b[user])).toFixed(1)}%`
      : '-');
    out.push(`| ${turn.turn}${turn.proof ? ' (proof)' : ''} | ${working.length} of ${turn.builds.length} `
      + `| ${figure('ordinary')} | ${figure('unusual')} | ${turn.changed.length} | ${money(turn.spent)} |`);
  }

  const shown = async (turn, change) => {
    const message = await readText(path.join(folder, 'turns', String(turn), 'reader-message.md')).catch(() => '');
    return change.examples.slice(0, 3).map((n) => {
      const found = message.match(new RegExp(`^### Example ${n} \\((\\w+) user\\)\\n\\nWhat was done: (.*)$`, 'm'));
      return found ? `  - Shown by example ${n}, ${found[1]}: ${clip(found[2], 200)}` : `  - Shown by example ${n}`;
    });
  };
  for (const [title, key, empty] of [
    ['What was added', 'changed', 'Nothing yet.'],
    ['Offered to you', 'offered', 'Nothing.'],
  ]) {
    out.push('', `## ${title}`, '');
    if (key === 'offered') {
      out.push('Only unusual use showed these, so they were not made. Add any that you care about to the description.', '');
    }
    const listed = new Set();
    for (const turn of log.turns) {
      for (const change of turn[key]) {
        if (key === 'offered' && listed.has(change.line)) continue;
        listed.add(change.line);
        out.push(`- Turn ${turn.turn}: ${change.line}`);
        if (change.replaces) out.push(`  - In place of: ${bare(change.replaces)}`);
        out.push(...await shown(turn.turn, change));
      }
    }
    if (!listed.size) out.push(empty);
  }

  const readyCost = log.ready;
  const buildCost = sum(log.turns.flatMap((t) => t.builds.map((b) => b.cost)));
  out.push('', '## What it cost', '',
    `${money(log.spent)} of a budget of ${money(settings.budget)}: ${money(readyCost)} to get ready, `
    + `${money(buildCost)} for builds and ${money(Math.max(0, log.spent - readyCost - buildCost))} for explaining.`);

  out.push('', '## Builders', '', '| Builder | Builds | Cost | Points | Points per dollar |', '| --- | --- | --- | --- | --- |');
  for (const [name, s] of tally(log, 'builder')) {
    out.push(`| ${name} | ${s.builds} | ${money(s.cost)} | ${s.points.toFixed(1)} `
      + `| ${s.cost > 0 ? builderScore(s).toFixed(1) : 'free'} |`);
  }
  out.push('', '## Starts', '', '| Start | Builds | Points | Points per build |', '| --- | --- | --- | --- |');
  for (const [name, s] of tally(log, 'start')) {
    out.push(`| ${name} | ${s.builds} | ${s.points.toFixed(1)} | ${startScore(s).toFixed(1)} |`);
  }
  await writeFile(path.join(folder, 'report.md'), `${out.join('\n')}\n`);
}

// ───────────────────────── The whole run ─────────────────────────

async function main() {
  const given = process.argv[2];
  if (!given) throw new Error('Use: node canon/engine.mjs FOLDER');
  const folder = path.resolve(given);
  const settings = await loadSettings(folder);
  const logFile = path.join(folder, 'log.json');
  const save = async (log) => {
    await writeAtomic(logFile, `${JSON.stringify(log, null, 2)}\n`);
    await writeReport(folder, settings, log);
  };

  let log;
  let users;
  let truth;
  if (existsSync(logFile)) {
    log = JSON.parse(await readText(logFile));
  } else {
    const ready = await getReady(folder, settings);
    truth = ready.truth;
    log = { ready: ready.cost, spent: ready.cost, stopped: null, turns: [] };
    await save(log);
  }

  let reason;
  for (;;) {
    reason = stopReason(log, settings);
    if (reason) break;
    const proof = proofNext(log, settings);
    const builders = planTurn(settings, log, proof);
    if (!builders) {
      reason = 'budget';
      break;
    }
    log.stopped = null;
    users ??= JSON.parse(await readText(path.join(folder, 'ready', 'users.json')));
    if (!truth) {
      const real = await tryReal(settings, users);
      if (real.problem) throw new Error(`The pretend users no longer work on the real project.\n${real.problem}`);
      truth = real.truth;
    }
    await oneTurn(folder, settings, log, users, truth, builders, proof);
    await save(log);
  }

  log.stopped = reason;
  await save(log);
  console.log(`${STOPPED[reason]}\nSee ${path.join(folder, 'report.md')}`);
}

if (process.argv[2] === CHILD && process.send) {
  child();
} else {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
```
