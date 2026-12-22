```js
#!/usr/bin/env node
// Engine: describes an existing project, and spends a budget on finding out
// what the description still leaves out. See mechanics/tools/engine.md.
//
//   node canon/engine.mjs FOLDER

import { spawn, fork } from 'node:child_process';
import { readFile, writeFile, mkdir, mkdtemp, rm, rename } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir, availableParallelism } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const PAGES = join(dirname(SELF), 'tree', 'mechanics', 'tools', 'engine');
const USERS = ['ordinary', 'unusual'];
const TRIES = 1000;
const TRY_MS = 2000;
const OPEN_MS = 10_000;
const START_MS = 30_000;
const COMMAND_MS = 30 * 60_000;
const MAX_FAILURES = 5;
const MAX_EXAMPLES = 24;
const MAX_ORDINARY = 16;
const CRASHED = 'crashed or did not finish';

// ---------------------------------------------------------------------------
// The worker: runs untrusted code in its own process
// ---------------------------------------------------------------------------

function seeded(n) {
  let a = (Math.imul(n + 1, 0x9e3779b1) ^ 0x5bf03635) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function errorText(error) {
  try {
    return String(error?.stack || error).slice(0, 1500);
  } catch {
    return 'an error that cannot be shown';
  }
}

function worker() {
  const send = process.send.bind(process);
  const exit = process.exit.bind(process);
  const tell = (message) => new Promise((done) => send(message, done));
  const AsyncFunction = (async () => {}).constructor;

  const die = async (error) => {
    await tell({ type: 'died', error: errorText(error) });
    exit(1);
  };
  process.on('uncaughtException', die);
  process.on('unhandledRejection', die);
  process.on('disconnect', () => exit(0));

  process.once('message', async ({ runner, folder, bodies, jobs, check }) => {
    let open;
    try {
      const module = await import(pathToFileURL(runner).href);
      open = module.open ?? module.default?.open;
      if (typeof open !== 'function') throw new Error('the runner has no open()');
    } catch (error) {
      await tell({ type: 'broken', error: errorText(error) });
      return;
    }
    await tell({ type: 'ready' });

    if (check) {
      try {
        const opened = await open(folder);
        try { await opened.close?.(); } catch { /* closing is not the test */ }
        await tell({ type: 'opened' });
      } catch (error) {
        await tell({ type: 'unopenable', error: errorText(error) });
      }
      return;
    }

    const compiled = new Map();
    for (const [user, n] of jobs) {
      let result;
      try {
        const opened = await open(folder);
        try {
          const args = opened.args ?? {};
          const names = Object.keys(args);
          const key = `${user} ${names.join(',')}`;
          if (!compiled.has(key)) compiled.set(key, new AsyncFunction('random', ...names, bodies[user]));
          const value = await compiled.get(key)(seeded(n), ...names.map((name) => args[name]));
          if (typeof value?.did !== 'string' || typeof value?.saw !== 'string') {
            throw new Error('the pretend user did not return { did, saw } as two strings');
          }
          result = { did: value.did.slice(0, 20_000), saw: value.saw.slice(0, 20_000) };
        } finally {
          try { await opened.close?.(); } catch { /* closing is not the test */ }
        }
      } catch (error) {
        result = { crash: errorText(error) };
      }
      await tell({ type: 'result', result });
    }
  });
}

// ---------------------------------------------------------------------------
// Running workers
// ---------------------------------------------------------------------------

const live = new Set();
const temporary = new Set();

function killTree(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

async function scratch() {
  const path = await mkdtemp(join(tmpdir(), 'engine-'));
  temporary.add(path);
  return path;
}

async function discard(path) {
  await rm(path, { recursive: true, force: true }).catch(() => {});
  temporary.delete(path);
}

// Starts one worker. `handle` receives its messages and calls `finish` when done.
async function session(init, handle) {
  const cwd = await scratch();
  try {
    return await new Promise((done) => {
      const child = fork(SELF, ['--worker'], {
        cwd,
        detached: true,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        serialization: 'advanced',
        execArgv: ['--max-old-space-size=512'],
      });
      live.add(child);
      let timer;
      let over = false;
      let lastError = '';
      const finish = (value) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        killTree(child);
        live.delete(child);
        done(value);
      };
      const wait = (ms) => {
        clearTimeout(timer);
        timer = setTimeout(() => handle({ type: 'gone', error: `no answer within ${ms / 1000} seconds` }, finish, wait), ms);
      };
      child.on('message', (message) => {
        if (over || !message || typeof message !== 'object') return;
        if (message.type === 'died') lastError = message.error;
        else handle(message, finish, wait);
      });
      const gone = (why) => {
        if (!over) handle({ type: 'gone', error: lastError || why }, finish, wait);
      };
      child.on('error', (error) => gone(errorText(error)));
      child.on('exit', () => setImmediate(() => gone('the process ended')));
      wait(START_MS);
      child.send(init, () => {});
    });
  } finally {
    await discard(cwd);
  }
}

// Can the build be opened at all?
function canOpen(runner, folder) {
  return session({ runner, folder, check: true }, (message, finish, wait) => {
    if (message.type === 'ready') wait(OPEN_MS);
    else if (message.type === 'opened') finish({ ok: true });
    else finish({ ok: false, error: message.error });
  });
}

// Makes every try. Gives one result for each job: { did, saw }, { crash } or { skipped }.
async function runTries(runner, folder, bodies, jobs) {
  const results = [];
  let failures = 0;
  let firstError = '';
  const fail = (error) => {
    failures += 1;
    firstError ||= error;
    results.push({ crash: error });
  };
  while (results.length < jobs.length && failures < MAX_FAILURES) {
    let ready = false;
    await session({ runner, folder, bodies, jobs: jobs.slice(results.length) }, (message, finish, wait) => {
      if (message.type === 'ready') {
        ready = true;
        wait(TRY_MS);
      } else if (message.type === 'result' && ready) {
        if (message.result.crash !== undefined) fail(message.result.crash);
        else results.push(message.result);
        if (results.length >= jobs.length || failures >= MAX_FAILURES) finish();
        else wait(TRY_MS);
      } else {
        fail(message.error || 'the process ended');
        finish();
      }
    });
  }
  while (results.length < jobs.length) results.push({ skipped: true });
  return { results, failures, error: firstError };
}

async function atOnce(items, limit, work) {
  const out = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

const keyOf = (result) => (result.crash !== undefined || result.skipped ? CRASHED : `${result.did}\u0000${result.saw}`);

// Uses the real project twice. Keeps the tries on which it shows the same thing.
async function baseline(settings, bodies) {
  const jobs = USERS.flatMap((user) => Array.from({ length: TRIES }, (_, n) => [user, n]));
  const runs = [];
  for (let pass = 0; pass < 2; pass++) {
    const run = await runTries(settings.runner, settings.real, bodies, jobs);
    if (run.failures >= MAX_FAILURES) {
      return { error: `The pretend users failed on the real project. The first failure was:\n${run.error}` };
    }
    runs.push(run.results);
  }
  const kept = [];
  const real = [];
  jobs.forEach((job, i) => {
    const [a, b] = [runs[0][i], runs[1][i]];
    if (a.crash === undefined && b.crash === undefined && keyOf(a) === keyOf(b)) {
      kept.push(job);
      real.push(a);
    }
  });
  for (const user of USERS) {
    const stable = kept.filter(([u]) => u === user).length;
    if (stable < TRIES / 2) {
      return {
        error: `The ${user} user showed the same thing twice on only ${stable} of ${TRIES} tries with the real project. `
          + 'Take all chance from random, and leave out anything that changes by itself.',
      };
    }
  }
  return { jobs: kept, real };
}

// ---------------------------------------------------------------------------
// Asking the AI
// ---------------------------------------------------------------------------

async function ask(command, message) {
  const cwd = await scratch();
  try {
    const { code, out, err } = await new Promise((done) => {
      const child = spawn(command, { shell: true, cwd, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
      live.add(child);
      const out = [];
      const err = [];
      const timer = setTimeout(() => killTree(child), COMMAND_MS);
      const end = (code, extra = '') => {
        clearTimeout(timer);
        live.delete(child);
        done({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') + extra });
      };
      child.stdout.on('data', (chunk) => out.push(chunk));
      child.stderr.on('data', (chunk) => err.push(chunk));
      child.on('error', (error) => end(1, error.message));
      child.on('close', (code) => end(code));
      child.stdin.on('error', () => {});
      child.stdin.end(message);
    });
    let reply;
    try { reply = JSON.parse(out.trim()); } catch { /* handled below */ }
    const cost = Number.isFinite(reply?.cost) && reply.cost >= 0 ? reply.cost : 0;
    if (code !== 0 || typeof reply?.text !== 'string') {
      return { text: null, cost, error: (err || out || `exit code ${code}`).trim().slice(0, 2000) };
    }
    return { text: reply.text, cost };
  } finally {
    await discard(cwd);
  }
}

function codeBlocks(text) {
  const blocks = [];
  let fence = null;
  let lines = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!fence) {
      const open = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (open) {
        fence = open[1];
        lines = [];
      }
    } else {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) {
        blocks.push(lines.join('\n'));
        fence = null;
      } else lines.push(line);
    }
  }
  if (fence && lines.length) blocks.push(lines.join('\n'));
  return blocks;
}

const longest = (blocks) => blocks.reduce((best, block) => (block.length > best.length ? block : best), '');

function jsonFrom(text) {
  const whole = String(text ?? '');
  const candidates = [...codeBlocks(whole), whole, whole.slice(whole.indexOf('{'), whole.lastIndexOf('}') + 1)];
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate.trim());
      if (value && typeof value === 'object') return value;
    } catch { /* try the next */ }
  }
  return null;
}

async function words(name) {
  const page = await readFile(join(PAGES, name), 'utf8');
  return page.split(/\r?\n/).filter((line) => line.startsWith('>')).map((line) => line.replace(/^> ?/, '')).join('\n').trim();
}

function fenced(text) {
  const runs = text.match(/`+/g) ?? [];
  const fence = '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
  return `${fence}\n${text.replace(/\n$/, '')}\n${fence}`;
}

