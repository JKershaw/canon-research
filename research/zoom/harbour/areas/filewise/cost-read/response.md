## Surface

This module is the single place where worker cost is read. It turns dispatch rows plus per-request usage records into per-lineage figures and totals. A lineage is a set of dispatch rows sharing one step anchor. It has no store, clock or network access of its own: the only outside read is through the `requestSource` passed in.

### Input shapes

**Dispatch row**
- Ids: `id` (formatted rows), `_id` (raw docs) or `loopId` (run-page rows).
- Other fields: `stepId`, `status`, `abort`, `kind`, `issueIdentifier`, `dispatchedAt` (Date, string or null), `followUpTo`.
- Usage comes from either a `feedback` array, or `usageEntry` (the last usage entry, or null).

**Request record**
- `stepId` (the lineage anchor), `itemId` (the posting row), `at`, `harness`, plus the model, token and cost fields that `foldRequestUsage` reads.

**`requestSource`** (the loader in `lib/request-usage-loader.js`, passed in, not imported)
- Must have the functions `forRows` and `forAnchors`. Only `forRows(rows, { urlKey })` is called, or `forRows(rows, {})` for instance-wide reads. It gives a promise of request records.

### Exports

**`async readCost(params) → figures`**: loads the request records once and returns summed figures. Params:
- `fetchedRows` (default `[]`): usage-bearing rows, in the order lineages should be listed.
- `identityRows` (default `[]`): array, or promise of one. Scalar rows covering every member of each lineage.
- `requestSource`: required.
- `urlKey`: required unless `instanceWide: true`.
- `appSummary`: call-log summary with `costUsd` and `unpricedCalls`.
- `issueIdentifier`, `windowStart` (Date, number or string), `selectAnchors` (Set of strings): optional filters.
- `outcomes`: optional Map from anchor to `{status, statusMs, ticketMarkers}`.
- `perDispatch` (boolean): build the per-dispatch split.
- `foundedElsewhere` (boolean): also report lineages founded on another issue.

It resolves to:
- `pricedUsd: number`
- `totalUsd: number|null`
- `unpriced: string[]` (distinct model names)
- `noTelemetryCount: number`, `unreadableCount: number`
- `noLineage: boolean`
- `workerSessions: Session[]`
- `appCalls: Object`
- `foundedElsewhere?: Session[]`, each with `countedUnder` and `taggedItemIds: string[]` added last

`Session` is `{stepId, kind, dispatchedAt, harness, model, effort, costUsd, durationMs, tokens, byModel, dispatches, telemetry, incomplete}`.
- `byModel` is null or an array of `{model, requests, tokens, costUsd}`.
- `dispatches` is null or an array of `{itemId, kind, dispatchedAt, followUpTo, byModel, requests, tokens, costUsd, firstRequestAt, lastRequestAt, model}`.

**`readCostOverRecords(params, records) → figures`**: synchronous core of `readCost` over records already held; `identityRows` must be an array. For the read's own module and tests.

**`async lineageRecords(params) → LineageRecord[]`**: same loading arguments and filters as `readCost`; returns one record per selected lineage.

**`lineageRecordsOverRecords(params, records) → LineageRecord[]`**: its synchronous core.

`LineageRecord` has:
- `anchor`
- `issueIdentifier`: the true issue, or null
- `baseKind`
- `lastActivity`: ISO string or null
- `members`: fetched members in dispatch order
- `requests`: the lineage's request records, `[]` if none
- `fold`
- `harnessReading`: `{reported, deltaSummed}`
- `missing`: true members that were not fetched
- `incomplete`: boolean
- `status`, `statusMs`, `ticketMarkers`: from `outcomes`; null, null and `[]` otherwise

**`lineageUsageOf(memberRows, records) → {fold, snapshot, states, harnessReading}`**: decides whether a lineage is read from request records, usage snapshots or both. `memberRows` are in dispatch order. `snapshot` is the fold over the snapshots that still count. `states` are the per-row usage states after ignored snapshots are set to absent.

**`lineageFigure(record) → {costUsd, fullyPriced, completeness}`**: the figure of one `LineageRecord`.

**`lineageFigureOf(rows, { records }) → {costUsd, fullyPriced, completeness, lastIndex, harness, model, effort, tokens}`**: synchronous figure for rows already known to be one lineage, in dispatch order. `lastIndex` is the position in `rows` of the row the figure sits on, or null.

**`usageStateOf(row) → {state: 'absent'|'unreadable'|'present', usage: Object|null}`**: one row's usage snapshot, in either row shape. Legacy, for old snapshot rows only; removable no earlier than 2026-12-04.

**`harnessOf(usage) → string`**: the `harness` of a record or snapshot, `'claude-code'` when falsy or when `usage` is absent.

**`anchorsOfRows(rows) → Set<string>`**: the anchors of the rows, for use as `selectAnchors`. Skips non-objects and rows with a null anchor.

### Project imports

- `./step-membership.js`
  - `groupLineageMembership(rows)`: returns a Map from anchor to `{members, issueIdentifier}`, with members in dispatch order. It decides membership, founder and true issue.
  - `byDispatchOrder`: sort comparator for rows; rows with no time sort last. Used to order the per-dispatch split.
