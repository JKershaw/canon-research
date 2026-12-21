# Harbour on one page

Harbour keeps a tree of tasks, hands the next one to a coding agent, and shows what came back. It runs on one machine as one process, keeps everything in one folder, and never loses anything it has said yes to.

## Rules

### `parts`

Each part is one ES module for Node.js 22 or later, named after the part, such as `store.mjs`. All the parts sit in the same folder. A part imports only Node.js built-ins and the parts it relies on, and uses only what their surfaces promise. IDs are strings and times are in milliseconds. A function that can refuse returns `{ ok: false, reason }`, where `reason` is a short sentence a person can read. Otherwise it returns an object with `ok: true`.

### `store`

Keeps named values on disk. `openStore(dir)` returns `{ get(name), set(name, value) }`, and both are synchronous. `value` is anything JSON can hold. `get` returns the last value set under that name, even by an earlier process, or `null`. When `set` returns, the value is on disk. Names are lowercase words.

Requires `parts`.

### `store/whole`

If the process dies at any moment during `set`, the next `get` returns either the old value or the new one, complete.

### `store/damage`

If a stored file cannot be read as JSON, `get` throws an error that names the file, and leaves the file alone. It never treats damage as an empty store.

### `store/copies`

Changing a value that was passed in or handed out does not change what is stored.

### `tasks`

Holds the work to be done as a tree. `createTasks({ store, now })` picks up whatever the store already holds and returns these synchronous methods.

- `add({ title, description, parent, needs, priority })` returns `{ ok: true, id }`. Only `title` is required. `parent` is a task ID, `needs` an array of task IDs that must finish first, and `priority` runs from 1, urgent, to 4, low.
- `update(id, changes)` returns `{ ok: true }`. `changes` may hold any field of `add`, and `status`.
- `get(id)` returns a task or `null`, and `all()` returns every task, oldest first.
- `ready()` returns the tasks an agent could start now, best first.

A task is `{ id, title, description, parent, needs, priority, status, created }`. `status` is `"todo"`, `"doing"`, `"done"` or `"dropped"`. Absent values are `null` for `parent`, an empty string for `description` and an empty array for `needs`.

Requires `parts`, `store`.

### `tasks/ids`

IDs are `T-1`, `T-2` and so on, and are never reused.

### `tasks/defaults`

A new task is `todo` with priority 3.

### `tasks/startable`

A task is ready when it is `todo`, everything it needs is `done` or `dropped`, everything its ancestors need is too, and it has no children that are `todo` or `doing`.

### `tasks/order`

Ready tasks come most urgent first, then oldest first.

### `tasks/sense`

Refuse a blank title, a priority outside 1 to 4, an unknown status, a parent or need that does not exist, and any change that would make a task its own ancestor or have it wait on itself, directly or through others. A refused change alters nothing.

### `tasks/parents`

Refuse to finish a task as `done` while any of its children is `todo` or `doing`. Finishing the last child does not finish the parent.

### `queue`

Holds prompts until a worker takes them, and keeps what each worker reported. `createQueue({ store, now })` picks up whatever the store already holds and returns these synchronous methods.

- `add({ task, prompt })` returns `{ ok: true, id }`.
- `poll()` returns the waiting items, oldest first.
- `take(id, worker)` returns `{ ok: true, item }`. `worker` is a name.
- `report(id, worker, { text, outcome, key })` returns `{ ok: true, first }`. `outcome` is absent, `"done"` or `"failed"`. `key` is an optional string that makes a report safe to repeat, and `first` is `false` when the report was a repeat.
- `cancel(id)` returns `{ ok: true }`.
- `all()` returns every item, oldest first.

An item is `{ id, task, prompt, status, worker, messages, created }`. `status` is `"waiting"`, `"taken"`, `"done"`, `"failed"`, `"cancelled"` or `"expired"`. `messages` is an array of `{ text, at }`. An item can be taken once, ever.

Requires `parts`, `store`.

### `queue/expiry`

A waiting item expires 24 hours after it was added. It is still listed by `all`, as `expired`, and can no longer be taken.

### `queue/silence`

A taken item is never handed out again, however long its worker stays silent.

### `queue/late`

A finished item still accepts messages from its own worker. The first outcome stands.

### `queue/secrets`

Before storing a message, replace anything in it that looks like a credential, such as a GitHub token starting `ghp_`, with `[hidden]`.

### `queue/cancelling`

Only a waiting item can be cancelled.

### `queue/single`

Refuse a new item for a task that already has one waiting or taken.

### `queue/repeats`

A report with a `key` already used on that item changes nothing and succeeds, even when the first one finished the item.

### `prompts`

