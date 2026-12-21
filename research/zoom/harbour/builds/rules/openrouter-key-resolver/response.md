```js
// lib/openrouter-key-resolver.js
//
// Resolves which OpenRouter API key to spend on behalf of an account, reading
// only from the durable per-user preferences store. There is deliberately no
// environment-variable, free-tier, cache or session-held key fallback here:
// one user's work must never spend another user's quota.

import { resolveWorkspaceIdMapFromSessions } from './credential-invariant-sweep.js';
import { findWorkspaceByUrlKey } from './workspace-lookup.js';
import { readSessionRows } from './session-codec.js';

/**
 * Log an expected miss. Never pass a key in `detail`.
 */
function logMiss(reason, detail) {
  console.info(`Unattended OpenRouter key lookup miss [${reason}]: ${detail}`);
}

/**
 * Resolve an account to its surviving ID after merges.
 *
 * Returns null if resolution throws (merge cycle or max depth), which callers
 * treat as a miss for that candidate. A falsy result from the store means
 * there is nothing to map to, so the original ID is its own canonical ID.
 */
async function resolveCanonicalId(accountStore, accountId) {
  try {
    return (await accountStore.resolveCanonicalAccountId(accountId)) || accountId;
  } catch (err) {
    console.error('Error resolving canonical account id for unattended OpenRouter key lookup:', err);
    return null;
  }
}

/**
 * Find a consented key for one owner: the canonical ID first, then the distinct
 * original IDs that led to it, in default sort order.
 *
 * Key and consent must both be on the same account ID; they are never combined
 * across IDs. Store errors propagate to the caller.
 */
async function findConsentedKey(userPreferencesStore, canonicalId, originalIds) {
  const accountIds = new Set([canonicalId, ...[...originalIds].sort()]);

  for (const accountId of accountIds) {
    const key = await userPreferencesStore.getOpenRouterApiKey(accountId);
    if (!key) continue;

    const consentedAt = await userPreferencesStore.getOpenRouterConsent(accountId);
    if (consentedAt) return key;
  }

  return null;
}

async function resolveForDispatcher({ userPreferencesStore, accountStore }, dispatchedBy) {
  const canonicalId = await resolveCanonicalId(accountStore, dispatchedBy);
  if (!canonicalId) {
    logMiss(
      'dispatcher-canonical-resolution-failed',
      `dispatchedBy=${dispatchedBy} could not be canonicalized (cycle/max-depth)`,
    );
    return null;
  }

  const key = await findConsentedKey(userPreferencesStore, canonicalId, [dispatchedBy]);
  if (!key) {
    logMiss(
      'dispatcher-no-consent-or-key',
      `dispatchedBy=${dispatchedBy} (canonical ${canonicalId}) has no durable key with consent`,
    );
    return null;
  }

  return key;
}

async function resolveForWorkspace(deps, urlKey) {
  const {
    userPreferencesStore,
    accountStore,
    sessionsCollection,
    accountWorkspaceStore,
    now = Date.now,
  } = deps;

  // One instant for both steps, so a session cannot expire between them.
  const at = now();

  let workspaceMap;
  try {
    const sessions = await readSessionRows(sessionsCollection, { now: at });
    workspaceMap = resolveWorkspaceIdMapFromSessions(sessions, at);
  } catch (err) {
    console.error('Error reading sessions for unattended OpenRouter key lookup:', err);
    return null;
  }

  const workspaceId = findWorkspaceByUrlKey([...workspaceMap.values()], urlKey)?.id;
  if (!workspaceId) {
    // Known, accepted gap: ownership edges may exist, but without an unexpired
    // session there is nothing to map the URL key to a workspace ID.
    logMiss(
      'no-live-session-for-url-key',
      `urlKey=${urlKey} matched no live session's workspace map (session-derived hop, bounded by session TTL — see lib/credential-invariant-sweep.js's documented gap)`,
    );
    return null;
  }

  let accountIds;
  try {
    accountIds = await accountWorkspaceStore.listAccountsForWorkspace(workspaceId);
  } catch (err) {
    console.error('Error listing workspace accounts for unattended OpenRouter key lookup:', err);
    return null;
  }

  if (!accountIds?.length) {
    logMiss(
      'no-workspace-owners',
      `workspaceId=${workspaceId} (urlKey=${urlKey}) has no accountWorkspaceStore edges`,
    );
    return null;
  }

  // Group accounts by canonical ID so that merged accounts count as one owner.
  const owners = new Map();
  for (const accountId of new Set(accountIds)) {
    const canonicalId = await resolveCanonicalId(accountStore, accountId);
    if (!canonicalId) continue;

    const originalIds = owners.get(canonicalId);
    if (originalIds) originalIds.push(accountId);
    else owners.set(canonicalId, [accountId]);
  }

  // Check every owner: more than one consented key is ambiguous, even if the
  // key strings happen to be identical.
  const keys = [];
  for (const [canonicalId, originalIds] of owners) {
    const key = await findConsentedKey(userPreferencesStore, canonicalId, originalIds);
    if (key) keys.push(key);
  }

  if (keys.length === 0) {
    logMiss(
      'no-consented-owner',
      `workspaceId=${workspaceId} (urlKey=${urlKey}) has ${owners.size} candidate owner(s), none with both a durable key and consent`,
    );
    return null;
  }

  if (keys.length > 1) {
    logMiss(
      'multiple-consented-accounts',
      `${keys.length} consented accounts own workspace ${urlKey} — degrading rather than picking`,
    );
    return null;
  }

  return keys[0];
}

/**
 * Get the stored OpenRouter key of a proxy token's creator.
 *
 * Looks up exactly the given ID: no consent check, no merged-account
 * resolution, and no fallback to any other user's key.
 *
 * @param {object} userPreferencesStore
 * @param {string} creatorId - The token creator's account ID
 * @returns {Promise<string|null>}
 */
export async function getWorkspaceOpenRouterKey(userPreferencesStore, creatorId) {
  if (!creatorId) return null;

  try {
    return (await userPreferencesStore.getOpenRouterApiKey(creatorId)) || null;
  } catch (err) {
    console.error('Error looking up workspace OpenRouter key:', err);
    return null;
  }
}

/**
 * Get a consenting owner's stored OpenRouter key for an unattended caller
 * (scheduler, wake, observer-pass) that has no live session of its own.
 *
 * `dispatchedBy` takes precedence, and its outcome is final: a miss never falls
 * through to `urlKey`. On the `urlKey` path exactly one owner must yield a key.
 *
 * The intent is that this never throws, and lookup failures along the way do
 * degrade to null. However, errors from the preferences store's key and consent
 * reads are not caught here and reject the returned promise, so callers should
 * handle rejection.
 *
 * @param {object} deps
 * @param {object} deps.userPreferencesStore
 * @param {object} deps.accountStore
 * @param {object} [deps.sessionsCollection] - Needed only for `urlKey`
 * @param {object} [deps.accountWorkspaceStore] - Needed only for `urlKey`
 * @param {() => number} [deps.now] - Epoch milliseconds, default `Date.now`
 * @param {object} [target]
 * @param {string|null} [target.dispatchedBy] - Account ID of the dispatcher
 * @param {string|null} [target.urlKey] - Workspace URL key
 * @returns {Promise<string|null>}
 */
export async function getUnattendedOpenRouterKey(deps, { dispatchedBy = null, urlKey = null } = {}) {
  if (dispatchedBy) return resolveForDispatcher(deps, dispatchedBy);
  if (urlKey) return resolveForWorkspace(deps, urlKey);
  return null;
}
```

I haven't run this or checked it against the rest of your project. I made three choices where the definition was open:

- **Workspace map errors:** if `resolveWorkspaceIdMapFromSessions` throws, for example on a malformed row, it is handled as a session-read failure. It logs the same `console.error` and returns `null`.
- **Missing account list:** a nullish result from `listAccountsForWorkspace` is treated as an empty list and logs `no-workspace-owners`.
- **Falsy keys:** `getWorkspaceOpenRouterKey` turns any falsy store result, such as `undefined` or an empty string, into `null` to match its declared return type.

Errors from `getOpenRouterApiKey` and `getOpenRouterConsent` still reject, as you specified. The doc comment on `getUnattendedOpenRouterKey` says so, so callers don't rely on the "never throws" intent.