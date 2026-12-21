```js
// worker.mjs: takes prompts from Harbour's queue, runs them, and reports back.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const TEXT_LIMIT = 2000;
const REPORT_RETRIES = 5;
const RETRY_DELAY = 500;
const REQUEST_TIMEOUT = 30_000;

/**
 * Handles queued prompts one at a time, oldest first.
 * With `once`, resolves to the number of items done, and rejects if the queue
 * cannot be read. Otherwise polls until the process ends.
 */
export async function work({ url, token, name, run, once = false, pause = 5000 }) {
  const request = client(url, token);
  const seen = new Set(); // IDs this worker has taken, so none is ever run twice

  async function pass() {
    let count = 0;
    for (const listed of await waiting(request)) {
      if (seen.has(listed.id)) continue;
      const item = await take(request, listed, name);
      if (!item) continue;
      seen.add(listed.id);
      const result = await perform(run, item.prompt);
      await report(request, listed.id, { worker: name, ...result, key: randomUUID() });
      count += 1;
    }
    return count;
  }

  if (once) return pass();

  let lastProblem = null;
  for (;;) {
    try {
      await pass();
      lastProblem = null;
    } catch (error) {
      // The server may be restarting. Keep polling, but say each problem once.
      const problem = messageOf(error);
      if (problem !== lastProblem) warn(problem);
      lastProblem = problem;
    }
    await sleep(pause);
  }
}

function client(url, token) {
  const base = String(url).replace(/\/+$/, '');
  return async (method, path, body) => {
    const headers = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    // The status alone settles most requests, so an unreadable body is not an error.
    const data = await response.json().catch(() => null);
    return { status: response.status, data };
  };
}

// The server lists waiting items; its order is taken to be oldest first.
async function waiting(request) {
  let answer;
  try {
    answer = await request('GET', '/api/queue');
  } catch (error) {
    throw new Error(`Could not reach the server: ${messageOf(error)}`, { cause: error });
  }
  if (answer.status !== 200 || !Array.isArray(answer.data?.items)) {
    throw new Error(`Could not read the queue: ${describe(answer)}`);
  }
  return answer.data.items;
}

// Returns the item if it is now ours, otherwise null.
async function take(request, listed, worker) {
  let answer;
  try {
    answer = await request('POST', `/api/queue/${encodeURIComponent(listed.id)}/take`, { worker });
  } catch (error) {
    // We cannot tell whether the take went through, so it is not safe to run.
    warn(`Could not take ${listed.id}: ${messageOf(error)}`);
    return null;
  }
  if (answer.status === 200) return { ...listed, ...answer.data?.item };
  // 409 and 404 mean someone else took it or it was cancelled: nothing to say.
  if (answer.status !== 409 && answer.status !== 404) {
    warn(`Could not take ${listed.id}: ${describe(answer)}`);
  }
  return null;
}

async function perform(run, prompt) {
  try {
    if (typeof prompt !== 'string') throw new Error('The item has no prompt.');
    const result = await run(prompt);
    return { outcome: result?.ok === true ? 'done' : 'failed', text: tail(result?.text) };
  } catch (error) {
    return { outcome: 'failed', text: tail(messageOf(error)) };
  }
}

// One attempt plus up to five more, all with the same key.
async function report(request, id, body) {
  const path = `/api/queue/${encodeURIComponent(id)}/report`;
  let problem;
  for (let attempt = 0; attempt <= REPORT_RETRIES; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAY);
    try {
      const answer = await request('POST', path, body);
      if (answer.status === 200) return;
      problem = describe(answer);
      if (answer.status < 500) break; // a refusal will not change by asking again
    } catch (error) {
      problem = messageOf(error);
    }
  }
  warn(`Could not report ${id} as ${body.outcome}: ${problem}`);
}

function tail(value) {
  const text = String(value ?? '').slice(-TEXT_LIMIT);
  // Do not start with the second half of a character that the cut split in two.
  return /^[\uDC00-\uDFFF]/.test(text) ? text.slice(1) : text;
}

function describe({ status, data }) {
  return data?.error ? `${data.error} (${status})` : `the server answered ${status}`;
}

function messageOf(error) {
  const message = error?.message || String(error);
  // fetch hides the useful part, such as ECONNREFUSED, in the cause.
  const cause = error instanceof TypeError ? error.cause?.message || error.cause?.code : null;
  return message === 'fetch failed' && cause ? `${message}: ${cause}` : message;
}

function warn(message) {
  console.error(`worker: ${message}`);
}

// Makes a `run` that starts the command afresh for each prompt.
function commandRunner(command, args) {
  // The command has no need of the worker's own token.
  const { HARBOUR_TOKEN: _, ...env } = process.env;
  return (prompt) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
      let text = '';
      for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
          text = (text + chunk).slice(-TEXT_LIMIT);
        });
      }
      child.on('error', reject);
      child.on('close', (code, signal) => {
        const ok = code === 0;
        if (!ok && text.trim() === '') {
          text = signal
            ? `The command was stopped by ${signal}.`
            : `The command exited with ${code} and printed nothing.`;
        }
        resolve({ ok, text });
      });
      // A command may exit without reading its input; its exit code still decides.
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    });
}

async function main(argv) {
  const once = argv[0] === '--once';
  const [url, name, command, ...args] = once ? argv.slice(1) : argv;
  const token = process.env.HARBOUR_TOKEN;

  if (!command || !URL.canParse(url)) {
    console.error('Usage: node worker.mjs [--once] URL NAME COMMAND [ARGS...]');
    process.exitCode = 2;
    return;
  }
  if (!token) {
    console.error('Set HARBOUR_TOKEN to the server’s token.');
    process.exitCode = 2;
    return;
  }

  try {
    const count = await work({ url, token, name, run: commandRunner(command, args), once });
    console.log(`Did ${count} ${count === 1 ? 'item' : 'items'}.`);
  } catch (error) {
    warn(messageOf(error));
    process.exitCode = 1;
  }
}

function isMain() {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isMain()) await main(process.argv.slice(2));
```

I haven't run this. The page left these points open, so check them against the other parts:

- **Item shape:** I assume queue items carry `id` and `prompt`, and that `GET /api/queue` lists them oldest first. The page names neither the fields nor the order.
- **Retries:** "Try again up to 5 times" is one attempt plus five retries. A 4xx answer to a report is not retried. If a report is finally given up on, the worker says so on stderr, moves on, and still counts the item as done.
- **Uncertain takes:** If the connection drops during a take, the worker doesn't run the prompt, because it can't tell whether the take went through. The item may then stay taken on the server with no report.
- **Unreachable server:** With `once`, `work` rejects if it can't read the queue. When polling, it logs each new problem once and keeps going, even for a wrong token.
- **Command output:** The report includes both stdout and stderr. If a failing command prints nothing, the report gives its exit code or signal instead.
- **Token:** `HARBOUR_TOKEN` is removed from the command's environment, so a coding agent can't use it to call the API. If your agents need that access, pass `process.env` through unchanged.