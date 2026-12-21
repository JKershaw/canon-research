## Surface

This module holds the ordered list of "code routes": the cases where code settles a ticket's next step itself, without a model routing call. `lib/openrouter.js` (`codeRouteOf`) walks the list in order, and the first route that returns a non-null answer decides.

**Export: `CODE_ROUTES`**

A frozen array of five frozen entries, each `{ name, emits, route }`:

- `name` (string): the route's identity in docs and tests.
- `emits` (frozen, non-empty array of strings): every `codeRoute` value the entry can put on a prompt trace.
- `route(issue, context)`: synchronous. Returns `null` when the route stands aside, otherwise `{ action, codeRoute, why }`. The live-wait entry also returns `wait`.
  - `action`: the step to send, or `null` when nothing is to be sent.
  - `codeRoute`: the trace value.
  - `why`: the reason text from the delegated module.

`issue` is the ticket and is passed through untouched. The module itself reads these fields of `context`:

- `allRuns`: the ticket's runs.
- `trail`: the records trail, or null when it was not read.
- `planReviewLoop`: the plan-review loop facts taken from records, or null/absent when not read.

The re-review, blind-read and look-first helpers receive the whole `context` and may read more of it.

The entries, in order:

| # | `name` | `emits` | Meaning |
|---|---|---|---|
| 1 | `'live-wait'` | `['live-wait']` | A stage run on the ticket is queued or running, so nothing is sent and no model is asked. The answer is wait. |
| 2 | `'review-bound'` | `['blocked']` | The plan-review loop bound or ceiling stopped the ticket for a person. |
| 3 | `'re-review'` | `['re-review']` | An approving code review's landing PR has moved since it was judged (close-out's own commits included), so `review` is sent to judge the new head before a blind read or the merge. |
| 4 | `BLIND_READ_KIND` | `[BLIND_READ_KIND, 'blocked']` | `blind-read`: an approving review has no blind read on record, so one is sent. `blocked`: two blind reads have ended since the last read on record (or since the ticket's first run) and left none on record. |
| 5 | `'look-first'` | `['look-first']` | A fresh unsized leaf ticket is sent its next look-first step (`survey-task`, `survey-place`, then `scoping`) with no model call. |

**Imports from the project**

- `./run-live-wait.js`: `liveWaitOf(allRuns, { parked })`. Returns a falsy value, or an object whose `wait` and `why` are used.
- `./run-closeout-state.js`: `closeOutDecision({ trail, openFindings })`. Only `waitsOn` of its result is used.
- `./close-out-findings.js`: `findingsNotRead(reason)`. Builds the "findings were not read" value passed as `openFindings`.
- `./recommendation-facts.js`: `reviewLoopStep(issue, planReviewLoop)`. Returns a falsy value or `{ step, codeRoute, why }`.
- `./recommendation-re-review.js`: `reReviewStep(issue, context)`. Same return shape.
- `./recommendation-blind-read.js`: `blindReadStep(issue, context)`. Same return shape.
- `./recommendation-look-first.js`: `lookFirstStep(issue, context)`. Returns a falsy value or an object whose `step` and `why` are used.
- `./prompts/blind-read-words.js`: `BLIND_READ_KIND`, the blind-read stage kind string (`blind-read`).

The module does no I/O of its own: no files, collections, environment variables or requests.

## Rules

- The order of the entries is a contract and must be exactly the order in the table.
- The live-stage wait must stay first, because callers using `skipLiveWait` (recommend-and-dispatch's `force` or `followUpTo`) drop the first entry only. `tests/unit/lin-4465-code-routes.test.js` pins this.
- Entries only delegate. The rules and reasons belong to the imported modules, and no entry reads a model's verdict.
- Document the meaning of each `emits` value beside it in this file, because this list is where those values are defined. A test refuses an entry with no `emits`.
- `blocked` is deliberately emitted by two entries for different causes. The trace's `why` tells them apart.
- Stored traces may carry the legacy value `look-first-wait`. No entry emits it, and it must not be listed.
- The fourth entry's name and its first `emits` value come from the imported `BLIND_READ_KIND`, not a separately typed string.
- Live-wait returns `action: null` and `codeRoute: 'live-wait'`, with `wait` and `why` taken from `liveWaitOf`.
- Live-wait passes `parked: true` only when a trail is present and `closeOutDecision` for that trail reports `waitsOn` equal to `BLIND_READ_KIND`. This is because a close-out parked on the blind read is not waited on.
- When the trail is missing or null, `parked` is `false`, so the wait holds, and `closeOutDecision` is not consulted.
- For that check, `openFindings` is `findingsNotRead('the live wait reads no findings')`, with exactly that text.
- Review-bound passes `null` to `reviewLoopStep` when `context.planReviewLoop` is absent. Null means "not read", and the bound then stands aside.
- Review-bound, re-review and blind-read take `action` from the helper's `step` and pass its `codeRoute` and `why` through unchanged.
- Look-first always reports `codeRoute: 'look-first'` itself, whatever the helper returns. It takes only `step` (as `action`) and `why` from the helper.
- Only the live-wait answer has a `wait` key.