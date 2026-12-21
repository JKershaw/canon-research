**The Rules section wasn't in what I received.** The definition refers to it for the full `CAUSES` table and the two regular expressions, but it ends at Imports. I wrote a complete module that follows the Surface section, and the parts that depended on Rules are my own design. I haven't run it.

```js
/**
 * Churn analysis for one ticket's dispatches, and a roll-up across tickets.
 *
 * Pure: no I/O, no clock, no mutation of arguments.
 * `scripts/pipeline-churn.mjs` does the fetching.
 */

import { wakeMarkerOf } from './dispatch-terminal.js';
import { toEpochMs } from './utils/time.js';
import { BLIND_READ_KIND } from './prompts/blind-read-words.js';
import {
  VERDICT_JUDGEMENTS,
  verdictCoverageAt,
  verdictsInWindow,
} from './records/verdict-facts.js';

/** How soon after a ruling a dispatch must start to count as woken by it. */
export const WAKE_MATCH_MS = 60_000;

/** A dispatch aborted sooner than this never did its stage's work. */
export const ABORTED_EARLY_MS = 120_000;

/** A dispatch may be stamped slightly before the ruling that caused it. */
const CLOCK_SKEW_MS = 5_000;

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

/**
 * `defaultReading` is the starting assumption for a cause, not a finding:
 * `expected`, `avoidable`, or `depends` (needs a look at the ticket).
 */
export const CAUSES = {
  'stage-path': { label: 'Stage path', defaultReading: 'expected' },
  ruling: { label: 'Woken by a ruling', defaultReading: 'depends' },
  'plan-revision': { label: 'Plan revised after review', defaultReading: 'depends' },
  'plan-re-review': { label: 'Plan reviewed again', defaultReading: 'depends' },
  'review-fix': { label: 'Fix after code review', defaultReading: 'depends' },
  're-review': { label: 'Code reviewed again', defaultReading: 'depends' },
  'blind-read-again': { label: 'Blind read again', defaultReading: 'depends' },
  'back-step': { label: 'Earlier stage run after implementation', defaultReading: 'depends' },
  'merge-held': { label: 'Merge held', defaultReading: 'avoidable' },
  'post-deploy': { label: 'Post-deploy check', defaultReading: 'expected' },
  retry: { label: 'Retry after a failed run', defaultReading: 'avoidable' },
  'aborted-early': { label: 'Aborted early', defaultReading: 'avoidable' },
  'follow-up': { label: 'Follow-up, no recorded reason', defaultReading: 'depends' },
  repeat: { label: 'Repeat, no recorded reason', defaultReading: 'avoidable' },
  custom: { label: 'Custom dispatch', defaultReading: 'depends' },
  unclassified: { label: 'Unrecognised kind', defaultReading: 'depends' },
};

const POST_DEPLOY_TEXT =
  /\bpost[- ]?deploy(?:ment|ed)?\b|\bafter (?:the |a |this )?(?:deploy(?:ment|s)?|release)\b|\b(?:verify|check|confirm|smoke[- ]?test)\b[^\n]{0,60}\b(?:in|on) (?:prod|production|live)\b/i;

const MERGE_HELD_TEXT =
  /\bmerge (?:is |was |still |being )*(?:held|on hold|blocked|paused|waiting)\b|\b(?:hold|holding|held) (?:off )?(?:on )?(?:the |this )?merg(?:e|ing)\b|\b(?:waiting|awaiting)\b[^\n]{0,30}\bto merge\b/i;

const STAGE_BY_KIND = new Map([
  ['plan', 'plan'],
  ['planning', 'plan'],
  ['plan-review', 'plan-review'],
  ['implementation', 'implementation'],
  ['implement', 'implementation'],
  ['review', 'review'],
  ['code-review', 'review'],
  [BLIND_READ_KIND, 'blind-read'],
]);

/** Stages whose output a checking stage can send back. */
const SENT_BACK_BY = {
  plan: {
    checker: 'plan-review',
    judgement: VERDICT_JUDGEMENTS.planReview,
    cause: 'plan-revision',
  },
  implementation: {
    checker: 'review',
    judgement: VERDICT_JUDGEMENTS.review,
    cause: 'review-fix',
  },
};

/** Checking stages, and the work whose change calls for another check. */
const RECHECK = {
  'plan-review': { subjects: ['plan'], cause: 'plan-re-review' },
  review: { subjects: ['implementation'], cause: 're-review' },
  'blind-read': {
    subjects: ['first-pass', 'plan', 'implementation'],
    cause: 'blind-read-again',
  },
};

const BEFORE_IMPLEMENTATION = new Set(['first-pass', 'plan', 'plan-review']);

const ABORTED_STATUS = /^(?:aborted|cancell?ed)$/i;
const FAILED_STATUS = /^(?:failed|error|errored|aborted|cancell?ed|timed[-_ ]?out)$/i;
const TERMINAL_MARKERS = new Set(['done', 'failed', 'aborted']);

const PASSING_OUTCOME = /^(?:approv|pass|accept|clean|lgtm|ok\b)/i;

// ---------------------------------------------------------------------------
// Reading one row
// ---------------------------------------------------------------------------

function feedbackOf(row) {
  return Array.isArray(row?.feedback) ? row.feedback.filter(Boolean) : [];
}

function messageOf(entry) {
  return typeof entry?.message === 'string' ? entry.message : '';
}

/** First line of the row's task prompt, or ''. */
export function taskHead(row) {
  const head = row?.promptHead;
  return typeof head === 'string' ? head.trim().split(/\r?\n/, 1)[0].trim() : '';
}

/** Every wake marker at or after dispatch, oldest first. */
export function markerEntries(row) {
  const startMs = toEpochMs(row?.dispatchedAt);
  const found = [];
  for (const entry of feedbackOf(row)) {
    const marker = wakeMarkerOf(entry);
    if (!marker) continue;
    const t = toEpochMs(entry.timestamp);
    if (t === null || (startMs !== null && t < startMs)) continue;
    found.push({ t, marker, text: messageOf(entry) });
  }
  return found.sort((a, b) => a.t - b.t);
}

/**
 * The row's own turn: dispatch to its first wake marker. Without a marker the
 * row's completion (or closing) time ends it.
 */
export function ownSegment(row) {
  const startMs = toEpochMs(row?.dispatchedAt);
  const [first] = markerEntries(row);
  let endMs = first
    ? first.t
    : (toEpochMs(row?.completedAt) ?? toEpochMs(row?.closedAt));
  // An end before the start is a bad record, not a negative duration.
  if (endMs !== null && startMs !== null && endMs < startMs) endMs = null;
  return {
    startMs,
    endMs,
    wallMs: startMs !== null && endMs !== null ? endMs - startMs : null,
    marker: first?.marker ?? null,
    text: first?.text ?? '',
  };
}

/**
 * Dispatch to the end of the lineage, parked time included. Null while the
 * worker is still open.
 */
export function workerSpanMs(row) {
  const startMs = toEpochMs(row?.dispatchedAt);
  if (startMs === null) return null;
  const ends = [toEpochMs(row?.completedAt), toEpochMs(row?.closedAt)].filter(
    (ms) => ms !== null,
  );
  if (ends.length === 0) {
    const last = markerEntries(row).at(-1);
    if (last && TERMINAL_MARKERS.has(last.marker)) ends.push(last.t);
  }
  if (ends.length === 0) return null;
  const endMs = Math.max(...ends);
  return endMs >= startMs ? endMs - startMs : null;
}

const DURATION_PART =
  '(\\d+(?:\\.\\d+)?)\\s*(milliseconds?|ms|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])';
const DURATION_RUN = new RegExp(`(?:${DURATION_PART}[\\s,]*)+`, 'i');

function unitMs(unit) {
  const u = unit.toLowerCase();
  if (u === 'ms' || u.startsWith('milli')) return 1;
  if (u.startsWith('h')) return 3_600_000;
  if (u.startsWith('m')) return 60_000;
  return 1_000;
}

/** First duration in the text ("5m 30s", "312s", "2 minutes"), or null. */
function parseDurationMs(text) {
  const run = DURATION_RUN.exec(text);
  if (!run) return null;
  let total = 0;
  for (const [, amount, unit] of run[0].matchAll(new RegExp(DURATION_PART, 'gi'))) {
    total += Number(amount) * unitMs(unit);
  }
  return Math.round(total);
}

/** The stall a feedback message reports, or null if it reports none. */
function reportedStallMs(message) {
  const at = message.search(/\bstall(?:ed|ing|s)?\b/i);
  if (at === -1) return null;
  // "stalled for 5m" is the usual order; "a 5m stall" also occurs.
  return parseDurationMs(message.slice(at)) ?? parseDurationMs(message.slice(0, at));
}

/** Longest tool stall reported between dispatch and `untilMs`, 0 if none. */
export function longestStallMs(row, untilMs = Infinity) {
  const startMs = toEpochMs(row?.dispatchedAt);
  let longest = 0;
  for (const entry of feedbackOf(row)) {
    const t = toEpochMs(entry.timestamp);
    if (t === null || t > untilMs || (startMs !== null && t < startMs)) continue;
    const stall = reportedStallMs(messageOf(entry));
    if (stall === null) continue;
    // A stall cannot be longer than the run had lasted when it was reported.
    const possible = startMs === null ? stall : Math.min(stall, t - startMs);
    longest = Math.max(longest, possible);
  }
  return longest;
}

function stageOfKind(kind) {
  if (FIRST_PASS_KINDS.has(kind)) return 'first-pass';
  return STAGE_BY_KIND.get(kind) ?? null;
}

function endedWith(row, segment, markers, statusPattern) {
  // The marker describes this turn; the status may describe a later one.
  if (segment.marker) return markers.includes(segment.marker);
  return statusPattern.test(row.status ?? '');
}

// ---------------------------------------------------------------------------
// Rulings
// ---------------------------------------------------------------------------

function rulingEvents(questions) {
  return (questions ?? []).map((q) => ({
    decisionId: q.id ?? null,
    question: q.asks ?? '',
    labels: Array.isArray(q.options)
      ? q.options.filter((o) => typeof o === 'string' && o.trim() !== '')
      : [],
    loopId: q.runId ?? null,
    raisedMs: toEpochMs(q.raisedAt),
    resolvedMs: toEpochMs(q.resolvedAt),
    outcome: q.outcome ?? null,
  }));
}

function isoOrNull(ms) {
  return ms === null ? null : new Date(ms).toISOString();
}

function rulingRows(events, rowsById) {
  return events.map((event) => {
    const raiser = rowsById.get(event.loopId) ?? null;
    const { raisedMs, resolvedMs } = event;
    const openAtRaise =
      raisedMs === null
        ? []
        : events
            .filter(
              (other) =>
                other !== event &&
                other.raisedMs !== null &&
                other.raisedMs <= raisedMs &&
                (other.resolvedMs === null || other.resolvedMs > raisedMs),
            )
            .map((other) => other.decisionId);
    return {
      decisionId: event.decisionId,
      question: event.question,
      outcome: event.outcome,
      raisedAt: isoOrNull(raisedMs),
      resolvedAt: isoOrNull(resolvedMs),
      waitMs:
        raisedMs !== null && resolvedMs !== null
          ? Math.max(0, resolvedMs - raisedMs)
          : null,
      raisedByKind: raiser?.kind ?? null,
      raisedByStage: raiser ? stageOfKind(raiser.kind) : null,
      openAtRaise,
    };
  });
}

/**
 * Time at least one since-answered question was waiting on a person.
 * Overlapping waits count once. Open questions have no end, so they add none.
 */
function unionWaitMs(events) {
  const spans = events
    .filter(
      (e) => e.raisedMs !== null && e.resolvedMs !== null && e.resolvedMs > e.raisedMs,
    )
    .sort((a, b) => a.raisedMs - b.raisedMs);
  let total = 0;
  let coveredTo = -Infinity;
  for (const { raisedMs, resolvedMs } of spans) {
    if (resolvedMs <= coveredTo) continue;
    total += resolvedMs - Math.max(raisedMs, coveredTo);
    coveredTo = resolvedMs;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

function inDispatchOrder(rows) {
  return rows
    .map((row) => ({ row, ms: toEpochMs(row.dispatchedAt) ?? Infinity }))
    .sort((a, b) => (a.ms === b.ms ? 0 : a.ms - b.ms))
    .map(({ row }) => row);
}

/** Ids of the rows this one continues, nearest first. Safe against cycles. */
function ancestorIds(row, rowsById) {
  const ids = [];
  const seen = new Set([row.id]);
  let next = row.followUpTo ?? null;
  while (next !== null && !seen.has(next)) {
    seen.add(next);
    ids.push(next);
    next = rowsById.get(next)?.followUpTo ?? null;
  }
  return ids;
}

/** The latest ruling that could have started this dispatch, or null. */
function rulingBehind(item, events, rowsById) {
  const { startMs } = item.segment;
  if (startMs === null) return null;
  const lineage = new Set([item.row.id, ...item.ancestors]);
  let best = null;
  for (const event of events) {
    if (event.resolvedMs === null) continue;
    const gap = startMs - event.resolvedMs;
    if (gap < -CLOCK_SKEW_MS || gap > WAKE_MATCH_MS) continue;
    // A ruling wakes the worker that asked. If that was a different worker on
    // this ticket, the timing is a coincidence for a follow-up.
    const askedElsewhere = rowsById.has(event.loopId) && !lineage.has(event.loopId);
    if (item.ancestors.length > 0 && askedElsewhere) continue;
    if (best === null || event.resolvedMs > best.resolvedMs) best = event;
  }
  return best;
}

/** What the resumed worker last said before this follow-up was dispatched. */
function parkedText(item, rowsById) {
  const { startMs } = item.segment;
  if (startMs === null) return '';
  let latest = null;
  for (const id of item.ancestors) {
    const row = rowsById.get(id);
    if (!row) continue;
    for (const entry of markerEntries(row)) {
      if (entry.t <= startMs && (latest === null || entry.t > latest.t)) latest = entry;
    }
  }
  return latest?.text ?? '';
}

function causeFromText(text) {
  if (MERGE_HELD_TEXT.test(text)) return 'merge-held';
  if (POST_DEPLOY_TEXT.test(text)) return 'post-deploy';
  return null;
}

/**
 * Whether a check sent this stage's work back since `previous`.
 * `state`: `rejected` or `passed` from a recorded verdict, `inferred` when a
 * check finished in between but no verdict says how, `none` otherwise.
 */
function sentBack(item, previous, between, rule, verdicts) {
  const checker = between.findLast(
    (other) =>
      other.stage === rule.checker &&
      !other.abortedEarly &&
      other.segment.endMs !== null &&
      item.segment.startMs !== null &&
      other.segment.endMs <= item.segment.startMs,
  );

  let gap;
  if (!verdicts) {
    gap = 'verdicts not read';
  } else if (!verdicts.measured) {
    gap = `verdicts not measured: ${verdicts.reason ?? 'no reason given'}`;
  } else {
    const coverage = verdictCoverageAt((checker ?? previous).row.dispatchedAt);
    if (!coverage.covered) {
      gap = `verdicts do not cover this date: ${coverage.reason ?? 'no reason given'}`;
    } else {
      const found = verdictsInWindow(verdicts.verdicts ?? [], {
        judgement: rule.judgement,
        from: previous.row.dispatchedAt,
        to: item.row.dispatchedAt ?? null,
      });
      const latest = [...found]
        .sort((a, b) => (toEpochMs(a.at) ?? 0) - (toEpochMs(b.at) ?? 0))
        .at(-1);
      if (latest) {
        const passed = PASSING_OUTCOME.test(String(latest.outcome ?? ''));
        return {
          state: passed ? 'passed' : 'rejected',
          note: `${rule.checker} verdict ${latest.id}: ${latest.outcome}`,
        };
      }
      gap = 'no verdict recorded';
    }
  }

  return checker
    ? {
        state: 'inferred',
        note: `inferred from order after ${rule.checker} ${checker.row.id}; ${gap}`,
      }
    : { state: 'none', note: null };
}

/** Pick the cause of one dispatch, given those before it. */
function causeOf(item, history, context) {
  const { row, stage, ownStage, ancestors } = item;
  const { events, rowsById, verdicts, usedSlots } = context;
  const isFollowUp = ancestors.length > 0;

  if (item.abortedEarly) return { cause: 'aborted-early' };

  // The first run of each stage is the path. Aborted-early runs never claim
  // the slot, so the run that replaces one still counts as the path.
  if (ownStage !== null) {
    const slot = ownStage === 'first-pass' ? `first-pass:${row.kind}` : ownStage;
    const parentMissing = isFollowUp && !rowsById.has(ancestors[0]);
    if (!usedSlots.has(slot) && !parentMissing) {
      usedSlots.add(slot);
      if (item.afterFirstImplementation && BEFORE_IMPLEMENTATION.has(ownStage)) {
        return { cause: 'back-step', note: `first ${row.kind}, after implementation began` };
      }
      return { cause: 'stage-path' };
    }
  }

  const ruling = rulingBehind(item, events, rowsById);
  if (ruling) {
    return { cause: 'ruling', note: `ruling ${ruling.decisionId ?? '(no id)'}` };
  }

  const head = taskHead(row);
  const headCause = causeFromText(head);
  if (headCause) return { cause: headCause, note: head };

  if (stage === null && !isFollowUp) {
    return row.kind === 'custom'
      ? { cause: 'custom', note: head || null }
      : { cause: 'unclassified', note: `kind: ${row.kind ?? 'none'}` };
  }

  const previousAt =
    stage === null
      ? -1
      : history.findLastIndex(
          (other) =>
            other.stage === stage &&
            !other.abortedEarly &&
            (stage !== 'first-pass' || isFollowUp || other.row.kind === row.kind),
        );
  const previous = previousAt === -1 ? null : history[previousAt];
  const between = previous ? history.slice(previousAt + 1) : [];

  if (previous?.failed) {
    return { cause: 'retry', note: `after ${previous.row.id} failed` };
  }

  const rule = SENT_BACK_BY[stage];
  const check =
    rule && previous
      ? sentBack(item, previous, between, rule, verdicts)
      : { state: 'none', note: null };
  if (check.state === 'rejected') return { cause: rule.cause, note: check.note };

  // What the worker said when it parked outranks a guess from ordering.
  const parkedCause = isFollowUp ? causeFromText(parkedText(item, rowsById)) : null;
  if (parkedCause) {
    return { cause: parkedCause, note: `from the parked message of ${ancestors[0]}` };
  }

  if (check.state === 'inferred') return { cause: rule.cause, note: check.note };

  const recheck = RECHECK[stage];
  if (recheck) {
    const changed = between.findLast(
      (other) => !other.abortedEarly && recheck.subjects.includes(other.stage),
    );
    if (changed) return { cause: recheck.cause, note: `after ${changed.row.id}` };
  }

  return { cause: isFollowUp ? 'follow-up' : 'repeat', note: check.note };
}

/** Label every dispatch of one ticket with its cause, and measure it. */
export function classifyTicket(ticket) {
  const rows = inDispatchOrder(ticket.rows ?? []);
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const events = rulingEvents(ticket.questions);
  const context = {
    events,
    rowsById,
    verdicts: ticket.verdicts ?? null,
    usedSlots: new Set(),
  };

  const history = [];
  const entries = [];
  let implementationSeen = false;

  for (const row of rows) {
    const segment = ownSegment(row);
    const ancestors = ancestorIds(row, rowsById);
    const ownStage = stageOfKind(row.kind);
    // A follow-up without a stage kind of its own continues its parent's stage.
    const inherited = ancestors
      .map((id) => stageOfKind(rowsById.get(id)?.kind))
      .find((stage) => stage !== null);
    const item = {
      row,
      segment,
      ancestors,
      ownStage,
      stage: ownStage ?? inherited ?? null,
      failed: endedWith(row, segment, ['failed', 'aborted'], FAILED_STATUS),
      abortedEarly:
        segment.wallMs !== null &&
        segment.wallMs < ABORTED_EARLY_MS &&
        endedWith(row, segment, ['aborted'], ABORTED_STATUS),
      afterFirstImplementation: implementationSeen,
    };

    const { cause, note = null } = causeOf(item, history, context);
    entries.push({
      id: row.id,
      kind: row.kind,
      status: row.status,
      dispatchedAt: row.dispatchedAt,
      cause,
      note,
      // The worker a follow-up wakes: the row its lineage started from.
      ownerId: ancestors.at(-1) ?? null,
      wallMs: segment.wallMs,
      stalledMs: longestStallMs(row, segment.endMs ?? Infinity),
      afterFirstImplementation: item.afterFirstImplementation,
    });

    history.push(item);
    if (ownStage === 'implementation' && !item.abortedEarly) implementationSeen = true;
  }

  return {
    identifier: ticket.identifier,
    total: entries.length,
    entries,
    rulings: rulingRows(events, rowsById),
    personWaitMs: unionWaitMs(events),
  };
}

// ---------------------------------------------------------------------------
// Roll-up
// ---------------------------------------------------------------------------

/**
 * Roll `classifyTicket` results up by cause, most dispatches first. Only
 * causes that occurred are listed. A wake is a dispatch that resumed an
 * existing worker. Unknown wall times add nothing.
 */
export function summarizeChurn(tickets = []) {
  const byCause = new Map();
  let dispatches = 0;
  let onStagePath = 0;
  let personWaitMs = 0;

  for (const ticket of tickets) {
    personWaitMs += ticket.personWaitMs ?? 0;
    for (const entry of ticket.entries) {
      dispatches += 1;
      if (entry.cause === 'stage-path') onStagePath += 1;

      let bucket = byCause.get(entry.cause);
      if (!bucket) {
        bucket = {
          cause: entry.cause,
          label: CAUSES[entry.cause]?.label ?? entry.cause,
          defaultReading: CAUSES[entry.cause]?.defaultReading ?? 'depends',
          dispatches: 0,
          wakes: 0,
          wallMs: 0,
          stalledMs: 0,
          tickets: {},
        };
        byCause.set(entry.cause, bucket);
      }
      bucket.dispatches += 1;
      if (entry.ownerId !== null) bucket.wakes += 1;
      bucket.wallMs += entry.wallMs ?? 0;
      bucket.stalledMs += entry.stalledMs ?? 0;
      bucket.tickets[ticket.identifier] = (bucket.tickets[ticket.identifier] ?? 0) + 1;
    }
  }

  const tableOrder = Object.keys(CAUSES);
  return {
    tickets: tickets.length,
    dispatches,
    extraOverStagePath: dispatches - onStagePath,
    byCause: [...byCause.values()].sort(
      (a, b) =>
        b.dispatches - a.dispatches ||
        tableOrder.indexOf(a.cause) - tableOrder.indexOf(b.cause),
    ),
    rulings: tickets.flatMap((ticket) =>
      ticket.rulings.map((ruling) => ({ identifier: ticket.identifier, ...ruling })),
    ),
    personWaitMs,
  };
}

export const __internal = { rulingEvents, POST_DEPLOY_TEXT, MERGE_HELD_TEXT };
```

Check these against the real Rules before you replace the file:

- **Causes:** the keys, labels, `defaultReading` values (`expected`, `avoidable`, `depends`) and the order they're tested in are all mine. Existing tests or scripts that expect specific keys will fail.
- **Regular expressions:** I wrote `POST_DEPLOY_TEXT` and `MERGE_HELD_TEXT` from their names.
- **Stage kinds:** I assumed `plan`, `plan-review`, `implementation` and `review`, plus a few aliases. Any other non-`custom` kind usually shows up as `unclassified`, which counts as extra.
- **Stall messages:** the format wasn't given. The parser looks for "stall" near a duration such as `5m 30s`, so other wording would report 0.
- **Verdict outcomes:** values starting with `approv`, `pass`, `accept`, `clean`, `lgtm` or `ok` count as passing. Everything else counts as sent back.
- **Wakes and waits:** a wake is any dispatch with `followUpTo` set, and `ownerId` is the first row in its chain. In `personWaitMs`, overlapping questions on a ticket count once and open questions are left out.

If you paste the Rules section, I can bring the module in line with it.