const part = (heading, text) => `# ${heading}\n\n${text.trim()}`;
const message = (...parts) => `${parts.join('\n\n')}\n`;

// ---------------------------------------------------------------------------
// The description
// ---------------------------------------------------------------------------

const bare = (line) => line.trim().replace(/^[-*]\s+/, '').trim();
const oneLine = (line) => bare(String(line).replace(/\s*\n\s*/g, ' '));

function addRule(description, rule) {
  const lines = description.replace(/\s+$/, '').split('\n');
  let head = lines.findIndex((line) => /^##\s+Rules\s*$/.test(line));
  if (head < 0) {
    if (lines.length === 1 && lines[0] === '') lines.length = 0;
    else lines.push('');
    lines.push('## Rules');
    head = lines.length - 1;
  }
  let end = head + 1;
  while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
  let last = end - 1;
  while (last > head && !lines[last].trim()) last--;
  lines.splice(last + 1, 0, ...(last === head ? ['', `- ${rule}`] : [`- ${rule}`]));
  return `${lines.join('\n')}\n`;
}

// Returns the new description, which is unchanged if there was nothing to do.
function applyChange(description, change) {
  const line = oneLine(change.line);
  const lines = description.split('\n');
  const there = lines.some((l) => bare(l) === line);
  if (change.replaces) {
    const old = oneLine(change.replaces);
    const at = lines.findIndex((l) => bare(l) === old);
    if (at >= 0 && old !== line) {
      if (there) lines.splice(at, 1);
      else lines[at] = `${lines[at].match(/^\s*(?:[-*]\s+)?/)[0]}${line}`;
      return lines.join('\n');
    }
  }
  return there ? description : addRule(description, line);
}

// ---------------------------------------------------------------------------
// Settings and files
// ---------------------------------------------------------------------------

async function readSettings(folder) {
  const s = JSON.parse(await readFile(join(folder, 'engine.json'), 'utf8'));
  const need = (ok, what) => { if (!ok) throw new Error(`engine.json: ${what}`); };
  const command = (c) => typeof c?.name === 'string' && typeof c?.command === 'string';
  need(Number.isFinite(s.budget), 'budget must be a number of dollars');
  need(Number.isInteger(s.batch) && s.batch > 0, 'batch must be a whole number above zero');
  need(s.detail === 'ordinary' || s.detail === 'unusual', 'detail must be "ordinary" or "unusual"');
  need(Number.isFinite(s.close), 'close must be a percentage');
  need(typeof s.ask === 'string', 'ask is missing');
  need(typeof s.file === 'string' && s.file, 'file is missing');
  need(Array.isArray(s.builders) && s.builders.length && s.builders.every(command), 'builders must be a list of { name, command }');
  need(command(s.reader), 'reader must be { name, command }');
  need(typeof s.runner === 'string', 'runner is missing');
  need(typeof s.real === 'string', 'real is missing');
  return {
    ...s,
    starts: s.starts?.length ? s.starts : [{ name: 'none', text: '' }],
    runner: resolve(folder, s.runner),
    real: resolve(folder, s.real),
  };
}

const readOr = (path, fallback) => readFile(path, 'utf8').catch((error) => {
  if (error.code === 'ENOENT') return fallback;
  throw error;
});

async function writeSafely(path, text) {
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
}

const saveLog = (folder, log) => writeSafely(join(folder, 'log.json'), `${JSON.stringify(log, null, 2)}\n`);
const money = (n) => `$${n.toFixed(n !== 0 && Math.abs(n) < 0.1 ? 4 : 2)}`;

// ---------------------------------------------------------------------------
// Getting ready
// ---------------------------------------------------------------------------

async function getReady(folder, settings, use, program) {
  const ready = join(folder, 'ready');
  await mkdir(ready, { recursive: true });
  const descriptionPath = join(folder, 'description.md');
  const description = await readFile(descriptionPath, 'utf8');
  const programPart = part(`The real program (${settings.file})`, fenced(program));
  let cost = 0;

  const askAndKeep = async (name, suffix, text) => {
    await writeFile(join(ready, `${name}-message${suffix}.md`), text);
    const reply = await ask(settings.reader.command, text);
    cost += reply.cost;
    await writeFile(join(ready, `${name}-answer${suffix}.md`), reply.text ?? `No answer.\n\n${reply.error}\n`);
    return reply;
  };

  const describe = async () => {
    const reply = await askAndKeep('describe', '', message(
      await words('describe.md'),
      part('The description so far', description),
      programPart,
    ));
    if (reply.text === null) throw new Error(`The reader gave no first description: ${reply.error}`);
    const blocks = codeBlocks(reply.text);
    const rules = (blocks.length ? longest(blocks) : reply.text)
      .split('\n').filter((line) => /^\s*- /.test(line)).map(oneLine).filter(Boolean);
    if (!rules.length) throw new Error('The reader returned no rules. See ready/describe-answer.md.');
    return rules;
  };

  const pretend = async () => {
    const base = [
      await words('users.md'),
      part('How the program is used from code', use),
      part('The description so far', description),
      programPart,
    ];
    let problem = '';
    let previous = '';
    for (const suffix of ['', '-2']) {
      const extra = problem
        ? [part('Your last answer did not work', fenced(previous)), part('The error', fenced(problem))]
        : [];
      const reply = await askAndKeep('users', suffix, message(...base, ...extra));
      previous = reply.text ?? '';
      const users = jsonFrom(reply.text);
      if (reply.text === null) problem = `There was no answer: ${reply.error}`;
      else if (USERS.some((u) => typeof users?.[u] !== 'string')) problem = 'The answer was not a JSON object with "ordinary" and "unusual" strings.';
      else {
        const bodies = { ordinary: users.ordinary, unusual: users.unusual };
        const base = await baseline(settings, bodies);
        if (!base.error) return { bodies, base };
        problem = base.error;
      }
    }
    throw new Error(`The pretend users do not work, so the engine stops.\n${problem}`);
  };

  console.log('Getting ready: asking for a first description and two pretend users.');
  const [described, pretended] = await Promise.allSettled([describe(), pretend()]);
  const failed = [described, pretended].find((r) => r.status === 'rejected');
  if (failed) {
    console.error(`Getting ready cost ${money(cost)}.`);
    throw failed.reason;
  }
  await writeFile(join(ready, 'users.json'), `${JSON.stringify(pretended.value.bodies, null, 2)}\n`);
  await writeSafely(descriptionPath, described.value.reduce((text, rule) => applyChange(text, { line: rule }), description));
  return { cost, ...pretended.value };
}

// ---------------------------------------------------------------------------
// Choosing and stopping
// ---------------------------------------------------------------------------

const allBuilds = (log) => log.turns.flatMap((turn) => turn.builds);
const spentSoFar = (log) => log.turns.at(-1)?.spent ?? log.ready;
const sum = (list, f) => list.reduce((total, item) => total + f(item), 0);

function tally(log, field, name) {
  const builds = allBuilds(log).filter((build) => build[field] === name);
  return {
    builds: builds.length,
    worked: builds.filter((b) => b.works).length,
    points: sum(builds, (b) => b.points),
    cost: sum(builds, (b) => b.cost),
  };
}

const builderScore = (t) => (t.points === 0 ? 0 : t.points / Math.max(t.cost, 1e-9));
const startScore = (t) => (t.builds === 0 ? 0 : t.points / t.builds);

function best(items, score, chosen) {
  let winner;
  let top;
  for (const item of items) {
    const times = chosen.get(item.name) ?? 0;
    const value = score(item) * 0.5 ** times;
    if (!winner || value > top || (value === top && times < (chosen.get(winner.name) ?? 0))) {
      winner = item;
      top = value;
    }
  }
  return winner;
}

const count = (chosen, item) => chosen.set(item.name, (chosen.get(item.name) ?? 0) + 1);

function chooseBuilders(settings, log, allowNew) {
  const { builders, batch } = settings;
  if (!log.turns.length) return Array.from({ length: batch }, (_, i) => builders[i % builders.length]);
  const chosen = new Map();
  const picks = [];
  const tried = builders.filter((b) => tally(log, 'builder', b.name).builds > 0);
  const fresh = builders.find((b) => !tried.includes(b));
  if (fresh && (allowNew || !tried.length)) {
    picks.push(fresh);
    count(chosen, fresh);
  }
  while (picks.length < batch) {
    const pick = best(tried.length ? tried : builders, (b) => builderScore(tally(log, 'builder', b.name)), chosen);
    picks.push(pick);
    count(chosen, pick);
  }
  return picks;
}

function chooseStarts(settings, log) {
  const chosen = new Map();
  return Array.from({ length: settings.batch }, () => {
    const untried = settings.starts.find((s) => !chosen.has(s.name) && tally(log, 'start', s.name).builds === 0);
    const pick = untried ?? best(settings.starts, (s) => startScore(tally(log, 'start', s.name)), chosen);
    count(chosen, pick);
    return pick;
  });
}

function expectedCost(log, builders) {
  const builds = allBuilds(log);
  const dearest = Math.max(0, ...builds.map((b) => b.cost));
  const forBuilds = sum(builders, (builder) => {
    const t = tally(log, 'builder', builder.name);
    return t.builds ? t.cost / t.builds : 5 * dearest;
  });
  const readings = [];
  let before = log.ready;
  for (const turn of log.turns) {
    if (turn.examples > 0) readings.push(Math.max(0, turn.spent - before - sum(turn.builds, (b) => b.cost)));
    before = turn.spent;
  }
  const forReader = readings.length ? sum(readings, (c) => c) / readings.length : log.ready / 2;
  return forBuilds + forReader;
}

function isSettled(settings, turn) {
  if (!turn) return false;
  const working = turn.builds.filter((b) => b.works);
  const users = settings.detail === 'ordinary' ? ['ordinary'] : USERS;
  return working.length >= 2 && working.every((b) => users.every((u) => b[u] <= settings.close));
}

// A turn that ended as settled never asked the reader, so it says nothing about being stuck.
const notAsked = (turn) => turn.examples === 0 && turn.builds.some((b) => b.works && (b.ordinary > 0 || b.unusual > 0));

function isStuck(log) {
  const last = log.turns.slice(-2);
  return last.length === 2 && last.every((turn) => !turn.changed.length && !notAsked(turn));
}

// The builders for the next turn, or the reason not to have one.
function decide(settings, log) {
  if (isSettled(settings, log.turns.at(-1))) return { stop: 'settled' };
  if (isStuck(log)) return { stop: 'stuck' };
  const spent = spentSoFar(log);
  const fits = (builders) => spent < settings.budget && spent + expectedCost(log, builders) <= settings.budget + 1e-9;
  let builders = chooseBuilders(settings, log, true);
  if (!fits(builders)) builders = chooseBuilders(settings, log, false);
  return fits(builders) ? { builders } : { stop: 'budget' };
}

// ---------------------------------------------------------------------------
// One turn
// ---------------------------------------------------------------------------

function givePoints(builds, jobCount) {
  const working = builds.filter((b) => b.works);
  for (let i = 0; i < jobCount; i++) {
    const answers = new Map();
    for (const build of working) {
      const result = build.results[i];
      if (result.skipped) continue;
      const key = keyOf(result);
      if (!answers.has(key)) answers.set(key, []);
      answers.get(key).push(build);
    }
    const ordered = [...answers].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1));
    for (const [, group] of ordered.slice(1)) {
      for (const build of group) build.points += 1 / group.length;
    }
  }
}

