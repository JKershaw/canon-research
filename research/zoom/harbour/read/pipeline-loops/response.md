## Surface

This module joins dispatch rows (the live queue plus the history archive) with agent-status entries into "Loop" records, one per dispatch attempt. It then groups Loops into "runs": an autopilot orchestrator with its workers, a follow-up thread, or a standalone dispatch. It is an ES module, and everything except the store-reading functions is pure.

### Exports

- `isDecisionAnswerEntry`, `isDecisionLifecycleStampEntry`: re-exports of the same function objects from `./digest-feedback.js`.
- `firstRaisedAt(feedback, decisionId) → string|null`: the timestamp of the first feedback entry with `kind === 'decision'` whose parsed message has that `decision_id`.
- `_matchAgentStatusToLoop(loop, entries, nowDate) → entry|null`: picks the agent-status entry that decorates a loop. It reads `loop.loopId`, `loop._dispatchedAtDate` and `loop._upperDate` (the last two are Dates).
- `buildRuns(loops = [], { issueGraph = null, now = new Date() } = {}) → Run[]`: pure grouping of Loops into runs, most recent first.
- `runIdByLoop(loops = [], { now = new Date() } = {}) → Map<string, string>`: maps `` `${workspaceUrlKey}::${loopId}` `` to the run id that `buildRuns` gives the loop. Loops may come from several workspaces.
- `deriveIssueGraph(issues) → { parentOf: { [identifier]: parentIdentifier|null } }`: takes issues shaped `{ id, identifier, parent: { id } }`.
- `async redigestHistoryRows(ids, dispatchStore, opts)`: returns `dispatchStore.redigestHistoryRows(ids, opts)` unchanged. `opts` is `{ persist?: boolean }`, and the result is a `Map<id, { feedbackVersion, feedbackDigest }>`.
- `async getLoopsForIssue(urlKey, issueIdentifier, deps = {}) → Loop[]`: loops of one issue, never lean. `deps` is `{ dispatchStore, agentStatusStore, horizon, noPrompt = false, steps = false }`.
- `async getLoopsForIssues(urlKey, issueIdentifiers, deps = {}) → Loop[]`: loops of a set of issues, always lean, in one batched read per store. `deps` is `{ dispatchStore, agentStatusStore, steps = false }`.
- `async getLoopsForWorkspace(urlKey, deps = {}) → Loop[]`: all loops of a workspace. `deps` is `{ dispatchStore, agentStatusStore, lean = false, steps = false }`.
- `async getRunsForWorkspace(urlKey, deps = {}) → Run[]`: all runs of a workspace, always with step views. `deps` is `{ dispatchStore, agentStatusStore, issueGraph = null, lean = false }`.
- `async getRunsForIssues(urlKey, deps = {}, issueIdentifiers = [], { lean = false, extraItems = [] } = {}) → Run[]`: runs built from a subset of issues, always with step views and with no issue graph. `extraItems` are rows no per-issue query can reach (general autopilot anchors), each with a `status`.
- `__internal`: an object for tests and one internal consumer, holding:
  - `_stepEndedAt(loop) → time|null`: when the loop's step ended.
  - `_deriveStage(agentAction, promptName)`: the first truthy of the two, else `'unknown'`.
  - `_matchAgentStatusToLoop`, `buildRuns`: as above.
  - `_buildLoops({ liveItems = [], historyItems = [], agentStatusEntries = [], now = new Date(), lean = false, horizon } = {}) → Loop[]`: the pure Loop builder.
  - `_hierarchyHelpers(issueGraph) → { descendantsOf(id), ancestorsOf(id) }`: each returns `string[]`, excluding `id` itself.
  - `_runWindow(autopilotLoop, now) → { start: Date|null, end: Date }`.
  - `_assembleRun(runId, anchorLoop, loops) → Run`.
  - `_fetchWorkspaceData(urlKey, { dispatchStore, agentStatusStore }, { issueIdentifier, lean = false, noPrompt = false, horizon, steps = false } = {}) → Promise<{ live, history, agentStatus, timing }>`. `timing` is `{ liveMs, historyMs, statusMs, liveRows, historyRows, statusRows, leanRead }`.
  - `_findLastDecision`, `correlateDecisionCase`: passed through from `./digest-feedback.js`.
  - `LOOKBACK_MS`: equal to `READ_HORIZON_MS`.

