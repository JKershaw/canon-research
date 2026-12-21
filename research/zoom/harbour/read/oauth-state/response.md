## Surface

This module owns the OAuth CSRF state (nonce, begin time and intent) shared by the Jira, Linear and GitHub sign-ins. It is an ES module with named exports only, all synchronous.

**Outside itself**

- It reads and writes three fields on the session object passed in (`req.session`):
  - `oauthState`: the nonce, a string.
  - `oauthStateAt`: the begin time, in epoch milliseconds.
  - `oauthIntent`: an object saying what the round trip is for, shaped `{ mode, provider, ... }`.
- It uses Node's built-in `crypto` and the system clock. It imports nothing from the project and uses no files, environment variables or requests.

**Exports**

- `OAUTH_STATE_MAX_AGE_MS`: the number `1800000` (30 minutes), how long a begun round trip stays valid.
- `newOAuthNonce() → string`: returns a fresh random UUID. It is for callers that must build the authorize URL before touching the session.
- `beginOAuthState(session, intent, { nonce, now } = {}) → string`: stores the nonce, begin time and intent, and returns the nonce to send as `state`. `nonce` defaults to a new one and `now` to the current time.
- `takeOAuthState(session, state, { now, keepIntent, provider } = {}) → { ok, intent, nonce, at }`: checks and consumes the state.
  - `state` is the callback's untrusted query value, of any type.
  - `now` defaults to the current time and `keepIntent` to `false`. `provider` is an optional string naming the callback's own provider.
  - A pass returns `ok: true`, the intent object, the nonce and its original begin time.
  - A failure returns exactly `{ ok: false, intent: null, nonce: null, at: null }`.
- `rearmOAuthState(session, taken) → undefined`: puts a taken nonce back, given a passing `takeOAuthState` result.
- `currentOAuthIntent(session) → object | null`: returns the stored intent without checking or consuming anything. It is only for "Try again" links and log flags, never for deciding whether a callback is genuine.
- `clearOAuthState(session) → undefined`: removes all three fields. It is safe to call repeatedly.
- `ownErrorText(table, code, fallback) → string`: looks up a message by an untrusted request value, returning `fallback` on a miss.
- `seedOAuthState(session, nonce, { at, intent } = {}) → session`: test helper that puts a session mid-round-trip and returns that same session. `at` defaults to the current time.

## Rules

**Checking and consuming**

- `takeOAuthState` removes the nonce and begin time from the session on every call, pass or fail. There is no non-consuming check.
- It also removes the intent, pass or fail, unless `keepIntent` is true, in which case the intent stays in the session either way. This exists for GitHub, whose "Try again" link reads the intent after a failed callback.
- The check passes only if both the stored nonce and `state` are non-empty strings and match exactly, compared in constant time. Any other type of `state`, such as an array, fails without throwing, as does a value of a different length.
- The begin time must be a finite number. A nonce with a missing or invalid begin time counts as expired.
- An age of exactly 30 minutes still passes; anything older fails. A begin time in the future is not rejected.
- The failure result is the same whatever the cause, with no reason given.

**Intent returned on a pass**

- If the intent and the `provider` option both name a provider and the two differ, the check still passes but `intent` is returned as `{}`. The callback then falls back to its default mode instead of using another flow's target.
- An intent that names no provider is returned as is, and so is any intent when the `provider` option is not given.
- A missing or non-object intent is returned as `{}` on a pass, never `null`. `null` means the check failed.

**Re-arming**

- `rearmOAuthState` restores the original begin time and never refreshes it, so the 30 minutes always count from the first begin.
- It does not touch the intent.
- If `taken` is missing or its `ok` is not truthy, it throws an `Error` with the message `rearmOAuthState: only a passing take can be re-armed` and leaves the session unchanged.

**Other functions**

- `beginOAuthState` replaces any earlier round trip in the session, so only one can be in flight at a time.
- `currentOAuthIntent` returns `null` when there is no intent, and also when the session itself is null or undefined.
- `ownErrorText` matches only string codes that are the table's own properties, so a code such as `constructor` gets the fallback.
- `seedOAuthState` leaves any existing intent alone when `intent` is not supplied.

**Contract with the rest of the project**

- All reads and writes of the three session fields in `routes/` and `lib/` must go through this module. `tests/unit/lin-4691-oauth-state-census.test.js` enforces this.
- That test also requires `rearmOAuthState` to have exactly one caller: GitHub first-time connect, which sends the person to the App install page and returns through the same callback with the same nonce. It must re-arm only after `provider.beginInstall` has returned, so that a throw there leaves no live nonce.
- Callbacks must call `takeOAuthState` before showing anything the provider sent, including `?error=`. A failed check gets the "Session Expired" page, never provider text. This module does not render that page.
- The intent is kept server-side and never encoded into `state`.
- The file starts with the licence line `// SPDX-License-Identifier: AGPL-3.0-or-later`.