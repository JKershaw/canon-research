```js
#!/usr/bin/env node
'use strict';

// Errand board: hands work to AI agents over HTTP and remembers what they said.
//
// Start:  PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.js
//
// Saved data lives in DATA/errand-board.json, which is plain JSON:
//   { "version": 1, "items": [ { id, task, title, prompt, priority, status,
//       created, worker, taken, finished, report: { worker, text, outcome, key, at } } ] }
// status is one of: waiting, taken, done, failed, cancelled.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FORMAT = 1;
const MAX_BODY = 1024 * 1024; // bytes
const MAX_NAME = 200; // characters, for worker and key
const STATUSES = new Set(['waiting', 'taken', 'done', 'failed', 'cancelled']);
const OUTCOMES = new Set(['done', 'failed']);

const utf8 = new TextDecoder('utf-8', { fatal: true }); // rejects bad bytes, strips a BOM

class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

function fail(message) {
  console.error(`errand-board: ${message}`);
  process.exit(1);
}

function env(name) {
  const value = process.env[name];
  if (!value) fail(`${name} is not set`);
  return value;
}

const PORT = Number(env('PORT'));
if (!/^\d+$/.test(process.env.PORT) || PORT > 65535) fail('PORT is not a port number');
const TOKEN_HASH = crypto.createHash('sha256').update(env('TOKEN')).digest();
const TASKS = env('TASKS');
const DATA = env('DATA');
const STATE_FILE = path.join(DATA, 'errand-board.json');
const TEMP_FILE = STATE_FILE + '.tmp';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v) => (typeof v === 'string' && v !== '') || Number.isFinite(v);
const now = () => new Date().toISOString();

// ---------------------------------------------------------------- storage

let state; // only ever replaced by commit(), so it always matches the file

function loadState() {
  let bytes;
  try {
    bytes = fs.readFileSync(STATE_FILE);
  } catch (err) {
    if (err.code === 'ENOENT') return null; // nothing saved yet
    throw err;
  }
  const data = JSON.parse(utf8.decode(bytes));
  if (!isObject(data)) throw new Error('it is not a JSON object');
  if (data.version !== FORMAT) {
    throw new Error(`its format version is ${JSON.stringify(data.version)}, and this build reads ${FORMAT}`);
  }
  if (!Array.isArray(data.items)) throw new Error('it has no list of items');
  const seen = new Set();
  data.items.forEach((item, i) => {
    const where = `item ${i + 1}`;
    if (!isObject(item)) throw new Error(`${where} is not an object`);
    if (typeof item.id !== 'string' || item.id === '') throw new Error(`${where} has no id`);
    if (seen.has(item.id)) throw new Error(`${where} repeats the id ${item.id}`);
    seen.add(item.id);
    if (!isId(item.task)) throw new Error(`${where} has no task`);
    if (typeof item.prompt !== 'string') throw new Error(`${where} has no prompt`);
    if (!STATUSES.has(item.status)) throw new Error(`${where} has an unknown status`);
    if (item.status === 'taken' && typeof item.worker !== 'string') {
      throw new Error(`${where} is taken but has no worker`);
    }
    if ((item.status === 'done' || item.status === 'failed') && !isObject(item.report)) {
      throw new Error(`${where} is finished but has no report`);
    }
  });
  return data;
}

// Write the whole state to a temporary file, flush it, then rename it over the
// old one. A stop at any point leaves either the old file or the new one.
function commit(next) {
  try {
    const fd = fs.openSync(TEMP_FILE, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(next, null, 2) + '\n');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(TEMP_FILE, STATE_FILE);
    state = next; // the file now holds `next`, so memory must too
    if (process.platform !== 'win32') {
      const dir = fs.openSync(DATA, 'r'); // make the rename itself durable
      try {
        fs.fsyncSync(dir);
      } finally {
        fs.closeSync(dir);
      }
    }
  } catch (err) {
    console.error('errand-board: save failed:', err);
    throw new HttpError(500, 'could not save, so this request is not confirmed');
  }
}

function update(item, changes) {
  const next = { ...item, ...changes };
  commit({ ...state, items: state.items.map((i) => (i === item ? next : i)) });
  return next;
}

// ------------------------------------------------------------- tasks file

// Read fresh every time, because people edit it by hand. Never written.
function readTasks() {
  const bad = (why) => new HttpError(500, `the tasks file cannot be used: ${why}`);
  let list;
  try {
    list = JSON.parse(utf8.decode(fs.readFileSync(TASKS)));
  } catch (err) {
    throw bad(err.message);
  }
  if (!Array.isArray(list)) throw bad('it is not a JSON array');
  const seen = new Set();
  return list.map((t, i) => {
    const where = `entry ${i + 1}`;
    if (!isObject(t)) throw bad(`${where} is not an object`);
    if (!isId(t.id)) throw bad(`${where} has no id`);
    const key = String(t.id);
    if (seen.has(key)) throw bad(`${where} repeats the id ${key}`);
    seen.add(key);
    if (typeof t.prompt !== 'string' || t.prompt.trim() === '') throw bad(`${where} (${key}) has no prompt`);
    if (t.priority != null && !Number.isFinite(t.priority)) throw bad(`${where} (${key}) has a priority that is not a number`);
    const after = t.after == null || t.after === '' ? [] : Array.isArray(t.after) ? t.after : [t.after];
    if (!after.every(isId)) throw bad(`${where} (${key}) has an "after" that is not a task id or a list of them`);
    return {
      id: t.id,
      key,
      title: typeof t.title === 'string' ? t.title : '',
      prompt: t.prompt,
      priority: t.priority ?? 0,
      after: after.map(String),
    };
  });
}

// ------------------------------------------------------------------ queue

const itemsFor = (key) => state.items.filter((i) => String(i.task) === key);
const isActive = (i) => i.status === 'waiting' || i.status === 'taken';
const unmet = (task) =>
  task.after.filter((dep) => !state.items.some((i) => String(i.task) === dep && i.status === 'done'));

const view = (i) => ({
  id: i.id,
  task: i.task,
  title: i.title,
  prompt: i.prompt,
  priority: i.priority,
  status: i.status,
  created: i.created,
  worker: i.worker,
  taken: i.taken,
});

function find(id) {
  const item = state.items.find((i) => i.id === id);
  if (!item) throw new HttpError(404, `no queue item ${id}`);
  return item;
}

function name(body, field) {
  const value = body[field];
  if (typeof value !== 'string' || value === '' || value.length > MAX_NAME) {
    throw new HttpError(400, `${field} must be a non-empty string of at most ${MAX_NAME} characters`);
  }
  return value;
}

function dispatch(body) {
  const wanted = body.task;
  if (wanted != null && !isId(wanted)) throw new HttpError(400, 'task must be a task id');
  const tasks = readTasks();
  let task;
  if (wanted != null) {
    task = tasks.find((t) => t.key === String(wanted));
    if (!task) throw new HttpError(404, `no task ${wanted}`);
    const active = itemsFor(task.key).find(isActive);
    if (active) throw new HttpError(409, `task ${task.key} is already in the queue as ${active.id}`);
    const blockers = unmet(task);
    if (blockers.length) {
      throw new HttpError(409, `task ${task.key} comes after ${blockers.join(', ')}, not yet done`);
    }
  } else {
    // Ready: never dispatched before, and everything it comes after is done.
    const ready = tasks.filter((t) => itemsFor(t.key).length === 0 && unmet(t).length === 0);
    if (ready.length === 0) throw new HttpError(409, 'no task is ready');
    task = ready.reduce((best, t) => (t.priority > best.priority ? t : best));
  }
  const item = {
    id: crypto.randomUUID(),
    task: task.id,
    title: task.title,
    prompt: task.prompt,
    priority: task.priority,
    status: 'waiting',
    created: now(),
    worker: null,
    taken: null,
    finished: null,
    report: null,
  };
  commit({ ...state, items: [...state.items, item] });
  return { id: item.id, task: item.task };
}

function queue() {
  const items = state.items
    .filter((i) => i.status === 'waiting')
    .sort((a, b) => (b.priority || 0) - (a.priority || 0)); // stable: oldest first within a priority
  return { items: items.map(view) };
}

function take(id, body) {
  const worker = name(body, 'worker');
  const item = find(id);
  if (item.status === 'waiting') {
    return { item: view(update(item, { status: 'taken', worker, taken: now() })) };
  }
  if (item.status === 'taken' && item.worker === worker) {
    return { item: view(item) }; // the same worker asking again, e.g. after a lost answer
  }
  if (item.status === 'taken') throw new HttpError(409, 'another worker has taken this item');
  throw new HttpError(409, `this item is ${item.status}`);
}

function report(id, body) {
  const worker = name(body, 'worker');
  const key = name(body, 'key');
  if (typeof body.text !== 'string') throw new HttpError(400, 'text must be a string');
  if (!OUTCOMES.has(body.outcome)) throw new HttpError(400, 'outcome must be "done" or "failed"');
  const item = find(id);
  if (item.report && item.report.key === key) return { ok: true }; // same key again: nothing changes
  if (item.status === 'waiting') throw new HttpError(409, 'this item has not been taken');
  if (item.status === 'cancelled') throw new HttpError(409, 'this item was cancelled');
  if (item.status !== 'taken') throw new HttpError(409, 'this item already has a report');
  if (item.worker !== worker) throw new HttpError(409, 'this item was taken by another worker');
  const at = now();
  update(item, {
    status: body.outcome,
    finished: at,
    report: { worker, text: body.text, outcome: body.outcome, key, at },
  });
  return { ok: true };
}

function cancel(id) {
  const item = find(id);
  if (item.status === 'cancelled') return { ok: true };
  if (!isActive(item)) throw new HttpError(409, `this item is already ${item.status}`);
  update(item, { status: 'cancelled', finished: now() });
  return { ok: true };
}

// ------------------------------------------------------------------- http

const ROUTES = [
  { method: 'POST', pattern: /^\/api\/dispatch$/, run: (m, body) => dispatch(body) },
  { method: 'GET', pattern: /^\/api\/queue$/, run: () => queue() },
  { method: 'POST', pattern: /^\/api\/queue\/([^/]+)\/take$/, run: (m, body) => take(m[1], body) },
  { method: 'POST', pattern: /^\/api\/queue\/([^/]+)\/report$/, run: (m, body) => report(m[1], body) },
  { method: 'POST', pattern: /^\/api\/queue\/([^/]+)\/cancel$/, run: (m) => cancel(m[1]) },
];

function authorized(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return false;
  const match = /^Bearer +(.+)$/i.exec(header);
  if (!match) return false;
  const given = crypto.createHash('sha256').update(match[1]).digest();
  return crypto.timingSafeEqual(given, TOKEN_HASH);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        req.pause();
        reject(new HttpError(413, 'body is too large', { Connection: 'close' }));
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseBody(bytes) {
  let value;
  try {
    const text = utf8.decode(bytes);
    if (text.trim() === '') return {}; // no body at all is fine; the fields decide
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'body is not valid JSON');
  }
  if (!isObject(value)) throw new HttpError(400, 'body must be a JSON object');
  return value;
}

async function handle(req) {
  if (!authorized(req)) {
    throw new HttpError(401, 'missing or wrong token', { 'WWW-Authenticate': 'Bearer' });
  }
  const pathname = req.url.split('?')[0];
  let route;
  let match;
  for (const candidate of ROUTES) {
    match = candidate.pattern.exec(pathname);
    if (match) {
      route = candidate;
      break;
    }
  }
  if (!route) throw new HttpError(404, 'no such path');
  if (req.method !== route.method) {
    throw new HttpError(405, `use ${route.method} here`, { Allow: route.method });
  }
  const body = route.method === 'POST' ? parseBody(await readBody(req)) : {};
  return route.run(match, body);
}

function send(res, status, payload, headers = {}) {
  if (res.headersSent || res.destroyed) return;
  const data = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

const server = http.createServer((req, res) => {
  handle(req).then(
    (result) => send(res, 200, result),
    (err) => {
      if (err instanceof HttpError) {
        send(res, err.status, { error: err.message }, err.headers);
      } else {
        if (!res.destroyed) console.error('errand-board:', err);
        send(res, 500, { error: 'internal error' });
      }
    },
  );
});

// ------------------------------------------------------------------ start

try {
  fs.mkdirSync(DATA, { recursive: true });
} catch (err) {
  fail(`cannot use the DATA folder ${DATA}: ${err.message}`);
}

try {
  state = loadState();
} catch (err) {
  fail(
    `${STATE_FILE} is damaged or unreadable: ${err.message}. ` +
      'It has been left as it is. Repair it or move it aside, then start again.',
  );
}

if (!state) {
  try {
    commit({ version: FORMAT, items: [] }); // also proves the folder can be written
  } catch {
    fail(`cannot write to the DATA folder ${DATA}`);
  }
}

try {
  readTasks();
} catch (err) {
  console.error(`errand-board: warning: ${err.message}`);
}

server.on('error', (err) => fail(`cannot listen on 127.0.0.1:${PORT}: ${err.message}`));
server.listen(PORT, '127.0.0.1', () => {
  console.log(`errand-board: listening on http://127.0.0.1:${PORT}`);
});