### Loop record

Keys in this order, which is part of the contract. "or null" means any falsy source value becomes null.

- `loopId`: the row `id`.
- `issueIdentifier`, `issueId`, `issueTitle`, `issueUrl`: or null.
- `issueSource`: key present only when the row's value is non-null.
- `iteration`: 1-based position within the issue.
- `kind`, `reportsTo`, `runId`, `followUpTo`: or null.
- `maxTasks`: null only when null or undefined.
- `promptName`: or null.
- `promptText`: the row's `prompt` or null. The key is absent when lean.
- `dispatchedAt`: as stored, or null.
- `takenAt`, `resolvedAt`: both the row's `resolvedAt` for history rows, null for live rows.
- `dispatchedBy`, `target`, `repo`: or null.
- `machine`: the row's `takenByTokenLabel`. Key present only when truthy.
- `feedback`: the row's own array when non-lean, otherwise a fresh `[]`.
- `ownEnd`: `{ status, at }` from the terminal fact (`at` is its entry's timestamp or null), or null.
- `wakeMarker`, `waitingMessage`, `wakeAt`: from the wake fact's `marker`, `waitingMessage` and `at`, or null.
- `decision`, `decisionCase`, `withdrawal`, `withdrawalReversed`: from the facts.
- `source`: `'live'` or `'history'`.
- `historyStatus`: the row `status` for history rows, else null.
- `bookkeeping`: or null.
- `agentAction`, `agentStatus`, `agentSummary`, `agentTimestamp`, `agentTokenId`, `agentTokenLabel`: from the matched entry's `action`, `status`, `summary`, `timestamp`, `tokenId`, `tokenLabel`, or null.
- `stage`: `agentAction`, else `promptName`, else `'unknown'`.
- `telemetry`: from the facts.
- `toolPeak`: the digest's `telemetry.toolPeak` for a lean row with a digest, otherwise null.
- `lineageId`, `lineageMetrics`, `lineageLastActivityMs`: the step the loop belongs to, the merged metrics of that step, and the latest metric time in epoch ms or null.
- Only when the row has a defined `stepState`:
  - `stepState`
  - `storedStepState` (falls back to `stepState`)
  - `stepWords`
  - `stepStatus` (row `outcome`, else row `stepStatus`)
  - `stepCompletedAt` (ISO string or null)
  - `runState`
  - `stepLastActivityAt` (ISO string or null)

### Run record

`{ runId, seedIssue, tasksTouched, loops, dispatchedAt, completedAt, telemetry, taskPosition }`, where `taskPosition` is `{ count, maxTasks }` or null. `loops` holds the same Loop objects that were passed in, never copies, because callers write through them.

### Imports from the project

- `./session-telemetry.js`:
  - `buildSessionTelemetry({ dispatchedAt, completedAt, loops })` produces a run's `telemetry`.
  - `parseHeartbeats(entries)` turns feedback entries into metrics that carry `timestamp`.
  - `parseDecision(message)` returns an object with `decision_id`, or nothing.
- `./digest-feedback.js`:
  - `isDecisionAnswerEntry`, `isDecisionLifecycleStampEntry`, `_findLastDecision` and `correlateDecisionCase` are only re-exposed.
  - `deriveLoopFacingFacts(feedback, dispatchedAt)` returns `{ terminal: { status, entry }|null, wake: { marker, waitingMessage, at }|null, decision, decisionCase, withdrawal, withdrawalReversed, telemetry }`.
- `./read-horizon.js`: `READ_HORIZON_MS` (the 30-day window) and `TASK_LIFE_HORIZON` (the value `'all'`, compared with `horizon`).
- `./dispatch-targets.js`: `isSessionTarget(target)`, true for cli/web targets.
- `./utils/time.js`: `toEpochMs(value)`, which gives epoch ms from an ISO string or Date, or null when unparseable.
- `./step-state.js`:
  - `isEndedState(state)`.
  - `membership(row, lookupRowById)` returns the row's step id, or null.
  - `stepViewOfLoop(loop)` returns `{ state, completedAt }`, using the loop's step view or a single-delivery fallback.
  - `STEP_STATE_WORDS.queued`.

### Outside reads

- `dispatchStore.listItems(urlKey, opts)` returns an array of live rows. `dispatchStore.listHistory(urlKey, opts)` returns `{ items }`. Both are lean by default: no `prompt` or `feedback`, but with a `feedbackDigest`.
- `dispatchStore.listItemsWithPrompt` and `dispatchStore.listHistoryWithBodies` have the same signatures and return whole documents.
- `dispatchStore.stepViewOfId(urlKey, id)` returns `{ stepState, storedState, stepWords, status, completedAt, runState, lastActivityAt }` or nothing.
- `dispatchStore.redigestHistoryRows(ids, opts)`.
- `agentStatusStore.listStatus(urlKey, opts)` returns `{ items }`, each `{ id, taskIdentifier, dispatchId, timestamp, action, status, summary, tokenId, tokenLabel }`.
- Environment variable `OBSERVATION_FEED_TIMING`.
- `console.warn` and `console.log`.

## Rules

### Store reads

- A falsy `urlKey` returns `[]` before the stores are checked. So does a missing issue identifier in `getLoopsForIssue`, or an empty identifier list in `getLoopsForIssues`.
- Otherwise a missing store throws `Error` with `pipeline-loops: dispatchStore and agentStatusStore must be injected`. `getRunsForIssues` makes this check before it returns `[]` for having neither identifiers nor extra items.
- Identifier lists are de-duplicated and falsy values dropped.
- The live, history and status reads run in parallel, each timed individually.
- Non-lean reads use `listItemsWithPrompt` and `listHistoryWithBodies` when the store has them, and otherwise fall back to `listItems` and `listHistory`. Lean reads always use the plain ones.
- Live read options are `{ issueIdentifier }`, or `undefined` when unscoped. The live queue is never time-windowed.
- History options contain only the keys that apply: `issueIdentifier`, `since`, `projection: { prompt: 0 }` (when `noPrompt` and not lean), and `withLineage: true` (when `steps`).
- Status options contain only the keys that apply: `taskIdentifier` (the issue identifier) and `since`.
- `since` is a Date of now minus `LOOKBACK_MS`, and is omitted when `horizon` is `'all'`.
- `getLoopsForIssues` passes the whole identifier array as `issueIdentifier` and `taskIdentifier` in a single read.
- Never cap the number of rows read. A cap truncates reconstruction and was removed on purpose.
- A non-array live result, or a history or status result without an `items` array, counts as empty.
- On a `steps` read, every live row gets `stepState`, `storedStepState` and `stepStatus` of `'queued'`, `stepWords` of `STEP_STATE_WORDS.queued`, and null `stepCompletedAt`, `runState` and `stepLastActivityAt`.

### `getRunsForIssues`

- Each issue is fetched separately with its full row set. Rows are then unioned by id within live, within history and within status, with the last write winning, and Loops are built once from the union.
- Extra items without an `id` are ignored. Status `'queued'` puts an extra item in the live set, and anything else puts it in history. An extra item overrides a fetched row with the same id in that set.
- For each extra item without an `issueIdentifier`, also read `listStatus(urlKey, { dispatchId: item.id, since })`.
- A queued extra item gets the queued step view above. Any other takes `stepViewOfId`, mapped as `stepState`, `storedState` (else `stepState`) → `storedStepState`, `stepWords`, `status` → `stepStatus`, `completedAt` → `stepCompletedAt`, `runState`, `lastActivityAt` → `stepLastActivityAt`. If the method or the view is missing, the item is used unchanged.

### Admitting rows

- Checks apply in the order below, and are the same for live and history rows.
- A row that is null or has no `id` is dropped with a warning.
- A row without `issueIdentifier` is dropped with a warning, with two exceptions. Kind `wake` is dropped silently, and kind `autopilot` is kept as a Loop with a null identifier.
- Both warnings are `console.warn('pipeline-loops: skipping malformed <live|history> item', id)`. Each distinct combination of source, reason and id warns only once per process, because repeated warnings on this polled path once saturated log ingestion.
- A row with an unparseable `dispatchedAt` is dropped with `console.warn('pipeline-loops: skipping <live|history> item with invalid dispatchedAt', id)`, on every call.
- A row dispatched before `now` minus `LOOKBACK_MS` is dropped silently, unless `horizon` is `'all'`. A row exactly at the cutoff is kept.
- The same id in both live and history yields two Loops.

### Building Loops

- Loops are output grouped by issue in first-seen order (live rows first), and within an issue ascending by `dispatchedAt`, then by `loopId` string comparison. Iteration numbers follow that order over admitted rows only.
- Each identifier-less Loop forms its own group with iteration 1.
- `now` must be a Date. Anything else throws a `TypeError`.
- A loop's status window runs from its `dispatchedAt` to its `resolvedAt` (history rows only), else the next same-issue loop's `dispatchedAt`, else `now`.
- Status matching first considers entries whose `dispatchId` equals the loop id, ignoring the window, and takes the latest. Only if there are none does it take the latest entry inside the window, both ends inclusive, with undated entries skipped.
- When picking the latest, equal timestamps keep the first entry. An undated current best is always replaced by the next entry, so if all are undated the last wins.
- An Invalid Date window bound excludes nothing. A missing lower bound gives null.
- Window candidates are entries whose `taskIdentifier` equals the issue identifier. An identifier-less Loop instead considers entries whose `dispatchId` is its id, whatever their `taskIdentifier`.
- An `[aborted]` marker on an abort row is never copied onto the loop it targets.

### Facts and telemetry

- A non-lean Loop derives its facts from its own row's feedback only. A lean Loop with a `feedbackDigest` uses the digest. A lean Loop without one derives from empty feedback, even if the row carries raw feedback.
- Lean and non-lean builds of the same rows must agree on facts, apart from declared exemptions such as `telemetry.usage`.
- Digest facts take `terminal`, `wake`, `decision` and `withdrawal` with null defaults, and `decisionCase` with a `[]` default.
- `withdrawalReversed` from a digest is kept only if boolean. Otherwise the key is present with the value `undefined`, which callers treat as "unknown, do not write".
- Digest telemetry has:
  - `runtime`, default `{ ms: null, dispatchedAt: null, completedAt: null, crossCheck: null }`.
  - `metrics`, default `[]`.
  - `producedArtifacts`, from the digest's `telemetry.evidence`, default `[]`.
  - `resources`, only when present.
  - `ticketWalk`, from `telemetry.ticketMarkers`, only when non-empty.
  - `parkedWait`, from the digest's top-level `parkedWait`, only when present.
- Never read `usage` or `model` from a digest.
- When a row has a step view, its stored state is `'stopped'` and its status word (`outcome`, else `stepStatus`) is `'aborted'`, the Loop's runtime ends at `stepCompletedAt`. This applies only if that time is valid and strictly later than any end already in the runtime.
- In that case `completedAt` becomes the ISO time and `crossCheck` becomes null. `ms` becomes the difference from the runtime's `dispatchedAt` (else the row's), floored at 0. With no start time, `ms` stays as it was. The original telemetry object is not mutated.

