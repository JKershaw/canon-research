```js
/**
 * The live-stage wait.
 *
 * While any stage run on a ticket is queued or running, a recommendation sends
 * no further stage: it answers "wait" and names the newest live run. This module
 * holds the test for a live run, the wait answer and the refusal body.
 *
 * Everything here is pure and synchronous.
 */

import { CLOSE_OUT_STAGE } from './records/words.js';

/** Outcome of a run still in the queue. */
export const QUEUED = 'queued';

/** Outcome of a run that has been taken and has no terminal marker. */
export const RUNNING = 'running';

/** Refusal code recommend-and-dispatch sends with a 409; the caller sets the status. */
export const STAGE_IN_FLIGHT_CODE = 'STAGE_IN_FLIGHT';

/**
 * Whether a run fact is queued or running.
 *
 * @param {object|null|undefined} run
 * @returns {boolean}
 */
export function isLiveRun(run) {
  return run?.outcome === QUEUED || run?.outcome === RUNNING;
}

/**
 * The newest live run, or null.
 *
 * A close-out run held on the blind read stays live until that read lands. If it
 * counted here, the ticket would wait on a run that is itself waiting for the
 * next stage, so `parked` leaves close-out runs out. Any other live run still
 * holds the ticket.
 *
 * @param {object[]|null} allRuns one ticket's run facts, oldest first; a
 *   non-array means the read failed, and names no run
 * @param {{ parked?: boolean }} [options]
 * @returns {object|null}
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
 * The wait answer for a ticket, or null when nothing holds it.
 *
 * @param {object[]|null} allRuns
 * @param {{ parked?: boolean }} [options]
 * @returns {{
 *   wait: { kind: string, id: string|null, dispatchedAt: string|null, outcome: string },
 *   why: string,
 * }|null}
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
  return { wait, why: `${describeWait(wait)}; no further stage is sent until it finishes` };
}

/**
 * The refusal body for a wait.
 *
 * @param {{ kind: string, id: string|null, dispatchedAt: string|null, outcome: string }} wait
 * @param {string} issueIdentifier
 * @returns {{
 *   error: string, code: string, id: string|null, issueIdentifier: string,
 *   kind: string, dispatchedAt: string|null, outcome: string,
 * }}
 */
export function liveWaitRefusal(wait, issueIdentifier) {
  const { id, kind, dispatchedAt, outcome } = wait;
  return {
    error: `${issueIdentifier}: ${describeWait(wait)}; nothing was dispatched`,
    code: STAGE_IN_FLIGHT_CODE,
    id,
    issueIdentifier,
    kind,
    dispatchedAt,
    outcome,
  };
}

/** One clause naming the live run, leaving out whichever facts are missing. */
function describeWait({ kind, id, dispatchedAt, outcome }) {
  const name = id ? `${kind} run ${id}` : `a ${kind} run`;
  const since = dispatchedAt ? ` (dispatched ${dispatchedAt})` : '';
  return `${name} is ${outcome}${since}`;
}
```

I haven't run this. The definition left these points open, so check my choices:

- **`parked`:** when true, every live close-out run is skipped, whether queued or running. Any other live run still holds the ticket.
- **Failed run read:** a non-array gives `null`, the same as "nothing holds the ticket". A caller that should not dispatch after a failed read must check for that itself.
- **`dispatchedAt`:** falls back to the run's `at` when missing, then to `null`. In that case, the explanation text still says "dispatched" next to the `at` time.