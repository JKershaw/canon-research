```javascript
#!/usr/bin/env node
// Errand board: hands queued tasks to AI agents over HTTP and remembers what they report.
//
// Environment: PORT, TOKEN, TASKS (hand-edited JSON array of tasks), DATA (folder for state).
// Listens on 127.0.0.1 only. Uses only Node.js built-ins.
'use strict';

const http = require('node:http');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const STATE_FILE = 'queue.json';
const STATE_VERSION = 1;
const MAX_BODY = 1024 * 1024;
const OUTCOMES = new Set(['done', 'failed']);
const ITEM_STATES = new Set(['waiting', 'taken', 'done', 'failed', 'cancelled']);
const ACTIVE = new Set(['waiting', 'taken']);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Stored or hand-edited data that cannot be trusted. It is reported and never overwritten.
class Damaged extends Error {}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const now = () => new Date().toISOString();

function die(message) {
  console.error(`errand-board: ${message}`);
  process.exit(1);
}

// ---------- configuration

const { PORT = '', TOKEN = '', TASKS = '', DATA = '' } = process.env;
if (!/^\d+$/.test(PORT) || Number(PORT) > 65535) die('PORT must be a port number');
if (!TOKEN) die('TOKEN must be set');
if (!TASKS) die('TASKS must be set to the tasks file path');
if (!DATA) die('DATA must be set to a folder');

const TASKS_PATH = path.resolve(TASKS);
const DATA_DIR = path.resolve(DATA);
const STATE_PATH = path.join(DATA_DIR, STATE_FILE);
const TOKEN_DIGEST = crypto.createHash('sha256').update(TOKEN).digest();

let state = null; // what is on disk, as last loaded or saved

// ---------- auth

function authorized(header) {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  if (!m) return false;
  const digest = crypto.createHash('sha256').update(m[1]).digest();
  return crypto.timingSafeEqual(digest, TOKEN_DIGEST);
}

// ---------- tasks (hand-edited, read on demand, never written)

function parseTasks(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw new Damaged('tasks file is not valid JSON');
  }
  if (!Array.isArray(list)) throw new Damaged('tasks file must be a JSON array');

  const ids = new Set();
  return list.map((t, i) => {
    const where = `task at index ${i}`;
    if (!isObj(t)) throw new Damaged(`${where} is not an object`);
    if (!nonEmpty(t.id)) throw new Damaged(`${where} has no id`);
    if (ids.has(t.id)) throw new Damaged(`task id "${t.id}" appears more than once`);
    ids.add(t.id);

    const title = t.title ?? t.id;
    if (typeof title !== 'string') throw new Damaged(`task "${t.id}" title must be a string`);
    if (!nonEmpty(t.prompt)) throw new Damaged(`task "${t.id}" needs a non-empty prompt`);

    // Higher priority is picked first. Ties go to the earlier line in the file.
    const priority = t.priority ?? 0;
    if (typeof priority !== 'number' || !Number.isFinite(priority)) {
      throw new Damaged(`task "${t.id}" priority must be a number`);
    }

    // Task IDs that must be done before this one is ready.
    const after = t.after ?? [];
    if (!Array.isArray(after) || !after.every(nonEmpty)) {
      throw new Damaged(`task "${t.id}" after must be a list of task ids`);
    }

    return { id: t.id, title, prompt: t.prompt, priority, after };
  });
}

async function loadTasks() {
  let text;
  try {
    text = await fsp.readFile(TASKS_PATH, 'utf8');
  } catch (err) {
    throw new Damaged(`cannot read tasks file (${err.code ?? err.message})`);
  }
  return parseTasks(text);
}

// ---------- queue state (the only thing this server writes)

function emptyState() {
  return { version: STATE_VERSION, next: 1, items: [] };
}

function checkState(s) {
  const bad = (why) => {
    throw new Damaged(`${STATE_PATH} is damaged: ${why}`);
  };
  if (!isObj(s)) bad('not an object');
  if (s.version !== STATE_VERSION) bad(`unknown version ${JSON.stringify(s.version)}`);
  if (!Number.isSafeInteger(s.next) || s.next < 1) bad('bad counter');
  if (!Array.isArray(s.items)) bad('items is not a list');

  const ids = new Set();
  for (const it of s.items) {
    const ok =
      isObj(it) &&
      typeof it.id === 'string' &&
      /^[1-9]\d*$/.test(it.id) &&
      Number(it.id) < s.next &&
      !ids.has(it.id) &&
      nonEmpty(it.task) &&
      ITEM_STATES.has(it.state) &&
      Array.isArray(it.reports);
    if (!ok) bad(`bad queue item ${JSON.stringify(it?.id)}`);
    ids.add(it.id);
  }
  return s;
}

async function loadState() {
  let text;
  try {
    text = await fsp.readFile(STATE_PATH, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return emptyState();
    throw new Damaged(`cannot read ${STATE_PATH} (${err.code ?? err.message})`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Damaged(`${STATE_PATH} is not valid JSON`);
  }
  return checkState(parsed);
}

async function syncDir(dir) {
  const handle = await fsp.open(dir, 'r');
  try {
    await handle.sync();
  } catch (err) {
    if (!['EINVAL', 'EPERM', 'ENOTSUP'].includes(err.code)) throw err;
  } finally {
    await handle.close();
  }
}

// Write a temp file, flush it, rename it over the old file, then flush the folder.
// A crash leaves either the old file or the new one.
async function persist(next) {
  const tmp = path.join(DATA_DIR, `.${STATE_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`);
  const handle = await fsp.open(tmp, 'wx');
  try {
    await handle.writeFile(JSON.stringify(next, null, 2) + '\n');
    await handle.sync();
  } catch (err) {
    await handle.close().catch(() => {});
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  await handle.close();
  try {
    await fsp.rename(tmp, STATE_PATH);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  await syncDir(DATA_DIR);
}

// Writes run one at a time, so two requests never race on the same item.
let queue = Promise.resolve();
function exclusive(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

// Change a copy of the state. Save it, then swap it in. The response is sent only after the save.
function mutate(change) {
  return exclusive(async () => {
    const draft = structuredClone(state);
    const body = await change(draft);
    if (JSON.stringify(draft) !== JSON.stringify(state)) {
      try {
        await persist(draft);
      } catch (err) {
        console.error('errand-board: save failed:', err);
        throw new HttpError(500, 'could not save');
      }
      state = draft;
    }
    return body;
  });
}

// ---------- queue logic

function findItem(s, id) {
  const it = s.items.find((i) => i.id === id);
  if (!it) throw new HttpError(404, 'unknown queue item');
  return it;
}

function isDone(taskId, s) {
  return s.items.some((i) => i.task === taskId && i.state === 'done');
}

// Returns why a task cannot be queued right now, or null if it can.
function blockedReason(task, s) {
  if (s.items.some((i) => i.task === task.id && ACTIVE.has(i.state))) {
    return 'task is already queued';
  }
  if (isDone(task.id, s)) return 'task is already done';
  const unmet = task.after.filter((dep) => !isDone(dep, s));
  return unmet.length ? `waiting on ${unmet.join(', ')}` : null;
}

function publicItem(it) {
  return {
    id: it.id,
    task: it.task,
    title: it.title,
    prompt: it.prompt,
    priority: it.priority,
    state: it.state,
    worker: it.worker ?? null,
    outcome: it.outcome ?? null,
    queuedAt: it.queuedAt,
    takenAt: it.takenAt ?? null,
    closedAt: it.closedAt ?? null,
  };
}

async function perform(route, body) {
  switch (route.name) {
    case 'list': {
      const items = state.items
        .filter((i) => i.state === 'waiting')
        .sort((a, b) => b.priority - a.priority) // stable: insertion order breaks ties
        .map(publicItem);
      return { items };
    }

    case 'dispatch': {
      if (body.task !== undefined && !nonEmpty(body.task)) {
        throw new HttpError(400, 'task must be a non-empty string');
      }
      return mutate(async (draft) => {
        const tasks = await loadTasks();
        let task;
        if (body.task !== undefined) {
          task = tasks.find((t) => t.id === body.task);
          if (!task) throw new HttpError(404, 'unknown task');
          const why = blockedReason(task, draft);
          if (why) throw new HttpError(409, why);
        } else {
          task = tasks
            .filter((t) => !blockedReason(t, draft))
            .sort((a, b) => b.priority - a.priority)[0];
          if (!task) throw new HttpError(409, 'nothing is ready');
        }

        const item = {
          id: String(draft.next),
          task: task.id,
          title: task.title,
          prompt: task.prompt,
          priority: task.priority,
          state: 'waiting',
          worker: null,
          queuedAt: now(),
          takenAt: null,
          closedAt: null,
          outcome: null,
          reports: [],
        };
        draft.next += 1;
        draft.items.push(item);
        return { id: item.id, task: task.id };
      });
    }

    case 'take': {
      if (!nonEmpty(body.worker)) throw new HttpError(400, 'worker must be a non-empty string');
      const worker = body.worker;
      return mutate((draft) => {
        const it = findItem(draft, route.id);
        if (it.state !== 'waiting') throw new HttpError(409, `item is ${it.state}`);
        Object.assign(it, { state: 'taken', worker, takenAt: now() });
        return { item: publicItem(it) };
      });
    }

    case 'report': {
      if (!nonEmpty(body.worker)) throw new HttpError(400, 'worker must be a non-empty string');
      if (!nonEmpty(body.key)) throw new HttpError(400, 'key must be a non-empty string');
      if (typeof body.text !== 'string') throw new HttpError(400, 'text must be a string');
      if (!OUTCOMES.has(body.outcome)) {
        throw new HttpError(400, 'outcome must be one of: done, failed');
      }
      const { worker, key, text, outcome } = body;
      return mutate((draft) => {
        const it = findItem(draft, route.id);
        // A repeated key changes nothing and is still a success.
        if (it.reports.some((r) => r.key === key)) return { ok: true };
        if (it.state !== 'taken') throw new HttpError(409, `item is ${it.state}`);
        if (it.worker !== worker) throw new HttpError(409, 'item is held by another worker');
        const at = now();
        it.reports.push({ key, worker, text, outcome, at });
        Object.assign(it, { state: outcome, outcome, closedAt: at });
        return { ok: true };
      });
    }

    case 'cancel': {
      return mutate((draft) => {
        const it = findItem(draft, route.id);
        if (!ACTIVE.has(it.state)) throw new HttpError(409, `item is ${it.state}`);
        Object.assign(it, { state: 'cancelled', closedAt: now() });
        return { ok: true };
      });
    }

    default:
      throw new HttpError(404, 'no such route');
  }
}

// ---------- HTTP

function matchRoute(method, pathname) {
  if (method === 'GET' && pathname === '/api/queue') return { name: 'list' };
  if (method === 'POST' && pathname === '/api/dispatch') return { name: 'dispatch' };
  const m = /^\/api\/queue\/([^/]+)\/(take|report|cancel)$/.exec(pathname);
  if (m && method === 'POST') {
    let id;
    try {
      id = decodeURIComponent(m[1]);
    } catch {
      return null;
    }
    return { name: m[2], id };
  }
  return null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > MAX_BODY) reject(new HttpError(400, 'body is too large'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

async function readJsonObject(req) {
  const text = await readBody(req);
  if (text.trim() === '') return {};
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'body is not valid JSON');
  }
  if (!isObj(value)) throw new HttpError(400, 'body must be a JSON object');
  return value;
}

function send(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(data);
}

async function handle(req, res) {
  if (!authorized(req.headers.authorization)) {
    req.resume();
    return send(res, 401, { error: 'missing or wrong token' }, { 'www-authenticate': 'Bearer' });
  }
  const { pathname } = new URL(req.url ?? '/', 'http://127.0.0.1');
  const route = matchRoute(req.method, pathname);
  if (!route) throw new HttpError(404, 'no such route');
  const body = req.method === 'POST' ? await readJsonObject(req) : {};
  send(res, 200, await perform(route, body));
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (err instanceof HttpError) {
      req.resume();
      send(res, err.status, { error: err.message });
      return;
    }
    if (err instanceof Damaged) {
      console.error(`errand-board: ${err.message}`);
      send(res, 500, { error: err.message });
      return;
    }
    console.error('errand-board: request failed:', err);
    send(res, 500, { error: 'internal error' });
  });
});

// ---------- startup and shutdown

function shutdown() {
  server.close();
  server.closeAllConnections();
  queue.finally(() => process.exit(0)); // let any save in progress finish first
}

async function main() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  // Damaged state stops startup. The file is left as it is.
  state = await loadState();
  try {
    await loadTasks();
  } catch (err) {
    console.error(`errand-board: warning: ${err.message}`);
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  server.listen(Number(PORT), '127.0.0.1', () => {
    console.log(`errand-board listening on http://127.0.0.1:${server.address().port}`);
  });
}

main().catch((err) => die(err.message));
```

The file uses the choices the pages left open:

- **Readiness:** a task is ready when nothing is queued or done for it and every ID in `after` is done. Explicit dispatch of a task that is not ready returns 409.
- **Priority:** higher numbers go first, and ties follow the order in the file.
- **Reports:** `outcome` is `done` or `failed`. Either one closes the item, and only the worker that took it can report. A repeated `key` returns `{ ok: true }` and changes nothing.
- **Damaged data:** a damaged queue file stops startup and is left alone. A damaged tasks file gives a 500 on the requests that need it.