- `./step-state.js`
  - `stepKeyOf(row)`: a row's anchor or null. Used only by `anchorsOfRows`.
- `./session-telemetry.js`
  - `readRowUsage(feedback)`: usage state from a feedback array (its last usage entry).
  - `readUsageEntry(entry)`: usage state from one entry; null gives absent.
- `./row-usage.js`
  - `foldLineageUsage(states)`: the snapshot fold, `{completeness, tokens, costUsd, unpricedModels, lastIndex, last: {harness, model, effort}}`. `completeness` is `'no-usage'`, `'unreadable'`, `'unpriced'` or `'complete'`; `last` may be null.
  - `countedRowsOf(states)`: `{snapshot, deltas}`. `snapshot` is the running total in force (with `index`, a position in the states) or null; `deltas` are the counted opencode deltas.
  - `sumTokens([a, b])`: adds token objects.
- `./request-usage-fold.js`
  - `foldRequestUsage(records)`: the records fold. It has `source: 'records'`, `completeness`, `tokens`, `costUsd`, `unpricedModels`, `lastItemId`, `last`, `byModel` (entries with `model`, `requests`, `tokens`, `costUsd`, `pricedUsd` and internal counts) and `missingRowsCanChangeFigure: false`.
- `./dispatch-terminal.js`
  - `mergeLineageFeedback(baseFeedback, otherMembers, anchor, baseDispatchedAtIso)`: merged feedback for the lineage.
  - `deriveCompletedAt(mergedFeedback)`: completion instant or null.
- `./utils/time.js`
  - `toEpochMs(value)`: epoch milliseconds, or null when unusable.
- `./cost-read-calls.js`
  - `appCallsOf([])`: the empty call summary, used when no `appSummary` is given.

## Rules

**Loading arguments**

- `readCost` and `lineageRecords` make these checks in this order, before reading anything. Each failure is a `TypeError` (a rejected promise), with `<entry>` being the function name:
  - `requestRows` present as an own key, even if undefined: `<entry>: requestRows is not accepted (LIN-4226). Pass requestSource (the request-usage loader, lib/request-usage-loader.js) and urlKey; the read loads its own records.`
  - `requestSource` missing, or lacking either `forRows` or `forAnchors`: `<entry>: requestSource is required (LIN-4226). Pass the request-usage loader (lib/request-usage-loader.js); the read never reads snapshots instead.`
  - `instanceWide` is exactly `true` and `urlKey` is not undefined: `<entry>: pass urlKey or instanceWide: true, not both (LIN-4226).`
  - Not instance-wide and `urlKey` is falsy: `<entry>: urlKey or instanceWide: true is required (LIN-4226). A scoped read names its workspace.`
- `forRows` is called exactly once per call, with the original `fetchedRows`, synchronously before anything is awaited, so it runs in parallel with an `identityRows` promise.
- `readCostOverRecords` and `lineageRecordsOverRecords` both throw `TypeError` `lineageRecordsOverRecords: records is required (LIN-4226)` when `records` is not an array.
- `lineageFigureOf` throws `TypeError` `lineageFigureOf: requestRows is not accepted (LIN-4226). Pass records: this lineage's request records.` when that key is present. It then throws `lineageFigureOf: records is required (LIN-4226). Pass this lineage's request records, or [] on purpose when there are none.` when `records` is not an array.

**Row identity**

- A row's posting keys are `id`, then `_id`, then `loopId`, skipping null and undefined, as strings. The first is its key. The order matters. The step key is deliberately not a posting key.
- Rows are de-duplicated by key: a later row replaces an earlier one but keeps the earlier one's position. Rows with no key are all kept, after the keyed ones. Non-object rows are dropped.
- True membership comes from `identityRows` followed by `fetchedRows`, de-duplicated together. A lineage the identity lookup missed therefore still has its fetched members, and the fetched copy of a row wins.
- A member is missing when its key is not among the fetched keys. A row with no key always counts as missing, even if fetched.

**Selecting lineages**

- Only lineages with a fetched member are reported, in the order the fetched rows first name them.
- `issueIdentifier` is compared strictly with the true issue. Only `undefined` turns the filter off; `null` selects lineages with no issue.
- `windowStart` keeps a lineage when any true member, fetched or not, was dispatched at or after it. Members with no time do not qualify. If `windowStart` is absent or unparseable, no window filter applies, so lineages with no times are kept.
- `baseKind` is the kind of the earliest true member and `lastActivity` is the dispatch time of the latest true member, fetched or not. A missing kind reads as `'custom'`.
- Request records are matched to lineages by their `stepId` as a string. Non-object records and those with a falsy `stepId` are ignored.

**Records or snapshots**

