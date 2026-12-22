```js
#!/usr/bin/env node
// canon/compare.mjs: asks several builds the same questions and shows where they differ.
//
//   node canon/compare.mjs QUESTIONS RUNNER BUILD...
//   JSON=report.json node canon/compare.mjs QUESTIONS RUNNER BUILD...
//
// Every question for every build runs in its own process, so a build that
// crashes, exits or loops for ever only spoils its own answer.

import { fork } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspect } from 'node:util';

const SELF = fileURLToPath(import.meta.url);
const CHILD_FLAG = '--ask-one';
const LIMIT = 10_000;   // for opening, for the probe, and for closing
const GRACE = 2_000;    // extra time before a stuck process is killed
const STARTUP = 30_000; // for Node itself to start
const AT_ONCE = 8;
const TOO_SLOW = 'took longer than 10 seconds';
const TOO_SLOW_TO_OPEN = 'opening the build took longer than 10 seconds';

if (process.argv[2] === CHILD_FLAG && process.send) {
  runChild();
} else {
  main().catch((error) => {
    console.error(`compare: ${error.message}`);
    process.exitCode = 1;
  });
}

// ---------------------------------------------------------------- the command

async function main() {
  const [questionsFile, runnerFile, ...builds] = process.argv.slice(2);
  if (!questionsFile || !runnerFile || builds.length === 0) {
    throw new Error('usage: node canon/compare.mjs QUESTIONS RUNNER BUILD...');
  }
  if (builds.length < 2) throw new Error('give at least two builds to compare');
  if (new Set(builds).size !== builds.length) throw new Error('the same build is listed twice');

  const questions = readQuestions(questionsFile);
  const runner = path.resolve(runnerFile);
  if (!existsSync(runner) || !statSync(runner).isFile()) {
    throw new Error(`there is no runner at ${runnerFile}`);
  }

  const results = await askEverything(questions, pathToFileURL(runner).href, builds);
  const judged = questions.map((question, i) => judge(question, results[i], builds));
  const percent = (100 * judged.reduce((sum, q) => sum + q.disagreement, 0) / judged.length).toFixed(1);

  if (process.env.JSON) {
    const report = {
      percent: Number(percent),
      questions: judged.map(({ kind, ask, holds, answers }) => ({ kind, ask, holds, answers })),
    };
    try {
      writeFileSync(process.env.JSON, `${JSON.stringify(report, null, 2)}\n`);
    } catch (error) {
      console.error(`compare: could not write ${process.env.JSON}: ${error.message}`);
      process.exitCode = 1;
    }
  }

  printPage(judged, builds.length, percent);
}

function readQuestions(file) {
  const text = readFileSync(file, 'utf8');
  const found = findQuestionsObject(text);
  if (!found) throw new Error(`${file} holds no JSON object with a "questions" list`);
  if (found.questions.length === 0) throw new Error(`${file} has no questions`);

  found.questions.forEach((q, i) => {
    const wrong =
      !q || typeof q !== 'object' ? 'is not an object'
      : q.kind !== 'differ' && q.kind !== 'assume' ? 'needs "kind" to be "differ" or "assume"'
      : typeof q.ask !== 'string' ? 'needs an "ask" string'
      : typeof q.probe !== 'string' ? 'needs a "probe" string'
      : null;
    if (wrong) throw new Error(`question ${i + 1} ${wrong}`);
  });
  return found.questions;
}

// The object usually arrives with chatter around it, which may itself contain
// braces, so try each "{" in turn until one gives what we are after.
function findQuestionsObject(text) {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    const end = closingBrace(text, start);
    if (end === -1) continue;
    try {
      const value = JSON.parse(text.slice(start, end + 1));
      if (Array.isArray(value.questions)) return value;
    } catch {
      // Not JSON. Keep looking.
    }
  }
  return null;
}

function closingBrace(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

// ------------------------------------------------------------------ the asking

async function askEverything(questions, runner, builds) {
  const results = questions.map(() => new Array(builds.length));
  const jobs = questions.flatMap((question, q) =>
    builds.map((build, b) => ({ q, b, job: { runner, build, probe: question.probe } })));

  const running = new Set();
  const stop = (signal) => {
    for (const child of running) killTree(child);
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { q, b, job } = jobs[next++];
      results[q][b] = await askOne(job, running);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, jobs.length) }, worker));

  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  return results;
}

function askOne(job, running) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.JSON;

    let child;
    let result = null;
    let phase = 'start';
    let timer;
    let exitTimer;
    let done = false;

    const failure = (reason) => ({ answer: `failed: ${reason}`, failed: true });
    const finish = (fallback) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(exitTimer);
      if (child) {
        killTree(child);
        running.delete(child);
      }
      resolve(result ?? failure(fallback));
    };

    try {
      child = fork(SELF, [CHILD_FLAG], {
        env,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        // Its own process group, so anything the build starts can be killed too.
        detached: process.platform !== 'win32',
      });
    } catch (error) {
      finish(`could not start a process: ${error.message}`);
      return;
    }
    running.add(child);

    const allow = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        finish(
          phase === 'probe' ? TOO_SLOW
          : phase === 'open' ? TOO_SLOW_TO_OPEN
          : 'the process did not start');
      }, ms);
    };
    allow(STARTUP);

    child.on('message', (message) => {
      if (message?.phase === 'open' || message?.phase === 'probe') {
        phase = message.phase;
        allow(LIMIT + GRACE);
      } else if (message?.phase === 'answer') {
        phase = 'close';
        result = { answer: String(message.answer), failed: Boolean(message.failed) };
        allow(2 * LIMIT + GRACE);
      }
    });

    const ending = (code, signal) =>
      signal ? `the build crashed (${signal})` : `the build ended the process (code ${code})`;
    child.on('error', (error) => finish(`process error: ${error.message}`));
    child.on('exit', (code, signal) => {
      killTree(child);
      // "close" normally follows once the last messages are in.
      exitTimer = setTimeout(() => finish(ending(code, signal)), 1_000);
    });
    child.on('close', (code, signal) => finish(ending(code, signal)));

    child.send(job, (error) => {
      if (error) finish(`could not reach the process: ${error.message}`);
    });
  });
}

function killTree(child) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') child.kill('SIGKILL');
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

// ------------------------------------------------- inside one question's process

function runChild() {
  const exit = process.exit.bind(process);
  process.on('disconnect', () => exit(1));
  process.once('message', (job) => answerOne(job, exit));
}

async function answerOne({ runner, build, probe }, exit) {
  const send = (message) => new Promise((done) => process.send(message, () => done()));

  // Anything thrown where nobody can catch it still fails this question,
  // and still leaves us able to close the build.
  let crash;
  const crashed = new Promise((_, reject) => { crash = reject; });
  crashed.catch(() => {});
  process.on('uncaughtException', (error) => crash(error));
  process.on('unhandledRejection', (error) => crash(error));
  process.exit = (code) => {
    const error = new Error(`the build called process.exit(${code ?? ''})`);
    crash(error);
    throw error;
  };

  let opening;
  let result;
  try {
    await send({ phase: 'open' });
    opening = (async () => {
      const module = await import(runner);
      const open = module.open ?? module.default?.open;
      if (typeof open !== 'function') throw new Error('the runner has no open(build)');
      return open(build);
    })();
    const opened = await within(Promise.race([crashed, opening]), LIMIT, TOO_SLOW_TO_OPEN);

    await send({ phase: 'probe' });
    const started = performance.now();
    const run = async () => {
      const args = opened?.args ?? {};
      const names = Object.keys(args).filter(isUsableName);
      const AsyncFunction = (async () => {}).constructor;
      return new AsyncFunction(...names, probe)(...names.map((name) => args[name]));
    };
    const value = await within(Promise.race([crashed, run()]), LIMIT, TOO_SLOW);
    // A probe that never yields cannot be interrupted by a timer.
    if (performance.now() - started > LIMIT) throw new Error(TOO_SLOW);
    result = { answer: asText(value), failed: false };
  } catch (error) {
    result = { answer: `failed: ${reasonFor(error, build)}`, failed: true };
  }
  await send({ phase: 'answer', ...result });

  try {
    // If opening was too slow, it may yet finish and still need closing.
    const opened = await within(opening, LIMIT, TOO_SLOW_TO_OPEN);
    await within((async () => opened?.close?.())(), LIMIT, 'closing took too long');
  } catch {
    // The answer is already in. A bad close does not change it.
  }
  exit(0);
}

function within(promise, ms, message) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function isUsableName(name) {
  try {
    new Function(name, '');
    return /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u.test(name);
  } catch {
    return false;
  }
}

function asText(value) {
  if (typeof value === 'string') return value;
  try {
    const json = JSON.stringify(value);
    if (json !== undefined) return json;
  } catch {
    // Circular, a BigInt, and so on.
  }
  return inspect(value, { breakLength: Infinity });
}

// The first line only, without the build's own folder, so that builds which
// fail in the same way are counted as giving the same answer.
function reasonFor(error, build) {
  try {
    let reason = String(error?.message || error).split('\n')[0];
    const folder = path.resolve(build);
    if (existsSync(folder) && folder !== path.parse(folder).root) {
      reason = reason
        .replaceAll(pathToFileURL(folder).href, '<build>')
        .replaceAll(folder, '<build>');
    }
    return reason;
  } catch {
    return 'an error that could not be described';
  }
}

// ------------------------------------------------------------------- the page

function judge({ kind, ask }, results, builds) {
  const counts = new Map();
  for (const { answer } of results) counts.set(answer, (counts.get(answer) ?? 0) + 1);

  const n = builds.length;
  let samePairs = 0;
  for (const count of counts.values()) samePairs += count * (count - 1);
  const disagreement = 1 - samePairs / (n * (n - 1));

  const failed = results.some((r) => r.failed);
  const differs = counts.size > 1;
  const notes = [];
  if (kind === 'differ' && !differs) notes.push('expected the builds to differ, but they agree');
  if (kind === 'assume' && differs) notes.push('expected the builds to agree, but they differ');
  if (failed) notes.push('a probe failed');

  return {
    kind,
    ask,
    holds: notes.length === 0,
    notes,
    disagreement,
    counts: [...counts].sort((a, b) => b[1] - a[1]),
    answers: Object.fromEntries(builds.map((build, i) => [build, results[i].answer])),
  };
}

function printPage(judged, total, percent) {
  const ordered = [...judged].sort((a, b) => b.disagreement - a.disagreement);
  const marked = judged.filter((q) => !q.holds).length;

  console.log(`${judged.length} questions, ${total} builds, ${marked} marked with "!"\n`);
  ordered.forEach((q, i) => {
    console.log(`${q.holds ? ' ' : '!'} ${i + 1}. ${printable(q.ask, 1000)}`);
    for (const [answer, count] of q.counts) {
      console.log(`       ${String(count).padStart(String(total).length)} of ${total}   ${printable(answer, 300)}`);
    }
    if (!q.holds) console.log(`       (${q.notes.join('; ')})`);
    console.log('');
  });
  console.log(`Two builds differ on ${percent}% of questions.`);
}

// Answers come from unread code: keep them on one line and away from the terminal.
function printable(text, longest) {
  const clean = text
    .replace(/\r?\n/g, ' ⏎ ')
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ');
  if (clean === '') return '(nothing)';
  return clean.length > longest ? `${clean.slice(0, longest)}…` : clean;
}
```

I haven't run this, because I have no tool here for running code.

Where the page left things open, I decided the following:

- **Isolation:** each question and build pair gets its own process. If a build crashes, loops or calls `process.exit`, only that answer is lost. A build stuck in a synchronous loop has to be killed, so `close()` can't run for it.
- **Time limits:** opening and closing a build each get ten seconds, the same as the probe.
- **Builds:** you need at least two, and listing the same one twice is an error.
- **Failure reasons:** only the first line is kept, and the build's folder path is replaced with `<build>`. This way identical failures count as the same answer.
- **Safety:** separate processes protect the comparison from crashes, but they are not a sandbox. Unread builds can still reach your files and network.