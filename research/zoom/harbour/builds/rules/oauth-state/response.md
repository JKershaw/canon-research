```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * OAuth CSRF state shared by the Jira, Linear and GitHub sign-ins.
 *
 * This module is the only place in routes/ and lib/ that may touch these
 * session fields (enforced by tests/unit/lin-4691-oauth-state-census.test.js):
 *
 *   oauthState    the nonce, a string
 *   oauthStateAt  when the round trip began, epoch milliseconds
 *   oauthIntent   what the round trip is for: { mode, provider, ... }
 *
 * Callbacks must call takeOAuthState before showing anything the provider sent,
 * including `?error=`. The intent stays server-side and is never encoded into
 * the `state` parameter.
 */

import { randomUUID, timingSafeEqual } from 'node:crypto';

/** How long a begun round trip stays valid: 30 minutes. */
export const OAUTH_STATE_MAX_AGE_MS = 1_800_000;

const isNonEmptyString = (value) => typeof value === 'string' && value !== '';

const isPlainIntent = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exact, constant-time string match. Only the length can leak through timing. */
function noncesMatch(stored, received) {
  if (!isNonEmptyString(stored) || !isNonEmptyString(received)) return false;
  // UTF-16 keeps every JS string distinct; UTF-8 would merge lone surrogates.
  const a = Buffer.from(stored, 'utf16le');
  const b = Buffer.from(received, 'utf16le');
  // timingSafeEqual throws on unequal lengths.
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A begin time in the future is accepted; a missing or invalid one is not. */
function isFresh(at, now) {
  return Number.isFinite(at) && Number.isFinite(now) && now - at <= OAUTH_STATE_MAX_AGE_MS;
}

/** The stored intent, or {} if it is unusable or belongs to another provider. */
function intentForCallback(intent, provider) {
  if (!isPlainIntent(intent)) return {};
  const bothNamed = isNonEmptyString(intent.provider) && isNonEmptyString(provider);
  return bothNamed && intent.provider !== provider ? {} : intent;
}

/**
 * A fresh nonce, for callers that must build the authorize URL before touching
 * the session.
 */
export function newOAuthNonce() {
  return randomUUID();
}

/**
 * Begin a round trip, replacing any earlier one in this session.
 * Returns the nonce to send as `state`.
 */
export function beginOAuthState(
  session,
  intent,
  { nonce = newOAuthNonce(), now = Date.now() } = {},
) {
  session.oauthState = nonce;
  session.oauthStateAt = now;
  session.oauthIntent = intent;
  return nonce;
}

/**
 * Check and consume the state. The nonce and begin time are removed on every
 * call, pass or fail. The intent is removed too unless `keepIntent` is true,
 * which GitHub uses so its "Try again" link still works after a failure.
 *
 * `state` is the callback's untrusted query value and may be of any type.
 *
 * On a pass, `intent` is always an object: {} means "use the default mode".
 * A failure is the same whatever the cause, and gives no reason.
 */
export function takeOAuthState(
  session,
  state,
  { now = Date.now(), keepIntent = false, provider } = {},
) {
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
  return { ok: true, intent: intentForCallback(intent, provider), nonce, at };
}

/**
 * Put a taken nonce back with its original begin time, so the 30 minutes still
 * count from the first begin. Does not touch the intent.
 *
 * The only permitted caller is GitHub first-time connect, whose App install
 * page returns through the same callback with the same nonce. Call it only after
 * `provider.beginInstall` has returned, so a throw there leaves no live nonce.
 */
export function rearmOAuthState(session, taken) {
  if (!taken?.ok) {
    throw new Error('rearmOAuthState: only a passing take can be re-armed');
  }
  session.oauthState = taken.nonce;
  session.oauthStateAt = taken.at;
}

/**
 * The stored intent, unchecked and unconsumed. Only for "Try again" links and
 * log flags, never for deciding whether a callback is genuine.
 */
export function currentOAuthIntent(session) {
  const intent = session?.oauthIntent;
  return isPlainIntent(intent) ? intent : null;
}

/** Remove all three fields. Safe to call repeatedly. */
export function clearOAuthState(session) {
  if (!session) return;
  delete session.oauthState;
  delete session.oauthStateAt;
  delete session.oauthIntent;
}

/**
 * Look up a message by an untrusted request value. Only the table's own
 * properties match, so a code such as `constructor` gets the fallback.
 */
export function ownErrorText(table, code, fallback) {
  return typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : fallback;
}

/**
 * Test helper: put a session mid-round-trip and return that same session.
 * An existing intent is left alone when `intent` is not supplied.
 */
export function seedOAuthState(session, nonce, { at = Date.now(), intent } = {}) {
  session.oauthState = nonce;
  session.oauthStateAt = at;
  if (intent !== undefined) session.oauthIntent = intent;
  return session;
}
```

I haven't run this or tested it against the census test. Where the definition left something open, I chose the following:

- **Missing session:** `takeOAuthState` returns the standard failure and `clearOAuthState` does nothing, so a callback with no session gets the "Session Expired" page rather than a crash.
- **Array intents:** these count as non-objects, so `takeOAuthState` returns `{}` on a pass and `currentOAuthIntent` returns `null`.
- **Invalid `now`:** a `now` that isn't a finite number fails the check.