## Surface

This module decides whether code should send a blind read of the pull requests between an approving code review and close-out. It gives the route for a ticket, or says it stands aside. It is advice only: it holds no merge itself.

**Exports**

- `BLIND_READ_ATTEMPT_BOUND`: the number `2`. This is how many blind-read runs may end without a read naming the landing before a person is asked instead.
- `blindReadStep(issue, context = {})`: synchronous. Returns the route for the ticket, or `null` when it stands aside.
  - `issue`: the ticket. Only `issue.state.type` is read, and the issue, its state or the type may be missing.
  - `context.trail`: the ticket's records trail object, or `null`/absent when it was not read. The module reads these fields directly:
    - `trail.landing`: array of PR names in the current landing.
    - `trail.review.blindRead`: the latest blind read on record, which may be absent. Its `at` is a timestamp.
  - `context.allRuns`: the full, unsliced array of run facts, or `null`/absent when unknown. The fields read here are `stage`, `dispatchedAt` and `at`. Each run is also passed whole to `isLiveRun`.
  - Returns `{ step, codeRoute, why }` or `null`. `step` and `codeRoute` always hold the same value, either `'blind-read'` or `'blocked'`. `why` is a sentence for people to read.

**Outside itself**

It reads and writes no files, collections, environment variables or requests. Everything arrives through the arguments.

**Imports from the project**

- `./run-closeout-state.js`: `closeOutDecision({ trail, ticketState, openFindings })`. Pass the trail, the issue's state type (or `null`), and the value from `findingsNotRead`. Only the boolean `routesRead` is used from the result. True means close-out is waiting on a blind read that should be sent now.
- `./close-out-findings.js`: `findingsNotRead(reason)`. Builds the "findings were not read" value passed as `openFindings`. Call it with the text `the blind-read route reads no findings`.
- `./run-live-wait.js`: `isLiveRun(run)`. True while a run has not ended.
- `./utils/time.js`: `toEpochMs(value)`. Converts a timestamp to epoch milliseconds, giving null or undefined when it cannot.
- `./prompts/blind-read-words.js`: `BLIND_READ_KIND`, the string `'blind-read'`. Used as the run stage to match and as the route value.

## Rules

- The file opens with the licence line `SPDX-License-Identifier: AGPL-3.0-or-later` in a comment.
- With no trail, return `null`. There is no fallback to reading comments or any other source.
- `routesRead` alone decides whether the route applies. When it is not true, return `null`. Do not add separate checks for approval, landing, ticket state, later work or an earlier close-out, because `closeOutDecision` already covers them.
- What a read said is never considered, only whether one is on record. A `worse` verdict does not hold the merge.
- The attempt bound is checked only after `routesRead` is true, and only when `allRuns` is an array. When the runs are unknown, still send the read; a possible duplicate read is accepted.
- A run counts towards the bound when its stage is `blind-read`, it is not live, and it was dispatched strictly after the starting point. Every ended outcome counts, including done, failed, aborted, skipped, closed and waiting on a person.
- The starting point is the `at` of the latest blind read on record, even if that read does not name the current landing. It is not the latest review, so a re-review does not restart the count.
- When no blind read is on record, or its time cannot be parsed, count from the ticket's first run.
- A run's time is `dispatchedAt`, or `at` when `dispatchedAt` is null or missing. A run with no usable time never counts, even when counting from the first run.
- Null entries in `allRuns` are ignored.
- When the count is 2 or more, return `blocked`. Otherwise return `blind-read`. A blind-read run that is still live does not count and does not make this module stand aside.
- In both messages below, `<landing>` is the landing's PR names joined with `, `, and `<bound>` is the value of `BLIND_READ_ATTEMPT_BOUND`.
- The `why` for `blocked` is exactly: `blind reads ended without a verdict: <bound> blind-read runs ended since the last blind read on record (or the ticket's first run), and no read naming <landing> is on record. A person decides whether to send another or close out without one.` The number shown is the bound, not the actual count.
- The `why` for `blind-read` is exactly: `the latest code review approved, and no blind read on record names <landing>; close-out merges only after one does, so code sends the read first.`