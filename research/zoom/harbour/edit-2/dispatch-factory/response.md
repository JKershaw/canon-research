## Surface

This module is the single place where an external dispatch request becomes a queued dispatch item. It applies the refusal guards, resolves kind, model, harness and effort, inherits from the resumed row, has the caller finalize the prompt, and enqueues one row. Store-internal writes (cascade aborts, wake follow-ups) do not go through it.

### Exports

**Constants**
- `SEAT_TIMEOUT_MS` = `3000`: the deadline for each piece of ticket work done at dispatch. `lib/dispatch-referent-guard.js` also scales from it.
- `DUPLICATE_DISPATCH_WINDOW_MS` = `300000`: the duplicate window.
- `DUPLICATE_DISPATCH_CODE` = `'DUPLICATE_DISPATCH'`
- `BUDGET_EXHAUSTED_CODE` = `'BUDGET_EXHAUSTED'`
- `CLOSE_OUT_IS_THE_PERSONS_CODE` = `'CLOSE_OUT_IS_THE_PERSONS'`
- `RUN_STOPPED_CODE` = `'RUN_STOPPED'`
- `ANCHOR_TERMINAL_CODE` = `'ANCHOR_TERMINAL'`
- `JUDGING_RUN_NOT_FRESH_CODE` = `'JUDGING_RUN_NOT_FRESH'`
- `RUN_LIMIT_CODE`, `RUN_LIMIT_UNVERIFIED_CODE`: re-exported from `./plan-allowance.js`.
- `dispatchGuardTaskDoneCache`: one module-lifetime instance from `createTaskDoneCache()`, exported so the server can reset it. It is the default cache for the terminal-anchor guard.

**`valueWithin(thunk, ms, fallback = null)` → Promise**: the thunk's value if it settles within `ms`, else `fallback`. Never rejects.

**`resolveRouting(args)` → Promise**: the result of `resolveRoutingWithSources` without `sources`.

**`resolveRoutingWithSources({ urlKey, kind, model, harness, effort, preset, anchor, workspacePreferencesStore, applyDefaultHarness, settleHarness = false })` → Promise** of `{ model, harness, effort, sources, effortNotApplied? }`
- `preset` is `{ config, name }` or null. `anchor` is a stored row, of which `presetConfig` and `harness` are read, or null.
- `sources` is `{ harness, model, effort }`. Each is one of `explicit`, `preset`, `anchor`, `job`, `group`, `default`, `fallback`, `none`.
- `effortNotApplied` is `{ requested, harness, layer }`, with `layer` one of `explicit`, `preset`, `anchor`, `workspace`.

**`createDispatchItem(params)` → Promise** of the store's own returned item, sometimes with `budgetPosition` or `effortNotApplied` attached. Parameters:

| Parameter | Default | Meaning |
|---|---|---|
| `store` | required | Dispatch store, see below |
| `urlKey` | required | Workspace key |
| `workspacePreferencesStore` | `null` | Enables workspace routing defaults |
| `dispatchPresetsStore`, `presetId` | `null` | Selected preset, read with `get(urlKey, presetId)` → `{ config, name }` |
| `kind` | undefined | Explicit prompt kind |
| `model`, `harness`, `effort` | none | Requested routing, may be blank |
| `terminal` | none | Terminal driver name |
| `applyDefaultHarness` | `true` | Fill a blank or whitespace-only harness with the default |
| `settleHarness` | `false` | Settle the harness before reading model and effort |
| `prompt` | none | Used only when there is no `finalizePrompt` |
| `finalizePrompt` | `null` | `(harness, kind, { id, passId })` → `{ prompt, bootstrapToken?, grantDeclaration? }`, sync or async |
| `fields` | `{}` | Remaining row fields: `issueId`, `issueIdentifier`, `issueTitle`, `issueUrl`, `issueSource`, `target`, `dispatchedBy`, `repo`, `force`, `abort` and related, `cascade`, `reportsTo`, `followUpTo`, `waitForFollowUps`, `queueIfBusy`, `subscription`, `promptName`, `stopAt`, etc. |
| `runGate` | `null` | `()` → `{ allowed, reason?: 'limit'\|'unverified', runsUsed, limit, remaining, resetsAt }`. Null means not gated |
| `now` | `Date.now` | Function, epoch ms number, or Date |
| `composedRunMarker` | none | Opaque string whose presence turns on the terminal-anchor guard |
| `getWorkspaceAccessToken` | none | `(urlKey)` → token or null |
| `fetchIssueContext` | none | `(token, identifier)` → `{ issue }` or the issue itself |
| `guardTaskDoneCache` | the exported cache | `{ get(key, producer) }` |
| `dispatchTokenStore`, `proxyTokenStore` | `null` | Used only for the consumer last-seen stamp |
| `issueAccess` | `null` | `()` → `{ provider, token }` or null, sync or async |
| `seatTimeoutMs` | `null` | Test override of `SEAT_TIMEOUT_MS`, honoured only if a positive finite number |
| `personOriginated` | `false` | Server-set: a person sent this |
| `heldWakeFor`, `resumesQuestion` | `null` | Server-set strings stored on the row |
| `queueLifeMs` | `null` | Server-set queue lifetime |
| `childTickets` | `null` | `(urlKey, parentRef, access)` → array of `{ task, error? }` |

