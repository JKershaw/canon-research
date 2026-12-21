```js
// lib/post-only-routes.js
//
// Routes that change the session (sign-out and the sign-in starts) do their
// work on POST only. A GET, from an old link, a bookmark, a prefetch or an
// <img> on another site, changes nothing: it draws a "Continue" page whose
// button sends the POST.
//
// POSTs that the browser reports as coming from another site are refused, so
// another site can't sign a visitor out or start a sign-in on their behalf.

import { renderContinuePage } from './render-pages.js';
import { POST_ONLY_PATHS } from './components/post-only.js';
import { originNamesThisServer } from './public-origin.js';

// 'none' means the user started the request themselves (address bar, bookmark),
// so no other site was involved. 'same-site' is deliberately absent: a sibling
// subdomain, or another port on the same host, is not this server.
const OWN_FETCH_SITES = new Set(['same-origin', 'none']);

/**
 * True when the browser's own headers say the request did not come from this
 * server's pages.
 *
 * Sec-Fetch-Site decides whenever it is present. It has to come before Origin,
 * because a page with a `no-referrer` policy sends `Origin: null` even when
 * posting to its own server. Browsers omit Sec-Fetch-Site if they are old or
 * the connection is plain HTTP, and then Origin decides.
 *
 * With neither header there is no browser report to act on (curl, tests,
 * server-to-server calls), so the answer is false.
 *
 * @param {{ headers?: Record<string, string | undefined> }} req
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isCrossSiteRequest(req, env = process.env) {
  const headers = req.headers ?? {};

  const fetchSite = headers['sec-fetch-site'];
  if (fetchSite) return !OWN_FETCH_SITES.has(fetchSite);

  const origin = headers.origin;
  if (origin) return !originNamesThisServer(origin, req, env);

  return false;
}

/**
 * The Continue page's form action: `path` plus the query string the GET came
 * with, so that parameters such as a return address survive the extra step.
 *
 * Only the query is taken from the request, so the form always posts to `path`.
 * The result is not HTML-escaped.
 *
 * @param {string} path
 * @param {{ originalUrl?: string }} req
 * @returns {string}
 */
export function continueActionFor(path, req) {
  const url = req.originalUrl ?? '';
  const queryStart = url.indexOf('?');
  return queryStart === -1 ? path : path + url.slice(queryStart);
}

function refuseCrossSite(req, res, next) {
  if (!isCrossSiteRequest(req)) {
    next();
    return;
  }
  res
    .status(403)
    .set('Cache-Control', 'no-store')
    .type('text/plain')
    .send('This request came from another site, so it was refused. Go to this site directly and try again.');
}

/**
 * Registers `path` on `router`: POST runs `handler`, GET draws the Continue page.
 *
 * @param {import('express').Router} router
 * @param {string} path one of POST_ONLY_PATHS
 * @param {import('express').RequestHandler} handler does the session-changing work
 * @param {{
 *   title: string,
 *   subtitle: string,
 *   button: string,
 *   testid: string,
 *   unavailable?: (req: import('express').Request, res: import('express').Response) => boolean,
 * }} words the Continue page's words. `unavailable` is for a sign-in method this
 *   server has not configured: it either sends the response itself and returns
 *   true, or sends nothing and returns false. It must not write the session.
 * @returns {undefined}
 */
export function servePostOnly(router, path, handler, words) {
  // The pages choose between a link and a POST form using the same list. A path
  // missing from it would be drawn as a link, so fail at startup instead.
  if (!POST_ONLY_PATHS.includes(path)) {
    throw new Error(`servePostOnly: ${path} is not in POST_ONLY_PATHS (lib/components/post-only.js)`);
  }

  const { title, subtitle, button, testid, unavailable } = words;

  // The handler is registered directly, so Express treats its errors and any
  // promise it returns as it would on any other route.
  router.post(path, refuseCrossSite, handler);

  router.get(path, (req, res) => {
    // Set first so that it also covers a response sent by `unavailable`.
    res.set('Cache-Control', 'no-store');

    // Don't offer a button that can only lead to an error.
    if (unavailable?.(req, res)) return;

    res.send(
      renderContinuePage({
        action: continueActionFor(path, req),
        title,
        subtitle,
        button,
        testid,
      }),
    );
  });
}
```

I haven't run this or checked it against the rest of your project. These are the choices I made where the definition was open:

- **Same-site requests are refused.** A POST from a sibling subdomain gets a 403, because it didn't come from this server's pages. If you have a legitimate form on another subdomain, it will be blocked.
- **`Origin: null` is refused only when `Sec-Fetch-Site` is missing.** If your pages use a `no-referrer` policy and are served over plain HTTP (other than localhost), their own POSTs would be refused. `Referrer-Policy: same-origin` avoids that.
- **Requests with neither header are allowed.** This lets curl, tests and server-to-server calls through.
- **An unlisted path throws at startup.** `servePostOnly` raises an error if `path` isn't in `POST_ONLY_PATHS`.

**Check the escaping:** `continueActionFor` returns the query string unescaped, and that text comes from the visitor's URL. `renderContinuePage` must escape `action` for use in an HTML attribute.