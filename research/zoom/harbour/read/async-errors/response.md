## Surface

This module makes Express 4 treat a rejected promise from any route handler or middleware like a synchronous throw, so the error reaches the app's error middleware instead of leaving the request hanging. It is a zero-dependency, in-repo equivalent of `express-async-errors`, and can be removed on an upgrade to Express 5, which does this natively.

**Exports** (ES module, named export only)

- `installAsyncErrorForwarding(): void`: takes no arguments and returns `undefined`. It patches Express's shared router Layer process-wide, so async rejections from request handlers are passed to `next(err)`. Callers must run it before registering any routes.

**Imports**

- Default import `Layer` from `express/lib/router/layer.js` (Express 4 internals, not a project file). The module replaces `Layer.prototype.handle_request(req, res, next)`, which Express calls to run a request handler. The handler function is held on the layer instance as `this.handle`.

There are no imports from elsewhere in the project.

**Outside effects**

- Replaces `Layer.prototype.handle_request` for every Express app and router in the process that shares this copy of Express.
- Sets `Layer.prototype[Symbol.for('lin609.asyncErrorForwarding')] = true` as the installed marker.
- Uses no files, environment variables, network or logging.

## Rules

- Importing the module changes nothing. The patch is applied only when `installAsyncErrorForwarding()` is called.
- Installation is idempotent. If the marker `Symbol.for('lin609.asyncErrorForwarding')` is already truthy on `Layer.prototype`, the call does nothing. The marker must use the global symbol registry with that exact key, so a second loaded copy of this module also recognises it.
- Handlers declaring more than 3 parameters are error handlers. For these, and for a `handle` that is not a function, delegate to Express's original `handle_request` with the same `this` and arguments, so Express's normal skipping behaviour is preserved.
- Only `handle_request` is patched. `handle_error` is left alone, so a rejection from an async 4-argument error handler is not forwarded.
- Request handlers are called with the Layer instance as `this`, matching Express.
- A synchronous throw is passed to `next(err)`, as in stock Express.
- Any returned value with a `then` function counts as a promise, not just native promises.
- The rejection value goes to `next` unchanged, with no wrapping, defaulting or logging. A rejection with a falsy value such as `undefined` therefore makes Express continue to the next handler rather than enter error handling.
- Fulfilment is ignored: a resolved promise never triggers `next`, and its value is discarded. Synchronous return values are also ignored.
- A rejection is forwarded even if the handler has already called `next` or sent a response. There is no guard for either case.
- `handle_request` itself returns `undefined` for request handlers and does not expose the handler's promise.