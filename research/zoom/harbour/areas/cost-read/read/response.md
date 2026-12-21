## Surface

This area is the single place where worker (agent run) cost is read. It groups dispatch rows into lineages, decides whether each lineage's usage comes from request records or older usage snapshots, and produces per-lineage figures and overall totals. Apart from the one load through the caller-supplied `requestSource`, it is pure: it reads no store, files, environment variables, network or clock, and does not mutate its input.

### Terms and input shapes

- **Dispatch row**: a formatted, raw or run-page row.
  - Its id may be `id`, `_id` or `loopId`.
  - Other fields used are `stepId`, `status`, `abort`, `kind`, `issueIdentifier`, `dispatchedAt` (Date, string or number), `followUpTo`, and either a `feedback` array or a projected `usageEntry` (object or null).
- **Lineage**: the member rows sharing one step key, called the **anchor** (string).
- **Fetched rows**: the caller's usage-bearing rows, possibly windowed or capped.
- **Identity rows**: uncapped scalar rows covering whole lineages, with no usage.
- **Request record**: one model request. Its fields are `requestId`, `stepId` (the lineage's current anchor), `itemId` (the posting row's id), `at`, `updatedAt`, `harness`, `model`, `effort`, five token counts and an optional native `costUsd`.
- **Usage state**: `{state: 'absent'|'unreadable'|'present', usage: Object|null}`.
- **Fold**: `{source?, completeness, tokens, costUsd, unpricedModels, lastIndex, lastItemId?, last, byModel?, missingRowsCanChangeFigure?}`.
  - `completeness` is `'no-usage'|'unreadable'|'unpriced'|'complete'`.
  - `last` carries `harness`, `model` and `effort`, or is null.
  - `source` is `'records'` or `'records+snapshots'`. A snapshot-only fold is returned exactly as `foldLineageUsage` gives it.
  - When records exist, `byModel` is an array of `{model, requests, tokens, pricedRequests, pricedUsd, costUsd}`.
  - A records-only fold has `missingRowsCanChangeFigure: false`; a combined fold omits that key.

### Exports of `lib/cost-read.js`

**`async readCost(params) → Promise<CostRead>`** loads request records once and returns the figures for the selected lineages. Params:
- `fetchedRows` (default `[]`)
- `identityRows` (array or promise of one, default `[]`)
- `requestSource` (required)
- `urlKey` (string), or `instanceWide: true`
- `appSummary` (optional app call-log summary; `costUsd` and `unpricedCalls` are read)
- `issueIdentifier`, `windowStart` (Date, number or string), `selectAnchors` (Set of anchors): optional filters
- `perDispatch` (boolean): fill in each session's `dispatches`
- `foundedElsewhere` (boolean): also report lineages of other issues that have a fetched member tagged with this one

`CostRead` is `{pricedUsd: number, totalUsd: number|null, unpriced: string[], noTelemetryCount: number, unreadableCount: number, noLineage: boolean, workerSessions: Session[], appCalls: Object, foundedElsewhere?: Array<Session & {countedUnder: string|null, taggedItemIds: string[]}>}`.

`Session` is `{stepId, kind, dispatchedAt: ISO|null, harness|null, model|null, effort|null, costUsd: number|null, durationMs: number|null, tokens: Object|null, byModel: Array<{model, requests, tokens, costUsd}>|null, dispatches: Dispatch[]|null, telemetry: boolean, incomplete: boolean}`.

`Dispatch` is `{itemId, kind, dispatchedAt: ISO|null, followUpTo|null, byModel|null, requests: number, tokens|null, costUsd|null, firstRequestAt: ISO|null, lastRequestAt: ISO|null, model|null}`, with `byModel` rows shaped as in `Session`.

**`readCostOverRecords(params, records) → CostRead`** is the synchronous core of `readCost`, over records already held. It takes the same params less the loading ones, with `identityRows` an array.

**`async lineageRecords(params) → Promise<LineageRecord[]>`** loads once and returns one record per selected lineage. It takes the same loading params and filters as `readCost`, plus optional `outcomes`: a Map from anchor to `{status, statusMs, ticketMarkers}`.

