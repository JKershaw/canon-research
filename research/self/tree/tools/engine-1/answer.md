I haven't run this. It goes in `canon/engine.mjs` and needs `canon/compare.mjs` beside it.

```js
#!/usr/bin/env node
// Engine: spends a budget on finding out what a description leaves out.
// Usage: node canon/engine.mjs FOLDER

import { spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPARE = join(dirname(fileURLToPath(import.meta.url)), 'compare.mjs');
const COMMAND_TIMEOUT = 60 * 60 * 1000; // a builder or reader that hangs is given up on
const COMPARES_AT_ONCE = 3; // each Compare already runs up to eight probes at once
const MAX_OUTPUT = 64 * 1024 * 1024;
const BUILDS_FOR_READER = 4;
const WINDOWS = process.platform === 'win32';

// ---------------------------------------------------------------- files

function readText(path, fallback) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}

function readJson(path, fallback) {
  const text = readText(path, fallback === undefined ? undefined : '');
  if (text === '' && fallback !== undefined) return fallback;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${path} is not valid JSON: ${error.message}`);
  }
}

// Written beside the target and renamed, so an interruption never leaves half a file.
function save(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n';
  writeFileSync(path + '.tmp', text);
  renameSync(path + '.tmp', path);
}

function withoutThrowing(action) {
  try { action(); } catch { /* tidying up is best effort */ }
}

const removeFolder = (path) =>
  withoutThrowing(() => rmSync(path, { recursive: true, force: true, maxRetries: 2 }));

// ---------------------------------------------------------------- processes

const live = new Set();

// Each process leads its own group, so whatever it started can be stopped with it.
function killTree(child) {
  if (!child.pid) return;
  withoutThrowing(() => (WINDOWS ? child.kill('SIGKILL') : process.kill(-child.pid, 'SIGKILL')));
}

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => {
    for (const child of live) killTree(child);
    process.exit(code);
  });
}

function run(command, args, { input = '', timeout, ...options }) {
  return new Promise((done) => {
    const child = spawn(command, args, {
      ...options, detached: !WINDOWS, stdio: ['pipe', 'pipe', 'pipe'],
    });
    live.add(child);
    const output = { stdout: [], stderr: [] };
    let timedOut = false;
    let exitCode = null;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      live.delete(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      done({
        ok: exitCode === 0 && !timedOut,
        timedOut,
        stdout: Buffer.concat(output.stdout).toString('utf8'),
        stderr: Buffer.concat(output.stderr).toString('utf8'),
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      setTimeout(finish, 2000);
    }, timeout);

    for (const name of ['stdout', 'stderr']) {
      let size = 0;
      child[name].on('data', (chunk) => {
        size += chunk.length;
        if (size <= MAX_OUTPUT) output[name].push(chunk);
      });
      child[name].on('error', () => {});
    }
    child.on('error', (error) => {
      output.stderr.push(Buffer.from(String(error.message)));
      finish();
    });
    child.on('exit', (code) => {
      exitCode = code;
      killTree(child); // anything left running in the background
      setTimeout(finish, 1000); // in case a stray process still holds the output open
    });
    child.on('close', finish);
    child.stdin.on('error', () => {}); // a command may not read its input
    child.stdin.end(input);
  });
}

// Runs a builder or the reader. `cost` is counted even when the command failed.
async function runCommand(command, message) {
  const cwd = mkdtempSync(join(tmpdir(), 'canon-command-'));
  try {
    const result = await run(command, [], {
      input: message, cwd, shell: true, timeout: COMMAND_TIMEOUT,
    });
    let reply = null;
    withoutThrowing(() => { reply = JSON.parse(result.stdout); });
    const costKnown = Number.isFinite(reply?.cost) && reply.cost >= 0;
    const textKnown = typeof reply?.text === 'string';
    return {
      ok: result.ok && costKnown && textKnown,
      cost: costKnown ? reply.cost : 0,
      text: textKnown
        ? reply.text
        : [result.timedOut ? 'The command never ended.' : '', result.stdout, result.stderr]
          .filter(Boolean).join('\n'),
    };
  } finally {
    removeFolder(cwd);
  }
}

// ---------------------------------------------------------------- Compare

function limiter(limit) {
  let running = 0;
  const waiting = [];
  return async (task) => {
    if (running >= limit) await new Promise((go) => waiting.push(go));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next(); // hands its place over
      else running--;
    }
  };
}

