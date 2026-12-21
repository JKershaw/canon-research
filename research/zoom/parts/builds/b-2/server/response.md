```js
// server.mjs: joins the parts and serves them over HTTP on this machine.

import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

import { openStore } from './store.mjs';
import { createTasks } from './tasks.mjs';
import { createQueue } from './queue.mjs';
import { writePrompt } from './prompts.mjs';
import { renderPage } from './page.mjs';

const HOST = '127.0.0.1';
const BODY_LIMIT = 1024 * 1024;
const CLOSE_GRACE_MS = 1000;
const LOCAL_HOST = /^(127\.0\.0\.1|localhost)(:\d*)?$/i;

const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const CHANGE_FIELDS = [...ADD_FIELDS, 'status'];

// The store name under which a queue change is noted until the tree has followed it.
const FOLLOWING = 'following';

/** An answer other than 200, with a message that is safe to show. */
class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function start({ dir, port = 4000, token, now = Date.now }) {
  if (typeof token !== 'string' || token === '') {
    throw new TypeError('start needs a token');
  }

  const store = openStore(dir);
  const tasks = createTasks({ store, now });
  const queue = createQueue({ store, now });
  const api = createApi({ store, tasks, queue });
  const isAllowed = tokenChecker(token);

  // Finish anything a previous process was stopped in the middle of.
  api.settle();

  async function answer(req, res) {
    if (!LOCAL_HOST.test(req.headers.host ?? '')) {
      throw new Refusal(403, 'This server only answers to 127.0.0.1 or localhost.');
    }

    const path = req.url.split('?', 1)[0];

    if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      const html = renderPage({ tasks: tasks.all(), items: queue.all(), now: now() });
      send(res, 200, 'text/html; charset=utf-8', html, {
        'Content-Security-Policy': "frame-ancestors 'none'",
      });
      return;
    }

    if (!path.startsWith('/api/')) throw new Refusal(404, 'There is nothing here.');
    if (!isAllowed(req.headers.authorization)) {
      throw new Refusal(401, 'The token is missing or wrong.');
    }

    const route = api.find(req.method, path);
    if (!route) throw new Refusal(404, 'There is nothing here.');

    const raw = await readBody(req);
    if (req.method === 'GET') {
      sendJson(res, 200, route.run());
      return;
    }

    const body = parseBody(raw, route.bodyOptional);
    // From here on everything is synchronous, so requests cannot interleave.
    api.settle();
    sendJson(res, 200, route.run(body));
  }

  const server = createServer((req, res) => {
    answer(req, res).catch((error) => {
      if (res.headersSent || res.destroyed) return;
      if (error instanceof Refusal) {
        const headers = error.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {};
        sendJson(res, error.status, { error: error.message }, headers);
        return;
      }
      console.error(error);
      sendJson(res, 500, { error: 'Something went wrong.' });
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host: HOST }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', (error) => console.error(error));

  let closing;
  return {
    url: `http://${HOST}:${server.address().port}`,
    close() {
      closing ??= new Promise((resolve, reject) => {
        // Let requests in progress finish, but do not wait on them for ever.
        const timer = setTimeout(() => server.closeAllConnections(), CLOSE_GRACE_MS);
        server.close((error) => {
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        });
        server.closeIdleConnections();
      });
      return closing;
    },
  };
}

// The API ------------------------------------------------------------------

