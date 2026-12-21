## Surface

This module is the single mapping from a tagged refusal error, thrown by the dispatch factory's `createDispatchItem`, to the HTTP reply it should produce. The proxy routes (`routes/proxy.js`) and the session `/dispatch` route (`routes/dispatch.js`) both use it, and each does its own logging, keepalive and response writing.

**Export**

`mapDispatchRefusal(err)` is a named, synchronous export. It takes any caught value and returns `null` if the value carries no recognised refusal tag. Otherwise it returns:

- `status`: number, the HTTP status.
- `message`: string, the human-readable error text.
- `body`: object, the extra JSON fields the caller merges into its error response.
- `retryAfter`: the value for a `Retry-After` header, or `null` when no header is owed.
- `note`: string, the audit-log note, written only by entrances that audit.

**Input tags**

A refusal is an `Error` with one of these properties holding a refusal object. The fields listed are those this module reads.

| Tag | Fields read |
|---|---|
| `judgingRunNotFresh` | `kind` |
| `runStopped` | `id` |
| `duplicateDispatch` | `id`, `retryAfter` |
| `runLimit` | `code`, `error`, `freeTier`, `retryAfter` |
| `closeOutRefusal` | `reportsTo` (optional) |
| `budgetExhausted` | `bound` (for example `tasks`), `reportsTo` (optional) |

**Imports**

- From `./dispatch-factory.js`: the string constants `DUPLICATE_DISPATCH_CODE`, `RUN_STOPPED_CODE`, `JUDGING_RUN_NOT_FRESH_CODE`, `BUDGET_EXHAUSTED_CODE` and `CLOSE_OUT_IS_THE_PERSONS_CODE`. Each is used only as the first word of a `note`.
- From `./plan-allowance.js`: `runLimitStatus(code)`, called with the run-limit refusal's `code`. It returns the HTTP status, 429 or 503.

The module reads and writes nothing else outside itself.

## Rules

- The mapping for each tag is as follows. `CODE` stands for the value of the named constant, and note parts are separated by single spaces.

| Tag | `status` | `retryAfter` | `note` |
|---|---|---|---|
| `judgingRunNotFresh` | 400 | `null` | `JUDGING_RUN_NOT_FRESH_CODE`, then `kind` |
| `runStopped` | 409 | `null` | `RUN_STOPPED_CODE`, then `id` |
| `duplicateDispatch` | 409 | the refusal's `retryAfter` | `DUPLICATE_DISPATCH_CODE`, then `id` |
| `runLimit` | from `runLimitStatus` | see below | the refusal's own `code`, alone |
| `closeOutRefusal` | 409 | `null` | `CLOSE_OUT_IS_THE_PERSONS_CODE`, then `reportsTo` |
| `budgetExhausted` | 409 | `null` | `BUDGET_EXHAUSTED_CODE`, then `bound`, then `reportsTo` |

- If an error carries more than one tag, the first in the table's order wins.
- A tag counts only if its value is truthy.
- For every tag except `runLimit`, `message` is the error's own `message` and `body` is the refusal object itself, complete and unaltered.
- For `runLimit`, `message` is the refusal's `error` field, not the error's `message`.
- For `runLimit`, `body` contains exactly `code`, `freeTier` and `retryAfter` from the refusal. The `error` text and any other fields are left out.
- For `runLimit`, the top-level `retryAfter` is the refusal's value only when the status is 429, and `null` otherwise. `body.retryAfter` still carries the refusal's value on a 503.
- When `reportsTo` is missing or empty, the note ends with the literal word `null`, for example the budget code followed by ` tasks null`.
- Falsy input returns `null` and does not throw.
- Grant refusals are deliberately not recognised here and return `null` like any other untagged error. `codedGrantRefusalResponse` handles them elsewhere.
- The run-limit status must come from `runLimitStatus`, with no copy of the code-to-status mapping kept here.