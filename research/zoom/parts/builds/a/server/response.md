I haven't run this file, since I had no tools here and don't have the other parts.

```js
// server.mjs: joins the parts and serves them over HTTP on this machine.

import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

import { openStore } from './store.mjs';
import { createTasks } from './tasks.mjs';
import { createQueue } from './queue.mjs';
import { writePrompt } from './prompts.mjs';
import { renderPage } from './page.mjs';

const ADDRESS = '127.0.0.1';
const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i;

const BODY_LIMIT = 1024 * 1024;
// An oversized body is read and thrown away up to this point, so that an
// ordinary client finishes sending and sees the 413, not a broken connection.
const DISCARD_LIMIT = 16 * BODY_LIMIT;

const CLOSE_GRACE = 1000;

const TASK_FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const CHANGE_FIELDS = [...TASK_FIELDS, 'status'];

// What a task becomes when its item first gets this outcome.
const STATUS_AFTER = { done: 'done', failed: 'todo' };

/** An answer other than 200, thrown from wherever it is discovered. */
class Refusal extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

export async function start({ dir, port = 0, token, now = Date.now }) {
  if (typeof token !== 'string' || token === '') {
    throw new TypeError('start needs a token.');
  }

  const app = createApp({ dir, now });
  const isAuthorized = createTokenCheck(token);

  // The Host rule is ours to enforce, including when the header is missing.
  const server = http.createServer({ requireHostHeader: false }, (req, res) => {
    respond(req, res, app, isAuthorized);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host: ADDRESS }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', logFailure);

  let closing;
  return {
    url: `http://${ADDRESS}:${server.address().port}`,
    close() {
      closing ??= new Promise((resolve) => {
        // Let requests in progress finish, but do not wait on idle sockets.
        const timer = setTimeout(() => server.closeAllConnections(), CLOSE_GRACE);
        server.close(() => {
          clearTimeout(timer);
          resolve();
        });
        server.closeIdleConnections();
      });
      return closing;
    },
  };
}

// ---------------------------------------------------------------------------
// What the server does

function createApp({ dir, now }) {
  const store = openStore(dir);
  const tasks = createTasks({ store, now });
  const queue = createQueue({ store, now });

  // An item and its task are saved separately. Before an item changes, a note
  // of what its task should become is saved, so that a crash or a failed write
  // between the two is put right later instead of leaving them disagreeing.
  let note = store.get('follow');

  function setNote(value) {
    store.set('follow', value);
    note = value;
  }

  function settle() {
    if (!note) return;
    const item = queue.all().find(({ id }) => id === note.item);
    if (item && item.status === note.when) {
      // The task may refuse the change. The item's own record still stands.
      tasks.update(item.task, { status: note.status });
    }
    setNote(null);
  }

  /** Runs `act`; if it moves the item to `when`, its task gets `status`. */
  function follow(item, when, status, act) {
    setNote({ item: item.id, when, status });
    const result = act();
    settle();
    return result;
  }

  settle();

  function findTask(id) {
    const task = typeof id === 'string' ? tasks.get(id) : null;
    if (!task) throw new Refusal(404, 'There is no such task.');
    return task;
  }

  function findItem(id) {
    const item = queue.all().find((candidate) => candidate.id === id);
    if (!item) throw new Refusal(404, 'There is no such item in the queue.');
    return item;
  }

  function chooseTask(wanted) {
    const waiting = new Set(queue.poll().map((item) => item.task));

    if (wanted === undefined || wanted === null) {
      const ready = tasks.ready();
      const best = ready.find((task) => !waiting.has(task.id));
      if (best) return best;
      throw new Refusal(
        409,
        ready.length > 0
          ? 'Every ready task is already waiting in the queue.'
          : 'No task is ready.',
      );
    }

    const task = findTask(wanted);
    if (!tasks.ready().some(({ id }) => id === task.id)) {
      throw new Refusal(409, 'That task is not ready.');
    }
    if (waiting.has(task.id)) {
      throw new Refusal(409, 'That task is already waiting in the queue.');
    }
    return task;
  }

  function ancestorsOf(task) {
    const ancestors = [];
    const seen = new Set([task.id]);
    let id = task.parent;
    while (id !== null && !seen.has(id)) {
      seen.add(id);
      const parent = tasks.get(id);
      if (!parent) break;
      ancestors.unshift(parent);
      id = parent.parent;
    }
    return ancestors;
  }

  return {
    settle,

    page: () => renderPage({ tasks: tasks.all(), items: queue.all(), now: now() }),

    listTasks: () => ({ tasks: tasks.all() }),

    addTask({ body }) {
      checkFields(body, TASK_FIELDS);
      const { id } = accepted(tasks.add(body));
      return { id };
    },

    changeTask({ id, body }) {
      findTask(id);
      checkFields(body, CHANGE_FIELDS);
      accepted(tasks.update(id, body));
      return { ok: true };
    },

    listReady: () => ({ tasks: tasks.ready() }),

    dispatch({ body }) {
      const task = chooseTask(body.task);
      const prompt = writePrompt({
        task,
        ancestors: ancestorsOf(task),
        needed: task.needs
          .map((id) => tasks.get(id))
          .filter((needed) => needed?.status === 'done'),
      });
      const { id } = accepted(queue.add({ task: task.id, prompt }));
      return { id, task: task.id };
    },

    listQueue: () => ({ items: queue.poll() }),

    takeItem({ id, body }) {
      const item = findItem(id);
      const worker = readWorker(body);
      const act = () => queue.take(id, worker);
      const result =
        item.status === 'waiting' ? follow(item, 'taken', 'doing', act) : act();
      return { item: accepted(result).item };
    },

    reportItem({ id, body }) {
      const item = findItem(id);
      const worker = readWorker(body);
      const report = readReport(body);
      const act = () => queue.report(id, worker, report);
      // Only the report that first settles an item may move its task.
      const settled = item.status === 'done' || item.status === 'failed';
      const result =
        report.outcome && !settled
          ? follow(item, report.outcome, STATUS_AFTER[report.outcome], act)
          : act();
      accepted(result);
      return { ok: true };
    },

    cancelItem({ id }) {
      findItem(id);
      accepted(queue.cancel(id));
      return { ok: true };
    },
  };
}

