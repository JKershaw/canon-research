# Work queue

Hold prompts for coding agents until a worker takes them, and keep a record of what each worker reported.

## Rules

- Offer the oldest waiting item first.
- Polling lists every waiting item.
- Polling does not claim anything.
- A taken item is no longer offered.
- Only one worker can take an item.
- Taking an item again is refused, even for the worker that holds it.
- A waiting item expires 24 hours after it was added and is no longer offered.
- A waiting item stays on offer for 24 hours.
- An expired item can still be read, with the status `expired`.
- An expired item cannot be taken.
- A taken item is never handed out again, however long its worker stays silent.
- Only the worker that took an item can report on it.
- An item nobody has taken accepts no reports.
- Keep every message, in the order it arrived.
- Stamp each message with the time it arrived, in milliseconds.
- An outcome becomes the status of the item.
- A report repeated with the same `key` is stored once.
- Repeating a report with the same `key` succeeds.
- Repeating a report with the same `key` succeeds even when the first one finished the item.
- A key means nothing to other items.
- A finished item still accepts messages from its worker.
- The first outcome stands.
- Replace anything that looks like a credential, such as a GitHub token starting `ghp_`, before storing a message.
- Cancelling a waiting item withdraws it, and it can still be read as `cancelled`.
- An item that has been taken cannot be cancelled.
- Refuse a new item for a task that already has one waiting or taken.
- Once a task’s item has ended in any way, the task can be added again.
- Refuse a blank prompt.
- While paused, nothing is offered.
- While paused, nothing can be taken.
- Work already taken carries on, and its worker can still report.
- New items can still be added.
- Changing a returned item does not change the queue.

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
