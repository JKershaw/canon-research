```js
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
```

I haven't run this against your project. Two things to know:

- **`this` in handlers:** the definition says calling handlers with the Layer as `this` matches Express. As I recall, stock Express 4 calls `fn(req, res, next)` with no receiver, so `this` is `undefined` in strict-mode handlers. I followed the explicit rule and used the Layer, which only affects handlers that read `this`.
- **Express 5:** the import path `express/lib/router/layer.js` doesn't exist there, so the upgrade will fail at import rather than silently doing nothing. Remove this module and its call site as part of that upgrade.