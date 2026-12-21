```js
// lib/openrouter-key-resolver.js
//
// Resolves which OpenRouter API key to use on behalf of an account. The only
// key source is the durable per-user preferences store: there is no
// environment-variable, free-tier, session-scan or cache fallback, because one
// user's work must never spend another user's quota.
//
// - getWorkspaceOpenRouterKey: proxy tokens with a known creator.
// - getUnattendedOpenRouterKey: callers with no live session (scheduler, wake,
//   observer-pass). Requires the key owner's explicit consent.
//
// Keys must never be logged.

import { resolveWorkspaceIdMapFromSessions } from './credential-invariant-sweep.js';
import { readSessionRows } from './session-codec.js';
import { findWorkspaceByUrlKey } from './workspace-lookup.js';

/**
 * Return the token creator's own stored OpenRouter key.
 *
 * Looks up exactly `creatorId`: no consent check, no merged-account
 * resolution, and no fallback to any other source.
 *
 * @param {object} userPreferencesStore
 * @param {string} creatorId account ID of the token's creator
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
 * Return a stored key belonging to a consenting owner, or null.
 *
 * `dispatchedBy` takes precedence over `urlKey` and its outcome is final: a
 * miss never falls through to the workspace path.
 *
 * Callers should note that although the intent is for this never to throw,
 * errors from getOpenRouterApiKey / getOpenRouterConsent are not caught here
 * and reject the returned promise.
 *
 * @param {object} deps
 * @param {object} deps.userPreferencesStore
 * @param {object} deps.accountStore
 * @param {object} [deps.sessionsCollection] needed only for `urlKey`
 * @param {object} [deps.accountWorkspaceStore] needed only for `urlKey`
 * @param {() => number} [deps.now] epoch-millisecond clock
 * @param {object} [target]
 * @param {string|null} [target.dispatchedBy] account ID
 * @param {string|null} [target.urlKey] workspace URL key
 * @returns {Promise<string|null>}
 */
export async function getUnattendedOpenRouterKey(deps, { dispatchedBy = null, urlKey = null } = {}) {
  if (dispatchedBy) return resolveForDispatcher(deps, dispatchedBy);
  if (urlKey) return resolveForWorkspace(deps, urlKey);
  return null;
}

async function resolveForDispatcher({ userPreferencesStore, accountStore }, dispatchedBy) {
  const canonicalId = await canonicalize(accountStore, dispatchedBy);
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

  let workspaceId;
  try {
    // One instant for both steps, so a session cannot count as live in one
    // and expired in the other.
    const at = now();
    const sessions = await readSessionRows(sessionsCollection, { now: at });
    const workspaces = [...resolveWorkspaceIdMapFromSessions(sessions, at).values()];
    workspaceId = findWorkspaceByUrlKey(workspaces, urlKey)?.id;
  } catch (err) {
    console.error('Error reading sessions for unattended OpenRouter key lookup:', err);
    return null;
  }

  if (!workspaceId) {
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

  const owners = await groupByCanonicalId(accountStore, accountIds);

  // Every owner is checked, even after a hit, because a second consenting
  // owner makes the result ambiguous.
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
 * Resolve an account to its surviving ID after merges, falling back to the
 * original ID when the store has no answer. Returns null if resolution throws.
 */
async function canonicalize(accountStore, accountId) {
  try {
    return (await accountStore.resolveCanonicalAccountId(accountId)) || accountId;
  } catch (err) {
    console.error('Error resolving canonical account id for unattended OpenRouter key lookup:', err);
    return null;
  }
}

/**
 * Group accounts into owners: canonical ID -> Set of the original IDs that led
 * to it. Accounts that cannot be canonicalized are dropped.
 */
async function groupByCanonicalId(accountStore, accountIds) {
  const owners = new Map();
  for (const accountId of new Set(accountIds)) {
    const canonicalId = await canonicalize(accountStore, accountId);
    if (!canonicalId) continue;

    const originalIds = owners.get(canonicalId);
    if (originalIds) originalIds.add(accountId);
    else owners.set(canonicalId, new Set([accountId]));
  }
  return owners;
}

/**
 * Find one owner's key, trying the canonical ID first and then the original IDs
 * in sorted order. Key and consent must both be present on the same ID; they
 * are never combined across IDs. Store errors propagate to the caller.
 */
async function findConsentedKey(userPreferencesStore, canonicalId, originalIds) {
  // The Set keeps first-insertion order, so the canonical ID stays in front
  // and is not tried twice.
  const candidateIds = new Set([canonicalId, ...[...originalIds].sort()]);

  for (const accountId of candidateIds) {
    const key = await userPreferencesStore.getOpenRouterApiKey(accountId);
    if (!key) continue;
    if (await userPreferencesStore.getOpenRouterConsent(accountId)) return key;
  }
  return null;
}

// Misses are expected outcomes rather than faults, hence info and not error.
function logMiss(reason, detail) {
  console.info(`Unattended OpenRouter key lookup miss [${reason}]: ${detail}`);
}
```

I haven't run this or tested it against your project. These are the choices I made where the definition was open:

- **Session failures:** an exception while building the workspace map or matching the URL key is handled like a failed session read. It logs the same `console.error` and returns `null`.
- **Empty values:** `getWorkspaceOpenRouterKey` turns any falsy store result, such as `undefined` or `''`, into `null`. A nullish account list counts as empty and logs `no-workspace-owners`.
- **Preference store errors:** these reject from `getUnattendedOpenRouterKey`, as specified. The doc comment says so, because unattended callers may otherwise assume it never throws.