### Lineage

- `lineageId` is `membership(row, lookup)`, falling back to the loop's own id. The lookup sees only rows admitted in this build.
- `lineageMetrics` merges all members of the step chronologically, with undated entries first. Non-lean builds parse the members' merged raw feedback with `parseHeartbeats`; lean builds merge the digests' `telemetry.metrics`.
- Lineage is additive only. A sibling's feedback must never affect another loop's end, wake or decision facts.

### Grouping into runs

- Claiming happens in this order: autopilot anchors, orphaned workers, follow-ups, standalone loops. After the anchor pass, a loop that is already claimed is not claimed again.
- **Anchors:** every loop with `kind === 'autopilot'` opens a run keyed by its `loopId`, even if it is itself a follow-up or reports to another run. The run includes every loop whose `reportsTo` is that id, whatever its target or time.
- **Inference fallback:** if the anchor has an issue and a valid dispatch time, it also takes non-autopilot loops without a `reportsTo` that are on its issue, a descendant or an ancestor. They must be dispatched within its window, both ends inclusive.
- The anchor's window ends when its step ended, or at `now` if it has not. Its `resolvedAt` is only take-time and must not be used.
- Anchors do not exclude each other. An unstamped loop inside two anchors' windows appears in both runs, and an autopilot that reports to another appears in the parent's run as well as its own. For later passes, the owner is the last anchor in input order that took the loop.
- **Orphans:** unclaimed loops whose `reportsTo` matches no anchor present form a run keyed by that `reportsTo` id, with no anchor.
- Only "free" loops can be claimed or seeded in the remaining passes: unclaimed, not autopilot, without a `reportsTo`, and with a target that passes `isSessionTarget`. Other unclaimed loops appear in no run.
- **Follow-ups with a `runId`** (free loops that have `followUpTo`) are grouped by that `runId` and resolved as follows:
  - If a run with that key exists, they join it.
  - If no loop with that id is present, they form one anchorless run keyed by that id.
  - If the loop with that id is itself a follow-up, find the root of its `followUpTo` chain. Join the run owning the root, or seed a run at the root if it is free, and bring the intermediate loop along if unclaimed.
  - Otherwise, or if that fails, seed a run at the loop with that id if it is free.
  - If none of these work, the followers become standalone runs.
