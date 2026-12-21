## Surface

Runs one companion chat turn, including gate, reservation, model choice, tool catalog, streaming and post-turn commit, for any caller (browser route, proxy route, boot, Task Chat). It knows nothing about HTTP: output leaves through `onEvent`, and refusals come back as return values.

### Exports

**`FC_MAX_TOKENS`** = `4000`. The token cap Flight Companion callers pass as `budget.maxTokens`. This module does not apply it itself.

**`sumUsage(a, b)`** → object or `null`. Adds two usage payloads (either may be null) field by field.

**`async runAgentTurn(params)`** → `{ spent, turnKind, reason?, sweepLastSeenAt? }`. Runs one turn. `spent: true` means the model call ran to completion, and `spent: false` means the turn was refused before any model call.

| Param | Default | Meaning |
|---|---|---|
| `workspace` | required | Uses `urlKey` and `id`; also handed to `getProvider` and `getScope` |
| `turnKind` | required | `'user-initiated'`, `'auto-wake'` or `'boot'` |
| `message` | `null` | The person's text |
| `history` | `[]` | Already sanitised prior turns |
| `apiKey` | | Resolved by the caller |
| `isFreeTier` | `false` | Forces the default model |
| `model` | `null` | Per-turn override, already validated by the caller |
| `followUpMode` | from `turnKind` | `'execute'` or `'propose'` |
| `personTurn` | `false` | Forwarded to the catalog |
| `onProposal` | | `async (rawResult)`, called when a follow-up is proposed; the result looks like `{ proposed: true, runId, prompt }` |
| `opKind` | `'flight-companion'` | Model-preference operation and cost attribution tag |
| `issueIdentifier` | `null` | Attribution |
| `instanceKeySuffix` | `''` | Suffix for the reservation key (the proxy passes `':proxy'`) |
| `via` | `null` | Attribution, e.g. `'proxy'` |
| `budget` | `{}` | `{ maxIterations?, maxTokens? }` |
| `onEvent` | required | `(type, data) => void` |
| `signal` | | AbortSignal for the model call |
| `liveHopText` | `false` | Emit prose from tool hops as frames |
| `concurrentReads` | `false` | Allow all-read hops to run together |
| `timeZone` | | Unvalidated zone hint, passed to the default prompt builder |
| `isClientGone` | `() => false` | Disconnect check |
| `onBeforeSpend` | | Async; returns a `{ reason }` object to refuse, or a falsy value to proceed |
| `onStreamStart` | | Called once, when the turn is committed to a model call |
| `allowPlaybookWrite` | `true` | The proxy route passes `false` |
| `deps` | `{}` | See below |

### `deps`

Used directly:

- `observerStateStore`:
  - `ensureSeeded(key, seedState)` → envelope `{ rev, state }` or `null`
  - `readCurrent(key)` → envelope or `null`
  - `advance(key, expectedRev, newState, { reason })` → `true` (written), `false` (lost the compare-and-swap) or `null` (backend error)
- `workspacePreferencesStore`: for model resolution; also forwarded to the catalog.
- `chatClient`: `streamChatWithTools(messages, options, emit)` and `streamChat(messages, options, emit)`, where `emit` is `(type, data)`.
- `createToolCatalog(options)` → `{ tools, executeTool }`, where `executeTool(call)` is async and `call` has `id` and `name`.
- `getProvider(workspace)` and `getScope(workspace)`: results go to the catalog as `provider` and `scope`.
- `buildCensusSeedText(censusEnvelope)` → text. Required unless `buildMessages` is supplied.
- `buildMessages({ history, message, censusSeedText, now, turnKind, playbook })`: optional, synchronous, replaces the default prompt.
- `now()` → ms, default `Date.now()`.

Forwarded to the catalog under the same names: `recordsStore` (default `null`), `dispatchQueueStore`, `agentStatusStore`, `proxyTokenStore`, `runIsTerminal`, `baseUrl` (default `null`), `dispatchedBy` (default `null`), `resolveCanonicalAccountId` (default `null`), `listPeople` (default `null`), `scopeByTier`, `includeTiers`, `includeTools`, `enqueueGuard`, `installationTokenFor`.

### Stored state

All through `observerStateStore`:

- `companion:v1:<urlKey><instanceKeySuffix>`: reservation and census baseline (read and written).
- `companion:v1:<urlKey>`, never suffixed: the playbook, in the state field `notes` (read and written).
- `sweep:v1:<urlKey>`, never suffixed: the census (read only).

### Project imports