const compareSlot = limiter(COMPARES_AT_ONCE);

// One run of Compare on one build. Null means that Compare itself did not survive.
async function compareOnce(questions, runner, build) {
  const work = mkdtempSync(join(tmpdir(), 'canon-compare-'));
  try {
    const questionsPath = join(work, 'questions.json');
    const resultPath = join(work, 'result.json');
    save(questionsPath, {
      questions: questions.map(({ ask, probe }) => ({ kind: 'differ', ask, probe })),
    });
    await run(process.execPath, [COMPARE, questionsPath, runner, build], {
      cwd: work,
      env: { ...process.env, JSON: resultPath },
      timeout: 30_000 + Math.ceil(questions.length / 8) * 25_000,
    });
    const results = readJson(resultPath, null)?.questions;
    if (!Array.isArray(results) || results.length !== questions.length) return null;
    return results.map((result) => {
      const [answer] = Object.values(result.answers ?? {});
      return answer === undefined ? 'failed: no answer' : String(answer);
    });
  } catch {
    return null;
  } finally {
    removeFolder(work);
  }
}

// Every build gets its own Compare, so a build that takes the process down only
// harms itself. When that happens, halving the questions finds the ones that do it.
async function askBuild(questions, runner, build) {
  if (questions.length === 0) return [];
  const answers = await compareSlot(() => compareOnce(questions, runner, build));
  if (answers) return answers;
  if (questions.length === 1) return ['failed: the build crashed or never ended'];
  const half = Math.ceil(questions.length / 2);
  const parts = await Promise.all([
    askBuild(questions.slice(0, half), runner, build),
    askBuild(questions.slice(half), runner, build),
  ]);
  return parts.flat();
}

const failed = (answer) => answer.startsWith('failed:');

async function opens(runner, build) {
  const [answer] = await askBuild([{ ask: 'Does it open?', probe: "return 'yes';" }], runner, build);
  return { ok: answer === 'yes', answer };
}

// ---------------------------------------------------------------- reading answers

function longestCodeBlock(text) {
  let longest = null;
  let open = null;
  const close = () => {
    const code = open.lines.join('\n');
    if (code.trim() && (longest === null || code.length > longest.length)) longest = code;
    open = null;
  };
  for (const line of text.split(/\r?\n/)) {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open) {
      const closes = fence && fence[1][0] === open.mark[0]
        && fence[1].length >= open.mark.length && !fence[2].trim();
      if (closes) close();
      else open.lines.push(line);
    } else if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      open = { mark: fence[1], lines: [] };
    }
  }
  if (open) close();
  return longest;
}

