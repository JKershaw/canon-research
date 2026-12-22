```js
'use strict';

// Errand board: hands queued work to AI agents over HTTP and remembers what they said.
//
// Environment:
//   PORT   port to listen on (bound to 127.0.0.1)
//   TOKEN  bearer token every request must carry
//   TASKS  path of the hand-edited task list (read only, never written)
//   DATA   folder for the server's own state (queue.json)
//
// Choices where the spec was open:
//   - A higher priority number is more important. Ties go to the earlier task in the list.
//   - A report text may be up to 20,000 characters. A request body may be up to 1 MiB.
//   - A malformed task list is a refusal (409), never partly used. An "after" naming an unknown task is malformed.
//   - Cancel works on waiting or taken items. Cancelling a cancelled item answers ok again.
//     Cancelling a done or failed item is refused (409).
//   - State is saved as write-temp, fsync, rename, fsync(dir). A damaged state file stops startup and is left alone.

const http = require('node:http');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const { randomUUID } = crypto;

const MAX_BODY = 1024 * 1024;
const MAX_TEXT = 20000;
const MAX_NAME = 200;
const STATUSES = new Set(['waiting', 'taken', 'done', 'failed', 'cancelled']);

let CFG = null;     // set by main()
let state = null;   // { format, items }; replaced only after a successful save
let chain = Promise.resolve(); // serialises every change to the queue

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const refuse = (message) => new HttpError(409, message);
const now = () => new Date().toISOString();
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------- configuration ----------

function config() {
  const { PORT, TOKEN, TASKS, DATA } = process.env;
  const port = Number(PORT);
  if (!PORT || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a port number');
  if (!TOKEN) throw new Error('TOKEN must be set');
  if (!TASKS) throw new Error('TASKS must be the path of the task list');
  if (!DATA) throw new Error('DATA must be a folder');
  const dataDir = path.resolve(DATA);
  return {
    port,
    token: TOKEN,
    tasksFile: path.resolve(TASKS),
    dataDir,
    queueFile: path.join(dataDir, 'queue.json'),
  };
}

// ---------- HTTP helpers ----------

function authorized(req) {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization || '');
  if (!m) return false;
  const digest = (s) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(digest(m[1]), digest(CFG.token));
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        if (!tooBig) {
          tooBig = true;
          reject(new HttpError(400, 'body is too large'));
        }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooBig) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function parseBody(text) {
  if (text.trim() === '') return {};
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'body is not valid JSON');
  }
  if (!isObject(value)) throw new HttpError(400, 'body must be a JSON object');
  return value;
}

function requireString(obj, key, max = MAX_NAME) {
  const v = obj[key];
  if (typeof v !== 'string' || v.length === 0 || v.length > max) {
    throw new HttpError(400, `"${key}" must be a non-empty string of at most ${max} characters`);
  }
  return v;
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpError(404, 'no such queue item');
  }
}

function findItem(s, id) {
  const item = s.items.find((it) => it.id === id);
  if (!item) throw new HttpError(404, 'no such queue item');
  return item;
}

// ---------- task list (read per request, never written) ----------

function parseTask(raw) {
  if (!isObject(raw)) throw refuse('every task must be an object');
  const { id, prompt } = raw;
  if (typeof id !== 'string' || id === '') throw refuse('every task needs a non-empty string id');
  if (typeof prompt !== 'string' || prompt.trim() === '') throw refuse(`task "${id}" needs a prompt`);
  const title = raw.title ?? id;
  const priority = raw.priority ?? 0;
  let after = raw.after ?? [];
  if (typeof after === 'string') after = [after];
  if (typeof title !== 'string') throw refuse(`task "${id}": title must be a string`);
  if (typeof priority !== 'number' || !Number.isFinite(priority)) throw refuse(`task "${id}": priority must be a number`);
  if (!Array.isArray(after) || !after.every((d) => typeof d === 'string')) {
    throw refuse(`task "${id}": after must be a list of task ids`);
  }
  return { id, title, prompt, priority, after: [...new Set(after)] };
}

async function readTasks() {
  let text;
  try {
    text = await fsp.readFile(CFG.tasksFile, 'utf8');
  } catch (err) {
    throw refuse(`cannot read the task list (${err.code || err.message})`);
  }
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw refuse('the task list is not valid JSON');
  }
  if (!Array.isArray(list)) throw refuse('the task list must be an array');

  const tasks = [];
  const byId = new Map();
  for (const raw of list) {
    const task = parseTask(raw);
    if (byId.has(task.id)) throw refuse(`task id "${task.id}" appears twice`);
    byId.set(task.id, task);
    tasks.push(task);
  }
  for (const task of tasks) {
    for (const dep of task.after) {
      if (!byId.has(dep)) throw refuse(`"${task.id}" comes after unknown task "${dep}"`);
    }
  }
  return { tasks, byId };
}

// A task is ready when everything it comes after is done and it has never been dispatched.
// Among ready tasks, the highest priority wins; ties go to the earlier one in the list.
function pickBest(tasks, latest, ever) {
  let best = null;
  for (const task of tasks) {
    if (ever.has(task.id)) continue;
    if (!task.after.every((dep) => latest.get(dep)?.status === 'done')) continue;
    if (!best || task.priority > best.priority) best = task;
  }
  return best;
}

// ---------- persistence ----------

async function saveFile(next, onRenamed) {
  const json = JSON.stringify(next, null, 2) + '\n';
  const tmp = path.join(CFG.dataDir, `.queue.${randomUUID()}.tmp`);
  try {
    const fh = await fsp.open(tmp, 'wx');
    try {
      await fh.writeFile(json);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fsp.rename(tmp, CFG.queueFile);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  // The rename has happened, so the new state is the real one from here on.
  onRenamed();
  const dir = await fsp.open(CFG.dataDir, 'r');
  try {
    await dir.sync();
  } finally {
    await dir.close();
  }
}

// Runs one change against a copy of the state. The change is kept only if the save succeeds.
function mutate(change) {
  const run = chain.then(async () => {
    const next = structuredClone(state);
    const result = await change(next);
    await saveFile(next, () => { state = next; });
    return result;
  });
  chain = run.catch(() => {});
  return run;
}

function checkState(data) {
  const bad = (why) => new Error(`${CFG.queueFile} is damaged (${why}); it has been left as it is`);
  if (!isObject(data) || data.format !== 1 || !Array.isArray(data.items)) throw bad('unrecognised layout');

  const ids = new Set();
  for (const it of data.items) {
    if (!isObject(it) || typeof it.id !== 'string' || ids.has(it.id)) throw bad('bad or repeated item id');
    ids.add(it.id);
    for (const k of ['task', 'title', 'prompt', 'createdAt']) {
      if (typeof it[k] !== 'string') throw bad(`bad ${k}`);
    }
    if (!STATUSES.has(it.status)) throw bad('bad status');
    if (it.worker !== null && typeof it.worker !== 'string') throw bad('bad worker');
    const needsWorker = ['taken', 'done', 'failed'].includes(it.status);
    if ((it.status === 'waiting' && it.worker !== null) || (needsWorker && it.worker === null)) {
      throw bad('worker does not match status');
    }
    for (const k of ['takenAt', 'finishedAt']) {
      if (it[k] !== null && typeof it[k] !== 'string') throw bad(`bad ${k}`);
    }
    if (!Array.isArray(it.messages)) throw bad('bad messages');
    for (const m of it.messages) {
      if (!isObject(m) || typeof m.at !== 'string' || typeof m.worker !== 'string' || typeof m.text !== 'string') {
        throw bad('bad message');
      }
      if (m.outcome !== undefined && m.outcome !== 'done' && m.outcome !== 'failed') throw bad('bad outcome');
      if (m.key !== undefined && typeof m.key !== 'string') throw bad('bad message key');
    }
  }
  return data;
}

async function loadState() {
  let text;
  try {
    text = await fsp.readFile(CFG.queueFile, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { format: 1, items: [] };
    throw err;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${CFG.queueFile} is damaged (not JSON); it has been left as it is`);
  }
  return checkState(data);
}