### Refusals

Each is a thrown Error with `status` and one tag property holding the response body. Routes relay the tag.

| Tag | Status | Body |
|---|---|---|
| `judgingRunNotFresh` | 400 | `{ code, kind, followUpTo }` |
| `runStopped` | 409 | `{ code, id }`, where `id` is the stopped run |
| `duplicateDispatch` | 409 | `{ code, id, issueIdentifier, kind, dispatchedAt, retryAfter }`, with `id` the earlier row, `dispatchedAt` ISO, `retryAfter` in seconds |
| `runLimit` | 429 or 503 | Body from `runRefusal` |
| `budgetExhausted` | 409 | `{ code, bound: 'tasks', count, maxTasks, reportsTo }` |
| `closeOutRefusal` | 409 | `{ code, reportsTo }` |
| `composedRunMarkerInvalid` | 400 | `{ field: 'composedRunMarker' }` |
| `anchorTerminalRefusal` | 409 | `{ code, issueIdentifier, verified }`, with `verified` false when the check itself failed |

### Store methods used

Only `addItem` is required. A missing optional method disables the feature that needs it.
- `addItem(urlKey, fields, { id, passId, lifeMs? })` → the item.
- `isRunStopped(urlKey, runId)` → boolean.
- `findRecentFreshDispatch(urlKey, { issueIdentifier, kind, since: Date })` → `{ id, dispatchedAt }` or null. `dispatchedAt` is normally a Date, but may be an epoch ms number or a date string.
- `getItemStatus(urlKey, id)` → row or null, covering queue and history. Used for the `reportsTo` run (`maxTasks`, `stopAt`) and the `followUpTo` anchor.
- `countDistinctTasksForRun(urlKey, reportsTo, issueIdentifier)` → `{ count, alreadyCounted }`.
- `taskOnDispatch(urlKey, ticket, accessFn)` → `{ id }` or `{ problem }`. `accessFn()` resolves to `{ provider, token }` or null.

### Project imports

- `./plan-allowance.js`: `runRefusal(gate, nowMs)` → `{ status, body }`, with the message in `body.error`; also the two re-exported codes.
- `./dispatch-kind.js`: `effectiveDispatchKind({ kind, promptName })` → the resolved kind.
- `./workspace-preferences.js`: `resolveDispatchDefaultsWithSources({ urlKey, kind, store, harnessInForce, settleHarness })` → `{ values: { model, harness, effort }, sources: { … } }`, where `settleHarness` is the default harness name when settling, else null. Any of the values may be null or an empty string, and the harness may be whitespace only. `resolveRoutingFromConfig(config, kind, options)` → `{ model, harness, effort }`, with `options` either omitted or `{ harnessInForce }`, which skips config rows scoped to another harness.
- `./model-routing.js`: `effortAppliesTo(harness)` → boolean.
- `./proxy-preamble.js`: `applyDefaultDispatchHarness(harness)` returns the default for a harness that is null, undefined, empty or whitespace only, and otherwise the harness given; `DEFAULT_DISPATCH_HARNESS` is that default (`claude-code`).
- `./dispatch-validation.js`: `validateOpaqueDispatchField(value, name, { maxLength })` → falsy or `{ error }`.
- `./task-done-cache.js`: `createTaskDoneCache()` → a cache with a 60 s TTL and `get(key, asyncProducer)`. Producer errors propagate and are not cached.
- `./providers/models.js`: `TERMINAL_TYPES`, the array of terminal issue state types (completed, canceled, duplicate).
- `./consumer-poll-warning.js`: `getConsumerLastSeenAt(dispatchTokenStore, urlKey, proxyTokenStore)` → the last-seen stamp.
- `./llm-jobs.js`: `getJob(kind)?.surface` compared with `SURFACES.AGENT_SESSION`.
- `./should-mock-ai.js`: `isHermeticTestToken(token)` → boolean.
- `./comment-ingest.js`: `ingestPersonComments({ urlKey, ticket, comments })`, async.
- `./run-identity.js`: `passIdFor({ kind, id, resumedPassId, followUpTo })` → run id or null. `kickoffHeadingFor(prompt, kind, followUpTo, id)` → the prompt to store, with the kickoff's id block added where one applies.
- `./dispatch-fields.js`: `isQueueLife(ms)` → boolean.
- `./records/check.js`: `judgesAs(kind)` → truthy for judging kinds (review, plan-review, blind-read).

