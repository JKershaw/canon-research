// SPDX-License-Identifier: AGPL-3.0-or-later
// Routes that change the session (sign-out and the sign-in starts) do their
// work on POST only. GET draws a "Continue" page whose button POSTs, so a link,
// an image tag or a prefetch can never sign anyone in or out by itself.

import { renderContinuePage } from './render-pages.js';
import { POST_ONLY_PATHS } from './components/post-only.js';
import { originNamesThisServer } from './public-origin.js';

/**
 * True when the browser's own headers say the request did not come from this
 * server's pages.
 *
 * Reads `req.headers` rather than `req.get`, so plain request objects work.
 *
 * @param {{ headers?: Record<string, string | undefined> }} req
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isCrossSiteRequest(req, env = process.env) {
  const headers = req.headers ?? {};

  // When the browser sends Sec-Fetch-Site it decides alone. `same-site` (a
  // sibling subdomain) and `none` (not started by a page) are refused too.
  const fetchSite = headers['sec-fetch-site'];
  if (fetchSite) return fetchSite !== 'same-origin';

  // Neither header: an older browser or a tool such as curl. Let through on
  // purpose. An empty Origin is present, so it is still checked below.
  const origin = headers.origin;
  if (origin === undefined) return false;

  return !originNamesThisServer(origin, req, env);
}

/**
 * The Continue page's form action: the registered path plus the request's query
 * string, unchanged. The path never comes from the request, so the form can
 * only post back to its own route.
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

/**
 * Registers `path` so that POST runs `handler` and GET only draws the Continue
 * page.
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
 * @returns {void}
 */
export function servePostOnly(router, path, handler, words) {
  if (!POST_ONLY_PATHS.includes(path)) {
    throw new Error(
      `servePostOnly: ${path} is not in POST_ONLY_PATHS (lib/components/post-only.js)`,
    );
  }

  const { title, subtitle, button, testid, unavailable } = words;

  const continuePage = (req) =>
    renderContinuePage({
      action: continueActionFor(path, req),
      title,
      subtitle,
      button,
      testid,
    });

  router.post(path, (req, res, next) => {
    if (isCrossSiteRequest(req)) {
      // Answer with the page rather than a bare error, so someone who meant it
      // can still press the button. The session is not touched, so the refusal
      // sets no cookie.
      res.set('Cache-Control', 'no-store');
      res.status(403);
      res.send(continuePage(req));
      return undefined;
    }

    // Returned so that Express sees a rejection from an async handler.
    return handler(req, res, next);
  });

  // No cross-site check here: bookmarks, old emails and redirects from anywhere
  // must still reach the Continue page.
  router.get(path, (req, res) => {
    // Set first, so it also covers the response `unavailable` sends.
    res.set('Cache-Control', 'no-store');
    if (unavailable?.(req, res)) return;
    res.send(continuePage(req));
  });
}
