## Surface

Serves session-changing routes (sign-out and the sign-in starts) so that POST does the work, while GET only draws a "Continue" page with a button that POSTs. It also refuses POSTs that the browser reports as coming from another site.

**Exports** (all named, ES module)

- `isCrossSiteRequest(req, env = process.env) → boolean`: true when the browser's own headers say the request did not come from this server's pages. `req` needs only an optional `headers` object with lower-case keys, and may be a plain object.
- `continueActionFor(path, req) → string`: the Continue page's form action, made of `path` plus the query string of `req.originalUrl`.
- `servePostOnly(router, path, handler, words) → undefined`: registers a POST and a GET route for `path` on an Express router.
  - `path`: string, one of `POST_ONLY_PATHS`.
  - `handler`: Express handler `(req, res, next)` that does the session-changing work.
  - `words`: `{ title: string, subtitle: string, button: string, testid: string, unavailable?: (req, res) => boolean }`. The four strings are the Continue page's words. `unavailable` is for a sign-in method this server has not configured: it sends the response itself (the same 503 the POST would give) and returns true, or returns false having sent nothing. It must not write the session.

**Imports from the project**

- `renderContinuePage` from `./render-pages.js`: called with one object, `{ action, title, subtitle, button, testid }`. Its return value is sent as the response body.
- `POST_ONLY_PATHS` from `./components/post-only.js`: a list of path strings (used with `.includes`), shared with the pages that draw controls for these routes.
- `originNamesThisServer` from `./public-origin.js`: called as `originNamesThisServer(origin, req, env)`. It returns true when the origin matches either the Host the request came in on or the configured `PUBLIC_ORIGIN`. The string `null` does not match.

**Outside itself**

- Reads the request headers `sec-fetch-site` and `origin`, and `req.originalUrl`.
- Passes the environment (`process.env` by default) to `originNamesThisServer`, and reads no variable directly.
- Sets the `Cache-Control` response header. Never touches the session itself.

## Rules

**Cross-site check**

- A non-empty `Sec-Fetch-Site` decides alone, and `Origin` is then ignored. Only the exact value `same-origin` passes. `same-site`, `none` and `cross-site` all count as cross-site.
- When `Sec-Fetch-Site` is missing or empty, `Origin` decides: the request is cross-site unless `originNamesThisServer` accepts it. An `Origin` that is present but empty is still checked this way, not treated as missing.
- A request with neither header is not cross-site, so older browsers and curl get through. This is intended.
- A request object with no `headers` is treated as having neither header.
- Read headers from `req.headers`, not `req.get`, because route tests pass plain request objects.

**Form action**

- The path part is always the registered `path`, never the one in the request, so the form can only post back to its own route.
- The query string is everything from the first `?` in `req.originalUrl`, copied unchanged with the `?`. With no `?`, or no `originalUrl`, the action is just `path`.

**Registration**

- If `path` is not in `POST_ONLY_PATHS`, throw an `Error` before registering anything, with the message `servePostOnly: <path> is not in POST_ONLY_PATHS (lib/components/post-only.js)`, where `<path>` is the path given.

**POST**

- If the request is not cross-site, hand over to `handler(req, res, next)` and add nothing to the response, including no `Cache-Control`.
- If it is cross-site, do not call `handler`. Answer status 403 with `Cache-Control: no-store` and the Continue page as the body, not a bare error or a redirect, so someone who meant it can still press the button.
- The refusal must leave the session untouched, so that no new session or `Set-Cookie` results.
- `unavailable` is not consulted on POST, even for a refused one. Reporting the 503 there is the handler's job.

**GET**

- Set `Cache-Control: no-store` before anything else, so it also covers the response sent by `unavailable`.
- If `unavailable` is given and returns a truthy value, send nothing more. Otherwise send the Continue page with the default 200 status.
- GET never runs `handler`, never writes the session, and does not apply the cross-site check. Links from anywhere, such as bookmarks, old emails and redirects, must still reach the Continue page.
- Do not pass `unavailable` on to `renderContinuePage`.