```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The live-stage wait.
 *
 * While any stage run on a ticket is queued or running, a recommendation sends
 * no further stage and answers "wait", naming the newest live run. This module
 * supplies the test for a live run, the wait answer and the refusal body.
 *
 * Everything here is pure and synchronous. Three things are left to the caller:
 * limiting the list to stage runs, the bypass for forced or follow-up
 * dispatches, and the HTTP status of a refusal.
 *
 * Two calls racing within milliseconds can both see no live run and both pass.
 * That is an accepted risk; there is no locking or claiming here.
 *
 * Do not import from `lib/recent-runs.js`: it imports `isLiveRun` from here, so
 * that would be a cycle. It is also why the outcome strings are defined here.
 */

import { CLOSE_OUT_STAGE } from './records/words.js';

/**
 * One stage run on a ticket, as far as this module reads it.
 * @typedef {object} RunFact
 * @property {string} stage the stage kind
 * @property {string} outcome
 * @property {string|null} [id]
 * @property {string|null} [dispatchedAt] ISO timestamp
 * @property {string|null} [at] ISO timestamp
 */

/**
 * @typedef {object} Wait
 * @property {string} kind
 * @property {string|null} id
 * @property {string|null} dispatchedAt
 * @property {string} outcome
 */

/** Outcome of a run still in the queue. */
export const QUEUED = 'queued';

/** Outcome of a run that has been taken and has no terminal marker. */
export const RUNNING = 'running';

/** Refusal code that recommend-and-dispatch sends with a 409. */
export const STAGE_IN_FLIGHT_CODE = 'STAGE_IN_FLIGHT';

/**
 * Whether a run is queued or running. A run waiting on a person, ended, closed
 * or aborted is not live. Age is deliberately ignored: a live run holds the
 * ticket until its outcome changes, however old it is.
 *
 * @param {RunFact|null|undefined} run
 * @returns {boolean}
 */
export function isLiveRun(run) {
  return run?.outcome === QUEUED || run?.outcome === RUNNING;
}

/**
 * The newest live run: the last one in list order. Dates are not compared.
 *
 * A non-array means the run read failed. That answers `null` on purpose, since
 * a store failure must not stall every ticket.
 *
 * @param {RunFact[]|null|undefined} allRuns one ticket's stage runs, oldest first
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
 * The wait that holds a ticket, with a one-line explanation, or `null` when
 * nothing holds it.
 *
 * @param {RunFact[]|null|undefined} allRuns one ticket's stage runs, oldest first
 * @param {{ parked?: boolean }} [options] as for `newestLiveRun`
 * @returns {{ wait: Wait, why: string }|null}
 */
export function liveWaitOf(allRuns, options = {}) {
  const run = newestLiveRun(allRuns, options);
  if (!run) return null;

  const wait = {
    kind: run.stage,
    id: run.id ?? null,
    dispatchedAt: run.dispatchedAt ?? run.at ?? null,
    outcome: run.outcome,
  };
  const why =
    `${wait.kind} is still ${wait.outcome} on this ticket ` +
    `(dispatched ${whenText(wait.dispatchedAt)}), so code sends no stage beside it; ` +
    'the next step is chosen once it ends. If it is wedged, abort it.';

  return { wait, why };
}

/**
 * The body of the refusal sent when a wait holds the ticket.
 *
 * @param {Wait} wait
 * @param {string} issueIdentifier
 * @returns {{ error: string, code: string, id: string|null, issueIdentifier: string,
 *   kind: string, dispatchedAt: string|null, outcome: string }}
 */
export function liveWaitRefusal(wait, issueIdentifier) {
  const { id, kind, dispatchedAt, outcome } = wait;
  const dispatch = id ? ` (dispatch ${id})` : '';
  const error =
    `${issueIdentifier} already has a ${kind} run ${outcome}${dispatch}: ` +
    'no other stage is sent beside it. Adopt and watch that dispatch; ' +
    'the next step is chosen once it ends. If it is wedged, abort it, ' +
    'or send a step by hand with the "kind" override.';

  return {
    error,
    code: STAGE_IN_FLIGHT_CODE,
    id,
    issueIdentifier,
    kind,
    dispatchedAt,
    outcome,
  };
}

/**
 * An ISO timestamp to the minute, as written: no timezone conversion or label.
 *
 * @param {string|null} iso
 * @returns {string}
 */
function whenText(iso) {
  return iso ? iso.slice(0, 16).replace('T', ' ') : 'at an unknown time';
}
```