function chooseExamples(builds, jobs, real) {
  const working = builds.filter((b) => b.works);
  const differs = (build, i) => !build.results[i].skipped && keyOf(build.results[i]) !== keyOf(real[i]);
  const seen = new Set();
  const examples = [];
  for (const user of USERS) {
    const room = MAX_EXAMPLES - examples.length;
    let left = user === 'ordinary' ? Math.min(MAX_ORDINARY, room) : room;
    const queues = working.map((build) => jobs
      .map((job, i) => i)
      .filter((i) => jobs[i][0] === user && differs(build, i))
      .sort((a, b) => real[a].did.length - real[b].did.length || a - b));
    const at = queues.map(() => 0);
    let found = true;
    while (left > 0 && found) {
      found = false;
      for (let q = 0; q < queues.length && left > 0; q++) {
        while (at[q] < queues[q].length && seen.has(real[queues[q][at[q]]].did)) at[q]++;
        if (at[q] >= queues[q].length) continue;
        const i = queues[q][at[q]++];
        const { did, saw } = real[i];
        seen.add(did);
        const answers = new Map();
        for (const build of working) {
          if (!differs(build, i)) continue;
          const result = build.results[i];
          const text = result.crash !== undefined
            ? CRASHED
            : `${result.did !== did ? `did: ${result.did}\n` : ''}saw: ${result.saw}`;
          answers.set(text, (answers.get(text) ?? 0) + 1);
        }
        examples.push({
          number: examples.length + 1,
          user,
          did,
          real: saw,
          answers: [...answers].map(([text, builds]) => ({ text, builds })),
        });
        left--;
        found = true;
      }
    }
  }
  return examples;
}

