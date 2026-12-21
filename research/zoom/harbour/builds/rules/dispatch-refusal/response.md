```js
// lib/dispatch-refusal.js
//
// The single mapping from a tagged refusal error, thrown by the dispatch
// factory's createDispatchItem, to the HTTP reply it should produce. Used by
// the proxy routes and the session /dispatch route, which each do their own
// logging, keepalive and response writing.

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
 * The common shape: the error's own message, with the whole refusal as the body.
 */
function refusalReply(err, refusal, { status, note, retryAfter = null }) {
  return { status, message: err.message, body: refusal, retryAfter, note };
}

/**
 * Run limits differ from the rest: the text comes from the refusal, and the
 * body is a fixed subset of its fields.
 */
function runLimitReply({ code, error, freeTier, retryAfter }) {
  const status = runLimitStatus(code);
  return {
    status,
    message: error,
    body: { code, freeTier, retryAfter },
    // Only a 429 owes the header; on a 503 the value is still in the body.
    retryAfter: status === 429 ? (retryAfter ?? null) : null,
    note: code,
  };
}

/**
 * Map a caught value to the HTTP reply for its refusal tag.
 *
 * Returns null for anything without a recognised tag. That deliberately
 * includes grant refusals, which codedGrantRefusalResponse handles elsewhere.
 *
 * If an error carries several tags, the first one checked here wins, so the
 * order of these checks matters.
 *
 * @param {unknown} err Any caught value.
 * @returns {DispatchRefusalReply|null}
 */
export function mapDispatchRefusal(err) {
  if (!err) return null;

  if (err.judgingRunNotFresh) {
    const refusal = err.judgingRunNotFresh;
    return refusalReply(err, refusal, {
      status: 400,
      note: `${JUDGING_RUN_NOT_FRESH_CODE} ${refusal.kind}`,
    });
  }

  if (err.runStopped) {
    const refusal = err.runStopped;
    return refusalReply(err, refusal, {
      status: 409,
      note: `${RUN_STOPPED_CODE} ${refusal.id}`,
    });
  }

  if (err.duplicateDispatch) {
    const refusal = err.duplicateDispatch;
    return refusalReply(err, refusal, {
      status: 409,
      retryAfter: refusal.retryAfter ?? null,
      note: `${DUPLICATE_DISPATCH_CODE} ${refusal.id}`,
    });
  }

  if (err.runLimit) {
    return runLimitReply(err.runLimit);
  }

  // In the notes below, a missing or empty reportsTo is written as "null".

  if (err.closeOutRefusal) {
    const refusal = err.closeOutRefusal;
    return refusalReply(err, refusal, {
      status: 409,
      note: `${CLOSE_OUT_IS_THE_PERSONS_CODE} ${refusal.reportsTo || null}`,
    });
  }

  if (err.budgetExhausted) {
    const refusal = err.budgetExhausted;
    return refusalReply(err, refusal, {
      status: 409,
      note: `${BUDGET_EXHAUSTED_CODE} ${refusal.bound} ${refusal.reportsTo || null}`,
    });
  }

  return null;
}
```

If a `duplicateDispatch` refusal or a 429 `runLimit` refusal has no `retryAfter`, the top-level `retryAfter` is `null` rather than `undefined`, so a caller checking `!== null` won't send a bad header. The `body` is not normalised this way. I haven't run this against the project.