`LineageRecord` is:
- `anchor`
- `issueIdentifier`: the true issue, or null
- `baseKind`
- `lastActivity`: ISO dispatch time of the last true member, or null
- `members`: fetched members in dispatch order
- `requests`: the lineage's request records, or `[]`
- `fold`
- `harnessReading`: `{reported: boolean, deltaSummed: boolean}`
- `missing`: true members that were not fetched
- `incomplete`: boolean
- `status` (default null), `statusMs` (default null), `ticketMarkers` (default `[]`): from `outcomes`

**`lineageRecordsOverRecords(params, records) → LineageRecord[]`** is the synchronous core of `lineageRecords`, with `identityRows` an array.

**`lineageUsageOf(memberRows, records) → {fold, snapshot, states, harnessReading}`** decides what one lineage's usage is read from. `memberRows` are in dispatch order. `snapshot` is the fold over the snapshots that still count, and `states` are the rows' usage states with superseded snapshots set to absent. With no records, `fold` and `snapshot` are the same.

**`lineageFigure(record) → {costUsd: number|null, fullyPriced: boolean, completeness: string}`** gives the figure of one `LineageRecord`. `completeness` is `'incomplete'` when the record is incomplete, otherwise the fold's.

**`lineageFigureOf(rows, {records}) → {costUsd, fullyPriced, completeness, lastIndex, harness, model, effort, tokens}`** gives the figure synchronously for a lineage whose rows the caller already holds in dispatch order. `lastIndex` is the position in `rows` of the row the figure sits on, or null. Labels and `tokens` are null when unknown.

**`usageStateOf(row) → usage state`** reads one row's snapshot usage in either row shape.

**`harnessOf(usage) → string`** returns the harness of a record or snapshot usage.

**`anchorsOfRows(rows) → Set<string>`** returns the step key of every row that has one, whether or not the row is a member. It is meant for `selectAnchors`.

### What it reads outside itself

- `requestSource` is the request-usage loader object. It must have functions `forRows` and `forAnchors`. Only `forRows(fetchedRows, {urlKey})` is called, or `forRows(fetchedRows, {})` for an instance-wide read. It resolves to an array of request records.

### Imports from elsewhere in the project

- `./step-state.js`
  - `stepKeyOf(row)` returns the row's anchor or null.
  - `isMember(row)` says whether the row ran (`status === 'taken'`) and is not an abort row. Both decisions belong to that module.
- `./session-telemetry.js`
  - `readRowUsage(feedback)` returns the usage state from a feedback array's last usage entry.
  - `readUsageEntry(entry)` returns the usage state from one entry; null gives absent.
- `./row-usage.js`
  - `foldLineageUsage(states)` is the snapshot fold.
  - `countedRowsOf(states)` returns `{snapshot, deltas}`: the running total in force (with `index` into `states`) or null, and the counted opencode delta rows.
  - `sumTokens(list)` sums token counts over records or token objects.
- `./model-pricing.js`
  - `priceRequest(record)` returns the USD number for one request, or a non-number when it cannot be priced. A native `costUsd` on the record wins there.
- `./dispatch-terminal.js`
  - `mergeLineageFeedback(baseFeedback, otherMembers, anchor, baseDispatchedAtIso)` returns merged feedback.
  - `deriveCompletedAt(mergedFeedback)` returns the completion instant or nothing. The two are used together for session duration.
- `./utils/time.js`
  - `toEpochMs(value)` returns epoch ms, or null when missing or unusable.
- `./cost-read-calls.js`
  - `appCallsOf([])` supplies the empty app-call summary when no `appSummary` is given.

## Rules

**Arguments and loading**

