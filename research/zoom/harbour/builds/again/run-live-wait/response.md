```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The live-stage wait. While any stage run on a ticket is queued or running, a
 * recommendation sends no further stage and answers "wait", naming the newest
 * live run.
 *
 * Everything here is pure and synchronous. Two calls racing within milliseconds
 * can both see no live run and both pass; that risk is accepted, so there is no
 * locking or claiming here. The bypass for forced and follow-up dispatches, and
 * limiting the list to stage runs, both belong to the caller.
 *
 * Do not import from lib/recent-runs.js: it imports the live-run predicate from
 * this module, so that would create a cycle. This is why the outcome strings
 * are defined here.
 */

import { CLOSE_OUT_STAGE } from './records/words.js';

/**
 * One stage run on a ticket, as callers pass it.
 * @typedef {object} RunFact
 * @property {string} stage the stage kind
 * @property {string} outcome
 * @property {string} [id]
 * @property {string} [dispatchedAt] ISO timestamp
 * @property {string} [at] ISO timestamp
 */

/**
 * @typedef {object} Wait
 * @property {string} kind
 * @property {string|null} id
 * @property {string|null} dispatchedAt
 * @property {string} outcome
 */

/** The outcome of a run still in the queue. */
export const QUEUED = 'queued';

/** The outcome of a run that has been taken and has no terminal marker. */
export const RUNNING = 'running';

/** The refusal code recommend-and-dispatch sends with a 409; the caller sets the status. */
export const STAGE_IN_FLIGHT_CODE = 'STAGE_IN_FLIGHT';

/**
 * Whether a run is queued or running. Age is deliberately not considered: a
 * live run holds the ticket until its outcome changes.
 *
 * @param {RunFact|null|undefined} run
 * @returns {boolean}
 */
export function isLiveRun(run) {
  return run?.outcome === QUEUED || run?.outcome === RUNNING;
}

/**
 * The newest live run: the last one in list order, since callers pass runs
 * oldest first. A non-array means the run read failed, and answers null so that
 * a store failure does not stall every ticket.
 *
 * @param {RunFact[]|null|undefined} allRuns
 * @param {object} [options]
 * @param {boolean} [options.parked] true when the close-out run is held on the
 *   blind read. Close-out cannot finish until that read is sent, so live
 *   close-out runs do not count; any other live run still does.
 * @returns {RunFact|null}
 */
export function newestLiveRun(allRuns, { parked = false } = {}) {
  if (!Array.isArray(allRuns)) return null;
  return (
    allRuns.findLast(
      (run) => isLiveRun(run) && !(parked && run.stage === CLOSE_OUT_STAGE),
    ) ?? null
  );
}

/**
 * The timestamp as `YYYY-MM-DD HH:MM`, with no timezone conversion.
 *
 * @param {string|null} dispatchedAt
 * @returns {string}
 */
function whenText(dispatchedAt) {
  return dispatchedAt
    ? dispatchedAt.slice(0, 16).replace('T', ' ')
    : 'at an unknown time';
}

/**
 * The wait and its one-line explanation, or null when nothing holds the ticket.
 *
 * @param {RunFact[]|null|undefined} allRuns
 * @param {{ parked?: boolean }} [options] as for newestLiveRun
 * @returns {{ wait: Wait, why: string }|null}
 */
export function liveWaitOf(allRuns, options = {}) {
  const run = newestLiveRun(allRuns, options);
  if (!run) return null;

  const wait = {
    kind: run.stage,
    id: run.id || null,
    dispatchedAt: run.dispatchedAt || run.at || null,
    outcome: run.outcome,
  };
  const why =
    `${wait.kind} is still ${wait.outcome} on this ticket ` +
    `(dispatched ${whenText(wait.dispatchedAt)}), so code sends no stage beside it; ` +
    'the next step is chosen once it ends. If it is wedged, abort it.';

  return { wait, why };
}

/**
 * The refusal body for a wait.
 *
 * @param {Wait} wait
 * @param {string} issueIdentifier
 * @returns {{ error: string, code: string, id: string|null, issueIdentifier: string,
 *   kind: string, dispatchedAt: string|null, outcome: string }}
 */
export function liveWaitRefusal(wait, issueIdentifier) {
  const { id, kind, dispatchedAt, outcome } = wait;
  const dispatch = id ? ` (dispatch ${id})` : '';

  return {
    error:
      `${issueIdentifier} already has a ${kind} run ${outcome}${dispatch}: ` +
      'no other stage is sent beside it. Adopt and watch that dispatch; ' +
      'the next step is chosen once it ends. If it is wedged, abort it, ' +
      'or send a step by hand with the "kind" override.',
    code: STAGE_IN_FLIGHT_CODE,
    id,
    issueIdentifier,
    kind,
    dispatchedAt,
    outcome,
  };
}
```

I haven't run this or written it to disk. Where the definition left it open, I treated an empty-string `id`, `dispatchedAt` or `at` as missing, so the messages never contain a blank `(dispatch )` or `(dispatched )`.