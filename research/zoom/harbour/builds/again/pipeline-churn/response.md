```js
// lib/pipeline-churn.js
//
// Pure analysis of one ticket's dispatches: which cause produced each one, which
// row each wake belongs to, how long things took, and the roll-up across tickets.
// All fetching lives in scripts/pipeline-churn.mjs. Nothing here does I/O or
// mutates its arguments.

import { wakeMarkerOf } from './dispatch-terminal.js';
import { toEpochMs } from './utils/time.js';
import { BLIND_READ_KIND } from './prompts/blind-read-words.js';
import {
  VERDICT_JUDGEMENTS,
  verdictCoverageAt,
  verdictsInWindow,
} from './records/verdict-facts.js';

/** How far a wake may be from the end that caused it. */
export const WAKE_MATCH_MS = 60_000;

/** An aborted worker whose own turn was at most this long did no real work. */
export const ABORTED_EARLY_MS = 120_000;

/** How far an abort-carrying custom row may be from the worker it aborted. */
const ABORT_CARRIER_MS = 60_000;

/** A resume counts as "answered near" from this long before the answer... */
const RULING_BEFORE_MS = 5_000;
/** ...to this long after it. */
const RULING_AFTER_MS = 60_000;

export const FIRST_PASS_KINDS = new Set([
  'research',
  'design',
  'spike',
  'scoping',
  'context',
  'triage',
  'bug',
  'look-into',
  'survey-task',
  'survey-place',
]);

export const CAUSES = {
  'stage-path': {
    label:
      'stage path (autopilot, first implementation, its leftover step, review, a blind read per change, close-out)',
    defaultReading: 'needed',
  },
  'first-pass-stage': {
    label: 'first research / design / plan / plan-review',
    defaultReading: 'needed',
  },
  'plan-rejected': {
    label: 'plan sent back by plan-review (re-plan + re-review)',
    defaultReading: 'judge per finding',
  },
  'review-changes': {
    label: 'review asked for changes (fix round + re-review)',
    defaultReading: 'judge per finding',
  },
  'fixes-outside-close-out': {
    label: 'fix round after an Approve (close-out owns those fixes)',
    defaultReading: 'avoidable',
  },
  'ci-red': {
    label: 'CI red on the PR',
    defaultReading: 'needed',
  },
  'ci-wake-worker': {
    label: 'CI-finished wake to a worker parked on its own PR',
    defaultReading: 'needed',
  },
  'ci-wake-orchestrator': {
    label: 'CI-finished wake to an autopilot parked on a child',
    defaultReading: 'avoidable',
  },
  'ruling-resume': {
    label: 'resume after a ruling was answered',
    defaultReading: 'judge per ruling',
  },
  'close-out-held': {
    label: 'close-out held, then re-dispatched',
    defaultReading: 'judge per hold',
  },
  'stall-recovery': {
    label: 'worker went quiet: probe, abort or re-dispatch',
    defaultReading: 'avoidable',
  },
  'aborted-before-work': {
    label: 'dispatch aborted before doing work (misroute or duplicate)',
    defaultReading: 'avoidable',
  },
  'concurrent-duplicate': {
    label: 'a second live session of the same stage',
    defaultReading: 'avoidable',
  },
  audit: {
    label: 'retrospective audit',
    defaultReading: 'orchestrator choice',
  },
  'operator-follow-up': {
    label: 'other custom dispatch (operator note or probe)',
    defaultReading: 'judge per row',
  },
  'repeat-stage': {
    label: 'a stage repeated with no verdict asking for it',
    defaultReading: 'judge per row',
  },
  'unattributed-wake': {
    label: 'wake no row explains',
    defaultReading: 'unknown',
  },
  'not-measured': {
    label: 'verdict not read from records (before the cutover, or no verdict record in the window)',
    defaultReading: 'unknown',
  },
};

const ORCHESTRATION_KINDS = new Set(['autopilot', 'wake', 'custom']);
const CHANGES_ASKED = new Set(['request-changes', 'needs-discussion']);

const POST_DEPLOY_TEXT =
  /post-deploy|after the deploy|on production|production check|production access|live check|in production/i;
const MERGE_HELD_TEXT =
  /\b(?:did not|didn't|not yet|haven't) merge|merge is held|held the merge|hold the merge|is (?:still )?(?:open and )?unmerged/i;

const STARTED_TASK_TEXT = /^\[started\][^\n]*\nTask: .*? — "(.*)"/;
const STALLED_TEXT =
  /^\[stalled\?\] no tool activity for (?:(\d+)h(?![a-z]))?\s*(?:(\d+)m(?![a-z]))?\s*(?:(\d+)s(?![a-z]))?/;
const CI_FINISHED_TEXT = /^CI finished on (\S+) \(head \w+\): (\w+)/;

const isWorker = (row) => !ORCHESTRATION_KINDS.has(row.kind);
const id8 = (row) => String(row.id ?? '').slice(0, 8);
const messageOf = (entry) => (typeof entry?.message === 'string' ? entry.message : '');
const isoOrNull = (ms) => (ms === null ? null : new Date(ms).toISOString());
const verdict = (cause, note = null, ownerId = null) => ({ cause, note, ownerId });

// ---------------------------------------------------------------------------
// Row measurements
// ---------------------------------------------------------------------------

/** Feedback entries with their parsed time (null when absent), in given order. */
function timedFeedback(row) {
  const feedback = Array.isArray(row.feedback) ? row.feedback : [];
  return feedback
    .filter(Boolean)
    .map((entry) => ({ entry, t: toEpochMs(entry.timestamp) ?? null }));
}

/**
 * Feedback at or after dispatch. A resumed row can carry its lineage's earlier
 * feedback, so once the dispatch time is known an undated entry is not trusted.
 */
function feedbackSinceDispatch(row) {
  const startMs = toEpochMs(row.dispatchedAt) ?? null;
  const all = timedFeedback(row);
  if (startMs === null) return all;
  return all.filter(({ t }) => t !== null && t >= startMs);
}

/** Oldest first; undated entries go last, in their given order. */
function byTime(a, b) {
  if (a.t === b.t) return 0;
  if (a.t === null) return 1;
  if (b.t === null) return -1;
  return a.t - b.t;
}

/** First line of the row's task prompt, or ''. */
export function taskHead(row) {
  if (typeof row.promptHead === 'string' && row.promptHead !== '') return row.promptHead;
  for (const { entry } of feedbackSinceDispatch(row)) {
    const match = STARTED_TASK_TEXT.exec(messageOf(entry));
    if (match) return match[1];
  }
  return '';
}

/** The row's own turn: from dispatch to its first wake marker. */
export function ownSegment(row) {
  const startMs = toEpochMs(row.dispatchedAt) ?? null;
  let endMs = null;
  let marker = null;
  let text = '';

  for (const { entry, t } of feedbackSinceDispatch(row).sort(byTime)) {
    const found = wakeMarkerOf(entry);
    if (!found) continue;
    endMs = t;
    marker = found;
    text = messageOf(entry);
    break;
  }

  // Only an abort may fall back to the row's own timestamps: on wake and custom
  // rows completedAt is the end of the whole lineage, not of this turn.
  if (marker === null && row.status === 'aborted') {
    endMs = toEpochMs(row.completedAt) ?? toEpochMs(row.closedAt) ?? null;
    marker = 'aborted';
  }

  const wallMs = startMs === null || endMs === null ? null : Math.max(0, endMs - startMs);
  return { startMs, endMs, wallMs, marker, text };
}

/** Every dated wake marker at or after dispatch, oldest first. */
export function markerEntries(row) {
  const found = [];
  for (const { entry, t } of feedbackSinceDispatch(row)) {
    if (t === null) continue;
    const marker = wakeMarkerOf(entry);
    if (marker) found.push({ t, marker, text: messageOf(entry) });
  }
  return found.sort(byTime);
}

/** Dispatch to the end of the lineage, parked time included. */
export function workerSpanMs(row) {
  const startMs = toEpochMs(row.dispatchedAt) ?? null;
  if (startMs === null) return null;

  let endMs = toEpochMs(row.completedAt) ?? toEpochMs(row.closedAt) ?? null;
  if (endMs === null) {
    for (const { t } of timedFeedback(row)) {
      if (t !== null && (endMs === null || t > endMs)) endMs = t;
    }
  }
  return endMs === null ? null : Math.max(0, endMs - startMs);
}

/** Longest reported tool stall that lies wholly between dispatch and `untilMs`. */
export function longestStallMs(row, untilMs = Infinity) {
  const startMs = toEpochMs(row.dispatchedAt) ?? null;
  if (startMs === null) return 0;

  let longest = 0;
  for (const { entry, t } of timedFeedback(row)) {
    if (t === null || t < startMs || t > untilMs) continue;
    const match = STALLED_TEXT.exec(messageOf(entry));
    if (!match) continue;
    const [, hours = 0, minutes = 0, seconds = 0] = match;
    const stallMs = (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
    if (t - stallMs < startMs) continue;
    longest = Math.max(longest, stallMs);
  }
  return longest;
}

// ---------------------------------------------------------------------------
// Ticket context
// ---------------------------------------------------------------------------

function buildContext(ticket) {
  const at = (row) => toEpochMs(row.dispatchedAt) ?? 0;
  const rows = [...(ticket.rows ?? [])].sort((a, b) => at(a) - at(b));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const segments = new Map(rows.map((row) => [row, ownSegment(row)]));

  return {
    rows,
    byId,
    at,
    segment: (row) => segments.get(row),
    /** The worker row this row follows up into, if it is on this ticket. */
    followedWorker(row) {
      if (row.followUpTo == null) return null;
      const target = byId.get(row.followUpTo);
      return target && isWorker(target) ? target : null;
    },
    verdicts: ticket.verdicts,
    events: rulingEvents(ticket.questions),
  };
}

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

/**
 * The verdict on `prior`, read from the records only.
 * `stage` is 'review' or 'plan-review'.
 */
function readVerdict(ctx, stage, prior, row) {
  const judgement =
    stage === 'review' ? VERDICT_JUDGEMENTS.review : VERDICT_JUDGEMENTS.planReview;
  const prefix = prior ? `${stage} ${id8(prior)}: ` : '';
  const notMeasured = (reason) => ({
    measured: false,
    outcome: null,
    note: `${prefix}not measured (${reason})`,
  });

  if (!prior) return notMeasured('no earlier row of that stage to judge');
  if (!ctx.verdicts?.measured) {
    return notMeasured(ctx.verdicts?.reason || 'the verdict records were not read');
  }
  const coverage = verdictCoverageAt(prior.dispatchedAt);
  if (!coverage.covered) return notMeasured(coverage.reason);

  const inWindow = verdictsInWindow(ctx.verdicts.verdicts ?? [], {
    judgement,
    from: prior.dispatchedAt,
    to: row.dispatchedAt ?? null,
  });
  let latest = null;
  let latestMs = -Infinity;
  for (const candidate of inWindow) {
    const ms = toEpochMs(candidate.at) ?? -Infinity;
    if (latest === null || ms >= latestMs) {
      latest = candidate;
      latestMs = ms;
    }
  }
  if (!latest) return notMeasured(`no ${judgement} verdict record written in its window`);

  return { measured: true, outcome: latest.outcome, note: `${prefix}${latest.outcome}` };
}

/** The cause a repeated stage gets from the verdict that preceded it. */
function causeFromVerdict(reading, { changes, approve = 'repeat-stage' }) {
  if (!reading.measured) return 'not-measured';
  if (CHANGES_ASKED.has(reading.outcome)) return changes;
  if (reading.outcome === 'approve') return approve;
  return 'repeat-stage';
}

// ---------------------------------------------------------------------------
// Workers
// ---------------------------------------------------------------------------

/** The earliest strictly earlier row of the same kind that is still running. */
function liveSibling(ctx, row) {
  const now = ctx.at(row);
  return ctx.rows.find((other) => {
    if (other === row || other.kind !== row.kind || ctx.at(other) >= now) return false;
    const { endMs, marker } = ctx.segment(other);
    return other.status !== 'aborted' && marker !== 'blocked' && (endMs === null || endMs > now);
  });
}

function classifyWorkers(ctx, results) {
  const seen = new Set();
  // Latest row of each stage that the per-stage rules handled.
  const previous = new Map();
  let implementedSinceReview = false;
  let blindReadSeen = false;

  const classifyImplementation = (row) => {
    if (!seen.has(row.kind)) return verdict('stage-path');
    const prior = previous.get('implementation');
    if (prior?.status === 'aborted') {
      return verdict('stall-recovery', `previous implementation ${id8(prior)} aborted`);
    }
    const review = previous.get('review');
    if (review && !implementedSinceReview) {
      const reading = readVerdict(ctx, 'review', review, row);
      const cause = causeFromVerdict(reading, {
        changes: 'review-changes',
        approve: 'fixes-outside-close-out',
      });
      return verdict(cause, reading.note);
    }
    return verdict('repeat-stage');
  };

  const classifyCloseOut = (row) => {
    if (!seen.has(row.kind)) return verdict('stage-path');
    const prior = previous.get('close-out');
    if (prior?.status === 'aborted') {
      return verdict('stall-recovery', `previous close-out ${id8(prior)} aborted`);
    }
    const last = prior && markerEntries(prior).findLast(({ t }) => t <= ctx.at(row));
    if (last?.marker === 'blocked') {
      const postDeploy = POST_DEPLOY_TEXT.test(last.text) && !MERGE_HELD_TEXT.test(last.text);
      return verdict(
        'close-out-held',
        postDeploy ? 'held on a post-deploy check' : 'held before the merge',
      );
    }
    return verdict('repeat-stage');
  };

  const classifyStage = (row) => {
    switch (row.kind) {
      case 'implementation':
        return classifyImplementation(row);
      case 'close-out':
        return classifyCloseOut(row);
      case 'review': {
        if (!seen.has(row.kind)) return verdict('stage-path');
        const reading = readVerdict(ctx, 'review', previous.get('review'), row);
        return verdict(
          causeFromVerdict(reading, { changes: 'review-changes' }),
          `re-review; ${reading.note}`,
        );
      }
      case 'plan':
      case 'plan-review': {
        if (!seen.has(row.kind)) return verdict('first-pass-stage');
        const reading = readVerdict(ctx, 'plan-review', previous.get('plan-review'), row);
        return verdict(
          causeFromVerdict(reading, { changes: 'plan-rejected' }),
          row.kind === 'plan' ? reading.note : `re-review; ${reading.note}`,
        );
      }
      case 'retrospective-audit':
        return verdict('audit');
      default:
        if (FIRST_PASS_KINDS.has(row.kind)) {
          return verdict(seen.has(row.kind) ? 'repeat-stage' : 'first-pass-stage');
        }
        return verdict('repeat-stage', row.kind);
    }
  };

  for (const row of ctx.rows) {
    if (!isWorker(row)) continue;

    const ownWallMs = ctx.segment(row).wallMs ?? 0;
    if (row.status === 'aborted' && ownWallMs <= ABORTED_EARLY_MS) {
      const seconds = Math.round(ownWallMs / 1000);
      results.set(row, verdict('aborted-before-work', `${row.kind} aborted after ${seconds}s`));
      continue; // never counts as its stage having been seen
    }

    if (row.kind === 'leftover') {
      results.set(row, verdict('stage-path', 'leftover step'));
    } else if (row.kind === BLIND_READ_KIND) {
      results.set(row, verdict(blindReadSeen ? 'repeat-stage' : 'stage-path', 'blind read'));
      blindReadSeen = true;
    } else {
      const target = ctx.followedWorker(row);
      const sibling = target ? null : liveSibling(ctx, row);
      if (target) {
        results.set(
          row,
          verdict('stall-recovery', `follow-up into ${target.kind} ${id8(target)}`),
        );
      } else if (sibling) {
        results.set(
          row,
          verdict('concurrent-duplicate', `${sibling.kind} ${id8(sibling)} still live`),
        );
      } else {
        results.set(row, classifyStage(row));
        previous.set(row.kind, row);
        if (row.kind === 'implementation') implementedSinceReview = true;
        if (row.kind === 'review') implementedSinceReview = false;
        if (row.kind === 'retrospective-audit') blindReadSeen = false;
      }
    }
    seen.add(row.kind);
  }
}

// ---------------------------------------------------------------------------
// Customs
// ---------------------------------------------------------------------------

function rulingEvents(questions) {
  return (questions ?? []).map((q) => ({
    decisionId: q.id ?? null,
    question: q.asks ?? '',
    labels: Array.isArray(q.options)
      ? q.options.filter((option) => typeof option === 'string' && option !== '')
      : [],
    loopId: q.runId ?? null,
    raisedMs: toEpochMs(q.raisedAt) ?? null,
    resolvedMs: toEpochMs(q.resolvedAt) ?? null,
    outcome: q.outcome ?? null,
  }));
}

/** The ruling this custom row resumes after, or null. */
function matchRuling(ctx, row, head) {
  const { startMs } = ctx.segment(row);
  const answeredNear = ({ resolvedMs }) =>
    startMs !== null &&
    resolvedMs !== null &&
    startMs >= resolvedMs - RULING_BEFORE_MS &&
    startMs <= resolvedMs + RULING_AFTER_MS;

  // A question raised from a wake belongs to the session that wake resumed.
  const askingRun = ({ loopId }) => {
    const asker = ctx.byId.get(loopId);
    return asker?.kind === 'wake' ? asker.followUpTo : loopId;
  };
  const askedByTarget = (event) =>
    row.followUpTo != null && askingRun(event) === row.followUpTo;

  // Deliberately no time limit: an answer's own words identify it at any distance.
  const headText = head.replace(/…$/, '');
  const labelled = ({ labels }) =>
    headText !== '' &&
    labels.some((label) => label.startsWith(headText) || headText.startsWith(label));

  return (
    ctx.events.find((event) => answeredNear(event) && askedByTarget(event)) ??
    ctx.events.find(labelled) ??
    ctx.events.find(answeredNear) ??
    null
  );
}

/** The aborted worker whose abort this aborted custom row delivered, if any. */
function abortedWorkerFor(ctx, row) {
  if (row.status !== 'aborted') return null;
  const own = ctx.segment(row);
  const endMs = own.endMs ?? own.startMs;
  if (endMs === null) return null;

  return ctx.rows.find((worker) => {
    if (!isWorker(worker) || worker.status !== 'aborted') return false;
    if (ctx.at(worker) > ctx.at(row) + ABORT_CARRIER_MS) return false;
    const workerEndMs = ctx.segment(worker).endMs;
    return workerEndMs !== null && Math.abs(workerEndMs - endMs) <= ABORT_CARRIER_MS;
  });
}

function classifyCustom(ctx, results, row) {
  const head = taskHead(row);
  const target = ctx.followedWorker(row);

  const ci = CI_FINISHED_TEXT.exec(head);
  if (ci) {
    const [, ref, state] = ci;
    let cause = target ? 'ci-wake-worker' : 'ci-wake-orchestrator';
    if (state === 'failing') cause = 'ci-red';
    return verdict(cause, `CI ${state} on ${ref}`);
  }

  const abortedWorker = abortedWorkerFor(ctx, row);
  if (abortedWorker) {
    const early = results.get(abortedWorker).cause === 'aborted-before-work';
    return verdict(
      early ? 'aborted-before-work' : 'stall-recovery',
      `abort of ${abortedWorker.kind} ${id8(abortedWorker)}`,
      abortedWorker.id,
    );
  }

  const ruling = matchRuling(ctx, row, head);
  if (ruling) {
    const now = ctx.at(row);
    const other =
      target &&
      ctx.rows.find((candidate) => {
        if (candidate === target || candidate.kind !== target.kind) return false;
        if (ctx.at(candidate) >= now) return false;
        const { endMs } = ctx.segment(candidate);
        return endMs === null || endMs > now;
      });
    if (other) {
      return verdict(
        'concurrent-duplicate',
        `${ruling.decisionId} resumed ${target.kind} ${id8(target)} while ${id8(other)} was live`,
      );
    }
    return verdict('ruling-resume', ruling.decisionId);
  }

  if (target) {
    const detail = head ? `: ${head.slice(0, 60)}` : '';
    return verdict('stall-recovery', `follow-up into ${target.kind} ${id8(target)}${detail}`);
  }

  return verdict('operator-follow-up', head.slice(0, 80) || null);
}

// ---------------------------------------------------------------------------
// Wakes
// ---------------------------------------------------------------------------

/** Rows a wake can belong to, in dispatch order, each with its candidate ends. */
function wakeOwners(ctx) {
  const owners = [];
  for (const row of ctx.rows) {
    if (isWorker(row)) {
      owners.push({ row, ends: markerEntries(row).map(({ t }) => t) });
    } else if (row.kind === 'custom') {
      const { endMs } = ctx.segment(row);
      owners.push({ row, ends: endMs === null ? [] : [endMs] });
    }
  }
  return owners;
}

function classifyWake(ctx, results, owners, wake) {
  const { startMs } = ctx.segment(wake);
  let owner = null;
  let closest = WAKE_MATCH_MS;
  if (startMs !== null) {
    for (const { row, ends } of owners) {
      for (const endMs of ends) {
        const distance = Math.abs(endMs - startMs);
        // <= so that a tie goes to the later-dispatched row.
        if (distance <= closest) {
          closest = distance;
          owner = row;
        }
      }
    }
  }
  if (!owner) return verdict('unattributed-wake');

  const ownerCause = results.get(owner).cause;
  const cause =
    ownerCause === 'stage-path' && owner.status === 'aborted' ? 'stall-recovery' : ownerCause;
  return verdict(cause, `wake after ${owner.kind} ${id8(owner)}`, owner.id);
}

// ---------------------------------------------------------------------------
// Ticket results
// ---------------------------------------------------------------------------

function classifyRows(ctx) {
  const results = new Map();
  classifyWorkers(ctx, results);

  for (const row of ctx.rows) {
    if (row.kind === 'custom') results.set(row, classifyCustom(ctx, results, row));
  }

  let autopilotSeen = false;
  for (const row of ctx.rows) {
    if (row.kind !== 'autopilot') continue;
    results.set(
      row,
      autopilotSeen ? verdict('repeat-stage', 'second autopilot') : verdict('stage-path'),
    );
    autopilotSeen = true;
  }

  const owners = wakeOwners(ctx);
  for (const row of ctx.rows) {
    if (row.kind === 'wake') results.set(row, classifyWake(ctx, results, owners, row));
  }
  return results;
}

function rulingRows(ctx) {
  return ctx.events.map((event) => {
    const { decisionId, question, outcome, loopId, raisedMs, resolvedMs } = event;
    const raisedByKind = (loopId === null ? null : ctx.byId.get(loopId)?.kind) ?? null;
    const openAtRaise =
      raisedMs === null
        ? []
        : ctx.events
            .filter(
              (other) =>
                other !== event &&
                other.raisedMs !== null &&
                other.raisedMs < raisedMs &&
                (other.resolvedMs === null || other.resolvedMs > raisedMs),
            )
            .map((other) => other.decisionId);

    return {
      decisionId,
      question,
      outcome,
      raisedAt: isoOrNull(raisedMs),
      resolvedAt: isoOrNull(resolvedMs),
      waitMs:
        raisedMs === null || resolvedMs === null ? null : Math.max(0, resolvedMs - raisedMs),
      raisedByKind,
      raisedByStage: raisedByKind === 'wake' ? 'autopilot' : raisedByKind,
      openAtRaise,
    };
  });
}

/** Time at least one since-resolved question was open; overlaps count once. */
function unionWaitMs(events) {
  const intervals = events
    .filter(({ raisedMs, resolvedMs }) => raisedMs !== null && resolvedMs !== null)
    .sort((a, b) => a.raisedMs - b.raisedMs);

  let total = 0;
  let coveredUntil = -Infinity;
  for (const { raisedMs, resolvedMs } of intervals) {
    const from = Math.max(raisedMs, coveredUntil);
    if (resolvedMs > from) {
      total += resolvedMs - from;
      coveredUntil = resolvedMs;
    }
  }
  return total;
}

export function classifyTicket(ticket) {
  const ctx = buildContext(ticket);
  const results = classifyRows(ctx);

  const firstImplementation = ctx.rows.find(
    (row) => row.kind === 'implementation' && row.status !== 'aborted',
  );

  const entries = ctx.rows.map((row) => {
    const own = ctx.segment(row);
    const wallMs = isWorker(row) && !row.followUpTo ? workerSpanMs(row) : own.wallMs;
    const untilMs = own.endMs ?? ctx.at(row) + (wallMs ?? 0);
    const { cause, note, ownerId } = results.get(row);
    return {
      id: row.id,
      kind: row.kind,
      status: row.status ?? null,
      dispatchedAt: row.dispatchedAt ?? null,
      cause,
      note,
      ownerId,
      wallMs,
      stalledMs: longestStallMs(row, untilMs),
      afterFirstImplementation:
        firstImplementation !== undefined && ctx.at(row) > ctx.at(firstImplementation),
    };
  });

  return {
    identifier: ticket.identifier,
    total: entries.length,
    entries,
    rulings: rulingRows(ctx),
    personWaitMs: unionWaitMs(ctx.events),
  };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/** Rolls up `classifyTicket` results. */
export function summarizeChurn(tickets = []) {
  const groups = new Map();
  let dispatches = 0;
  let onStagePath = 0;
  let personWaitMs = 0;
  const rulings = [];

  for (const ticket of tickets) {
    const { identifier } = ticket;
    personWaitMs += ticket.personWaitMs ?? 0;
    for (const ruling of ticket.rulings ?? []) rulings.push({ identifier, ...ruling });

    for (const entry of ticket.entries ?? []) {
      const { cause } = entry;
      dispatches += 1;
      if (cause === 'stage-path') onStagePath += 1;

      let group = groups.get(cause);
      if (!group) {
        const known = Object.hasOwn(CAUSES, cause) ? CAUSES[cause] : null;
        group = {
          cause,
          label: known?.label ?? cause,
          defaultReading: known?.defaultReading ?? 'unknown',
          dispatches: 0,
          wakes: 0,
          wallMs: 0,
          stalledMs: 0,
          tickets: {},
        };
        groups.set(cause, group);
      }
      group.dispatches += 1;
      if (entry.kind === 'wake') group.wakes += 1;
      group.wallMs += Math.max(0, entry.wallMs ?? 0);
      group.stalledMs += entry.stalledMs ?? 0;
      group.tickets[identifier] = (group.tickets[identifier] ?? 0) + 1;
    }
  }

  return {
    tickets: tickets.length,
    dispatches,
    extraOverStagePath: dispatches - onStagePath,
    byCause: [...groups.values()].sort((a, b) => b.dispatches - a.dispatches),
    rulings,
    personWaitMs,
  };
}

export const __internal = { rulingEvents, POST_DEPLOY_TEXT, MERGE_HELD_TEXT };
```

I haven't run this or tested it against the project's real imports. Where the definition was open, I chose the following:

- **Negative times:** an own segment's `wallMs` and a ruling's `waitMs` are never below 0, even if the source timestamps are out of order.
- **Unknown dispatch time:** `longestStallMs` returns 0. A wake with no dispatch time is `unattributed-wake`, and a custom row with none can only match a ruling by its option label.
- **Undated feedback:** when a row's dispatch time is also unknown, undated entries sort after dated ones.
- **Several matching rulings:** if more than one question fits the same matching step, the first in input order is used.
- **Blind-read flag:** only `retrospective-audit` resets it, as the rules say. The `stage-path` label says "a blind read per change", so if a new implementation should also reset it, that needs a one-line addition.