- `readCost` and `lineageRecords` check their arguments in the order below before loading anything, and reject with a `TypeError`. `<entry>` is `readCost` or `lineageRecords`.
- If params has its own `requestRows` key, whatever its value: `<entry>: requestRows is not accepted (LIN-4226). Pass requestSource (the request-usage loader, lib/request-usage-loader.js) and urlKey; the read loads its own records.`
- If `requestSource` is missing or lacks either function: `<entry>: requestSource is required (LIN-4226). Pass the request-usage loader (lib/request-usage-loader.js); the read never reads snapshots instead.`
- If `instanceWide` is exactly `true` and `urlKey` is not undefined: `<entry>: pass urlKey or instanceWide: true, not both (LIN-4226).`
- If `instanceWide` is not `true` and `urlKey` is falsy: `<entry>: urlKey or instanceWide: true is required (LIN-4226). A scoped read names its workspace.`
- The records load happens exactly once per call, receives the caller's `fetchedRows` as given, and starts synchronously, in parallel with a promised `identityRows`.
- `readCostOverRecords` and `lineageRecordsOverRecords` both throw `TypeError` `lineageRecordsOverRecords: records is required (LIN-4226)` when `records` is not an array.
- `lineageFigureOf` throws `TypeError` `lineageFigureOf: requestRows is not accepted (LIN-4226). Pass records: this lineage's request records.` when its options have an own `requestRows` key. Otherwise, when `records` is not an array, it throws `lineageFigureOf: records is required (LIN-4226). Pass this lineage's request records, or [] on purpose when there are none.`

**Rows, membership and identity**

- A row's key is the first non-null of `id`, `_id`, `loopId`, as a string. Rows with the same key count once: the later row's content wins but keeps the earlier row's position. Non-object rows are ignored.
- Dispatch order is ascending `dispatchedAt`, with rows without a time last and ties in input order.
- Fetched rows supply usage only. A lineage's true issue, base kind, last activity and member set come from the identity rows and fetched rows together, with the fetched version winning for the same key. A lineage absent from the identity rows is still reported from its fetched members.
- The true issue is the `issueIdentifier` of the earliest member that has one and whose `kind` is not `wake`. If only wake rows name an issue, it is null.
- The base kind is the kind of the earliest true member, even if that is a wake, and `custom` when it has none.
- Only lineages with at least one fetched member are reported, in the order the fetched rows first name them.

**Selection**

- `issueIdentifier: undefined` means no filter. `null` selects only lineages with no true issue.
- `windowStart` keeps a lineage when any true member, fetched or not, was dispatched at or after it. Members without a time do not satisfy it. With no `windowStart`, undated lineages are kept.
- `foundedElsewhere` appears in the `readCost` or `readCostOverRecords` result only when the flag is exactly `true` and `issueIdentifier` is non-null; otherwise the key is absent.
- It lists lineages that pass the anchor and window filters, have a different true issue (or none), and have a fetched member tagged with the requested issue, wake rows included. `countedUnder` is the true issue and `taggedItemIds` are the tagged fetched members' keys in dispatch order.
- Founded-elsewhere rows are built exactly like `workerSessions` rows but never affect any total, count, `unpriced` or `noLineage`. `lineageRecords` never returns these lineages.

**Records versus snapshots**

- A row with a `feedback` array is read from it, even if it also has `usageEntry`. Otherwise a defined `usageEntry` is read. A row with neither is absent.
- A missing or empty harness on a record or snapshot means `claude-code`. An unreadable snapshot also counts as `claude-code`.
- A lineage with no request records reads its snapshots.
- A lineage with records ignores every snapshot of a harness that has records, because the records already cover that work. Snapshots of a harness with no records still count and are added to the records.
- Request records without a `stepId`, and non-object records, are ignored.
- When both sources count, the combined fold has these properties:
  - It is `unreadable` if the snapshots are unreadable, else `unpriced` if either part is unpriced, else `complete`.
  - Its tokens are the sum of both parts, or null when unreadable. Its cost is the sum only when complete.
  - Its unpriced models are the distinct union, records first.
  - Its `byModel` covers the records only.
  - Its harness, model and effort labels all come from the snapshot part only if the snapshot cost is strictly greater than the records' priced cost; otherwise they come from the records.
- `harnessReading.reported` is always true with records. Without records it is true only if a readable snapshot actually names a harness, so the `claude-code` default does not count. `deltaSummed` is true only when an opencode delta snapshot is counted, never because of opencode records.

**Adding up request records**

