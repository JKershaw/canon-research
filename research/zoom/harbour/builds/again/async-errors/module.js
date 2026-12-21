// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Async error forwarding for Express 4.
 *
 * Express 4 ignores the return value of request handlers, so a rejected promise
 * from an async handler never reaches the error middleware and the request
 * hangs. This module patches Express's shared router Layer so that such
 * rejections are passed to `next(err)`, just like a synchronous throw.
 *
 * It is a zero-dependency equivalent of `express-async-errors`. Express 5 does
 * this natively, so delete this module when upgrading.
 */

import Layer from 'express/lib/router/layer.js';

// Uses the global symbol registry so that a second loaded copy of this module
// also recognises an existing installation.
const INSTALLED = Symbol.for('lin609.asyncErrorForwarding');

// Express treats handlers declaring more than this many parameters as error
// handlers: (err, req, res, next).
const MAX_REQUEST_HANDLER_ARITY = 3;

/**
 * Patch Express, process-wide, so that rejections from async request handlers
 * and middleware are passed to `next(err)`.
 *
 * Call this before registering any routes. Repeated calls have no effect.
 *
 * Async error handlers (4 arguments) are not covered: their rejections are not
 * forwarded.
 *
 * @returns {void}
 */
export function installAsyncErrorForwarding() {
  if (Layer.prototype[INSTALLED]) return;

  const originalHandleRequest = Layer.prototype.handle_request;

  // Must be a regular function: Express calls it with the Layer as `this`.
  Layer.prototype.handle_request = function handleRequest(req, res, next) {
    const handler = this.handle;

    // Leave error handlers and invalid handles to Express, which skips or
    // reports them in its usual way.
    if (typeof handler !== 'function' || handler.length > MAX_REQUEST_HANDLER_ARITY) {
      return originalHandleRequest.call(this, req, res, next);
    }

    let result;
    let isThenable;
    try {
      result = handler.call(this, req, res, next);
      isThenable = typeof result?.then === 'function';
    } catch (err) {
      next(err);
      return;
    }

    if (isThenable) {
      // Promise.resolve() returns native promises as they are and normalises
      // other thenables, so `next` is called at most once from here, and always
      // asynchronously. The rejection value is deliberately passed unchanged.
      Promise.resolve(result).then(undefined, (err) => {
        next(err);
      });
    }
  };

  Layer.prototype[INSTALLED] = true;
}
