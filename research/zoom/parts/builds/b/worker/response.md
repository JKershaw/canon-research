```js
// worker.mjs: takes prompts from Harbour's queue and does them, one at a time.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const MAX_TEXT = 2000;
const RETRIES = 5;
const RETRY_DELAY = 500;
const REQUEST_TIMEOUT = 30_000;
const OUTPUT_GRACE = 1000;

const USAGE = 'Usage: node worker.mjs [--once] URL NAME COMMAND [ARGS...]';

/**
 * Do the prompts waiting in the queue, oldest first.
 *
 * With `once`, resolves to the number of items done, or rejects if the server
 * could not be reached or a report could not be delivered. Otherwise it polls
 * until the process ends, and rejects only if the server refuses the token.
 */
export async function work({ url, token, name, run, once = false, pause = 5000 }) {
  const call = client(url, token);
  const started = new Set(); // Every item run here, so none can run twice.

  while (true) {
    let done = 0;
    let problem = null;

    const note = (error) => {
      if (error.status === 401) throw error;
      problem ??= error;
      if (!once) console.error(`worker: ${error.message}`);
    };

    let items = [];
    try {
      items = await listItems(call);
    } catch (error) {
      note(error);
    }

    // The server lists items in queue order, so the oldest comes first.
    for (const { id } of items) {
      if (started.has(id)) continue;
      try {
        const item = await take(call, id, name);
        if (!item) continue;
        started.add(id);
        const result = await perform(run, item);
        done += 1;
        await report(call, id, { worker: name, ...result, key: randomUUID() });
      } catch (error) {
        note(error);
      }
    }

    if (once) {
      if (problem) throw problem;
      return done;
    }
    await sleep(pause);
  }
}

// --- Talking to the server ---

function client(url, token) {
  const base = String(url).replace(/\/+$/, '');

  // Resolves to { status, data } for any answer. Rejects if there was none.
  return async function call(method, path, body) {
    let response;
    let raw;
    try {
      response = await fetch(base + path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      });
      raw = await response.text();
    } catch (error) {
      const why = error.cause?.message || error.cause?.code || error.message;
      throw new Error(`${method} ${path} got no answer: ${why}`, { cause: error });
    }

    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {
      // Not JSON. The status still says what happened.
    }
    return { status: response.status, data };
  };
}

function refusal(what, { status, data }) {
  const why = data?.error ? `: ${data.error}` : '';
  const error = new Error(`${what} (${status})${why}`);
  error.status = status;
  return error;
}

async function listItems(call) {
  const answer = await call('GET', '/api/queue');
  if (answer.status !== 200) throw refusal('Could not read the queue', answer);
  if (!Array.isArray(answer.data?.items)) {
    throw new Error('The server answered without a list of items');
  }
  return answer.data.items;
}

// Resolves to the item, or null if it is no longer there to take.
async function take(call, id, worker) {
  const answer = await call('POST', `/api/queue/${encodeURIComponent(id)}/take`, { worker });
  if (answer.status === 409 || answer.status === 404) return null;
  if (answer.status !== 200) throw refusal(`Could not take item ${id}`, answer);
  return answer.data?.item ?? {};
}

// Every attempt sends the same body, and so the same key.
async function report(call, id, body) {
  const path = `/api/queue/${encodeURIComponent(id)}/report`;
  const what = `Item ${id} was run, but its report was not accepted`;
  let failure;

  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAY);
    let answer;
    try {
      answer = await call('POST', path, body);
    } catch (error) {
      failure = new Error(`${what}: ${error.message}`, { cause: error });
      continue;
    }
    if (answer.status === 200) return;
    failure = refusal(what, answer);
    if (answer.status < 500) break; // A refusal will not change by asking again.
  }
  throw failure;
}

// --- Doing the work ---

async function perform(run, item) {
  try {
    if (typeof item.prompt !== 'string') throw new Error('The item came without a prompt');
    const result = await run(item.prompt);
    return {
      outcome: result?.ok ? 'done' : 'failed',
      text: tail(String(result?.text ?? '')),
    };
  } catch (error) {
    return { outcome: 'failed', text: tail(String(error?.message || error)) };
  }
}

function tail(text) {
  const end = text.slice(-MAX_TEXT);
  // Do not start halfway through a surrogate pair.
  return text.length > MAX_TEXT && /^[\uDC00-\uDFFF]/.test(end) ? end.slice(1) : end;
}

// Makes a `run` that gives each prompt to a command on standard input.
function commandRunner(command, args) {
  // The command has no need of the worker's token.
  const { HARBOUR_TOKEN: _token, ...env } = process.env;

  return (prompt) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
      let output = '';
      let grace;

      for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
          // Keep one character more than is reported, so tail() sees any cut.
          output = (output + chunk).slice(-(MAX_TEXT + 1));
        });
      }

      const finish = (code, signal) => {
        clearTimeout(grace);
        const ok = code === 0;
        const ending = signal ? `was stopped by ${signal}` : `exited with ${code}`;
        const silent = ok ? '' : `The command ${ending} and printed nothing`;
        resolve({ ok, text: output.trim() ? output : silent });
      };

      child.on('error', (error) => {
        clearTimeout(grace);
        reject(error);
      });
      child.on('close', finish);
      // Something the command left running can hold its output open forever,
      // so wait only briefly for the rest once the command itself has ended.
      child.on('exit', (code, signal) => {
        grace = setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
          finish(code, signal);
        }, OUTPUT_GRACE);
      });

      // A command may end without reading its prompt. Its exit code decides.
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    });
}

// --- Command line ---

async function main(argv) {
  const once = argv[0] === '--once';
  const [url, name, command, ...args] = once ? argv.slice(1) : argv;
  const token = process.env.HARBOUR_TOKEN;

  if (!command || !URL.canParse(url)) throw new Error(USAGE);
  if (!token) throw new Error('Set HARBOUR_TOKEN to the server’s token');

  const count = await work({ url, token, name, once, run: commandRunner(command, args) });
  console.log(`Did ${count} ${count === 1 ? 'item' : 'items'}`);
}

function isCommand() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isCommand()) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`worker: ${error.message}`);
    process.exitCode = 1;
  });
}
```

I haven't run this. The page left some things open, and these are the choices I made:

- **Item fields:** the page doesn't name an item's fields, so I assumed `id` and `prompt`. An item with no `prompt` string is reported as `failed`. Check this one against the server and queue parts.
- **Order:** I assumed `GET /api/queue` lists the oldest item first, since no timestamp field is promised.
- **Retries:** "up to 5 times" means one attempt plus five retries. A 4xx answer to a report is not retried.
- **Errors:** with `once`, it tries every item, then rejects with the first problem it met, such as an undelivered report. When polling, it logs problems to stderr and carries on. A 401 stops it in both modes.
- **Command output:** standard output and standard error are both reported. If a command fails without printing anything, the report gives its exit code or signal.
- **Token:** `HARBOUR_TOKEN` is removed from the command's environment. If your agent needs to call Harbour itself, change that in `commandRunner`.