const short = (text, limit = 3000) => (text.length > limit ? `${text.slice(0, limit)} [cut short]` : text);

function showExample(e) {
  return [
    `## Example ${e.number} (${e.user} user)`,
    `Done: ${short(e.did)}`,
    `The real program showed: ${short(e.real)}`,
    ...e.answers.map((a) => `Different answer, from ${a.builds} build${a.builds === 1 ? '' : 's'}: ${short(a.text)}`),
  ].join('\n\n');
}

function readChanges(text, examples) {
  const reply = jsonFrom(text);
  if (!Array.isArray(reply?.changes)) return null;
  return reply.changes
    .filter((c) => typeof c?.line === 'string' && oneLine(c.line))
    .map((c) => {
      const numbers = Array.isArray(c.examples) ? c.examples.map(Number) : [];
      const shown = examples.filter((e) => numbers.includes(e.number));
      return {
        line: oneLine(c.line),
        ...(typeof c.replaces === 'string' && c.replaces.trim() ? { replaces: c.replaces } : {}),
        examples: numbers,
        shown,
      };
    });
}

async function takeTurn(folder, settings, log, builders, users, program) {
  const number = log.turns.length + 1;
  const dir = join(folder, 'turns', String(number));
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const descriptionPath = join(folder, 'description.md');
  const description = await readFile(descriptionPath, 'utf8');
  await writeFile(join(dir, 'description.md'), description);
  const starts = chooseStarts(settings, log);
  console.log(`Turn ${number}: building with ${builders.map((b) => b.name).join(', ')}.`);

  // Build
  const made = await Promise.all(builders.map(async (builder, i) => {
    const path = join(dir, String(i + 1));
    await mkdir(path);
    const text = message(...[starts[i].text, settings.ask, description].map((s) => (s ?? '').trim()).filter(Boolean));
    await writeFile(join(path, 'message.md'), text);
    const reply = await ask(builder.command, text);
    await writeFile(join(path, 'answer.md'), reply.text ?? `No answer.\n\n${reply.error}\n`);
    const code = longest(codeBlocks(reply.text));
    if (code.trim()) await writeFile(join(path, settings.file), `${code}\n`);
    return {
      id: `${number}/${i + 1}`,
      builder: builder.name,
      start: starts[i].name,
      cost: reply.cost,
      works: Boolean(code.trim()),
      points: 0,
      path,
    };
  }));

  // Compare
  const { jobs, real } = users.base;
  const parallel = Math.max(1, availableParallelism() - 1);
  await atOnce(made, parallel, async (build) => {
    if (build.works) build.works = (await canOpen(settings.runner, build.path)).ok;
    if (!build.works) return;
    build.results = (await runTries(settings.runner, build.path, users.bodies, jobs)).results;
  });

  for (const build of made) {
    for (const user of USERS) {
      let total = 0;
      let wrong = 0;
      jobs.forEach(([u], i) => {
        if (u !== user) return;
        total++;
        if (build.works && keyOf(build.results[i]) !== keyOf(real[i])) wrong++;
      });
      build[user] = build.works ? Math.round((100_000 * wrong) / total) / 1000 : null;
    }
  }
  givePoints(made, jobs.length);

  const turn = {
    turn: number,
    spent: spentSoFar(log) + sum(made, (b) => b.cost),
    builds: made.map(({ id, builder, start, cost, works, points, ordinary, unusual }) => (
      { id, builder, start, cost, works, points: Math.round(points * 1000) / 1000, ordinary, unusual }
    )),
    examples: 0,
    changed: [],
    offered: [],
  };
  for (const b of turn.builds) {
    console.log(`  ${b.id} ${b.builder}: ${b.works ? `differs on ${b.ordinary}% ordinary, ${b.unusual}% unusual` : 'does not work'}`);
  }

  // Stop, or explain and decide
  if (!isSettled(settings, turn)) {
    const examples = chooseExamples(made, jobs, real);
    turn.examples = examples.length;
    if (examples.length) {
      const text = message(
        await words('explain.md'),
        part('The description', description),
        part(`The real program (${settings.file})`, fenced(program)),
        part('The examples', examples.map(showExample).join('\n\n')),
      );
      await writeFile(join(dir, 'reader-message.md'), text);
      const reply = await ask(settings.reader.command, text);
      turn.spent += reply.cost;
      await writeFile(join(dir, 'reader-answer.md'), reply.text ?? `No answer.\n\n${reply.error}\n`);
      const changes = readChanges(reply.text, examples);
      if (!changes) console.log('  The reader gave no usable answer, so nothing changes this turn.');
      let next = description;
      for (const change of changes ?? []) {
        const onlyUnusual = change.shown.length > 0 && change.shown.every((e) => e.user === 'unusual');
        if (settings.detail === 'ordinary' && onlyUnusual) {
          turn.offered.push(change);
          continue;
        }
        const after = applyChange(next, change);
        if (after !== next) turn.changed.push(change);
        next = after;
      }
      if (next !== description) await writeSafely(descriptionPath, next);
    }
  }
  log.turns.push(turn);
  console.log(`  ${turn.changed.length} changed, ${turn.offered.length} offered. Spent ${money(turn.spent)} of ${money(settings.budget)}.`);
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

function range(builds, user) {
  const values = builds.filter((b) => b.works).map((b) => b[user]);
  if (!values.length) return '-';
  const [low, high] = [Math.min(...values), Math.max(...values)].map((v) => `${+v.toFixed(1)}%`);
  return low === high ? low : `${low} to ${high}`;
}

const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\n/g, ' ');

