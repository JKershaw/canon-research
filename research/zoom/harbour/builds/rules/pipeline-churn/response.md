```js
// Pure, network-free churn analysis of one ticket's dispatches: what caused each
// one, who owns each wake, how long it ran, and how that adds up across tickets.
// scripts/pipeline-churn.mjs does all the fetching.

import { wakeMarkerOf } from './dispatch-terminal.js';
import { toEpochMs } from './utils/time.js';
import { BLIND_READ_KIND } from './prompts/blind-read-words.js';
import {
  VERDICT_JUDGEMENTS,
  verdictCoverageAt,
  verdictsInWindow,
} from './records/verdict-facts.js';

/** How far a wake may sit from the marker that caused it. */
export const WAKE_MATCH_MS = 60_000;

/** An aborted dispatch no longer than this did no real work. */
export const ABORTED_EARLY_MS = 120_000;

/** How far an abort carrier may sit from the worker it aborted. */
const ABORT_MATCH_MS = 60_000;

/** A dispatch this close to a ruling's answer counts as answering it. */
const RULING_BEFORE_MS = 5_000;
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

const TASK_HEAD_TEXT = /^\[started\][^\n]*\nTask: .*? — "(.*)"[ \t]*\r?(?:\n|$)/;
const CI_FINISHED_TEXT = /^CI finished on (\S+) \(head \w+\): (\w+)/;
// The lookaheads stop "500ms" from being read as 500 minutes.
const STALL_TEXT =
  /^\[stalled\?\] no tool activity for (?:(\d+)h(?![a-z]))?\s*(?:(\d+)m(?![a-z]))?\s*(?:(\d+)s(?![a-z]))?/;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const isWorker = (row) => Boolean(row) && !ORCHESTRATION_KINDS.has(row.kind);
const id8 = (row) => String(row.id ?? '').slice(0, 8);
const orderMs = (row) => toEpochMs(row.dispatchedAt) ?? 0;
const toIso = (ms) => (ms === null ? null : new Date(ms).toISOString());
const messageOf = (entry) => (typeof entry.message === 'string' ? entry.message : '');

/** The row's feedback in given order, each entry with its parsed time. */
function timedFeedback(row) {
  const feedback = Array.isArray(row.feedback) ? row.feedback : [];
  return feedback
    .filter(Boolean)
    .map((entry) => ({ entry, t: toEpochMs(entry.timestamp) }));
}

/** With a known dispatch time, untimed and earlier feedback is out. */
const atOrAfter = (t, startMs) => startMs === null || (t !== null && t >= startMs);

// ---------------------------------------------------------------------------
// Row measurements
// ---------------------------------------------------------------------------

/** First line of the row's task prompt, or ''. */
export function taskHead(row) {
  if (typeof row.promptHead === 'string' && row.promptHead) return row.promptHead;
  const startMs = toEpochMs(row.dispatchedAt);
  for (const { entry, t } of timedFeedback(row)) {
    if (!atOrAfter(t, startMs)) continue;
    const match = TASK_HEAD_TEXT.exec(messageOf(entry));
    if (match) return match[1];
  }
  return '';
}

/** The row's own turn: dispatch to its first wake marker. */
export function ownSegment(row) {
  const startMs = toEpochMs(row.dispatchedAt);
  const segment = (endMs, marker, text) => ({
    startMs,
    endMs,
    wallMs: startMs === null || endMs === null ? null : Math.max(0, endMs - startMs),
    marker,
    text,
  });

  const ordered = timedFeedback(row)
    .filter(({ t }) => atOrAfter(t, startMs))
    .sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  for (const { entry, t } of ordered) {
    const marker = wakeMarkerOf(entry);
    if (marker) return segment(t, marker, messageOf(entry));
  }

  // completedAt on wake and custom rows is the lineage's end, not this turn's,
  // so only an aborted row may fall back to it.
  if (row.status === 'aborted') {
    return segment(toEpochMs(row.completedAt) ?? toEpochMs(row.closedAt), 'aborted', '');
  }
  return segment(null, null, '');
}

/** Every wake marker at or after dispatch, oldest first. */
export function markerEntries(row) {
  const startMs = toEpochMs(row.dispatchedAt);
  const found = [];
  for (const { entry, t } of timedFeedback(row)) {
    if (t === null || !atOrAfter(t, startMs)) continue;
    const marker = wakeMarkerOf(entry);
    if (marker) found.push({ t, marker, text: messageOf(entry) });
  }
  return found.sort((a, b) => a.t - b.t);
}

/** Dispatch to the end of the lineage, parked time included. */
export function workerSpanMs(row) {
  const startMs = toEpochMs(row.dispatchedAt);
  if (startMs === null) return null;
  let endMs = toEpochMs(row.completedAt) ?? toEpochMs(row.closedAt);
  if (endMs === null) {
    for (const { t } of timedFeedback(row)) {
      if (t !== null && (endMs === null || t > endMs)) endMs = t;
    }
  }
  return endMs === null ? null : Math.max(0, endMs - startMs);
}

/** Longest reported tool stall that lies wholly inside the window, 0 if none. */
export function longestStallMs(row, untilMs = Infinity) {
  const startMs = toEpochMs(row.dispatchedAt);
  if (startMs === null) return 0;
  let longest = 0;
  for (const { entry, t } of timedFeedback(row)) {
    if (t === null || t < startMs || t > untilMs) continue;
    const match = STALL_TEXT.exec(messageOf(entry));
    if (!match) continue;
    const [hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
    const stallMs = ((hours * 60 + minutes) * 60 + seconds) * 1000;
    // A stretch that began before dispatch belongs to an earlier turn.
    if (t - stallMs >= startMs && stallMs > longest) longest = stallMs;
  }
  return longest;
}

// ---------------------------------------------------------------------------
// Verdicts and rulings
// ---------------------------------------------------------------------------

/**
 * The verdict a prior review or plan-review row gave before `row` was dispatched.
 * Read from the records only, never from feedback text.
 */
function readVerdict(ticket, stage, prior, row) {
  const prefix = prior ? `${stage} ${id8(prior)}: ` : '';
  const notMeasured = (reason) => ({
    measured: false,
    outcome: null,
    note: `${prefix}not measured (${reason})`,
  });

  if (!prior) return notMeasured('no earlier row of that stage to judge');
  if (!ticket.verdicts?.measured) {
    return notMeasured(ticket.verdicts?.reason || 'the verdict records were not read');
  }
  const coverage = verdictCoverageAt(prior.dispatchedAt);
  if (!coverage.covered) return notMeasured(coverage.reason);

  const judgement =
    stage === 'review' ? VERDICT_JUDGEMENTS.review : VERDICT_JUDGEMENTS.planReview;
  const inWindow = verdictsInWindow(ticket.verdicts.verdicts ?? [], {
    judgement,
    from: prior.dispatchedAt,
    to: row.dispatchedAt ?? null,
  });
  let latest = null;
  let latestMs = -Infinity;
  for (const verdict of inWindow) {
    const at = toEpochMs(verdict.at) ?? -Infinity;
    if (latest === null || at >= latestMs) {
      latest = verdict;
      latestMs = at;
    }
  }
  if (!latest) return notMeasured(`no ${judgement} verdict record written in its window`);
  return { measured: true, outcome: latest.outcome, note: `${prefix}${latest.outcome}` };
}

/** The cause a verdict gives a repeated stage. */
function causeFromVerdict(verdict, changesCause) {
  if (!verdict.measured) return 'not-measured';
  return CHANGES_ASKED.has(verdict.outcome) ? changesCause : 'repeat-stage';
}

function rulingEvents(questions) {
  return (questions ?? []).map((q) => ({
    decisionId: q.id ?? null,
    question: q.asks ?? '',
    labels: (Array.isArray(q.options) ? q.options : []).filter(
      (option) => typeof option === 'string' && option !== '',
    ),
    loopId: q.runId ?? null,
    raisedMs: toEpochMs(q.raisedAt),
    resolvedMs: toEpochMs(q.resolvedAt),
    outcome: q.outcome ?? null,
  }));
}

/** The ruling a custom row resumes after, or null. */
function matchRuling(row, head, events, byId) {
  const dispatchMs = toEpochMs(row.dispatchedAt);
  const answeredNear = (event) => {
    if (dispatchMs === null || event.resolvedMs === null) return false;
    const delta = dispatchMs - event.resolvedMs;
    return delta >= -RULING_BEFORE_MS && delta <= RULING_AFTER_MS;
  };
  // A question raised from a wake turn belongs to the run that wake follows.
  const askingRun = (event) => {
    const run = byId.get(event.loopId);
    return run?.kind === 'wake' ? run.followUpTo : event.loopId;
  };
  const stem = head.replace(/…$/, '');

  return (
    (row.followUpTo &&
      events.find((event) => answeredNear(event) && askingRun(event) === row.followUpTo)) ||
    // No time limit here on purpose: the option's text identifies the ruling.
    (stem &&
      events.find((event) =>
        event.labels.some((label) => stem.startsWith(label) || label.startsWith(stem)),
      )) ||
    events.find(answeredNear) ||
    null
  );
}

/** Total time covered by the resolved questions, overlaps counted once. */
function unionWaitMs(events) {
  const intervals = events
    .filter((e) => e.raisedMs !== null && e.resolvedMs !== null && e.resolvedMs > e.raisedMs)
    .map((e) => [e.raisedMs, e.resolvedMs])
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let coveredTo = -Infinity;
  for (const [from, to] of intervals) {
    if (to <= coveredTo) continue;
    total += to - Math.max(from, coveredTo);
    coveredTo = to;
  }
  return total;
}

function rulingRows(events, byId) {
  return events.map((event) => {
    const raisedByKind = byId.get(event.loopId)?.kind ?? null;
    const { raisedMs, resolvedMs } = event;
    return {
      decisionId: event.decisionId,
      question: event.question,
      outcome: event.outcome,
      raisedAt: toIso(raisedMs),
      resolvedAt: toIso(resolvedMs),
      waitMs:
        raisedMs === null || resolvedMs === null ? null : Math.max(0, resolvedMs - raisedMs),
      raisedByKind,
      raisedByStage: raisedByKind === 'wake' ? 'autopilot' : raisedByKind,
      openAtRaise: events
        .filter(
          (other) =>
            other !== event &&
            raisedMs !== null &&
            other.raisedMs !== null &&
            other.raisedMs < raisedMs &&
            (other.resolvedMs === null || other.resolvedMs > raisedMs),
        )
        .map((other) => other.decisionId),
    };
  });
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

const result = (cause, note = null, ownerId = null) => ({ cause, note, ownerId });

/** Classifies every worker row, in dispatch order. Returns Map row -> result. */
function classifyWorkers(ticket, workers, segments, byId) {
  const results = new Map();
  const seen = new Set();
  const previous = {
    implementation: null,
    review: null,
    'plan-review': null,
    'close-out': null,
  };
  let implementedSinceReview = false;
  let blindReadSeen = false;

  // Checks that come before the per-stage rules. Null when none applies.
  const early = (row) => {
    const wallMs = segments.get(row).wallMs ?? 0;
    if (row.status === 'aborted' && wallMs <= ABORTED_EARLY_MS) {
      return result(
        'aborted-before-work',
        `${row.kind} aborted after ${Math.round(wallMs / 1000)}s`,
      );
    }
    if (row.kind === 'leftover') return result('stage-path', 'leftover step');
    if (row.kind === BLIND_READ_KIND) {
      const cause = blindReadSeen ? 'repeat-stage' : 'stage-path';
      blindReadSeen = true;
      return result(cause, 'blind read');
    }
    const target = byId.get(row.followUpTo);
    if (isWorker(target)) {
      return result('stall-recovery', `follow-up into ${target.kind} ${id8(target)}`);
    }
    const now = orderMs(row);
    const live = workers.find((other) => {
      if (other.kind !== row.kind || orderMs(other) >= now) return false;
      const { endMs, marker } = segments.get(other);
      return (
        (endMs === null || endMs > now) && other.status !== 'aborted' && marker !== 'blocked'
      );
    });
    if (live) return result('concurrent-duplicate', `${row.kind} ${id8(live)} still live`);
    return null;
  };

  const byStage = (row) => {
    const first = !seen.has(row.kind);
    switch (row.kind) {
      case 'implementation': {
        if (first) return result('stage-path');
        const prior = previous.implementation;
        if (prior?.status === 'aborted') {
          return result('stall-recovery', `previous implementation ${id8(prior)} aborted`);
        }
        if (previous.review && !implementedSinceReview) {
          const verdict = readVerdict(ticket, 'review', previous.review, row);
          const cause =
            verdict.measured && verdict.outcome === 'approve'
              ? 'fixes-outside-close-out'
              : causeFromVerdict(verdict, 'review-changes');
          return result(cause, verdict.note);
        }
        return result('repeat-stage');
      }
      case 'review': {
        if (first) return result('stage-path');
        const verdict = readVerdict(ticket, 'review', previous.review, row);
        return result(
          causeFromVerdict(verdict, 'review-changes'),
          `re-review; ${verdict.note}`,
        );
      }
      case 'close-out': {
        if (first) return result('stage-path');
        const prior = previous['close-out'];
        if (prior?.status === 'aborted') {
          return result('stall-recovery', `previous close-out ${id8(prior)} aborted`);
        }
        const now = orderMs(row);
        const last = prior
          ? markerEntries(prior)
              .filter(({ t }) => t <= now)
              .at(-1)
          : null;
        if (last?.marker === 'blocked') {
          const postDeploy =
            POST_DEPLOY_TEXT.test(last.text) && !MERGE_HELD_TEXT.test(last.text);
          return result(
            'close-out-held',
            postDeploy ? 'held on a post-deploy check' : 'held before the merge',
          );
        }
        return result('repeat-stage');
      }
      case 'plan':
      case 'plan-review': {
        if (first) return result('first-pass-stage');
        const verdict = readVerdict(ticket, 'plan-review', previous['plan-review'], row);
        return result(
          causeFromVerdict(verdict, 'plan-rejected'),
          row.kind === 'plan' ? verdict.note : `re-review; ${verdict.note}`,
        );
      }
      case 'retrospective-audit':
        return result('audit');
      default:
        if (FIRST_PASS_KINDS.has(row.kind)) {
          return result(first ? 'first-pass-stage' : 'repeat-stage');
        }
        return result('repeat-stage', row.kind ?? null);
    }
  };

  for (const row of workers) {
    let outcome = early(row);
    if (!outcome) {
      outcome = byStage(row);
      // Only rows that reached the stage rules move the stage state on.
      if (Object.hasOwn(previous, row.kind)) previous[row.kind] = row;
      if (row.kind === 'implementation') implementedSinceReview = true;
      if (row.kind === 'review') implementedSinceReview = false;
      if (row.kind === 'retrospective-audit') blindReadSeen = false;
    }
    if (outcome.cause !== 'aborted-before-work') seen.add(row.kind);
    results.set(row, outcome);
  }
  return results;
}

/** The earliest aborted worker that this aborted custom row carried the abort for. */
function abortedWorkerFor(row, workers, segments) {
  if (row.status !== 'aborted') return null;
  const { startMs, endMs } = segments.get(row);
  if (startMs === null) return null;
  const rowEndMs = endMs ?? startMs;
  return (
    workers.find((worker) => {
      if (worker.status !== 'aborted') return false;
      const own = segments.get(worker);
      return (
        own.startMs !== null &&
        own.endMs !== null &&
        own.startMs <= startMs + ABORT_MATCH_MS &&
        Math.abs(own.endMs - rowEndMs) <= ABORT_MATCH_MS
      );
    }) ?? null
  );
}

function classifyCustom(row, { workers, workerResults, segments, byId, events }) {
  const head = taskHead(row);
  const followed = byId.get(row.followUpTo);
  const target = isWorker(followed) ? followed : null;

  const ci = CI_FINISHED_TEXT.exec(head);
  if (ci) {
    const [, ref, state] = ci;
    let cause = target ? 'ci-wake-worker' : 'ci-wake-orchestrator';
    if (state === 'failing') cause = 'ci-red';
    return result(cause, `CI ${state} on ${ref}`);
  }

  const aborted = abortedWorkerFor(row, workers, segments);
  if (aborted) {
    const early = workerResults.get(aborted).cause === 'aborted-before-work';
    return result(
      early ? 'aborted-before-work' : 'stall-recovery',
      `abort of ${aborted.kind} ${id8(aborted)}`,
      aborted.id ?? null,
    );
  }

  const ruling = matchRuling(row, head, events, byId);
  if (ruling) {
    const now = orderMs(row);
    const other =
      target &&
      workers.find((worker) => {
        if (worker === target || worker.kind !== target.kind) return false;
        const { endMs } = segments.get(worker);
        return orderMs(worker) < now && (endMs === null || endMs > now);
      });
    if (other) {
      return result(
        'concurrent-duplicate',
        `${ruling.decisionId} resumed ${target.kind} ${id8(target)} while ${id8(other)} was live`,
      );
    }
    return result('ruling-resume', ruling.decisionId);
  }

  if (target) {
    const suffix = head ? `: ${head.slice(0, 60)}` : '';
    return result('stall-recovery', `follow-up into ${target.kind} ${id8(target)}${suffix}`);
  }
  return result('operator-follow-up', head.slice(0, 80) || null);
}

/** `candidates` is [{row, ends}] in dispatch order. */
function classifyWake(wake, candidates, results) {
  const dispatchMs = toEpochMs(wake.dispatchedAt);
  let owner = null;
  let closest = WAKE_MATCH_MS;
  if (dispatchMs !== null) {
    for (const { row, ends } of candidates) {
      for (const endMs of ends) {
        const distance = Math.abs(endMs - dispatchMs);
        // <= so that a tie goes to the later-dispatched row.
        if (distance <= closest) {
          owner = row;
          closest = distance;
        }
      }
    }
  }
  if (!owner) return result('unattributed-wake');

  let { cause } = results.get(owner);
  if (cause === 'stage-path' && owner.status === 'aborted') cause = 'stall-recovery';
  return result(cause, `wake after ${owner.kind} ${id8(owner)}`, owner.id ?? null);
}

/** Labels every dispatch of one ticket with its cause, and measures its rulings. */
export function classifyTicket(ticket) {
  const rows = [...(ticket.rows ?? [])].sort((a, b) => orderMs(a) - orderMs(b));
  const segments = new Map(rows.map((row) => [row, ownSegment(row)]));
  const byId = new Map(rows.filter((row) => row.id != null).map((row) => [row.id, row]));
  const events = rulingEvents(ticket.questions);

  const workers = rows.filter(isWorker);
  const customs = rows.filter((row) => row.kind === 'custom');
  const autopilots = rows.filter((row) => row.kind === 'autopilot');
  const wakes = rows.filter((row) => row.kind === 'wake');

  const workerResults = classifyWorkers(ticket, workers, segments, byId);
  const results = new Map(workerResults);
  for (const row of customs) {
    results.set(row, classifyCustom(row, { workers, workerResults, segments, byId, events }));
  }
  autopilots.forEach((row, index) => {
    results.set(
      row,
      index === 0 ? result('stage-path') : result('repeat-stage', 'second autopilot'),
    );
  });

  const wakeCandidates = rows
    .filter((row) => isWorker(row) || row.kind === 'custom')
    .map((row) => {
      if (isWorker(row)) return { row, ends: markerEntries(row).map(({ t }) => t) };
      const { endMs } = segments.get(row);
      return { row, ends: endMs === null ? [] : [endMs] };
    });
  for (const row of wakes) results.set(row, classifyWake(row, wakeCandidates, results));

  const firstImplementation = rows.find(
    (row) => row.kind === 'implementation' && row.status !== 'aborted',
  );

  const entries = rows.map((row) => {
    const { cause, note, ownerId } = results.get(row);
    const own = segments.get(row);
    const wallMs = isWorker(row) && !row.followUpTo ? workerSpanMs(row) : own.wallMs;
    const stallUntilMs = own.endMs ?? (own.startMs ?? 0) + (wallMs ?? 0);
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      dispatchedAt: row.dispatchedAt ?? null,
      cause,
      note,
      ownerId,
      wallMs,
      stalledMs: longestStallMs(row, stallUntilMs),
      afterFirstImplementation: firstImplementation
        ? orderMs(row) > orderMs(firstImplementation)
        : false,
    };
  });

  return {
    identifier: ticket.identifier,
    total: rows.length,
    entries,
    rulings: rulingRows(events, byId),
    personWaitMs: unionWaitMs(events),
  };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/** Rolls classifyTicket results up across tickets. */
export function summarizeChurn(tickets = []) {
  const groups = new Map();
  const rulings = [];
  let dispatches = 0;
  let personWaitMs = 0;

  for (const ticket of tickets) {
    const { identifier } = ticket;
    personWaitMs += ticket.personWaitMs ?? 0;
    for (const ruling of ticket.rulings ?? []) rulings.push({ identifier, ...ruling });

    for (const entry of ticket.entries ?? []) {
      dispatches += 1;
      let group = groups.get(entry.cause);
      if (!group) {
        const known = Object.hasOwn(CAUSES, entry.cause) ? CAUSES[entry.cause] : null;
        group = {
          cause: entry.cause,
          label: known?.label ?? entry.cause,
          defaultReading: known?.defaultReading ?? 'unknown',
          dispatches: 0,
          wakes: 0,
          wallMs: 0,
          stalledMs: 0,
          tickets: {},
        };
        groups.set(entry.cause, group);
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
    extraOverStagePath: dispatches - (groups.get('stage-path')?.dispatches ?? 0),
    byCause: [...groups.values()].sort((a, b) => b.dispatches - a.dispatches),
    rulings,
    personWaitMs,
  };
}

export const __internal = { rulingEvents, POST_DEPLOY_TEXT, MERGE_HELD_TEXT };
```

I haven't run this or tested it against the project. These are the choices I made where the definition was open:

- **Negative times:** an own segment's `wallMs` and a ruling's `waitMs` are clamped to 0 if the timestamps are out of order.
- **Several rulings match:** if more than one question passes the same matching step, the first in input order wins.
- **Missing dispatch times:**
  - A row with no `dispatchedAt` counts as time 0 in every earlier/later comparison between rows, matching the sort rule.
  - Such a row can't match a wake, an abort carrier or a "near" ruling, and its `stalledMs` is 0.
- **Stall durations:** a value like `500ms` is ignored, not read as 500 minutes.