This is `canon/engine.mjs`. I couldn't run anything here, so it is untested.

```js
#!/usr/bin/env node
// Engine: writes the description of an existing project, and spends a budget on
// finding out what the description still leaves out.
//   node canon/engine.mjs FOLDER

import { spawn, fork } from 'node:child_process';
import { readFile, writeFile, mkdir, mkdtemp, rm, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const HERE = path.dirname(SELF);
const TRIES = 1000;
const TRY_MS = 2000;
const USERS = ['ordinary', 'unusual'];

// ---------------------------------------------------------------- the child
// Builds are code nobody has read, so every try is made in another process.

function mulberry(seed) {
  let a = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5f3759df) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function reason(error) {
  try {
    return String(error?.stack ? `${error.name}: ${error.message}` : error).slice(0, 500);
  } catch {
    return 'an error that cannot be shown';
  }
}

function childMain() {
  const send = (message) => new Promise((done) => process.send(message, () => done()));
  let pending = null;
  process.on('disconnect', () => process.exit(0));
  process.on('uncaughtException', (error) => {
    if (pending === null) process.exit(1);
    process.send({ i: pending, failed: true, why: reason(error) }, () => process.exit(1));
    pending = null;
  });
  process.once('message', async (job) => {
    let open;
    try {
      const module = await import(pathToFileURL(job.runner).href);
      open = module.open ?? module.default?.open;
      if (job.check) {
        const opened = await open(job.folder);
        await opened.close?.();
        await send({ checked: true });
        return;
      }
    } catch (error) {
      await send({ checked: false, why: reason(error) });
      if (job.check) return;
      process.exit(1);
    }
    const AsyncFunction = (async () => {}).constructor;
    const compiled = new Map();
    await send({ ready: true });
    for (const i of job.tries) {
      pending = i;
      let message;
      try {
        const opened = await open(job.folder);
        try {
          const names = Object.keys(opened.args ?? {});
          const key = names.join(',');
          if (!compiled.has(key)) compiled.set(key, new AsyncFunction('random', ...names, job.body));
          const result = await compiled.get(key)(mulberry(i), ...names.map((name) => opened.args[name]));
          if (result?.did === undefined || result?.saw === undefined) {
            throw new Error('the pretend user did not return { did, saw }');
          }
          const text = (value) => (typeof value === 'string' ? value : JSON.stringify(value) ?? String(value));
          message = { i, did: text(result.did), saw: text(result.saw), crashed: Boolean(result.crashed) };
        } finally {
          await opened.close?.();
        }
      } catch (error) {
        message = { i, failed: true, why: reason(error) };
      }
      if (pending === null) return;
      pending = null;
      await send(message);
    }
  });
}

// ------------------------------------------------------------- making tries

function startChild(cwd) {
  return fork(SELF, ['--child'], {
    cwd,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: ['--max-old-space-size=512'],
  });
}

async function scratch(work) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'engine-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function canOpen(runner, folder) {
  return scratch((cwd) => new Promise((done) => {
    const child = startChild(cwd);
    let result = { ok: false, why: 'it stopped or did not finish while opening' };
    const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
    child.on('message', (message) => {
      if (message?.checked === undefined) return;
      result = { ok: message.checked, why: message.why };
      child.kill('SIGKILL');
    });
    child.on('error', () => {});
    child.on('close', () => {
      clearTimeout(timer);
      done(result);
    });
    child.send({ check: true, runner, folder }, () => {});
  }));
}

// Makes the numbered tries. Returns what happened on each, by number. After
// `limit` crashes or time-outs the rest are not made.
async function makeTries(runner, folder, body, numbers, limit) {
  const outcomes = [];
  let next = 0;
  let failures = 0;
  while (next < numbers.length && failures < limit) {
    await scratch((cwd) => new Promise((done) => {
      const child = startChild(cwd);
      let timer;
      let over = false;
      const finish = () => {
        over = true;
        clearTimeout(timer);
        child.kill('SIGKILL');
      };
      const fail = (why) => {
        outcomes[numbers[next]] = { failed: true, why };
        next += 1;
        failures += 1;
      };
      const arm = (ms) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          fail('it had not ended after two seconds');
          finish();
        }, ms);
      };
      child.on('message', (message) => {
        if (over) return;
        if (message?.ready) return arm(TRY_MS);
        if (message?.i !== numbers[next]) return;
        if (message.failed) fail(message.why);
        else {
          outcomes[message.i] = { did: message.did, saw: message.saw, crashed: message.crashed };
          next += 1;
        }
        if (next >= numbers.length || failures >= limit) finish();
        else arm(TRY_MS);
      });
      child.on('error', () => {});
      child.on('close', () => {
        if (!over) {
          over = true;
          clearTimeout(timer);
          fail('the program stopped the process');
        }
        done();
      });
      arm(20000);
      child.send({ runner, folder, body, tries: numbers.slice(next) }, () => {});
    }));
  }
  return { outcomes, failures };
}

async function pool(items, size, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i], i);
    }
  }));
  return results;
}

const keyOf = (outcome) =>
  !outcome || outcome.failed ? '!' : JSON.stringify([outcome.saw, outcome.did, outcome.crashed]);

// ---------------------------------------------------------------- text

function codeBlocks(text) {
  const blocks = [];
  let fence = null;
  let lines = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!fence) {
      const match = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (match) {
        fence = match[1];
        lines = [];
      }
    } else {
      const match = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length) {
        blocks.push(lines.join('\n') + '\n');
        fence = null;
      } else lines.push(line);
    }
  }
  if (fence && lines.length) blocks.push(lines.join('\n') + '\n');
  return blocks;
}

const longestBlock = (text) => codeBlocks(text).sort((a, b) => b.length - a.length)[0] ?? null;

function jsonIn(text) {
  const candidates = [...codeBlocks(text).sort((a, b) => b.length - a.length), String(text)];
  for (const candidate of candidates) {
    const from = candidate.indexOf('{');
    const to = candidate.lastIndexOf('}');
    if (from < 0 || to < from) continue;
    try {
      return JSON.parse(candidate.slice(from, to + 1));
    } catch {}
  }
  return null;
}

function fenced(text) {
  const longest = Math.max(2, ...(String(text).match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${String(text).replace(/\n$/, '')}\n${fence}`;
}

