```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Follow-on task ratio: follow-up tasks filed per verified-done task, over an
 * absolute time window.
 *
 * Pure computation: no network, clock, files or environment. Input is raw issue
 * detail payloads exactly as `GET /api/proxy/issues/{id}` returns them. Every
 * instant that affects the answer (`windowStart`, `windowEnd`, `asOf`) is
 * supplied by the caller, so the same input always gives the same result.
 */

import { toEpochMs } from './utils/time.js';
import { PLAN_RECORDS_SINCE, planCoverageAt } from './records/plan-facts.js';
import { VERDICT_RECORDS_SINCE } from './records/verdict-facts.js';

const MS_PER_DAY = 86_400_000;
const MATURITY_DAYS = 7;
const MIN_DENOMINATOR = 30;
const MIN_NUMERATOR = 33;
const COUNTED_RELATION_TYPES = Object.freeze(['related', 'blocks']);

/** Date the definition below was fixed. Change it whenever a counting rule changes. */
const DEFINITION_PINNED_ON = '2026-12-21';

const WINDOW_BOUNDS = '[windowStart, windowEnd)';

const REVIEW_LEDGER_TEXT =
  'Not measured here: issue payloads do not carry the review ledger. '
  + `Verdict records begin at ${VERDICT_RECORDS_SINCE}; earlier completions have none, `
  + 'and a missing record must not be read as a missing review.';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const isObject = (value) => value !== null && typeof value === 'object';
const listOf = (value) => (Array.isArray(value) ? value : []);
const hasId = (value) => isObject(value) && typeof value.id === 'string' && value.id !== '';

/** Epoch ms, or null when the value is missing or unreadable. */
function epochOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const ms = toEpochMs(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Epoch ms for a required instant. Throws when it is missing or unreadable. */
function requireInstant(value, name) {
  const ms = epochOrNull(value);
  // The second check rejects finite numbers outside the range a Date can hold.
  if (ms === null || Number.isNaN(new Date(ms).getTime())) {
    throw new TypeError(`${name} must be a readable instant (ISO string, Date or epoch ms)`);
  }
  return ms;
}

function nonNegative(value, name, fallback) {
  const chosen = value ?? fallback;
  if (typeof chosen !== 'number' || !Number.isFinite(chosen) || chosen < 0) {
    throw new TypeError(`${name} must be a non-negative finite number`);
  }
  return chosen;
}

function relationTypeList(value) {
  const chosen = value ?? COUNTED_RELATION_TYPES;
  if (!Array.isArray(chosen) && !(chosen instanceof Set)) {
    throw new TypeError('relationTypes must be an array of relation type names');
  }
  return [...new Set(chosen)];
}

function skippedCount(value) {
  if (value === null || value === undefined) return 0;
  if (Array.isArray(value)) return new Set(value).size;
  if (Number.isInteger(value) && value >= 0) return value;
  throw new TypeError('skipped must be an array of ids or a non-negative integer');
}

/** part / whole, or null when there is no meaningful quotient. */
function rate(part, whole) {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return part / whole;
}

/** Percentage from 0 to 100, or null when the whole is empty. */
function percent(part, whole) {
  const value = rate(part * 100, whole);
  return value;
}

/** Description and comment bodies as one string. Not used by the computation. */
function textOf(issue) {
  return [issue?.description, ...listOf(issue?.comments).map((comment) => comment?.body)]
    .filter((part) => typeof part === 'string')
    .join('\n');
}

/**
 * Equivalent regex without the stateful `g` and `y` flags. Never mutates the
 * caller's regex. Not used by the computation.
 */
function nonGlobal(pattern) {
  if (!(pattern instanceof RegExp) || !(pattern.global || pattern.sticky)) return pattern;
  return new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
}

// ---------------------------------------------------------------------------
// Issues and relations
// ---------------------------------------------------------------------------

/**
 * Whether an issue counts as verified done: in a completed state, not trashed.
 * A done issue without a readable `completedAt` is still done; it cannot be
 * placed in a window, so the computation reports it as `undated`.
 */
export function isVerifiedDone(issue) {
  return isObject(issue) && issue.state?.type === 'completed' && !issue.trashed;
}

/** The issue at the far end of a relation in either direction, or null. */
function peerOf(relation) {
  if (!isObject(relation)) return null;
  if (hasId(relation.relatedIssue)) return relation.relatedIssue;
  if (hasId(relation.issue)) return relation.issue;
  return null;
}

function typeCounted(relation, types) {
  const type = relation?.type;
  if (typeof type !== 'string') return false;
  if (types instanceof Set) return types.has(type);
  return Array.isArray(types) && types.includes(type);
}

/** Map of id to payload. The first payload for an id wins, as in dedupeById. */
function buildPeerIndex(issues) {
  const index = new Map();
  for (const issue of listOf(issues)) {
    if (hasId(issue) && !index.has(issue.id)) index.set(issue.id, issue);
  }
  return index;
}

/**
 * Keeps the first payload for each id. Non-object entries are dropped; issues
 * without an id are kept, since nothing shows that they are duplicates.
 */
function dedupeById(issues) {
  const seen = new Set();
  const kept = [];
  let duplicates = 0;
  for (const issue of listOf(issues)) {
    if (!isObject(issue)) continue;
    if (hasId(issue)) {
      if (seen.has(issue.id)) {
        duplicates += 1;
        continue;
      }
      seen.add(issue.id);
    }
    kept.push(issue);
  }
  return { issues: kept, duplicates };
}

/** Whether one issue is the direct parent of the other. */
function isParentOrChild(source, peer) {
  const lists = (parent, child) =>
    listOf(parent.children).some((entry) => hasId(entry) && entry.id === child.id);
  return (
    (hasId(source.parent) && source.parent.id === peer.id)
    || (hasId(peer.parent) && peer.parent.id === source.id)
    || lists(source, peer)
    || lists(peer, source)
  );
}

/**
 * Finds the qualifying follow-ons of one done task: issues linked by a counted
 * relation type, in either direction, and created strictly after the task was
 * completed. Each peer appears once, however many relations link it. Outgoing
 * relations are read first, so a peer linked both ways is 'outgoing'.
 *
 * - `relationsSeen` counts all relation entries, of any type.
 * - `unresolvedPeers` counts counted-type peers whose creation time is unknown,
 *   so they could be neither accepted nor rejected.
 */
export function countFollowOns(source, peerIndex, options = {}) {
  if (!isObject(source)) return { peers: [], unresolvedPeers: 0, relationsSeen: 0 };

  const types = relationTypeList(options?.relationTypes);
  const maturityDays = nonNegative(options?.maturityDays, 'maturityDays', MATURITY_DAYS);
  const index = peerIndex instanceof Map ? peerIndex : new Map();

  const links = [
    ...listOf(source.relations).map((relation) => ({ relation, direction: 'outgoing' })),
    ...listOf(source.inverseRelations).map((relation) => ({ relation, direction: 'inverse' })),
  ];
  const relationsSeen = links.length;

  // Without a completion time, "filed afterwards" cannot be decided.
  const completedMs = epochOrNull(source.completedAt);
  if (completedMs === null) return { peers: [], unresolvedPeers: 0, relationsSeen };

  const maturesMs = completedMs + maturityDays * MS_PER_DAY;
  const seen = new Set();
  const peers = [];
  let unresolvedPeers = 0;

  for (const { relation, direction } of links) {
    if (!typeCounted(relation, types)) continue;

    const stub = peerOf(relation);
    if (stub === null) {
      unresolvedPeers += 1;
      continue;
    }
    if (stub.id === source.id || seen.has(stub.id)) continue;
    seen.add(stub.id);

    const peer = index.get(stub.id);
    const createdMs = epochOrNull(peer?.createdAt);
    if (createdMs === null) {
      unresolvedPeers += 1;
      continue;
    }
    if (createdMs <= completedMs || peer.trashed || isParentOrChild(source, peer)) continue;

    peers.push({
      id: stub.id,
      identifier: peer.identifier ?? stub.identifier ?? null,
      createdAt: peer.createdAt,
      direction,
      type: relation.type,
      sharesParent:
        hasId(source.parent) && hasId(peer.parent) && source.parent.id === peer.parent.id,
      withinMaturity: createdMs <= maturesMs,
    });
  }

  return { peers, unresolvedPeers, relationsSeen };
}

// ---------------------------------------------------------------------------
// Planning facts and readings
// ---------------------------------------------------------------------------

/**
 * Whether a done task was ever planned, or why that is unknown. An unknown is
 * never reported as "not planned".
 */
function plannedOf(issue, completedAt, planFacts, since) {
  const coverage = planCoverageAt(completedAt, since);
  if (!coverage?.covered) {
    return { measured: false, reason: coverage?.reason ?? 'outside_plan_record_coverage' };
  }
  if (!(planFacts instanceof Map)) {
    return { measured: false, reason: 'plan_facts_not_supplied' };
  }
  const fact = planFacts.get(issue?.identifier);
  if (!isObject(fact)) {
    return { measured: false, reason: 'no_plan_fact_for_issue' };
  }
  if (fact.measured !== true || typeof fact.everPlanned !== 'boolean') {
    return { measured: false, reason: fact.reason ?? 'plan_fact_not_measured' };
  }
  return { measured: true, planned: fact.everPlanned };
}

/**
 * One reading over a set of sources. The numerator counts (source, peer) pairs;
 * `distinctPeers` counts each peer once across all sources.
 */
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
  const ratio = rate(numerator, denominator);
  return {
    numerator,
    denominator,
    distinctPeers: distinct.size,
    ratio,
    sufficient:
      ratio !== null
      && denominator >= floors.minDenominator
      && numerator >= floors.minNumerator,
  };
}

function describeDefinition({ relationTypes, maturityDays, sinceMs }) {
  return {
    pinnedOn: DEFINITION_PINNED_ON,
    relationTypesCounted: [...relationTypes],
    excluded: [
      'relation types not listed in relationTypesCounted',
      'peers created at or before the completion of the source task',
      'peers created after asOf',
      'direct parents and children of the source task',
      'trashed issues, as source or as peer',
      'self-relations',
      'peers whose creation time is unknown (reported as unresolvedPeers)',
    ],
    numeratorRule:
      'Issues linked to a denominator task by a counted relation type, created strictly after '
      + 'that task was completed and no later than asOf. The matured7d and primary readings '
      + `also require creation within ${maturityDays} days of the completion.`,
    denominatorRule:
      'Issues in a completed state, not trashed, with completedAt inside the window and no '
      + `later than asOf. matured7d keeps those completed at least ${maturityDays} days before `
      + 'asOf; planScoped keeps those measured as planned; primary requires both.',
    numeratorCounting:
      'Source-peer pairs: a peer counts once per source task however many relations link them, '
      + 'and once for each source task it follows. distinctPeers counts each peer once overall.',
    relationDirection:
      'Both directions (relations and inverseRelations). A peer linked both ways is outgoing. '
      + 'The causalOutgoing arm keeps outgoing only.',
    maturityDays,
    plannedRule:
      'A task is planned when its plan fact is measured and everPlanned is true. Tasks outside '
      + 'plan-record coverage or without a measured fact are left out, not counted as unplanned.',
    plannedCoverageFrom: new Date(sinceMs).toISOString(),
    reviewLedger: REVIEW_LEDGER_TEXT,
  };
}

// ---------------------------------------------------------------------------
// Computation
// ---------------------------------------------------------------------------

/**
 * Computes the follow-on ratio, its companion readings, the definition used and
 * diagnostics. Pass every issue that was read, not only completed ones: the
 * others supply the creation times of peers.
 *
 * Throws a TypeError for unreadable options and a RangeError for an empty or
 * reversed window. `asOf` may fall inside the window, giving a partial reading.
 */
export function computeFollowOnRatio(issues = [], options = {}) {
  if (!Array.isArray(issues)) throw new TypeError('issues must be an array of issue payloads');
  const opts = options ?? {};

  const startMs = requireInstant(opts.windowStart, 'windowStart');
  const endMs = requireInstant(opts.windowEnd, 'windowEnd');
  const asOfMs = requireInstant(opts.asOf, 'asOf');
  if (endMs <= startMs) throw new RangeError('windowEnd must be later than windowStart');

  const maturityDays = nonNegative(opts.maturityDays, 'maturityDays', MATURITY_DAYS);
  const floors = {
    minDenominator: nonNegative(opts.minDenominator, 'minDenominator', MIN_DENOMINATOR),
    minNumerator: nonNegative(opts.minNumerator, 'minNumerator', MIN_NUMERATOR),
  };
  const relationTypes = relationTypeList(opts.relationTypes);
  const planRecordsSince = opts.planRecordsSince ?? PLAN_RECORDS_SINCE;
  const sinceMs = requireInstant(planRecordsSince, 'planRecordsSince');
  const skipped = skippedCount(opts.skipped);

  const { issues: unique, duplicates } = dedupeById(issues);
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
    if (completedMs < startMs || completedMs >= endMs || completedMs > asOfMs) continue;

    const found = countFollowOns(issue, peerIndex, { relationTypes, maturityDays });
    sources.push({
      peers: found.peers.filter((peer) => epochOrNull(peer.createdAt) <= asOfMs),
      unresolvedPeers: found.unresolvedPeers,
      relationsSeen: found.relationsSeen,
      matured: completedMs + maturityDays * MS_PER_DAY <= asOfMs,
      plan: plannedOf(issue, issue.completedAt, opts.planFacts, planRecordsSince),
    });
  }

  const everyPeer = () => true;
  const maturePeer = (peer) => peer.withinMaturity;
  const isPlanned = (source) => source.plan.measured && source.plan.planned;

  const maturedSources = sources.filter((source) => source.matured);
  const plannedSources = sources.filter(isPlanned);

  const causalUnion = reading(sources, everyPeer, floors);
  const arms = {
    causalUnion,
    causalOutgoing: reading(sources, (peer) => peer.direction === 'outgoing', floors),
    sharedParentExcluded: reading(sources, (peer) => !peer.sharesParent, floors),
  };

  let relationsTotal = 0;
  let withAnyRelation = 0;
  let unresolvedPeers = 0;
  let plannedMeasured = 0;
  const notMeasuredReasons = new Map();
  for (const source of sources) {
    relationsTotal += source.relationsSeen;
    if (source.relationsSeen > 0) withAnyRelation += 1;
    unresolvedPeers += source.unresolvedPeers;
    if (source.plan.measured) {
      plannedMeasured += 1;
    } else {
      const { reason } = source.plan;
      notMeasuredReasons.set(reason, (notMeasuredReasons.get(reason) ?? 0) + 1);
    }
  }

  return {
    ratio: causalUnion.ratio,
    numerator: causalUnion.numerator,
    denominator: causalUnion.denominator,
    distinctPeers: causalUnion.distinctPeers,
    sufficient: causalUnion.sufficient,
    minDenominator: floors.minDenominator,
    minNumerator: floors.minNumerator,
    window: {
      windowStart: new Date(startMs).toISOString(),
      windowEnd: new Date(endMs).toISOString(),
      asOf: new Date(asOfMs).toISOString(),
      bounds: WINDOW_BOUNDS,
    },
    definition: describeDefinition({ relationTypes, maturityDays, sinceMs }),
    arms,
    matured7d: reading(maturedSources, maturePeer, floors),
    planScoped: reading(plannedSources, everyPeer, floors),
    primary: reading(maturedSources.filter(isPlanned), maturePeer, floors),
    diagnostics: {
      inWindowCompletions: sources.length,
      meanRelationsPerCompleted: rate(relationsTotal, sources.length),
      pctWithAnyRelation: percent(withAnyRelation, sources.length),
      pctWithReviewLedger: null,
      pctWithReviewLedgerReason: REVIEW_LEDGER_TEXT,
      pctPlanned: percent(plannedSources.length, plannedMeasured),
      plannedMeasured,
      plannedNotMeasured: sources.length - plannedMeasured,
      plannedNotMeasuredReasons: Object.fromEntries(notMeasuredReasons),
      maturedSources: maturedSources.length,
      unresolvedPeers,
      undated,
      duplicateInputs: duplicates,
      skipped,
    },
    completeness: {
      attempted: unique.length + skipped,
      read: unique.length,
      skipped,
      complete: skipped === 0,
    },
    scale: {
      totalIssues: unique.length,
      totalCompleted: completed.length,
    },
    codeVersion: opts.codeVersion ?? null,
  };
}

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

I haven't run this or tested it against your project. These are the choices I made where the definition was open; check them against the version it replaces:

- **What counts as a follow-on:** the peer must be created strictly after the source task's completion and no later than `asOf`. Follow-ups filed while the task was still in progress are therefore not counted. This choice affects the ratio most.
- **Excluded peers:** trashed peers and direct parents or children of the source are left out. Peers with an unknown creation time go into `unresolvedPeers`.
- **Numerator:** it counts source-peer pairs, so a peer that follows two done tasks counts twice. `distinctPeers` counts it once.
- **Headline and `primary`:** the headline is the `causalUnion` arm. `primary` covers planned tasks that have matured, counting only peers filed within the maturity period.
- **Window:** it is half-open, `[windowStart, windowEnd)`, and completions after `asOf` are ignored.
- **Verified done:** this means a completed state and not trashed. Done issues without a readable `completedAt` are reported as `undated`.
- **Units:** `pct*` values run from 0 to 100 and nothing is rounded.
- **Bad input:** unreadable options or a non-array `issues` throw an error instead of producing a misleading zero.
- **`pinnedOn`:** I set it to today, 2026-12-21. Change it if the definition was fixed on an earlier date.