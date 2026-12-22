```js
#!/usr/bin/env node
// Errand board: hands tasks to AI agents over HTTP and remembers what they said.
//
//   PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs
//
// TASKS is read afresh on every dispatch and never written:
//   [{ "id": "a", "title": "...", "prompt": "...", "priority": 2, "after": ["b"] }]
//   priority: higher goes first (default 0); ties go in file order.
//   after:    an id or a list of ids that must be done first.
//
// Outcomes "done", "success", "succeeded", "ok" and "completed" finish a task.
// Any other outcome counts as a failure. A failed task is not picked
// automatically again, but can be dispatched by name. A cancelled item does not
// count against its task.
//
// Everything saved is in DATA/board.json, including every report.
// Run only one server per DATA folder.

import { createServer } from 'node:http';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const MAX_BODY = 5 * 1024 * 1024;
const FORMAT_VERSION = 1;
const SUCCESS = new Set(['done', 'success', 'succeeded', 'ok', 'completed']);
const STATUSES = new Set(['waiting', 'taken', 'done', 'failed', 'cancelled']);

class Refusal extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const now = () => new Date().toISOString();
const decodeJson = (bytes) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));

function fail(message) {
  console.error(`errand-board: ${message}`);
  process.exit(1);
}

// ---------------------------------------------------------------- settings

const { PORT, TOKEN, TASKS, DATA } = process.env;
for (const [name, value] of Object.entries({ PORT, TOKEN, TASKS, DATA })) {
  if (!value) fail(`the environment variable ${name} is required`);
}
if (!/^\d+$/.test(PORT) || Number(PORT) > 65535) fail('PORT must be a number from 0 to 65535');

const dataDir = resolve(DATA);
const stateFile = join(dataDir, 'board.json');

// ---------------------------------------------------------------- storage

// True while a rename may not yet have reached the disk.
let directoryUnsynced = true;

function syncDirectory(path) {
  if (process.platform === 'win32') return; // directories cannot be fsynced there
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function save(state) {
  const temporary = `${stateFile}.${process.pid}.tmp`;
  const fd = openSync(temporary, 'w', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(state, null, 1) + '\n');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  directoryUnsynced = true;
  renameSync(temporary, stateFile);
  syncDirectory(dataDir);
  directoryUnsynced = false;
}

function validItem(item) {
  if (!isObject(item) || !STATUSES.has(item.status)) return false;
  if (![item.id, item.task, item.prompt].every((v) => typeof v === 'string')) return false;
  if (item.status === 'taken' && typeof item.worker !== 'string') return false;
  if (item.status === 'done' || item.status === 'failed') {
    return isObject(item.report) && typeof item.report.key === 'string';
  }
  return true;
}

// Reading from disk for every request means memory can never disagree with it.
function load() {
  if (directoryUnsynced) {
    syncDirectory(dataDir);
    directoryUnsynced = false;
  }
  const bytes = readFileSync(stateFile);
  let state;
  try {
    state = decodeJson(bytes);
  } catch (error) {
    throw new Error(`${stateFile} is damaged and has been left alone: ${error.message}`);
  }
  if (isObject(state) && Number.isInteger(state.version) && state.version > FORMAT_VERSION) {
    throw new Error(`${stateFile} was written by a newer build (format ${state.version}); left alone`);
  }
  if (!isObject(state) || state.version !== FORMAT_VERSION || !Array.isArray(state.items)
      || !state.items.every(validItem)
      || new Set(state.items.map((i) => i.id)).size !== state.items.length) {
    throw new Error(`${stateFile} is damaged and has been left alone: unexpected contents`);
  }
  return state;
}

function openStorage() {
  const firstCreated = mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (firstCreated) {
    // Make the new folders themselves durable.
    for (let path = dataDir; path !== dirname(firstCreated); path = dirname(path)) {
      syncDirectory(dirname(path));
    }
  }
  try {
    load();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    save({ version: FORMAT_VERSION, items: [] });
  }
}

// ---------------------------------------------------------------- tasks

function readTasks() {
  try {
    const list = decodeJson(readFileSync(TASKS));
    if (!Array.isArray(list)) throw new Error('it must be a list');
    const seen = new Set();
    const asId = (v) => {
      if (isText(v) || Number.isFinite(v)) return String(v);
      throw new Error(`${JSON.stringify(v)} is not a usable id`);
    };
    return list.map((entry, index) => {
      const where = `entry ${index + 1}`;
      if (!isObject(entry)) throw new Error(`${where} is not an object`);
      const id = asId(entry.id);
      const { title = '', prompt, priority = 0, after } = entry;
      if (seen.has(id)) throw new Error(`the id "${id}" is used twice`);
      seen.add(id);
      if (typeof title !== 'string') throw new Error(`${where}: title must be text`);
      if (!isText(prompt)) throw new Error(`${where}: prompt must be non-empty text`);
      if (!Number.isFinite(priority)) throw new Error(`${where}: priority must be a number`);
      const needs = after == null || after === '' ? [] : [after].flat().map(asId);
      return { id, title, prompt, priority, after: needs };
    });
  } catch (error) {
    const message = `cannot use the task file: ${error.message}`;
    console.error(`errand-board: ${message}`);
    throw new Refusal(message);
  }
}

// Why a task cannot be queued, or null if it can.
function blocker(task, items) {
  const mine = items.filter((i) => i.task === task.id);
  if (mine.some((i) => i.status === 'waiting' || i.status === 'taken')) return 'it is already queued or taken';
  if (mine.some((i) => i.status === 'done')) return 'it is already done';
  const missing = task.after.filter((id) => !items.some((i) => i.task === id && i.status === 'done'));
  if (missing.length) return `it is waiting for: ${missing.join(', ')}`;
  return null;
}

const hasFailed = (task, items) => items.some((i) => i.task === task.id && i.status === 'failed');

// ---------------------------------------------------------------- actions
// Each runs synchronously from load to save, so no two requests can interleave.

function dispatch(body) {
  const tasks = readTasks();
  const state = load();
  let task;
  if (body.task === undefined) {
    task = tasks
      .filter((t) => !blocker(t, state.items) && !hasFailed(t, state.items))
      .sort((a, b) => b.priority - a.priority)[0];
    if (!task) throw new Refusal('no task is ready');
  } else {
    if (!isText(body.task) && !Number.isFinite(body.task)) throw new Refusal('task must be a task id');
    task = tasks.find((t) => t.id === String(body.task));
    if (!task) throw new Refusal(`there is no task "${body.task}"`, 404);
    const reason = blocker(task, state.items);
    if (reason) throw new Refusal(`task "${task.id}" cannot be dispatched: ${reason}`);
  }
  const item = {
    id: randomUUID(),
    task: task.id,
    title: task.title,
    prompt: task.prompt,
    priority: task.priority,
    status: 'waiting',
    queuedAt: now(),
  };
  state.items.push(item);
  save(state);
  return { id: item.id, task: item.task };
}

const queue = () => ({ items: load().items.filter((i) => i.status === 'waiting') });

function find(state, id) {
  const item = state.items.find((i) => i.id === id);
  if (!item) throw new Refusal('there is no such item', 404);
  return item;
}

function need(body, name) {
  if (!isText(body[name])) throw new Refusal(`${name} must be non-empty text`);
  return body[name];
}

function take(body, id) {
  const state = load();
  const item = find(state, id);
  const worker = need(body, 'worker');
  if (item.status !== 'waiting') throw new Refusal(`the item is not waiting; it is ${item.status}`);
  Object.assign(item, { status: 'taken', worker, takenAt: now() });
  save(state);
  return { item };
}

function report(body, id) {
  const state = load();
  const item = find(state, id);
  const key = need(body, 'key');
  if (item.report?.key === key) return { ok: true }; // a retry
  const worker = need(body, 'worker');
  const outcome = need(body, 'outcome');
  const { text } = body;
  if (typeof text !== 'string') throw new Refusal('text must be text');
  if (item.status !== 'taken') throw new Refusal(`the item cannot be reported on; it is ${item.status}`);
  if (item.worker !== worker) throw new Refusal('the item was taken by another worker');
  item.status = SUCCESS.has(outcome.trim().toLowerCase()) ? 'done' : 'failed';
  item.report = { worker, text, outcome, key, at: now() };
  save(state);
  return { ok: true };
}

function cancel(_body, id) {
  const state = load();
  const item = find(state, id);
  if (item.status === 'cancelled') return { ok: true };
  if (item.status !== 'waiting' && item.status !== 'taken') {
    throw new Refusal(`the item has already finished; it is ${item.status}`);
  }
  Object.assign(item, { status: 'cancelled', cancelledAt: now() });
  save(state);
  return { ok: true };
}

// ---------------------------------------------------------------- HTTP

const digest = (text) => createHash('sha256').update(text).digest();
// Node presents header bytes as latin1, so turn the token into the same form.
const expectedToken = digest(Buffer.from(TOKEN, 'utf8').toString('latin1'));

function authorised(header = '') {
  const match = /^Bearer +(.+)$/i.exec(header);
  return match !== null && timingSafeEqual(digest(match[1]), expectedToken);
}

function route(method, url) {
  const path = url.split('?')[0];
  if (method === 'POST' && path === '/api/dispatch') return { action: dispatch };
  if (method === 'GET' && path === '/api/queue') return { action: queue };
  const match = /^\/api\/queue\/([^/]+)\/(take|report|cancel)$/.exec(path);
  if (method === 'POST' && match) {
    return { action: { take, report, cancel }[match[2]], id: match[1] };
  }
  return null;
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  if (size > MAX_BODY) throw new Refusal('the body is too large');
  return Buffer.concat(chunks);
}

function parseBody(bytes) {
  let body;
  try {
    body = decodeJson(bytes);
  } catch {
    throw new Refusal('the body must be a JSON object', 400);
  }
  if (!isObject(body)) throw new Refusal('the body must be a JSON object', 400);
  return body;
}

function send(res, status, answer) {
  const text = JSON.stringify(answer);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function handle(req, res) {
  try {
    if (!authorised(req.headers.authorization)) {
      req.resume();
      return send(res, 401, { error: 'a valid bearer token is required' });
    }
    const found = route(req.method, req.url);
    if (!found) {
      req.resume();
      return send(res, 404, { error: 'not found' });
    }
    const bytes = await readBody(req);
    // GET and cancel take no body, but one that is sent must still be an object.
    const optional = found.action === queue || found.action === cancel;
    const body = optional && bytes.length === 0 ? {} : parseBody(bytes);
    send(res, 200, found.action(body, found.id));
  } catch (error) {
    if (error instanceof Refusal) return send(res, error.status, { error: error.message });
    if (req.destroyed && !req.complete) return; // the client went away
    console.error(`errand-board: ${error.message}`);
    send(res, 500, { error: 'the server could not read or save its data; see its log' });
  }
}

// ---------------------------------------------------------------- start

try {
  openStorage();
} catch (error) {
  fail(error.message);
}

try {
  readTasks(); // Report problems early. The file can be fixed while running.
} catch {
  // already logged
}

const server = createServer(handle);
server.on('error', (error) => fail(error.message));
server.listen(Number(PORT), '127.0.0.1', () => {
  console.log(`errand-board listening on http://127.0.0.1:${server.address().port}`);
});
```

Save it as `errand-board.mjs` and start it with:

```
PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs
```

I haven't run or tested it, because I had no way to execute code here.

Choices I made where the pages were silent, worth checking:

- **Priority:** a higher number goes first. If your file uses 1 for "most urgent", reverse the sort.
- **Outcomes:** only the success words listed at the top of the file unlock later tasks. Anything else counts as a failure, so an unfamiliar word never releases dependent work.
- **Re-running:** a finished task can't be dispatched again. To repeat it, give it a new `id`.
- **Dispatching by name:** this is refused if the task is already queued, taken or done, or is still waiting on another task.
- **Retried takes:** a second `take` is refused, even from the same worker. If an agent loses the reply, cancel the item and dispatch the task again.
- **Reports:** each item accepts one final report, and `key` is matched per item. The API has no route for reading reports, so look in `DATA/board.json`.
- **Errors outside the API page:** if saved data is damaged or a save fails, the answer is 500 and the file is not reset. A broken task file makes `dispatch` answer 409 with the reason.