- A row with a `feedback` array is read from it even if it also has `usageEntry`. A row with neither is absent.
- A lineage with no request records uses the snapshot fold unchanged.
- When a lineage has request records, snapshots of every harness that has records are ignored, because the records already cover that work. Snapshots of a harness with no records still count. An unreadable snapshot belongs to `claude-code` for this purpose.
- If no snapshot usage remains, the fold is the records fold. Otherwise the two are combined with `source: 'records+snapshots'`:
  - Completeness is `unreadable` if the snapshots are unreadable, else `unpriced` if either part is unpriced, else `complete`.
  - Tokens are the sum, or null when unreadable. Cost is the sum only when complete, else null.
  - Unpriced models are the distinct union, records first. `byModel` and `lastItemId` come from the records.
  - Labels (`harness`, `model`, `effort`) come from the snapshots only when their cost is strictly greater than the records' summed `pricedUsd` and the snapshots have labels. A null snapshot cost weighs 0, and ties go to the records.
- With records, `fold.lastIndex` is the later of two positions: the row whose posting keys include the records fold's `lastItemId`, and the snapshot fold's `lastIndex`. If no row matches `lastItemId`, the last row stands in for it. It is null when there are no rows.
- `harnessReading.reported` is always true with records. Without records it is true only if some present snapshot names a harness. `deltaSummed` is true only when an opencode delta snapshot is actually counted.

**Incomplete lineages**

- A lineage with no missing members is never incomplete, and neither is one read from records only.
- Otherwise it is incomplete when any of these holds for the snapshots that still count:
  - their fold is `no-usage` or `unreadable`;
  - a delta is counted;
  - a missing member has no dispatch time;
  - a missing member was dispatched strictly after the running total in force.

**Sessions and totals**

- A session's `dispatchedAt` is the earliest fetched member's, although `kind` is the true base kind. This mismatch is intended: using the founder's time would stretch durations to before the window.
- `durationMs` runs from that dispatch time to the derived completion time. It is null when either is missing or the result is negative.
- Session branches are tried in this order:
  - `no-usage`: null labels and cost, `telemetry: false`; adds to `noTelemetryCount`.
  - `unreadable`: null labels and cost, `telemetry: true`; adds to `unreadableCount`.
  - incomplete: labels and tokens shown, cost null, `telemetry: true`.
  - otherwise: labels and the fold's cost, `telemetry: true`.
- The first two branches still carry the lineage's own `incomplete` flag, and contribute no unpriced models. Incomplete lineages do contribute their unpriced models to `unpriced`.
- No count of incomplete lineages is returned; it only makes `totalUsd` null.
- Empty-string labels become null in sessions.
- `byModel` is filled only when the fold's source is exactly `'records'`, and exposes only its four listed fields. Snapshot-only and combined lineages get null.
- `dispatches` is filled only for those same lineages, and only when `perDispatch` is exactly `true`.
- `pricedUsd` sums only lineages that are complete and not incomplete. It never includes a partial figure.
- `totalUsd` is `pricedUsd` plus the app summary's `costUsd`. It is null if there are no lineages, or any lineage is unpriced, without telemetry, unreadable or incomplete, or the app summary has unpriced calls. No lineages must not read as $0.
- `appCalls` is the given `appSummary` unchanged. App cost never enters `pricedUsd`.
- `lineageFigure` reports completeness `'incomplete'` for an incomplete record, otherwise the fold's. Cost is null unless the lineage is complete; a complete $0 is a real 0.
- `lineageFigureOf` drops non-object records but does not check that rows or records belong to the lineage. It still returns `tokens` when the cost is withheld as unpriced.

**Per-dispatch split**

- There is one entry per true dispatch, including missing members, in dispatch order. Every request record belongs to exactly one entry.
- A record goes to the entry whose posting keys include its `itemId`. If two entries share a key, the earlier entry owns it.
- Exception: if the record's `at` is strictly before that dispatch's time, it moves to the latest entry dispatched at or before `at`, or stays put if there is none. A record or posting row with no time never triggers a move.
- A record whose `itemId` matches no entry goes to the latest entry dispatched at or before its `at`, else to the first entry.
- "Latest" means last in dispatch order, so equal times resolve to the later entry.
- Each entry's figures and `model` come from the records fold over its own records; `model` is that fold's `last.model`.
- An entry with no records has `requests: 0` and null `byModel`, `tokens`, `costUsd`, `firstRequestAt`, `lastRequestAt` and `model`. It is unknown, not zero.
- `firstRequestAt` and `lastRequestAt` are the earliest and latest `at` of the records the entry ends up owning, as ISO strings, ignoring records with no time.

**Founded elsewhere**

- This applies only when the flag is exactly `true` and `issueIdentifier` is neither undefined nor null. Otherwise the `foundedElsewhere` key is absent from the result, not empty.
- It lists fetched lineages whose true issue differs but which have at least one fetched member tagged with the requested issue. The anchor and window filters still apply.
- `countedUnder` is the true issue or null. `taggedItemIds` are the keys of the tagged fetched members in dispatch order, leaving out rows with no key.
- These sessions follow the same branches as `workerSessions` but add nothing to any total, count, `unpriced` or `noLineage`. All other output is identical with or without the flag.
- `lineageRecords` and `lineageRecordsOverRecords` never return these lineages, even with the flag.