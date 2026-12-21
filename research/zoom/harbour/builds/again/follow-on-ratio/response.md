I haven't run or tested this module. The comments mark where I settled something the definition left open.

```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Follow-on task ratio: follow-on tasks filed per verified-done task, over an
 * absolute time window.
 *
 * Pure computation: no network, clock, files or environment. Input is raw issue
 * detail payloads exactly as `GET /api/proxy/issues/{id}` returns them. Malformed
 * rows and fields are tolerated and surfaced in diagnostics; only an unusable
 * window throws.
 *
 * Naming: always "follow-on" here. `followUpTo` already names an unrelated
 * session-resume feature in this project.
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
  'not measured: retired in LIN-4519 (P6). It read the review summary from comment text, ' +
  'which the measures no longer read. Verdicts are records, which begin at ' +
  `${VERDICT_RECORDS_SINCE}; no current report consumes this diagnostic.`;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const asArray = (value) => (Array.isArray(value) ? value : []);

const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);

/** The object's id when it is a non-empty string, otherwise null. */
function idOf(value) {
  const id = value?.id;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** Epoch ms, or null when the value is missing or unreadable. */
function readInstant(value) {
  if (value === null || value === undefined) return null;
  const ms = toEpochMs(value);
  return Number.isFinite(ms) ? ms : null;
}

/** JSON for error messages; never throws on values JSON cannot represent. */
function asJson(value) {
  try {
    return String(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

function normaliseType(type) {
  return typeof type === 'string' ? type.trim().toLowerCase() : '';
}

/**
 * Epoch ms of a required instant. Numbers are rejected even though `toEpochMs`
 * accepts them, and nothing defaults to the current time.
 */
function requireInstant(value, name) {
  const ms = typeof value === 'string' || value instanceof Date ? readInstant(value) : null;
  if (ms === null) {
    throw new Error(
      `follow-on-ratio: ${name} must be a parseable ISO instant (got ${asJson(value)})`,
    );
  }
  return ms;
}

/** Unrounded fraction, or null (never 0) when there is nothing to divide by. */
function rate(part, whole) {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return part / whole;
}

/** Description and comment bodies as one string. Not used by the computation. */
function textOf(issue) {
  return [issue?.description, ...asArray(issue?.comments).map((comment) => comment?.body)]
    .filter((text) => typeof text === 'string')
    .join('\n');
}

/** Equivalent regex without the stateful flags. Not used by the computation. */
function nonGlobal(pattern) {
  if (!(pattern instanceof RegExp) || !(pattern.global || pattern.sticky)) return pattern;
  return new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
}

// ---------------------------------------------------------------------------
// Issues and relations
// ---------------------------------------------------------------------------

/**
 * Whether an issue counts as verified done. Deliberately does not use the
 * helpers in `lib/providers/state-map.js`: they also admit canceled and
 * duplicate issues.
 */
export function isVerifiedDone(issue) {
  return issue?.state?.type === 'completed' && issue.trashed !== true;
}

/** Drops repeated ids, keeping the first. Rows without a usable id pass through. */
function dedupeById(issues) {
  const seen = new Set();
  const kept = [];
  let duplicates = 0;
  for (const issue of asArray(issues)) {
    const id = idOf(issue);
    if (id !== null) {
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

/** Map of issue id to payload; the first row wins, as in `dedupeById`. */
function buildPeerIndex(issues) {
  const index = new Map();
  for (const issue of asArray(issues)) {
    const id = idOf(issue);
    if (id !== null && !index.has(id)) index.set(id, issue);
  }
  return index;
}

/** The peer stub of a relation, whichever list the relation came from. */
function peerOf(relation) {
  const stub = relation?.relatedIssue ?? relation?.issue;
  return stub !== null && typeof stub === 'object' ? stub : null;
}

/** `types` is compared as given; only the relation's own type is normalised. */
function typeCounted(relation, types) {
  const type = normaliseType(relation?.type);
  return type !== '' && asArray(types).includes(type);
}

/**
 * Finds the qualifying follow-ons of one done task.
 *
 * @param {object} source issue payload
 * @param {Map<string, object>} peerIndex issue id to payload
 * @param {{relationTypes?: string[], maturityDays?: number}} [options]
 * @returns {{peers: object[], unresolvedPeers: number, relationsSeen: number}}
 */
export function countFollowOns(source, peerIndex, options = {}) {
  const result = { peers: [], unresolvedPeers: 0, relationsSeen: 0 };
  if (source === null || typeof source !== 'object') return result;

  const relationTypes = Array.isArray(options?.relationTypes)
    ? options.relationTypes
    : COUNTED_RELATION_TYPES;
  const maturityMs = finiteOr(options?.maturityDays, MATURITY_DAYS) * MS_PER_DAY;
  const index = peerIndex instanceof Map ? peerIndex : new Map();

  const completedMs = readInstant(source.completedAt);
  const sourceParentId = idOf(source.parent);

  // Ids that must not be considered (again): the source, its children, and
  // every peer already handled for this source, resolved or not.
  const handled = new Set([idOf(source), ...asArray(source.children).map(idOf)]);

  const directions = [
    ['outgoing', source.relations],
    ['inverse', source.inverseRelations],
  ];

  for (const [direction, relations] of directions) {
    for (const relation of asArray(relations)) {
      if (!typeCounted(relation, relationTypes)) continue;
      result.relationsSeen += 1;

      const stub = peerOf(relation);
      const id = idOf(stub);
      if (id === null || handled.has(id)) continue;
      handled.add(id);

      const indexed = index.get(id);
      const createdMs = readInstant(indexed?.createdAt);
      if (createdMs === null) {
        // The stub's own createdAt is deliberately not a fallback.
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
        sharesParent: sourceParentId !== null && idOf(indexed.parent) === sourceParentId,
        withinMaturity: createdMs <= completedMs + maturityMs,
      });
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Planned status and readings
// ---------------------------------------------------------------------------

/**
 * Planned status from plan records only, never from ticket text. Coverage is
 * checked first: facts about a completion the records do not cover say nothing.
 */
function plannedOf(issue, completedAt, planFacts, since) {
  const coverage = planCoverageAt(completedAt, since);
  if (!coverage.covered) return { measured: false, reason: coverage.reason };

  const facts = planFacts instanceof Map ? planFacts.get(issue?.identifier) : undefined;
  if (facts?.measured !== true) {
    return { measured: false, reason: facts?.reason || PLAN_FACTS_NOT_READ };
  }
  return { measured: true, planned: facts.everPlanned === true };
}

/** One reading over `sources`, counting the peers that `keepPeer` accepts. */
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
const differentParentPeer = (peer) => !peer.sharesParent;
const peerWithinMaturity = (peer) => peer.withinMaturity;

function skippedCount(skipped) {
  return Array.isArray(skipped) ? skipped.length : finiteOr(skipped, 0);
}

/** Number of sources per not-measured reason, as a plain object. */
function tallyReasons(unmeasured) {
  const counts = new Map();
  for (const { plan } of unmeasured) {
    const reason = String(plan.reason);
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

// ---------------------------------------------------------------------------
// The computation
// ---------------------------------------------------------------------------

/**
 * Computes the follow-on ratio, its companion readings and diagnostics.
 *
 * Pass every issue that was read, not only completed ones: the others supply
 * their `createdAt` as peers.
 *
 * @param {object[]} [issues] raw issue detail payloads
 * @param {object} [options]
 * @param {string|Date} options.windowStart inclusive
 * @param {string|Date} options.windowEnd exclusive
 * @param {string|Date} options.asOf when the issues were read; echoed back
 * @param {number} [options.maturityDays]
 * @param {number} [options.minDenominator]
 * @param {number} [options.minNumerator]
 * @param {string[]} [options.relationTypes]
 * @param {Map<string, {measured: boolean, everPlanned: boolean, reason?: string}>} [options.planFacts]
 *   keyed by issue identifier
 * @param {*} [options.planRecordsSince] an explicit null is passed through
 * @param {Array|number} [options.skipped] ids, or a count, that could not be fetched
 * @param {*} [options.codeVersion]
 */
export function computeFollowOnRatio(issues = [], options = {}) {
  const {
    windowStart,
    windowEnd,
    asOf,
    planFacts,
    planRecordsSince = PLAN_RECORDS_SINCE,
    codeVersion,
  } = options ?? {};

  const startMs = requireInstant(windowStart, 'windowStart');
  const endMs = requireInstant(windowEnd, 'windowEnd');
  requireInstant(asOf, 'asOf');
  if (endMs <= startMs) {
    throw new Error(
      'follow-on-ratio: windowEnd must be after windowStart ' +
        `(got ${asJson(windowStart)} → ${asJson(windowEnd)})`,
    );
  }

  const maturityDays = finiteOr(options.maturityDays, MATURITY_DAYS);
  const floors = {
    minDenominator: finiteOr(options.minDenominator, MIN_DENOMINATOR),
    minNumerator: finiteOr(options.minNumerator, MIN_NUMERATOR),
  };
  const relationTypes = (
    Array.isArray(options.relationTypes) ? options.relationTypes : COUNTED_RELATION_TYPES
  )
    .map(normaliseType)
    .filter((type) => type !== '');

  const rawIssues = asArray(issues);
  const { issues: rows, duplicates } = dedupeById(rawIssues);
  const peerIndex = buildPeerIndex(rows);
  const completed = rows.filter(isVerifiedDone);

  // One entry per verified-done task completed inside the window.
  const sources = [];
  let undated = 0;
  for (const issue of completed) {
    const completedMs = readInstant(issue.completedAt);
    if (completedMs === null) {
      undated += 1;
      continue;
    }
    if (completedMs < startMs || completedMs >= endMs) continue;
    sources.push({
      ...countFollowOns(issue, peerIndex, { relationTypes, maturityDays }),
      matured: completedMs + maturityDays * MS_PER_DAY <= endMs,
      plan: plannedOf(issue, issue.completedAt, planFacts, planRecordsSince),
    });
  }

  const matured = sources.filter((source) => source.matured);
  const planMeasured = sources.filter((source) => source.plan.measured);
  const planUnmeasured = sources.filter((source) => !source.plan.measured);
  const planned = planMeasured.filter((source) => source.plan.planned);
  const plannedAndMatured = planned.filter((source) => source.matured);

  const causalUnion = reading(sources, anyPeer, floors);

  const relationsSeen = sources.reduce((sum, source) => sum + source.relationsSeen, 0);
  const unresolvedPeers = sources.reduce((sum, source) => sum + source.unresolvedPeers, 0);
  const withAnyRelation = sources.filter((source) => source.relationsSeen > 0).length;

  const skipped = skippedCount(options.skipped);

  return {
    ...causalUnion,
    minDenominator: floors.minDenominator,
    minNumerator: floors.minNumerator,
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
      sharedParentExcluded: reading(sources, differentParentPeer, floors),
    },
    // The key keeps its name whatever `maturityDays` is.
    matured7d: reading(matured, peerWithinMaturity, floors),
    planScoped: reading(planned, anyPeer, floors),
    primary: reading(plannedAndMatured, peerWithinMaturity, floors),
    diagnostics: {
      inWindowCompletions: sources.length,
      meanRelationsPerCompleted: rate(relationsSeen, sources.length),
      pctWithAnyRelation: rate(withAnyRelation, sources.length),
      pctWithReviewLedger: null,
      pctWithReviewLedgerReason: REVIEW_LEDGER_NOT_MEASURED,
      pctPlanned: rate(planned.length, planMeasured.length),
      plannedMeasured: planMeasured.length,
      plannedNotMeasured: planUnmeasured.length,
      plannedNotMeasuredReasons: tallyReasons(planUnmeasured),
      maturedSources: matured.length,
      unresolvedPeers,
      undated,
      duplicateInputs: duplicates,
      skipped,
    },
    // Advisory: an incomplete read never blocks a result.
    completeness: {
      attempted: rawIssues.length + skipped,
      read: rawIssues.length,
      skipped,
      complete: skipped === 0,
    },
    scale: {
      totalIssues: rows.length,
      totalCompleted: completed.length,
    },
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

Choices I made where the definition was open:

- **Invalid numeric options:** a non-finite `maturityDays`, `minDenominator` or `minNumerator` falls back to its default. The result reports the value actually used.
- **Invalid `relationTypes`:** a value that isn't an array falls back to the default list. An empty array is honoured and counts nothing. Blank or non-string entries are dropped from the normalised list.
- **Empty-string peer ids:** these are treated as unidentifiable, so they are skipped and not counted as unresolved.
- **Children:** only the source's own `children[]` list excludes a peer. A peer whose `parent.id` points at the source but is missing from that list still counts.