function accepted(result) {
  if (!result.ok) throw new Refusal(409, result.reason);
  return result;
}

// A misspelt field is refused, not dropped behind an answer of yes.
function checkFields(body, allowed) {
  const unknown = Object.keys(body).find((name) => !allowed.includes(name));
  if (unknown !== undefined) {
    throw new Refusal(409, `A task has no field "${unknown}" that can be set here.`);
  }
}

function readWorker({ worker }) {
  if (typeof worker !== 'string' || worker.trim() === '') {
    throw new Refusal(409, 'A worker must give its name.');
  }
  return worker;
}

function readReport(body) {
  const report = {};
  for (const name of ['text', 'outcome', 'key']) {
    const value = body[name];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') {
      throw new Refusal(409, `The ${name} of a report must be a string.`);
    }
    report[name] = value;
  }
  if (report.outcome !== undefined && !Object.hasOwn(STATUS_AFTER, report.outcome)) {
    throw new Refusal(409, 'The outcome of a report must be "done" or "failed".');
  }
  return report;
}

// ---------------------------------------------------------------------------
// Routes. `body` says whether a JSON object is required or may be left out.

const ROUTES = [
  { path: /^\/$/, methods: { GET: { run: 'page', html: true } } },
  {
    path: /^\/api\/tasks$/,
    methods: {
      GET: { run: 'listTasks' },
      POST: { run: 'addTask', body: 'required' },
    },
  },
  {
    path: /^\/api\/tasks\/([^/]+)$/,
    methods: { PATCH: { run: 'changeTask', body: 'required' } },
  },
  { path: /^\/api\/ready$/, methods: { GET: { run: 'listReady' } } },
  {
    path: /^\/api\/dispatch$/,
    methods: { POST: { run: 'dispatch', body: 'optional' } },
  },
  { path: /^\/api\/queue$/, methods: { GET: { run: 'listQueue' } } },
  {
    path: /^\/api\/queue\/([^/]+)\/take$/,
    methods: { POST: { run: 'takeItem', body: 'required' } },
  },
  {
    path: /^\/api\/queue\/([^/]+)\/report$/,
    methods: { POST: { run: 'reportItem', body: 'required' } },
  },
  {
    path: /^\/api\/queue\/([^/]+)\/cancel$/,
    methods: { POST: { run: 'cancelItem', body: 'optional' } },
  },
];