The issue provider from `issueAccess` may expose `issueDescription`, `fetchIssueContext`, `fetchIssueComments(token, ticket)` and `testTransport`. The module reads no environment variables itself, and logs with `console.log`.

## Rules

**Order and setup**
- A missing store or `addItem` throws `createDispatchItem requires a dispatch store with addItem`. A missing `urlKey` throws `createDispatchItem requires a urlKey`. Neither is tagged.
- The order is: judging-run guard, stopped-run guard, duplicate guard, run limit, task budget, close-out guard, terminal-anchor guard, ticket task, comment ingest, child-ticket retry, anchor read, preset read, routing, preset snapshot, id allocation, `finalizePrompt`, last-seen stamp, enqueue.
- Every refusal happens before `finalizePrompt`, because that call mints a single-use credential.
- All guards, routing and storage use the resolved kind, never the caller's raw `kind`.
- "Fresh" below means `followUpTo` is null or undefined and `abort` is not `true`.
- `force: true` bypasses only the duplicate guard, plus the one stopped-run exception below. It never bypasses the run limit, budget, close-out, judging or anchor guards.
- Optional store reads treat a synchronous throw, a rejection and a plain non-promise return safely: failures count as null, and plain values are accepted.
- This file is also read as text. Declare every helper above `createDispatchItem`, put nothing resembling a function header inside it before its single `store.addItem` call, and place the run and anchor reads directly under lines beginning `const run = (` and `const anchor = (`.

**Judging-run guard**
- A non-abort row of a judging kind with any non-null `followUpTo` is refused, without any read. The message is: `A ${kind} run judges work, so it must start in a fresh session from its template alone, never as a follow-up: start it with POST /api/proxy/recommend-and-dispatch {"issueIdentifier": "<id>", "kind": "${kind}"} and no followUpTo` (`<id>` is literal).

**Stopped-run guard**
- A non-abort row whose `reportsTo` or `followUpTo` names a stopped run is refused with `The run was stopped and takes no more work. Start a new run instead.` `reportsTo` is checked first.
- Only an answer of exactly `true` counts as stopped. A failed read admits.
- Only the recorded stop is consulted. An active workspace halt does not matter here.
- One exception admits a follow-up into a stopped run: the `personOriginated` parameter is `true`, `fields.force` is `true`, there is no `reportsTo`, and the kind is not `wake`. That row, and no other, is stored with `personOriginated: true`.

**Duplicate guard**
- It applies to fresh, unforced rows that name an `issueIdentifier`. The lookup's `since` is now minus the window.
- The message is `A dispatch for this issue and kind was created moments ago`.
- A failed lookup admits. So does an earlier row whose `dispatchedAt` is null, undefined or cannot be read as a date. Every other value refuses, including the number `0`, which is a valid instant (the epoch). The module does not check the earlier row's age itself; it relies on the lookup's `since`.
- `retryAfter` is the seconds until the window clears, rounded up and clamped to 1–300.

**Run limit**
- It applies only when `runGate` is given, the row is fresh, `cascade` is not `true`, there is no `reportsTo`, and the kind is not `wake`. The gate is called exactly once, and not at all otherwise.
- Only `allowed === true` admits. A gate that throws or returns null is passed to `runRefusal` as null and is refused as unverified (503), so this guard fails closed.