// The end of the JSON object that starts at `start`, or -1.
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
  for (const match of text.matchAll(/\{(?=\s*")/g)) {
    const end = objectEnd(text, match.index);
    if (end < 0) continue;
    try {
      const value = JSON.parse(text.slice(match.index, end));
      if (Array.isArray(value.questions)) return value.questions;
    } catch { /* not this one */ }
  }
  return null;
}

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();
const plainLine = (text) => oneLine(text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''));

function newQuestions(found, turn, known) {
  const key = (q) => JSON.stringify([q.probe.trim(), q.line]);
  const seen = new Set(known.map(key));
  const fresh = [];
  found.forEach((item, index) => {
    if (![item?.ask, item?.probe, item?.line].every((v) => typeof v === 'string' && v.trim())) return;
    const question = {
      id: `${turn}-${index + 1}`,
      turn,
      ask: oneLine(item.ask),
      probe: item.probe,
      line: plainLine(item.line),
      real: null,
      answers: {},
    };
    if (!question.line || seen.has(key(question))) return;
    seen.add(key(question));
    fresh.push(question);
  });
  return fresh;
}

// ---------------------------------------------------------------- the description

const linesIn = (description) => new Set(description.split(/\r?\n/).map(plainLine));

function addRules(description, rules) {
  if (rules.length === 0) return description;
  const eol = description.includes('\r\n') ? '\r\n' : '\n';
  const lines = description.split(/\r?\n/);
  while (lines.length && !lines.at(-1).trim()) lines.pop();

  let heading = -1;
  let end = lines.length;
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    if (heading < 0) {
      if (/^##\s+Rules\s*#*\s*$/.test(lines[i])) heading = i;
    } else if (/^#{1,6}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }

  if (heading < 0) {
    if (lines.length) lines.push('');
    lines.push('## Rules', '', ...rules.map((rule) => `- ${rule}`));
    return lines.join(eol) + eol;
  }

  let last = -1;
  for (let i = heading + 1; i < end; i++) if (/^[-*+]\s/.test(lines[i])) last = i;
  if (last >= 0) {
    const bullet = lines[last][0];
    // Step over the rest of the last item, including indented paragraphs.
    for (let i = last + 1; i < end; i++) {
      if (!lines[i].trim()) continue;
      if (/^\s/.test(lines[i]) || i === last + 1) last = i;
      else break;
    }
    lines.splice(last + 1, 0, ...rules.map((rule) => `${bullet} ${rule}`));
  } else {
    let at = end;
    while (at > heading + 1 && !lines[at - 1].trim()) at--;
    const added = ['', ...rules.map((rule) => `- ${rule}`)];
    if (at === end && end < lines.length) added.push('');
    lines.splice(at, 0, ...added);
  }
  return lines.join(eol) + eol;
}

// ---------------------------------------------------------------- scores and choosing

function countAnswers(answers) {
  const counts = new Map();
  for (const answer of answers) counts.set(answer, (counts.get(answer) ?? 0) + 1);
  return counts;
}

// Commonest first. Between equals, the first in the alphabet.
const ranked = (counts) =>
  [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

const total = (items, value) => items.reduce((sum, item) => sum + value(item), 0);
const mean = (items, value) => (items.length ? total(items, value) / items.length : null);
const tidy = (number) => Math.round(number * 1e9) / 1e9;
const allBuilds = (log) => log.turns.flatMap((turn) => turn.builds);

function builderScore(log, name) {
  const builds = allBuilds(log).filter((b) => b.builder === name);
  // The floor keeps a free builder's score finite, so that halving still works on it.
  return total(builds, (b) => b.points) / Math.max(total(builds, (b) => b.cost), 1e-6);
}

function startScore(log, name) {
  return mean(allBuilds(log).filter((b) => b.start === name), (b) => b.points) ?? 0;
}

function picker(options, tried, scoreOf) {
  const states = options.map((option) => ({
    option, tried: tried.has(option.name), score: scoreOf(option.name), picked: 0,
  }));
  return () => {
    let best = states.find((s) => !s.tried);
    if (!best) {
      // Equal scores go to whatever was picked least this turn, to keep a mixture.
      [best] = [...states].sort((a, b) => b.score - a.score || a.picked - b.picked);
    }
    if (!best) return null;
    best.tried = true;
    best.picked++;
    best.score /= 2;
    return best.option;
  };
}

function planTurn(settings, log) {
  const builds = allBuilds(log);
  const nextBuilder = picker(
    settings.builders, new Set(builds.map((b) => b.builder)), (name) => builderScore(log, name));
  const nextStart = picker(
    settings.starts, new Set(builds.map((b) => b.start)), (name) => startScore(log, name));
  return Array.from({ length: settings.batch }, () => ({
    builder: nextBuilder(), start: nextStart(),
  }));
}

function expectedCost(plan, log) {
  const builds = allBuilds(log);
  const usual = mean(builds, (b) => b.cost) ?? 0;
  const building = total(plan, ({ builder }) =>
    mean(builds.filter((b) => b.builder === builder.name), (b) => b.cost) ?? usual);
  // What a turn cost beyond its builds went to the reader. After an interruption this
  // includes the lost work too, which only makes the estimate more careful.
  const reading = log.turns.map((turn, i) =>
    Math.max(0, turn.spent - (log.turns[i - 1]?.spent ?? 0) - total(turn.builds, (b) => b.cost)));
  return building + (mean(reading, (cost) => cost) ?? 0);
}

// ---------------------------------------------------------------- the reader's message

function fenced(text) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text.replace(/\n$/, '')}\n${fence}`;
}

function chooseForReader(builds) {
  const seen = new Set();
  const first = [];
  const rest = [];
  for (const build of builds.filter((b) => b.works)) {
    (seen.has(build.builder) ? rest : first).push(build);
    seen.add(build.builder);
  }
  return [...first, ...rest].slice(0, BUILDS_FOR_READER);
}

function readerMessage(instructions, description, realCode, codes) {
  const parts = [instructions.trim(), '# The description', fenced(description)];
  if (realCode !== null) parts.push('# The real project', fenced(realCode));
  codes.forEach((code, i) => parts.push(`# Build ${i + 1}`, fenced(code)));
  return parts.join('\n\n') + '\n';
}

// ---------------------------------------------------------------- the report

const money = (amount) => `$${amount.toFixed(amount !== 0 && amount < 0.1 ? 4 : 2)}`;
const quote = (answer) => {
  const text = oneLine(String(answer)).replaceAll('`', "'");
  return '`' + ((text.length > 200 ? text.slice(0, 200) + '…' : text) || '(nothing)') + '`';
};
const cell = (text) => oneLine(String(text)).replaceAll('|', '\\|');
const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`).join('\n');
const answersIn = (question, turn) => Object.entries(question.answers)
  .filter(([id]) => id.startsWith(`${turn}/`)).map(([, answer]) => answer);
const describeAnswers = (answers) =>
  ranked(countAnswers(answers)).map(([answer, n]) => `${quote(answer)} (${n})`).join(', ');

function makeReport({ settings, log, questions, description, descriptionAt }) {
  const last = log.turns.at(-1);
  const out = ['# Report', ''];
  const why = {
    settled: 'It stopped because two turns in a row needed no new line. The description has settled.',
    budget: 'It stopped because another turn was expected to go over the budget.',
    owner: 'It stopped because only you can answer the questions below.',
  };
  out.push(`${log.turns.length} turn(s), ${money(log.spent)} spent of ${money(settings.budget)}. `
    + (why[log.stopped] ?? 'It has not finished yet.'), '');
  if (!last) return out.join('\n');

  if (!last.builds.some((b) => b.works)) {
    out.push('**No build worked in the last turn, so it found nothing out.** Look at each '
      + `\`answer.md\` in \`turns/${last.turn}\` to see what went wrong.`, '');
  }

  if (settings.real) {
    const said = new Map();
    const saidAt = (turn) => {
      if (!said.has(turn)) {
        said.set(turn, linesIn(turn > last.turn ? description : descriptionAt(turn)));
      }
      return said.get(turn);
    };
    const now = linesIn(description);
    const added = new Map();
    const ignored = [];
    const right = [];

    for (const question of questions) {
      let everWrong = false;
      const misses = [];
      for (const { turn } of log.turns) {
        const answers = answersIn(question, turn);
        const wrong = answers.filter((answer) => answer !== question.real);
        if (!wrong.length) continue;
        everWrong = true;
        if (saidAt(turn).has(question.line)) {
          misses.push(`turn ${turn}: ${wrong.length} of ${answers.length} builds, ${describeAnswers(wrong)}`);
        } else if (saidAt(turn + 1).has(question.line)) {
          if (!added.has(question.line)) added.set(question.line, []);
          added.get(question.line).push({ question, turn, wrong, asked: answers.length });
        }
      }
      if (misses.length) ignored.push({ question, misses });
      if (!everWrong && Object.keys(question.answers).length && !now.has(question.line)) {
        right.push(question);
      }
    }

    out.push('## What was added, and why', '');
    if (!added.size) out.push('Nothing.');
    for (const [line, reasons] of added) {
      out.push(`- **${line}**`);
      for (const { question, turn, wrong, asked } of reasons) {
        out.push(`  - Turn ${turn}: ${question.ask} The real project: ${quote(question.real)}. `
          + `${wrong.length} of ${asked} builds differed: ${describeAnswers(wrong)}.`);
      }
    }
    if (total(log.turns, (t) => t.added) > added.size) {
      out.push('', 'Some other lines were added too. Their questions have since been thrown away '
        + 'or their lines changed, so check them by eye.');
    }

    out.push('', '## Said but not followed', '');
    if (!ignored.length) out.push('Nothing.');
    for (const { question, misses } of ignored) {
      out.push(`- **${question.line}** ${question.ask} The real project: ${quote(question.real)}.`);
      for (const miss of misses) out.push(`  - ${miss}`);
    }

    out.push('', '## What every build got right without being told', '');
    if (!right.length) out.push('Nothing.');
    for (const question of right) out.push(`- ${question.ask} ${quote(question.real)}`);
  } else {
    const asked = questions
      .map((question) => ({ question, answers: answersIn(question, last.turn) }))
      .filter(({ answers }) => answers.length);
    const kinds = ({ answers }) => new Set(answers).size;
    const differ = asked.filter((q) => kinds(q) > 1).sort((a, b) => kinds(b) - kinds(a));
    const agree = asked.filter((q) => kinds(q) === 1);

    out.push('## Questions for you', '',
      'The builds differ on these. If you have a preference, add a line to the description.', '');
    if (!differ.length) out.push('None.');
    for (const { question, answers } of differ) {
      out.push(`- **${question.ask}**`, `  - Builds: ${describeAnswers(answers)}`,
        `  - A line that would settle it: ${question.line}`);
    }
    out.push('', '## What every build did without being asked to differ', '',
      'Agreeing does not make them right. Check that this is what you want.', '');
    if (!agree.length) out.push('Nothing.');
    for (const { question, answers } of agree) out.push(`- ${question.ask} ${quote(answers[0])}`);
  }

  out.push('', '## Turn by turn', '',
    'Surprise is about how many new answers one more build would bring.', '',
    table(['Turn', 'Working builds', 'Gaps', 'Lines added', 'Surprise', 'Cost', 'Total'],
      log.turns.map((turn, i) => [
        turn.turn,
        `${turn.builds.filter((b) => b.works).length} of ${turn.builds.length}`,
        turn.gaps,
        turn.added,
        turn.surprise === null ? 'unknown' : turn.surprise.toFixed(2),
        money(turn.spent - (log.turns[i - 1]?.spent ?? 0)),
        money(turn.spent),
      ])));

  const scoreRows = (names, field, scoreOf) => names.map((name) => {
    const builds = allBuilds(log).filter((b) => b[field] === name);
    return [name, builds.length, builds.filter((b) => b.works).length,
      total(builds, (b) => b.points).toFixed(2), money(total(builds, (b) => b.cost)),
      builds.length ? scoreOf(name, builds) : 'not tried'];
  });
  out.push('', '## Builders', '',
    table(['Builder', 'Builds', 'Working', 'Points', 'Cost', 'Points per dollar'],
      scoreRows(settings.builders.map((b) => b.name), 'builder', (name, builds) =>
        (total(builds, (b) => b.cost) > 0 ? builderScore(log, name).toFixed(2) : 'free'))));
  if (settings.starts.length) {
    out.push('', '## Starts', '',
      table(['Start', 'Builds', 'Working', 'Points', 'Cost', 'Points per build'],
        scoreRows(settings.starts.map((s) => s.name), 'start', (name) =>
          startScore(log, name).toFixed(2))));
  }

  const broken = allBuilds(log).filter((b) => !b.works);
  if (broken.length) {
    out.push('', '## Builds that did not work', '',
      ...broken.map((b) => `- \`turns/${b.id}\` by ${b.builder}`));
  }
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------- settings

