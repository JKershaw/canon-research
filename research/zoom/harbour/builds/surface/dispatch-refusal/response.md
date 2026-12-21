```js
/**
 * The single mapping from a tagged refusal error, thrown by the dispatch
 * factory's `createDispatchItem`, to the HTTP reply it should produce.
 *
 * Pure: callers do their own logging, keepalive and response writing.
 */

import {
  BUDGET_EXHAUSTED_CODE,
  CLOSE_OUT_IS_THE_PERSONS_CODE,
  DUPLICATE_DISPATCH_CODE,
  JUDGING_RUN_NOT_FRESH_CODE,
  RUN_STOPPED_CODE,
} from './dispatch-factory.js';
import { runLimitStatus } from './plan-allowance.js';

/**
 * @typedef {object} DispatchRefusalReply
 * @property {number} status HTTP status.
 * @property {string} message Human-readable error text.
 * @property {object} body Extra JSON fields to merge into the error response.
 * @property {number|string|null} retryAfter `Retry-After` value, or null when no header is owed.
 * @property {string} note Audit-log note, for entrances that audit.
 */

/**
 * One mapper per refusal tag. If an error ever carries several tags, the first
 * one listed here wins.
 *
 * @type {Array<[string, (refusal: any) => DispatchRefusalReply]>}
 */
const MAPPERS = [
  ['judgingRunNotFresh', ({ kind }) => ({
    status: 409,
    message: 'A judging run must start fresh; it cannot continue from earlier work. Dispatch it as a new run.',
    body: { kind },
    retryAfter: null,
    note: `${JUDGING_RUN_NOT_FRESH_CODE} kind=${kind}`,
  })],

  ['runStopped', ({ id }) => ({
    status: 409,
    message: `Run ${id} has been stopped and cannot dispatch further work.`,
    body: { id },
    retryAfter: null,
    note: `${RUN_STOPPED_CODE} run=${id}`,
  })],

  ['duplicateDispatch', ({ id, retryAfter }) => ({
    status: 409,
    message: `This duplicates a recent dispatch (${id}), so no new run was started.`,
    body: { id },
    retryAfter: retryAfter ?? null,
    note: `${DUPLICATE_DISPATCH_CODE} existing=${id}`,
  })],

  ['runLimit', ({ code, error, freeTier, retryAfter }) => ({
    status: runLimitStatus(code),
    message: error,
    body: { code, freeTier: Boolean(freeTier) },
    retryAfter: retryAfter ?? null,
    note: `${code} freeTier=${Boolean(freeTier)}`,
  })],

  ['closeOutRefusal', ({ reportsTo }) => ({
    status: 403,
    message: `Closing out this work is the person's decision, not a run's.${reportHint(reportsTo)}`,
    body: reportsToField(reportsTo),
    retryAfter: null,
    note: `${CLOSE_OUT_IS_THE_PERSONS_CODE}${reportNote(reportsTo)}`,
  })],

  // 403 rather than 429: waiting does not refill a budget, and many HTTP
  // clients retry a 429 automatically.
  ['budgetExhausted', ({ bound, reportsTo }) => ({
    status: 403,
    message: `The budget for this work is exhausted (limit reached: ${bound}).${reportHint(reportsTo)}`,
    body: { bound, ...reportsToField(reportsTo) },
    retryAfter: null,
    note: `${BUDGET_EXHAUSTED_CODE} bound=${bound}${reportNote(reportsTo)}`,
  })],
];

/**
 * Map a caught value to the HTTP reply for the refusal it carries.
 *
 * @param {unknown} err Any caught value.
 * @returns {DispatchRefusalReply|null} null when there is no recognised refusal
 *   tag, in which case the caller should treat the value as an ordinary error.
 */
export function mapDispatchRefusal(err) {
  if (!isObject(err)) return null;

  for (const [tag, toReply] of MAPPERS) {
    const refusal = err[tag];
    if (isObject(refusal)) return toReply(refusal);
  }
  return null;
}

function isObject(value) {
  return typeof value === 'object' && value !== null;
}

// `reportsTo` is optional, so each of these yields nothing when it is absent.

function reportsToField(reportsTo) {
  return reportsTo ? { reportsTo } : {};
}

function reportHint(reportsTo) {
  return reportsTo ? ` Report to ${reportsTo} instead.` : '';
}

function reportNote(reportsTo) {
  return reportsTo ? ` reportsTo=${reportsTo}` : '';
}
```

I haven't run this. The definition left these points open, so check them against your existing file and clients:

- **Statuses:** I used 409 for a judging run that isn't fresh, a stopped run and a duplicate dispatch. Close-out and exhausted budget get 403. Budget isn't 429 because waiting won't refill it, and many clients retry 429s automatically.
- **Body fields:** these reuse the refusal's own field names (`kind`, `id`, `bound`, `reportsTo`, and `code`/`freeTier` for run limits). The imported code constants appear only in `note`, as specified, so only run-limit replies carry a `code` in the body. If clients already rely on other field names or on the old message text, those need to be carried over.
- **`reportsTo`:** I assumed it is a string, such as a name or run ID, because it is inserted into the message and the note.
- **Multiple tags:** if an error carries more than one, the first in your table's order wins. A tag whose value isn't an object is ignored.