- Each request is priced on its own. One unpriced request makes the whole fold `unpriced` with a null cost, while tokens are still summed. Records are never `unreadable`.
- "Latest" record means by `at`, then `updatedAt`, then `requestId`, with missing times earliest. Input order never matters.
- The model label is the model with the largest priced cost among models with at least one priced request, ties going to the one used latest. With nothing priced it is the latest record's model. Harness and effort are always the latest record's, so the labels may come from different requests.
- `byModel` is ordered by priced cost descending, ties going to the most recently used model. A model's `costUsd` is null if any of its requests is unpriced. A missing model is `null` in `byModel` but `unknown` in the unpriced list.
- `lastItemId` is the latest record's `itemId` as a string, or null.
- With records, `lastIndex` is the position of the row that posted the latest record, matched on any of `id`, `_id` or `loopId`. If that row is not present it is the last row. If a counted snapshot row sits later, that row is used. With no rows it is null.

**Incompleteness**

- A lineage with no missing true member is never incomplete. Nor is a lineage read only from records.
- Otherwise a lineage with missing members is incomplete when any of these holds, judged on the snapshots that still count:
  - the snapshots have no usage or are unreadable;
  - an opencode delta is counted;
  - a missing member has no dispatch time;
  - a missing member was dispatched strictly after the row holding the running total in force.

**Sessions and totals**

- A session's `dispatchedAt` and `durationMs` are based on the earliest fetched member, even though `kind` is the true base kind. This is intended, so that a lineage straddling the window is not dated weeks back.
- `durationMs` runs from that dispatch to the derived completion, and is null when either is missing or the result is negative.
- Session status is decided in this order: no usage, unreadable, incomplete, figure. A no-usage or unreadable lineage is counted as such even when its `incomplete` flag is also true.
- `telemetry` is false only for no usage. No-usage and unreadable sessions have null harness, model, effort and cost.
- An incomplete session keeps its labels, tokens and `byModel` but has a null `costUsd`. Its unpriced models still go into `unpriced`.
- Session `byModel` and `dispatches` are filled only when the lineage is read purely from records, and are null otherwise. `dispatches` also needs `perDispatch` to be exactly `true`.
- `pricedUsd` sums only complete lineages that are not incomplete, never a partial one.
- `totalUsd` is `pricedUsd` plus the app calls' `costUsd`. It is null if no lineage is reported, or if any lineage is unpriced, without telemetry, unreadable or incomplete, or if the app calls have any `unpricedCalls`.
- No lineages gives `noLineage: true`, `pricedUsd: 0` and `totalUsd: null`, never a confirmed zero.
- The app cost affects `totalUsd` only. `appCalls` is the caller's `appSummary` as given.
- Incomplete lineages have no count of their own in the result; they show only through the session flag and the null total.
- A complete cost of 0 is a real figure and is returned as 0. Unknown values are null, never 0 or an empty list, apart from a dispatch's `requests: 0`.
- `lineageFigureOf` takes `rows` as the lineage as given, with no membership check and no incompleteness. For a combined records-and-snapshots lineage that is unreadable it still returns the labels, unlike a session.

**Per-dispatch split**

- `dispatches` has one entry for every true member, including unfetched ones, in dispatch order. `kind` defaults to `custom`.
- Every request belongs to exactly one dispatch, normally the row its `itemId` names by any of that row's ids. If two rows share an id, the earlier dispatch owns it.
- A request made strictly before its posting row was dispatched was posted late. It moves to the latest dispatch at or before the request's time, or stays with its posting row if there is none. A request or posting row without a time never causes a move.
- A request whose posting row is not in the lineage goes to the latest dispatch at or before its time, or else to the first dispatch.
- Among dispatches with equal times, "latest" is the one later in dispatch order.
- Each dispatch's cost, tokens, `byModel` and `model` follow the request-record rules above, applied to its own requests.
- `firstRequestAt` and `lastRequestAt` are the earliest and latest `at` of the requests the dispatch owns after any moves, and null when none has a time.
- A dispatch with no requests has `requests: 0` and null `byModel`, `tokens`, `costUsd`, `model`, `firstRequestAt` and `lastRequestAt`.