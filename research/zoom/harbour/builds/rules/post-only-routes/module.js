// SPDX-License-Identifier: AGPL-3.0-or-later
// lib/post-only-routes.js
//
// Routes that change the session (sign-out and the sign-in starts) do their
// work on POST only. GET draws a "Continue" page whose button POSTs, so a link,
// prefetch or image tag can't sign anyone in or out. POSTs that the browser
// reports as coming from another site get the same page instead of the work.

import { renderContinuePage } from './render-pages.js';
import { POST_ONLY_PATHS } from './components/post-only.js';
import { originNamesThisServer } from './public-origin.js';

/**
 * True when the browser's own headers say the request did not come from one of
 * this server's pages.
 *
 * Reads `req.headers` rather than `req.get` so that plain objects work too.
 *
 * @param {{ headers?: Record<string, string | undefined> }} req
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isCrossSiteRequest(req, env = process.env) {
  const headers = req.headers ?? {};

  // When present, Sec-Fetch-Site decides alone. `same-site` (a sibling
  // subdomain) and `none` (not started by a page) are refused as well.
  const fetchSite = headers['sec-fetch-site'];
  if (fetchSite) return fetchSite !== 'same-origin';

  // Neither header: an older browser or a tool such as curl. Let through on
  // purpose. An empty Origin is still present, so it must be checked below.
  const origin = headers.origin;
  if (origin === undefined || origin === null) return false;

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
 * @param {string} path One of POST_ONLY_PATHS.
 * @param {import('express').RequestHandler} handler Does the session-changing work.
 * @param {{
 *   title: string,
 *   subtitle: string,
 *   button: string,
 *   testid: string,
 *   unavailable?: (req: import('express').Request, res: import('express').Response) => boolean,
 * }} words The Continue page's words. `unavailable` is for a sign-in method
 *   this server has not configured: it either sends the response itself and
 *   returns true, or sends nothing and returns false. It must not write the
 *   session.
 * @returns {undefined}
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
      // Answer with the page, not a bare error, so that someone who meant it
      // can still press the button. The session is left untouched.
      res.set('Cache-Control', 'no-store');
      res.status(403).send(continuePage(req));
      return undefined;
    }

    // Returned so that Express 5 sees a rejection from an async handler.
    return handler(req, res, next);
  });

  // No cross-site check here: bookmarks, old emails and redirects from anywhere
  // must still reach the Continue page.
  router.get(path, (req, res) => {
    // Set first so that it also covers a response sent by `unavailable`.
    res.set('Cache-Control', 'no-store');
    if (unavailable?.(req, res)) return;
    res.send(continuePage(req));
  });
}