- **Follow-ups without a `runId`** go to the run that owns their chain root, or to a run seeded at the root if it is free. If the root is missing, the chain is cyclic, or the root is unusable, they become standalone.
- **Standalone:** each remaining free loop is a run keyed by its own `loopId`.
- Runs sort by `dispatchedAt` descending, then `runId` ascending by string comparison. An unparseable time counts as 0.
- `runIdByLoop` groups loops by `workspaceUrlKey` (missing means `''`) and builds runs separately per workspace without an issue graph. It skips loops without a `loopId`, and non-array input gives an empty map. If a loop is in several runs, the last run in sorted order wins.

### Run fields

- `loops` is ascending by `dispatchedAt`, then `loopId`.
- Only autopilot runs have an anchor. Every other run, including standalone and follow-up runs, has null `seedIssue` and null `taskPosition`.
- `tasksTouched` is the distinct non-empty identifiers, seed issue first, then in loop order.
- `dispatchedAt` is the anchor's, else the earliest loop's, else null.
- `completedAt` is null until every loop's step has ended with a known completion time, then the latest of those as an ISO string. Step end comes from `stepViewOfLoop` and `isEndedState`, never from `ownEnd`.
- `taskPosition` is given only when the anchor's `maxTasks` is a number of at least 1. Its `count` is the distinct issue identifiers among loops whose `reportsTo` is this run id, which have no `followUpTo` and whose `abort` is not `true`. The anchor and inferred loops are deliberately not counted.

### Issue graph

- `deriveIssueGraph` names an issue by `identifier`, else `id`, skips issues without an `id`, and gives null when the parent is not in the supplied set.
- Ancestor and descendant walks must tolerate cycles, and return `[]` with no graph. Descendants are breadth-first, ancestors nearest first.

### Timing log

- `getRunsForWorkspace` logs one line with `console.log`, only when lean and `OBSERVATION_FEED_TIMING` is exactly `'1'`. `buildMs` covers building both loops and runs. The format is:
  `[LIN-623 obs-timing] ws=<urlKey> readMs={live:<ms>,history:<ms>,status:<ms>} rows={history:<n>,status:<n>,live:<n>} buildMs=<ms> loops=<n> runs=<n> projectedPrompt=<true|false>`