- `./flight-companion-gate.js`
  - `shouldSpendTurn({ currentCensusDoc, companionDoc, now, leaseMs })` → `{ spend, reason, sweepLastSeenAt, surface, reserveRecord, nextRecord }`; decides auto-wake turns.
  - `buildTurnRecords({ currentCensusDoc, companionDoc, now, leaseMs })` → `{ reserveRecord, commitRecord }`; used for boot turns. Throws on a null census.
  - `deriveReservationLeaseMs(iterationsOrNull)` → ms.
  - `COMPANION_SEED_STATE`: the seed passed to `ensureSeeded`.
  - In both record calls, `currentCensusDoc` is the whole sweep envelope and `companionDoc` is only the companion envelope's `state`. Reserve records carry a `reservationId`.
- `./prompts/flight-companion-brief.js`: `buildFlightCompanionMessages({ history, message, censusSeedText, now, turnKind, playbook, timeZone })` → messages; the default prompt.
- `./chat-tools.js`: `CHAT_TOOL_RESULT_BUDGETS` (passed as `toolResultMaxCharsByTool`) and `CONCURRENT_SAFE_TOOLS` (passed as `concurrentTools`).
- `./workspace-preferences.js`: `resolveAiOperationModel({ urlKey, workspacePreferencesStore, forceDefault, opKind })` → promise of a model id.
- `./openrouter.js`: `isToolCapableModel(modelId)` → boolean; chooses between the tool and plain streaming paths.

## Rules

**Order and refusals**

- The order is: gate and record building, `onBeforeSpend`, reservation write, `onStreamStart`, remaining reads and model resolution, model call, playbook persist, baseline commit.
- An auto-wake turn seeds or reads the companion record, reads the sweep, then asks `shouldSpendTurn`. If it says no, return `{ spent: false, turnKind, reason, sweepLastSeenAt }` from the gate, without calling `onBeforeSpend`.
- A boot turn makes the same two reads but never consults `shouldSpendTurn`, because a person asked for it. It builds its records with `buildTurnRecords`.
- A boot turn with no census or no companion envelope runs without a reservation. An auto-wake turn whose gate passes but whose companion envelope is null also runs without one.
- A user-initiated turn never gates or reserves.
- `onBeforeSpend` runs for every turn kind. A truthy result returns `{ spent: false, turnKind }` with all of that object's fields merged over it.
- The reservation is an `advance` on the suffixed companion key from the envelope's `rev`, writing `reserveRecord` with reason `'agent-turn'`. Anything but `true` refuses the turn: `null` gives reason `'advance-error'` and is logged once as an error, and anything else gives `'lost-race'` and is not logged.
- Refusals never call `onStreamStart` or `onEvent`.
- Errors from the model call or setup are not caught or turned into events here. They reject to the caller, and the reservation is left to expire rather than being released.

**Budget**

- `maxIterations` counts only if it is a positive integer. Otherwise treat it as absent both for the lease (pass `null`) and for the model call (omit the option). The two must never disagree.
- `maxTokens` falls back to 1500, not to `FC_MAX_TOKENS`. Do not send any `reasoning` setting.

**Prompt and model**

- A user-initiated turn reads the census after `onStreamStart`, purely for orientation. Boot does not re-read a null census.
- Every turn kind, proxy included, reads the playbook fresh from the unsuffixed key. Empty or missing notes are passed as `null`.
- For user-initiated turns, a missing `observerStateStore` means a null census and no playbook, not an error.
- An explicit `model` wins unless `isFreeTier`, in which case it is silently ignored and the model is resolved with `forceDefault: true`.
- A custom `buildMessages` is not given `timeZone`, and gets `censusSeedText: null` if `buildCensusSeedText` is absent.
- `callMeta` is `{ urlKey, feature: opKind, issueIdentifier }`, plus `via` only when it is truthy.

**Tools and streaming**

- If the model is not tool capable, call `streamChat` with no tools. Never swap the model. Its options are `apiKey`, `model`, `maxTokens`, `callMeta`, `signal` and `allowPartial: true`.
- `streamChatWithTools` gets those same options plus `tools`, `executeTool`, `toolResultMaxCharsByTool`, `emitHopUsage: true`, and `maxIterations` when usable.
- Pass `emitHopText: true` only when `liveHopText` is set and the turn is not auto-wake, whatever the caller asked. Pass `concurrentTools` only when `concurrentReads` is set. Otherwise omit these keys.
- Besides the forwarded deps, the catalog gets `provider`, `scope`, `urlKey`, `workspaceId` (from `workspace.id`), `workspacePreferencesStore`, `followUpEnabled: true`, `followUpMode`, `personTurn`, `playbookEnabled` and `onRemember`.
- `followUpMode` defaults to `'execute'` for user-initiated turns and `'propose'` for the others. An explicit value wins.
- `personTurn` is forwarded as true only when it is strictly `true`.
- When `send_follow_up` returns `proposed === true`, await `onProposal` with the raw result first, and only then mark that call id as proposed. If `onProposal` throws, let it propagate out of the tool executor, so the call shows as a tool error and not as a proposal.