function loadSettings(folder) {
  const raw = readJson(join(folder, 'engine.json'));
  const need = (ok, what) => { if (!ok) throw new Error(`engine.json needs ${what}`); };
  const filled = (value) => typeof value === 'string' && value.trim() !== '';
  const command = (value) => filled(value?.name) && filled(value?.command);
  need(Number.isFinite(raw.budget) && raw.budget >= 0, '`budget`, in dollars');
  need(Number.isInteger(raw.batch) && raw.batch > 0, '`batch`, a whole number of builds');
  need(filled(raw.ask), '`ask`, the text that tells a builder what to return');
  need(filled(raw.file), '`file`, a file name');
  need(Array.isArray(raw.builders) && raw.builders.length > 0 && raw.builders.every(command),
    '`builders`, a list of { name, command }');
  need(command(raw.reader), '`reader`, one { name, command }');
  need(filled(raw.runner), '`runner`, the path of a module');
  const starts = raw.starts ?? [];
  need(Array.isArray(starts) && starts.every((s) => filled(s?.name) && typeof s.text === 'string'),
    '`starts` to be a list of { name, text }');
  const settings = {
    ...raw,
    starts,
    runner: resolve(folder, raw.runner),
    real: raw.real ? resolve(folder, raw.real) : null,
  };
  need(existsSync(settings.runner), `a runner that exists, not ${settings.runner}`);
  need(!settings.real || existsSync(settings.real), `a real project that exists, not ${settings.real}`);
  return settings;
}

