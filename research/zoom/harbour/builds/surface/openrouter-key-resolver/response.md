```js
// lib/openrouter-key-resolver.js
//
// Resolves which stored OpenRouter API key to use on behalf of an account.
// Keys come only from the durable per-user preferences store: never from a
// session or the environment.
//
// Every failure resolves to null (fail closed) and is logged. Keys are never
// logged.

import { resolveWorkspaceIdMapFromSessions } from './credential-invariant-sweep.js';
import { findWorkspaceByUrlKey } from './workspace-lookup.js';
import { readSessionRows } from './session-codec.js';

const LOG_PREFIX = '[openrouter-key-resolver]';

function logFailure(what, err) {
  console.error(`${LOG_PREFIX} ${what}: ${err?.message ?? err}`);
}

async function readStoredKey(userPreferencesStore, accountId) {
  const key = await userPreferencesStore.getOpenRouterApiKey(accountId);
  return typeof key === 'string' && key.trim() !== '' ? key : null;
}

/**
 * Follows account merges to the surviving account ID. Returns null if the
 * account does not resolve; the raw ID is not used as a fallback, since it may
 * refer to an account that no longer exists.
 */
async function canonicalize(accountStore, accountId) {
  try {
    return (await accountStore.resolveCanonicalAccountId(accountId)) || null;
  } catch (err) {
    logFailure(`could not canonicalize account ${JSON.stringify(accountId)}`, err);
    return null;
  }
}

/**
 * Returns the key for a canonical account ID, only if that account has
 * consented to unattended use. Consent is checked before the key is read.
 */
async function readConsentedKey(userPreferencesStore, accountId) {
  try {
    const consentedAt = await userPreferencesStore.getOpenRouterConsent(accountId);
    if (!consentedAt) return null;
    return await readStoredKey(userPreferencesStore, accountId);
  } catch (err) {
    logFailure(`could not read preferences for account ${JSON.stringify(accountId)}`, err);
    return null;
  }
}

/**
 * Lists the canonical accounts linked to the workspace behind a URL key,
 * deduplicated and sorted so that the choice of payer is stable between runs.
 */
async function listWorkspaceOwners(deps, urlKey) {
  const { accountStore, sessionsCollection, accountWorkspaceStore, now = Date.now } = deps;

  if (!sessionsCollection || !accountWorkspaceStore) {
    console.error(
      `${LOG_PREFIX} urlKey lookup requires sessionsCollection and accountWorkspaceStore`,
    );
    return [];
  }

  // One timestamp, so both steps agree on which sessions have expired.
  const at = now();
  const sessions = await readSessionRows(sessionsCollection, { now: at });
  const workspaces = [...resolveWorkspaceIdMapFromSessions(sessions, at).values()];
  const workspaceId = findWorkspaceByUrlKey(workspaces, urlKey)?.id;
  if (!workspaceId) {
    console.info(`${LOG_PREFIX} no workspace found for urlKey ${JSON.stringify(urlKey)}`);
    return [];
  }

  const linkedIds = (await accountWorkspaceStore.listAccountsForWorkspace(workspaceId)) ?? [];
  const owners = new Set();
  for (const linkedId of linkedIds) {
    const accountId = await canonicalize(accountStore, linkedId);
    if (accountId) owners.add(accountId);
  }
  return [...owners].sort();
}

/**
 * Returns the token creator's own stored OpenRouter key, or null.
 *
 * No consent check: the creator's own token is what is being served.
 *
 * @param {object} userPreferencesStore
 * @param {string} creatorId Account ID of the token's creator.
 * @returns {Promise<string|null>}
 */
export async function getWorkspaceOpenRouterKey(userPreferencesStore, creatorId) {
  if (!creatorId) return null;
  try {
    return await readStoredKey(userPreferencesStore, creatorId);
  } catch (err) {
    logFailure(`could not read key for creator ${JSON.stringify(creatorId)}`, err);
    return null;
  }
}

/**
 * Returns a stored key for an unattended caller (scheduler, wake,
 * observer-pass), or null. The key's owner must have explicitly consented.
 *
 * `dispatchedBy` is authoritative when given: if that account has no consent
 * or no key, the result is null, even if `urlKey` is also given. Work with a
 * known dispatcher is never charged to another member of the workspace.
 *
 * @param {object} deps
 * @param {object} deps.userPreferencesStore
 * @param {object} deps.accountStore
 * @param {object} [deps.sessionsCollection] Needed for `urlKey`.
 * @param {object} [deps.accountWorkspaceStore] Needed for `urlKey`.
 * @param {() => number} [deps.now] Epoch milliseconds; defaults to Date.now.
 * @param {object} [target]
 * @param {string|null} [target.dispatchedBy] Account ID.
 * @param {string|null} [target.urlKey] Workspace URL key.
 * @returns {Promise<string|null>}
 */
export async function getUnattendedOpenRouterKey(
  deps,
  { dispatchedBy = null, urlKey = null } = {},
) {
  const { userPreferencesStore, accountStore } = deps;

  if (dispatchedBy) {
    const accountId = await canonicalize(accountStore, dispatchedBy);
    const key = accountId ? await readConsentedKey(userPreferencesStore, accountId) : null;
    if (!key) {
      console.info(
        `${LOG_PREFIX} no consented key for dispatcher ${JSON.stringify(dispatchedBy)}`,
      );
    }
    return key;
  }

  if (!urlKey) return null;

  let owners;
  try {
    owners = await listWorkspaceOwners(deps, urlKey);
  } catch (err) {
    logFailure(`could not list owners for urlKey ${JSON.stringify(urlKey)}`, err);
    return null;
  }

  for (const accountId of owners) {
    const key = await readConsentedKey(userPreferencesStore, accountId);
    if (key) {
      // Recorded because the payer was chosen here, not named by the caller.
      console.info(
        `${LOG_PREFIX} using key of account ${JSON.stringify(accountId)} for urlKey ${JSON.stringify(urlKey)}`,
      );
      return key;
    }
  }

  if (owners.length > 0) {
    console.info(
      `${LOG_PREFIX} no consented key among owners for urlKey ${JSON.stringify(urlKey)}`,
    );
  }
  return null;
}
```

I haven't run this or checked it against the existing file. The definition left these points open, so check that my choices suit your callers:

- **`dispatchedBy` takes priority over `urlKey`:** if the dispatcher has no consent or no key, the result is `null`. It doesn't fall back to another workspace member, because that would charge someone else for the dispatcher's work.
- **Several consenting owners:** the first by sorted canonical account ID is used, so the same person pays each time while the set of eligible owners stays the same.
- **Accounts that don't resolve:** if `resolveCanonicalAccountId` returns a falsy value or throws, that account is skipped and its raw ID isn't used.
- **Store errors:** these are logged and treated as `null`, so callers can't tell "no key" from "store unavailable" by the return value. In the workspace path, one failing account doesn't block the others.
- **Logging:** logs include account IDs and URL keys, but never the API keys.