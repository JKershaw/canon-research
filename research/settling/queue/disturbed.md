# Work queue

Hold prompts for coding agents until a worker takes them, and keep a record of what each worker reported.

## Rules

- A waiting item expires 24 hours after it was added. It can still be read, but not taken.
- Only waiting items expire. A taken item stays with its worker, however quiet they go.
- A task has at most one item waiting or taken. Adding another is refused.
- Taking an item that somebody holds is refused, even for the worker who holds it.
- A taken item cannot be cancelled.
- A worker can hand back an item it has taken, and the item waits again.
- A finished item still accepts messages from its worker, but the first outcome stands.
- A blank prompt is refused.

Left open on purpose: reports without any text, a key used again with different content, and cancelling an item that has expired.

## Interface

`export function createQueue({ now })` returns a queue held in memory. `now()` gives the current time in milliseconds. Every method is synchronous. Methods that can refuse return `{ ok: false, reason }` with a short string instead of throwing.

- `add({ task, prompt })` returns `{ ok: true, id }`. `task` and `prompt` are strings.
- `poll()` returns an array of items.
- `take(id, worker)` returns `{ ok: true, item }`. `worker` is a string naming the caller.
- `report(id, worker, { text, outcome, key })` returns `{ ok: true }`. `outcome` is absent, `"done"` or `"failed"`. `key` is an optional string.
- `release(id, worker)` returns `{ ok: true }`.
- `cancel(id)` returns `{ ok: true }`.
- `pause()` and `resume()` return `{ ok: true }`.
- `get(id)` returns an item, or `null`.

An item is `{ id, task, prompt, status, worker, messages }`. `status` is `"waiting"`, `"taken"`, `"done"`, `"failed"`, `"cancelled"` or `"expired"`. `messages` is an array of `{ text, at }`.
