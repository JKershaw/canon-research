This is the complete `lib/cost-read.js`. I haven't run it or tested it against the project's real imports.

```js
/**
 * lib/cost-read.js: the single place where worker (agent run) cost is read.
 *
 * Groups dispatch rows into lineages, decides whether each lineage's usage comes
 * from request records or from older usage snapshots, and produces per-lineage
 * figures and overall totals.
 *
 * Apart from the one load through the caller-supplied `requestSource`, this module
 * is pure: no store, files, environment, network or clock, and no input mutation.
 */

import { stepKeyOf, isMember } from './step-state.js';
import { readRowUsage, readUsageEntry } from './session-telemetry.js';
import { foldLineageUsage, countedRowsOf, sumTokens } from './row-usage.js';
import { priceRequest } from './model-pricing.js';
import { mergeLineageFeedback, deriveCompletedAt } from './dispatch-terminal.js';
import { toEpochMs } from './utils/time.js';
import { appCallsOf } from './cost-read-calls.js';

const DEFAULT_HARNESS = 'claude-code';
const DEFAULT_KIND = 'custom';
const UNKNOWN_MODEL = 'unknown';

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

const isObject = (value) => value !== null && typeof value === 'object';

/** Every id a row is known by, as strings. */
function idsOf(row) {
  return [row?.id, row?._id, row?.loopId].filter((id) => id != null).map(String);
}

/** The row's key: the first non-null of `id`, `_id`, `loopId`, or null. */
function rowKeyOf(row) {
  return idsOf(row)[0] ?? null;
}

/** Map key for a row. A row with no id can only ever be the same row as itself. */
function identityOf(row) {
  return rowKeyOf(row) ?? row;
}

/** Key -> row. Later content wins but keeps the earlier position (Map semantics). */
function indexRows(rows) {
  const byKey = new Map();
  for (const row of rows) {
    if (isObject(row)) byKey.set(identityOf(row), row);
  }
  return byKey;
}

/** Ascending `dispatchedAt`, undated rows last, ties in input order. */
function inDispatchOrder(rows) {
  return rows
    .map((row) => ({ row, ms: toEpochMs(row.dispatchedAt) }))
    .sort((a, b) => {
      if (a.ms === b.ms) return 0;
      if (a.ms === null) return 1;
      if (b.ms === null) return -1;
      return a.ms - b.ms;
    })
    .map(({ row }) => row);
}

function isoOf(value) {
  const ms = toEpochMs(value);
  if (ms === null) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The step key of every row that has one, member or not. */
export function anchorsOfRows(rows) {
  const anchors = new Set();
  for (const row of rows ?? []) {
    if (!isObject(row)) continue;
    const anchor = stepKeyOf(row);
    if (anchor != null) anchors.add(anchor);
  }
  return anchors;
}

// ---------------------------------------------------------------------------
// Snapshot usage
// ---------------------------------------------------------------------------

const absentState = () => ({ state: 'absent', usage: null });

/** One row's snapshot usage, from its `feedback` array or its projected `usageEntry`. */
export function usageStateOf(row) {
  if (Array.isArray(row?.feedback)) return readRowUsage(row.feedback);
  if (row?.usageEntry !== undefined) return readUsageEntry(row.usageEntry);
  return absentState();
}

/** The harness of a record or snapshot usage; missing or empty means claude-code. */
export function harnessOf(usage) {
  return usage?.harness || DEFAULT_HARNESS;
}

function harnessOfState(state) {
  return state.state === 'unreadable' ? DEFAULT_HARNESS : harnessOf(state.usage);
}

// ---------------------------------------------------------------------------
// Request records
// ---------------------------------------------------------------------------

function hasStepId(record) {
  return isObject(record) && record.stepId != null && record.stepId !== '';
}

function groupByAnchor(records) {
  const groups = new Map();
  for (const record of records) {
    if (!hasStepId(record)) continue;
    const anchor = String(record.stepId);
    const group = groups.get(anchor);
    if (group) group.push(record);
    else groups.set(anchor, [record]);
  }
  return groups;
}

function compare(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Oldest to latest by `at`, `updatedAt`, `requestId`; missing times are earliest. */
function inRecencyOrder(records) {
  return records
    .map((record) => ({
      record,
      at: toEpochMs(record.at) ?? -Infinity,
      updatedAt: toEpochMs(record.updatedAt) ?? -Infinity,
      requestId: String(record.requestId ?? ''),
    }))
    .sort((a, b) =>
      compare(a.at, b.at)
      || compare(a.updatedAt, b.updatedAt)
      || compare(a.requestId, b.requestId))
    .map(({ record }) => record);
}

/**
 * Add up a non-empty list of request records, each priced on its own.
 * Everything is accumulated in recency order, so input order never matters, not
 * even to floating point rounding.
 *
 * `pricedUsd` is the cost of the priced requests alone, which `costUsd` withholds
 * when any request is unpriced.
 */
function sumRecords(records) {
  const ordered = inRecencyOrder(records);
  const latest = ordered[ordered.length - 1];
  const models = new Map();
  const unpricedModels = new Set();
  let pricedUsd = 0;

  ordered.forEach((record, position) => {
    const model = record.model || null;
    let entry = models.get(model);
    if (!entry) {
      entry = { model, records: [], pricedRequests: 0, pricedUsd: 0, lastUsed: position };
      models.set(model, entry);
    }
    entry.records.push(record);
    entry.lastUsed = position;

    const usd = priceRequest(record);
    if (Number.isFinite(usd)) {
      entry.pricedRequests += 1;
      entry.pricedUsd += usd;
      pricedUsd += usd;
    } else {
      unpricedModels.add(model ?? UNKNOWN_MODEL);
    }
  });

  const byModel = [...models.values()]
    .sort((a, b) => b.pricedUsd - a.pricedUsd || b.lastUsed - a.lastUsed)
    .map((entry) => ({
      model: entry.model,
      requests: entry.records.length,
      tokens: sumTokens(entry.records),
      pricedRequests: entry.pricedRequests,
      pricedUsd: entry.pricedUsd,
      costUsd: entry.pricedRequests === entry.records.length ? entry.pricedUsd : null,
    }));

  // byModel is already in label order; a model with nothing priced cannot win it.
  const topPriced = byModel.find((entry) => entry.pricedRequests > 0);
  const complete = unpricedModels.size === 0;

  return {
    completeness: complete ? 'complete' : 'unpriced',
    tokens: sumTokens(ordered),
    costUsd: complete ? pricedUsd : null,
    pricedUsd,
    unpricedModels: [...unpricedModels],
    last: {
      harness: harnessOf(latest),
      model: topPriced ? topPriced.model : latest.model || null,
      effort: latest.effort ?? null,
    },
    lastItemId: latest.itemId == null ? null : String(latest.itemId),
    byModel,
  };
}

/** Position of the row that posted the latest record, else the last row, else null. */
function postingIndexOf(rows, itemId) {
  if (rows.length === 0) return null;
  const index = itemId === null ? -1 : rows.findIndex((row) => idsOf(row).includes(itemId));
  return index === -1 ? rows.length - 1 : index;
}

function recordsOnlyFold(sum, lastIndex) {
  return {
    source: 'records',
    completeness: sum.completeness,
    tokens: sum.tokens,
    costUsd: sum.costUsd,
    unpricedModels: sum.unpricedModels,
    lastIndex,
    lastItemId: sum.lastItemId,
    last: sum.last,
    byModel: sum.byModel,
    missingRowsCanChangeFigure: false,
  };
}

function combinedFold(sum, snapshot, recordIndex) {
  let completeness = 'complete';
  if (snapshot.completeness === 'unreadable') completeness = 'unreadable';
  else if (sum.completeness === 'unpriced' || snapshot.completeness === 'unpriced') {
    completeness = 'unpriced';
  }

  const snapshotLeads = Number.isFinite(snapshot.costUsd)
    && snapshot.costUsd > sum.pricedUsd
    && snapshot.last != null;

  const lastIndex = recordIndex !== null && Number.isInteger(snapshot.lastIndex)
    ? Math.max(recordIndex, snapshot.lastIndex)
    : recordIndex;

  return {
    source: 'records+snapshots',
    completeness,
    tokens: completeness === 'unreadable'
      ? null
      : sumTokens([sum.tokens, snapshot.tokens].filter(isObject)),
    costUsd: completeness === 'complete' ? sum.costUsd + snapshot.costUsd : null,
    unpricedModels: [...new Set([...sum.unpricedModels, ...(snapshot.unpricedModels ?? [])])],
    lastIndex,
    lastItemId: sum.lastItemId,
    last: snapshotLeads ? snapshot.last : sum.last,
    byModel: sum.byModel,
  };
}

// ---------------------------------------------------------------------------
// One lineage: records versus snapshots
// ---------------------------------------------------------------------------

/**
 * Decide what one lineage's usage is read from. Snapshots of a harness that has
 * records are superseded, because the records already cover that work; snapshots of
 * any other harness still count and are added.
 *
 * @param {Object[]} memberRows the lineage's rows in dispatch order
 * @param {Object[]} records the lineage's request records
 */
export function lineageUsageOf(memberRows, records) {
  const rows = memberRows ?? [];
  const usable = (records ?? []).filter(hasStepId);
  const rowStates = rows.map(usageStateOf);

  if (usable.length === 0) {
    const fold = foldLineageUsage(rowStates);
    return {
      fold,
      snapshot: fold,
      states: rowStates,
      harnessReading: {
        reported: rowStates.some(({ state, usage }) => state === 'present' && Boolean(usage?.harness)),
        deltaSummed: countedRowsOf(rowStates).deltas.length > 0,
      },
    };
  }

  const recorded = new Set(usable.map(harnessOf));
  const states = rowStates.map((state) => (
    state.state !== 'absent' && recorded.has(harnessOfState(state)) ? absentState() : state
  ));
  const snapshot = foldLineageUsage(states);
  const sum = sumRecords(usable);
  const recordIndex = postingIndexOf(rows, sum.lastItemId);

  return {
    fold: snapshot.completeness === 'no-usage'
      ? recordsOnlyFold(sum, recordIndex)
      : combinedFold(sum, snapshot, recordIndex),
    snapshot,
    states,
    harnessReading: {
      reported: true,
      deltaSummed: countedRowsOf(states).deltas.length > 0,
    },
  };
}

/** Whether unfetched members could change the figure read from the fetched ones. */
function isIncomplete({ fold, snapshot, states }, members, missing) {
  if (missing.length === 0 || fold.source === 'records') return false;
  if (snapshot.completeness === 'no-usage' || snapshot.completeness === 'unreadable') return true;

  const counted = countedRowsOf(states);
  if (counted.deltas.length > 0) return true;

  const missingTimes = missing.map((row) => toEpochMs(row.dispatchedAt));
  if (missingTimes.includes(null)) return true;

  const holder = counted.snapshot ? members[counted.snapshot.index] : null;
  const holderMs = holder ? toEpochMs(holder.dispatchedAt) : null;
  return holderMs !== null && missingTimes.some((ms) => ms > holderMs);
}

// ---------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------

function figureOf(completeness, costUsd) {
  const fullyPriced = completeness === 'complete';
  return { costUsd: fullyPriced ? costUsd : null, fullyPriced, completeness };
}

/** The figure of one `LineageRecord`. */
export function lineageFigure(record) {
  const { fold, incomplete } = record;
  return figureOf(incomplete ? 'incomplete' : fold.completeness, fold.costUsd);
}

const hasReadableUsage = (fold) =>
  fold.completeness !== 'no-usage' && fold.completeness !== 'unreadable';

/**
 * The figure for a lineage whose rows the caller already holds in dispatch order.
 * The rows are taken as the whole lineage: no membership check, no incompleteness.
 */
export function lineageFigureOf(rows, options) {
  const given = options ?? {};
  if (Object.hasOwn(given, 'requestRows')) {
    throw new TypeError("lineageFigureOf: requestRows is not accepted (LIN-4226). Pass records: this lineage's request records.");
  }
  if (!Array.isArray(given.records)) {
    throw new TypeError("lineageFigureOf: records is required (LIN-4226). Pass this lineage's request records, or [] on purpose when there are none.");
  }

  const { fold } = lineageUsageOf(rows, given.records);
  return {
    ...figureOf(fold.completeness, fold.costUsd),
    lastIndex: Number.isInteger(fold.lastIndex) && fold.lastIndex >= 0 ? fold.lastIndex : null,
    harness: fold.last?.harness ?? null,
    model: fold.last?.model ?? null,
    effort: fold.last?.effort ?? null,
    tokens: hasReadableUsage(fold) ? fold.tokens ?? null : null,
  };
}

// ---------------------------------------------------------------------------
// Lineages
// ---------------------------------------------------------------------------

/**
 * Group the rows into lineages with at least one fetched member, in the order the
 * fetched rows first name them. Identity comes from both row sets together, with
 * the fetched version of a row winning.
 */
function groupLineages(fetchedRows, identityRows) {
  const fetched = indexRows(fetchedRows);
  const lineages = new Map();
  for (const row of fetched.values()) {
    if (!isMember(row)) continue;
    const anchor = stepKeyOf(row);
    if (anchor != null && !lineages.has(anchor)) lineages.set(anchor, []);
  }

  for (const row of indexRows([...identityRows, ...fetchedRows]).values()) {
    if (isMember(row)) lineages.get(stepKeyOf(row))?.push(row);
  }

  return [...lineages].map(([anchor, rows]) => {
    const trueMembers = inDispatchOrder(rows);
    const isFetched = (row) => fetched.has(identityOf(row));
    const founder = trueMembers.find((row) => row.issueIdentifier && row.kind !== 'wake');
    return {
      anchor,
      trueMembers,
      members: trueMembers.filter(isFetched),
      missing: trueMembers.filter((row) => !isFetched(row)),
      issueIdentifier: founder?.issueIdentifier ?? null,
    };
  });
}

function buildRecord(lineage, requests, outcome) {
  const { anchor, trueMembers, members, missing, issueIdentifier } = lineage;
  const usage = lineageUsageOf(members, requests);
  return {
    anchor,
    issueIdentifier,
    baseKind: trueMembers[0].kind || DEFAULT_KIND,
    lastActivity: isoOf(trueMembers[trueMembers.length - 1].dispatchedAt),
    members,
    requests,
    fold: usage.fold,
    harnessReading: usage.harnessReading,
    missing,
    incomplete: isIncomplete(usage, members, missing),
    status: outcome?.status ?? null,
    statusMs: outcome?.statusMs ?? null,
    ticketMarkers: outcome?.ticketMarkers ?? [],
  };
}

/**
 * Apply the filters and build the records.
 * `selected` holds the reported lineages. `elsewhere` holds those founded under
 * another issue that have a fetched member tagged with the requested one, or is
 * null when not asked for. Entries are `{record, trueMembers}`.
 */
function readLineages(params, records) {
  if (!Array.isArray(records)) {
    throw new TypeError('lineageRecordsOverRecords: records is required (LIN-4226)');
  }
  const { issueIdentifier, selectAnchors, outcomes } = params;
  const windowMs = toEpochMs(params.windowStart ?? null);
  const requestsByAnchor = groupByAnchor(records);

  const inScope = groupLineages(params.fetchedRows ?? [], params.identityRows ?? [])
    .filter(({ anchor, trueMembers }) => {
      if (selectAnchors && !selectAnchors.has(anchor)) return false;
      if (windowMs === null) return true;
      return trueMembers.some((row) => {
        const ms = toEpochMs(row.dispatchedAt);
        return ms !== null && ms >= windowMs;
      });
    });

  const build = (lineage) => ({
    record: buildRecord(
      lineage,
      requestsByAnchor.get(lineage.anchor) ?? [],
      outcomes?.get(lineage.anchor),
    ),
    trueMembers: lineage.trueMembers,
  });

  const selected = inScope
    .filter((lineage) => issueIdentifier === undefined || lineage.issueIdentifier === issueIdentifier)
    .map(build);

  const wantsElsewhere = params.foundedElsewhere === true && issueIdentifier != null;
  const elsewhere = wantsElsewhere
    ? inScope
      .filter((lineage) => lineage.issueIdentifier !== issueIdentifier
        && lineage.members.some((row) => row.issueIdentifier === issueIdentifier))
      .map(build)
    : null;

  return { selected, elsewhere };
}

// ---------------------------------------------------------------------------
// Per-dispatch split
// ---------------------------------------------------------------------------

const publicByModel = (byModel) =>
  byModel.map(({ model, requests, tokens, costUsd }) => ({ model, requests, tokens, costUsd }));

/** Give every request to exactly one of the lineage's true members. */
function splitByDispatch(trueMembers, requests) {
  const times = trueMembers.map((row) => toEpochMs(row.dispatchedAt));
  const owned = trueMembers.map(() => []);

  const indexById = new Map();
  trueMembers.forEach((row, index) => {
    for (const id of idsOf(row)) {
      if (!indexById.has(id)) indexById.set(id, index);
    }
  });

  const latestAtOrBefore = (ms) => (
    ms === null ? -1 : times.findLastIndex((time) => time !== null && time <= ms)
  );

  for (const request of requests) {
    const at = toEpochMs(request.at);
    const posting = request.itemId == null ? undefined : indexById.get(String(request.itemId));
    let owner = posting;
    if (posting === undefined) {
      owner = Math.max(latestAtOrBefore(at), 0);
    } else if (at !== null && times[posting] !== null && at < times[posting]) {
      // Made before its posting row was dispatched, so it was posted late.
      const earlier = latestAtOrBefore(at);
      if (earlier !== -1) owner = earlier;
    }
    owned[owner].push(request);
  }

  return trueMembers.map((row, index) => dispatchOf(row, owned[index]));
}

function dispatchOf(row, requests) {
  const sum = requests.length > 0 ? sumRecords(requests) : null;
  let firstMs = null;
  let lastMs = null;
  for (const request of requests) {
    const at = toEpochMs(request.at);
    if (at === null) continue;
    if (firstMs === null || at < firstMs) firstMs = at;
    if (lastMs === null || at > lastMs) lastMs = at;
  }
  return {
    itemId: rowKeyOf(row),
    kind: row.kind || DEFAULT_KIND,
    dispatchedAt: isoOf(row.dispatchedAt),
    followUpTo: row.followUpTo ?? null,
    byModel: sum ? publicByModel(sum.byModel) : null,
    requests: requests.length,
    tokens: sum ? sum.tokens : null,
    costUsd: sum ? sum.costUsd : null,
    firstRequestAt: isoOf(firstMs),
    lastRequestAt: isoOf(lastMs),
    model: sum ? sum.last.model : null,
  };
}

// ---------------------------------------------------------------------------
// Sessions and totals
// ---------------------------------------------------------------------------

/** From the earliest fetched member's dispatch to the lineage's derived completion. */
function durationOf(anchor, members) {
  const [base, ...others] = members;
  const startMs = toEpochMs(base.dispatchedAt);
  if (startMs === null) return null;
  const feedback = Array.isArray(base.feedback) ? base.feedback : [];
  const merged = mergeLineageFeedback(feedback, others, anchor, isoOf(startMs));
  const endMs = toEpochMs(deriveCompletedAt(merged));
  return endMs === null || endMs < startMs ? null : endMs - startMs;
}

function sessionOf({ record, trueMembers }, perDispatch) {
  const { anchor, fold, members, requests, incomplete } = record;
  const readable = hasReadableUsage(fold);
  const last = readable ? fold.last : null;
  const fromRecords = fold.source === 'records';
  return {
    stepId: anchor,
    kind: record.baseKind,
    // Dated from the earliest FETCHED member on purpose, so that a lineage
    // straddling the window is not dated weeks back.
    dispatchedAt: isoOf(members[0].dispatchedAt),
    harness: last?.harness ?? null,
    model: last?.model ?? null,
    effort: last?.effort ?? null,
    costUsd: lineageFigure(record).costUsd,
    durationMs: durationOf(anchor, members),
    tokens: readable ? fold.tokens ?? null : null,
    byModel: fromRecords ? publicByModel(fold.byModel) : null,
    dispatches: fromRecords && perDispatch === true
      ? splitByDispatch(trueMembers, requests)
      : null,
    telemetry: fold.completeness !== 'no-usage',
    incomplete,
  };
}

/** The synchronous core of `readCost`, over request records already held. */
export function readCostOverRecords(params, records) {
  const given = params ?? {};
  const { selected, elsewhere } = readLineages(given, records);
  const appCalls = given.appSummary ?? appCallsOf([]);

  const unpriced = new Set();
  let pricedUsd = 0;
  let noTelemetryCount = 0;
  let unreadableCount = 0;
  let allPriced = true;

  for (const { record } of selected) {
    const figure = lineageFigure(record);
    if (figure.fullyPriced) pricedUsd += figure.costUsd;
    else allPriced = false;

    // No usage and unreadable are counted as such even when also incomplete.
    if (record.fold.completeness === 'no-usage') noTelemetryCount += 1;
    else if (record.fold.completeness === 'unreadable') unreadableCount += 1;
    else for (const model of record.fold.unpricedModels ?? []) unpriced.add(model);
  }

  const noLineage = selected.length === 0;
  const totalKnown = !noLineage && allPriced && !appCalls.unpricedCalls;

  const result = {
    pricedUsd,
    totalUsd: totalKnown ? pricedUsd + (appCalls.costUsd ?? 0) : null,
    unpriced: [...unpriced],
    noTelemetryCount,
    unreadableCount,
    noLineage,
    workerSessions: selected.map((lineage) => sessionOf(lineage, given.perDispatch)),
    appCalls,
  };

  if (elsewhere) {
    result.foundedElsewhere = elsewhere.map((lineage) => ({
      ...sessionOf(lineage, given.perDispatch),
      countedUnder: lineage.record.issueIdentifier,
      taggedItemIds: lineage.record.members
        .filter((row) => row.issueIdentifier === given.issueIdentifier)
        .map(rowKeyOf)
        .filter((key) => key !== null),
    }));
  }
  return result;
}

/** The synchronous core of `lineageRecords`, over request records already held. */
export function lineageRecordsOverRecords(params, records) {
  // Never reports lineages founded elsewhere, so never builds them either.
  const { selected } = readLineages({ ...params, foundedElsewhere: false }, records);
  return selected.map(({ record }) => record);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

function checkLoadingParams(entry, params) {
  if (Object.hasOwn(params, 'requestRows')) {
    throw new TypeError(`${entry}: requestRows is not accepted (LIN-4226). Pass requestSource (the request-usage loader, lib/request-usage-loader.js) and urlKey; the read loads its own records.`);
  }
  const { requestSource, urlKey, instanceWide } = params;
  if (typeof requestSource?.forRows !== 'function' || typeof requestSource?.forAnchors !== 'function') {
    throw new TypeError(`${entry}: requestSource is required (LIN-4226). Pass the request-usage loader (lib/request-usage-loader.js); the read never reads snapshots instead.`);
  }
  if (instanceWide === true && urlKey !== undefined) {
    throw new TypeError(`${entry}: pass urlKey or instanceWide: true, not both (LIN-4226).`);
  }
  if (instanceWide !== true && !urlKey) {
    throw new TypeError(`${entry}: urlKey or instanceWide: true is required (LIN-4226). A scoped read names its workspace.`);
  }
}

/**
 * Check the arguments, then load the records once. The load starts synchronously,
 * in parallel with a promised `identityRows`.
 */
async function load(entry, params) {
  checkLoadingParams(entry, params);
  const { requestSource, urlKey, instanceWide, fetchedRows = [] } = params;
  const scope = instanceWide === true ? {} : { urlKey };
  const [records, identityRows] = await Promise.all([
    requestSource.forRows(fetchedRows, scope),
    params.identityRows,
  ]);
  return { records, params: { ...params, fetchedRows, identityRows: identityRows ?? [] } };
}

/** Load the request records once and return the figures for the selected lineages. */
export async function readCost(params) {
  const loaded = await load('readCost', params ?? {});
  return readCostOverRecords(loaded.params, loaded.records);
}

/** Load the request records once and return one record per selected lineage. */
export async function lineageRecords(params) {
  const loaded = await load('lineageRecords', params ?? {});
  return lineageRecordsOverRecords(loaded.params, loaded.records);
}
```

Where the definition left something open, I chose the following:

- **Lineage order:** lineages are ordered by their first fetched *member*. An earlier abort or untaken row with the same step key doesn't affect the order.
- **`lastActivity`:** this is null when a lineage has an undated member, because undated rows sort last.
- **Undated running total:** if the row holding the running total has no dispatch time, a dated missing member doesn't make the lineage incomplete.
- **Unusable `windowStart`:** a value that `toEpochMs` can't read is treated as no filter.
- **Unreadable lineages:** they add to `unreadableCount`, but their unpriced models are not added to `unpriced`.
- **App cost:** a null `costUsd` in the app summary counts as 0, unless there are `unpricedCalls`, which make the total null.