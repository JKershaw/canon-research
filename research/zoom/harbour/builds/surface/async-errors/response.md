```js
// lib/async-errors.js
//
// Express 4 ignores the return value of request handlers, so a rejected promise
// from an async handler never reaches the error middleware and the request
// hangs. This patches the shared router Layer so rejections go to `next(err)`,
// just like synchronous throws.
//
// Express 5 does this natively: delete this module when upgrading.

import Layer from 'express/lib/router/layer.js';

// Symbol.for() keeps the marker shared even if this module is loaded twice
// (e.g. through different URLs or a test runner's module registry).
const INSTALLED = Symbol.for('lin609.asyncErrorForwarding');

/**
 * Forward async rejections from request handlers to Express's error middleware.
 *
 * Applies to every app and router in the process that shares this copy of
 * Express. Call it before registering any routes. Repeat calls are no-ops.
 *
 * Error-handling middleware (four arguments) and `app.param()` callbacks do not
 * run through `handle_request`, so their rejections are not covered.
 *
 * @returns {void}
 */
export function installAsyncErrorForwarding() {
  if (Layer.prototype[INSTALLED]) return;

  // Mirrors Express 4's own implementation, except that it inspects the
  // handler's return value. Wrapping the original is not an option because it
  // discards that value.
  Layer.prototype.handle_request = function handle(req, res, next) {
    const fn = this.handle;

    // Four or more parameters means error middleware: skip it, as Express does.
    if (fn.length > 3) {
      next();
      return;
    }

    try {
      const result = fn(req, res, next);

      // Duck-typed so that non-native promises are handled too.
      if (typeof result?.then === 'function') {
        result.then(undefined, (err) => {
          // A falsy reason would make next() carry on as if nothing had failed.
          next(err || new Error('Request handler rejected without a reason'));
        });
      }
    } catch (err) {
      next(err);
    }
  };

  Layer.prototype[INSTALLED] = true;
}
```

I haven't run this against your project. Some behaviours to know about:

- **Not covered:** rejections from async error middleware (`(err, req, res, next)`) and `app.param()` callbacks. Express runs those outside `handle_request`, the only method the definition says to replace.
- **Falsy rejections:** `Promise.reject()` with no reason is forwarded as a generic `Error`. Otherwise `next(undefined)` would move on to the next handler as if nothing had failed.
- **Thenables:** any returned object with a `then` method is treated as a promise. If a handler returns a lazy query builder, such as a Knex query, this will execute it.
- **Rejecting after `next()` or a response:** the error is still forwarded, so error middleware should check `res.headersSent` before writing a response.