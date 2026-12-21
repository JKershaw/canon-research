```js
// lib/oauth-state.js
//
// The OAuth CSRF state shared by the Jira, Linear and GitHub sign-ins.
//
// One round trip is in flight per session, held in three session fields:
//   oauthState    the nonce sent to the provider as `state`
//   oauthStateAt  when the round trip began, in epoch milliseconds
//   oauthIntent   what the round trip is for: { mode, provider, ... }

import { randomUUID, timingSafeEqual } from 'node:crypto';

/** How long a begun round trip stays valid: 30 minutes. */
export const OAUTH_STATE_MAX_AGE_MS = 30 * 60 * 1000;

function isPlainIntent(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonce(value) {
  return typeof value === 'string' && value.length > 0;
}

function sameNonce(a, b) {
  // `state` may arrive as an array or object (?state[]=x), so never coerce it.
  if (!isNonce(a) || !isNonce(b)) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  // timingSafeEqual throws on unequal lengths. The nonce's length isn't secret.
  return left.length === right.length && timingSafeEqual(left, right);
}

function failure() {
  return { ok: false, intent: null, nonce: null, at: null };
}

/**
 * A fresh random nonce, for callers that must build the authorize URL before
 * touching the session. Pass it to beginOAuthState afterwards.
 */
export function newOAuthNonce() {
  return randomUUID();
}

/**
 * Starts a round trip, replacing any already in flight, and returns the nonce
 * to send as `state`.
 */
export function beginOAuthState(
  session,
  intent,
  { nonce = newOAuthNonce(), now = Date.now() } = {},
) {
  // Fail here, at the caller's mistake, rather than later in the callback.
  if (!isPlainIntent(intent)) {
    throw new TypeError('beginOAuthState: intent must be an object');
  }
  if (!isNonce(nonce)) {
    throw new TypeError('beginOAuthState: nonce must be a non-empty string');
  }
  session.oauthState = nonce;
  session.oauthStateAt = now;
  session.oauthIntent = intent;
  return nonce;
}

/**
 * Checks a callback's `state` and consumes the stored one.
 *
 * A `state` that doesn't match leaves the session alone: otherwise any forged
 * or stale callback could cancel a genuine sign-in still in flight. Once the
 * nonce matches it is spent, even if the callback is then refused for being
 * too old or for arriving at the wrong provider.
 *
 * `keepIntent` leaves oauthIntent on the session when the nonce is consumed.
 */
export function takeOAuthState(
  session,
  state,
  { now = Date.now(), keepIntent = false, provider } = {},
) {
  const nonce = session?.oauthState;
  if (!sameNonce(state, nonce)) return failure();

  const at = session.oauthStateAt;
  const intent = currentOAuthIntent(session);

  delete session.oauthState;
  delete session.oauthStateAt;
  if (!keepIntent) delete session.oauthIntent;

  // Written so that a missing or malformed time fails, as does a future one.
  const age = Number.isFinite(at) ? now - at : NaN;
  const fresh = age >= 0 && age <= OAUTH_STATE_MAX_AGE_MS;
  if (!fresh || intent === null) return failure();

  // A nonce issued for one provider must not be accepted by another's callback.
  if (provider !== undefined && intent.provider !== provider) return failure();

  return { ok: true, intent, nonce, at };
}

/**
 * Puts a taken nonce back so the same `state` can be used again. Keeps the
 * original begin time, so re-arming never extends the round trip's life.
 * Does nothing if `taken` is not a passing result.
 */
export function rearmOAuthState(session, taken) {
  if (taken?.ok !== true) return;
  session.oauthState = taken.nonce;
  session.oauthStateAt = taken.at;
  session.oauthIntent = taken.intent;
}

/**
 * The stored intent, unchecked and not consumed. Only for "Try again" links
 * and log flags: it says nothing about whether a callback is genuine.
 */
export function currentOAuthIntent(session) {
  const intent = session?.oauthIntent;
  return isPlainIntent(intent) ? intent : null;
}

/** Removes every trace of a round trip. Safe to call repeatedly. */
export function clearOAuthState(session) {
  if (!session) return;
  delete session.oauthState;
  delete session.oauthStateAt;
  delete session.oauthIntent;
}

/**
 * Looks up a message by an untrusted request value. Only the table's own
 * string entries count, so codes such as "constructor" or "__proto__" get the
 * fallback instead of something inherited from Object.prototype.
 */
export function ownErrorText(table, code, fallback) {
  if (!table || typeof code !== 'string' || !Object.hasOwn(table, code)) {
    return fallback;
  }
  const text = table[code];
  return typeof text === 'string' ? text : fallback;
}

/**
 * Test helper: puts a session mid-round-trip and returns that same session.
 * Values are stored unvalidated so tests can also set up broken states.
 */
export function seedOAuthState(
  session,
  nonce,
  { at = Date.now(), intent = {} } = {},
) {
  session.oauthState = nonce;
  session.oauthStateAt = at;
  session.oauthIntent = intent;
  return session;
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Mismatched `state`:** this fails without touching the session, so a forged or stale callback can't cancel a real sign-in. Once the nonce matches, it is consumed even if the callback is then refused for age or provider.
- **"Try again" links:** a matched callback that is refused also drops the intent, unless `keepIntent` is set. Either set it or call `currentOAuthIntent` before `takeOAuthState`.
- **Age limit:** exactly 30 minutes still passes. A missing, malformed or future begin time fails.
- **Missing intent:** `takeOAuthState` fails if the session has no intent object, so a pass always returns one. For the same reason, `seedOAuthState` defaults `intent` to `{}`; tests that pass `provider` need to seed a matching intent.
- **Re-arming:** `rearmOAuthState` restores the intent as well as the nonce and original begin time. It ignores a failed result.
- **Bad arguments:** `beginOAuthState` throws a `TypeError` if the intent isn't an object or the nonce isn't a non-empty string.