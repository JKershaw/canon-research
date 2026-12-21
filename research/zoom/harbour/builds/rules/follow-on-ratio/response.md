```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Follow-on task ratio: tasks filed out of a verified-done task, per
 * verified-done task, over an absolute time window.
 *
 * Pure computation: no network, clock, files or environment. Input is the raw
 * issue detail payload exactly as `GET /api/proxy/issues/{id}` returns it.
 * Malformed rows and fields are tolerated and surfaced in `diagnostics`; only an
 * unusable window throws.
 */

import { toEpochMs } from './utils/time.js';
import { PLAN_RECORDS_SINCE, planCoverageAt } from './records/plan-facts.js';
import { VERDICT_RECORDS_SINCE } from './records/verdict-facts.js';

const COUNTED_RELATION_TYPES = Object.freeze(['related', 'blocks']);
const MATURITY_DAYS = 7;
const MIN_DENOMINATOR = 30;
const MIN_NUMERATOR = 33;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const PLAN_FACTS_NOT_READ = 'plan facts not read for this issue';

const REVIEW_LEDGER_NOT_MEASURED =
  'not measured: retired in LIN-4519 (P6). It read the review summary from comment text, '
  + 'which the measures no longer read. Verdicts are records, which begin at '
  + `${VERDICT_RECORDS_SINCE}; no current report consumes this diagnostic.`;

// --- Small helpers ---------------------------------------------------------

const isObject = (value) => value !== null && typeof value === 'object';
const isId = (value) => typeof value === 'string' && value !== '';
const listOf = (value) => (Array.isArray(value) ? value : []);
const numberOr = (value, fallback) =>
  (typeof value === 'number' && !Number.isNaN(value) ? value : fallback);
const normaliseType = (type) => (typeof type === 'string' ? type.trim().toLowerCase() : '');

/** Epoch ms, or null when the value is missing or unreadable. */
function epochOrNull(value) {
  if (value === null || value === undefined) return null;
  const ms = toEpochMs(value);
  return Number.isFinite(ms) ? ms : null;
}

/** JSON for error messages; never throws in place of the real error. */
function asJson(value) {
  try {
    return String(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

/** Epoch ms of a required instant. Numbers are rejected: their unit is ambiguous. */
function requireInstant(value, name) {
  const acceptable = typeof value === 'string' || value instanceof Date;
  const ms = acceptable ? epochOrNull(value) : null;
  if (ms === null) {
    throw new Error(
      `follow-on-ratio: ${name} must be a parseable ISO instant (got ${asJson(value)})`,
    );
  }
  return ms;
}

/** Unrounded fraction, or null (never 0) when there is nothing to divide by. */
function rate(part, whole) {
  return Number.isFinite(part) && Number.isFinite(whole) && whole > 0 ? part / whole : null;
}

/** Description followed by comment bodies. Not used by the computation. */
function textOf(issue) {
  return [issue?.description, ...listOf(issue?.comments).map((comment) => comment?.body)]
    .filter((text) => typeof text === 'string')
    .join('\n');
}

/** Equivalent regex without the stateful flags. Not used by the computation. */
function nonGlobal(pattern) {
  if (!(pattern instanceof RegExp) || !/[gy]/.test(pattern.flags)) return pattern;
  return new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
}

function skippedCount(skipped) {
  if (Array.isArray(skipped)) return skipped.length;
  return Number.isFinite(skipped) ? skipped : 0;
}

// --- Issues and relations --------------------------------------------------

/**
 * Whether an issue counts as verified done. Deliberately does not use the
 * helpers in lib/providers/state-map.js: they also admit canceled and duplicate
 * issues.
 */
export function isVerifiedDone(issue) {
  return issue?.state?.type === 'completed' && issue.trashed !== true;
}

/** Drops repeated ids, keeping the first. Rows without a usable id pass through. */
function dedupeById(issues) {
  const seen = new Set();
  const kept = [];
  let duplicates = 0;
  for (const issue of listOf(issues)) {
    const id = issue?.id;
    if (isId(id)) {
      if (seen.has(id)) {
        duplicates += 1;
        continue;
      }
      seen.add(id);
    }
    kept.push(issue);
  }
  return { issues: kept, duplicates };
}

/** Map of issue id to payload; the first occurrence of an id wins. */
function buildPeerIndex(issues) {
  const index = new Map();
  for (const issue of listOf(issues)) {
    if (isId(issue?.id) && !index.has(issue.id)) index.set(issue.id, issue);
  }
  return index;
}

/** The issue stub at the far end of a relation, or null. */
function peerOf(relation) {
  const stub = relation?.relatedIssue ?? relation?.issue;
  return isObject(stub) ? stub : null;
}

/** Normalises the relation's type only; `types` is compared as given. */
function typeCounted(relation, types) {
  const type = normaliseType(relation?.type);
  return type !== '' && listOf(types).includes(type);
}

/**
 * Finds the qualifying follow-ons of one done task.
 *
 * @param {object} source issue payload of the done task
 * @param {Map<string, object>} peerIndex issue id to issue payload
 * @param {{relationTypes?: string[], maturityDays?: number}} [options]
 * @returns {{peers: object[], unresolvedPeers: number, relationsSeen: number}}
 */
export function countFollowOns(source, peerIndex, options = {}) {
  const result = { peers: [], unresolvedPeers: 0, relationsSeen: 0 };
  if (!isObject(source)) return result;

  const relationTypes = Array.isArray(options?.relationTypes)
    ? options.relationTypes
    : COUNTED_RELATION_TYPES;
  const maturityMs = numberOr(options?.maturityDays, MATURITY_DAYS) * MS_PER_DAY;
  const index = peerIndex instanceof Map ? peerIndex : new Map();

  const completedMs = epochOrNull(source.completedAt);
  const parentId = source.parent?.id;

  // Ids needing no further look: the source, its children, and peers already met.
  const settled = new Set([source.id, ...listOf(source.children).map((child) => child?.id)]);

  // Outgoing first, so a peer linked both ways is reported as outgoing.
  const directed = [
    ...listOf(source.relations).map((relation) => ['outgoing', relation]),
    ...listOf(source.inverseRelations).map((relation) => ['inverse', relation]),
  ];

  for (const [direction, relation] of directed) {
    if (!typeCounted(relation, relationTypes)) continue;
    result.relationsSeen += 1;

    const stub = peerOf(relation);
    const id = stub?.id;
    if (!isId(id) || settled.has(id)) continue;
    settled.add(id);

    const indexed = index.get(id);
    const createdMs = epochOrNull(indexed?.createdAt);
    if (createdMs === null) {
      result.unresolvedPeers += 1;
      continue;
    }
    if (completedMs === null || createdMs <= completedMs) continue;

    result.peers.push({
      id,
      identifier: indexed.identifier ?? stub.identifier ?? null,
      createdAt: indexed.createdAt,
      direction,
      type: normaliseType(relation.type),
      sharesParent: isId(parentId) && indexed.parent?.id === parentId,
      withinMaturity: createdMs <= completedMs + maturityMs,
    });
  }
  return result;
}

// --- Planned status --------------------------------------------------------

/**
 * Planned status from records only, never from ticket text. A source that
 * cannot be measured says why; it is never treated as unplanned.
 */
function plannedOf(issue, completedAt, planFacts, since) {
  const coverage = planCoverageAt(completedAt, since);
  if (!coverage?.covered) return { measured: false, reason: coverage?.reason };

  const facts = planFacts instanceof Map ? planFacts.get(issue?.identifier) : undefined;
  if (facts?.measured !== true) {
    return { measured: false, reason: facts?.reason || PLAN_FACTS_NOT_READ };
  }
  return { measured: true, planned: facts.everPlanned === true };
}

// --- Readings --------------------------------------------------------------

/** One reading over `sources`, counting only the peers `keepPeer` accepts. */
function reading(sources, keepPeer, floors) {
  const distinct = new Set();
  let numerator = 0;
  for (const source of sources) {
    for (const peer of source.peers) {
      if (!keepPeer(peer, source)) continue;
      numerator += 1;
      distinct.add(peer.id);
    }
  }
  const denominator = sources.length;
  return {
    numerator,
    denominator,
    distinctPeers: distinct.size,
    ratio: rate(numerator, denominator),
    sufficient: denominator >= floors.minDenominator && numerator >= floors.minNumerator,
  };
}

const anyPeer = () => true;
const outgoingPeer = (peer) => peer.direction === 'outgoing';
const unsharedParentPeer = (peer) => !peer.sharesParent;
const peerWithinMaturity = (peer) => peer.withinMaturity;

function tallyReasons(sources) {
  const tally = new Map();
  for (const { plan } of sources) {
    tally.set(plan.reason, (tally.get(plan.reason) ?? 0) + 1);
  }
  return Object.fromEntries(tally);
}

/**
 * Computes the follow-on ratio, its companion readings and diagnostics.
 *
 * Pass every issue that was read, not only completed ones: the others supply
 * the `createdAt` of peers.
 *
 * @param {object[]} issues raw issue detail payloads
 * @param {object} options `windowStart`, `windowEnd` and `asOf` are required
 */
export function computeFollowOnRatio(issues = [], options = {}) {
  const {
    windowStart,
    windowEnd,
    asOf,
    planFacts,
    // Only undefined takes the default; an explicit null is passed through.
    planRecordsSince = PLAN_RECORDS_SINCE,
    skipped,
    codeVersion,
  } = options ?? {};

  const startMs = requireInstant(windowStart, 'windowStart');
  const endMs = requireInstant(windowEnd, 'windowEnd');
  requireInstant(asOf, 'asOf');
  if (endMs <= startMs) {
    throw new Error(
      'follow-on-ratio: windowEnd must be after windowStart '
      + `(got ${asJson(windowStart)} → ${asJson(windowEnd)})`,
    );
  }

  const maturityDays = numberOr(options.maturityDays, MATURITY_DAYS);
  const maturityMs = maturityDays * MS_PER_DAY;
  const floors = {
    minDenominator: numberOr(options.minDenominator, MIN_DENOMINATOR),
    minNumerator: numberOr(options.minNumerator, MIN_NUMERATOR),
  };
  const relationTypes = (
    Array.isArray(options.relationTypes) ? options.relationTypes : COUNTED_RELATION_TYPES
  ).map(normaliseType).filter((type) => type !== '');

  const rows = listOf(issues);
  const { issues: unique, duplicates } = dedupeById(rows);
  const peerIndex = buildPeerIndex(unique);
  const completed = unique.filter(isVerifiedDone);

  let undated = 0;
  const sources = [];
  for (const issue of completed) {
    const completedMs = epochOrNull(issue.completedAt);
    if (completedMs === null) {
      undated += 1;
      continue;
    }
    if (completedMs < startMs || completedMs >= endMs) continue;
    sources.push({
      ...countFollowOns(issue, peerIndex, { relationTypes, maturityDays }),
      matured: completedMs + maturityMs <= endMs,
      plan: plannedOf(issue, issue.completedAt, planFacts, planRecordsSince),
    });
  }

  const maturedSources = sources.filter((source) => source.matured);
  const measuredSources = sources.filter((source) => source.plan.measured);
  const unmeasuredSources = sources.filter((source) => !source.plan.measured);
  const plannedSources = measuredSources.filter((source) => source.plan.planned);
  const plannedMaturedSources = plannedSources.filter((source) => source.matured);

  const causalUnion = reading(sources, anyPeer, floors);
  const sumOf = (key) => sources.reduce((total, source) => total + source[key], 0);
  const skippedTotal = skippedCount(skipped);

  return {
    ...causalUnion,
    ...floors,
    window: { windowStart, windowEnd, asOf, bounds: '[windowStart, windowEnd)' },
    definition: {
      pinnedOn: 'LIN-1600',
      relationTypesCounted: relationTypes,
      excluded: ['duplicate relations', 'sub-issues (children)', 'reopens'],
      numeratorRule: 'peer.createdAt > source.completedAt',
      denominatorRule: "state.type === 'completed'",
      numeratorCounting:
        'qualifying peers summed per source; distinctPeers reported alongside (LIN-1600 §6(i) open)',
      relationDirection:
        'union of outgoing + inverse, deduped by peer id (LIN-1600 §6(ii) open)',
      maturityDays,
      plannedRule: 'the task has, or had, a plan record or a piece (records; LIN-4504)',
      plannedCoverageFrom: planRecordsSince,
      reviewLedger: REVIEW_LEDGER_NOT_MEASURED,
    },
    arms: {
      causalUnion,
      causalOutgoing: reading(sources, outgoingPeer, floors),
      sharedParentExcluded: reading(sources, unsharedParentPeer, floors),
    },
    // The key keeps its name whatever maturityDays is.
    matured7d: reading(maturedSources, peerWithinMaturity, floors),
    planScoped: reading(plannedSources, anyPeer, floors),
    primary: reading(plannedMaturedSources, peerWithinMaturity, floors),
    diagnostics: {
      inWindowCompletions: sources.length,
      meanRelationsPerCompleted: rate(sumOf('relationsSeen'), sources.length),
      pctWithAnyRelation: rate(
        sources.filter((source) => source.relationsSeen > 0).length,
        sources.length,
      ),
      pctWithReviewLedger: null,
      pctWithReviewLedgerReason: REVIEW_LEDGER_NOT_MEASURED,
      pctPlanned: rate(plannedSources.length, measuredSources.length),
      plannedMeasured: measuredSources.length,
      plannedNotMeasured: unmeasuredSources.length,
      plannedNotMeasuredReasons: tallyReasons(unmeasuredSources),
      maturedSources: maturedSources.length,
      unresolvedPeers: sumOf('unresolvedPeers'),
      undated,
      duplicateInputs: duplicates,
      skipped: skippedTotal,
    },
    // Advisory only: an incomplete read never blocks a result.
    completeness: {
      attempted: rows.length + skippedTotal,
      read: rows.length,
      skipped: skippedTotal,
      complete: skippedTotal === 0,
    },
    scale: { totalIssues: unique.length, totalCompleted: completed.length },
    codeVersion: codeVersion ?? null,
  };
}

/** Internals exposed for tests only. */
export const __internal = {
  COUNTED_RELATION_TYPES,
  MATURITY_DAYS,
  MIN_DENOMINATOR,
  MIN_NUMERATOR,
  MS_PER_DAY,
  requireInstant,
  rate,
  textOf,
  nonGlobal,
  plannedOf,
  peerOf,
  buildPeerIndex,
  dedupeById,
  typeCounted,
  reading,
};
```

I haven't run this or tested it against the project. Where the definition was open, I chose the following:

- **Bad option values:** a `maturityDays` or floor that isn't a number, or a `relationTypes` that isn't an array, falls back to its default. The result reports the value actually used.
- **Relation types:** non-string and blank entries in `relationTypes` are dropped from the normalised list.
- **Empty peer ids:** a peer whose id is an empty string is treated as having no id, so it is skipped and not counted as unresolved.
- **Children:** a source's children are identified only from its own `children[]` list. A peer that names the source as its parent but is missing from that list is not excluded.
- **`asOf`:** it is validated and echoed back, but it doesn't filter anything, because no rule gives it a role.