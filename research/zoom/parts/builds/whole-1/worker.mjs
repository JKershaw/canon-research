// worker.mjs
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const LONGEST_REPORT = 2000;
const RETRIES = 5;
const RETRY_PAUSE = 500;
const REQUEST_TIMEOUT = 30_000;

const explain = (error) => error?.cause?.message || error?.message || String(error);

// The end of the text, without half a character at the cut.
function tail(text) {
  return text.slice(-LONGEST_REPORT).replace(/^[\uDC00-\uDFFF]/, '');
}

async function perform(run, prompt) {
  try {
    const result = await run(prompt);
    return {
      outcome: result?.ok === true ? 'done' : 'failed',
      text: tail(String(result?.text ?? '')),
    };
  } catch (error) {
    return { outcome: 'failed', text: tail(String(error?.message ?? error)) };
  }
}

export async function work({ url, token, name, run, once = false, pause = 5000 }) {
  async function call(method, path, body) {
    const response = await fetch(new URL(path, url), {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    const answer = await response.json().catch(() => ({}));
    return { status: response.status, answer };
  }

  function unexpected(action, { status, answer }) {
    const error = new Error(`Could not ${action}: ${answer.error ?? 'no reason given'} (${status})`);
    // A 4xx, such as a wrong token, will not get better by waiting.
    error.lasting = status < 500;
    return error;
  }

  async function deliver(item, result) {
    const body = { worker: name, ...result, key: randomUUID() };
    let problem;
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      if (attempt > 0) await sleep(RETRY_PAUSE);
      try {
        const { status, answer } = await call('POST', `/api/queue/${item.id}/report`, body);
        if (status === 200) return;
        problem = `${answer.error ?? 'no reason given'} (${status})`;
        if (status < 500) break;
      } catch (error) {
        problem = explain(error);
      }
    }
    console.error(`The report on ${item.id} (${result.outcome}) was not delivered: ${problem}`);
  }

  let count = 0;

  async function handleWaiting() {
    const waiting = await call('GET', '/api/queue');
    if (waiting.status !== 200) throw unexpected('read the queue', waiting);

    for (const { id } of waiting.answer.items) {
      const taken = await call('POST', `/api/queue/${id}/take`, { worker: name });
      // Someone else has it, or it was cancelled or expired meanwhile.
      if (taken.status === 409 || taken.status === 404) continue;
      if (taken.status !== 200) throw unexpected(`take ${id}`, taken);

      const { item } = taken.answer;
      await deliver(item, await perform(run, item.prompt));
      count += 1;
    }
  }

  for (;;) {
    try {
      await handleWaiting();
    } catch (error) {
      if (once || error.lasting) throw error;
      console.error(`Will try again: ${explain(error)}`);
    }
    if (once) return count;
    await sleep(pause);
  }
}

// Makes a `run` that gives each prompt to a command on standard input.
function commandRunner(command, args) {
  return (prompt) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const printed = { stdout: '', stderr: '' };
    for (const stream of ['stdout', 'stderr']) {
      child[stream].setEncoding('utf8');
      child[stream].on('data', (chunk) => {
        // Only the end is ever reported, so do not hold on to all of it.
        printed[stream] = (printed[stream] + chunk).slice(-2 * LONGEST_REPORT);
      });
    }
    child.on('error', reject);
    child.on('close', (code, signal) => {
      const ok = code === 0;
      const out = printed.stdout.trim();
      const err = printed.stderr.trim();
      // Errors are noise when all went well, and the point when it did not.
      let text = ok && out ? out : [out, err].filter(Boolean).join('\n');
      if (!ok && !text) {
        text = signal ? `The command was stopped by ${signal}.` : `The command exited with ${code}.`;
      }
      resolve({ ok, text });
    });
    // A command may exit without reading its prompt. Its exit code decides.
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

async function main() {
  const args = process.argv.slice(2);
  const once = args[0] === '--once';
  if (once) args.shift();
  const [url, name, command, ...rest] = args;
  const token = process.env.HARBOUR_TOKEN;

  if (!url || !name || !command) {
    console.error('Usage: node worker.mjs [--once] URL NAME COMMAND [ARGS...]');
    process.exitCode = 2;
    return;
  }
  if (!token) {
    console.error('Set HARBOUR_TOKEN to the token Harbour was started with.');
    process.exitCode = 2;
    return;
  }

  try {
    const count = await work({ url, token, name, once, run: commandRunner(command, rest) });
    console.log(`Handled ${count} ${count === 1 ? 'item' : 'items'}.`);
  } catch (error) {
    console.error(explain(error));
    process.exitCode = 1;
  }
}

function isCommand() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isCommand()) await main();