function createApi({ store, tasks, queue }) {
  const findItem = (id) => queue.all().find((item) => item.id === id);

  // Taking or reporting changes the queue and then the tree, which are two
  // writes. A note is stored first, so that if the second write never happens
  // it is made later, before any other change.
  function settle() {
    const note = store.get(FOLLOWING);
    if (!note) return;
    const item = findItem(note.item);
    if (item) follow(item, note.from);
    store.set(FOLLOWING, null);
  }

  function follow(item, from) {
    const to = item.status;
    // Once an item is finished, later reports change no task.
    if (from === to || ['done', 'failed', 'cancelled'].includes(from)) return;

    const task = tasks.get(item.task);
    if (!task) return;

    let status;
    if (to === 'taken') status = 'doing';
    else if (to === 'done') status = 'done';
    else if (to === 'failed' || (to === 'cancelled' && from === 'taken')) {
      // Only "back" to todo: never revive a task someone finished or dropped.
      if (task.status === 'doing') status = 'todo';
    }
    if (!status || status === task.status) return;

    const result = tasks.update(task.id, { status });
    if (!result.ok) {
      console.error(`Task ${task.id} could not become ${status}: ${result.reason}`);
    }
  }

  function changeItem(id, change) {
    const item = findItem(id);
    if (!item) throw new Refusal(404, 'There is no such item.');

    store.set(FOLLOWING, { item: id, from: item.status });
    const result = change();
    try {
      settle();
    } catch (error) {
      // The queue has already accepted the change, so the caller must hear
      // yes. The note is still stored, and the next change settles it first.
      console.error(error);
    }
    return accepted(result);
  }

  function dispatch({ task: wanted }) {
    const ready = tasks.ready();
    let task;

    if (wanted !== undefined && wanted !== null) {
      if (!tasks.get(wanted)) throw new Refusal(404, 'There is no such task.');
      task = ready.find(({ id }) => id === wanted);
      if (!task) throw new Refusal(409, 'That task is not ready.');
    } else {
      if (ready.length === 0) throw new Refusal(409, 'No task is ready.');
      const waiting = new Set(queue.poll().map((item) => item.task));
      task = ready.find(({ id }) => !waiting.has(id));
      if (!task) throw new Refusal(409, 'Every ready task is already waiting in the queue.');
    }

    const prompt = writePrompt({
      task,
      ancestors: ancestorsOf(task),
      needed: task.needs
        .map((id) => tasks.get(id))
        .filter((needed) => needed?.status === 'done'),
    });
    const { id } = accepted(queue.add({ task: task.id, prompt }));
    return { id, task: task.id };
  }

  function ancestorsOf(task) {
    const found = [];
    const seen = new Set([task.id]);
    let parent = task.parent;
    while (parent !== null && !seen.has(parent)) {
      seen.add(parent);
      const next = tasks.get(parent);
      if (!next) break;
      found.unshift(next);
      parent = next.parent;
    }
    return found;
  }

  function addTask(body) {
    onlyFields(body, ADD_FIELDS);
    return { id: accepted(tasks.add(body)).id };
  }

  function changeTask(id, body) {
    if (!tasks.get(id)) throw new Refusal(404, 'There is no such task.');
    onlyFields(body, CHANGE_FIELDS);
    accepted(tasks.update(id, body));
    return { ok: true };
  }

  function take(id, body) {
    const { item } = changeItem(id, () => {
      return queue.take(id, workerIn(body));
    });
    return { item };
  }

  function report(id, body) {
    const text = body.text ?? undefined;
    const outcome = body.outcome ?? undefined;
    const key = body.key ?? undefined;
    changeItem(id, () => {
      const worker = workerIn(body);
      if (text !== undefined && typeof text !== 'string') {
        throw new Refusal(409, 'The text must be a string.');
      }
      if (![undefined, 'done', 'failed'].includes(outcome)) {
        throw new Refusal(409, 'The outcome must be "done" or "failed", or left out.');
      }
      if (key !== undefined && typeof key !== 'string') {
        throw new Refusal(409, 'The key must be a string.');
      }
      return queue.report(id, worker, { text, outcome, key });
    });
    return { ok: true };
  }

  function cancel(id) {
    changeItem(id, () => queue.cancel(id));
    return { ok: true };
  }

  /** Finds what answers a request, or returns undefined. */
  function find(method, path) {
    let parts;
    try {
      parts = path.split('/').slice(2).map(decodeURIComponent);
    } catch {
      return undefined;
    }
    const [area, id, action] = parts;

    if (parts.length === 1) {
      switch (`${method} ${area}`) {
        case 'GET tasks':
          return { run: () => ({ tasks: tasks.all() }) };
        case 'POST tasks':
          return { run: addTask };
        case 'GET ready':
          return { run: () => ({ tasks: tasks.ready() }) };
        case 'POST dispatch':
          return { run: dispatch, bodyOptional: true };
        case 'GET queue':
          return { run: () => ({ items: queue.poll() }) };
      }
    }
    if (parts.length === 2 && method === 'PATCH' && area === 'tasks') {
      return { run: (body) => changeTask(id, body) };
    }
    if (parts.length === 3 && method === 'POST' && area === 'queue') {
      switch (action) {
        case 'take':
          return { run: (body) => take(id, body) };
        case 'report':
          return { run: (body) => report(id, body) };
        case 'cancel':
          return { run: () => cancel(id), bodyOptional: true };
      }
    }
    return undefined;
  }

  return { find, settle };
}

