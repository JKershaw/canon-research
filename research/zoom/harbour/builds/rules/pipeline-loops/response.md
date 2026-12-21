```js
// lib/pipeline-loops.js
//
// Joins dispatch rows (live queue + history archive) with agent-status entries
// into "Loop" records, one per dispatch attempt, and groups Loops into "runs":
// an autopilot with its workers, a follow-up thread, or a standalone dispatch.
//
// Everything here is pure except the store-reading functions at the bottom.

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

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const asArray = (value) => (Array.isArray(value) ? value : []);

function toIso(value) {
  const ms = toEpochMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

function compareStrings(a, b) {
  const left = String(a);
  const right = String(b);
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

/** Append to the array stored under `key`, creating it on first use. */
function pushTo(map, key, value) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Stable chronological sort of timestamped entries, undated entries first. */
function sortChronologically(entries) {
  return entries
    .map((entry) => ({ entry, ms: toEpochMs(entry.timestamp) ?? -Infinity }))
    .sort((a, b) => (a.ms === b.ms ? 0 : a.ms < b.ms ? -1 : 1))
    .map(({ entry }) => entry);
}

// Malformed rows are re-read on every poll, so each one warns once per process.
const warnedMalformed = new Set();

function warnMalformedOnce(source, reason, id) {
  const key = `${source}|${reason}|${String(id)}`;
  if (warnedMalformed.has(key)) return;
  warnedMalformed.add(key);
  console.warn(`pipeline-loops: skipping malformed ${source} item`, id);
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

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
 * always replaced by the next entry.
 */
function latestEntry(entries) {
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
 * Pick the agent-status entry that decorates a loop. An explicit dispatchId
 * link wins regardless of time; otherwise the latest entry in the window.
 */
export function _matchAgentStatusToLoop(loop, entries, nowDate) {
  const candidates = asArray(entries).filter(Boolean);

  const linked = candidates.filter((e) => e.dispatchId && e.dispatchId === loop.loopId);
  if (linked.length > 0) return latestEntry(linked);

  const lower = loop._dispatchedAtDate;
  if (!lower) return null;
  const upper = loop._upperDate || nowDate;

  // Comparisons against NaN are false, so an Invalid Date excludes nothing.
  const lowerMs = lower.getTime();
  const upperMs = upper ? upper.getTime() : NaN;

  return latestEntry(
    candidates.filter((e) => {
      const ms = toEpochMs(e.timestamp);
      return ms !== null && !(ms < lowerMs) && !(ms > upperMs);
    }),
  );
}

function _deriveStage(agentAction, promptName) {
  return agentAction || promptName || 'unknown';
}

// ---------------------------------------------------------------------------
// Facts and telemetry
// ---------------------------------------------------------------------------

/** Digest telemetry in Loop shape. `usage` and `model` are deliberately not read. */
function telemetryFromDigest(digest) {
  const source = digest.telemetry || {};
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
  if (source.resources) telemetry.resources = source.resources;
  if (source.ticketMarkers?.length > 0) telemetry.ticketWalk = source.ticketMarkers;
  if (digest.parkedWait) telemetry.parkedWait = digest.parkedWait;
  return telemetry;
}

function factsFromDigest(digest) {
  return {
    terminal: digest.terminal ?? null,
    wake: digest.wake ?? null,
    decision: digest.decision ?? null,
    decisionCase: digest.decisionCase ?? [],
    withdrawal: digest.withdrawal ?? null,
    // undefined means "unknown, do not write" to callers, so never coerce it.
    withdrawalReversed:
      typeof digest.withdrawalReversed === 'boolean' ? digest.withdrawalReversed : undefined,
    telemetry: telemetryFromDigest(digest),
  };
}

/** Facts come from the row's own feedback or digest only, never a sibling's. */
function factsOfRow(row, lean) {
  if (!lean) return deriveLoopFacingFacts(asArray(row.feedback), row.dispatchedAt);
  if (row.feedbackDigest) return factsFromDigest(row.feedbackDigest);
  return deriveLoopFacingFacts([], row.dispatchedAt);
}

const hasStepView = (row) => row.stepState !== undefined;
const storedStateOf = (row) => row.storedStepState ?? row.stepState;
const statusWordOf = (row) => row.outcome || row.stepStatus || null;

/**
 * An aborted step gets no closing feedback of its own, so its runtime ends when
 * the step was stopped. Returns a new object rather than mutating the original.
 */
function withAbortedRuntimeEnd(telemetry, row) {
  if (!hasStepView(row)) return telemetry;
  if (storedStateOf(row) !== 'stopped' || statusWordOf(row) !== 'aborted') return telemetry;

  const endMs = toEpochMs(row.stepCompletedAt);
  if (endMs === null) return telemetry;

  const runtime = telemetry?.runtime;
  const knownEndMs = toEpochMs(runtime?.completedAt);
  if (knownEndMs !== null && endMs <= knownEndMs) return telemetry;

  const startMs = toEpochMs(runtime?.dispatchedAt) ?? toEpochMs(row.dispatchedAt);
  return {
    ...telemetry,
    runtime: {
      ...runtime,
      ms: startMs === null ? (runtime?.ms ?? null) : Math.max(0, endMs - startMs),
      completedAt: new Date(endMs).toISOString(),
      crossCheck: null,
    },
  };
}

// ---------------------------------------------------------------------------
// Loop building
// ---------------------------------------------------------------------------

/** Filter raw rows down to usable ones, as `{ row, source, ms }`. */
function admitRows(items, source, cutoffMs) {
  const admitted = [];
  for (const row of asArray(items)) {
    if (!row?.id) {
      warnMalformedOnce(source, 'missing-id', row?.id);
      continue;
    }
    if (!row.issueIdentifier && row.kind !== 'autopilot') {
      if (row.kind !== 'wake') warnMalformedOnce(source, 'missing-issue', row.id);
      continue;
    }
    const ms = toEpochMs(row.dispatchedAt);
    if (ms === null) {
      console.warn(`pipeline-loops: skipping ${source} item with invalid dispatchedAt`, row.id);
      continue;
    }
    if (ms < cutoffMs) continue;
    admitted.push({ row, source, ms });
  }
  return admitted;
}

const compareAdmitted = (a, b) => a.ms - b.ms || compareStrings(a.row.id, b.row.id);

/** Group by issue in first-seen order; identifier-less rows each stand alone. */
function groupByIssue(admitted) {
  const groups = [];
  const byIssue = new Map();
  for (const item of admitted) {
    const issue = item.row.issueIdentifier;
    const existing = issue ? byIssue.get(issue) : undefined;
    if (existing) {
      existing.push(item);
      continue;
    }
    const group = [item];
    groups.push(group);
    if (issue) byIssue.set(issue, group);
  }
  for (const group of groups) group.sort(compareAdmitted);
  return groups;
}

/**
 * Resolve each admitted row's step and that step's merged metrics.
 * Returns a Map of admitted item → `{ lineageId, metrics, lastActivityMs }`.
 */
function resolveLineage(admitted, lean) {
  // History rows come last, so they win when an id is in both sets.
  const rowsById = new Map(admitted.map(({ row }) => [row.id, row]));
  const lookup = (id) => rowsById.get(id) ?? null;

  const steps = new Map();
  for (const item of [...admitted].sort(compareAdmitted)) {
    pushTo(steps, membership(item.row, lookup) || item.row.id, item);
  }

  const lineageOf = new Map();
  for (const [lineageId, members] of steps) {
    const entries = sortChronologically(
      members
        .flatMap(({ row }) =>
          asArray(lean ? row.feedbackDigest?.telemetry?.metrics : row.feedback),
        )
        .filter(Boolean),
    );
    const metrics = lean ? entries : asArray(parseHeartbeats(entries));

    let lastActivityMs = null;
    for (const metric of metrics) {
      const ms = toEpochMs(metric?.timestamp);
      if (ms !== null && (lastActivityMs === null || ms > lastActivityMs)) lastActivityMs = ms;
    }

    const lineage = { lineageId, metrics, lastActivityMs };
    for (const member of members) lineageOf.set(member, lineage);
  }
  return lineageOf;
}

/** Key order is part of the Loop contract. */
function buildLoop({ row, source, iteration, status, lineage, lean }) {
  const isHistory = source === 'history';
  const resolvedAt = isHistory ? row.resolvedAt || null : null;
  const facts = factsOfRow(row, lean);
  const { terminal, wake } = facts;

  return {
    loopId: row.id,
    issueIdentifier: row.issueIdentifier || null,
    issueId: row.issueId || null,
    issueTitle: row.issueTitle || null,
    issueUrl: row.issueUrl || null,
    ...(row.issueSource != null && { issueSource: row.issueSource }),
    iteration,
    kind: row.kind || null,
    reportsTo: row.reportsTo || null,
    runId: row.runId || null,
    followUpTo: row.followUpTo || null,
    maxTasks: row.maxTasks ?? null,
    promptName: row.promptName || null,
    ...(!lean && { promptText: row.prompt || null }),
    dispatchedAt: row.dispatchedAt || null,
    takenAt: resolvedAt,
    resolvedAt,
    dispatchedBy: row.dispatchedBy || null,
    target: row.target || null,
    repo: row.repo || null,
    ...(row.takenByTokenLabel && { machine: row.takenByTokenLabel }),
    feedback: lean ? [] : asArray(row.feedback),
    ownEnd: terminal
      ? { status: terminal.status, at: terminal.entry?.timestamp || null }
      : null,
    wakeMarker: wake?.marker || null,
    waitingMessage: wake?.waitingMessage || null,
    wakeAt: wake?.at || null,
    decision: facts.decision,
    decisionCase: facts.decisionCase,
    withdrawal: facts.withdrawal,
    withdrawalReversed: facts.withdrawalReversed,
    source,
    historyStatus: isHistory ? row.status || null : null,
    bookkeeping: row.bookkeeping || null,
    agentAction: status?.action || null,
    agentStatus: status?.status || null,
    agentSummary: status?.summary || null,
    agentTimestamp: status?.timestamp || null,
    agentTokenId: status?.tokenId || null,
    agentTokenLabel: status?.tokenLabel || null,
    stage: _deriveStage(status?.action, row.promptName),
    telemetry: withAbortedRuntimeEnd(facts.telemetry, row),
    toolPeak: lean ? (row.feedbackDigest?.telemetry?.toolPeak ?? null) : null,
    lineageId: lineage.lineageId,
    lineageMetrics: lineage.metrics,
    lineageLastActivityMs: lineage.lastActivityMs,
    ...(hasStepView(row) && {
      stepState: row.stepState,
      storedStepState: storedStateOf(row),
      stepWords: row.stepWords ?? null,
      stepStatus: statusWordOf(row),
      stepCompletedAt: toIso(row.stepCompletedAt),
      runState: row.runState ?? null,
      stepLastActivityAt: toIso(row.stepLastActivityAt),
    }),
  };
}

/** Pure Loop builder. */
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

  const cutoffMs = horizon === TASK_LIFE_HORIZON ? -Infinity : now.getTime() - LOOKBACK_MS;
  const admitted = [
    ...admitRows(liveItems, 'live', cutoffMs),
    ...admitRows(historyItems, 'history', cutoffMs),
  ];

  const statusByDispatch = new Map();
  const statusByIssue = new Map();
  for (const entry of asArray(agentStatusEntries)) {
    if (!entry) continue;
    if (entry.dispatchId) pushTo(statusByDispatch, entry.dispatchId, entry);
    if (entry.taskIdentifier) pushTo(statusByIssue, entry.taskIdentifier, entry);
  }

  const lineageOf = resolveLineage(admitted, lean);
  const loops = [];

  for (const group of groupByIssue(admitted)) {
    group.forEach((item, index) => {
      const { row, source, ms } = item;
      const next = group[index + 1];

      let upperDate = now;
      if (source === 'history' && row.resolvedAt) upperDate = new Date(row.resolvedAt);
      else if (next) upperDate = new Date(next.ms);

      // An identifier-less row has no issue bucket, so only a link can match it.
      const candidates =
        statusByDispatch.get(row.id) ?? statusByIssue.get(row.issueIdentifier) ?? [];
      const status = _matchAgentStatusToLoop(
        { loopId: row.id, _dispatchedAtDate: new Date(ms), _upperDate: upperDate },
        candidates,
        now,
      );

      loops.push(
        buildLoop({
          row,
          source,
          iteration: index + 1,
          status,
          lineage: lineageOf.get(item),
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

export function deriveIssueGraph(issues) {
  const known = asArray(issues).filter((issue) => issue?.id);
  const nameOf = new Map(known.map((issue) => [issue.id, issue.identifier || issue.id]));
  const parentOf = {};
  for (const issue of known) {
    parentOf[nameOf.get(issue.id)] = nameOf.get(issue.parent?.id) ?? null;
  }
  return { parentOf };
}

/** Cycle-safe hierarchy walks. Neither result includes `id` itself. */
function _hierarchyHelpers(issueGraph) {
  const parents = new Map(Object.entries(issueGraph?.parentOf || {}));
  const children = new Map();
  for (const [child, parent] of parents) {
    if (parent) pushTo(children, parent, child);
  }

  return {
    /** Breadth-first. */
    descendantsOf(id) {
      const seen = new Set([id]);
      // A Set iterates over values added mid-iteration, so it is also the queue.
      for (const current of seen) {
        for (const child of children.get(current) ?? []) seen.add(child);
      }
      seen.delete(id);
      return [...seen];
    },
    /** Nearest first. */
    ancestorsOf(id) {
      const seen = new Set([id]);
      let current = parents.get(id);
      while (current && !seen.has(current)) {
        seen.add(current);
        current = parents.get(current);
      }
      seen.delete(id);
      return [...seen];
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
 * The time span in which an autopilot can own unstamped loops. `resolvedAt` is
 * only when the row was taken, so the end comes from the step instead.
 */
function _runWindow(autopilotLoop, now) {
  const startMs = toEpochMs(autopilotLoop.dispatchedAt);
  const endMs = toEpochMs(_stepEndedAt(autopilotLoop));
  return {
    start: startMs === null ? null : new Date(startMs),
    end: endMs === null ? now : new Date(endMs),
  };
}

const dispatchMsOrZero = (item) => toEpochMs(item.dispatchedAt) ?? 0;

/** Latest step end as ISO, or null until every loop has a known one. */
function runCompletedAt(loops) {
  let latest = null;
  for (const loop of loops) {
    const ms = toEpochMs(_stepEndedAt(loop));
    if (ms === null) return null;
    if (latest === null || ms > latest) latest = ms;
  }
  return latest === null ? null : new Date(latest).toISOString();
}

/** Counts stamped tasks only; the anchor and inferred loops do not count. */
function runTaskPosition(runId, anchorLoop, loops) {
  const maxTasks = anchorLoop?.maxTasks;
  if (typeof maxTasks !== 'number' || !(maxTasks >= 1)) return null;

  const issues = new Set();
  for (const loop of loops) {
    if (loop === anchorLoop || loop.reportsTo !== runId) continue;
    if (loop.followUpTo || loop.abort === true) continue;
    if (loop.issueIdentifier) issues.add(loop.issueIdentifier);
  }
  return { count: issues.size, maxTasks };
}

function _assembleRun(runId, anchorLoop, loops) {
  const sorted = [...loops].sort(
    (a, b) => dispatchMsOrZero(a) - dispatchMsOrZero(b) || compareStrings(a.loopId, b.loopId),
  );
  const seedIssue = anchorLoop?.issueIdentifier || null;
  const earliest = sorted.find((loop) => toEpochMs(loop.dispatchedAt) !== null);
  const dispatchedAt = anchorLoop?.dispatchedAt || earliest?.dispatchedAt || null;
  const completedAt = runCompletedAt(sorted);

  return {
    runId,
    seedIssue,
    tasksTouched: [
      ...new Set([seedIssue, ...sorted.map((loop) => loop.issueIdentifier)].filter(Boolean)),
    ],
    loops: sorted,
    dispatchedAt,
    completedAt,
    telemetry: buildSessionTelemetry({ dispatchedAt, completedAt, loops: sorted }),
    taskPosition: runTaskPosition(runId, anchorLoop, sorted),
  };
}

/** Group Loops into runs, most recent first. */
export function buildRuns(loops = [], { issueGraph = null, now = new Date() } = {}) {
  const all = asArray(loops).filter(Boolean);

  const drafts = new Map(); // runId → { anchor, members: Set<Loop> }
  const ownerOf = new Map(); // Loop → runId of the run that owns it

  const claim = (runId, loop) => {
    let draft = drafts.get(runId);
    if (!draft) {
      draft = { anchor: null, members: new Set() };
      drafts.set(runId, draft);
    }
    draft.members.add(loop);
    ownerOf.set(loop, runId);
    return draft;
  };

  const loopsById = new Map();
  const workersOf = new Map(); // reportsTo → loops
  const unstampedByIssue = new Map(); // candidates for the inference fallback
  for (const loop of all) {
    loopsById.set(loop.loopId, loop);
    if (loop.reportsTo) pushTo(workersOf, loop.reportsTo, loop);
    else if (loop.kind !== 'autopilot' && loop.issueIdentifier) {
      pushTo(unstampedByIssue, loop.issueIdentifier, loop);
    }
  }

  // 1. Autopilot anchors. They do not exclude each other: a loop can join
  //    several runs, and the last anchor to take it is its owner.
  const { descendantsOf, ancestorsOf } = _hierarchyHelpers(issueGraph);
  for (const anchor of all) {
    if (anchor.kind !== 'autopilot') continue;
    const runId = anchor.loopId;
    claim(runId, anchor).anchor = anchor;
    for (const worker of workersOf.get(runId) ?? []) claim(runId, worker);

    const issue = anchor.issueIdentifier;
    if (!issue) continue;
    const { start, end } = _runWindow(anchor, now);
    if (!start) continue;
    for (const related of new Set([issue, ...descendantsOf(issue), ...ancestorsOf(issue)])) {
      for (const loop of unstampedByIssue.get(related) ?? []) {
        const ms = toEpochMs(loop.dispatchedAt);
        if (ms !== null && ms >= start.getTime() && ms <= end.getTime()) claim(runId, loop);
      }
    }
  }

  // 2. Orphaned workers. A stamped loop still unclaimed has no anchor present.
  for (const loop of all) {
    if (loop.reportsTo && !ownerOf.has(loop)) claim(loop.reportsTo, loop);
  }

  const isFree = (loop) =>
    !ownerOf.has(loop) &&
    loop.kind !== 'autopilot' &&
    !loop.reportsTo &&
    isSessionTarget(loop.target);

  /** Root of a followUpTo chain, or null when it is missing or cyclic. */
  const chainRoot = (loop) => {
    const seen = new Set([loop.loopId]);
    let current = loop;
    while (current.followUpTo) {
      const parent = loopsById.get(current.followUpTo);
      if (!parent || seen.has(parent.loopId)) return null;
      seen.add(parent.loopId);
      current = parent;
    }
    return current;
  };

  /** Run owning the chain root, seeded there if the root is free; else null. */
  const runAtChainRoot = (loop) => {
    const root = chainRoot(loop);
    if (!root) return null;
    if (ownerOf.has(root)) return ownerOf.get(root);
    if (!isFree(root)) return null;
    claim(root.loopId, root);
    return root.loopId;
  };

  /** Run that follow-ups stamped with `runId` belong to, or null. */
  const resolveStampedRun = (runId) => {
    if (drafts.has(runId)) return runId;
    const target = loopsById.get(runId);
    if (!target) return runId;
    if (target.followUpTo) {
      const rootRunId = runAtChainRoot(target);
      if (rootRunId !== null) {
        if (isFree(target)) claim(rootRunId, target);
        return rootRunId;
      }
    }
    if (!isFree(target)) return null;
    claim(runId, target);
    return runId;
  };

  // 3. Follow-ups: those stamped with a runId first, then the rest. Any that
  //    cannot be placed stay free and fall through to the standalone pass.
  const followUps = all.filter((loop) => loop.followUpTo && isFree(loop));
  const stamped = new Map();
  for (const loop of followUps) {
    if (loop.runId) pushTo(stamped, loop.runId, loop);
  }
  for (const [stampedRunId, followers] of stamped) {
    // An earlier group may already have brought some of these along.
    if (!followers.some(isFree)) continue;
    const runId = resolveStampedRun(stampedRunId);
    if (runId === null) continue;
    for (const follower of followers) {
      if (isFree(follower)) claim(runId, follower);
    }
  }
  for (const loop of followUps) {
    if (loop.runId || !isFree(loop)) continue;
    const runId = runAtChainRoot(loop);
    if (runId !== null) claim(runId, loop);
  }

  // 4. Standalone loops.
  for (const loop of all) {
    if (isFree(loop)) claim(loop.loopId, loop);
  }

  return [...drafts]
    .map(([runId, { anchor, members }]) => _assembleRun(runId, anchor, [...members]))
    .sort(
      (a, b) => dispatchMsOrZero(b) - dispatchMsOrZero(a) || compareStrings(a.runId, b.runId),
    );
}

/** Map `${workspaceUrlKey}::${loopId}` to the run id `buildRuns` gives the loop. */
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

function requireStores({ dispatchStore, agentStatusStore } = {}) {
  if (!dispatchStore || !agentStatusStore) {
    throw new Error('pipeline-loops: dispatchStore and agentStatusStore must be injected');
  }
  return { dispatchStore, agentStatusStore };
}

const uniqueIdentifiers = (identifiers) => [...new Set(asArray(identifiers).filter(Boolean))];

const lookbackStart = () => new Date(Date.now() - LOOKBACK_MS);

/** A live row has not been taken yet, so its step is always queued. */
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
  const startedAt = Date.now();
  const result = await read();
  return { result, ms: Date.now() - startedAt };
}

/**
 * Read live rows, history rows and status entries in parallel.
 *
 * Row counts are deliberately uncapped: a cap silently truncates loop and run
 * reconstruction. The time horizon is the only bound, and never applies to the
 * live queue.
 */
async function _fetchWorkspaceData(
  urlKey,
  { dispatchStore, agentStatusStore },
  { issueIdentifier, lean = false, noPrompt = false, horizon, steps = false } = {},
) {
  const since = horizon === TASK_LIFE_HORIZON ? null : lookbackStart();

  const liveOptions = issueIdentifier ? { issueIdentifier } : undefined;
  const historyOptions = {
    ...(issueIdentifier && { issueIdentifier }),
    ...(since && { since }),
    ...(noPrompt && !lean && { projection: { prompt: 0 } }),
    ...(steps && { withLineage: true }),
  };
  const statusOptions = {
    ...(issueIdentifier && { taskIdentifier: issueIdentifier }),
    ...(since && { since }),
  };

  const wholeLive = !lean && typeof dispatchStore.listItemsWithPrompt === 'function';
  const wholeHistory = !lean && typeof dispatchStore.listHistoryWithBodies === 'function';

  const [liveRead, historyRead, statusRead] = await Promise.all([
    timed(() =>
      wholeLive
        ? dispatchStore.listItemsWithPrompt(urlKey, liveOptions)
        : dispatchStore.listItems(urlKey, liveOptions),
    ),
    timed(() =>
      wholeHistory
        ? dispatchStore.listHistoryWithBodies(urlKey, historyOptions)
        : dispatchStore.listHistory(urlKey, historyOptions),
    ),
    timed(() => agentStatusStore.listStatus(urlKey, statusOptions)),
  ]);

  const liveRows = asArray(liveRead.result);
  const history = asArray(historyRead.result?.items);
  const agentStatus = asArray(statusRead.result?.items);

  return {
    live: steps ? liveRows.map(withQueuedStepView) : liveRows,
    history,
    agentStatus,
    timing: {
      liveMs: liveRead.ms,
      historyMs: historyRead.ms,
      statusMs: statusRead.ms,
      liveRows: liveRows.length,
      historyRows: history.length,
      statusRows: agentStatus.length,
      leanRead: Boolean(lean),
    },
  };
}

function loopsFromData(data, { lean = false, horizon, now = new Date() } = {}) {
  return _buildLoops({
    liveItems: data.live,
    historyItems: data.history,
    agentStatusEntries: data.agentStatus,
    now,
    lean,
    horizon,
  });
}

/** Recompute digests for history rows. Passes straight through to the store. */
export async function redigestHistoryRows(ids, dispatchStore, opts) {
  return dispatchStore.redigestHistoryRows(ids, opts);
}

/** Loops of one issue, never lean. */
export async function getLoopsForIssue(urlKey, issueIdentifier, deps = {}) {
  if (!urlKey || !issueIdentifier) return [];
  const stores = requireStores(deps);
  const { horizon, noPrompt = false, steps = false } = deps;
  const data = await _fetchWorkspaceData(urlKey, stores, {
    issueIdentifier,
    noPrompt,
    horizon,
    steps,
  });
  return loopsFromData(data, { horizon });
}

/** Loops of a set of issues, always lean, in one batched read per store. */
export async function getLoopsForIssues(urlKey, issueIdentifiers, deps = {}) {
  const identifiers = uniqueIdentifiers(issueIdentifiers);
  if (!urlKey || identifiers.length === 0) return [];
  const stores = requireStores(deps);
  const { steps = false } = deps;
  const data = await _fetchWorkspaceData(urlKey, stores, {
    issueIdentifier: identifiers,
    lean: true,
    steps,
  });
  return loopsFromData(data, { lean: true });
}

/** All loops of a workspace. */
export async function getLoopsForWorkspace(urlKey, deps = {}) {
  if (!urlKey) return [];
  const stores = requireStores(deps);
  const { lean = false, steps = false } = deps;
  const data = await _fetchWorkspaceData(urlKey, stores, { lean, steps });
  return loopsFromData(data, { lean });
}

/** All runs of a workspace, always with step views. */
export async function getRunsForWorkspace(urlKey, deps = {}) {
  if (!urlKey) return [];
  const stores = requireStores(deps);
  const { issueGraph = null, lean = false } = deps;
  const data = await _fetchWorkspaceData(urlKey, stores, { lean, steps: true });

  const now = new Date();
  const buildStartedAt = Date.now();
  const loops = loopsFromData(data, { lean, now });
  const runs = buildRuns(loops, { issueGraph, now });
  const buildMs = Date.now() - buildStartedAt;

  if (lean && process.env.OBSERVATION_FEED_TIMING === '1') {
    const t = data.timing;
    console.log(
      `[LIN-623 obs-timing] ws=${urlKey}` +
        ` readMs={live:${t.liveMs},history:${t.historyMs},status:${t.statusMs}}` +
        ` rows={history:${t.historyRows},status:${t.statusRows},live:${t.liveRows}}` +
        ` buildMs=${buildMs} loops=${loops.length} runs=${runs.length}` +
        ` projectedPrompt=${t.leanRead}`,
    );
  }
  return runs;
}

/** Union by id, last write winning. Rows without an id are kept as they are. */
function unionById(rows) {
  const byId = new Map();
  const withoutId = [];
  for (const row of rows) {
    if (row?.id) byId.set(row.id, row);
    else withoutId.push(row);
  }
  return [...byId.values(), ...withoutId];
}

/** Attach the step view that a `steps` read would have given this row. */
async function withStepView(urlKey, dispatchStore, item) {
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
 * Runs built from a subset of issues, always with step views and without an
 * issue graph. `extraItems` are rows no per-issue query can reach, such as
 * general autopilot anchors.
 */
export async function getRunsForIssues(
  urlKey,
  deps = {},
  issueIdentifiers = [],
  { lean = false, extraItems = [] } = {},
) {
  if (!urlKey) return [];
  const stores = requireStores(deps);
  const { dispatchStore, agentStatusStore } = stores;

  const identifiers = uniqueIdentifiers(issueIdentifiers);
  const extras = asArray(extraItems).filter((item) => item?.id);
  if (identifiers.length === 0 && extras.length === 0) return [];

  const since = lookbackStart();
  const [fetched, extraRows, extraStatuses] = await Promise.all([
    Promise.all(
      identifiers.map((issueIdentifier) =>
        _fetchWorkspaceData(urlKey, stores, { issueIdentifier, lean, steps: true }),
      ),
    ),
    Promise.all(extras.map((item) => withStepView(urlKey, dispatchStore, item))),
    Promise.all(
      extras
        .filter((item) => !item.issueIdentifier)
        .map((item) => agentStatusStore.listStatus(urlKey, { dispatchId: item.id, since })),
    ),
  ]);

  // Extras go last so that they override fetched rows with the same id.
  const isQueued = (item) => item.status === 'queued';
  const data = {
    live: unionById([
      ...fetched.flatMap((part) => part.live),
      ...extraRows.filter(isQueued),
    ]),
    history: unionById([
      ...fetched.flatMap((part) => part.history),
      ...extraRows.filter((item) => !isQueued(item)),
    ]),
    agentStatus: unionById([
      ...fetched.flatMap((part) => part.agentStatus),
      ...extraStatuses.flatMap((result) => asArray(result?.items)),
    ]),
  };

  const now = new Date();
  return buildRuns(loopsFromData(data, { lean, now }), { now });
}

// ---------------------------------------------------------------------------
// Internals, for tests and one internal consumer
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

I haven't run this or tested it against the project's other modules.

**Possible gap in the spec:** `taskPosition` must skip loops whose `abort` is `true`, but the Loop record has no `abort` key. I kept to the record's key list, so the check only works if a caller sets `abort` on the loop. If abort rows carry `reportsTo` and should be excluded from the count, `abort` needs adding to the Loop record.

Where the definition was open, I chose the following:

- **Status links:** an entry whose `dispatchId` matches a loop decorates it even if the entry's `taskIdentifier` is for another issue. The `taskIdentifier` rule applies only to matching by time window.
- **Same id in live and history:** both Loops go into the same run, not two runs with the same id. The history copy is used for step lookups.
- **Run id already in use:** if a standalone loop's id is already the key of an orphan run, the loop joins that run.
- **Follow-ups that can't be placed:** they stay unclaimed until the standalone pass, so a later follow-up group can still pull them into its thread.