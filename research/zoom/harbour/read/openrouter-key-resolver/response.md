## Surface

This module resolves which OpenRouter API key to use on behalf of an account, reading only from the durable per-user preferences store. One export serves proxy tokens with a known creator. The other serves unattended callers (scheduler, wake, observer-pass) that have no live session, and requires explicit consent.

### Exports

**`async getWorkspaceOpenRouterKey(userPreferencesStore, creatorId)` → `Promise<string|null>`**
- Returns the token creator's own stored OpenRouter key, or `null`.
- `creatorId` is the creator's account ID.

**`async getUnattendedOpenRouterKey(deps, { dispatchedBy = null, urlKey = null } = {})` → `Promise<string|null>`**
- Returns a stored key belonging to a consenting owner, identified either directly (`dispatchedBy`, an account ID) or through a workspace (`urlKey`), or `null`.
- `deps` is an object with:
  - `userPreferencesStore`: required.
  - `accountStore`: required.
  - `sessionsCollection`: needed only for the `urlKey` path.
  - `accountWorkspaceStore`: needed only for the `urlKey` path.
  - `now`: optional function returning epoch milliseconds, default `Date.now`.

### Methods used on injected objects

All are awaited.
- `userPreferencesStore.getOpenRouterApiKey(accountId)`: the key, or a falsy value.
- `userPreferencesStore.getOpenRouterConsent(accountId)`: the consent timestamp, or a falsy value.
- `accountStore.resolveCanonicalAccountId(accountId)`: the surviving account ID after merges. It may return a falsy value, and throws on a merge cycle or maximum-depth overflow.
- `accountWorkspaceStore.listAccountsForWorkspace(workspaceId)`: an array of account ID strings.

### Project imports

- `./credential-invariant-sweep.js`: `resolveWorkspaceIdMapFromSessions(sessions, at)`. Synchronous. Takes session rows and an epoch-millisecond time, ignores expired rows, and returns a `Map` keyed by workspace ID. This module passes the map's values to the lookup below.
- `./workspace-lookup.js`: `findWorkspaceByUrlKey(workspaces, urlKey)`. Synchronous. Takes an array of workspace objects and returns the match or a nullish value. This module reads the match's `id` as the workspace ID.
- `./session-codec.js`: `readSessionRows(sessionsCollection, { now: at })`. Async. Returns the session rows, with `now` given as an epoch-millisecond number.

### External effects

- Reads the sessions collection and the injected stores. Writes nothing to them.
- Reads no environment variables.
- Logs through `console.error` and `console.info`.

## Rules

### `getWorkspaceOpenRouterKey`

- A falsy `creatorId` returns `null` without touching the store.
- It does not check consent and does not resolve merged accounts. It returns what the store returns for exactly that ID.
- If the store fails, it returns `null` and calls `console.error('Error looking up workspace OpenRouter key:', err)`.
- Never fall back to another user's key, a session scan, or a cache. One user's token must not spend another user's quota.

### `getUnattendedOpenRouterKey`: choosing the owner

- There is no environment-variable or free-tier fallback. The only key source is the preferences store.
- `dispatchedBy` takes precedence over `urlKey`. When it is truthy, its outcome is final: a miss returns `null` and never falls through to `urlKey`. This path does not touch sessions or workspace ownership.
- If both are falsy, return `null` with no log.
- On the `urlKey` path, call `now` once and use that same instant for both reading the sessions and building the workspace map.
- On the `urlKey` path, a workspace with no unexpired session row cannot be resolved, even if ownership records exist for it. This is a known, accepted gap, made visible by its log line.

### Merged accounts and consent

- Resolve each candidate account to its canonical ID. If the store returns a falsy canonical ID, use the original ID as canonical.
- If canonical resolution throws, treat that candidate as a miss and call `console.error('Error resolving canonical account id for unattended OpenRouter key lookup:', err)`. On the `urlKey` path, drop that candidate and continue with the others.
- Workspace accounts sharing a canonical ID count as one owner.
- For each owner, try the canonical ID first, even if it was not itself listed. Then try the distinct original IDs that led to it, in default string sort order. On the `dispatchedBy` path the only such ID is `dispatchedBy` itself.
- The key and the consent must both be truthy on the same account ID. Never combine a key from one ID with consent from another. An ID with only one of the two is skipped and the next is tried.
- Consent is read only for an ID that has a key.
- On the `urlKey` path, exactly one owner must yield a key. If more than one does, return `null` rather than picking, even if the key strings are identical. Owners without a consented key do not cause ambiguity.

### Failures

- A failure reading sessions returns `null` and calls `console.error('Error reading sessions for unattended OpenRouter key lookup:', err)`.
- A failure listing workspace accounts returns `null` and calls `console.error('Error listing workspace accounts for unattended OpenRouter key lookup:', err)`.
- Errors from `getOpenRouterApiKey` or `getOpenRouterConsent` are not caught in this function and reject the returned promise, although the documented intent is that it never throws.

### Miss logging

- Each miss below logs exactly one `console.info` line, because these are expected outcomes and not faults. The format is `Unattended OpenRouter key lookup miss [<reason>]: <detail>`.
- The session-read and account-listing failures above log only their `console.error`, with no miss line.
- Reasons and details, with `<...>` marking substituted values:
  - `dispatcher-canonical-resolution-failed`, when `dispatchedBy` cannot be canonicalized (in addition to the `console.error`): `dispatchedBy=<dispatchedBy> could not be canonicalized (cycle/max-depth)`
  - `dispatcher-no-consent-or-key`: `dispatchedBy=<dispatchedBy> (canonical <canonicalId>) has no durable key with consent`
  - `no-live-session-for-url-key`, when no workspace ID is found: `urlKey=<urlKey> matched no live session's workspace map (session-derived hop, bounded by session TTL — see lib/credential-invariant-sweep.js's documented gap)`
  - `no-workspace-owners`, when the account list is empty: `workspaceId=<workspaceId> (urlKey=<urlKey>) has no accountWorkspaceStore edges`
  - `no-consented-owner`: `workspaceId=<workspaceId> (urlKey=<urlKey>) has <n> candidate owner(s), none with both a durable key and consent`. Here `<n>` is the number of owners after merging and dropping, and may be 0.
  - `multiple-consented-accounts`: `<n> consented accounts own workspace <urlKey> — degrading rather than picking`. Here `<n>` is the number of owners that yielded a key.
- Never log a key.