function accepted(result) {
  if (!result.ok) throw new Refusal(409, result.reason);
  return result;
}

function workerIn({ worker }) {
  if (typeof worker !== 'string' || worker.trim() === '') {
    throw new Refusal(409, 'A worker name is needed.');
  }
  return worker;
}

// Saying yes to a field nobody keeps would lose it silently.
function onlyFields(body, allowed) {
  const unknown = Object.keys(body).find((name) => !allowed.includes(name));
  if (unknown !== undefined) {
    throw new Refusal(409, `A task has no field "${unknown}" that can be set here.`);
  }
}

// HTTP ---------------------------------------------------------------------

function tokenChecker(token) {
  const digest = (text) => createHash('sha256').update(text).digest();
  const expected = digest(token);
  return (header) => {
    const match = /^Bearer +(.+)$/i.exec(header ?? '');
    return match !== null && timingSafeEqual(digest(match[1]), expected);
  };
}

async function readBody(req) {
  let chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // Past the limit, keep reading but keep nothing, so that the client
    // finishes sending and sees the answer instead of a broken connection.
    if (size > BODY_LIMIT) chunks = [];
    else chunks.push(chunk);
  }
  if (size > BODY_LIMIT) throw new Refusal(413, 'The body is over 1 MB.');
  return Buffer.concat(chunks);
}

function parseBody(raw, optional = false) {
  if (raw.length === 0 && optional) return {};
  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    throw new Refusal(400, 'The body must be a JSON object.');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new Refusal(400, 'The body must be a JSON object.');
  }
  return body;
}

function sendJson(res, status, value, headers) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value), headers);
}

function send(res, status, type, text, headers = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...headers,
  });
  res.end(text);
}
```

This is `server.mjs`. I haven't run it, and I haven't seen the other parts.

Where the page left something open, I chose:

- **Crash between the queue and the tree:** the server stores a short note under the name `following` before each queue change. If the process dies before the task is updated, the next start finishes the job. No other part should use that store name.
- **`now` for the page:** `renderPage` gets a number in milliseconds. `createTasks` and `createQueue` get the clock function.
- **Naming a task that is already waiting:** `POST /api/dispatch` with that `task` queues it again, because the page only says to pass it over when picking the best.
- **Cancelling a taken item:** if the queue allows it, a task that is `doing` goes back to `todo`, so it isn't stuck.
- **Failed reports:** `failed` only moves a task that is still `doing`, so it can't revive one somebody has finished or dropped.
- **Unknown task fields:** adding or changing a task with a field that doesn't exist gets a 409, not a silent yes.
- **Empty bodies:** these are fine for `dispatch` and `cancel`, and 400 for every other `POST` or `PATCH`.
- **Wrong method on a known path:** this answers 404.

**Expired items:** the page doesn't say what happens to a task whose taken item becomes `expired`. I leave the task as `doing`, so someone has to set it back with `PATCH`.