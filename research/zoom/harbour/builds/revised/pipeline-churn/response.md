```js
/**
 * Pure, network-free analysis of one ticket's dispatches: which cause produced
 * each one, what the wakes belong to, how long everything took, and the roll-up
 * across tickets. `scripts/pipeline-churn.mjs` does all the fetching.
 *
 * Nothing here reads or writes outside its arguments, and nothing mutates them.
 */

import { wakeMarkerOf } from './dispatch-terminal.js';
import { BLIND_READ_KIND } from './prompts/blind-read-words.js';
import { VERDICT_JUDGEMENTS, verdictCoverageAt, verdictsInWindow } from './records/verdict-facts.js';
import { toEpochMs } from './utils/time.js';

/** How far a wake may sit from the marker that caused it. */
export const WAKE_MATCH_MS = 60_000;

/** An aborted dispatch at most this long did no work worth counting. */
export const ABORTED_EARLY_MS = 120_000;

/** How far an abort carrier may sit from the worker it aborted. */
const ABORT_MATCH_MS = 60_000;

/** A dispatch counts as answering a ruling from this long before it resolved... */
const RULING_BEFORE_MS = 5_000;
/** ...to this long after. */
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

const CI_HEAD = /^CI finished on (\S+) \(head \w+\): (\w+)/;
// The lazy name ends at the first ` — "`; the greedy head runs to the line's last quote.
const STARTED_TASK = /^\[started\][^\n]*\nTask: [^\n]*? — "([^\n]*)"/;
const STALL_HEARTBEAT = /^\[stalled\?\] no tool activity for (?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?/;

// ---------------------------------------------------------------------------
// Row measurements
// ---------------------------------------------------------------------------

const isWorker = (row) => !ORCHESTRATION_KINDS.has(row.kind);
const id8 = (row) => String(row.id ?? '').slice(0, 8);
const messageOf = (entry) => (typeof entry?.message === 'string' ? entry.message : '');
const dispatchMs = (row) => toEpochMs(row.dispatchedAt) ?? null;
/** Dispatch time for ordering, where a missing time sorts as 0. */
const orderMs = (row) => dispatchMs(row) ?? 0;

/** Feedback as `{entry, t}`, in given order; `t` is null when untimed. */
function timedFeedback(row) {
  const feedback = Array.isArray(row.feedback) ? row.feedback : [];
  return feedback.filter(Boolean).map((entry) => ({ entry, t: toEpochMs(entry.timestamp) ?? null }));
}

/**
 * Feedback at or after dispatch, in given order. With no known dispatch time
 * there is nothing to compare against, so every entry is kept.
 */
function feedbackSinceDispatch(row) {
  const startMs = dispatchMs(row);
  const feedback = timedFeedback(row);
  if (startMs === null) return feedback;
  return feedback.filter(({ t }) => t !== null && t >= startMs);
}

/** Oldest first, untimed entries last. */
function byTime(a, b) {
  if (a.t === b.t) return 0;
  if (a.t === null) return 1;
  if (b.t === null) return -1;
  return a.t - b.t;
}

/** The first line of the row's task prompt, or `''`. */
export function taskHead(row) {
  if (typeof row.promptHead === 'string' && row.promptHead !== '') return row.promptHead;
  for (const { entry } of feedbackSinceDispatch(row)) {
    const match = STARTED_TASK.exec(messageOf(entry));
    if (match) return match[1];
  }
  return '';
}

/** Every wake marker at or after dispatch, oldest first. */
export function markerEntries(row) {
  return feedbackSinceDispatch(row)
    .filter(({ t }) => t !== null)
    .sort(byTime)
    .flatMap(({ entry, t }) => {
      const marker = wakeMarkerOf(entry);
      return marker ? [{ t, marker, text: messageOf(entry) }] : [];
    });
}

/** The row's own turn: from dispatch to its first wake marker. */
export function ownSegment(row) {
  const startMs = dispatchMs(row);
  const segment = (endMs, marker, text) => ({
    startMs,
    endMs,
    wallMs: startMs === null || endMs === null ? null : endMs - startMs,
    marker,
    text,
  });

  for (const { entry, t } of feedbackSinceDispatch(row).sort(byTime)) {
    const marker = wakeMarkerOf(entry);
    if (marker) return segment(t, marker, messageOf(entry));
  }
  if (row.status === 'aborted') {
    return segment(toEpochMs(row.completedAt) ?? toEpochMs(row.closedAt) ?? null, 'aborted', '');
  }
  // `completedAt` on wake and custom rows is the lineage's end, not this turn's,
  // so an unmarked row has no known end.
  return segment(null, null, '');
}

/** Dispatch to the end of the lineage, including parked time. */
export function workerSpanMs(row) {
  const startMs = dispatchMs(row);
  if (startMs === null) return null;
  let endMs = toEpochMs(row.completedAt) ?? toEpochMs(row.closedAt) ?? null;
  if (endMs === null) {
    for (const { t } of timedFeedback(row)) {
      if (t !== null && (endMs === null || t > endMs)) endMs = t;
    }
  }
  return endMs === null ? null : Math.max(0, endMs - startMs);
}

/** Longest reported tool stall that lies wholly inside the window, 0 if none. */
export function longestStallMs(row, untilMs = Infinity) {
  const startMs = dispatchMs(row);
  if (startMs === null) return 0;
  let longest = 0;
  for (const { entry, t } of timedFeedback(row)) {
    if (t === null || t < startMs || t > untilMs) continue;
    const match = STALL_HEARTBEAT.exec(messageOf(entry));
    if (!match) continue;
    const [, hours = 0, minutes = 0, seconds = 0] = match;
    const stallMs = (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
    // A stretch that began before dispatch belongs to an earlier turn.
    if (t - stallMs >= startMs) longest = Math.max(longest, stallMs);
  }
  return longest;
}

// ---------------------------------------------------------------------------
// Rulings
// ---------------------------------------------------------------------------

function rulingEvents(questions) {
  return (questions ?? []).map((question) => ({
    decisionId: question.id ?? null,
    question: question.asks ?? '',
    labels: (Array.isArray(question.options) ? question.options : []).filter(
      (option) => typeof option === 'string' && option !== '',
    ),
    loopId: question.runId ?? null,
    raisedMs: toEpochMs(question.raisedAt) ?? null,
    resolvedMs: toEpochMs(question.resolvedAt) ?? null,
    outcome: question.outcome ?? null,
  }));
}

/** The ruling a custom row answers, trying the strongest evidence first. */
function matchRuling(row, head, events, rowById) {
  const at = dispatchMs(row);
  const answeredNear = (event) =>
    at !== null &&
    event.resolvedMs !== null &&
    at >= event.resolvedMs - RULING_BEFORE_MS &&
    at <= event.resolvedMs + RULING_AFTER_MS;

  const askedBy = (event) => {
    const asker = rowById(event.loopId);
    // A wake is a turn of the run it follows up into, and that run is resumed.
    return asker?.kind === 'wake' ? asker.followUpTo : event.loopId;
  };

  const stem = head.replace(/…$/, '');
  const labelMatches = (label) => label.startsWith(stem) || stem.startsWith(label);

  return (
    (row.followUpTo
      ? events.find((event) => answeredNear(event) && askedBy(event) === row.followUpTo)
      : undefined) ??
    // No time limit on purpose: the option's own words are evidence enough.
    (stem ? events.find((event) => event.labels.some(labelMatches)) : undefined) ??
    events.find(answeredNear) ??
    null
  );
}

const toIso = (ms) => (ms === null ? null : new Date(ms).toISOString());

function rulingRows(events, rowById) {
  return events.map((event) => {
    const { raisedMs, resolvedMs } = event;
    const raisedByKind = rowById(event.loopId)?.kind ?? null;
    const openAtRaise =
      raisedMs === null
        ? []
        : events
            .filter(
              (other) =>
                other !== event &&
                other.raisedMs !== null &&
                other.raisedMs < raisedMs &&
                (other.resolvedMs === null || other.resolvedMs > raisedMs),
            )
            .map((other) => other.decisionId);
    return {
      decisionId: event.decisionId,
      question: event.question,
      outcome: event.outcome,
      raisedAt: toIso(raisedMs),
      resolvedAt: toIso(resolvedMs),
      waitMs: raisedMs === null || resolvedMs === null ? null : resolvedMs - raisedMs,
      raisedByKind,
      raisedByStage: raisedByKind === 'wake' ? 'autopilot' : raisedByKind,
      openAtRaise,
    };
  });
}

/** Union of the resolved questions' open intervals, so overlaps count once. */
function unionWaitMs(events) {
  const intervals = events
    .filter(({ raisedMs, resolvedMs }) => raisedMs !== null && resolvedMs !== null && resolvedMs > raisedMs)
    .sort((a, b) => a.raisedMs - b.raisedMs);
  let total = 0;
  let coveredTo = -Infinity;
  for (const { raisedMs, resolvedMs } of intervals) {
    if (resolvedMs <= coveredTo) continue;
    total += resolvedMs - Math.max(raisedMs, coveredTo);
    coveredTo = resolvedMs;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

/**
 * What the records say `prior` decided before `row` was dispatched.
 * `outcome` is null when it was not measured.
 */
function verdictBetween(ticket, stage, prior, row) {
  const prefix = prior ? `${stage} ${id8(prior)}: ` : '';
  const notMeasured = (reason) => ({ outcome: null, note: `${prefix}not measured (${reason})` });

  if (!prior) return notMeasured('no earlier row of that stage to judge');
  if (!ticket.verdicts?.measured) {
    return notMeasured(ticket.verdicts?.reason || 'the verdict records were not read');
  }
  const coverage = verdictCoverageAt(prior.dispatchedAt);
  if (!coverage.covered) return notMeasured(coverage.reason);

  const judgement = stage === 'review' ? VERDICT_JUDGEMENTS.review : VERDICT_JUDGEMENTS.planReview;
  const found = verdictsInWindow(ticket.verdicts.verdicts ?? [], {
    judgement,
    from: prior.dispatchedAt,
    to: row.dispatchedAt ?? null,
  });
  if (found.length === 0) return notMeasured(`no ${judgement} verdict record written in its window`);

  const latest = found.reduce((best, verdict) =>
    (toEpochMs(verdict.at) ?? 0) >= (toEpochMs(best.at) ?? 0) ? verdict : best,
  );
  return { outcome: latest.outcome, note: `${prefix}${latest.outcome}` };
}

/** The cause of a repeated stage, given the verdict that preceded it. */
function causeOfVerdict({ outcome }, { changes, approve = 'repeat-stage' }) {
  if (outcome === null) return 'not-measured';
  if (CHANGES_ASKED.has(outcome)) return changes;
  if (outcome === 'approve') return approve;
  return 'repeat-stage';
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

const result = (cause, note = null, ownerId = null) => ({ cause, note, ownerId });

/** Classify worker rows, given in dispatch order, into `results`. */
function classifyWorkers(workers, { ticket, segmentOf, workerById, results }) {
  const seen = new Set();
  // Latest row of each stage that ran as that stage, not as a stray or a follow-up.
  const previous = { implementation: null, review: null, 'plan-review': null, 'close-out': null };
  let implementedSinceReview = false;
  let blindReadSeen = false;

  const liveTwinOf = (row) =>
    workers.find((other) => {
      if (other.kind !== row.kind || orderMs(other) >= orderMs(row)) return false;
      if (other.status === 'aborted') return false;
      const { endMs, marker } = segmentOf(other);
      return marker !== 'blocked' && (endMs === null || endMs > orderMs(row));
    });

  /** Checks that mark a row as a stray, whatever its stage would say. */
  const strayResult = (row) => {
    const target = workerById(row.followUpTo);
    if (target) return result('stall-recovery', `follow-up into ${target.kind} ${id8(target)}`);
    const twin = liveTwinOf(row);
    if (twin) return result('concurrent-duplicate', `${twin.kind} ${id8(twin)} still live`);
    return null;
  };

  const implementationResult = (row, first) => {
    if (first) return result('stage-path');
    const prior = previous.implementation;
    if (prior?.status === 'aborted') {
      return result('stall-recovery', `previous implementation ${id8(prior)} aborted`);
    }
    if (previous.review && !implementedSinceReview) {
      const verdict = verdictBetween(ticket, 'review', previous.review, row);
      const cause = causeOfVerdict(verdict, {
        changes: 'review-changes',
        approve: 'fixes-outside-close-out',
      });
      return result(cause, verdict.note);
    }
    return result('repeat-stage');
  };

  const closeOutResult = (row, first) => {
    if (first) return result('stage-path');
    const prior = previous['close-out'];
    if (prior?.status === 'aborted') {
      return result('stall-recovery', `previous close-out ${id8(prior)} aborted`);
    }
    const last = prior ? markerEntries(prior).findLast(({ t }) => t <= orderMs(row)) : null;
    if (last?.marker === 'blocked') {
      const postDeploy = POST_DEPLOY_TEXT.test(last.text) && !MERGE_HELD_TEXT.test(last.text);
      return result('close-out-held', postDeploy ? 'held on a post-deploy check' : 'held before the merge');
    }
    return result('repeat-stage');
  };

  const stageResult = (row, first) => {
    switch (row.kind) {
      case 'implementation':
        return implementationResult(row, first);
      case 'review': {
        if (first) return result('stage-path');
        const verdict = verdictBetween(ticket, 'review', previous.review, row);
        return result(causeOfVerdict(verdict, { changes: 'review-changes' }), `re-review; ${verdict.note}`);
      }
      case 'close-out':
        return closeOutResult(row, first);
      case 'plan':
      case 'plan-review': {
        if (first) return result('first-pass-stage');
        const verdict = verdictBetween(ticket, 'plan-review', previous['plan-review'], row);
        const note = row.kind === 'plan' ? verdict.note : `re-review; ${verdict.note}`;
        return result(causeOfVerdict(verdict, { changes: 'plan-rejected' }), note);
      }
      case 'retrospective-audit':
        return result('audit');
      default:
        if (FIRST_PASS_KINDS.has(row.kind)) return result(first ? 'first-pass-stage' : 'repeat-stage');
        return result('repeat-stage', row.kind ?? null);
    }
  };

  for (const row of workers) {
    const ownWallMs = segmentOf(row).wallMs ?? 0;
    if (row.status === 'aborted' && ownWallMs <= ABORTED_EARLY_MS) {
      const seconds = Math.round(ownWallMs / 1000);
      results.set(row, result('aborted-before-work', `${row.kind} aborted after ${seconds}s`));
      continue; // Never ran, so its stage has not been seen.
    }

    const first = !seen.has(row.kind);
    seen.add(row.kind);

    if (row.kind === 'leftover') {
      results.set(row, result('stage-path', 'leftover step'));
      continue;
    }
    if (row.kind === BLIND_READ_KIND) {
      results.set(row, result(blindReadSeen ? 'repeat-stage' : 'stage-path', 'blind read'));
      blindReadSeen = true;
      continue;
    }

    const stray = strayResult(row);
    if (stray) {
      results.set(row, stray);
      continue;
    }

    results.set(row, stageResult(row, first));

    if (Object.hasOwn(previous, row.kind)) previous[row.kind] = row;
    if (row.kind === 'implementation') implementedSinceReview = true;
    if (row.kind === 'review') implementedSinceReview = false;
    if (row.kind === 'retrospective-audit') blindReadSeen = false;
  }
}

function classifyCustom(row, { workers, events, segmentOf, rowById, workerById, results }) {
  const head = taskHead(row);
  const target = workerById(row.followUpTo);

  const ci = CI_HEAD.exec(head);
  if (ci) {
    const [, ref, state] = ci;
    const wakeCause = target ? 'ci-wake-worker' : 'ci-wake-orchestrator';
    return result(state === 'failing' ? 'ci-red' : wakeCause, `CI ${state} on ${ref}`);
  }

  if (row.status === 'aborted') {
    const endMs = segmentOf(row).endMs ?? orderMs(row);
    const aborted = workers.find((worker) => {
      if (worker.status !== 'aborted' || orderMs(worker) > orderMs(row) + ABORT_MATCH_MS) return false;
      const workerEndMs = segmentOf(worker).endMs;
      return workerEndMs !== null && Math.abs(workerEndMs - endMs) <= ABORT_MATCH_MS;
    });
    if (aborted) {
      const early = results.get(aborted).cause === 'aborted-before-work';
      return result(
        early ? 'aborted-before-work' : 'stall-recovery',
        `abort of ${aborted.kind} ${id8(aborted)}`,
        aborted.id ?? null,
      );
    }
  }

  const ruling = matchRuling(row, head, events, rowById);
  if (ruling) {
    const live =
      target &&
      workers.find((other) => {
        if (other === target || other.kind !== target.kind || orderMs(other) >= orderMs(row)) return false;
        const { endMs } = segmentOf(other);
        return endMs === null || endMs > orderMs(row);
      });
    if (live) {
      return result(
        'concurrent-duplicate',
        `${ruling.decisionId} resumed ${target.kind} ${id8(target)} while ${id8(live)} was live`,
      );
    }
    return result('ruling-resume', ruling.decisionId);
  }

  if (target) {
    const detail = head ? `: ${head.slice(0, 60)}` : '';
    return result('stall-recovery', `follow-up into ${target.kind} ${id8(target)}${detail}`);
  }
  return result('operator-follow-up', head.slice(0, 80) || null);
}

/** Every moment a wake could answer, in the dispatch order of the owning rows. */
function wakeCandidates(rows, segmentOf) {
  return rows.flatMap((row) => {
    if (isWorker(row)) return markerEntries(row).map(({ t }) => ({ row, t }));
    if (row.kind !== 'custom') return [];
    const { endMs } = segmentOf(row);
    return endMs === null ? [] : [{ row, t: endMs }];
  });
}

function classifyWake(wake, candidates, results) {
  const at = dispatchMs(wake);
  let owner = null;
  let closest = WAKE_MATCH_MS;
  if (at !== null) {
    for (const { row, t } of candidates) {
      const distance = Math.abs(t - at);
      // `<=` lets the later-dispatched row win a tie.
      if (distance <= closest) {
        closest = distance;
        owner = row;
      }
    }
  }
  if (!owner) return result('unattributed-wake');

  const { cause } = results.get(owner);
  const recovering = cause === 'stage-path' && owner.status === 'aborted';
  return result(
    recovering ? 'stall-recovery' : cause,
    `wake after ${owner.kind} ${id8(owner)}`,
    owner.id ?? null,
  );
}

/** Label every dispatch of one ticket with its cause, and measure it. */
export function classifyTicket(ticket) {
  const rows = [...(ticket.rows ?? [])].sort((a, b) => orderMs(a) - orderMs(b));
  const workers = rows.filter(isWorker);
  const events = rulingEvents(ticket.questions);

  const segments = new Map(rows.map((row) => [row, ownSegment(row)]));
  const segmentOf = (row) => segments.get(row);

  const index = new Map(rows.map((row) => [row.id, row]));
  const rowById = (id) => (id === null || id === undefined ? undefined : index.get(id));
  const workerById = (id) => {
    const row = rowById(id);
    return row && isWorker(row) ? row : undefined;
  };

  // Order matters: customs read the workers' causes, and wakes read both.
  const results = new Map();
  const context = { ticket, workers, events, segmentOf, rowById, workerById, results };
  classifyWorkers(workers, context);
  for (const row of rows.filter(({ kind }) => kind === 'custom')) {
    results.set(row, classifyCustom(row, context));
  }
  rows
    .filter(({ kind }) => kind === 'autopilot')
    .forEach((row, position) => {
      results.set(row, position === 0 ? result('stage-path') : result('repeat-stage', 'second autopilot'));
    });
  const candidates = wakeCandidates(rows, segmentOf);
  for (const row of rows.filter(({ kind }) => kind === 'wake')) {
    results.set(row, classifyWake(row, candidates, results));
  }

  const firstImplementation = workers.find(
    ({ kind, status }) => kind === 'implementation' && status !== 'aborted',
  );

  const entries = rows.map((row) => {
    const segment = segmentOf(row);
    const { cause, note, ownerId } = results.get(row);
    const wallMs = isWorker(row) && !row.followUpTo ? workerSpanMs(row) : segment.wallMs;
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      dispatchedAt: row.dispatchedAt,
      cause,
      note,
      ownerId,
      wallMs,
      stalledMs: longestStallMs(row, segment.endMs ?? orderMs(row) + (wallMs ?? 0)),
      afterFirstImplementation:
        firstImplementation !== undefined && orderMs(row) > orderMs(firstImplementation),
    };
  });

  return {
    identifier: ticket.identifier,
    total: entries.length,
    entries,
    rulings: rulingRows(events, rowById),
    personWaitMs: unionWaitMs(events),
  };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/** Roll `classifyTicket` results up by cause. */
export function summarizeChurn(tickets = []) {
  const byCause = new Map();
  let dispatches = 0;
  let onStagePath = 0;

  for (const { identifier, entries } of tickets) {
    for (const entry of entries) {
      const { cause } = entry;
      dispatches += 1;
      if (cause === 'stage-path') onStagePath += 1;

      let bucket = byCause.get(cause);
      if (!bucket) {
        const known = Object.hasOwn(CAUSES, cause) ? CAUSES[cause] : null;
        bucket = {
          cause,
          label: known?.label ?? cause,
          defaultReading: known?.defaultReading ?? 'unknown',
          dispatches: 0,
          wakes: 0,
          wallMs: 0,
          stalledMs: 0,
          tickets: {},
        };
        byCause.set(cause, bucket);
      }
      bucket.dispatches += 1;
      if (entry.kind === 'wake') bucket.wakes += 1;
      bucket.wallMs += Math.max(0, entry.wallMs ?? 0);
      bucket.stalledMs += entry.stalledMs ?? 0;
      bucket.tickets[identifier] = (bucket.tickets[identifier] ?? 0) + 1;
    }
  }

  return {
    tickets: tickets.length,
    dispatches,
    extraOverStagePath: dispatches - onStagePath,
    byCause: [...byCause.values()].sort((a, b) => b.dispatches - a.dispatches),
    rulings: tickets.flatMap(({ identifier, rulings }) =>
      (rulings ?? []).map((ruling) => ({ identifier, ...ruling })),
    ),
    personWaitMs: tickets.reduce((sum, ticket) => sum + (ticket.personWaitMs ?? 0), 0),
  };
}

export const __internal = { rulingEvents, POST_DEPLOY_TEXT, MERGE_HELD_TEXT };
```

I haven't run this or tested it against the project's real imports. Where the definition left something open, I chose the following:

- **Unknown dispatch time:** `ownSegment` considers every feedback entry, with untimed ones last. `longestStallMs` returns 0, and a wake with no dispatch time is `unattributed-wake`.
- **Aborted row with no end recorded:** with no marker, `completedAt` or `closedAt`, the segment's marker is `aborted` and its end is null.
- **Verdict ties:** if two verdicts in the window share the same `at`, the later one in the list wins.
- **`afterFirstImplementation`:** I read "whose status is not `aborted`" as describing the implementation, so an aborted implementation doesn't start the "after" period.