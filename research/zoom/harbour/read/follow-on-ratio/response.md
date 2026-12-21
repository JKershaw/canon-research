## Surface

This module is a pure computation (no network, clock, files or environment) of the follow-on task ratio: follow-up tasks filed per verified-done task, over an absolute time window. It takes raw issue detail payloads exactly as `GET /api/proxy/issues/{id}` returns them. It returns the ratio, companion readings, the definition used and diagnostics. ES module, with the licence header `SPDX-License-Identifier: AGPL-3.0-or-later`.

**Issue fields read**
- `id` (UUID), `identifier`, `createdAt`, `completedAt`, `state.type`, `trashed`, `parent.id`, `children[].id`.
- `relations[]`: outgoing, `{type, relatedIssue: {id, identifier}}`.
- `inverseRelations[]`: `{type, issue: {id, identifier}}`.

**Imports**
- `./utils/time.js`: `toEpochMs(value)` turns an ISO string, Date or epoch number into epoch ms, and gives a non-finite or null result when unreadable. It is used for every timestamp.
- `./records/plan-facts.js`:
  - `PLAN_RECORDS_SINCE` is the default coverage instant.
  - `planCoverageAt(completedAt, since)` returns `{covered, reason}` and says whether plan records cover that completion.
- `./records/verdict-facts.js`: `VERDICT_RECORDS_SINCE` is used only inside the review-ledger text below.

**`isVerifiedDone(issue)` → boolean**
Says whether an issue counts as verified done.

**`countFollowOns(source, peerIndex, options = {})` → `{peers, unresolvedPeers, relationsSeen}`**
Finds the qualifying follow-ons of one done task.
- `peerIndex` is a Map of issue id to issue payload. Anything else is treated as empty.
- `options` is `{relationTypes, maturityDays}`, with the same defaults as below.
- Each peer is `{id, identifier, createdAt, direction, type, sharesParent, withinMaturity}`. `direction` is `'outgoing'` or `'inverse'`.
- A missing or non-object source gives an empty result with zero counts.

**`computeFollowOnRatio(issues = [], options = {})` → result**
Computes everything. Callers pass every issue they read, not only completed ones, because the others supply peers' `createdAt`.

Options:
- `windowStart`, `windowEnd`, `asOf`: required.
- `maturityDays`: default 7.
- `minDenominator`: default 30.
- `minNumerator`: default 33.
- `relationTypes`: default `['related', 'blocks']`.
- `planFacts`: Map of issue identifier to `{measured, everPlanned, reason}`.
- `planRecordsSince`: default `PLAN_RECORDS_SINCE`.
- `skipped`: array of ids, or a count, that the reader could not fetch.
- `codeVersion`: passed through, or `null`.

A "reading" is `{numerator, denominator, distinctPeers, ratio, sufficient}`. The result has these keys:
- `ratio`, `numerator`, `denominator`, `distinctPeers`, `sufficient`: the headline reading, flattened.
- `minDenominator`, `minNumerator`: the floors in effect.
- `window`: `{windowStart, windowEnd, asOf, bounds}`.
- `definition`: `{pinnedOn, relationTypesCounted, excluded, numeratorRule, denominatorRule, numeratorCounting, relationDirection, maturityDays, plannedRule, plannedCoverageFrom, reviewLedger}`.
- `arms`: readings `{causalUnion, causalOutgoing, sharedParentExcluded}`.
- `matured7d`, `planScoped`, `primary`: readings.
- `diagnostics`: `{inWindowCompletions, meanRelationsPerCompleted, pctWithAnyRelation, pctWithReviewLedger, pctWithReviewLedgerReason, pctPlanned, plannedMeasured, plannedNotMeasured, plannedNotMeasuredReasons, maturedSources, unresolvedPeers, undated, duplicateInputs, skipped}`.
- `completeness`: `{attempted, read, skipped, complete}`.
- `scale`: `{totalIssues, totalCompleted}`.
- `codeVersion`.

**`__internal`**
An object exposing internals for tests:
- Constants: `COUNTED_RELATION_TYPES`, `MATURITY_DAYS`, `MIN_DENOMINATOR`, `MIN_NUMERATOR`, `MS_PER_DAY`.
- `requireInstant(value, name)` → epoch ms, or throws.
- `rate(part, whole)` → number or null.
- `textOf(issue)` → the string description followed by each string comment `body`, joined with newlines. The computation does not use it.
- `nonGlobal(pattern)` → an equivalent regex without the `g` and `y` flags. It returns the same object if neither flag is set or the value is not a RegExp, and never mutates the caller's regex. The computation does not use it.
- `plannedOf(issue, completedAt, planFacts, since)` → `{measured: true, planned}` or `{measured: false, reason}`.
- `peerOf(relation)` → peer stub or null.
- `buildPeerIndex(issues)` → Map by id.
- `dedupeById(issues)` → `{issues, duplicates}`.
- `typeCounted(relation, types)` → boolean.
- `reading(sources, keepPeer, floors)` → a reading. `sources` are objects with a `peers` array, `keepPeer(peer, source)` is a filter, and `floors` is `{minDenominator, minNumerator}`.

## Rules