function findRoute(method, path) {
  for (const { path: pattern, methods } of ROUTES) {
    const match = pattern.exec(path);
    if (!match) continue;
    const wanted = method === 'HEAD' ? 'GET' : method;
    if (!Object.hasOwn(methods, wanted)) {
      throw new Refusal(405, 'That method does not work here.', {
        Allow: Object.keys(methods).join(', '),
      });
    }
    return { ...methods[wanted], id: decodeId(match[1]) };
  }
  throw new Refusal(404, 'There is nothing at that path.');
}

function decodeId(text) {
  if (text === undefined) return undefined;
  try {
    return decodeURIComponent(text);
  } catch {
    throw new Refusal(404, 'There is nothing at that path.');
  }
}

// ---------------------------------------------------------------------------
// HTTP

async function respond(req, res, app, isAuthorized) {
  try {
    const { type, text } = await answer(req, app, isAuthorized);
    send(res, 200, type, text);
  } catch (error) {
    // The client has gone, so there is nobody to answer.
    if (req.socket.destroyed) return;

    if (error instanceof Refusal) {
      sendError(res, error.status, error.message, error.headers);
      return;
    }
    logFailure(error);
    if (res.headersSent) res.destroy();
    else sendError(res, 500, 'Something went wrong.');
  }
}

async function answer(req, app, isAuthorized) {
  if (!LOCAL_HOST.test(req.headers.host ?? '')) {
    throw new Refusal(403, 'Only requests to this machine are answered.');
  }

  const path = req.url.split('?', 1)[0];
  if (path.startsWith('/api/') && !isAuthorized(req.headers.authorization)) {
    throw new Refusal(401, 'The token is missing or wrong.', {
      'WWW-Authenticate': 'Bearer',
    });
  }

  const route = findRoute(req.method, path);
  const bytes = await readBody(req);
  const body = route.body ? parseBody(bytes, route.body) : undefined;

  // Everything from here on is synchronous, so requests never interleave.
  if (req.method !== 'GET' && req.method !== 'HEAD') app.settle();
  const result = app[route.run]({ id: route.id, body });

  return route.html
    ? { type: 'text/html; charset=utf-8', text: result }
    : { type: 'application/json; charset=utf-8', text: JSON.stringify(result) };
}

function createTokenCheck(token) {
  const digest = (text) => createHash('sha256').update(text).digest();
  const expected = digest(token);
  return (header) => {
    const match = /^Bearer +(.+)$/i.exec(header ?? '');
    return match !== null && timingSafeEqual(digest(match[1]), expected);
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let size = 0;
    const tooLarge = () =>
      new Refusal(413, 'The body is over 1 MB.', { Connection: 'close' });

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= BODY_LIMIT) {
        chunks.push(chunk);
        return;
      }
      chunks = [];
      if (size > DISCARD_LIMIT) reject(tooLarge());
    });
    req.on('end', () => {
      if (size > BODY_LIMIT) reject(tooLarge());
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
    req.on('close', () => reject(new Error('The request ended early.')));
  });
}

function parseBody(bytes, need) {
  if (bytes.length === 0 && need === 'optional') return {};
  let value;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    value = null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Refusal(400, 'The body must be a JSON object.');
  }
  return value;
}

function send(res, status, type, text, headers = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(text);
}

function sendError(res, status, message, headers) {
  const text = JSON.stringify({ error: message });
  send(res, status, 'application/json; charset=utf-8', text, headers);
}

function logFailure(error) {
  console.error('[harbour]', error);
}
```

Where the page left something open, I chose:

- **Crash safety:** an item and its task are saved separately. The server first saves a short note under the store name `follow`, then settles it at startup or before the next change. No other part should use that name.
- **Dispatching a task twice:** naming a task that already has an item waiting is refused with 409, so a retry can't queue the same work twice.
- **Bodies:** `dispatch` and `cancel` accept an empty body. The other `POST` and `PATCH` requests answer 400 without one.
- **Bad fields:** an unknown field on a task is refused with 409, as is a missing worker name or an invalid outcome.
- **Wrong method:** a known path called with the wrong method answers 405.
- **Time:** `now` is a function for `start`, `createTasks` and `createQueue`, but `renderPage` gets it as a number in milliseconds.

**Stuck tasks:** the `follow` rule doesn't cover cancelled or expired items, so those leave the task's status alone. If the queue lets a taken item be cancelled or expire, its task stays `doing` until someone changes it with `PATCH`.