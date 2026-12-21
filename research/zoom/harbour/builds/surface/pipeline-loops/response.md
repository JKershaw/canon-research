```js
// lib/pipeline-loops.js
//
// Joins dispatch rows (live queue + history archive) with agent-status entries
// into Loop records, one per dispatch attempt, and groups Loops into runs: an
// autopilot orchestrator with its workers, a follow-up thread, or a standalone
// dispatch. Everything except the store-reading functions is pure.

import {
  buildSessionTelemetry,
  parseHeartbeats,
  parseDecision,
} from './session-telemetry.js';
import {
  _findLastDecision,
  correlateDecisionCase,
  deriveLoopFacingFacts,
} from './digest-feedback.js';
import { READ_HORIZON_MS, TASK_LIFE_HORIZON } from './read-horizon.js';
import { toEpochMs } from './utils/time.js';
import {
  isEndedState,
  membership,
  stepViewOfLoop,
  STEP_STATE_WORDS,
} from './step-state.js';

export {
  isDecisionAnswerEntry,
  isDecisionLifecycleStampEntry,
} from './digest-feedback.js';

const LOOKBACK_MS = READ_HORIZON_MS;

// Statuses that mark an unresolved row handed in through `extraItems` as still
// sitting in the queue. Anything else has left it.
const LIVE_ROW_STATUSES = new Set(['queued', 'pending', 'live']);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function msOf(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return toEpochMs(value) ?? null;
}

function dateOf(value) {
  const ms = msOf(value);
  return ms === null ? null : new Date(ms);
}

function isoOf(value) {
  return dateOf(value)?.toISOString() ?? null;
}

function compareIds(a, b) {
  const left = String(a);
  const right = String(b);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Oldest first. Undated records count as oldest; ties break on id. */
function chronological(idKey) {
  return (a, b) =>
    (msOf(a.dispatchedAt) ?? 0) - (msOf(b.dispatchedAt) ?? 0) ||
    compareIds(a[idKey], b[idKey]);
}

function pushTo(map, key, value) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// ---------------------------------------------------------------------------
// Feedback and agent status
// ---------------------------------------------------------------------------

/** Timestamp of the first feedback entry that raised the given decision. */
export function firstRaisedAt(feedback, decisionId) {
  if (!Array.isArray(feedback) || !decisionId) return null;
  const raised = feedback.find(
    (entry) =>
      entry?.kind === 'decision' &&
      parseDecision(entry.message)?.decision_id === decisionId,
  );
  return raised?.timestamp ?? null;
}

function latestEntry(entries) {
  let best = null;
  let bestMs = -Infinity;
  for (const entry of entries) {
    const ms = msOf(entry.timestamp) ?? -Infinity;
    if (best === null || ms > bestMs) {
      best = entry;
      bestMs = ms;
    }
  }
  return best;
}

/**
 * Pick the agent-status entry that decorates a loop. An entry naming this
 * dispatch always wins. Otherwise the latest entry that names no dispatch and
 * falls between this dispatch and the next one is used. An entry naming a
 * different dispatch is never borrowed.
 */
export function _matchAgentStatusToLoop(loop, entries, nowDate) {
  const candidates = (entries ?? []).filter(Boolean);

  const exact = candidates.filter(
    (entry) => entry.dispatchId && entry.dispatchId === loop.loopId,
  );
  if (exact.length > 0) return latestEntry(exact);

  const lower = msOf(loop._dispatchedAtDate);
  if (lower === null) return null;
  const nowMs = msOf(nowDate) ?? Date.now();
  const upper = msOf(loop._upperDate) ?? nowMs;
  // A bound set by the next dispatch is exclusive; "now" is inclusive.
  const openEnded = upper >= nowMs;

  return latestEntry(
    candidates.filter((entry) => {
      if (entry.dispatchId) return false;
      const ms = msOf(entry.timestamp);
      if (ms === null || ms < lower) return false;
      return ms < upper || (openEnded && ms === upper);
    }),
  );
}

// ---------------------------------------------------------------------------
// Loop builder
// ---------------------------------------------------------------------------

function _deriveStage(agentAction, promptName) {
  return agentAction || promptName || 'unknown';
}

/** Facts come from the digest when the row's body is absent or not wanted. */
function factsOf(row, lean) {
  const hasBody = Array.isArray(row.feedback);
  if (row.feedbackDigest && (lean || !hasBody)) return row.feedbackDigest;
  return deriveLoopFacingFacts(hasBody ? row.feedback : [], row.dispatchedAt) ?? {};
}

function withinHorizon(row, source, now, horizon) {
  // A row still in the queue is current however old it is.
  if (source === 'live' || horizon === TASK_LIFE_HORIZON) return true;
  const times = [msOf(row.dispatchedAt), msOf(row.resolvedAt)].filter(
    (ms) => ms !== null,
  );
  if (times.length === 0) return true;
  return Math.max(...times) >= now.getTime() - LOOKBACK_MS;
}

/** Map each row to its step id and the merged metrics of that step's rows. */
function buildLineages(rows) {
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const lookup = (id) => rowsById.get(id) ?? null;

  const groups = new Map();
  for (const row of rows) {
    const lineageId = membership(row, lookup) ?? null;
    // A row outside any step is a group of its own, keyed by the row object.
    const key = lineageId ?? row;
    if (!groups.has(key)) groups.set(key, { lineageId, rows: [] });
    groups.get(key).rows.push(row);
  }

  const lineageByRow = new Map();
  for (const { lineageId, rows: members } of groups.values()) {
    const entries = members.flatMap((row) =>
      Array.isArray(row.feedback) ? row.feedback : [],
    );
    if (members.length > 1) {
      entries.sort((a, b) => (msOf(a?.timestamp) ?? 0) - (msOf(b?.timestamp) ?? 0));
    }
    const metrics = entries.length > 0 ? (parseHeartbeats(entries) ?? []) : [];
    let lastActivityMs = null;
    for (const metric of metrics) {
      const ms = msOf(metric.timestamp);
      if (ms !== null && (lastActivityMs === null || ms > lastActivityMs)) {
        lastActivityMs = ms;
      }
    }
    for (const row of members) {
      lineageByRow.set(row, { lineageId, metrics, lastActivityMs });
    }
  }
  return lineageByRow;
}

function stepFields(row) {
  if (row.stepState === undefined) return {};
  return {
    stepState: row.stepState,
    storedStepState: row.storedStepState ?? row.stepState,
    stepWords: row.stepWords ?? null,
    stepStatus: row.outcome ?? row.stepStatus ?? null,
    stepCompletedAt: isoOf(row.stepCompletedAt),
    runState: row.runState ?? null,
    stepLastActivityAt: isoOf(row.stepLastActivityAt),
  };
}

/** Key order is part of the Loop contract. */
function toLoop({ row, source, iteration, entry, lineage, lean }) {
  const isHistory = source === 'history';
  const facts = factsOf(row, lean);
  const { terminal, wake } = facts;
  const resolvedAt = isHistory ? row.resolvedAt || null : null;
  const agentAction = entry?.action || null;
  const promptName = row.promptName || null;

  return {
    loopId: row.id,
    issueIdentifier: row.issueIdentifier || null,
    issueId: row.issueId || null,
    issueTitle: row.issueTitle || null,
    issueUrl: row.issueUrl || null,
    ...(row.issueSource != null ? { issueSource: row.issueSource } : {}),
    iteration,
    kind: row.kind || null,
    reportsTo: row.reportsTo || null,
    runId: row.runId || null,
    followUpTo: row.followUpTo || null,
    maxTasks: row.maxTasks ?? null,
    promptName,
    ...(lean ? {} : { promptText: row.prompt || null }),
    dispatchedAt: row.dispatchedAt || null,
    takenAt: resolvedAt,
    resolvedAt,
    dispatchedBy: row.dispatchedBy || null,
    target: row.target || null,
    repo: row.repo || null,
    ...(row.takenByTokenLabel ? { machine: row.takenByTokenLabel } : {}),
    feedback: !lean && Array.isArray(row.feedback) ? row.feedback : [],
    ownEnd: terminal
      ? {
          status: terminal.status,
          at: terminal.entry?.timestamp ?? terminal.at ?? null,
        }
      : null,
    wakeMarker: wake?.marker || null,
    waitingMessage: wake?.waitingMessage || null,
    wakeAt: wake?.at || null,
    decision: facts.decision ?? null,
    decisionCase: facts.decisionCase ?? null,
    withdrawal: facts.withdrawal ?? null,
    withdrawalReversed: facts.withdrawalReversed ?? null,
    source,
    historyStatus: isHistory ? row.status || null : null,
    bookkeeping: row.bookkeeping || null,
    agentAction,
    agentStatus: entry?.status || null,
    agentSummary: entry?.summary || null,
    agentTimestamp: entry?.timestamp || null,
    agentTokenId: entry?.tokenId || null,
    agentTokenLabel: entry?.tokenLabel || null,
    stage: _deriveStage(agentAction, promptName),
    telemetry: facts.telemetry ?? null,
    toolPeak: lean ? (row.feedbackDigest?.telemetry?.toolPeak ?? null) : null,
    lineageId: lineage.lineageId,
    lineageMetrics: lineage.metrics,
    lineageLastActivityMs: lineage.lastActivityMs,
    ...stepFields(row),
  };
}

/** Pure Loop builder. Returns loops oldest first. */
function _buildLoops({
  liveItems = [],
  historyItems = [],
  agentStatusEntries = [],
  now = new Date(),
  lean = false,
  horizon,
} = {}) {
  // A row caught mid-move can be in both reads; the history copy is newer.
  const sourced = new Map();
  for (const row of liveItems) sourced.set(row.id, { row, source: 'live' });
  for (const row of historyItems) sourced.set(row.id, { row, source: 'history' });

  const byTime = chronological('id');
  const records = [...sourced.values()].sort((a, b) => byTime(a.row, b.row));

  const lineageByRow = buildLineages(records.map(({ row }) => row));

  const recordsByIssue = new Map();
  for (const record of records) {
    record.iteration = 1;
    record.upperDate = now;
    if (record.row.issueIdentifier) {
      pushTo(recordsByIssue, record.row.issueIdentifier, record);
    }
  }
  // Positions are counted before the horizon cut, so an attempt keeps its
  // number when older attempts age out of the window.
  for (const group of recordsByIssue.values()) {
    group.forEach((record, index) => {
      record.iteration = index + 1;
      record.upperDate = dateOf(group[index + 1]?.row.dispatchedAt) ?? now;
    });
  }

  const entriesByDispatch = new Map();
  const entriesByTask = new Map();
  for (const entry of agentStatusEntries) {
    if (!entry) continue;
    if (entry.dispatchId) pushTo(entriesByDispatch, entry.dispatchId, entry);
    else if (entry.taskIdentifier) pushTo(entriesByTask, entry.taskIdentifier, entry);
  }

  return records
    .filter(({ row, source }) => withinHorizon(row, source, now, horizon))
    .map(({ row, source, iteration, upperDate }) => {
      const candidates = [
        ...(entriesByDispatch.get(row.id) ?? []),
        ...(entriesByTask.get(row.issueIdentifier) ?? []),
      ];
      const entry = _matchAgentStatusToLoop(
        {
          loopId: row.id,
          _dispatchedAtDate: dateOf(row.dispatchedAt),
          _upperDate: upperDate,
        },
        candidates,
        now,
      );
      return toLoop({
        row,
        source,
        iteration,
        entry,
        lineage: lineageByRow.get(row),
        lean,
      });
    });
}

// ---------------------------------------------------------------------------
// Issue hierarchy
// ---------------------------------------------------------------------------

/** A parent that is not among the given issues is recorded as null. */
export function deriveIssueGraph(issues) {
  const list = (issues ?? []).filter((issue) => issue?.identifier);
  const identifierById = new Map(list.map((issue) => [issue.id, issue.identifier]));
  const parentOf = {};
  for (const issue of list) {
    parentOf[issue.identifier] = identifierById.get(issue.parent?.id) ?? null;
  }
  return { parentOf };
}

function _hierarchyHelpers(issueGraph) {
  const parents = new Map(Object.entries(issueGraph?.parentOf ?? {}));
  const children = new Map();
  for (const [child, parent] of parents) {
    if (parent) pushTo(children, parent, child);
  }

  // Both walks track visited ids, so a malformed cyclic graph terminates.
  return {
    /** Breadth-first, nearest level first. */
    descendantsOf(id) {
      const seen = new Set([id]);
      const queue = [id];
      for (const current of queue) {
        for (const child of children.get(current) ?? []) {
          if (seen.has(child)) continue;
          seen.add(child);
          queue.push(child);
        }
      }
      return queue.slice(1);
    },
    /** Nearest ancestor first. */
    ancestorsOf(id) {
      const seen = new Set([id]);
      const ancestors = [];
      let current = parents.get(id);
      while (current && !seen.has(current)) {
        seen.add(current);
        ancestors.push(current);
        current = parents.get(current);
      }
      return ancestors;
    },
  };
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

function _stepEndedAt(loop) {
  const view = stepViewOfLoop(loop);
  return view && isEndedState(view.state) ? (view.completedAt ?? null) : null;
}

function _runWindow(autopilotLoop, now) {
  return {
    start: dateOf(autopilotLoop?.dispatchedAt),
    end: (autopilotLoop && dateOf(_stepEndedAt(autopilotLoop))) ?? now,
  };
}

function isAutopilot(loop) {
  if (loop.kind === 'autopilot') return true;
  // A loop that hangs off another one is a worker or a continuation.
  if (loop.reportsTo || loop.followUpTo) return false;
  return (
    loop.maxTasks != null ||
    /^autopilot\b/i.test(loop.promptName ?? '') ||
    /^autopilot\b/i.test(loop.agentAction ?? '')
  );
}

/**
 * Find an orchestrator for a loop that carries no link of its own: the most
 * recently started autopilot whose window covers the dispatch and whose seed
 * issue is the loop's issue or an ancestor of it.
 */
function orchestratorInference(loops, issueGraph, now) {
  const { descendantsOf } = _hierarchyHelpers(issueGraph);
  const autopilots = loops
    .filter((loop) => isAutopilot(loop) && loop.issueIdentifier)
    .map((loop) => {
      const { start, end } = _runWindow(loop, now);
      return {
        loop,
        startMs: msOf(start),
        endMs: msOf(end),
        scope: new Set([loop.issueIdentifier, ...descendantsOf(loop.issueIdentifier)]),
      };
    })
    .filter(({ startMs }) => startMs !== null)
    .sort((a, b) => b.startMs - a.startMs || compareIds(a.loop.loopId, b.loop.loopId));

  return (loop) => {
    if (loop.runId || loop.reportsTo || loop.followUpTo) return null;
    if (!loop.issueIdentifier || isAutopilot(loop)) return null;
    const ms = msOf(loop.dispatchedAt);
    if (ms === null) return null;
    const match = autopilots.find(
      ({ startMs, endMs, scope }) =>
        ms >= startMs && ms <= endMs && scope.has(loop.issueIdentifier),
    );
    return match?.loop ?? null;
  };
}

/** Partition loops into `{ runId, anchor, loops }` groups. */
function groupLoops(loops, issueGraph, now) {
  const byId = new Map(loops.map((loop) => [loop.loopId, loop]));
  const inferOrchestrator = orchestratorInference(loops, issueGraph, now);

  const linked = (loop, id) => (id && id !== loop.loopId ? byId.get(id) : undefined);

  const runIdOf = (loop) => {
    const path = [];
    const seen = new Set();
    let current = loop;
    while (!seen.has(current.loopId)) {
      seen.add(current.loopId);
      path.push(current.loopId);

      const stamped = current.runId && current.runId !== current.loopId;
      // The stamp still identifies the run when its anchor is not loaded.
      if (stamped && !byId.has(current.runId)) return current.runId;

      const next =
        linked(current, current.runId) ??
        linked(current, current.reportsTo) ??
        linked(current, current.followUpTo) ??
        inferOrchestrator(current);
      if (!next) return current.loopId;
      current = next;
    }
    // The links form a cycle: every member must settle on the same id.
    const cycle = path.slice(path.indexOf(current.loopId));
    return cycle.sort(compareIds)[0];
  };

  const groups = new Map();
  for (const loop of loops) pushTo(groups, runIdOf(loop), loop);

  const byTime = chronological('loopId');
  return [...groups].map(([runId, members]) => {
    const ordered = [...members].sort(byTime);
    const anchor = byId.get(runId) ?? ordered.find(isAutopilot) ?? ordered[0];
    return { runId, anchor, loops: ordered };
  });
}

/** The orchestrator and its own continuations, as opposed to its workers. */
function orchestratorIds(anchor, orderedLoops) {
  const ids = new Set([anchor.loopId]);
  for (const loop of orderedLoops) {
    if (isAutopilot(loop) || (loop.followUpTo && ids.has(loop.followUpTo))) {
      ids.add(loop.loopId);
    }
  }
  return ids;
}

function distinctIssues(loops) {
  return [...new Set(loops.map((loop) => loop.issueIdentifier).filter(Boolean))];
}

function taskPositionOf(anchor, orderedLoops) {
  if (anchor?.maxTasks == null) return null;
  const orchestrators = orchestratorIds(anchor, orderedLoops);
  const workers = orderedLoops.filter((loop) => !orchestrators.has(loop.loopId));
  return { count: distinctIssues(workers).length, maxTasks: anchor.maxTasks };
}

/** A run is complete once every one of its steps has ended. */
function completedAtOf(loops) {
  let latest = null;
  for (const loop of loops) {
    const ms = msOf(_stepEndedAt(loop));
    if (ms === null) return null;
    if (latest === null || ms > latest) latest = ms;
  }
  return isoOf(latest);
}

function _assembleRun(runId, anchorLoop, loops) {
  const byTime = chronological('loopId');
  // Anchor first, then oldest first. A new array over the same Loop objects.
  const ordered = [...loops].sort(
    (a, b) => Number(b === anchorLoop) - Number(a === anchorLoop) || byTime(a, b),
  );
  const anchor = anchorLoop ?? ordered[0] ?? null;
  const dispatchedAt =
    anchor?.dispatchedAt ??
    ordered.find((loop) => loop.dispatchedAt)?.dispatchedAt ??
    null;
  const completedAt = completedAtOf(ordered);

  return {
    runId,
    seedIssue: anchor?.issueIdentifier ?? null,
    tasksTouched: distinctIssues(ordered),
    loops: ordered,
    dispatchedAt,
    completedAt,
    telemetry: buildSessionTelemetry({ dispatchedAt, completedAt, loops: ordered }),
    taskPosition: taskPositionOf(anchor, ordered),
  };
}

/** Pure grouping of Loops into runs, most recently dispatched first. */
export function buildRuns(loops = [], { issueGraph = null, now = new Date() } = {}) {
  return groupLoops(loops, issueGraph, now)
    .map(({ runId, anchor, loops: members }) => _assembleRun(runId, anchor, members))
    .sort(
      (a, b) =>
        (msOf(b.dispatchedAt) ?? 0) - (msOf(a.dispatchedAt) ?? 0) ||
        compareIds(a.runId, b.runId),
    );
}

/**
 * Map `${workspaceUrlKey}::${loopId}` to run id. Workspaces are grouped
 * separately, so a link never crosses from one into another.
 */
export function runIdByLoop(loops = [], { now = new Date() } = {}) {
  const byWorkspace = new Map();
  for (const loop of loops) pushTo(byWorkspace, loop.workspaceUrlKey, loop);

  const result = new Map();
  for (const [workspaceUrlKey, members] of byWorkspace) {
    for (const group of groupLoops(members, null, now)) {
      for (const loop of group.loops) {
        result.set(`${workspaceUrlKey}::${loop.loopId}`, group.runId);
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Store reads
// ---------------------------------------------------------------------------

function timingEnabled() {
  const flag = process.env.OBSERVATION_FEED_TIMING;
  return Boolean(flag) && flag !== '0' && flag !== 'false';
}

async function timed(read) {
  const startedAt = performance.now();
  const value = await read();
  return { value, ms: Math.round(performance.now() - startedAt) };
}

/** Status only decorates loops, so losing it must not take the loops down. */
async function readAgentStatus(agentStatusStore, urlKey, opts) {
  if (!agentStatusStore) return [];
  try {
    const result = await agentStatusStore.listStatus(urlKey, opts);
    return result?.items ?? [];
  } catch (error) {
    console.warn(
      `[pipeline-loops] agent status read failed for ${urlKey}; continuing without it:`,
      error?.message ?? error,
    );
    return [];
  }
}

async function attachStepViews(dispatchStore, urlKey, rows, { live }) {
  let failures = 0;
  let lastError = null;

  const attached = await Promise.all(
    rows.map(async (row) => {
      let view;
      try {
        view = await dispatchStore.stepViewOfId(urlKey, row.id);
      } catch (error) {
        failures += 1;
        lastError = error;
        return row;
      }
      if (view) {
        return {
          ...row,
          stepState: view.stepState,
          storedStepState: view.storedState,
          stepWords: view.stepWords,
          stepStatus: view.status,
          stepCompletedAt: view.completedAt,
          runState: view.runState,
          stepLastActivityAt: view.lastActivityAt,
        };
      }
      // Nobody has picked the row up yet, so no step is recorded for it.
      if (live && row.stepState === undefined) {
        return { ...row, stepState: 'queued', stepWords: STEP_STATE_WORDS.queued };
      }
      return row;
    }),
  );

  if (failures > 0) {
    console.warn(
      `[pipeline-loops] ${failures} of ${rows.length} step views failed for ${urlKey}:`,
      lastError?.message ?? lastError,
    );
  }
  return attached;
}

/**
 * Read all three sources for a workspace. `issueIdentifier` narrows the read
 * to one issue (string) or a set of issues (array). A failed dispatch read
 * rejects: an empty result would look like an empty workspace.
 */
async function _fetchWorkspaceData(
  urlKey,
  { dispatchStore, agentStatusStore },
  { issueIdentifier, lean = false, noPrompt = false, horizon, steps = false } = {},
) {
  if (!dispatchStore) throw new TypeError('pipeline-loops: dispatchStore is required');

  const scoped = issueIdentifier !== undefined && issueIdentifier !== null;
  const horizonOpts = horizon === undefined ? {} : { horizon };
  const rowOpts = {
    ...(scoped ? { issueIdentifier } : {}),
    ...(noPrompt ? { noPrompt: true } : {}),
    ...horizonOpts,
  };
  const statusOpts = {
    ...(scoped ? { taskIdentifier: issueIdentifier } : {}),
    ...horizonOpts,
  };

  const [liveRead, historyRead, statusRead] = await Promise.all([
    timed(() =>
      lean
        ? dispatchStore.listItems(urlKey, rowOpts)
        : dispatchStore.listItemsWithPrompt(urlKey, rowOpts),
    ),
    timed(() =>
      lean
        ? dispatchStore.listHistory(urlKey, rowOpts)
        : dispatchStore.listHistoryWithBodies(urlKey, rowOpts),
    ),
    timed(() => readAgentStatus(agentStatusStore, urlKey, statusOpts)),
  ]);

  let live = liveRead.value ?? [];
  let history = historyRead.value?.items ?? [];
  const agentStatus = statusRead.value;

  const timing = {
    liveMs: liveRead.ms,
    historyMs: historyRead.ms,
    statusMs: statusRead.ms,
    liveRows: live.length,
    historyRows: history.length,
    statusRows: agentStatus.length,
    leanRead: lean,
  };
  if (timingEnabled()) {
    console.log(`[pipeline-loops] read ${urlKey} ${JSON.stringify(timing)}`);
  }

  if (scoped) {
    // Holds the scope even if a store treats the filter as a hint.
    const wanted = new Set([issueIdentifier].flat());
    live = live.filter((row) => wanted.has(row.issueIdentifier));
    history = history.filter((row) => wanted.has(row.issueIdentifier));
  }

  if (steps) {
    [live, history] = await Promise.all([
      attachStepViews(dispatchStore, urlKey, live, { live: true }),
      attachStepViews(dispatchStore, urlKey, history, { live: false }),
    ]);
  }

  return { live, history, agentStatus, timing };
}

function loopsFromData(data, { lean = false, horizon } = {}) {
  return _buildLoops({
    liveItems: data.live,
    historyItems: data.history,
    agentStatusEntries: data.agentStatus,
    now: new Date(),
    lean,
    horizon,
  });
}

function distinctIdentifiers(issueIdentifiers) {
  return [...new Set(issueIdentifiers ?? [])].filter(Boolean);
}

export async function redigestHistoryRows(ids, dispatchStore, opts) {
  return dispatchStore.redigestHistoryRows(ids, opts);
}

/** Loops of one issue, with bodies. */
export async function getLoopsForIssue(urlKey, issueIdentifier, deps = {}) {
  // Without an identifier the read would widen to the whole workspace.
  if (!issueIdentifier) return [];
  const { dispatchStore, agentStatusStore, horizon, noPrompt = false, steps = false } = deps;
  const data = await _fetchWorkspaceData(
    urlKey,
    { dispatchStore, agentStatusStore },
    { issueIdentifier, noPrompt, horizon, steps },
  );
  return loopsFromData(data, { horizon });
}

/** Lean loops of a set of issues, in one batched read per store. */
export async function getLoopsForIssues(urlKey, issueIdentifiers, deps = {}) {
  const identifiers = distinctIdentifiers(issueIdentifiers);
  if (identifiers.length === 0) return [];
  const { dispatchStore, agentStatusStore, steps = false } = deps;
  const data = await _fetchWorkspaceData(
    urlKey,
    { dispatchStore, agentStatusStore },
    { issueIdentifier: identifiers, lean: true, steps },
  );
  return loopsFromData(data, { lean: true });
}

/** All loops of a workspace. */
export async function getLoopsForWorkspace(urlKey, deps = {}) {
  const { dispatchStore, agentStatusStore, lean = false, steps = false } = deps;
  const data = await _fetchWorkspaceData(
    urlKey,
    { dispatchStore, agentStatusStore },
    { lean, steps },
  );
  return loopsFromData(data, { lean });
}

/** All runs of a workspace, with step views. */
export async function getRunsForWorkspace(urlKey, deps = {}) {
  const { dispatchStore, agentStatusStore, issueGraph = null, lean = false } = deps;
  const loops = await getLoopsForWorkspace(urlKey, {
    dispatchStore,
    agentStatusStore,
    lean,
    steps: true,
  });
  return buildRuns(loops, { issueGraph });
}

/**
 * Runs built from a subset of issues, with step views. `extraItems` are rows
 * no per-issue query can reach, such as general autopilot anchors.
 */
export async function getRunsForIssues(
  urlKey,
  deps = {},
  issueIdentifiers = [],
  { lean = false, extraItems = [] } = {},
) {
  const { dispatchStore, agentStatusStore } = deps;
  const identifiers = distinctIdentifiers(issueIdentifiers);

  const data =
    identifiers.length > 0
      ? await _fetchWorkspaceData(
          urlKey,
          { dispatchStore, agentStatusStore },
          { issueIdentifier: identifiers, lean, steps: true },
        )
      : { live: [], history: [], agentStatus: [] };

  // The stores' own copy of a row wins over the one handed in.
  const known = new Set([...data.live, ...data.history].map((row) => row.id));
  const extras = extraItems.filter((row) => row && !known.has(row.id));
  if (extras.length > 0) {
    const isLive = (row) => !row.resolvedAt && LIVE_ROW_STATUSES.has(row.status);
    const [extraLive, extraHistory] = await Promise.all([
      attachStepViews(dispatchStore, urlKey, extras.filter(isLive), { live: true }),
      attachStepViews(
        dispatchStore,
        urlKey,
        extras.filter((row) => !isLive(row)),
        { live: false },
      ),
    ]);
    data.live = [...data.live, ...extraLive];
    data.history = [...data.history, ...extraHistory];
  }

  return buildRuns(loopsFromData(data, { lean }));
}

// ---------------------------------------------------------------------------
// Test surface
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

I haven't run this, and I couldn't see the neighbouring files. The definition left these points open, so check them against the project before you merge:

- **Store options:** the option names weren't given. I pass `issueIdentifier` (a string, or an array for batched reads), `horizon` and `noPrompt` to the dispatch store, and `taskIdentifier` and `horizon` to the status store. Rows are also filtered by issue locally, so an ignored filter costs speed, not correctness. A store that rejects an array would break the batched reads.
- **Digest shape:** I assume `feedbackDigest` has the same shape as the `deriveLoopFacingFacts` result.
- **Lean metrics:** lean rows have no feedback bodies, so `lineageMetrics` is `[]` and `lineageLastActivityMs` is null for them. If the digest carries metrics, `buildLineages` is where to read them.
- **Autopilot detection:** a loop counts as an orchestrator if `kind === 'autopilot'`. It also counts if it has no parent link and either has `maxTasks` or has a prompt or action name starting with "autopilot".
- **Run grouping:** links are followed in the order `runId`, `reportsTo`, `followUpTo`. Loops with none of these join an autopilot only if its time window and issue hierarchy both fit.
- **Extra items:** a row in `extraItems` counts as live only if it has no `resolvedAt` and its status is `queued`, `pending` or `live`.
- **Unused import:** I left out `isSessionTarget` because the definition doesn't say what should differ for cli/web targets. If the old file special-cased them, that behaviour needs to be added back.