// ---------------------------------------------------------------- the engine

async function main() {
  if (process.argv.length !== 3) throw new Error('Usage: node canon/engine.mjs FOLDER');
  const folder = resolve(process.argv[2]);
  const at = (...parts) => join(folder, ...parts.map(String));
  const settings = loadSettings(folder);
  if (!existsSync(COMPARE)) throw new Error(`Compare is missing: ${COMPARE}`);
  readText(at('description.md'));
  readText(at('reader.md'));

  const log = readJson(at('log.json'), { spent: 0, stopped: null, turns: [] });
  log.stopped = null;

  // log.json is written last, so anything newer than it is from a turn that never finished.
  const lastFinished = log.turns.at(-1)?.turn ?? 0;
  let questions = readJson(at('questions.json'), [])
    .filter((q) => q.turn <= lastFinished)
    .map((q) => ({
      ...q,
      answers: Object.fromEntries(Object.entries(q.answers)
        .filter(([id]) => Number(id.split('/')[0]) <= lastFinished)),
    }));

  const saveLog = () => save(at('log.json'), log);
  const spend = (cost) => {
    log.spent = tidy(log.spent + cost);
    saveLog(); // money is remembered even if the turn is interrupted
  };
  const descriptionAt = (turn) => readText(at('turns', turn, 'description.md'), '');
  const report = () => save(at('report.md'), makeReport({
    settings, log, questions, descriptionAt, description: readText(at('description.md')),
  }));

  // Turns only count towards settling if they were about the description as it is now.
  const hasSettled = () => {
    const lastTwo = log.turns.slice(-2);
    const now = readText(at('description.md'));
    return lastTwo.length === 2
      && lastTwo.every((t) => t.added === 0 && descriptionAt(t.turn) === now);
  };

  const reasonToStop = (plan, turnsNow) => {
    if (!settings.real && turnsNow > 0) return 'owner';
    if (settings.real && hasSettled()) return 'settled';
    if (settings.budget === 0 && log.turns.length === 0) return 'budget';
    if (log.spent + expectedCost(plan, log) > settings.budget + 1e-9) return 'budget';
    return null;
  };

  const buildOne = async ({ builder, start }, turn, number, description) => {
    const id = `${turn}/${number}`;
    const dir = at('turns', turn, number);
    const message = [start?.text, settings.ask, description].filter(Boolean).join('\n\n');
    save(join(dir, 'message.md'), message);
    const reply = await runCommand(builder.command, message);
    spend(reply.cost);
    save(join(dir, 'answer.md'), reply.text);
    const code = longestCodeBlock(reply.text);
    let works = false;
    if (reply.ok && code !== null) {
      save(join(dir, settings.file), code + '\n');
      works = (await opens(settings.runner, dir)).ok;
    }
    console.log(`  ${id} ${builder.name}${start ? ` / ${start.name}` : ''}: `
      + `${works ? 'works' : 'does not work'}, ${money(reply.cost)}`);
    return {
      id, builder: builder.name, start: start?.name ?? null, cost: reply.cost, works, points: 0,
    };
  };

  const runTurn = async (turn, plan) => {
    console.log(`Turn ${turn}`);
    removeFolder(at('turns', turn)); // left by an interrupted run
    const description = readText(at('description.md'));
    save(at('turns', turn, 'description.md'), description);

    // Build
    const builds = await Promise.all(
      plan.map((choice, i) => buildOne(choice, turn, i + 1, description)));
    const working = builds.filter((b) => b.works);

    // Read
    const message = readerMessage(
      readText(at('reader.md')),
      description,
      settings.real ? readText(join(settings.real, settings.file), null) : null,
      chooseForReader(builds).map((b) => readText(at('turns', b.id, settings.file))));
    save(at('turns', turn, 'reader-message.md'), message);
    const reply = await runCommand(settings.reader.command, message);
    spend(reply.cost);
    save(at('turns', turn, 'reader-answer.md'), reply.text);
    const found = reply.ok ? findQuestions(reply.text) : null;
    if (!found) console.log('  The reader gave no questions that could be read.');
    let asked = [...questions, ...newQuestions(found ?? [], turn, questions)];

    // Run. The real project goes first, so that bad questions are not put to the builds.
    if (settings.real) {
      const first = await askBuild(asked, settings.runner, settings.real);
      const second = await askBuild(asked, settings.runner, settings.real);
      const before = asked.length;
      asked = asked
        .map((q, i) => ({ ...q, real: first[i], sound: !failed(first[i]) && first[i] === second[i] }))
        .filter((q) => q.sound)
        .map(({ sound, ...q }) => q);
      if (asked.length < before) console.log(`  ${before - asked.length} question(s) thrown away`);
    } else {
      asked = asked.map((q) => ({ ...q, real: null }));
    }
    const answers = await Promise.all(
      working.map((b) => askBuild(asked, settings.runner, at('turns', b.id))));

    // Decide
    const alreadySaid = linesIn(description);
    const toAdd = new Set();
    let gaps = 0;
    let singles = 0;
    asked = asked.map((question, i) => {
      const given = working.map((b, n) => ({ build: b, answer: answers[n][i] }));
      const counts = countAnswers(given.map((g) => g.answer));
      const commonest = ranked(counts)[0]?.[0];
      for (const { build, answer } of given) {
        if (answer !== commonest) build.points += 1 / counts.get(answer);
      }
      singles += [...counts.values()].filter((n) => n === 1).length;
      const gap = settings.real
        ? given.some((g) => g.answer !== question.real)
        : counts.size > 1;
      if (gap) {
        gaps++;
        if (settings.real && !alreadySaid.has(question.line)) toAdd.add(question.line);
      }
      return {
        ...question,
        answers: {
          ...question.answers,
          ...Object.fromEntries(given.map((g) => [g.build.id, g.answer])),
        },
      };
    });
    for (const build of builds) build.points = tidy(build.points);

    // The owner may have edited the description meanwhile, so add to what is there now.
    if (toAdd.size) {
      const current = readText(at('description.md'));
      const present = linesIn(current);
      save(at('description.md'),
        addRules(current, [...toAdd].filter((line) => !present.has(line))));
    }
    questions = asked;
    save(at('questions.json'), questions);
    log.turns.push({
      turn,
      spent: log.spent,
      builds,
      gaps,
      added: toAdd.size,
      surprise: working.length ? tidy(singles / working.length) : null,
    });
    saveLog();
    console.log(`  ${asked.length} question(s), ${gaps} gap(s), ${toAdd.size} line(s) added, `
      + `${money(log.spent)} spent so far`);
  };

  for (let turnsNow = 0; ; turnsNow++) {
    const plan = planTurn(settings, log);
    log.stopped = reasonToStop(plan, turnsNow);
    saveLog();
    if (log.stopped || log.turns.length) report();
    if (log.stopped) break;
    if (turnsNow === 0 && settings.real) {
      const check = await opens(settings.runner, settings.real);
      if (!check.ok) {
        throw new Error(`The runner cannot open the real project, so nothing was spent. ${check.answer}`);
      }
    }
    await runTurn((log.turns.at(-1)?.turn ?? 0) + 1, plan);
  }

  const last = log.turns.at(-1);
  if (last && !last.builds.some((b) => b.works)) {
    console.error('Warning: no build worked in the last turn, so it found nothing out.');
  }
  console.log(`Stopped: ${log.stopped}. ${money(log.spent)} spent. See ${at('report.md')}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    for (const child of live) killTree(child);
    console.error(error.message);
    process.exit(1);
  },
);
```

Where the page left something open, I decided:

- **What counts as working:** the command must succeed, the answer must contain a code block, and the runner must be able to open the result. Builds that don't work are not asked any questions.
- **Real project check:** if the runner can't open the real project, the engine stops with an error before spending anything.
- **Hung commands:** a builder or reader command is given up on after an hour. If it never printed a cost, it counts as $0.
- **Lines already there:** a line counts as already in the description only if it matches a whole line or list item. Rewording it means it can be added again.
- **Running it again:**
  - A settled description stops again without spending, unless you have edited it.
  - Without a real project, each run does one more turn.
  - Money spent in an interrupted turn still counts towards the budget.
- **When every build fails:** two such turns in a row still log `settled`, because the stopping rule says so. The report and the console warn that nothing was learned.

Builds run with your normal permissions and environment variables. Run the engine somewhere you are happy to run code that nobody has read.
