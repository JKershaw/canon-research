The server is `errand-board.mjs`. It uses only Node's standard library. I couldn't run code here, so it is untested.

```bash
PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs
```

```js
#!/usr/bin/env node
// Errand board: hands work to AI agents over HTTP and remembers what they said.
//
//   PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs
//
// SAVED DATA (later builds must keep reading this)
//   DATA/items/<id>.json = { "format": 1, "item": {
//       id, task, title, prompt, status, worker, createdAt,
//       messages: [{ worker, text, at, outcome?, key? }] } }
//   <id> is a positive whole number, counting up in the order of dispatch.
//   status is one of: waiting, taken, done, failed, cancelled.
//   A file is only ever replaced whole. Leftover *.json.tmp files are saves that
//   never finished, so nobody was told that they succeeded.

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync,
  realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSocketServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';

const FORMAT = 1;
const STATUSES = new Set(['waiting', 'taken', 'done', 'failed', 'cancelled']);
const OUTCOMES = new Set(['done', 'failed']);
const MAX_BODY = 4 * 1024 * 1024;  // bytes in one request
const MAX_ITEM = 32 * 1024 * 1024; // beyond this an item takes only its outcome

class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const decodeUtf8 = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

function die(message) {
  console.error(`errand-board: ${message}`);
  process.exit(1);
}

// ---------------------------------------------------------------- settings

for (const name of ['PORT', 'TOKEN', 'TASKS', 'DATA']) {
  if (!process.env[name]) die(`the environment variable ${name} is not set`);
}
const PORT = Number(process.env.PORT);
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) die('PORT is not a port number');
const TOKEN_HASH = createHash('sha256').update(process.env.TOKEN, 'utf8').digest();
const TASKS = resolve(process.env.TASKS);
const DATA = resolve(process.env.DATA);
const ITEMS = join(DATA, 'items');

// ---------------------------------------------------------------- storage

/** Every item, in the order of dispatch. Holds only what is safely on disk. */
const items = new Map();
let lastId = 0;

function syncDir(path) {
  if (process.platform === 'win32') return; // Windows cannot sync a directory
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function prepareFolders() {
  mkdirSync(ITEMS, { recursive: true, mode: 0o700 });
  // A new folder is only durable once its parent has been synced.
  for (let dir = ITEMS; ; dir = dirname(dir)) {
    try {
      syncDir(dir);
    } catch (error) {
      if (dir === ITEMS || dir === DATA || !['EACCES', 'EPERM'].includes(error.code)) throw error;
    }
    if (dir === dirname(dir)) break;
  }
}

/** Stops two servers from sharing DATA. The lock vanishes with the process. */
async function lockData() {
  if (process.platform !== 'linux') return;
  const name = createHash('sha256').update(realpathSync(DATA)).digest('hex').slice(0, 32);
  const lock = createSocketServer((socket) => socket.destroy());
  await new Promise((done, fail) => {
    lock.once('error', fail);
    lock.listen(`\0errand-board-${name}`, done);
  });
  lock.unref();
}

function checkSaved(saved, id) {
  if (!isObject(saved)) throw new Error('not an object');
  if (saved.format !== FORMAT) throw new Error(`unknown format ${JSON.stringify(saved.format)}`);
  const item = saved.item;
  const good =
    isObject(item) &&
    item.id === id &&
    typeof item.task === 'string' &&
    typeof item.prompt === 'string' &&
    STATUSES.has(item.status) &&
    (item.worker === null || typeof item.worker === 'string') &&
    Array.isArray(item.messages) &&
    item.messages.every((m) => isObject(m) && typeof m.text === 'string');
  if (!good) throw new Error('the item is incomplete or does not match its file name');
  return item;
}

function load() {
  const found = [];
  for (const name of readdirSync(ITEMS)) {
    if (name.endsWith('.json.tmp')) {
      unlinkSync(join(ITEMS, name));
      continue;
    }
    const match = /^([1-9]\d*)\.json$/.exec(name);
    if (!match) {
      console.warn(`errand-board: ignoring unexpected file ${join(ITEMS, name)}`);
      continue;
    }
    found.push({ name, id: match[1] });
  }
  found.sort((a, b) => Number(a.id) - Number(b.id));
  for (const { name, id } of found) {
    const path = join(ITEMS, name);
    try {
      items.set(id, checkSaved(JSON.parse(decodeUtf8(readFileSync(path))), id));
    } catch (error) {
      // Carrying on without it could hand the same work out again.
      throw new Error(`damaged data in ${path}, left as it is: ${error.message}`);
    }
    lastId = Number(id);
  }
}

/** Returns only once the item is durable. All calls are synchronous on purpose:
 *  nothing else can run between checking an item and saving it. */
function save(item) {
  const path = join(ITEMS, `${item.id}.json`);
  const tmp = `${path}.tmp`;
  try {
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ format: FORMAT, item }));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* it may never have been created */ }
    throw error;
  }
  try {
    syncDir(ITEMS);
  } catch (error) {
    // The new version may or may not survive. Only a fresh read can tell.
    die(`could not sync ${ITEMS}: ${error.message}`);
  }
  items.set(item.id, item);
}

// ---------------------------------------------------------------- tasks

/** Reads the hand-edited list afresh. Forgives a byte order mark, trailing
 *  commas, a missing title, priority or after, a single name as `after`,
 *  numbers as IDs and a priority in quotes. Anything vaguer is refused. */
function readTasks() {
  let list;
  try {
    const text = decodeUtf8(readFileSync(TASKS));
    try {
      list = JSON.parse(text);
    } catch (error) {
      const relaxed = text.replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[\]}])/g, (_, string) => string ?? '');
      try { list = JSON.parse(relaxed); } catch { throw error; }
    }
  } catch (error) {
    throw new Refusal(409, `the list of tasks cannot be read: ${error.message}`);
  }
  if (!Array.isArray(list)) throw new Refusal(409, 'the list of tasks is not a list');

  const name = (v) => (typeof v === 'string' && v !== '') || Number.isFinite(v);
  const tasks = new Map();
  list.forEach((entry, index) => {
    const bad = (why) => new Refusal(409, `task number ${index + 1} in the list ${why}`);
    if (!isObject(entry)) throw bad('is not an object');
    if (!name(entry.id)) throw bad('has no id');
    const id = String(entry.id);
    if (tasks.has(id)) throw bad(`repeats the id "${id}"`);
    if (typeof entry.prompt !== 'string' || entry.prompt.trim() === '') throw bad('has no prompt');

    let priority = entry.priority ?? 0;
    if (typeof priority === 'string' && priority.trim() !== '') priority = Number(priority);
    if (!Number.isFinite(priority)) throw bad('has a priority that is not a number');

    const after = [entry.after ?? []].flat();
    if (!after.every(name)) throw bad('has an "after" that is not a list of ids');

    const title = typeof entry.title === 'string' ? entry.title : id;
    tasks.set(id, { id, title, prompt: entry.prompt, priority, after: after.map(String) });
  });
  return tasks;
}

// ---------------------------------------------------------------- actions

/** The most recent item of each task says where that task stands. */
function latestByTask() {
  const latest = new Map();
  for (const item of items.values()) latest.set(item.task, item);
  return latest;
}

function dispatch(body) {
  const wanted = body.task ?? undefined;
  if (wanted !== undefined && typeof wanted !== 'string' && !Number.isFinite(wanted)) {
    throw new Refusal(400, '"task" must be the id of a task');
  }
  const tasks = readTasks();
  const latest = latestByTask();
  const unmet = (task) => task.after.filter((id) => latest.get(id)?.status !== 'done');

  let task;
  if (wanted === undefined) {
    for (const candidate of tasks.values()) {
      if (latest.has(candidate.id) || unmet(candidate).length > 0) continue;
      // On equal priority, the one listed first wins.
      if (!task || candidate.priority > task.priority) task = candidate;
    }
    if (!task) throw new Refusal(409, 'no task is ready');
  } else {
    task = tasks.get(String(wanted));
    if (!task) throw new Refusal(404, `there is no task "${wanted}"`);
    const current = latest.get(task.id);
    if (current && (current.status === 'waiting' || current.status === 'taken')) {
      throw new Refusal(409, `the task is already ${current.status} as item ${current.id}`);
    }
    const waitingFor = unmet(task);
    if (waitingFor.length > 0) {
      throw new Refusal(409, `the task comes after unfinished work: ${waitingFor.join(', ')}`);
    }
  }

  const id = String(lastId + 1);
  save({
    id,
    task: task.id,
    title: task.title,
    prompt: task.prompt,
    status: 'waiting',
    worker: null,
    createdAt: new Date().toISOString(),
    messages: [],
  });
  lastId += 1;
  return { id, task: task.id };
}

function requireWorker(body) {
  if (typeof body.worker !== 'string' || body.worker === '') {
    throw new Refusal(400, '"worker" is required');
  }
  return body.worker;
}

function take(item, body) {
  const worker = requireWorker(body);
  if (item.status !== 'waiting') throw new Refusal(409, `the item is ${item.status}, not waiting`);
  const taken = { ...item, status: 'taken', worker };
  save(taken);
  return { item: taken };
}

function report(item, body) {
  const worker = requireWorker(body);
  const { text } = body;
  const outcome = body.outcome ?? undefined;
  const key = body.key ?? undefined;
  if (typeof text !== 'string') throw new Refusal(400, '"text" is required');
  if (outcome !== undefined && !OUTCOMES.has(outcome)) {
    throw new Refusal(400, '"outcome" must be "done" or "failed"');
  }
  if (key !== undefined && typeof key !== 'string') throw new Refusal(400, '"key" must be a string');
  if (item.worker !== worker) throw new Refusal(409, 'only the worker who took the item can report on it');
  if (key !== undefined && item.messages.some((m) => m.key === key)) return { ok: true };

  // Only a taken item can be settled, so the first outcome stands and a
  // cancelled item stays cancelled.
  const settles = outcome !== undefined && item.status === 'taken';
  if (!settles && JSON.stringify(item).length > MAX_ITEM) {
    throw new Refusal(409, 'this item cannot hold any more progress reports');
  }
  const message = { worker, text, at: new Date().toISOString(), outcome, key };
  save({
    ...item,
    status: settles ? outcome : item.status,
    messages: [...item.messages, message],
  });
  return { ok: true };
}

function cancel(item) {
  if (item.status === 'cancelled') return { ok: true }; // cancelling twice is harmless
  if (item.status === 'done' || item.status === 'failed') {
    throw new Refusal(409, `the item has already ended as ${item.status}`);
  }
  save({ ...item, status: 'cancelled' });
  return { ok: true };
}

// ---------------------------------------------------------------- HTTP

function authorised(header) {
  const match = /^Bearer +(.+)$/i.exec(header ?? '');
  if (!match) return false;
  const given = createHash('sha256').update(match[1], 'latin1').digest();
  return timingSafeEqual(given, TOKEN_HASH);
}

async function readBody(req, optional = false) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk); // drain the rest without keeping it
  }
  if (size > MAX_BODY) throw new Refusal(409, `the request is longer than ${MAX_BODY} bytes`);
  if (size === 0 && optional) return {};
  let body;
  try {
    body = JSON.parse(decodeUtf8(Buffer.concat(chunks)));
  } catch {
    throw new Refusal(400, 'the body is not JSON');
  }
  if (!isObject(body)) throw new Refusal(400, 'the body is not a JSON object');
  return body;
}

async function route(req) {
  const path = req.url.split('?', 1)[0];
  const { method } = req;

  if (method === 'POST' && path === '/api/dispatch') return dispatch(await readBody(req));
  if (method === 'GET' && path === '/api/queue') {
    return { items: [...items.values()].filter((item) => item.status === 'waiting') };
  }

  const match = /^\/api\/queue\/([^/]+)(?:\/(take|report|cancel))?$/.exec(path);
  if (match) {
    const [, id, action] = match;
    if (method === (action ? 'POST' : 'GET')) {
      if (!items.has(id)) throw new Refusal(404, 'there is no such item');
      if (!action) return { item: items.get(id) };
      const body = await readBody(req, action === 'cancel');
      // Look the item up again: it may have changed while the body arrived.
      const item = items.get(id);
      if (action === 'take') return take(item, body);
      if (action === 'report') return report(item, body);
      return cancel(item);
    }
  }
  throw new Refusal(404, 'there is no such path');
}

function send(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...(status === 401 && { 'WWW-Authenticate': 'Bearer' }),
  });
  res.end(body);
}

async function handle(req, res) {
  try {
    if (!authorised(req.headers.authorization)) {
      throw new Refusal(401, 'the token is missing or wrong');
    }
    send(res, 200, await route(req));
  } catch (error) {
    if (res.destroyed) return; // the caller has gone
    if (error instanceof Refusal) return send(res, error.status, { error: error.message });
    console.error(error);
    send(res, 500, { error: 'the server could not do that' });
  }
}

// ---------------------------------------------------------------- start

try {
  prepareFolders();
  await lockData();
  load();
} catch (error) {
  die(error.code === 'EADDRINUSE' ? `another server is already using ${DATA}` : error.message);
}

const server = createServer(handle);
server.on('error', (error) => die(error.message));
server.listen(PORT, '127.0.0.1', () => {
  console.log(`errand-board listening on http://127.0.0.1:${server.address().port}`);
});
```

**Choices I made where the pages left things open**

- **Report length:** one request can be up to 4 MiB. Once an item reaches about 32 MiB, it refuses further progress reports but still accepts the outcome that settles it.
- **Slips in the task list:** trailing commas, a byte order mark and missing optional fields are forgiven. Duplicate IDs, a missing prompt or an unclear `after` refuse the whole list, with a message naming the entry.
- **Cancelling:** cancelling twice answers `{ ok: true }`. Cancelling finished work is refused. Waiting work can be cancelled too.
- **Re-running a task:** a task counts as done only if its *latest* dispatch is done. Re-running it holds back the tasks that come after it until it succeeds again. A task that is already waiting or taken can't be dispatched again.
- **Damaged data:** the server names the bad file, leaves it untouched and won't start. Skipping the file could hand the same work out twice.
- **Two servers on one `DATA` folder:** the second one refuses to start. This protection works on Linux only.