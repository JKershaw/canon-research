# Dispatch API

Hands work to AI agents over HTTP and hears back from them. Other people write the agents, so a builder has to follow this page exactly. All of this is firm.

- Every request carries `Authorization: Bearer TOKEN`. Bodies and answers are JSON.

| Request | Answer |
| --- | --- |
| `POST /api/dispatch` with `{ task }` | Queues the task's prompt. `{ id, task }`. Without `task`, picks the best one that is ready |
| `GET /api/queue` | `{ items }`, those waiting, oldest first |
| `GET /api/queue/ID` | `{ item }`, with its `status` and every message in `messages` |
| `POST /api/queue/ID/take` with `{ worker }` | `{ item }`. Only one worker ever gets it, and asking twice is refused |
| `POST /api/queue/ID/report` with `{ worker, text, outcome, key }` | `{ ok: true }`. Sending the same `key` again changes nothing |
| `POST /api/queue/ID/cancel` | `{ ok: true }` |

- Success is 200. A refusal is 409 with `{ error }`, an unknown ID or path 404, a missing or wrong token 401, and a body that is not a JSON object or lacks something it needs 400.
- The best one is the most important task that is ready. A task is ready when everything it comes after is done and it has never been dispatched. One that failed or was cancelled waits until somebody asks for it by name.
- A task that has ended can be dispatched again by name. Naming a task never lets it go before the ones it comes after.
- A worker can report as often as it likes. A report without an `outcome` is progress. The `outcome` is `done` or `failed`, and the first one stands. `key` is optional too.
- Only the worker who took an item can report on it.
- Work that somebody has started can be cancelled. The worker's later reports are still kept, but the item stays cancelled.
- A list of tasks that cannot be read is a refusal.

Left open on purpose: how long a report may be, how forgiving to be about small slips in the list of tasks, and what cancelling twice answers.