async function removeStaleTemps() {
  for (const name of await fsp.readdir(CFG.dataDir)) {
    if (/^\.queue\.[0-9a-f-]+\.tmp$/.test(name)) {
      await fsp.rm(path.join(CFG.dataDir, name), { force: true });
    }
  }
}

// ---------- operations ----------

async function dispatch(body) {
  const wanted = body.task;
  if (wanted !== undefined && (typeof wanted !== 'string' || wanted === '')) {
    throw new HttpError(400, '"task" must be a non-empty string when given');
  }

  const item = await mutate(async (next) => {
    const { tasks, byId } = await readTasks();
    const ever = new Set();
    const latest = new Map();
    for (const it of next.items) {
      ever.add(it.task);
      latest.set(it.task, it);
    }

    let task;
    if (wanted !== undefined) {
      task = byId.get(wanted);
      if (!task) throw new HttpError(404, `no task named "${wanted}"`);
      if (next.items.some((it) => it.task === wanted && (it.status === 'waiting' || it.status === 'taken'))) {
        throw refuse(`"${wanted}" is already waiting or taken`);
      }
    } else {
      task = pickBest(tasks, latest, ever);
      if (!task) throw refuse('nothing is ready');
    }

    const created = {
      id: randomUUID(),
      task: task.id,
      title: task.title,
      prompt: task.prompt,
      status: 'waiting',
      worker: null,
      createdAt: now(),
      takenAt: null,
      finishedAt: null,
      messages: [],
    };
    next.items.push(created);
    return created;
  });

  return { id: item.id, task: item.task };
}