Writes what an agent is told. `writePrompt({ task, ancestors, needed })` returns a string of Markdown. `task` is a task, `ancestors` its parents from the top down, and `needed` the finished tasks it was waiting for. It depends on nothing else, so the same input always gives the same prompt.

Requires `parts`, `tasks`.

### `prompts/shape`

Start with `# ` and the task’s ID and title. Then the description if there is one. Then `## Part of` with one line for each ancestor, and `## Already done` with one line for each needed task that is `done`. Leave out a section that would be empty.

### `prompts/closing`

The last line is always `When you finish, say in one line what changed.`

### `prompts/quoted`

Task text is written by people and may contain anything. Put the description inside a block quote, every line of it, so that it cannot pass for part of the prompt.

### `page`

Shows a person where everything stands. `renderPage({ tasks, items, now })` returns a complete HTML document as a string. `tasks` and `items` are what the task list and queue return from `all()`. The page is plain, quiet and quick, in the spirit of a terminal, and works on a phone.

Requires `parts`, `tasks`, `queue`.

### `page/tree`

Show tasks as a tree with the characters `├─`, `└─` and `│`. Children follow their parent, oldest first.

### `page/marks`

Mark each task with its status: `○` todo, `◐` doing, `✓` done, `✕` dropped.

### `page/latest`

Beside a task, show the latest message from its most recent item. When that item failed, say so in words.

### `page/safe`

Nothing in a task or message can become markup or script.

### `page/still`

The page uses no script and loads nothing from anywhere. It refreshes itself every 10 seconds. With no tasks it says how to add one.

### `server`

Joins the parts and serves them over HTTP on this machine. `start({ dir, port, token, now })` returns a promise of `{ url, close() }`. `url` looks like `http://127.0.0.1:4000`, `dir` is where the store lives, port `0` picks a free one, `now` defaults to the clock, and `close` returns a promise.

Every request to a path under `/api/` carries `Authorization: Bearer TOKEN`. Bodies and answers are JSON.

| Request | Answer |
| --- | --- |
| `GET /` | The page |
| `GET /api/tasks` | `{ tasks }`, all of them |
| `POST /api/tasks` | Adds a task. `{ id }` |
| `PATCH /api/tasks/ID` | Changes a task. `{ ok: true }` |
| `GET /api/ready` | `{ tasks }`, best first |
| `POST /api/dispatch` with `{ task }` | Writes the task’s prompt and queues it. Without `task`, picks the best ready one. `{ id, task }` |
| `GET /api/queue` | `{ items }`, those waiting |
| `POST /api/queue/ID/take` with `{ worker }` | `{ item }` |
| `POST /api/queue/ID/report` with `{ worker, text, outcome, key }` | `{ ok: true }` |
| `POST /api/queue/ID/cancel` | `{ ok: true }` |

Success is 200. A refusal is 409 with `{ error }`, an unknown ID or path 404, a missing or wrong token 401, and a body that is not a JSON object 400.

Requires `parts`, `store`, `tasks`, `queue`, `prompts`, `page`.

### `server/follow`

The tree follows the work. When an item is taken its task becomes `doing`. When a worker first reports `done` the task becomes `done`, and `failed` puts it back to `todo`. A repeated or later report changes no task.

### `server/only-ready`

Dispatching a task that is not ready is refused, and so is dispatching when nothing is ready. A task that already has an item waiting is passed over when picking the best.

### `server/local`

Listen on `127.0.0.1` only. The page needs no token, because only this machine can reach it. Refuse any request whose `Host` is not `127.0.0.1` or `localhost`, with 403.

### `server/limits`

Refuse a body over 1 MB with 413. An unexpected failure answers 500 without saying what went wrong inside, and the server keeps running.

### `worker`

Takes prompts and does them. `work({ url, token, name, run, once, pause })` returns a promise. `run(prompt)` returns a promise of `{ ok, text }`. With `once` it handles the items waiting now and returns how many it did. Otherwise it keeps polling every `pause` milliseconds, 5000 by default, until the process ends.

As a command, `node worker.mjs [--once] URL NAME COMMAND [ARGS...]` reads the token from `HARBOUR_TOKEN`, runs the command for each prompt with the prompt on standard input, and reports what it printed.

Requires `parts`, `server`.

### `worker/one-at-a-time`

Work through items one at a time, oldest first.

### `worker/outcome`

`ok` is reported as `done`, anything else as `failed`. A command succeeds when it exits with 0. If `run` throws, report `failed` with the error’s message. Report at most the last 2,000 characters.

### `worker/delivery`

If a report cannot be delivered, or the server answers 5xx, try again up to 5 times, half a second apart, with the same `key`. Never run a prompt twice.

### `worker/lost-race`

If someone else took the item first, move on without complaint.