// Saves are synchronous and atomic, so stopping between requests is always safe.
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
```

I have not run this; I had no way to execute code here. Save it as `errand-board.js` and start it with `PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.js`.

Where the pages left things open, I chose these:

- **Priority:** a higher number wins, a missing priority counts as 0, and ties go to whichever comes first in the file.
- **Ready:** a task is ready when everything in `after` (one id or a list) has a report with outcome `done` and it has never been dispatched before. Failed or cancelled tasks are therefore not picked again automatically.
- **Naming a task:** `POST /api/dispatch` with `{ task }` reruns any task, including finished ones. It is refused with 409 if the task is already waiting or taken, or if its `after` tasks are not done.
- **Outcome:** `outcome` must be `"done"` or `"failed"`. One report finishes an item, and a second report with a different `key` gets 409.
- **Report fields:** `worker`, `key` and `text` are all required, and only the worker who took the item may report.
- **Retries:** the same worker taking an item again gets it back rather than a 409, so a lost answer does not strand the item.
- **Cancel:** this works on waiting and taken items, so a dead worker cannot hold a task forever. A report arriving afterwards gets 409.
- **Extra statuses:** beyond the ones on the page, it answers 400 for missing or wrongly typed fields, 405 for a wrong method on a known path, 413 for bodies over 1 MB, and 500 if the tasks file is broken or a save fails.
- **Empty body:** a POST with no body counts as `{}`, so cancel and pick-the-best dispatch work without one.

Two things to know:

- **Reading reports:** the API on the page has no request for reading reports back, and I did not add one. They are in `DATA/errand-board.json`, which is readable JSON.
- **One server per folder:** nothing stops two servers sharing a `DATA` folder, and they would overwrite each other's saves.