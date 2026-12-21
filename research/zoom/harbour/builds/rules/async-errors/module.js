// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Async error forwarding for Express 4.
 *
 * Express 4 ignores the return value of route handlers and middleware, so a
 * rejected promise never reaches the error middleware and the request hangs.
 * This patches Express's shared router Layer so that a rejection is passed to
 * `next(err)`, just like a synchronous throw.
 *
 * Express 5 does this natively: delete this module when upgrading.
 */

import Layer from 'express/lib/router/layer.js';

// Uses the global symbol registry so that a second loaded copy of this module
// also recognises an existing installation.
const INSTALLED = Symbol.for('lin609.asyncErrorForwarding');

// Express treats handlers declaring more parameters than (req, res, next) as
// error handlers.
const MAX_REQUEST_HANDLER_ARITY = 3;

function isThenable(value) {
  return value != null && typeof value.then === 'function';
}

/**
 * Patch Express, process-wide, to forward async handler rejections to
 * `next(err)`. Call this before registering any routes. Repeat calls do nothing.
 *
 * @returns {void}
 */
export function installAsyncErrorForwarding() {
  if (Layer.prototype[INSTALLED]) return;

  const originalHandleRequest = Layer.prototype.handle_request;

  // Must be a regular function: Express calls it with the Layer as `this`.
  Layer.prototype.handle_request = function handleRequest(req, res, next) {
    const handler = this.handle;

    // Leave error handlers and invalid handlers to Express's own logic.
    if (typeof handler !== 'function' || handler.length > MAX_REQUEST_HANDLER_ARITY) {
      return originalHandleRequest.apply(this, arguments);
    }

    try {
      const result = handler.call(this, req, res, next);

      if (isThenable(result)) {
        // Only rejections matter. The reason is passed on untouched, so a falsy
        // one makes Express continue to the next handler.
        result.then(undefined, (err) => {
          next(err);
        });
      }
    } catch (err) {
      next(err);
    }
  };

  Layer.prototype[INSTALLED] = true;
}
