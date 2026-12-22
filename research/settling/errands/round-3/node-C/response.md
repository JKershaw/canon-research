```javascript
#!/usr/bin/env node
'use strict';
/*
 * Errand board: hands queued work to AI agents over HTTP and remembers what they said.
 *
 *   PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node server.js
 *
 * Choices where the spec left room:
 *  - Reports: text up to 16,000 characters. Request bodies up to 256 KiB.
 *  - Task list: re-read on every dispatch, so hand edits take effect at once.
 *    A missing `after` or `priority` means [] or 0. A lone string `after` counts
 *    as a one-item list. A missing `title` falls back to the id. Anything else
 *    wrong (empty or repeated id, no prompt, unknown id in `after`, a dependency
 *    cycle) makes the whole list a refusal (409) until it is fixed.
 *  - Cancelling a cancelled item answers 200 and changes nothing. Cancelling a
 *    done or failed item answers 409.
 *  - A task is "ended" when its latest item is done, failed or cancelled.
 *  - Naming a task that is still queued or taken answers 409. So does naming one
 *    whose `after` tasks are not all done. A take is refused by the same rule if
 *    predecessors have since gone back to not-done.
 *  - Once an item has an outcome, later reports are kept as messages but do not
 *    change its status. A report on a cancelled item is kept, and the status stays.
 *
 * Storage: the queue lives in DATA/queue.json, a versioned file. Each save is
 * written to a temp file, fsynced, renamed over the old file, and the directory
 * is fsynced. A request is answered only after its change is on disk. A damaged
 * queue file stops the server at startup and is left untouched.
 */

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_BODY = 256 * 1024;
const MAX_TEXT = 16000;
const MAX_KEY = 200;
const STATUSES = new Set(['queued', 'taken', 'done', 'failed', 'cancelled']);
const ENDED = new Set(['done', 'failed', 'cancelled']);
const STATE_FILE_NAME = 'queue.json';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const refuse = (msg) => new HttpError(409, msg);
const notFound = (msg) => new HttpError(404, msg);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const now = () => new Date().toISOString();

let CFG = null;   // { port, token, tasks, data }
let state = null; // last committed queue state
let chain = Promise.resolve(); // serialises every change

// ---------- configuration ----------

function readConfig(env) {
  const need = (name) => {
    if (!env[name]) throw new Error(`environment variable ${name} is required`);
    return env[name];
  };
  const port = Number(need('PORT'));
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT must be a port number');
  }
  return {
    port,
    token: need('TOKEN'),
    tasks: path.resolve(need('TASKS')),
    data: path.resolve(need('DATA')),
  };
}

// ---------- storage ----------

function emptyState() {
  return { version: 1, nextSeq: 1, items: [] };
}

async function loadState(file) {
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return emptyState(); // nothing has ever been saved
    throw err;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('queue file is not valid JSON');
  }
  if (!isObj(data) || data.version !== 1 || !Number.isSafeInteger(data.nextSeq) ||
      data.nextSeq < 1 || !Array.isArray(data.items)) {
    throw new Error('queue file has an unrecognised layout');
  }
  const seen = new Set();
  for (const it of data.items) {
    const ok = isObj(it) && typeof it.id === 'string' && !seen.has(it.id) &&
      typeof it.task === 'string' && Number.isSafeInteger(it.seq) &&
      STATUSES.has(it.status) && Array.isArray(it.messages) && Array.isArray(it.after);
    if (!ok) {
      throw new Error(`queue file holds a damaged item${isObj(it) && it.id ? ` (${it.id})` : ''}`);
    }
    seen.add(it.id);
  }
  return data;
}

// Write-to-temp, fsync, rename, fsync directory. Either the old or the new file survives.
async function writeAtomic(file, text) {
  const dir = path.dirname(file);
  const tmp = path.join(dir, `${path.basename(file)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    const fh = await fs.open(tmp, 'wx');
    try {
      await fh.writeFile(text, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  // Make the rename itself durable. Not every platform allows this, so failures are ignored.
  const dh = await fs.open(dir, 'r').catch(() => null);
  if (dh) {
    await dh.sync().catch(() => {});
    await dh.close();
  }
}

// Run fn against a copy of the state. If fn throws, nothing changes. If it asks to
// save, the copy is written to disk first and only then becomes the committed state.
function mutate(fn) {
  const run = chain.then(async () => {
    const next = structuredClone(state);
    const { value, save } = await fn(next);
    if (save) {
      await writeAtomic(path.join(CFG.data, STATE_FILE_NAME), JSON.stringify(next, null, 2) + '\n');
      state = next;
    }
    return value;
  });
  chain = run.catch(() => {});
  return run;
}

// ---------- task list (hand-edited, read-only) ----------

async function loadTasks(file) {
  let raw;
  try {
    raw = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    throw refuse(`tasks cannot be read: ${err.message}`);
  }
  if (!Array.isArray(raw)) throw refuse('tasks must be a list');

  const tasks = [];
  const byId = new Map();
  raw.forEach((e, index) => {
    if (!isObj(e)) throw refuse(`task ${index} is not an object`);
    if (typeof e.id !== 'string' || e.id.trim() === '') throw refuse(`task ${index} has no id`);
    if (byId.has(e.id)) throw refuse(`id ${e.id} is listed twice`);
    if (typeof e.prompt !== 'string' || e.prompt.trim() === '') throw refuse(`${e.id} has no prompt`);
    if (e.title != null && typeof e.title !== 'string') throw refuse(`${e.id} title must be text`);
    const priority = e.priority ?? 0;
    if (typeof priority !== 'number' || !Number.isFinite(priority)) {
      throw refuse(`${e.id} priority must be a number`);
    }
    let after = e.after ?? [];
    if (typeof after === 'string') after = [after];
    if (!Array.isArray(after) || after.some((x) => typeof x !== 'string')) {
      throw refuse(`${e.id} after must be a list of ids`);
    }
    const task = { id: e.id, title: e.title ?? e.id, prompt: e.prompt, priority, after, index };
    byId.set(e.id, task);
    tasks.push(task);
  });

  for (const t of tasks) {
    for (const a of t.after) {
      if (!byId.has(a)) throw refuse(`${t.id} waits on unknown task ${a}`);
    }
  }

  const mark = new Map(); // 1 = on the current path, 2 = finished
  const visit = (t) => {
    if (mark.get(t.id) === 2) return;
    if (mark.get(t.id) === 1) throw refuse(`tasks form a cycle through ${t.id}`);
    mark.set(t.id, 1);
    for (const a of t.after) visit(byId.get(a));
    mark.set(t.id, 2);
  };
  tasks.forEach(visit);
  return tasks;
}

// ---------- queue operations ----------

function latestByTask(items) {
  const latest = new Map();
  for (const it of items) {
    const cur = latest.get(it.task);
    if (!cur || it.seq > cur.seq) latest.set(it.task, it);
  }
  return latest;
}

function findItem(items, id) {
  const it = items.find((x) => x.id === id);
  if (!it) throw notFound('no such item');
  return it;
}

async function dispatch(body) {
  const name = body.task ?? null;
  if (name !== null && (typeof name !== 'string' || name.trim() === '')) {
    throw bad('task must be the name of a task');
  }
  const tasks = await loadTasks(CFG.tasks);

  return mutate((next) => {
    const latest = latestByTask(next.items);
    const isDone = (id) => latest.get(id)?.status === 'done';
    let task;
    if (name !== null) {
      task = tasks.find((t) => t.id === name);
      if (!task) throw notFound('no such task');
      const cur = latest.get(task.id);
      if (cur && !ENDED.has(cur.status)) throw refuse(`${task.id} is already ${cur.status}`);
      const waiting = task.after.filter((id) => !isDone(id));
      if (waiting.length) throw refuse(`${task.id} waits on ${waiting.join(', ')}`);
    } else {
      // Ready means never dispatched and every predecessor done. Failed or cancelled
      // tasks are not picked automatically; they must be named.
      task = tasks
        .filter((t) => !latest.has(t.id) && t.after.every((id) => isDone(id)))
        .sort((a, b) => b.priority - a.priority || a.index - b.index)[0];
      if (!task) throw refuse('nothing is ready');
    }
    const item = {
      id: crypto.randomUUID(),
      seq: next.nextSeq++,
      task: task.id,
      title: task.title,
      priority: task.priority,
      prompt: task.prompt,
      after: task.after,
      status: 'queued',
      worker: null,
      outcome: null,
      createdAt: now(),
      takenAt: null,
      endedAt: null,
      messages: [],
    };
    next.items.push(item);
    return { value: { id: item.id, task: task.id }, save: true };
  });
}

function listQueue() {
  const items = state.items
    .filter((it) => it.status === 'queued')
    .sort((a, b) => a.seq - b.seq);
  return { items };
}

function take(id, worker) {
  return mutate((next) => {
    const item = findItem(next.items, id);
    if (item.status !== 'queued') throw refuse(`item is ${item.status}`);
    const latest = latestByTask(next.items);
    const waiting = item.after.filter((a) => latest.get(a)?.status !== 'done');
    if (waiting.length) throw refuse(`waits on ${waiting.join(', ')}`);
    item.status = 'taken';
    item.worker = worker;
    item.takenAt = now();
    return { value: { item }, save: true };
  });
}

function report(id, { worker, text, outcome, key }) {
  return mutate((next) => {
    const item = findItem(next.items, id);
    if (item.worker !== worker) {
      throw refuse('only the worker who took this item can report on it');
    }
    if (key !== null && item.messages.some((m) => m.key === key)) {
      return { value: { ok: true }, save: false }; // repeated key: nothing changes
    }
    const at = now();
    const msg = { worker, text, at };
    if (outcome) msg.outcome = outcome;
    if (key !== null) msg.key = key;
    item.messages.push(msg);
    // The first outcome stands, and only an item still in progress can take one.
    if (outcome && item.status === 'taken') {
      item.status = outcome;
      item.outcome = outcome;
      item.endedAt = at;
    }
    return { value: { ok: true }, save: true };
  });
}

function cancel(id) {
  return mutate((next) => {
    const item = findItem(next.items, id);
    if (item.status === 'cancelled') return { value: { ok: true }, save: false };
    if (item.status === 'done' || item.status === 'failed') {
      throw refuse(`item already ${item.status}`);
    }
    item.status = 'cancelled';
    item.endedAt = now();
    return { value: { ok: true }, save: true };
  });
}

// ---------- request validation ----------

function requireWorker(body) {
  if (typeof body.worker !== 'string' || body.worker.trim() === '') {
    throw bad('worker is required');
  }
  return body.worker;
}

function reportFields(body) {
  const worker = requireWorker(body);
  if (typeof body.text !== 'string') throw bad('text must be text');
  if (body.text.length > MAX_TEXT) throw bad(`text is longer than ${MAX_TEXT} characters`);
  const outcome = body.outcome ?? null;
  if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
    throw bad('outcome must be done or failed');
  }
  const key = body.key ?? null;
  if (key !== null && (typeof key !== 'string' || key === '' || key.length > MAX_KEY)) {
    throw bad(`key must be text of 1 to ${MAX_KEY} characters`);
  }
  return { worker, text: body.text, outcome, key };
}

// ---------- HTTP ----------

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function authorized(header) {
  const want = Buffer.from(`Bearer ${CFG.token}`);
  const got = Buffer.from(typeof header === 'string' ? header : '');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        tooBig = true; // keep draining so memory stays bounded
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => (tooBig ? reject(bad('body is too large')) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

function parseBody(buf) {
  const text = buf.toString('utf8').trim();
  if (text === '') return {};
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw bad('body is not JSON');
  }
  if (!isObj(value)) throw bad('body must be a JSON object');
  return value;
}

async function route(req, res) {
  if (!authorized(req.headers.authorization)) {
    return sendJson(res, 401, { error: 'missing or wrong token' });
  }
  const pathname = new URL(req.url, 'http://localhost').pathname.replace(/(.)\/$/, '$1');
  const match = /^\/api\/queue\/([^/]+)(?:\/(take|report|cancel))?$/.exec(pathname);
  let id = null;
  if (match) {
    try {
      id = decodeURIComponent(match[1]);
    } catch {
      return sendJson(res, 404, { error: 'no such path' });
    }
  }
  const action = match?.[2] ?? null;
  const method = req.method;

  let kind;
  if (method === 'POST' && pathname === '/api/dispatch') kind = 'dispatch';
  else if (method === 'GET' && pathname === '/api/queue') kind = 'list';
  else if (method === 'GET' && match && !action) kind = 'get';
  else if (method === 'POST' && match && action) kind = action;
  else return sendJson(res, 404, { error: 'no such path' });

  const body = method === 'POST' ? parseBody(await readBody(req)) : {};
  let result;
  switch (kind) {
    case 'dispatch': result = await dispatch(body); break;
    case 'list': result = listQueue(); break;
    case 'get': result = { item: findItem(state.items, id) }; break;
    case 'take': result = await take(id, requireWorker(body)); break;
    case 'report': result = await report(id, reportFields(body)); break;
    default: result = await cancel(id); break;
  }
  sendJson(res, 200, result);
}

async function handle(req, res) {
  try {
    await route(req, res);
  } catch (err) {
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
    console.error(err);
    sendJson(res, 500, { error: 'internal error' });
  }
}

// ---------- start ----------

async function main() {
  CFG = readConfig(process.env);
  await fs.mkdir(CFG.data, { recursive: true });
  const file = path.join(CFG.data, STATE_FILE_NAME);
  try {
    state = await loadState(file);
  } catch (err) {
    throw new Error(`${err.message}; ${file} was left untouched`);
  }
  const server = http.createServer((req, res) => {
    handle(req, res);
  });
  server.listen(CFG.port, '127.0.0.1', () => {
    console.log(`errand board listening on http://127.0.0.1:${server.address().port}`);
  });
}

main().catch((err) => {
  console.error(`errand-board: ${err.message}`);
  process.exit(1);
});
```