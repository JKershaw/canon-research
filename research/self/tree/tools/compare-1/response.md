This is `canon/compare.mjs`. I haven't run it.

```js
#!/usr/bin/env node
// Compare: asks several builds the same questions and shows where they differ.
//
//   node canon/compare.mjs QUESTIONS RUNNER BUILD...
//
// Every probe runs in a process of its own, so a build that crashes, exits or
// never stops only loses its own answer.

import { fork } from 'node:child_process';
import { access, readFile, writeFile } from 'node:fs/promises';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AT_ONCE = 8;
const OPEN_MS = 30_000;
const PROBE_MS = 10_000;
const CLOSE_MS = 5_000;
const GRACE_MS = 1_000; // how long a child may overrun before it is killed

const TOO_SLOW = `took longer than ${PROBE_MS / 1000} seconds`;
const WORKER = '--compare-worker';
const SELF = fileURLToPath(import.meta.url);

// Kept from the start, in case a build replaces the global ones.
const { setTimeout, clearTimeout, setInterval } = globalThis;
const now = performance.now.bind(performance);

const failure = (reason) => ({ failed: true, answer: `failed: ${reason}` });

// ---------------------------------------------------------------- the child

function reasonFor(error) {
  try {
    return String(error?.message || error?.code || error || 'unknown error').trim();
  } catch {
    return 'unknown error';
  }
}

function asAnswer(value) {
  if (value === undefined || value === null) throw new Error('the probe returned nothing');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

async function runProbe({ runner, build, probe }) {
  const send = process.send.bind(process);
  const exit = process.exit.bind(process);
  const tell = (message) =>
    new Promise((done) => {
      try {
        send({ compare: message }, () => done());
      } catch {
        done();
      }
    });

  setInterval(() => {}, 1_000); // stay alive while waiting on a silent promise
  process.on('disconnect', () => exit(1));

  // An error thrown in the background counts as the build crashing.
  const crashed = new Promise((_, reject) => process.on('uncaughtException', reject));
  crashed.catch(() => {});

  let opening;
  let result;
  try {
    opening = (async () => {
      const module = await import(runner);
      const owner = typeof module.open === 'function' ? module : module.default;
      if (typeof owner?.open !== 'function') throw new Error('the runner has no open(build)');
      return owner.open(build);
    })();
    const args = (await Promise.race([opening, crashed]))?.args ?? {};
    await tell({ opened: true });

    const AsyncFunction = (async () => {}).constructor;
    const started = now();
    let timer;
    const tooSlow = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(TOO_SLOW)), PROBE_MS);
    });
    const running = (async () =>
      new AsyncFunction(...Object.keys(args), probe)(...Object.values(args)))();
    const value = await Promise.race([running, crashed, tooSlow]);
    clearTimeout(timer);
    // A probe that blocked the process can finish late, before the timer fires.
    if (now() - started > PROBE_MS) throw new Error(TOO_SLOW);
    result = { failed: false, answer: asAnswer(value) };
  } catch (error) {
    result = failure(reasonFor(error));
  }

  // The answer goes first, so that trouble while closing cannot lose it.
  await tell({ result });
  try {
    const closing = (async () => {
      const opened = await opening;
      await opened?.close?.();
    })();
    await Promise.race([closing, new Promise((done) => setTimeout(done, CLOSE_MS))]);
  } catch {
    // The answer is already in, and this process is about to end.
  }
  exit(0);
}

// --------------------------------------------------------------- the parent

const children = new Set();

// Kills a child and anything it started.
function sweep(child) {
  if (!child.pid) return;
  if (process.platform !== 'win32') {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch {
      // The group has gone already.
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // So has the child.
  }
}

function askBuild(job) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.JSON; // ours, and not something a build should act on
    const child = fork(SELF, [WORKER], {
      env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    children.add(child);

    let result;
    let timer;
    let ended = false;

    const limit = (ms, reason) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        result ??= failure(reason);
        sweep(child);
      }, ms);
    };

    const end = (reason) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      sweep(child);
      children.delete(child);
      resolve(result ?? failure(reason));
    };

    limit(OPEN_MS, `opening took longer than ${OPEN_MS / 1000} seconds`);

    child.on('message', (message) => {
      const news = message?.compare; // a build may send messages of its own
      if (!news) return;
      if (news.opened && !result) limit(PROBE_MS + GRACE_MS, TOO_SLOW);
      if (news.result) {
        result ??= news.result;
        limit(CLOSE_MS + GRACE_MS, 'closing took too long');
      }
    });

    child.on('error', (error) => {
      if (!child.pid) end(`could not start: ${reasonFor(error)}`);
    });

    child.on('exit', (code, signal) => {
      const reason = signal ? `crashed with ${signal}` : `exited early with code ${code}`;
      // The last message can arrive just after the exit does.
      if (child.connected) {
        child.once('disconnect', () => setImmediate(end, reason));
        setTimeout(end, GRACE_MS, reason).unref();
      } else {
        setImmediate(end, reason);
      }
    });

    child.send(job, () => {}); // if this fails, the exit is reported instead
  });
}

async function runAll(tasks) {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]();
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, tasks.length) }, worker));
}

// The end of the object starting at `start`, or -1 if it is never closed.
function objectEnd(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

function findQuestions(text) {
  for (let at = text.indexOf('{'); at !== -1; at = text.indexOf('{', at + 1)) {
    const end = objectEnd(text, at);
    if (end === -1) continue;
    let found;
    try {
      found = JSON.parse(text.slice(at, end));
    } catch {
      continue;
    }
    if (Array.isArray(found.questions)) return found.questions;
  }
  throw new Error('no JSON object with a "questions" list was found in the questions file');
}

function checkQuestions(questions) {
  questions.forEach((question, i) => {
    const name = `question ${i + 1}`;
    if (question?.kind !== 'differ' && question?.kind !== 'assume') {
      throw new Error(`${name}: "kind" must be "differ" or "assume"`);
    }
    for (const key of ['ask', 'probe']) {
      if (typeof question[key] !== 'string') throw new Error(`${name}: "${key}" must be text`);
    }
  });
  return questions;
}

function judge(question, results) {
  const counts = new Map();
  for (const { answer } of results) counts.set(answer, (counts.get(answer) ?? 0) + 1);

  const n = results.length;
  let samePairs = 0;
  for (const count of counts.values()) samePairs += count * (count - 1);
  const pairs = n * (n - 1);

  const failed = results.filter((result) => result.failed).length;
  const agree = counts.size === 1;
  return {
    question,
    results,
    failed,
    agree,
    counts: [...counts].sort((a, b) => b[1] - a[1]),
    chance: pairs ? (pairs - samePairs) / pairs : 0,
    holds: failed === 0 && agree === (question.kind === 'assume'),
  };
}

const oneLine = (text) =>
  text.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() || '(empty)';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function printedPage(judged, buildCount, percent) {
  const marked = judged.filter((item) => !item.holds).length;
  const lines = [
    `Compared ${plural(buildCount, 'build')} on ${plural(judged.length, 'question')}.`,
    marked ? `Marked with "!": ${marked}. The reason is under each one.` : 'Nothing is marked.',
    '',
  ];

  const ordered = [...judged].sort((a, b) => b.chance - a.chance);
  ordered.forEach((item, i) => {
    lines.push(`${item.holds ? ' ' : '!'} ${i + 1}. ${oneLine(item.question.ask)}`);
    for (const [answer, count] of item.counts) {
      lines.push(`       ${count} of ${buildCount}: ${oneLine(answer)}`);
    }
    if (item.failed) {
      lines.push(`     ! The probe failed on ${plural(item.failed, 'build')}.`);
    }
    if (item.question.kind === 'assume' && !item.agree) {
      lines.push('     ! The builds were expected to agree, but they differ.');
    }
    if (item.question.kind === 'differ' && item.agree) {
      lines.push('     ! The builds were expected to differ, but they agree.');
    }
    lines.push('');
  });

  lines.push(`Two builds differ on ${percent}% of questions.`);
  return `${lines.join('\n')}\n`;
}

async function main([questionsPath, runnerPath, ...buildList]) {
  // The same build named twice is still one build.
  const builds = [...new Set(buildList)];
  if (!questionsPath || !runnerPath || builds.length === 0) {
    console.error('Usage: node canon/compare.mjs QUESTIONS RUNNER BUILD...');
    process.exitCode = 2;
    return;
  }

  const questions = checkQuestions(findQuestions(await readFile(questionsPath, 'utf8')));
  const runnerFile = resolvePath(runnerPath);
  await access(runnerFile);
  const runner = pathToFileURL(runnerFile).href;

  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.on(signal, () => {
      for (const child of children) sweep(child);
      process.exit(code);
    });
  }

  const results = questions.map(() => new Array(builds.length));
  await runAll(
    questions.flatMap((question, q) =>
      builds.map((build, b) => async () => {
        results[q][b] = await askBuild({ runner, build, probe: question.probe });
      }),
    ),
  );

  const judged = questions.map((question, q) => judge(question, results[q]));
  const total = judged.reduce((sum, item) => sum + item.chance, 0);
  const percent = (judged.length ? (100 * total) / judged.length : 0).toFixed(1);

  process.stdout.write(printedPage(judged, builds.length, percent));

  if (process.env.JSON) {
    const report = {
      percent: Number(percent),
      questions: judged.map((item) => ({
        kind: item.question.kind,
        ask: item.question.ask,
        holds: item.holds,
        answers: Object.fromEntries(builds.map((build, b) => [build, item.results[b].answer])),
      })),
    };
    await writeFile(process.env.JSON, `${JSON.stringify(report, null, 2)}\n`);
  }
}

if (process.argv[2] === WORKER && process.send) {
  process.argv.length = 2; // builds should not see our argument
  process.once('message', runProbe);
} else {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`compare: ${reasonFor(error)}`);
    process.exitCode = 1;
  });
}
```

Where the pages left something open, I decided:

- **Isolation:** each question and build pair gets its own process. When it ends, anything it started is killed too, except on Windows, where only the process itself is killed.
- **Time limits:** the ten seconds covers only the probe. Opening a build has its own 30-second limit, and closing has 5 seconds.
- **Probe results:** a probe that returns nothing counts as failed. Other values that aren't strings are turned into text.
- **Builds:** a build named twice is counted once. With only one build, the percentage is 0.0.
- **Output from builds:** anything a build or the runner prints is discarded, so it can't get mixed into the page.
- **JSON report:** `percent` is a number rounded to one decimal place, matching the last line of the page.