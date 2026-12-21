# Work queue

Hold prompts for coding agents until a worker takes them, and keep a record of what each worker reported.

## Rules

- A waiting item expires 24 hours after it was added and is no longer offered.
- An expired item can still be read, with the status `expired`.
- An expired item cannot be taken.
- A taken item is never handed out again, however long its worker stays silent.
- A finished item still accepts messages from its worker.
- Replace anything that looks like a credential, such as a GitHub token starting `ghp_`, before storing a message.
- An item that has been taken cannot be cancelled.
- Refuse a new item for a task that already has one waiting or taken.

## Interface

`export function createQueue({ now })` returns a queue held in memory. `now()` gives the current time in milliseconds. Every method is synchronous. Methods that can refuse return `{ ok: false, reason }` with a short string instead of throwing.

- `add({ task, prompt })` returns `{ ok: true, id }`. `task` and `prompt` are strings.
- `poll()` returns an array of items.
- `take(id, worker)` returns `{ ok: true, item }`. `worker` is a string naming the caller.
- `report(id, worker, { text, outcome, key })` returns `{ ok: true }`. `outcome` is absent, `"done"` or `"failed"`. `key` is an optional string.
- `cancel(id)` returns `{ ok: true }`.
- `pause()` and `resume()` return `{ ok: true }`.
- `get(id)` returns an item, or `null`.

An item is `{ id, task, prompt, status, worker, messages }`. `status` is `"waiting"`, `"taken"`, `"done"`, `"failed"`, `"cancelled"` or `"expired"`. `messages` is an array of `{ text, at }`.