**Window and errors**
- Each required instant must be a parseable string or a Date. Numbers are rejected even though `toEpochMs` accepts them. Nothing defaults to the current time.
- Instants are checked in the order `windowStart`, `windowEnd`, `asOf`. The error is `follow-on-ratio: <name> must be a parseable ISO instant (got <value as JSON>)`.
- If `windowEnd` is equal to or before `windowStart`, throw `follow-on-ratio: windowEnd must be after windowStart (got <windowStart as JSON> → <windowEnd as JSON>)`.
- The window includes its start and excludes its end.
- `window` echoes the three supplied values unchanged, with `bounds` set to `[windowStart, windowEnd)`.
- Apart from these errors, malformed rows and fields are tolerated and surfaced in diagnostics where a counter exists.

**Denominator**
- Verified done means `state.type` is exactly `completed` and `trashed` is not `true`. Do not use the helpers in `lib/providers/state-map.js`: they also admit canceled and duplicate issues.
- Repeated issue ids are dropped on entry, keeping the first, and counted in `duplicateInputs`. Rows without a non-empty string id pass through without deduplication.
- A completed issue with an unreadable `completedAt` is counted in `undated` and `totalCompleted`, but enters no reading.

**Follow-ons**
- Relation types are compared after trimming and lower-casing, and a peer's `type` is reported in that form. `computeFollowOnRatio` also normalises the supplied `relationTypes` this way and reports the normalised list in `relationTypesCounted`. `countFollowOns` uses its supplied list as given.
- The peer stub is `relatedIssue` if present, otherwise `issue`, whichever list the relation came from.
- Outgoing relations are processed before inverse ones. A peer counts once per source, and its first occurrence sets `direction` and `type`.
- `relationsSeen` counts every relation element of a counted type, before any exclusion. Self-links, children, repeats and unidentifiable peers are therefore included.
- The source itself, its children and peers without a string id are skipped without being counted as unresolved.
- A peer that is missing from the index, or whose indexed `createdAt` is unreadable, adds one to `unresolvedPeers` per source and is never counted as a follow-on. The relation stub's own `createdAt` is not used as a fallback.
- A peer qualifies only if it was created strictly after the source's completion. If the source's completion is unreadable, nothing qualifies.
- A peer's `identifier` comes from the indexed issue, then the relation stub, then `null`. Its `createdAt` is the indexed value unchanged.
- `sharesParent` is true only when the source has a parent id and the indexed peer has the same one.
- `withinMaturity` is true when the peer was created no later than completion plus `maturityDays`, inclusive.

**Readings**
- `numerator` sums qualifying peers across sources, so a peer shared by two sources counts twice. `distinctPeers` counts unique peer ids.
- Every ratio, mean and `pct` value is an unrounded fraction, not a percentage. It is `null`, never 0, when there is nothing to divide by.
- `sufficient` requires both the denominator and the numerator to be at or above their floors.
- The headline equals `arms.causalUnion`: all in-window sources and all qualifying peers.
- `causalOutgoing` keeps only peers with direction `outgoing`. `sharedParentExcluded` drops peers with `sharesParent`. Both keep the full denominator.
- A source is matured when its completion plus `maturityDays` is at or before `windowEnd`.
- `matured7d` uses matured sources and only peers within maturity. The key keeps its name whatever `maturityDays` is.
- `planScoped` uses planned sources and all their qualifying peers.
- `primary` uses sources that are both planned and matured, and only peers within maturity.

**Planned status**
- Planned status comes only from `planFacts`, never from ticket text.
- Check coverage first. If the completion is not covered, the source is not measured, with the reason `planCoverageAt` gives.
- If it is covered but its facts are absent, are not marked measured, or `planFacts` is not a Map, the source is not measured. The reason is the facts' own `reason`, or `plan facts not read for this issue`.
- A measured source is planned only when `everPlanned` is exactly `true`.
- Unmeasured sources are left out of the planned readings and out of the `pctPlanned` denominator. They are never treated as unplanned.
- `plannedNotMeasuredReasons` maps each reason string to its number of sources.
- An explicit `null` for `planRecordsSince` is passed through and does not trigger the default. `plannedCoverageFrom` reports the value in effect.

**Diagnostics and completeness**
- `inWindowCompletions` is the headline denominator. `meanRelationsPerCompleted` is total `relationsSeen` over it, and `pctWithAnyRelation` is the share of sources with `relationsSeen` above zero.
- `pctWithReviewLedger` is always `null`. `pctWithReviewLedgerReason` and `definition.reviewLedger` both hold this text, with the imported value substituted: `not measured: retired in LIN-4519 (P6). It read the review summary from comment text, which the measures no longer read. Verdicts are records, which begin at <VERDICT_RECORDS_SINCE>; no current report consumes this diagnostic.`
- The skipped count is the array's length or the finite number supplied, otherwise 0.
- `completeness.read` is the raw input length before deduplication. `attempted` is that plus skipped, and `complete` is true only when skipped is 0. This is advisory and never blocks a result.
- `scale.totalIssues` is the row count after deduplication. `totalCompleted` counts verified-done issues after deduplication, whatever the window.

**Fixed `definition` text**
- `pinnedOn`: `LIN-1600`
- `excluded`, in order: `duplicate relations`, `sub-issues (children)`, `reopens`
- `numeratorRule`: `peer.createdAt > source.completedAt`
- `denominatorRule`: `state.type === 'completed'`
- `numeratorCounting`: `qualifying peers summed per source; distinctPeers reported alongside (LIN-1600 §6(i) open)`
- `relationDirection`: `union of outgoing + inverse, deduped by peer id (LIN-1600 §6(ii) open)`
- `plannedRule`: `the task has, or had, a plan record or a piece (records; LIN-4504)`

**Naming**
- Use "follow-on", never "follow-up", in identifiers. `followUpTo` already names an unrelated session-resume feature in this project.