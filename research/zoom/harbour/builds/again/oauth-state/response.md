```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * OAuth CSRF state shared by the Jira, Linear and GitHub sign-ins.
 *
 * This module owns three session fields, and nothing else in routes/ or lib/
 * may touch them (tests/unit/lin-4691-oauth-state-census.test.js enforces it):
 *
 *   oauthState    the nonce sent to the provider as `state`
 *   oauthStateAt  when the round trip began, in epoch milliseconds
 *   oauthIntent   what the round trip is for: { mode, provider, ... }
 *
 * Callbacks must call takeOAuthState before showing anything the provider sent,
 * including `?error=`. The intent stays server-side and is never encoded into
 * `state`.
 */

import { randomUUID, timingSafeEqual } from 'node:crypto';

/** How long a begun round trip stays valid: 30 minutes. */
export const OAUTH_STATE_MAX_AGE_MS = 1_800_000;

function isNonEmptyString(value) {
  return typeof value === 'string' && value !== '';
}

function isPlainIntent(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Exact, constant-time match of two non-empty strings; false for anything else. */
function noncesMatch(stored, received) {
  if (!isNonEmptyString(stored) || !isNonEmptyString(received)) return false;
  // UTF-16 is lossless for JS strings. UTF-8 would turn every lone surrogate
  // into the same replacement character, letting different strings match.
  const a = Buffer.from(stored, 'utf16le');
  const b = Buffer.from(received, 'utf16le');
  // timingSafeEqual throws on unequal lengths. The nonce length is not secret.
  return a.length === b.length && timingSafeEqual(a, b);
}

function isFresh(at, now) {
  // Written as `<=` so that an unusable `now` (NaN) fails rather than passes.
  return Number.isFinite(at) && now - at <= OAUTH_STATE_MAX_AGE_MS;
}

/** The intent a passing callback may act on; always an object. */
function usableIntent(intent, provider) {
  if (!isPlainIntent(intent)) return {};
  // Another flow's intent: drop it so the callback uses its default mode
  // instead of that flow's target.
  if (provider && intent.provider && intent.provider !== provider) return {};
  return intent;
}

/**
 * A fresh random nonce, for callers that must build the authorize URL before
 * touching the session.
 *
 * @returns {string}
 */
export function newOAuthNonce() {
  return randomUUID();
}

/**
 * Begin a round trip, replacing any earlier one in this session.
 *
 * @param {object} session
 * @param {object} intent
 * @param {{ nonce?: string, now?: number }} [options]
 * @returns {string} the nonce to send as `state`
 */
export function beginOAuthState(session, intent, { nonce = newOAuthNonce(), now = Date.now() } = {}) {
  session.oauthState = nonce;
  session.oauthStateAt = now;
  session.oauthIntent = intent;
  return nonce;
}

/**
 * Check and consume the state. The nonce and begin time are removed on every
 * call, pass or fail, so a nonce can be tried only once. The intent is removed
 * too unless `keepIntent` is true (GitHub's "Try again" link reads it after a
 * failed callback).
 *
 * Every failure looks the same and carries no reason. On a pass `intent` is
 * always an object, so a null intent means the check failed.
 *
 * @param {object} session
 * @param {unknown} state the callback's untrusted query value
 * @param {{ now?: number, keepIntent?: boolean, provider?: string }} [options]
 * @returns {{ ok: boolean, intent: object | null, nonce: string | null, at: number | null }}
 */
export function takeOAuthState(session, state, { now = Date.now(), keepIntent = false, provider } = {}) {
  const nonce = session?.oauthState;
  const at = session?.oauthStateAt;
  const intent = session?.oauthIntent;

  // Consume before checking, so no outcome can leave a live nonce behind.
  if (session) {
    delete session.oauthState;
    delete session.oauthStateAt;
    if (!keepIntent) delete session.oauthIntent;
  }

  if (!noncesMatch(nonce, state) || !isFresh(at, now)) {
    return { ok: false, intent: null, nonce: null, at: null };
  }
  return { ok: true, intent: usableIntent(intent, provider), nonce, at };
}

/**
 * Put a taken nonce back with its original begin time, so the 30 minutes still
 * count from the first begin. Does not touch the intent.
 *
 * The only permitted caller is GitHub first-time connect, whose App install
 * page returns through the same callback with the same nonce. Call it only
 * after `provider.beginInstall` has returned, so a throw there leaves no live
 * nonce.
 *
 * @param {object} session
 * @param {{ ok: boolean, nonce: string, at: number }} taken a passing takeOAuthState result
 * @returns {void}
 */
export function rearmOAuthState(session, taken) {
  if (!taken?.ok) {
    throw new Error('rearmOAuthState: only a passing take can be re-armed');
  }
  session.oauthState = taken.nonce;
  session.oauthStateAt = taken.at;
}

/**
 * The stored intent, with nothing checked or consumed. Only for "Try again"
 * links and log flags, never for deciding whether a callback is genuine.
 *
 * @param {object | null | undefined} session
 * @returns {object | null}
 */
export function currentOAuthIntent(session) {
  const intent = session?.oauthIntent;
  return isPlainIntent(intent) ? intent : null;
}

/**
 * Remove all three fields. Safe to call repeatedly.
 *
 * @param {object | null | undefined} session
 * @returns {void}
 */
export function clearOAuthState(session) {
  if (!session) return;
  delete session.oauthState;
  delete session.oauthStateAt;
  delete session.oauthIntent;
}

/**
 * Look up a message by an untrusted request value. Only string codes that are
 * the table's own properties match, so `constructor` and the like get the
 * fallback.
 *
 * @param {Record<string, string>} table
 * @param {unknown} code
 * @param {string} fallback
 * @returns {string}
 */
export function ownErrorText(table, code, fallback) {
  return typeof code === 'string' && table && Object.hasOwn(table, code) ? table[code] : fallback;
}

/**
 * Test helper: put a session mid-round-trip. An existing intent is left alone
 * when `intent` is not supplied.
 *
 * @param {object} session
 * @param {string} nonce
 * @param {{ at?: number, intent?: object }} [options]
 * @returns {object} the same session
 */
export function seedOAuthState(session, nonce, { at = Date.now(), intent } = {}) {
  session.oauthState = nonce;
  session.oauthStateAt = at;
  if (intent !== undefined) session.oauthIntent = intent;
  return session;
}
```

I haven't run this or checked it against the census test. Where the definition was open, I chose the following:

- **Missing session:** `takeOAuthState` returns the standard failure and `clearOAuthState` does nothing, rather than throwing.
- **Array intents:** these count as non-objects, so a passing take returns `{}` and `currentOAuthIntent` returns `null`.
- **Invalid `now`:** a value such as `NaN` fails the age check instead of passing it.