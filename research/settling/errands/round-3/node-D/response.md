```js
'use strict';
// Errand board: hands tasks to AI agents over HTTP and remembers what they said.
// Start with:  PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node server.js

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FORMAT = 1;               // version stamped on every saved record
const MAX_BODY = 1024 * 1024;   // bytes of request body
const MAX_TEXT = 256 * 1024;    // bytes of one report's text
const MAX_NAME = 200;           // characters of a worker name or report key

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}
const bad = (m) => new HttpError(400, m);
const missing = (m) => new HttpError(404, m);
const refuse = (m) => new HttpError(409, m);

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v) => typeof v === 'string';
const optStr = (v) => v === null || typeof v === 'string';
const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(s).digest();

// ---------------------------------------------------------------- settings

const env = process.env;
const PORT = Number(env.PORT);
{
  const wrong = [];
  if (!env.PORT || !Number.isInteger(PORT) || PORT < 0 || PORT > 65535) wrong.push('PORT must be a port number');
  if (!env.TOKEN) wrong.push('TOKEN must be set');
  if (!env.TASKS) wrong.push('TASKS must be the path of the task list');
  if (!env.DATA) wrong.push('DATA must be a folder to keep things in');
  if (wrong.length) {
    console.error(wrong.join('\n'));
    process.exit(1);
  }
}
const TOKEN_HASH = sha(env.TOKEN);
const TASKS = path.resolve(env.TASKS);
const DATA = path.resolve(env.DATA);
const ITEMS = path.join(DATA, 'items');        // q<seq>.json      one per queue item
const MESSAGES = path.join(DATA, 'messages');  // q<seq>.<n>.json  one per report
const TMP = path.join(DATA, 'tmp');            // half-written saves, never read

// ---------------------------------------------------------------- storage
//
// Every change is exactly one file, written in full to tmp/, flushed, renamed
// into place, and the directory flushed, before the request is answered. So a
// stop at any moment leaves the old version or the new one. Items and messages
// are numbered without gaps, so a lost file is noticed at startup. Anything
// that does not read back cleanly stops the server and is left untouched.

const items = new Map();   // id -> { rec, messages, keys, outcome }, oldest first
const latest = new Map();  // task id -> the most recent entry dispatched for it

function syncDir(dir) {
  if (process.platform === 'win32') return; // directories cannot be flushed there
  const fd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

let tmpCount = 0;
function save(dir, name, record) {
  const tmp = path.join(TMP, `${process.pid}-${++tmpCount}`);
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(record) + '\n');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, path.join(dir, name));
    syncDir(dir);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* nothing to remove */ }
    console.error(`could not save ${path.join(dir, name)}: ${e.message}`);
    // Memory is only updated after a save succeeds, so nothing is acknowledged.
    throw new HttpError(500, 'the change could not be saved');
  }
}

function listing(dir, pattern) {
  return fs.readdirSync(dir).map((name) => {
    const m = pattern.exec(name);
    if (!m) throw new Error(`${path.join(dir, name)} is not something this server keeps there`);
    return m;
  });
}

function readRecord(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { throw new Error(`${file} cannot be read (${e.code || e.message})`); }
  let rec;
  try { rec = JSON.parse(raw); } catch { throw new Error(`${file} is not valid JSON`); }
  if (!isObject(rec) || !Number.isInteger(rec.v) || rec.v < 1) throw new Error(`${file} is not a record this server wrote`);
  if (rec.v > FORMAT) throw new Error(`${file} was written by a newer build (format ${rec.v}, this build reads up to ${FORMAT})`);
  // Older formats would be upgraded here. Fields this build does not know are kept.
  return rec;
}

function attach(entry, msg) {
  entry.messages.push(msg);
  if (msg.key !== null) entry.keys.add(msg.key);
  if (msg.outcome !== null && entry.outcome === null) entry.outcome = msg.outcome; // the first one stands
}

function loadStore() {
  for (const dir of [DATA, ITEMS, MESSAGES, TMP]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const seqs = listing(ITEMS, /^q([1-9]\d*)\.json$/).map((m) => Number(m[1])).sort((a, b) => a - b);
  seqs.forEach((seq, i) => {
    if (seq !== i + 1) throw new Error(`${path.join(ITEMS, `q${i + 1}.json`)} is missing`);
  });
  for (const seq of seqs) {
    const file = path.join(ITEMS, `q${seq}.json`);
    const r = readRecord(file);
    const ok = r.id === `q${seq}` && r.seq === seq && str(r.task) && str(r.title) && str(r.prompt) &&
      Number.isFinite(r.priority) && str(r.createdAt) && optStr(r.worker) && optStr(r.takenAt) && optStr(r.cancelledAt);
    if (!ok) throw new Error(`${file} does not hold a proper queue item`);
    const entry = { rec: r, messages: [], keys: new Set(), outcome: null };
    items.set(r.id, entry);
    latest.set(r.task, entry);
  }

  const found = listing(MESSAGES, /^q([1-9]\d*)\.([1-9]\d*)\.json$/)
    .map((m) => ({ name: m[0], seq: Number(m[1]), n: Number(m[2]) }))
    .sort((a, b) => a.seq - b.seq || a.n - b.n);
  for (const f of found) {
    const file = path.join(MESSAGES, f.name);
    const entry = items.get(`q${f.seq}`);
    if (!entry) throw new Error(`${file} belongs to an item that is not there`);
    const expected = entry.messages.length + 1;
    if (f.n !== expected) throw new Error(`${path.join(MESSAGES, `q${f.seq}.${expected}.json`)} is missing`);
    const m = readRecord(file);
    const ok = m.item === entry.rec.id && m.n === f.n && str(m.worker) && m.worker === entry.rec.worker &&
      str(m.text) && (m.outcome === null || m.outcome === 'done' || m.outcome === 'failed') && optStr(m.key) && str(m.at);
    if (!ok) throw new Error(`${file} does not hold a proper report`);
    attach(entry, m);
  }

  // Only once everything has read back cleanly: clear saves that were cut short.
  for (const name of fs.readdirSync(TMP)) fs.unlinkSync(path.join(TMP, name));
  for (const dir of [DATA, ITEMS, MESSAGES, TMP]) syncDir(dir);
}

// ---------------------------------------------------------------- queue

function statusOf(entry) {
  if (entry.rec.cancelledAt !== null) return 'cancelled';
  if (entry.outcome !== null) return entry.outcome;
  return entry.rec.worker === null ? 'waiting' : 'taken';
}

function view(entry) {
  const r = entry.rec;
  return {
    id: r.id,
    task: r.task,
    title: r.title,
    prompt: r.prompt,
    priority: r.priority,
    status: statusOf(entry),
    worker: r.worker,
    createdAt: r.createdAt,
    takenAt: r.takenAt,
    cancelledAt: r.cancelledAt,
    messages: entry.messages.map((m) => ({ worker: m.worker, text: m.text, outcome: m.outcome, key: m.key, at: m.at })),
  };
}

function needName(value, what) {
  if (!str(value) || value === '') throw bad(`${what} must be a non-empty string`);
  if (value.length > MAX_NAME) throw bad(`${what} may be at most ${MAX_NAME} characters`);
  return value;
}

// ---------------------------------------------------------------- task list
//
// Read afresh for every dispatch, never written. Forgiving about form (ids and
// priorities typed as numbers or strings, a single `after` instead of a list,
// missing title/priority/after, a BOM). An entry that cannot be understood is
// held back with a reason, and the rest of the list still works.

function asId(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (str(v) && v.trim() !== '') return v.trim();
  return null;
}

function readTasks() {
  let raw;
  try { raw = fs.readFileSync(TASKS, 'utf8'); } catch (e) { throw refuse(`the task list cannot be read (${e.code || e.message})`); }
  let list;
  try { list = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch (e) { throw refuse(`the task list is not valid JSON: ${e.message}`); }
  if (!Array.isArray(list)) throw refuse('the task list must be a JSON array');

  const byId = new Map();
  const problems = [];
  list.forEach((entry, index) => {
    const where = `entry ${index + 1}`;
    if (!isObject(entry)) { problems.push(`${where} is not an object`); return; }
    const id = asId(entry.id);
    if (id === null) { problems.push(`${where} has no usable id`); return; }
    if (byId.has(id)) {
      byId.get(id).problem = 'its id appears more than once in the list';
      problems.push(`${where} repeats the id ${JSON.stringify(id)}`);
      return;
    }
    const task = { id, index, title: str(entry.title) ? entry.title : id, prompt: entry.prompt, priority: 0, after: [], problem: null };
    const p = entry.priority;
    if (typeof p === 'number' && Number.isFinite(p)) task.priority = p;
    else if (str(p) && p.trim() !== '' && Number.isFinite(Number(p))) task.priority = Number(p);
    else if (p !== undefined && p !== null) task.problem = 'its priority is not a number';
    const after = entry.after === undefined || entry.after === null ? [] : Array.isArray(entry.after) ? entry.after : [entry.after];
    task.after = [...new Set(after.map(asId))];
    if (task.after.includes(null)) task.problem = 'its after list holds something that is not a task id';
    if (!str(task.prompt) || task.prompt.trim() === '') task.problem = 'it has no prompt';
    if (task.problem) problems.push(`${where} (${JSON.stringify(id)}): ${task.problem}`);
    byId.set(id, task);
  });
  return { byId, problems };
}

// What a task comes after that is not done. Done means its latest run ended done.
function blockers(task) {
  return task.after.filter((id) => {
    const last = latest.get(id);
    return !last || statusOf(last) !== 'done';
  });
}

// ---------------------------------------------------------------- handlers
// Each runs start to finish without yielding, so check-then-save cannot interleave.

function dispatch(body) {
  let wanted = null;
  if (body.task !== undefined && body.task !== null) {
    wanted = asId(body.task);
    if (wanted === null) throw bad('task must be the id of a task');
  }
  const { byId, problems } = readTasks();
  let task;
  if (wanted !== null) {
    task = byId.get(wanted);
    if (!task) throw missing(`there is no task ${JSON.stringify(wanted)} in the list`);
    if (task.problem) throw refuse(`task ${JSON.stringify(wanted)} cannot be dispatched: ${task.problem}`);
    const last = latest.get(wanted);
    if (last && ['waiting', 'taken'].includes(statusOf(last))) {
      throw refuse(`task ${JSON.stringify(wanted)} is already in the queue as ${last.rec.id} (${statusOf(last)})`);
    }
    const waitingOn = blockers(task);
    if (waitingOn.length) throw refuse(`task ${JSON.stringify(wanted)} comes after ${waitingOn.map((d) => JSON.stringify(d)).join(', ')}, not yet done`);
  } else {
    const ready = [...byId.values()].filter((t) => !t.problem && !latest.has(t.id) && blockers(t).length === 0);
    ready.sort((a, b) => b.priority - a.priority || a.index - b.index);
    task = ready[0];
    if (!task) throw refuse('no task is ready' + (problems.length ? `; the list needs fixing: ${problems.join('; ')}` : ''));
  }

  const seq = items.size + 1;
  const rec = {
    v: FORMAT, id: `q${seq}`, seq, task: task.id, title: task.title, prompt: task.prompt, priority: task.priority,
    createdAt: now(), worker: null, takenAt: null, cancelledAt: null,
  };
  save(ITEMS, `${rec.id}.json`, rec);
  const entry = { rec, messages: [], keys: new Set(), outcome: null };
  items.set(rec.id, entry);
  latest.set(rec.task, entry);
  return { id: rec.id, task: rec.task };
}

function take(entry, body) {
  const worker = needName(body.worker, 'worker');
  const status = statusOf(entry);
  if (status !== 'waiting') {
    throw refuse(entry.rec.worker !== null ? `item ${entry.rec.id} has already been taken` : `item ${entry.rec.id} is ${status}`);
  }
  const rec = { ...entry.rec, worker, takenAt: now() };
  save(ITEMS, `${rec.id}.json`, rec);
  entry.rec = rec;
  return { item: view(entry) };
}

function report(entry, body) {
  const worker = needName(body.worker, 'worker');
  if (!str(body.text)) throw bad('text must be a string');
  if (Buffer.byteLength(body.text) > MAX_TEXT) throw bad(`text may be at most ${MAX_TEXT} bytes`);
  const outcome = body.outcome ?? null;
  if (outcome !== null && outcome !== 'done' && outcome !== 'failed') throw bad('outcome must be "done" or "failed"');
  const key = body.key ?? null;
  if (key !== null) needName(key, 'key');

  if (entry.rec.worker === null) throw refuse(`item ${entry.rec.id} has not been taken`);
  if (entry.rec.worker !== worker) throw refuse(`only the worker who took item ${entry.rec.id} can report on it`);
  if (key !== null && entry.keys.has(key)) return { ok: true }; // seen before: changes nothing

  // Kept even after the item has ended or been cancelled; statusOf() keeps the
  // first outcome and keeps cancelled items cancelled.
  const n = entry.messages.length + 1;
  const msg = { v: FORMAT, item: entry.rec.id, n, worker, text: body.text, outcome, key, at: now() };
  save(MESSAGES, `${entry.rec.id}.${n}.json`, msg);
  attach(entry, msg);
  return { ok: true };
}

function cancel(entry) {
  const status = statusOf(entry);
  if (status === 'cancelled') return { ok: true }; // already so
  if (status === 'done' || status === 'failed') throw refuse(`item ${entry.rec.id} has already ended as ${status}`);
  const rec = { ...entry.rec, cancelledAt: now() };
  save(ITEMS, `${rec.id}.json`, rec);
  entry.rec = rec;
  return { ok: true };
}

// ---------------------------------------------------------------- http

function send(res, status, body, headers) {
  if (res.headersSent || res.destroyed) return;
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

// An empty body counts as {} (cancel needs none); anything else must be a JSON object.
function readJson(req) {
  return new Promise((resolve, reject) => {
    const tooBig = () => new HttpError(400, `the body may be at most ${MAX_BODY} bytes`, { hangUp: true });
    if (Number(req.headers['content-length']) > MAX_BODY) { reject(tooBig()); return; }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { req.pause(); reject(tooBig()); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size === 0) { resolve({}); return; }
      let value;
      try {
        value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
      } catch {
        reject(bad('the body is not valid JSON'));
        return;
      }
      if (!isObject(value)) reject(bad('the body must be a JSON object'));
      else resolve(value);
    });
    req.on('error', () => reject(bad('the request was cut short')));
    req.on('close', () => reject(bad('the request was cut short')));
  });
}

function authorised(req) {
  const m = /^Bearer +(.+)$/i.exec(req.headers.authorization || '');
  return m !== null && crypto.timingSafeEqual(sha(m[1]), TOKEN_HASH);
}

async function handle(req, res) {
  if (!authorised(req)) throw new HttpError(401, 'missing or wrong token');
  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { throw missing('there is no such path'); }
  const method = req.method;

  if (method === 'POST' && pathname === '/api/dispatch') {
    return send(res, 200, dispatch(await readJson(req)));
  }
  if (method === 'GET' && pathname === '/api/queue') {
    const waiting = [...items.values()].filter((e) => statusOf(e) === 'waiting');
    return send(res, 200, { items: waiting.map(view) });
  }
  const m = /^\/api\/queue\/([^/]+)(?:\/(take|report|cancel))?$/.exec(pathname);
  if (m && (m[2] ? method === 'POST' : method === 'GET')) {
    const entry = items.get(m[1]);
    if (!entry) throw missing(`there is no item ${m[1]}`);
    if (!m[2]) return send(res, 200, { item: view(entry) });
    const body = await readJson(req);
    if (m[2] === 'take') return send(res, 200, take(entry, body));
    if (m[2] === 'report') return send(res, 200, report(entry, body));
    return send(res, 200, cancel(entry));
  }
  throw missing(`there is no ${method} ${pathname}`);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (!(err instanceof HttpError)) {
      console.error(err);
      send(res, 500, { error: 'internal error' });
      return;
    }
    const headers = {};
    if (err.status === 401) headers['WWW-Authenticate'] = 'Bearer';
    if (err.hangUp) {
      headers.Connection = 'close';
      res.on('finish', () => req.destroy());
    }
    send(res, err.status, { error: err.message }, headers);
  });
});

// ---------------------------------------------------------------- start

try {
  loadStore();
} catch (e) {
  console.error(`The saved data in ${DATA} is damaged or unreadable. Nothing was changed.\n${e.message}`);
  process.exit(1);
}

try {
  const { problems } = readTasks();
  for (const p of problems) console.error(`task list: ${p}`);
} catch (e) {
  console.error(`warning: ${e.message}; dispatching is refused until it is fixed`);
}

server.on('error', (e) => {
  console.error(`cannot listen: ${e.message}`);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`errand board on http://127.0.0.1:${server.address().port}, ${items.size} item(s) remembered`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
```

The server is one file, `server.js`, started with `PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node server.js`. I have not run it, since this session has no way to execute code.

Where the pages left things open, I chose:

- **Report length:** a report's text may be up to 256 KiB and a request body up to 1 MiB; anything larger is a 400.
- **Slips in the task list:** form is forgiven, such as a number typed as a string, a single `after` instead of a list, or a missing title, priority or `after`. An entry that cannot be understood (no prompt, a duplicate id, a priority that is not a number) is held back with a reason, and the rest of the list still works.
- **Cancelling twice:** it answers 200 `{ ok: true }` again. Cancelling an item that already ended as done or failed is a 409.
- **A task's state:** its most recent dispatch decides. If a done task is re-run, the tasks that come after it wait for the re-run to finish as done.
- **Status codes:** naming a task that is not in the list is a 404, and so is a wrong method on a known path. An empty body counts as `{}`, so cancel needs none.

On startup the server refuses to run if anything in `DATA` is damaged, missing or unrecognised, including a stray file you put there yourself. It names the file and changes nothing.