const section = (heading, body) => `## ${heading}\n\n${body}`;
const bare = (line) => String(line).trim().replace(/^[-*]\s+/, '').trim();
const oneLine = (line) => bare(String(line).replace(/\s*\n\s*/g, ' '));

const hasLine = (description, line) => description.split('\n').some((l) => bare(l) === line);

function addLine(description, line) {
  if (hasLine(description, line)) return description;
  const lines = description.replace(/\s+$/, '').split('\n');
  const heading = lines.findIndex((l) => /^##\s+Rules\s*$/.test(l));
  if (heading < 0) {
    const before = lines.join('\n');
    return `${before}${before ? '\n\n' : ''}## Rules\n\n- ${line}\n`;
  }
  let end = heading + 1;
  while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end += 1;
  let at = end;
  while (at > heading + 1 && !lines[at - 1].trim()) at -= 1;
  const added = at === heading + 1 ? ['', `- ${line}`] : [`- ${line}`];
  lines.splice(at, 0, ...added);
  return lines.join('\n') + '\n';
}

function changeLine(description, line, replaces) {
  const old = replaces ? oneLine(replaces) : '';
  const lines = description.split('\n');
  const at = old ? lines.findIndex((l) => bare(l) === old && !/^#/.test(l)) : -1;
  if (at < 0) return addLine(description, line);
  if (old === line) return description;
  if (hasLine(description, line)) lines.splice(at, 1);
  else lines[at] = (lines[at].match(/^\s*[-*]\s+/)?.[0] ?? '') + line;
  return lines.join('\n');
}

async function words(page) {
  const places = [HERE, path.join(HERE, '..')].map((dir) =>
    path.join(dir, 'tree', 'mechanics', 'tools', 'engine', page));
  const file = places.find(existsSync);
  if (!file) throw new Error(`Cannot find ${places[0]}`);
  return (await readFile(file, 'utf8'))
    .split(/\r?\n/)
    .filter((line) => line.startsWith('>'))
    .map((line) => line.replace(/^> ?/, ''))
    .join('\n');
}

// ---------------------------------------------------------------- asking an AI

function ask(command, message) {
  return scratch((cwd) => new Promise((done) => {
    const out = [];
    const err = [];
    const child = spawn(command, { shell: true, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdout.on('data', (data) => out.push(data));
    child.stderr.on('data', (data) => err.push(data));
    child.stdin.on('error', () => {});
    child.on('error', (error) => done({ text: null, cost: 0, problem: error.message }));
    child.on('close', (code) => {
      const printed = Buffer.concat(out).toString('utf8');
      let answer = null;
      try {
        answer = JSON.parse(printed.trim());
      } catch {}
      const cost = Number.isFinite(answer?.cost) && answer.cost > 0 ? answer.cost : 0;
      if (code === 0 && typeof answer?.text === 'string' && Number.isFinite(answer.cost)) {
        done({ text: answer.text, cost });
      } else {
        const errors = Buffer.concat(err).toString('utf8');
        done({ text: null, cost, problem: `No answer (exit ${code}).\n${errors}\n${printed}`.slice(0, 5000) });
      }
    });
    child.stdin.end(message);
  }));
}

const answerFile = (answer) => answer.text ?? answer.problem;

// ---------------------------------------------------------------- the folder

async function save(file, text) {
  await writeFile(`${file}.tmp`, text);
  await rename(`${file}.tmp`, file);
}

const saveJson = (file, value) => save(file, JSON.stringify(value, null, 2) + '\n');
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

async function loadProject(folder) {
  const settings = await readJson(path.join(folder, 'engine.json'));
  for (const name of ['budget', 'batch', 'close']) {
    if (!Number.isFinite(settings[name])) throw new Error(`engine.json needs a number called "${name}"`);
  }
  for (const name of ['ask', 'file', 'runner', 'real']) {
    if (typeof settings[name] !== 'string') throw new Error(`engine.json needs a text called "${name}"`);
  }
  if (!['ordinary', 'unusual'].includes(settings.detail)) throw new Error('"detail" is ordinary or unusual');
  if (!settings.builders?.length) throw new Error('engine.json needs at least one builder');
  if (!settings.reader?.command) throw new Error('engine.json needs a reader');
  if (!(settings.batch >= 1)) throw new Error('"batch" has to be at least 1');
  const real = path.resolve(folder, settings.real);
  return {
    folder,
    settings,
    starts: settings.starts?.length ? settings.starts : [{ name: 'none', text: '' }],
    runner: path.resolve(folder, settings.runner),
    real,
    source: await readFile(path.join(real, settings.file), 'utf8'),
    use: await readFile(path.join(folder, 'use.md'), 'utf8'),
    descriptionFile: path.join(folder, 'description.md'),
    logFile: path.join(folder, 'log.json'),
  };
}

// ---------------------------------------------------------------- getting ready

async function checkUsers(project, users) {
  const numbers = Array.from({ length: 200 }, (_, i) => i);
  for (const user of USERS) {
    if (typeof users?.[user] !== 'string') return `There is no "${user}" function body in the answer.`;
    const run = () => makeTries(project.runner, project.real, users[user], numbers, 20);
    const first = await run();
    const second = first.failures < 20 ? await run() : first;
    let usable = 0;
    let fine = 0;
    let why = '';
    for (const i of numbers) {
      const a = first.outcomes[i];
      const b = second.outcomes[i];
      if (!a || !b) continue;
      if (a.failed || b.failed) why ||= a.why ?? b.why;
      else if (keyOf(a) !== keyOf(b)) {
        why ||= `The same visit showed two different things when done twice:\n${a.did}\n${a.saw}\n---\n${b.did}\n${b.saw}`;
      } else {
        usable += 1;
        if (!a.crashed) fine += 1;
        else why ||= `It returned crashed: true.\n${a.did}\n${a.saw}`;
      }
    }
    if (usable < numbers.length / 2 || !fine) {
      return `The "${user}" user does not work on the real program. ${why}`.slice(0, 3000);
    }
  }
  return null;
}

async function getReady(project, log) {
  const ready = path.join(project.folder, 'ready');
  await mkdir(ready, { recursive: true });
  const description = await readFile(project.descriptionFile, 'utf8');
  const { file } = project.settings;
  const soFar = section('The description so far', fenced(description));
  const program = section(`The real program, ${file}`, fenced(project.source));

  const spend = async (cost) => {
    log.ready += cost;
    log.spent += cost;
    await saveJson(project.logFile, log);
  };
  const request = async (name, suffix, message) => {
    await writeFile(path.join(ready, `${name}-message${suffix}.md`), message);
    const answer = await ask(project.settings.reader.command, message);
    await writeFile(path.join(ready, `${name}-answer${suffix}.md`), answerFile(answer));
    await spend(answer.cost);
    return answer;
  };

  const describeMessage = [await words('describe.md'), soFar, program].join('\n\n');
  const usersMessage = [await words('users.md'),
    section('How the program is used from code', project.use), soFar, program].join('\n\n');

  console.log('Getting ready: asking for a description and two pretend users.');
  const [described, firstUsers] = await Promise.all([
    request('describe', '', describeMessage),
    request('users', '', usersMessage),
  ]);

  let users = firstUsers.text === null ? null : jsonIn(firstUsers.text);
  let problem = await checkUsers(project, users);
  if (problem) {
    console.log('The pretend users do not work. Asking once more.');
    const again = [usersMessage,
      ...(firstUsers.text === null ? [] : [section('Your last answer', fenced(firstUsers.text))]),
      section('What went wrong with it', fenced(problem))].join('\n\n');
    const answer = await request('users', '-2', again);
    users = answer.text === null ? null : jsonIn(answer.text);
    problem = await checkUsers(project, users);
    if (problem) throw new Error(`The pretend users still do not work.\n${problem}`);
  }

  if (described.text === null) throw new Error(`The reader did not describe the project.\n${described.problem}`);
  const rules = (longestBlock(described.text) ?? described.text)
    .split('\n').filter((line) => /^\s*- /.test(line)).map(oneLine).filter(Boolean);
  if (!rules.length) throw new Error('The reader returned no lines for the description.');

  await save(project.descriptionFile, rules.reduce(addLine, description));
  await saveJson(path.join(ready, 'users.json'), { ordinary: users.ordinary, unusual: users.unusual });
}

// ---------------------------------------------------------------- choosing

const allBuilds = (log) => log.turns.flatMap((turn) => turn.builds);

function builderScore(log, name) {
  const builds = allBuilds(log).filter((b) => b.builder === name);
  const points = builds.reduce((sum, b) => sum + b.points, 0);
  const cost = builds.reduce((sum, b) => sum + b.cost, 0);
  return points / Math.max(cost, 1e-6);
}

function startScore(log, name) {
  const builds = allBuilds(log).filter((b) => b.start === name);
  return builds.length ? builds.reduce((sum, b) => sum + b.points, 0) / builds.length : 0;
}

// Highest score, halved for each time it has been chosen in this turn.
function best(list, score, chosen) {
  const times = (item) => chosen.get(item.name) ?? 0;
  return [...list].sort((a, b) =>
    score(b) * 0.5 ** times(b) - score(a) * 0.5 ** times(a) || times(a) - times(b))[0];
}

function plan(project, log, proof, allowNew) {
  const { builders, batch } = project.settings;
  const { starts } = project;
  if (proof) {
    return Array.from({ length: 10 }, (_, i) => ({ builder: builders[0], start: starts[i % starts.length] }));
  }
  const tried = new Set(allBuilds(log).map((b) => b.builder));
  const usedStarts = new Set(allBuilds(log).map((b) => b.start));
  const chosenBuilders = new Map();
  const chosenStarts = new Map();
  const note = (map, name) => map.set(name, (map.get(name) ?? 0) + 1);
  const first = !log.turns.length;
  const newcomer = !first && allowNew ? builders.find((b) => !tried.has(b.name)) : undefined;
  const known = builders.filter((b) => tried.has(b.name));
  return Array.from({ length: Math.floor(batch) }, (_, i) => {
    let builder;
    if (first) builder = builders[i % builders.length];
    else if (i === 0 && newcomer) builder = newcomer;
    else builder = best(known.length ? known : builders, (b) => builderScore(log, b.name), chosenBuilders);
    note(chosenBuilders, builder.name);
    const start = starts.find((s) => !usedStarts.has(s.name))
      ?? best(starts, (s) => startScore(log, s.name), chosenStarts);
    usedStarts.add(start.name);
    note(chosenStarts, start.name);
    return { builder, start };
  });
}

// ---------------------------------------------------------------- stopping

function closeEnough(project, turn) {
  const { close, detail } = project.settings;
  const working = turn.builds.filter((b) => b.works);
  return working.length >= 2 && working.every((b) =>
    b.ordinary <= close && (detail === 'ordinary' || b.unusual <= close));
}

function expectedCost(log, places) {
  const builds = allBuilds(log);
  const dearest = Math.max(0, ...builds.map((b) => b.cost));
  const building = places.reduce((sum, { builder }) => {
    const costs = builds.filter((b) => b.builder === builder.name).map((b) => b.cost);
    return sum + (costs.length ? Math.max(...costs) : 5 * dearest);
  }, 0);
  const reading = Math.max(log.ready / 2, ...log.turns.map((t) => t.reader ?? 0));
  return building + reading;
}

// Either the reason to stop, or the next turn.
function nextTurn(project, log) {
  const last = log.turns.at(-1);
  if (last?.proof && closeEnough(project, last)) return { stopped: 'settled' };
  const proof = Boolean(last && !last.proof && closeEnough(project, last));
  const lastTwo = log.turns.filter((t) => t.explained !== false).slice(-2);
  if (!proof && lastTwo.length === 2 && lastTwo.every((t) => !t.changed.length)) return { stopped: 'stuck' };
  const tooDear = (places) => log.spent + expectedCost(log, places) > project.settings.budget + 1e-9;
  let places = plan(project, log, proof, true);
  if (tooDear(places) && !proof) places = plan(project, log, proof, false);
  if (tooDear(places) || log.spent >= project.settings.budget) return { stopped: 'budget' };
  return { proof, places };
}

// ---------------------------------------------------------------- one turn

async function build(project, dir, id, place, description) {
  await mkdir(dir, { recursive: true });
  const message = [place.start.text, project.settings.ask, description].filter(Boolean).join('\n\n');
  await writeFile(path.join(dir, 'message.md'), message);
  const answer = await ask(place.builder.command, message);
  await writeFile(path.join(dir, 'answer.md'), answerFile(answer));
  const code = answer.text === null ? null : longestBlock(answer.text);
  if (code?.trim()) await writeFile(path.join(dir, project.settings.file), code);
  return {
    id, builder: place.builder.name, start: place.start.name, cost: answer.cost,
    works: Boolean(code?.trim()), points: 0, ordinary: 100, unusual: 100,
  };
}

async function tryReal(project, users) {
  const numbers = Array.from({ length: TRIES }, (_, i) => i);
  const real = { counted: {}, outcomes: {}, crashes: [], crashTries: 0 };
  for (const user of USERS) {
    const first = await makeTries(project.runner, project.real, users[user], numbers, 100);
    const second = await makeTries(project.runner, project.real, users[user], numbers, 100);
    real.outcomes[user] = first.outcomes;
    real.counted[user] = [];
    for (const i of numbers) {
      const a = first.outcomes[i];
      const b = second.outcomes[i];
      if (!a || !b) continue;
      const crash = [a, b].find((o) => o.failed || o.crashed);
      if (crash) {
        real.crashTries += 1;
        real.crashes.push({ user, did: crash.did ?? `try ${i}: ${crash.why}` });
      } else if (keyOf(a) === keyOf(b)) real.counted[user].push(i);
    }
  }
  const seen = new Set();
  real.crashes = real.crashes
    .sort((a, b) => a.did.length - b.did.length)
    .filter((c) => !seen.has(c.did) && seen.add(c.did))
    .slice(0, 20);
  return real;
}

async function compare(project, users, real, turnDir, builds) {
  const size = Math.max(1, os.availableParallelism() - 1);
  const results = await pool(builds, size, async (record, index) => {
    if (!record.works) return null;
    const folder = path.join(turnDir, String(index + 1));
    if (!(await canOpen(project.runner, folder)).ok) {
      record.works = false;
      return null;
    }
    const outcomes = {};
    let allowed = 5;
    for (const user of USERS) {
      const made = await makeTries(project.runner, folder, users[user], real.counted[user], allowed);
      allowed -= made.failures;
      outcomes[user] = made.outcomes;
    }
    return outcomes;
  });

  builds.forEach((record, index) => {
    if (!results[index]) return;
    for (const user of USERS) {
      const counted = real.counted[user];
      const differing = counted.filter((i) =>
        keyOf(results[index][user][i]) !== keyOf(real.outcomes[user][i])).length;
      record[user] = counted.length ? (100 * differing) / counted.length : 100;
    }
  });

  const working = results.map((_, index) => index).filter((index) => results[index]);
  for (const user of USERS) {
    for (const i of real.counted[user]) {
      const answers = new Map();
      for (const index of working) {
        const key = keyOf(results[index][user][i]);
        if (!answers.has(key)) answers.set(key, []);
        answers.get(key).push(index);
      }
      const ordered = [...answers].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
      for (const [, who] of ordered.slice(1)) {
        for (const index of who) builds[index].points += 1 / who.length;
      }
    }
  }
  return results;
}

function chooseExamples(real, results) {
  const working = results.filter(Boolean);
  const used = new Set();
  const examples = [];
  for (const [user, limit] of [['ordinary', 16], ['unusual', 24]]) {
    const outcomes = real.outcomes[user];
    const queues = working.map((result) => real.counted[user]
      .filter((i) => result[user][i] && keyOf(result[user][i]) !== keyOf(outcomes[i]))
      .sort((a, b) => outcomes[a].did.length - outcomes[b].did.length || a - b));
    const at = queues.map(() => 0);
    let found = true;
    while (found && examples.length < limit) {
      found = false;
      for (let q = 0; q < queues.length && examples.length < limit; q += 1) {
        while (at[q] < queues[q].length && used.has(outcomes[queues[q][at[q]]].did)) at[q] += 1;
        if (at[q] >= queues[q].length) continue;
        const i = queues[q][at[q]];
        used.add(outcomes[i].did);
        const answers = new Map();
        for (const result of working) {
          const outcome = result[user][i];
          const key = keyOf(outcome);
          if (key === keyOf(outcomes[i])) continue;
          const entry = answers.get(key) ?? { outcome, builds: 0 };
          entry.outcome ??= outcome;
          entry.builds += 1;
          answers.set(key, entry);
        }
        examples.push({ number: examples.length + 1, user, real: outcomes[i], answers: [...answers.values()] });
        found = true;
      }
    }
  }
  return examples;
}

function showExample({ number, user, real, answers }) {
  const cut = (text) => (text.length > 4000 ? `${text.slice(0, 4000)}\n(cut short)` : text);
  const parts = [`### Example ${number} (${user} user)`,
    'What was done:', fenced(cut(real.did)),
    'What the real program showed:', fenced(cut(real.saw))];
  for (const { outcome, builds } of answers) {
    const who = `${builds} build${builds === 1 ? '' : 's'}`;
    if (!outcome || outcome.failed) {
      parts.push(`${who} crashed or did not finish.`);
      continue;
    }
    parts.push(`${who} ${outcome.crashed ? 'broke, and showed' : 'showed'}:`, fenced(cut(outcome.saw)));
    if (outcome.did !== real.did) parts.push('There, what was done was:', fenced(cut(outcome.did)));
  }
  return parts.join('\n\n');
}

async function explain(project, log, turnDir, description, examples) {
  const offered = log.turns.flatMap((t) => t.offered.map((c) => `- ${c.line}`));
  const message = [
    await words('explain.md'),
    section('The description', fenced(description)),
    section(`The real program, ${project.settings.file}`, fenced(project.source)),
    section('Already offered to the owner', offered.length ? offered.join('\n') : 'Nothing yet.'),
    section('Examples', examples.map(showExample).join('\n\n')),
  ].join('\n\n');
  await writeFile(path.join(turnDir, 'reader-message.md'), message);
  const answer = await ask(project.settings.reader.command, message);
  await writeFile(path.join(turnDir, 'reader-answer.md'), answerFile(answer));
  const changes = answer.text === null ? null : jsonIn(answer.text)?.changes;
  return { cost: answer.cost, changes: Array.isArray(changes) ? changes : [] };
}

function decide(project, log, description, changes, examples) {
  const offeredBefore = new Set(log.turns.flatMap((t) => t.offered.map((c) => c.line)));
  const changed = [];
  const offered = [];
  for (const raw of changes) {
    if (typeof raw?.line !== 'string' || !oneLine(raw.line)) continue;
    const shown = (Array.isArray(raw.examples) ? raw.examples : [])
      .map((n) => examples[Number(n) - 1]).filter(Boolean);
    const change = {
      line: oneLine(raw.line),
      ...(typeof raw.replaces === 'string' && raw.replaces.trim() ? { replaces: oneLine(raw.replaces) } : {}),
      examples: shown.map((e) => e.number),
      ...(raw.accident === true ? { accident: true } : {}),
      seen: shown.map((e) => ({ user: e.user, did: e.real.did })),
    };
    const onlyUnusual = shown.length > 0 && shown.every((e) => e.user === 'unusual');
    if (change.accident || (project.settings.detail === 'ordinary' && onlyUnusual)) {
      if (!offeredBefore.has(change.line)) {
        offeredBefore.add(change.line);
        offered.push(change);
      }
      continue;
    }
    const updated = changeLine(description, change.line, change.replaces);
    if (updated !== description) {
      description = updated;
      changed.push(change);
    }
  }
  return { description, changed, offered };
}

async function takeTurn(project, log, users, real, { proof, places }) {
  const number = log.turns.length + 1;
  const turnDir = path.join(project.folder, 'turns', String(number));
  await rm(turnDir, { recursive: true, force: true });
  await mkdir(turnDir, { recursive: true });
  const description = await readFile(project.descriptionFile, 'utf8');
  await writeFile(path.join(turnDir, 'description.md'), description);

  console.log(`Turn ${number}${proof ? ' (proof)' : ''}: building ${places.length}.`);
  const builds = await Promise.all(places.map((place, i) =>
    build(project, path.join(turnDir, String(i + 1)), `${number}/${i + 1}`, place, description)));
  log.spent += builds.reduce((sum, b) => sum + b.cost, 0);
  await saveJson(project.logFile, log);

  console.log(`Turn ${number}: comparing.`);
  await saveJson(path.join(project.folder, 'crashes.json'), real.crashes);
  log.crashTries = real.crashTries;
  log.counted = { ordinary: real.counted.ordinary.length, unusual: real.counted.unusual.length };
  const results = await compare(project, users, real, turnDir, builds);

  const turn = { turn: number, proof, spent: log.spent, builds, examples: 0, changed: [], offered: [], reader: 0, explained: true };
  if (proof && closeEnough(project, turn)) {
    turn.explained = false;
  } else {
    const examples = chooseExamples(real, results);
    turn.examples = examples.length;
    if (examples.length) {
      console.log(`Turn ${number}: explaining ${examples.length} examples.`);
      const answer = await explain(project, log, turnDir, description, examples);
      turn.reader = answer.cost;
      log.spent += answer.cost;
      turn.spent = log.spent;
      const decided = decide(project, log, description, answer.changes, examples);
      turn.changed = decided.changed;
      turn.offered = decided.offered;
      if (decided.description !== description) await save(project.descriptionFile, decided.description);
    }
  }
  log.turns.push(turn);
  await saveJson(project.logFile, log);
}

// ---------------------------------------------------------------- the report

async function writeReport(project, log) {
  const crashFile = path.join(project.folder, 'crashes.json');
  const crashes = existsSync(crashFile) ? await readJson(crashFile) : [];
  const money = (n) => `$${n.toFixed(4)}`;
  const inline = (text) => {
    const flat = String(text).replace(/\s+/g, ' ').trim();
    return flat.length > 300 ? `${flat.slice(0, 300)}…` : flat;
  };
  const list = (items, none) => (items.length ? items.join('\n') : none);
  const shownBy = (change) => (change.seen ?? []).slice(0, 3)
    .map((s) => `  - ${s.user}: ${inline(s.did)}`).join('\n');
  const entry = (change, turn) => [`- ${change.line} (turn ${turn})`,
    ...(change.replaces ? [`  - replaces: ${change.replaces}`] : []),
    ...(change.seen?.length ? [shownBy(change)] : [])].join('\n');
  const offered = log.turns.flatMap((t) => t.offered.map((c) => ({ c, turn: t.turn })));
  const range = (builds, user) => {
    if (!builds.length) return '-';
    const values = builds.map((b) => b[user]);
    return `${Math.min(...values).toFixed(1)}% to ${Math.max(...values).toFixed(1)}%`;
  };
  const rows = log.turns.map((t) => {
    const working = t.builds.filter((b) => b.works);
    return `| ${t.turn}${t.proof ? ' (proof)' : ''} | ${working.length} of ${t.builds.length} | ${range(working, 'ordinary')} | ${range(working, 'unusual')} |`;
  });
  const names = (field) => [...new Set(allBuilds(log).map((b) => b[field]))];
  const why = {
    settled: 'Settled: the builds are close enough, and ten more agree.',
    stuck: 'Stuck: two turns in a row changed nothing.',
    budget: 'Stopped: another turn was expected to go over the budget.',
  };

  const report = [
    '# Report',
    why[log.stopped] ?? 'Not finished.',
    '## What crashes the real project',
    `${log.crashTries ?? 0} of ${TRIES * USERS.length} tries crashed it.`,
    list(crashes.map((c) => `- ${c.user}: ${inline(c.did)}`), 'Nothing found.'),
    '## What looks like an accident',
    list(offered.filter((o) => o.c.accident).map((o) => entry(o.c, o.turn)), 'Nothing found.'),
    '## How close the builds are',
    'The share of tries on which a working build differs from the real project, best to worst.',
    ...(log.counted ? [`Tries compared: ${log.counted.ordinary} ordinary, ${log.counted.unusual} unusual.`] : []),
    ['| Turn | Builds that work | Ordinary | Unusual |', '|---|---|---|---|', ...rows].join('\n'),
    '## What was added',
    list(log.turns.flatMap((t) => t.changed.map((c) => entry(c, t.turn))), 'Nothing.'),
    '## Offered to you',
    'Not in the description. Add any that you want.',
    list(offered.filter((o) => !o.c.accident).map((o) => entry(o.c, o.turn)), 'Nothing else.'),
    '## Cost',
    `${money(log.spent)} of ${money(project.settings.budget)}. Getting ready cost ${money(log.ready)}.`,
    '## Builders',
    list(names('builder').map((n) => `- ${n}: ${builderScore(log, n).toFixed(1)} points for each dollar`), 'None yet.'),
    '## Starts',
    list(names('start').map((n) => `- ${n}: ${startScore(log, n).toFixed(1)} points for each build`), 'None yet.'),
  ].join('\n\n');
  await save(path.join(project.folder, 'report.md'), report + '\n');
}

// ---------------------------------------------------------------- running

async function main() {
  if (process.argv.length !== 3) throw new Error('Usage: node canon/engine.mjs FOLDER');
  const project = await loadProject(path.resolve(process.argv[2]));
  const log = existsSync(project.logFile)
    ? await readJson(project.logFile)
    : { ready: 0, spent: 0, stopped: null, turns: [] };

  const opened = await canOpen(project.runner, project.real);
  if (!opened.ok) throw new Error(`The runner cannot open the real project: ${opened.why}`);

  const usersFile = path.join(project.folder, 'ready', 'users.json');
  if (!existsSync(usersFile)) await getReady(project, log);
  const users = await readJson(usersFile);

  let real = null;
  log.stopped = null;
  for (;;) {
    const next = nextTurn(project, log);
    if (next.stopped) {
      log.stopped = next.stopped;
      break;
    }
    if (!real) {
      console.log('Trying the real project.');
      real = await tryReal(project, users);
    }
    await takeTurn(project, log, users, real, next);
    await writeReport(project, log);
  }
  await saveJson(project.logFile, log);
  await writeReport(project, log);
  console.log(`Stopped: ${log.stopped}. Spent $${log.spent.toFixed(4)}. See ${path.join(project.folder, 'report.md')}`);
}

if (process.argv[2] === '--child') childMain();
else {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
```

Where the pages left something open, I chose as follows:

- **Finding the words:** it looks for `tree/` next to `engine.mjs` first, then one folder up, because the Tools page can be read either way.
- **Working pretend users:** each is tried 200 times, twice, on the real project. At least half the visits must finish and give the same result both times.
- **Close turns:** a turn that is close enough is still explained before the proof. A pending proof also comes before stopping as `stuck`.
- **Expected cost:** it uses the dearest cost seen so far for each builder and for the reader. Before the first turn there are no build costs yet, so that turn can go over a very small budget.
- **Extra log fields:** `log.json` also records the reader's cost per turn, whether the turn was explained, and the crash and try counts. These are used when it runs again and in the report.
- **Slow commands:** there is no time limit on builder or reader commands, so one that hangs will hold up the engine.