function showChange(change) {
  const out = [`- ${change.line}`];
  if (change.replaces) out.push(`  - In place of: ${bare(change.replaces)}`);
  for (const e of (change.shown ?? []).slice(0, 3)) {
    const other = e.answers.map((a) => short(a.text, 200)).join(' / ');
    out.push(`  - Seen when (${e.user}): ${cell(short(e.did, 200))}. Real: ${cell(short(e.real, 200))}. Builds: ${cell(other)}`);
  }
  return out.join('\n');
}

async function report(folder, settings, log) {
  const why = {
    settled: `Settled: every working build in the last turn differs on no more than ${settings.close}% of tries.`,
    stuck: 'Stuck: two turns in a row led to no change in the description.',
    budget: 'Out of budget: another turn was expected to go over it.',
  };
  const out = ['# Report', '', why[log.stopped] ?? 'Still running, or interrupted.', ''];
  out.push('## How close the builds are', '', 'The share of tries on which a build differs from the real project.', '');
  out.push('| Turn | Builds that work | Ordinary use | Unusual use | Spent so far |', '| --- | --- | --- | --- | --- |');
  for (const t of log.turns) {
    out.push(`| ${t.turn} | ${t.builds.filter((b) => b.works).length} of ${t.builds.length} | ${range(t.builds, 'ordinary')} | ${range(t.builds, 'unusual')} | ${money(t.spent)} |`);
  }
  out.push('', '## What was added', '');
  const changed = log.turns.filter((t) => t.changed.length);
  if (!changed.length) out.push('Nothing since the first description.');
  for (const t of changed) out.push(`### Turn ${t.turn}`, '', ...t.changed.map(showChange), '');
  out.push('', '## Offered to you', '');
  const description = await readOr(join(folder, 'description.md'), '');
  const present = new Set(description.split('\n').map(bare));
  const offered = new Map(log.turns.flatMap((t) => t.offered).map((c) => [c.line, c]));
  const open = [...offered.values()].filter((c) => !present.has(c.line));
  if (!open.length) out.push('Nothing.');
  else out.push('These only matter in unusual use. Add any you care about to the description.', '', ...open.map(showChange));
  out.push('', '## Cost', '', `${money(spentSoFar(log))} of ${money(settings.budget)}, of which getting ready was ${money(log.ready)}.`);
  out.push('', '## Builders', '', '| Builder | Builds | Worked | Points | Cost | Points per dollar |', '| --- | --- | --- | --- | --- | --- |');
  for (const { name } of settings.builders) {
    const t = tally(log, 'builder', name);
    out.push(`| ${cell(name)} | ${t.builds} | ${t.worked} | ${t.points.toFixed(1)} | ${money(t.cost)} | ${t.builds ? builderScore(t).toFixed(1) : '-'} |`);
  }
  out.push('', '## Starts', '', '| Start | Builds | Points | Points per build |', '| --- | --- | --- | --- |');
  for (const { name } of settings.starts) {
    const t = tally(log, 'start', name);
    out.push(`| ${cell(name)} | ${t.builds} | ${t.points.toFixed(1)} | ${t.builds ? startScore(t).toFixed(1) : '-'} |`);
  }
  await writeFile(join(folder, 'report.md'), `${out.join('\n')}\n`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  if (process.argv.length !== 3) {
    console.error('Usage: node canon/engine.mjs FOLDER');
    process.exitCode = 2;
    return;
  }
  const folder = resolve(process.argv[2]);
  const settings = await readSettings(folder);
  const use = await readFile(join(folder, 'use.md'), 'utf8');
  const program = await readFile(join(settings.real, settings.file), 'utf8');

  const saved = await readOr(join(folder, 'log.json'), null);
  let log = saved === null ? null : JSON.parse(saved);
  let users = null;

  if (!log) {
    const ready = await getReady(folder, settings, use, program);
    users = { bodies: ready.bodies, base: ready.base };
    log = { ready: ready.cost, spent: ready.cost, stopped: null, turns: [] };
    await saveLog(folder, log);
  }

  for (;;) {
    const next = decide(settings, log);
    log.stopped = next.stop ?? null;
    log.spent = spentSoFar(log);
    await saveLog(folder, log);
    await report(folder, settings, log);
    if (next.stop) break;
    if (!users) {
      const bodies = JSON.parse(await readFile(join(folder, 'ready', 'users.json'), 'utf8'));
      const base = await baseline(settings, bodies);
      if (base.error) throw new Error(base.error);
      users = { bodies, base };
    }
    await takeTurn(folder, settings, log, next.builders, users, program);
  }
  console.log(`Stopped: ${log.stopped}. Spent ${money(log.spent)}. See ${join(folder, 'report.md')}`);
}

if (process.argv[2] === '--worker' && process.send) {
  worker();
} else {
  process.on('exit', () => {
    for (const child of live) killTree(child);
    for (const path of temporary) {
      try { rmSync(path, { recursive: true, force: true }); } catch { /* leave it */ }
    }
  });
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
```