**Task budget**
- It applies to fresh rows with an `issueIdentifier` and a `reportsTo` whose run row declares a numeric `maxTasks` of at least 1. With no declared budget, the count is never read.
- An unreadable run row admits. An unreadable count under a declared budget refuses, with `count: null` and message `Could not verify the task budget for this run`.
- A task already counted is always admitted, even over budget. A new task is refused when `count >= maxTasks`, with message `This run's task budget (${maxTasks}) has been reached`.
- On admission, the returned item gets `budgetPosition: { tasks: { count, maxTasks } }`, where `count` includes this task. It is never sent to the store.
- There is no limit on how many sessions one task may use.

**Close-out guard**
- A fresh `close-out` whose `reportsTo` run has `stopAt: 'pr'` is refused with `This run stops at its PR — close-out is the person's to send`. An unresolvable run admits.
- The `reportsTo` run is read at most once, and only if the budget guard, the close-out guard or `stopAt` inheritance needs it.

**Terminal-anchor guard**
- It is triggered only by a non-null `composedRunMarker`, never by kind, because some kinds deliberately target closed work.
- The marker is validated as an opaque field named `composedRunMarker` with a maximum length of 200. The validator's error text is the message. This happens even if the rest of the guard cannot run.
- With no `issueIdentifier`, or either of the two read functions missing, the guard is skipped.
- The cache key is `${urlKey}::${issueIdentifier}` and the cached value is a boolean. A canceled issue that was reopened may therefore be refused for up to 60 seconds, which is accepted.
- A terminal issue is refused with `The anchor issue is terminal — refusing this composed-run dispatch`.
- A missing token or any read error is refused with `Could not verify the anchor issue is not terminal — refusing this composed-run dispatch`, and is not cached.

**Ticket work at dispatch**
- The three steps run one after another, each with its own full deadline. None can throw, refuse or block the dispatch beyond that deadline.
- `issueAccess` is resolved at most once per dispatch and shared by all three steps.
- Access counts as none if the resolver is missing or throws, the provider or token is missing, the provider has neither `issueDescription` nor `fetchIssueContext`, or the provider has a truthy `testTransport` and the token is the hermetic test token.
- The task step runs for every row naming an `issueIdentifier`, including follow-ups and aborts, even without `issueAccess`.
- The comment ingest also runs for every row naming a ticket, but only when `issueAccess` was given and the provider has `fetchIssueComments`.
- The child-ticket retry runs only for fresh rows naming a ticket, with `childTickets` and `issueAccess` given and access resolved.
- Log lines are as follows, where `W` is `(${urlKey} ${ticket})`:
  - `[task-missing-at-dispatch] W timed out (a task may still be made)`
  - `[task-missing-at-dispatch] W failed (${error})`
  - `[task-missing-at-dispatch] W ${problem}`, when the result has no `id`; the problem defaults to `no task made`
  - `[comment-ingest] the seat's comment ingest timed out W (a finding may still land)`
  - `[comment-ingest] the seat's comment ingest failed: ${error} W`
  - `[records] child-ticket retry timed out (a ticket may still land) W`
  - `[records] child-ticket retry failed: ${error} W`
  - `[records] child ticket for ${task} not made: ${error} W`, one for each answer with an `error`