**Events**

- Forward every event to `onEvent` unchanged, with the two exceptions below. This includes `usage` frames.
- A `tool` event with `phase: 'result'` whose `id` was marked proposed goes out with `phase: 'proposed'`.
- The `done` event gets `model` (the resolved id) and `usage`, the turn's running total. Leave `usage` alone if none was seen. On auto-wake only, it also gets `surface` from the gate; other turn kinds have no `surface` field.
- The running total adds up `data.usage` from every event that carries one, whatever the event's type: `tool` events count just as `usage` frames and `done` itself do. Events other than `done` go out with their own `usage` untouched, never the running total.
- `sumUsage` returns `null` only when both sides are missing, and always returns a new object, never one of its inputs. If either value of a field is a finite number, add them, counting a non-finite side as 0. Otherwise take `b`'s value unless it is undefined, then `a`'s.

**Playbook writes**

- The playbook is writable only when `allowPlaybookWrite` is set and the turn is user-initiated. Auto-wake and boot turns read text that anyone can author, so they must never write it. When it is not writable, pass `playbookEnabled: false` and `onRemember` undefined.
- `onRemember(value)` only buffers, and the last value wins. An empty string is a real write that clears the playbook.
- Persist only after `done` was seen and `isClientGone()` is false. Write to the unsuffixed key with reason `'flight-companion-playbook'`, changing only `notes` and keeping every other field of the stored state.
- Use `ensureSeeded` before that write, as it may be the workspace's first. If the write does not return `true`, re-read and retry once, then log and give up. If the envelope or its state is missing, log and stop.

**Baseline commit**

- Commit only if there was a reservation, `done` was seen, and `isClientGone()` is false.
- Re-read the companion record and use its current `rev`. Do not assume the reserved `rev` plus one, because the store does not bump `rev` on identical writes.
- Commit only if the stored `reservationId` equals this turn's own, and this turn's is truthy. Two nulls do not count as a match. Otherwise skip and log.
- Write the commit record (`nextRecord` from the gate, or `commitRecord` for boot) with reason `'flight-companion-commit'`. Replace its `notes` with this turn's buffered playbook if one was set, otherwise with the freshly read `notes` or `''`. Never use the `notes` already inside the commit record, which may be stale.
- A commit that does not land is logged and not retried.
- Failures in the playbook persist or the commit, including throws, are logged with `console.error` and never reach the caller. The turn still returns `{ spent: true, turnKind }`.

**Log messages**

Every log is one `console.error` call with two arguments: the exact text below, then an object with the listed fields. `instanceKey` is the companion key involved, `urlKey` is the workspace's, `result` is what `advance` returned, and `error` is the thrown value.

| When | Text | Fields |
|---|---|---|
| Reservation write returned `null` | `Flight Companion turn: advance() backend error` | `instanceKey` |
| Playbook envelope or its state missing | `Flight Companion turn: playbook persist skipped, record has no state` | `instanceKey`, `urlKey` |
| Playbook retry also failed (the first failure is not logged) | `Flight Companion turn: playbook persist did not land after retry` | `instanceKey`, `result` |
| Playbook persist threw | `Flight Companion turn: playbook persist threw` | `instanceKey`, `error` |
| Commit re-read returned no envelope | `Flight Companion turn: commit skipped, instance vanished` | `instanceKey` |
| Commit re-read envelope has no state | `Flight Companion turn: commit skipped, record has no state` | `instanceKey`, `urlKey` |
| Stored reservation is not this turn's | `Flight Companion turn: commit skipped, reservation no longer ours` | `instanceKey`, `urlKey` |
| Commit write did not return `true` | `Flight Companion turn: commit advance() did not land` | `instanceKey`, `result` |
| Commit threw | `Flight Companion turn: commit write threw` | `instanceKey`, `error` |

## Causes

- unclear: Both usage failures (whole-turn total, and the intermediate tool frame). "Every usage payload seen in the turn" could fairly be read as only `usage` frames plus `done`, so usage carried on `tool` events was left out of the total.
- missing: The `advance-error` log failure. The definition said the backend error is logged but never gave the message text, so the engineer invented one.
- missing: The failed commit log failure. The definition said a commit that does not land is logged but did not give the expected wording, which is the likely reason the engineer's log was not recognised.