async function take(id, body) {
  const worker = requireString(body, 'worker');
  const item = await mutate((next) => {
    const it = findItem(next, id);
    if (it.status !== 'waiting') throw refuse(`item is ${it.status}, so it cannot be taken`);
    it.status = 'taken';
    it.worker = worker;
    it.takenAt = now();
    return it;
  });
  return { item };
}

async function report(id, body) {
  const worker = requireString(body, 'worker');
  const text = requireString(body, 'text', MAX_TEXT);

  let outcome = null;
  if (body.outcome !== undefined && body.outcome !== null) {
    if (body.outcome !== 'done' && body.outcome !== 'failed') {
      throw new HttpError(400, '"outcome" must be "done" or "failed" when given');
    }
    outcome = body.outcome;
  }

  let key = null;
  if (body.key !== undefined && body.key !== null) key = requireString(body, 'key');

  await mutate((next) => {
    const it = findItem(next, id);
    if (it.worker !== worker) throw refuse('only the worker who took this item can report on it');
    if (key !== null && it.messages.some((m) => m.key === key)) return; // repeated key: nothing changes

    const msg = { at: now(), worker, text };
    if (outcome) msg.outcome = outcome;
    if (key !== null) msg.key = key;
    it.messages.push(msg);

    // The first outcome stands. A cancelled item stays cancelled.
    if (outcome && it.status === 'taken') {
      it.status = outcome;
      it.finishedAt = msg.at;
    }
  });
  return { ok: true };
}

async function cancel(id) {
  await mutate((next) => {
    const it = findItem(next, id);
    if (it.status === 'cancelled') return;
    if (it.status === 'done' || it.status === 'failed') throw refuse(`item is already ${it.status}`);
    it.status = 'cancelled';
    it.finishedAt = now();
  });
  return { ok: true };
}

// ---------- routing ----------

async function handle(req, res) {
  try {
    if (!authorized(req)) return send(res, 401, { error: 'missing or wrong token' });

    const { pathname: p } = new URL(req.url, 'http://127.0.0.1');

    if (req.method === 'POST' && p === '/api/dispatch') {
      return send(res, 200, await dispatch(parseBody(await readBody(req))));
    }

    if (req.method === 'GET' && p === '/api/queue') {
      return send(res, 200, { items: state.items.filter((it) => it.status === 'waiting') });
    }

    let m = /^\/api\/queue\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && m) {
      return send(res, 200, { item: findItem(state, decodeId(m[1])) });
    }

    m = /^\/api\/queue\/([^/]+)\/(take|report|cancel)$/.exec(p);
    if (req.method === 'POST' && m) {
      const id = decodeId(m[1]);
      const body = parseBody(await readBody(req));
      if (m[2] === 'take') return send(res, 200, await take(id, body));
      if (m[2] === 'report') return send(res, 200, await report(id, body));
      return send(res, 200, await cancel(id));
    }

    return send(res, 404, { error: 'not found' });
  } catch (err) {
    if (res.headersSent) return res.destroy();
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    console.error(err);
    return send(res, 500, { error: 'internal error' });
  }
}

const server = http.createServer((req, res) => {
  handle(req, res);
});

// ---------- startup ----------

async function main() {
  CFG = config();
  await fsp.mkdir(CFG.dataDir, { recursive: true });
  await removeStaleTemps();
  state = await loadState();
  server.listen(CFG.port, '127.0.0.1', () => {
    console.log(`Errand board listening on 127.0.0.1:${CFG.port}`);
  });
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
```