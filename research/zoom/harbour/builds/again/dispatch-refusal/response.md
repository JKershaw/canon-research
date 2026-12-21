```js
// lib/dispatch-refusal.js
//
// The single mapping from a tagged refusal error, thrown by the dispatch
// factory's createDispatchItem, to the HTTP reply it should produce. Shared by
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

// The common shape: the error's own message, with the refusal object itself as
// the body.
function refusalReply(err, refusal, { status, note, retryAfter = null }) {
  return { status, message: err.message, body: refusal, retryAfter, note };
}

// A missing or empty reportsTo is written to the audit note as the word "null".
function reportsToNote(refusal) {
  return refusal.reportsTo || 'null';
}

function runLimitReply({ code, error, freeTier, retryAfter }) {
  const status = runLimitStatus(code);
  return {
    status,
    message: error,
    body: { code, freeTier, retryAfter },
    // Only a 429 owes the header; on a 503 the value stays in the body alone.
    retryAfter: status === 429 ? (retryAfter ?? null) : null,
    note: code,
  };
}

/**
 * Map a caught value to the HTTP reply for the refusal it carries.
 *
 * If an error carries several tags, the first one checked below wins. Grant
 * refusals are deliberately not recognised here: codedGrantRefusalResponse
 * handles them, so they return null like any other untagged error.
 *
 * @param {unknown} err any caught value
 * @returns {{
 *   status: number,
 *   message: string,
 *   body: object,
 *   retryAfter: number | string | null,
 *   note: string,
 * } | null} the reply, or null if there is no recognised refusal tag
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

  if (err.runLimit) return runLimitReply(err.runLimit);

  if (err.closeOutRefusal) {
    const refusal = err.closeOutRefusal;
    return refusalReply(err, refusal, {
      status: 409,
      note: `${CLOSE_OUT_IS_THE_PERSONS_CODE} ${reportsToNote(refusal)}`,
    });
  }

  if (err.budgetExhausted) {
    const refusal = err.budgetExhausted;
    return refusalReply(err, refusal, {
      status: 409,
      note: `${BUDGET_EXHAUSTED_CODE} ${refusal.bound} ${reportsToNote(refusal)}`,
    });
  }

  return null;
}
```

The definition didn't say what to do if a `duplicateDispatch` or 429 `runLimit` refusal arrives without a `retryAfter`. In that case the top-level `retryAfter` is `null`, not `undefined`, so callers can rely on a plain null check before setting the header. I haven't run this against the project.