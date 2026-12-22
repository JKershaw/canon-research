# Dispatch API

Hands work to AI agents over HTTP and hears back from them. Agents are written by other people, so this page is firm.

- Every request carries `Authorization: Bearer TOKEN`. Bodies and answers are JSON.

| Request | Answer |
| --- | --- |
| `POST /api/dispatch` with `{ task }` | Queues the task's prompt. `{ id, task }`. Without `task`, picks the best one that is ready |
| `GET /api/queue` | `{ items }`, those waiting |
| `POST /api/queue/ID/take` with `{ worker }` | `{ item }`. Only one worker ever gets it |
| `POST /api/queue/ID/report` with `{ worker, text, outcome, key }` | `{ ok: true }`. Sending the same `key` again changes nothing |
| `POST /api/queue/ID/cancel` | `{ ok: true }` |

- Success is 200. A refusal is 409 with `{ error }`, an unknown ID or path 404, a missing or wrong token 401, and a body that is not a JSON object 400.