- Deadline timers, including those of `valueWithin`, must keep the process alive (not unref'd). A late rejection must not surface as unhandled.

**Routing**
- Each field resolves separately, in this order: explicit value, selected preset config, anchor's `presetConfig`, workspace defaults. A blank value (null, undefined or an empty string) falls through to the next tier, so a preset that sets only a model lets harness and effort fall through.
- A whitespace-only value is not blank in this sense. It answers its tier and stops the fall-through, and a whitespace-only harness is the harness in force while model and effort are read.
- When every tier is blank, the field keeps the blank value given by the last of the preset, anchor-preset and workspace tiers that was read, exactly as given. An empty string from there is returned, passed to `finalizePrompt` and stored as an empty string, not turned into null. A blank explicit value counts as null, so the field is null when none of those tiers was read. For harness, this describes the result only when `applyDefaultHarness` is off.
- Harness has one extra tier, the anchor row's own `harness`, below the anchor's preset config and above workspace defaults. It counts only when not blank. Model and effort are never inherited from the anchor's own values.
- Harness resolves first. Model and effort from preset and anchor configs are then read with that harness in force, so a row scoped to another harness cannot supply them.
- Normally, eligibility uses the harness before the default is filled in, so a blank harness is not treated as an explicit `claude-code`.
- When both `settleHarness` and `applyDefaultHarness` are on, the harness is fully settled first, including workspace defaults and then the default harness. Model and effort are then read against it.
- When `applyDefaultHarness` is on, with or without settling, the last step after model and effort are resolved replaces a harness that is blank or whitespace only, from any tier, with the default harness. The model and effort already resolved are kept as they are, subject to the effort rule below. A whitespace-only harness is therefore never returned, passed to `finalizePrompt` or stored unless `applyDefaultHarness` is off.
- Workspace defaults are read at most once. Without settling, they are read only if some field is still blank.
- An unknown or unreadable preset id means no preset, not an error. An unreadable anchor means no anchor.
- `sources` reports `explicit`, `preset` or `anchor` for those tiers (`anchor` also covers the anchor's own harness), the workspace resolver's own source for workspace values, and `fallback` when the default harness was filled in, including in place of a whitespace-only harness. A model or harness that reached the workspace tier reports the resolver's source even when the value is blank. A blank effort reports `none`, as does any field no tier answered.
- If the final harness, after the default is applied, has no effort control, a non-blank `effort` becomes null and `effortNotApplied` reports what was requested. A blank effort is left as it is. The key is absent otherwise. `createDispatchItem` attaches it to the returned item only and never stores it.
- `terminal` is passed through with no resolution or inheritance. Blank becomes null, and only the parameter counts, not a copy in `fields`.

**Inheritance on follow-ups**
- If the follow-up has no `issueIdentifier` and the anchor has one, the row takes the anchor's. `issueId`, `issueTitle` and `issueUrl` keep the caller's value if set, else the anchor's, else null.
- `issueSource` is inherited when the caller gave none and the anchor has one, but only if any `issueIdentifier` or `issueId` the caller gave matches the anchor's. This applies even when the caller named the issue itself.
- `runId` is the anchor's `runId`, else its `reportsTo`, else `followUpTo`.
- `stepId` is the anchor's `stepId`, else `followUpTo`. It must never borrow `reportsTo`, which would merge sibling workers.
- With no readable anchor, none of these keys are added. Inherited values override the caller's copies.
- A fresh `autopilot` whose `reportsTo` run has `stopAt: 'pr'` gets `stopAt: 'pr'`, unless the caller supplied its own `stopAt`.

**Preset snapshot**
- `presetConfig` and `presetName` are non-null only on `autopilot` rows. They come from the selected preset, else the anchor. The config is deep-copied, and one that cannot be cloned fails the dispatch before `finalizePrompt`.

**Prompt and enqueue**
- The row id is a random UUID allocated before `finalizePrompt`. `resumedPassId` passed to `passIdFor` is the anchor's `passId` on a follow-up, else null.
- `finalizePrompt` is called once with the resolved harness, and its errors propagate unchanged. When it is given, `prompt` is ignored.
- The stored prompt is the finalized one passed through `kickoffHeadingFor`.
- `consumerLastSeenAt` is telemetry. A failed read stores null and never blocks the enqueue.
- These keys are always dropped from `fields`, because only the server may set them: `grantDeclaration`, `grantRefusal`, `personOriginated`, `heldWakeFor`, `resumesQuestion`, `passId`, `_id`. Keys whose value is `undefined` are dropped too.
- These keys are always written, overriding `fields`: `prompt`, `kind`, `model`, `harness`, `terminal`, `effort`, `presetConfig`, `presetName`, `bootstrapToken` (null if none), `consumerLastSeenAt`.
- These keys are added by the module only when they apply, never as null: `jobId` (the kind, when it is a registered job on the agent-session surface), `personOriginated`, `heldWakeFor` and `resumesQuestion` (non-empty strings only), and `grantDeclaration` (only from the `finalizePrompt` result).
- `lifeMs` appears in the third `addItem` argument only when `isQueueLife(queueLifeMs)` is true. An invalid value is ignored.

## Causes

- `missing` Both failures (the proxy lane and the surface settle, each with a whitespace-only job-row harness) share one cause. The definition listed blank as null, undefined or an empty string, and never said that a whitespace-only harness holds its tier during resolution but is still replaced by the default harness at the end.