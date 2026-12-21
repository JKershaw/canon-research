## Surface

This module is the live-stage wait. While any stage run on a ticket is queued or running, a recommendation sends no further stage and answers "wait", naming the newest live run. It supplies the test for a live run, the wait answer and the refusal body. All functions are pure and synchronous, and the module reads and writes nothing outside itself.

**Input shape: run fact.** Callers pass `allRuns`, one ticket's stage-run facts, ordered oldest first, or a non-array (such as `null`) when the run read failed. The fields read from each run are:
- `stage`: string, the stage kind
- `outcome`: string
- `id`: string, may be missing
- `dispatchedAt`: ISO timestamp string, may be missing
- `at`: ISO timestamp string, may be missing

**Wait shape.** `{ kind: string, id: string|null, dispatchedAt: string|null, outcome: string }`

**Exports**
- `QUEUED`: the string `'queued'`, the outcome of a run still in the queue.
- `RUNNING`: the string `'running'`, the outcome of a run that has been taken and has no terminal marker.
- `STAGE_IN_FLIGHT_CODE`: the string `'STAGE_IN_FLIGHT'`, the refusal code that recommend-and-dispatch sends with a 409. The caller sets the HTTP status.
- `isLiveRun(run) → boolean`: whether a run fact is queued or running.
- `newestLiveRun(allRuns, { parked = false } = {}) → run fact | null`: returns the newest live run itself, or `null`. The caller sets `parked` to true when the close-out run is held on the blind read.
- `liveWaitOf(allRuns, options = {}) → { wait, why } | null`: returns the wait (shape above) and a one-line explanation string, or `null` when nothing holds the ticket. It takes the same options as `newestLiveRun`.
- `liveWaitRefusal(wait, issueIdentifier) → { error, code, id, issueIdentifier, kind, dispatchedAt, outcome }`: builds the refusal body for a wait. `code` is `STAGE_IN_FLIGHT_CODE`, `issueIdentifier` is the argument, and `id`, `kind`, `dispatchedAt` and `outcome` are copied from the wait.

**Imports**
- `./records/words.js`: `CLOSE_OUT_STAGE`, the stage name of a close-out run, compared with a run's `stage`.

## Rules

- Only the outcomes `queued` and `running` are live. A run waiting on a person, ended, closed or aborted is not live.
- `isLiveRun` returns false for a null or undefined run and does not throw.
- Age never ends a run. However old a live run is, it holds the ticket until its outcome changes, so there is no timeout or staleness check.
- The newest live run is the last live one in list order. Dates are not compared and the list is not re-sorted.
- If `allRuns` is not an array, the answer is `null` (no wait), not an error. This is deliberate: a store failure must not stall every ticket.
- When `parked` is true, live runs whose stage is `CLOSE_OUT_STAGE` do not count, because close-out cannot finish until the blind read is sent. Any other live run, including an older one, still holds the ticket.
- This module does not filter by stage kind. The caller has already limited the list to stage runs.
- The bypass for forced or follow-up dispatches also belongs to the caller. There is no option for it here.
- In the wait, `kind` is the run's `stage`. `dispatchedAt` is the run's `dispatchedAt`, falling back to its `at`, then `null`. A missing `id` becomes `null`.
- `why` reads exactly: `{kind} is still {outcome} on this ticket (dispatched {when}), so code sends no stage beside it; the next step is chosen once it ends. If it is wedged, abort it.`
- `{when}` is the first 16 characters of the wait's `dispatchedAt` with the `T` replaced by a space, for example `2025-01-31 14:05`. There is no timezone conversion or label. With no date it is `at an unknown time`, so the text reads `(dispatched at an unknown time)`.
- The refusal's `error` reads exactly: `{issueIdentifier} already has a {kind} run {outcome} (dispatch {id}): no other stage is sent beside it. Adopt and watch that dispatch; the next step is chosen once it ends. If it is wedged, abort it, or send a step by hand with the "kind" override.`
- When the wait has no id, ` (dispatch {id})` is dropped from `error` along with its leading space, so the colon follows the outcome directly. The `id` field is still present, as `null`.
- Do not import anything from `lib/recent-runs.js`. That module imports the live-run predicate from here, so the import would create a cycle. This is why the outcome strings are defined in this module.
- Two calls racing within milliseconds can both see no live run and both pass. This is an accepted risk, so do not add locking or claiming here.
- The file carries the licence header `SPDX-License-Identifier: AGPL-3.0-or-later`.