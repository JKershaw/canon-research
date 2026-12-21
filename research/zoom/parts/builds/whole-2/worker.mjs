// worker.mjs
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const MAX_TEXT = 2000;
const RETRIES = 5;
const RETRY_PAUSE = 500;
const REQUEST_TIMEOUT = 30000;
const KEPT_OUTPUT = 64 * 1024;

const SECRET_START = /gh[pousr]_|github_pat_|glpat-|xox|xapp-|[srp]k[-_]|whsec_|npm_|hf_|pypi-|AKIA|ASIA|AIza|eyJ|:\/\/|password|passwd|secret|token|key/i;

// The end of the text. Harbour hides credentials by how they begin, so if the
// cut falls inside something that looks like one, the rest of it goes too.
function lastPart(text) {
  if (text.length <= MAX_TEXT) return text;
  const cut = text.length - MAX_TEXT;
  let start = cut;
  while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
  let part = text.slice(cut);
  if (SECRET_START.test(text.slice(start, cut + 12).split(/\s/)[0]) && start < cut) {
    part = part.replace(/^\S+/, '');
  }
  return part.replace(/^[\uDC00-\uDFFF]/, ''); // half of a split character
}

export async function work({ url, token, name, run, once = false, pause = 5000 }) {
  const base = url.replace(/\/+$/, '');

  async function call(method, path, body) {
    const response = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    const text = await response.text();
    let data = {};
    try {
      data = JSON.parse(text) ?? {};
    } catch {
      // Not from Harbour; the status says enough.
    }
    return { status: response.status, data };
  }

  function unexpected(doing, { status, data }) {
    const error = new Error(`Could not ${doing}: ${data.error ?? 'no reason given'} (${status})`);
    // Trouble inside the server may pass. A wrong token or address will not.
    error.lasting = status < 500;
    return error;
  }

  async function take(id) {
    const answer = await call('POST', `/api/queue/${encodeURIComponent(id)}/take`, { worker: name });
    if (answer.status === 200) return answer.data.item;
    if (answer.status === 409 || answer.status === 404) return null; // someone else was first
    throw unexpected(`take ${id}`, answer);
  }

  async function perform(prompt) {
    try {
      const result = await run(prompt);
      return { outcome: result?.ok ? 'done' : 'failed', text: String(result?.text ?? '') };
    } catch (error) {
      return { outcome: 'failed', text: String(error?.message ?? error) };
    }
  }

  // Never throws: the work is done, and must not be done again.
  async function deliver(id, { outcome, text }) {
    const report = { worker: name, text: lastPart(text), outcome, key: randomUUID() };
    let problem;
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      if (attempt > 0) await sleep(RETRY_PAUSE);
      try {
        const answer = await call('POST', `/api/queue/${encodeURIComponent(id)}/report`, report);
        if (answer.status === 200) return;
        problem = unexpected(`report on ${id}`, answer);
        if (problem.lasting) break;
      } catch (error) {
        problem = error;
      }
    }
    console.error(`The report on ${id} (${outcome}) was not delivered. ${problem.message}`);
  }

  async function handleWaiting() {
    const answer = await call('GET', '/api/queue');
    if (answer.status !== 200) throw unexpected('read the queue', answer);
    let count = 0;
    for (const { id } of answer.data.items) {
      const item = await take(id);
      if (!item) continue;
      await deliver(id, await perform(item.prompt));
      count += 1;
    }
    return count;
  }

  if (once) return handleWaiting();

  for (;;) {
    try {
      await handleWaiting();
    } catch (error) {
      if (error.lasting) throw error;
      console.error(`${error.message}. Trying again in ${pause} ms.`);
    }
    await sleep(pause);
  }
}

// Makes a `run` that hands the prompt to a command on standard input.
function commandRunner(command, args) {
  // The command does the work; it has no need for Harbour's token.
  const { HARBOUR_TOKEN, ...env } = process.env;

  return (prompt) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: 'pipe' });
    const printed = { stdout: '', stderr: '' };
    for (const stream of ['stdout', 'stderr']) {
      child[stream].setEncoding('utf8');
      child[stream].on('data', (chunk) => {
        printed[stream] = (printed[stream] + chunk).slice(-KEPT_OUTPUT);
      });
    }
    child.on('error', reject);
    child.on('close', (code, signal) => {
      const ok = code === 0;
      const out = printed.stdout.trim();
      const err = printed.stderr.trim();
      // Standard error is mostly chatter, until something goes wrong.
      let text = ok ? out || err : [out, err].filter(Boolean).join('\n');
      if (!ok && !text) {
        text = signal ? `The command was stopped by ${signal}.` : `The command exited with code ${code}.`;
      }
      resolve({ ok, text });
    });
    child.stdin.on('error', () => {}); // a command may finish without reading its prompt
    child.stdin.end(prompt);
  });
}

function isCommand() {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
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
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (isCommand()) await main();
