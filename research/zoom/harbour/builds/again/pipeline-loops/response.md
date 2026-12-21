I haven't run this or tested it against your project.

```js
// lib/pipeline-loops.js
//
// Joins dispatch rows (live queue + history archive) with agent-status entries
// into "Loop" records, one per dispatch attempt, and groups Loops into "runs":
// an autopilot with its workers, a follow-up thread, or a standalone dispatch.
//
// Everything except the store-reading functions is pure (the row-admission
// warnings aside).

import { buildSessionTelemetry, parseHeartbeats, parseDecision } from './session-telemetry.js';
import {
  _findLastDecision,
  correlateDecisionCase,
  deriveLoopFacingFacts,
} from './digest-feedback.js';
import { READ_HORIZON_MS, TASK_LIFE_HORIZON } from './read-horizon.js';
import { isSessionTarget } from './dispatch-targets.js';
import { toEpochMs } from './utils/time.js';
import { isEndedState, membership, stepViewOfLoop, STEP_STATE_WORDS } from './step-state.js';

export { isDecisionAnswerEntry, isDecisionLifecycleStampEntry } from './digest-feedback.js';

const LOOKBACK_MS = READ_HORIZON_MS;
const AUTOPILOT_KIND = 'autopilot';
const WAKE_KIND = 'wake';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/** Code-unit comparison, so ordering never depends on the process locale. */
function compareStrings(a, b) {
  const left = String(a);
  const right = String(b);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Ascending dispatchedAt, then loopId. An unparseable time counts as 0. */
function compareLoops(a, b) {
  const diff = (toEpochMs(a.dispatchedAt) ?? 0) - (toEpochMs(b.dispatchedAt) ?? 0);
  return diff || compareStrings(a.loopId, b.loopId);
}

function toIsoOrNull(value) {
  const ms = toEpochMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

function pushTo(map, key, value) {
  const bucket = map.get(key);
  if (bucket) bucket.push(value);
  else map.set(key, [value]);
}

/** Stable chronological copy, undated entries first. */
function chronological(entries) {
  return entries
    .map((entry) => ({ entry, ms: toEpochMs(entry?.timestamp) ?? -Infinity }))
    .sort((a, b) => {
      if (a.ms === b.ms) return 0;
      return a.ms < b.ms ? -1 : 1;
    })
    .map(({ entry }) => entry);
}

function _deriveStage(agentAction, promptName) {
  return agentAction || promptName || 'unknown';
}

/** Timestamp of the first feedback entry that raised `decisionId`, or null. */
export function firstRaisedAt(feedback, decisionId) {
  if (!decisionId) return null;
  for (const entry of asArray(feedback)) {
    if (entry?.kind !== 'decision') continue;
    if (parseDecision(entry.message)?.decision_id === decisionId) {
      return entry.timestamp || null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Agent-status matching
// ---------------------------------------------------------------------------

/**
 * Latest entry by timestamp. Ties keep the first entry; an undated best is
 * always replaced by the next entry, so an all-undated list yields its last.
 */
function pickLatest(entries) {
  let best = null;
  let bestMs = null;
  for (const entry of entries) {
    const ms = toEpochMs(entry.timestamp);
    if (best === null || bestMs === null || (ms !== null && ms > bestMs)) {
      best = entry;
      bestMs = ms;
    }
  }
  return best;
}

/**
 * Picks the agent-status entry that decorates a loop: the latest one linked by
 * dispatchId, else the latest one inside the loop's inclusive time window.
 */
export function _matchAgentStatusToLoop(loop, entries, nowDate) {
  const candidates = asArray(entries).filter(Boolean);

  if (loop.loopId) {
    const linked = candidates.filter((entry) => entry.dispatchId === loop.loopId);
    if (linked.length > 0) return pickLatest(linked);
  }

  if (!loop._dispatchedAtDate) return null;
  // An Invalid Date yields NaN, and comparisons with NaN are always false, so
  // an invalid bound excludes nothing.
  const lowerMs = loop._dispatchedAtDate.getTime();
  const upperDate = loop._upperDate || nowDate;
  const upperMs = upperDate ? upperDate.getTime() : NaN;

  return pickLatest(
    candidates.filter((entry) => {
      const ms = toEpochMs(entry.timestamp);
      return ms !== null && !(ms < lowerMs) && !(ms > upperMs);
    }),
  );
}

// ---------------------------------------------------------------------------
// Row admission
// ---------------------------------------------------------------------------

// This path is polled, and repeated warnings about the same bad rows once
// saturated log ingestion, so each source/reason/id warns once per process.
const warnedMalformed = new Set();

function warnMalformedOnce(source, reason, id) {
  const key = `${source}|${reason}|${String(id)}`;
  if (warnedMalformed.has(key)) return;
  warnedMalformed.add(key);
  console.warn(`pipeline-loops: skipping malformed ${source} item`, id);
}

/** Returns `{ row, source, dispatchedMs }`, or null when the row is dropped. */
function admitRow(row, source, cutoffMs) {
  if (!row || !row.id) {
    warnMalformedOnce(source, 'missing-id', row?.id);
    return null;
  }
  if (!row.issueIdentifier && row.kind !== AUTOPILOT_KIND) {
    if (row.kind !== WAKE_KIND) warnMalformedOnce(source, 'missing-issue', row.id);
    return null;
  }
  const dispatchedMs = toEpochMs(row.dispatchedAt);
  if (dispatchedMs === null) {
    console.warn(`pipeline-loops: skipping ${source} item with invalid dispatchedAt`, row.id);
    return null;
  }
  if (cutoffMs !== null && dispatchedMs < cutoffMs) return null;
  return { row, source, dispatchedMs };
}

// ---------------------------------------------------------------------------
// Facts and telemetry
// ---------------------------------------------------------------------------

/** Telemetry from a stored digest. `usage` and `model` are never read from it. */
function telemetryFromDigest(digest) {
  const source = digest.telemetry ?? {};
  const telemetry = {
    runtime: source.runtime ?? {
      ms: null,
      dispatchedAt: null,
      completedAt: null,
      crossCheck: null,
    },
    metrics: source.metrics ?? [],
    producedArtifacts: source.evidence ?? [],
  };
  if (source.resources != null) telemetry.resources = source.resources;
  if (asArray(source.ticketMarkers).length > 0) telemetry.ticketWalk = source.ticketMarkers;
  if (digest.parkedWait != null) telemetry.parkedWait = digest.parkedWait;
  return telemetry;
}

function factsFromDigest(digest) {
  return {
    terminal: digest.terminal ?? null,
    wake: digest.wake ?? null,
    decision: digest.decision ?? null,
    decisionCase: digest.decisionCase ?? [],
    withdrawal: digest.withdrawal ?? null,
    // undefined means "unknown, do not write" to callers; it is not false.
    withdrawalReversed:
      typeof digest.withdrawalReversed === 'boolean' ? digest.withdrawalReversed : undefined,
    telemetry: telemetryFromDigest(digest),
  };
}

/** Facts come from the row's own feedback only, never from a lineage sibling. */
function factsForRow(row, lean) {
  if (!lean) return deriveLoopFacingFacts(asArray(row.feedback), row.dispatchedAt);
  if (row.feedbackDigest) return factsFromDigest(row.feedbackDigest);
  return deriveLoopFacingFacts([], row.dispatchedAt);
}

/** An aborted step's runtime extends to when the step was stopped. */
function withAbortedRuntime(telemetry, row) {
  if (row.stepState === undefined) return telemetry;
  if ((row.storedStepState ?? row.stepState) !== 'stopped') return telemetry;
  if ((row.outcome || row.stepStatus) !== 'aborted') return telemetry;

  const endMs = toEpochMs(row.stepCompletedAt);
  if (endMs === null) return telemetry;

  const runtime = telemetry?.runtime ?? {};
  const knownEndMs = toEpochMs(runtime.completedAt);
  if (knownEndMs !== null && endMs <= knownEndMs) return telemetry;

  const startMs = toEpochMs(runtime.dispatchedAt) ?? toEpochMs(row.dispatchedAt);
  return {
    ...telemetry,
    runtime: {
      ...runtime,
      ms: startMs === null ? (runtime.ms ?? null) : Math.max(0, endMs - startMs),
      completedAt: new Date(endMs).toISOString(),
      crossCheck: null,
    },
  };
}

// ---------------------------------------------------------------------------
// Lineage
// ---------------------------------------------------------------------------

function mergeLineage(rows, lean) {
  const merged = [];
  for (const row of rows) {
    const entries = lean ? row.feedbackDigest?.telemetry?.metrics : row.feedback;
    for (const entry of asArray(entries)) merged.push(entry);
  }
  const ordered = chronological(merged);
  const metrics = lean ? ordered : asArray(parseHeartbeats(ordered));

  let lastActivityMs = null;
  for (const metric of metrics) {
    const ms = toEpochMs(metric?.timestamp);
    if (ms !== null && (lastActivityMs === null || ms > lastActivityMs)) lastActivityMs = ms;
  }
  return { metrics, lastActivityMs };
}

/** Sets `lineageId` on each admitted item; returns lineageId → merged metrics. */
function resolveLineage(items, lean) {
  const rowsById = new Map(items.map(({ row }) => [row.id, row]));
  const lookup = (id) => rowsById.get(id);

  const members = new Map();
  for (const item of items) {
    item.lineageId = membership(item.row, lookup) || item.row.id;
    pushTo(members, item.lineageId, item.row);
  }

  const lineages = new Map();
  for (const [lineageId, rows] of members) lineages.set(lineageId, mergeLineage(rows, lean));
  return lineages;
}

// ---------------------------------------------------------------------------
// Loop building
// ---------------------------------------------------------------------------

/** Assembles one Loop. The key order is part of the contract. */
function toLoop({ item, iteration, entry, lineage, lean }) {
  const { row, source, lineageId } = item;
  const isHistory = source === 'history';
  const facts = factsForRow(row, lean);
  const { terminal, wake } = facts;
  const resolvedAt = (isHistory && row.resolvedAt) || null;
  const agentAction = entry?.action || null;
  const promptName = row.promptName || null;

  const loop = {
    loopId: row.id,
    issueIdentifier: row.issueIdentifier || null,
    issueId: row.issueId || null,
    issueTitle: row.issueTitle || null,
    issueUrl: row.issueUrl || null,
  };
  if (row.issueSource != null) loop.issueSource = row.issueSource;
  loop.iteration = iteration;
  loop.kind = row.kind || null;
  loop.reportsTo = row.reportsTo || null;
  loop.runId = row.runId || null;
  loop.followUpTo = row.followUpTo || null;
  loop.maxTasks = row.maxTasks ?? null;
  loop.promptName = promptName;
  if (!lean) loop.promptText = row.prompt || null;
  loop.dispatchedAt = row.dispatchedAt || null;
  loop.takenAt = resolvedAt;
  loop.resolvedAt = resolvedAt;
  loop.dispatchedBy = row.dispatchedBy || null;
  loop.target = row.target || null;
  loop.repo = row.repo || null;
  if (row.takenByTokenLabel) loop.machine = row.takenByTokenLabel;
  loop.feedback = !lean && Array.isArray(row.feedback) ? row.feedback : [];
  loop.ownEnd = terminal
    ? { status: terminal.status, at: terminal.entry?.timestamp || null }
    : null;
  loop.wakeMarker = wake?.marker || null;
  loop.waitingMessage = wake?.waitingMessage || null;
  loop.wakeAt = wake?.at || null;
  loop.decision = facts.decision;
  loop.decisionCase = facts.decisionCase;
  loop.withdrawal = facts.withdrawal;
  loop.withdrawalReversed = facts.withdrawalReversed;
  loop.source = source;
  loop.historyStatus = (isHistory && row.status) || null;
  loop.bookkeeping = row.bookkeeping || null;
  loop.agentAction = agentAction;
  loop.agentStatus = entry?.status || null;
  loop.agentSummary = entry?.summary || null;
  loop.agentTimestamp = entry?.timestamp || null;
  loop.agentTokenId = entry?.tokenId || null;
  loop.agentTokenLabel = entry?.tokenLabel || null;
  loop.stage = _deriveStage(agentAction, promptName);
  loop.telemetry = withAbortedRuntime(facts.telemetry, row);
  loop.toolPeak = (lean && row.feedbackDigest?.telemetry?.toolPeak) ?? null;
  if (loop.toolPeak === false) loop.toolPeak = null;
  loop.lineageId = lineageId;
  loop.lineageMetrics = lineage.metrics;
  loop.lineageLastActivityMs = lineage.lastActivityMs;
  if (row.stepState !== undefined) {
    loop.stepState = row.stepState;
    loop.storedStepState = row.storedStepState ?? row.stepState;
    loop.stepWords = row.stepWords ?? null;
    loop.stepStatus = row.outcome || row.stepStatus || null;
    loop.stepCompletedAt = toIsoOrNull(row.stepCompletedAt);
    loop.runState = row.runState ?? null;
    loop.stepLastActivityAt = toIsoOrNull(row.stepLastActivityAt);
  }
  return loop;
}

/** Pure Loop builder: admits rows, orders them per issue and decorates them. */
function _buildLoops({
  liveItems = [],
  historyItems = [],
  agentStatusEntries = [],
  now = new Date(),
  lean = false,
  horizon,
} = {}) {
  if (!(now instanceof Date)) {
    throw new TypeError('pipeline-loops: now must be a Date');
  }
  const cutoffMs = horizon === TASK_LIFE_HORIZON ? null : now.getTime() - LOOKBACK_MS;

  // Map insertion order gives the first-seen issue order, live rows first.
  const groups = new Map();
  const admitAll = (rows, source) => {
    for (const row of asArray(rows)) {
      const item = admitRow(row, source, cutoffMs);
      // An identifier-less row is always a group of its own.
      if (item) pushTo(groups, row.issueIdentifier || Symbol('no-issue'), item);
    }
  };
  admitAll(liveItems, 'live');
  admitAll(historyItems, 'history');

  for (const group of groups.values()) {
    group.sort((a, b) => a.dispatchedMs - b.dispatchedMs || compareStrings(a.row.id, b.row.id));
  }

  const lineages = resolveLineage([...groups.values()].flat(), lean);

  const entriesByDispatch = new Map();
  const entriesByIssue = new Map();
  for (const entry of asArray(agentStatusEntries)) {
    if (!entry) continue;
    if (entry.dispatchId) pushTo(entriesByDispatch, entry.dispatchId, entry);
    if (entry.taskIdentifier) pushTo(entriesByIssue, entry.taskIdentifier, entry);
  }

  const loops = [];
  for (const group of groups.values()) {
    group.forEach((item, index) => {
      const { row, source, dispatchedMs } = item;
      const next = group[index + 1];

      let upperDate = now;
      if (source === 'history' && row.resolvedAt) upperDate = new Date(row.resolvedAt);
      else if (next) upperDate = new Date(next.dispatchedMs);

      const candidates =
        entriesByDispatch.get(row.id) ??
        (row.issueIdentifier ? entriesByIssue.get(row.issueIdentifier) : null) ??
        [];
      const entry = _matchAgentStatusToLoop(
        { loopId: row.id, _dispatchedAtDate: new Date(dispatchedMs), _upperDate: upperDate },
        candidates,
        now,
      );

      loops.push(
        toLoop({
          item,
          iteration: index + 1,
          entry,
          lineage: lineages.get(item.lineageId),
          lean,
        }),
      );
    });
  }
  return loops;
}

// ---------------------------------------------------------------------------
// Issue graph
// ---------------------------------------------------------------------------

/** Maps each issue to its parent's name, or null when the parent is not supplied. */
export function deriveIssueGraph(issues) {
  const known = asArray(issues).filter((issue) => issue?.id);
  const nameOf = (issue) => issue.identifier || issue.id;
  const nameById = new Map(known.map((issue) => [issue.id, nameOf(issue)]));

  const parentOf = {};
  for (const issue of known) {
    parentOf[nameOf(issue)] = nameById.get(issue.parent?.id) ?? null;
  }
  return { parentOf };
}

/** Cycle-tolerant walks: descendants breadth-first, ancestors nearest first. */
function _hierarchyHelpers(issueGraph) {
  const parents = new Map();
  const children = new Map();
  for (const [child, parent] of Object.entries(issueGraph?.parentOf ?? {})) {
    if (!parent) continue;
    parents.set(child, parent);
    pushTo(children, parent, child);
  }

  return {
    descendantsOf(id) {
      const seen = new Set([id]);
      const queue = [id];
      for (let i = 0; i < queue.length; i += 1) {
        for (const child of children.get(queue[i]) ?? []) {
          if (seen.has(child)) continue;
          seen.add(child);
          queue.push(child);
        }
      }
      return queue.slice(1);
    },
    ancestorsOf(id) {
      const seen = new Set([id]);
      const result = [];
      let current = parents.get(id);
      while (current && !seen.has(current)) {
        seen.add(current);
        result.push(current);
        current = parents.get(current);
      }
      return result;
    },
  };
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/** When the loop's step ended, or null if it has not (or the time is unknown). */
function _stepEndedAt(loop) {
  const view = stepViewOfLoop(loop);
  return view && isEndedState(view.state) ? (view.completedAt ?? null) : null;
}

/**
 * The span in which an autopilot can have dispatched unstamped workers. The
 * loop's `resolvedAt` is only when it was taken, so it never closes the window.
 */
function _runWindow(autopilotLoop, now) {
  const startMs = toEpochMs(autopilotLoop.dispatchedAt);
  const endMs = toEpochMs(_stepEndedAt(autopilotLoop));
  return {
    start: startMs === null ? null : new Date(startMs),
    end: endMs === null ? now : new Date(endMs),
  };
}

/** Latest step end as an ISO string, or null until every step has ended. */
function runCompletedAt(loops) {
  let latestMs = null;
  for (const loop of loops) {
    const endMs = toEpochMs(_stepEndedAt(loop));
    if (endMs === null) return null;
    if (latestMs === null || endMs > latestMs) latestMs = endMs;
  }
  return latestMs === null ? null : new Date(latestMs).toISOString();
}

/**
 * Progress against the anchor's task budget. Only workers stamped with this run
 * count: the anchor and window-inferred loops never consumed the budget.
 */
function taskPositionOf(runId, anchorLoop, loops) {
  const maxTasks = anchorLoop?.maxTasks;
  if (typeof maxTasks !== 'number' || !(maxTasks >= 1)) return null;

  const issues = new Set();
  for (const loop of loops) {
    if (loop === anchorLoop || loop.reportsTo !== runId) continue;
    if (loop.followUpTo || loop.abort === true || !loop.issueIdentifier) continue;
    issues.add(loop.issueIdentifier);
  }
  return { count: issues.size, maxTasks };
}

function _assembleRun(runId, anchorLoop, loops) {
  // A sorted copy of the list, holding the very same Loop objects: callers
  // write through them.
  const ordered = [...loops].sort(compareLoops);
  const seedIssue = anchorLoop?.issueIdentifier || null;

  const touched = new Set();
  if (seedIssue) touched.add(seedIssue);
  for (const loop of ordered) {
    if (loop.issueIdentifier) touched.add(loop.issueIdentifier);
  }

  const earliest =
    ordered.find((loop) => toEpochMs(loop.dispatchedAt) !== null) ?? ordered[0];
  const dispatchedAt = anchorLoop?.dispatchedAt || earliest?.dispatchedAt || null;
  const completedAt = runCompletedAt(ordered);

  return {
    runId,
    seedIssue,
    tasksTouched: [...touched],
    loops: ordered,
    dispatchedAt,
    completedAt,
    telemetry: buildSessionTelemetry({ dispatchedAt, completedAt, loops: ordered }),
    taskPosition: taskPositionOf(runId, anchorLoop, ordered),
  };
}

/** Groups Loops into runs, most recent first. */
export function buildRuns(loops = [], { issueGraph = null, now = new Date() } = {}) {
  const all = asArray(loops).filter(Boolean);
  const loopById = new Map(all.map((loop) => [loop.loopId, loop]));

  const drafts = new Map(); // runId → { runId, anchor, loops: Set }
  const ownerOf = new Map(); // Loop → the draft that owns it for later passes

  const openRun = (runId) => {
    let draft = drafts.get(runId);
    if (!draft) {
      draft = { runId, anchor: null, loops: new Set() };
      drafts.set(runId, draft);
    }
    return draft;
  };
  const take = (draft, loop) => {
    draft.loops.add(loop);
    ownerOf.set(loop, draft);
  };
  const isFree = (loop) =>
    !ownerOf.has(loop) &&
    loop.kind !== AUTOPILOT_KIND &&
    !loop.reportsTo &&
    isSessionTarget(loop.target);
  const takeIfFree = (draft, loop) => {
    if (isFree(loop)) take(draft, loop);
  };
  /** Opens a run at a free loop; null when the loop is not free. */
  const seedAt = (loop) => {
    if (!isFree(loop)) return null;
    const draft = openRun(loop.loopId);
    take(draft, loop);
    return draft;
  };
  /** Root of a followUpTo chain; null when it is missing or cyclic. */
  const chainRoot = (loop) => {
    const seen = new Set();
    let current = loop;
    while (current?.followUpTo) {
      if (seen.has(current)) return null;
      seen.add(current);
      current = loopById.get(current.followUpTo);
    }
    return current ?? null;
  };
  /** The run owning the chain's root, or one seeded there; null if neither. */
  const runAtChainRoot = (loop) => {
    const root = chainRoot(loop);
    return root ? (ownerOf.get(root) ?? seedAt(root)) : null;
  };

  // 1. Autopilot anchors. They do not exclude each other: a loop may be taken
  //    by several, and the last one in input order becomes its owner.
  const byReportsTo = new Map();
  const inferableByIssue = new Map();
  for (const loop of all) {
    if (loop.reportsTo) {
      pushTo(byReportsTo, loop.reportsTo, loop);
    } else if (loop.kind !== AUTOPILOT_KIND && loop.issueIdentifier) {
      const ms = toEpochMs(loop.dispatchedAt);
      if (ms !== null) pushTo(inferableByIssue, loop.issueIdentifier, { loop, ms });
    }
  }

  const { descendantsOf, ancestorsOf } = _hierarchyHelpers(issueGraph);
  for (const anchor of all) {
    if (anchor.kind !== AUTOPILOT_KIND) continue;
    const draft = openRun(anchor.loopId);
    draft.anchor = anchor;
    take(draft, anchor);
    for (const worker of byReportsTo.get(anchor.loopId) ?? []) take(draft, worker);

    const issue = anchor.issueIdentifier;
    const { start, end } = _runWindow(anchor, now);
    if (!issue || !start) continue;
    const startMs = start.getTime();
    const endMs = end.getTime();
    for (const related of new Set([issue, ...descendantsOf(issue), ...ancestorsOf(issue)])) {
      for (const { loop, ms } of inferableByIssue.get(related) ?? []) {
        if (ms >= startMs && ms <= endMs) take(draft, loop);
      }
    }
  }

  // 2. Orphaned workers: their orchestrator is not among the loops.
  for (const loop of all) {
    if (loop.reportsTo && !ownerOf.has(loop)) take(openRun(loop.reportsTo), loop);
  }

  // 3a. Follow-ups stamped with a runId, resolved one runId at a time.
  const followersByRunId = new Map();
  for (const loop of all) {
    if (loop.followUpTo && loop.runId && isFree(loop)) {
      pushTo(followersByRunId, loop.runId, loop);
    }
  }
  for (const [runId, stamped] of followersByRunId) {
    // An earlier group may have brought some of these along already.
    const followers = stamped.filter(isFree);
    if (followers.length === 0) continue;

    const head = loopById.get(runId);
    let draft = drafts.get(runId) ?? null;
    if (!draft && !head) draft = openRun(runId);
    if (!draft && head.followUpTo) {
      draft = runAtChainRoot(head);
      if (draft) takeIfFree(draft, head);
    }
    if (!draft) draft = seedAt(head);
    if (!draft) continue; // left for the standalone pass

    for (const follower of followers) takeIfFree(draft, follower);
  }

  // 3b. Follow-ups without a runId go wherever their chain root lives.
  for (const loop of all) {
    if (!loop.followUpTo || loop.runId || !isFree(loop)) continue;
    const draft = runAtChainRoot(loop);
    if (draft) takeIfFree(draft, loop);
  }

  // 4. Everything still free stands alone.
  for (const loop of all) seedAt(loop);

  return [...drafts.values()]
    .map((draft) => _assembleRun(draft.runId, draft.anchor, draft.loops))
    .sort(
      (a, b) =>
        (toEpochMs(b.dispatchedAt) ?? 0) - (toEpochMs(a.dispatchedAt) ?? 0) ||
        compareStrings(a.runId, b.runId),
    );
}

/** Maps `${workspaceUrlKey}::${loopId}` to the run id buildRuns gives the loop. */
export function runIdByLoop(loops = [], { now = new Date() } = {}) {
  const byWorkspace = new Map();
  for (const loop of asArray(loops)) {
    if (loop?.loopId) pushTo(byWorkspace, loop.workspaceUrlKey || '', loop);
  }

  const result = new Map();
  for (const [workspace, workspaceLoops] of byWorkspace) {
    for (const run of buildRuns(workspaceLoops, { now })) {
      for (const loop of run.loops) result.set(`${workspace}::${loop.loopId}`, run.runId);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Store reads
// ---------------------------------------------------------------------------

function assertStores(dispatchStore, agentStatusStore) {
  if (!dispatchStore || !agentStatusStore) {
    throw new Error('pipeline-loops: dispatchStore and agentStatusStore must be injected');
  }
}

function uniqueTruthy(values) {
  return [...new Set(values ?? [])].filter(Boolean);
}

function lookbackSince() {
  return new Date(Date.now() - LOOKBACK_MS);
}

/** A live row has not been delivered yet, so its step view is always "queued". */
function withQueuedStepView(row) {
  if (!row) return row;
  return {
    ...row,
    stepState: 'queued',
    storedStepState: 'queued',
    stepWords: STEP_STATE_WORDS.queued,
    stepStatus: 'queued',
    stepCompletedAt: null,
    runState: null,
    stepLastActivityAt: null,
  };
}

async function timed(read) {
  const startedAt = performance.now();
  const result = await read();
  return { result, ms: Math.round(performance.now() - startedAt) };
}

/**
 * Reads live, history and status rows in parallel. Row counts are deliberately
 * never capped: a cap silently truncates loop and run reconstruction.
 */
async function _fetchWorkspaceData(
  urlKey,
  { dispatchStore, agentStatusStore },
  { issueIdentifier, lean = false, noPrompt = false, horizon, steps = false } = {},
) {
  const since = horizon === TASK_LIFE_HORIZON ? null : lookbackSince();

  const liveOpts = issueIdentifier ? { issueIdentifier } : undefined;

  const historyOpts = {};
  if (issueIdentifier) historyOpts.issueIdentifier = issueIdentifier;
  if (since) historyOpts.since = since;
  if (noPrompt && !lean) historyOpts.projection = { prompt: 0 };
  if (steps) historyOpts.withLineage = true;

  const statusOpts = {};
  if (issueIdentifier) statusOpts.taskIdentifier = issueIdentifier;
  if (since) statusOpts.since = since;

  const wholeLive = !lean && typeof dispatchStore.listItemsWithPrompt === 'function';
  const wholeHistory = !lean && typeof dispatchStore.listHistoryWithBodies === 'function';

  const [liveRead, historyRead, statusRead] = await Promise.all([
    timed(() =>
      wholeLive
        ? dispatchStore.listItemsWithPrompt(urlKey, liveOpts)
        : dispatchStore.listItems(urlKey, liveOpts),
    ),
    timed(() =>
      wholeHistory
        ? dispatchStore.listHistoryWithBodies(urlKey, historyOpts)
        : dispatchStore.listHistory(urlKey, historyOpts),
    ),
    timed(() => agentStatusStore.listStatus(urlKey, statusOpts)),
  ]);

  const liveRows = asArray(liveRead.result);
  const live = steps ? liveRows.map(withQueuedStepView) : liveRows;
  const history = asArray(historyRead.result?.items);
  const agentStatus = asArray(statusRead.result?.items);

  return {
    live,
    history,
    agentStatus,
    timing: {
      liveMs: liveRead.ms,
      historyMs: historyRead.ms,
      statusMs: statusRead.ms,
      liveRows: live.length,
      historyRows: history.length,
      statusRows: agentStatus.length,
      leanRead: Boolean(lean),
    },
  };
}

/** Recomputes feedback digests for history rows; a plain store pass-through. */
export async function redigestHistoryRows(ids, dispatchStore, opts) {
  return dispatchStore.redigestHistoryRows(ids, opts);
}

/** Loops of one issue, with full bodies. */
export async function getLoopsForIssue(urlKey, issueIdentifier, deps = {}) {
  if (!urlKey || !issueIdentifier) return [];
  const { dispatchStore, agentStatusStore, horizon, noPrompt = false, steps = false } = deps ?? {};
  assertStores(dispatchStore, agentStatusStore);

  const { live, history, agentStatus } = await _fetchWorkspaceData(
    urlKey,
    { dispatchStore, agentStatusStore },
    { issueIdentifier, noPrompt, horizon, steps },
  );
  return _buildLoops({
    liveItems: live,
    historyItems: history,
    agentStatusEntries: agentStatus,
    horizon,
  });
}

/** Lean loops of a set of issues, in one batched read per store. */
export async function getLoopsForIssues(urlKey, issueIdentifiers, deps = {}) {
  if (!urlKey) return [];
  const identifiers = uniqueTruthy(issueIdentifiers);
  if (identifiers.length === 0) return [];
  const { dispatchStore, agentStatusStore, steps = false } = deps ?? {};
  assertStores(dispatchStore, agentStatusStore);

  const { live, history, agentStatus } = await _fetchWorkspaceData(
    urlKey,
    { dispatchStore, agentStatusStore },
    { issueIdentifier: identifiers, lean: true, steps },
  );
  return _buildLoops({
    liveItems: live,
    historyItems: history,
    agentStatusEntries: agentStatus,
    lean: true,
  });
}

/** All loops of a workspace. */
export async function getLoopsForWorkspace(urlKey, deps = {}) {
  if (!urlKey) return [];
  const { dispatchStore, agentStatusStore, lean = false, steps = false } = deps ?? {};
  assertStores(dispatchStore, agentStatusStore);

  const { live, history, agentStatus } = await _fetchWorkspaceData(
    urlKey,
    { dispatchStore, agentStatusStore },
    { lean, steps },
  );
  return _buildLoops({
    liveItems: live,
    historyItems: history,
    agentStatusEntries: agentStatus,
    lean,
  });
}

/** All runs of a workspace, with step views. */
export async function getRunsForWorkspace(urlKey, deps = {}) {
  if (!urlKey) return [];
  const { dispatchStore, agentStatusStore, issueGraph = null, lean = false } = deps ?? {};
  assertStores(dispatchStore, agentStatusStore);

  const { live, history, agentStatus, timing } = await _fetchWorkspaceData(
    urlKey,
    { dispatchStore, agentStatusStore },
    { lean, steps: true },
  );

  const buildStartedAt = performance.now();
  const now = new Date();
  const loops = _buildLoops({
    liveItems: live,
    historyItems: history,
    agentStatusEntries: agentStatus,
    now,
    lean,
  });
  const runs = buildRuns(loops, { issueGraph, now });
  const buildMs = Math.round(performance.now() - buildStartedAt);

  if (lean && process.env.OBSERVATION_FEED_TIMING === '1') {
    console.log(
      `[LIN-623 obs-timing] ws=${urlKey}` +
        ` readMs={live:${timing.liveMs},history:${timing.historyMs},status:${timing.statusMs}}` +
        ` rows={history:${timing.historyRows},status:${timing.statusRows},live:${timing.liveRows}}` +
        ` buildMs=${buildMs} loops=${loops.length} runs=${runs.length}` +
        ` projectedPrompt=${timing.leanRead}`,
    );
  }
  return runs;
}

/** Union by id, last write winning. Rows without an id are never collapsed. */
function unionById(rowLists) {
  const byId = new Map();
  for (const rows of rowLists) {
    for (const row of rows) byId.set(row?.id || Symbol('no-id'), row);
  }
  return [...byId.values()];
}

/** Gives an extra item the step view a `steps` store read would have given it. */
async function withStepView(urlKey, item, dispatchStore) {
  if (item.status === 'queued') return withQueuedStepView(item);
  if (typeof dispatchStore.stepViewOfId !== 'function') return item;
  const view = await dispatchStore.stepViewOfId(urlKey, item.id);
  if (!view) return item;
  return {
    ...item,
    stepState: view.stepState,
    storedStepState: view.storedState ?? view.stepState,
    stepWords: view.stepWords,
    stepStatus: view.status,
    stepCompletedAt: view.completedAt,
    runState: view.runState,
    stepLastActivityAt: view.lastActivityAt,
  };
}

/**
 * Runs built from a subset of issues, with step views and no issue graph.
 * `extraItems` are rows no per-issue query reaches (general autopilot anchors).
 */
export async function getRunsForIssues(
  urlKey,
  deps = {},
  issueIdentifiers = [],
  { lean = false, extraItems = [] } = {},
) {
  if (!urlKey) return [];
  const { dispatchStore, agentStatusStore } = deps ?? {};
  assertStores(dispatchStore, agentStatusStore);

  const identifiers = uniqueTruthy(issueIdentifiers);
  const extras = asArray(extraItems).filter((item) => item?.id);
  if (identifiers.length === 0 && extras.length === 0) return [];

  const since = lookbackSince();
  const [fetched, extraRows, extraStatuses] = await Promise.all([
    Promise.all(
      identifiers.map((issueIdentifier) =>
        _fetchWorkspaceData(
          urlKey,
          { dispatchStore, agentStatusStore },
          { issueIdentifier, lean, steps: true },
        ),
      ),
    ),
    Promise.all(extras.map((item) => withStepView(urlKey, item, dispatchStore))),
    Promise.all(
      extras
        .filter((item) => !item.issueIdentifier)
        .map(async (item) => {
          const result = await agentStatusStore.listStatus(urlKey, { dispatchId: item.id, since });
          return asArray(result?.items);
        }),
    ),
  ]);

  // Extras go last so they override a fetched row with the same id.
  const extraLive = extraRows.filter((item) => item.status === 'queued');
  const extraHistory = extraRows.filter((item) => item.status !== 'queued');

  const now = new Date();
  const loops = _buildLoops({
    liveItems: unionById([...fetched.map((data) => data.live), extraLive]),
    historyItems: unionById([...fetched.map((data) => data.history), extraHistory]),
    agentStatusEntries: unionById([
      ...fetched.map((data) => data.agentStatus),
      ...extraStatuses,
    ]),
    now,
    lean,
  });
  return buildRuns(loops, { now });
}

// ---------------------------------------------------------------------------
// Test and internal surface
// ---------------------------------------------------------------------------

export const __internal = {
  _stepEndedAt,
  _deriveStage,
  _matchAgentStatusToLoop,
  buildRuns,
  _buildLoops,
  _hierarchyHelpers,
  _runWindow,
  _assembleRun,
  _fetchWorkspaceData,
  _findLastDecision,
  correlateDecisionCase,
  LOOKBACK_MS,
};
```

Some behaviours to check, mostly where the definition left room:

- **`abort` has no effect on built Loops:** `taskPosition` skips loops whose `abort` is `true`, as specified. The Loop record has no `abort` key, so that check only matters if a caller sets it. If abort rows should be left out of the count, the key needs adding to the contract.
- **Status entries linked by `dispatchId`:** these match a loop even if their `taskIdentifier` names a different issue. The issue filter applies only to the time-window fallback.
- **Same id in live and history:** the two Loops share one run instead of producing two runs with the same id. If the id belongs to an autopilot, the later loop in input order is the anchor.
- **Follow-ups that can't be placed:** they wait for the final standalone pass, so a later follow-up group can still bring one into its run.