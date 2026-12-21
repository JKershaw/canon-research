```js
// server.mjs: joins Harbour's parts and serves them over HTTP on this machine.

import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

import { openStore } from './store.mjs';
import { createTasks } from './tasks.mjs';
import { createQueue } from './queue.mjs';
import { writePrompt } from './prompts.mjs';
import { renderPage } from './page.mjs';

const ADDRESS = '127.0.0.1';
const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i;
const MAX_BODY = 1024 * 1024;
const CLOSE_GRACE = 2000;

// The store name for a tree change that is under way. See `follow`.
const JOURNAL = 'following';

const TASK_FIELDS = ['title', 'description', 'parent', 'needs', 'priority', 'link'];
const CHANGE_FIELDS = [...TASK_FIELDS, 'status'];

/** A request that gets an answer other than 200. The message is shown to the caller. */
class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function start({ dir, port = 0, token, now = Date.now }) {
  if (typeof token !== 'string' || token === '') {
    throw new Error('Harbour needs a token to start.');
  }

  const store = openStore(dir);
  const tasks = createTasks({ store, now });
  const queue = createQueue({ store, now });
  const routes = createRoutes({ store, tasks, queue });
  const isAuthorized = createAuthorizer(token);
  let closing = null;

  async function handle(req, res) {
    if (!LOCAL_HOST.test(req.headers.host ?? '')) {
      throw new Refusal(403, 'Harbour only answers requests made to this machine.');
    }

    const path = req.url.split('?', 1)[0];

    if (path.startsWith('/api/')) {
      if (!isAuthorized(req.headers.authorization)) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        throw new Refusal(401, 'The token is missing or wrong.');
      }
      const { route, id } = findRoute(routes, req.method, path);
      const bytes = await readBody(req);
      const body = req.method === 'GET' ? {} : parseBody(bytes, route.bodyOptional);
      // From here on everything is synchronous, so requests cannot interleave.
      sendJson(res, 200, route.run({ id, body }));
      return;
    }

    if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      const html = renderPage({ tasks: tasks.all(), items: queue.all(), now: now() });
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
      send(res, 200, 'text/html; charset=utf-8', html);
      return;
    }

    throw new Refusal(404, 'There is nothing at this path.');
  }

  const server = createServer(async (req, res) => {
    if (closing) res.setHeader('Connection', 'close');
    try {
      await handle(req, res);
    } catch (error) {
      // The caller hung up, so there is nobody left to answer.
      if (res.destroyed || req.socket.destroyed) return;
      if (error instanceof Refusal) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      console.error('Harbour: a request failed unexpectedly.', error);
      if (res.headersSent) res.destroy();
      else sendJson(res, 500, { error: 'Something went wrong.' });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, ADDRESS, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', (error) => console.error('Harbour: server error.', error));

  return {
    url: `http://${ADDRESS}:${server.address().port}`,

    close() {
      closing ??= new Promise((resolve, reject) => {
        // Let requests in progress finish, but do not wait forever for a stuck one.
        const timer = setTimeout(() => server.closeAllConnections(), CLOSE_GRACE);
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

function createRoutes({ store, tasks, queue }) {
  let pending = store.get(JOURNAL);
  settle();

  function findItem(id) {
    return queue.all().find((item) => item.id === id) ?? null;
  }

  function requireItem(id) {
    const item = findItem(id);
    if (!item) throw new Refusal(404, 'There is no queue item with this ID.');
    return item;
  }

  function requireTask(id) {
    const task = typeof id === 'string' ? tasks.get(id) : null;
    if (!task) throw new Refusal(404, 'There is no task with this ID.');
    return task;
  }

  /** Sets a task's status after something happened to one of its items. */
  function applyToTree({ item, task: taskId, taskStatus }) {
    const task = tasks.get(taskId);
    if (!task || task.status === taskStatus) return;
    if (taskStatus === 'todo') {
      // Only work in progress goes back. A task a person has since finished or
      // dropped stays that way, as does one another worker is busy with.
      const busyElsewhere = queue
        .all()
        .some((other) => other.id !== item && other.task === taskId && other.status === 'taken');
      if (task.status !== 'doing' || busyElsewhere) return;
    }
    const result = tasks.update(taskId, { status: taskStatus });
    if (!result.ok) {
      // The queue has already accepted the event, so it still stands.
      console.error(`Harbour: task ${taskId} could not become ${taskStatus}: ${result.reason}`);
    }
  }

  /**
   * Finishes a change that was cut short between the queue and the tree, by a
   * crash or a failed write. A repeated report could not do it, because the
   * queue would rightly say it had seen that report before.
   */
  function settle() {
    if (!pending) return;
    if (findItem(pending.item)?.status === pending.itemStatus) applyToTree(pending);
    store.set(JOURNAL, null);
    pending = null;
  }

  /** Runs `act` on the queue and moves the tree to match, as one step. */
  function follow(change, act) {
    store.set(JOURNAL, change);
    pending = change;
    const result = act();
    if (result.ok && result.first !== false) applyToTree(change);
    store.set(JOURNAL, null);
    pending = null;
    return result;
  }

  function ancestorsOf(task) {
    const ancestors = [];
    const seen = new Set([task.id]);
    let parent = task.parent;
    while (parent !== null && !seen.has(parent)) {
      seen.add(parent);
      const ancestor = tasks.get(parent);
      if (!ancestor) break;
      ancestors.unshift(ancestor);
      parent = ancestor.parent;
    }
    return ancestors;
  }

  function pickTask() {
    const ready = tasks.ready();
    if (ready.length === 0) throw new Refusal(409, 'No task is ready.');
    const waiting = new Set(queue.poll().map((item) => item.task));
    const best = ready.find((task) => !waiting.has(task.id));
    if (!best) throw new Refusal(409, 'Every ready task is already waiting in the queue.');
    return best;
  }

  function chooseTask(id) {
    if (id === undefined || id === null) return pickTask();
    const task = requireTask(id);
    if (!tasks.ready().some((ready) => ready.id === task.id)) {
      throw new Refusal(409, 'This task is not ready.');
    }
    return task;
  }

  const routes = [
    {
      method: 'GET',
      path: /^\/api\/tasks$/,
      run: () => ({ tasks: tasks.all() }),
    },
    {
      method: 'POST',
      path: /^\/api\/tasks$/,
      run({ body }) {
        checkFields(body, TASK_FIELDS);
        return { id: accepted(tasks.add(body)).id };
      },
    },
    {
      method: 'PATCH',
      path: /^\/api\/tasks\/([^/]+)$/,
      run({ id, body }) {
        requireTask(id);
        checkFields(body, CHANGE_FIELDS);
        accepted(tasks.update(id, body));
        return { ok: true };
      },
    },
    {
      method: 'GET',
      path: /^\/api\/ready$/,
      run: () => ({ tasks: tasks.ready() }),
    },
    {
      method: 'POST',
      path: /^\/api\/dispatch$/,
      bodyOptional: true,
      run({ body }) {
        const task = chooseTask(body.task);
        const needed = task.needs
          .map((id) => tasks.get(id))
          .filter((need) => need?.status === 'done');
        const prompt = writePrompt({ task, ancestors: ancestorsOf(task), needed });
        const { id } = accepted(queue.add({ task: task.id, prompt }));
        return { id, task: task.id };
      },
    },
    {
      method: 'GET',
      path: /^\/api\/queue$/,
      run: () => ({ items: queue.poll() }),
    },
    {
      method: 'POST',
      path: /^\/api\/queue\/([^/]+)\/take$/,
      run({ id, body }) {
        const item = requireItem(id);
        const worker = requireWorker(body);
        const act = () => queue.take(id, worker);
        const result =
          item.status === 'waiting'
            ? follow({ item: id, itemStatus: 'taken', task: item.task, taskStatus: 'doing' }, act)
            : act();
        return { item: accepted(result).item };
      },
    },
    {
      method: 'POST',
      path: /^\/api\/queue\/([^/]+)\/report$/,
      run({ id, body }) {
        const item = requireItem(id);
        const worker = requireWorker(body);
        const { text, outcome, key } = body;
        const act = () => queue.report(id, worker, { text, outcome, key });
        // Only the first outcome moves the tree. Once an item is done, failed
        // or cancelled, later reports leave its task alone.
        const open = item.status === 'taken' || item.status === 'expired';
        const settles = outcome === 'done' || outcome === 'failed';
        const taskStatus = outcome === 'done' ? 'done' : 'todo';
        const result =
          open && settles
            ? follow({ item: id, itemStatus: outcome, task: item.task, taskStatus }, act)
            : act();
        accepted(result);
        return { ok: true };
      },
    },
    {
      method: 'POST',
      path: /^\/api\/queue\/([^/]+)\/cancel$/,
      bodyOptional: true,
      run({ id }) {
        const item = requireItem(id);
        const act = () => queue.cancel(id);
        // If the queue lets taken work be cancelled, nobody is doing it any more.
        const result =
          item.status === 'taken'
            ? follow({ item: id, itemStatus: 'cancelled', task: item.task, taskStatus: 'todo' }, act)
            : act();
        accepted(result);
        return { ok: true };
      },
    },
  ];

  return routes.map((route) =>
    route.method === 'GET'
      ? route
      : {
          ...route,
          run(request) {
            settle();
            return route.run(request);
          },
        },
  );
}

function findRoute(routes, method, path) {
  for (const route of routes) {
    if (route.method !== method) continue;
    const match = route.path.exec(path);
    if (!match) continue;
    if (match[1] === undefined) return { route };
    try {
      return { route, id: decodeURIComponent(match[1]) };
    } catch {
      break; // Broken percent-encoding cannot name anything.
    }
  }
  throw new Refusal(404, 'There is nothing at this path.');
}

/** Passes on a part's result, or turns its refusal into a 409. */
function accepted(result) {
  if (!result.ok) throw new Refusal(409, result.reason);
  return result;
}

/** Refuses unknown fields, so a misspelt one is not silently dropped. */
function checkFields(body, allowed) {
  const unknown = Object.keys(body).find((field) => !allowed.includes(field));
  if (unknown !== undefined) {
    throw new Refusal(409, `The field ${JSON.stringify(unknown)} cannot be set here.`);
  }
}

function requireWorker({ worker }) {
  if (typeof worker !== 'string' || worker.trim() === '') {
    throw new Refusal(409, 'A worker name is required.');
  }
  return worker;
}

function createAuthorizer(token) {
  const digest = (text) => createHash('sha256').update(text).digest();
  const expected = digest(token);
  return (header) => {
    const match = /^Bearer +(.+)$/i.exec(header ?? '');
    return match !== null && timingSafeEqual(digest(match[1]), expected);
  };
}

/**
 * Reads the whole body, keeping at most MAX_BODY of it. The rest of an
 * oversized body is read and thrown away, because hanging up on a client that
 * is still sending can cost it the 413.
 */
async function readBody(req) {
  let chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
    else chunks = [];
  }
  if (size > MAX_BODY) throw new Refusal(413, 'The body is over 1 MB.');
  return Buffer.concat(chunks);
}

function parseBody(bytes, optional = false) {
  if (bytes.length === 0 && optional) return {};
  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    body = null;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new Refusal(400, 'The body must be a JSON object.');
  }
  return body;
}

function sendJson(res, status, value) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

function send(res, status, type, text) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(text);
}
```

I haven't run this, since I had neither tools nor the other parts. These are the choices I made where the page was open:

- **Crash safety:** Taking or reporting changes both the queue and the tree. The server first notes the pending change in the store under `following`, then finishes it on restart if it was cut short. Without this, a crash between the two writes could leave a task stuck, because the retried report would count as a repeat. No other part should use that store name.
- **Failed reports:** `failed` only moves a task back to `todo` if it is still `doing`. A task someone has since dropped or finished stays as it is.
- **Cancelling taken work:** If the queue allows this, the task goes back to `todo`.
- **Expired items:** Expiry alone changes no task, because the page doesn't say what it should do. A person can set the task back with `PATCH`.
- **Dispatching a named task twice:** This is allowed if the task is ready, even if it already has an item waiting. The page only says such tasks are passed over when picking the best.
- **Request details:**
  - Unknown task fields get a 409, so typos aren't silently ignored.
  - A wrong method on a known path gets a 404.
  - `dispatch` and `cancel` accept an empty body.
- **`now` for the page:** `renderPage` receives a number in milliseconds, not a function.