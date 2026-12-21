```js
// lib/agent-turn.js
//
// Runs one companion chat turn for any caller (browser route, proxy route,
// boot, Task Chat). Knows nothing about HTTP: output leaves through `onEvent`,
// refusals come back as return values, and model/setup errors reject.
//
// Order matters: gate and record building, onBeforeSpend, reservation write,
// onStreamStart, remaining reads and model resolution, model call, playbook
// persist, baseline commit.

import {
  COMPANION_SEED_STATE,
  buildTurnRecords,
  deriveReservationLeaseMs,
  shouldSpendTurn,
} from './flight-companion-gate.js';
import { buildFlightCompanionMessages } from './prompts/flight-companion-brief.js';
import { CHAT_TOOL_RESULT_BUDGETS, CONCURRENT_SAFE_TOOLS } from './chat-tools.js';
import { resolveAiOperationModel } from './workspace-preferences.js';
import { isToolCapableModel } from './openrouter.js';

/** Token cap Flight Companion callers pass as `budget.maxTokens`. Not applied here. */
export const FC_MAX_TOKENS = 4000;

const DEFAULT_MAX_TOKENS = 1500;
const TURN_KINDS = new Set(['user-initiated', 'auto-wake', 'boot']);

/**
 * Adds two usage payloads field by field. Either may be null; returns null only
 * when both are missing, and otherwise always returns a new object.
 */
export function sumUsage(a, b) {
  if (a == null && b == null) return null;
  const left = a ?? {};
  const right = b ?? {};
  const total = {};
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const x = left[key];
    const y = right[key];
    if (Number.isFinite(x) || Number.isFinite(y)) {
      total[key] = (Number.isFinite(x) ? x : 0) + (Number.isFinite(y) ? y : 0);
    } else {
      total[key] = y !== undefined ? y : x;
    }
  }
  return total;
}

/**
 * Runs one turn.
 *
 * @returns {Promise<{ spent: boolean, turnKind: string, reason?: string, sweepLastSeenAt?: any }>}
 *   `spent: true` when the model call ran to completion, `spent: false` when the
 *   turn was refused before any model call.
 */
export async function runAgentTurn({
  workspace,
  turnKind,
  message = null,
  history = [],
  apiKey,
  isFreeTier = false,
  model = null,
  followUpMode,
  personTurn = false,
  onProposal,
  opKind = 'flight-companion',
  issueIdentifier = null,
  instanceKeySuffix = '',
  via = null,
  budget = {},
  onEvent,
  signal,
  liveHopText = false,
  concurrentReads = false,
  timeZone,
  isClientGone = () => false,
  onBeforeSpend,
  onStreamStart,
  allowPlaybookWrite = true,
  deps = {},
}) {
  // An unrecognised kind would otherwise skip the gate and spend unreserved.
  if (!TURN_KINDS.has(turnKind)) {
    throw new TypeError(`runAgentTurn: unknown turnKind ${JSON.stringify(turnKind)}`);
  }

  const { observerStateStore, workspacePreferencesStore, chatClient } = deps;
  const { urlKey } = workspace;
  const isUserInitiated = turnKind === 'user-initiated';
  const isAutoWake = turnKind === 'auto-wake';

  const companionKey = `companion:v1:${urlKey}${instanceKeySuffix}`;
  const playbookKey = `companion:v1:${urlKey}`;
  const sweepKey = `sweep:v1:${urlKey}`;

  const now = deps.now ? deps.now() : Date.now();

  // One normalised value feeds both the lease and the model call, so the
  // reservation can never be sized for a different loop than the one that runs.
  const requestedIterations = budget?.maxIterations;
  const maxIterations =
    Number.isInteger(requestedIterations) && requestedIterations > 0 ? requestedIterations : null;
  const maxTokens = budget?.maxTokens ?? DEFAULT_MAX_TOKENS;

  // --- Gate and record building -------------------------------------------

  let census = null;
  let surface;
  let reservation = null; // { rev, reserveRecord, commitRecord }

  if (!isUserInitiated) {
    const companion = await observerStateStore.ensureSeeded(companionKey, COMPANION_SEED_STATE);
    census = await observerStateStore.readCurrent(sweepKey);

    const gateInput = {
      currentCensusDoc: census,
      companionDoc: companion?.state ?? null,
      now,
      leaseMs: deriveReservationLeaseMs(maxIterations),
    };

    if (isAutoWake) {
      const gate = shouldSpendTurn(gateInput);
      if (!gate.spend) {
        return {
          spent: false,
          turnKind,
          reason: gate.reason,
          sweepLastSeenAt: gate.sweepLastSeenAt,
        };
      }
      surface = gate.surface;
      if (companion) {
        reservation = {
          rev: companion.rev,
          reserveRecord: gate.reserveRecord,
          commitRecord: gate.nextRecord,
        };
      }
    } else if (census && companion) {
      // Boot: a person asked for it, so it reserves but is never gated.
      const { reserveRecord, commitRecord } = buildTurnRecords(gateInput);
      reservation = { rev: companion.rev, reserveRecord, commitRecord };
    }
  }

  // --- Caller's own refusal ------------------------------------------------

  const refusal = await onBeforeSpend?.();
  if (refusal) return { spent: false, turnKind, ...refusal };

  // --- Reservation ---------------------------------------------------------

  if (reservation) {
    const reserved = await observerStateStore.advance(
      companionKey,
      reservation.rev,
      reservation.reserveRecord,
      { reason: 'agent-turn' },
    );
    if (reserved === null) {
      console.error(`[agent-turn] reservation write failed for ${companionKey}`);
      return { spent: false, turnKind, reason: 'advance-error' };
    }
    if (reserved !== true) {
      return { spent: false, turnKind, reason: 'lost-race' };
    }
  }

  // --- Committed to a model call -------------------------------------------

  onStreamStart?.();

  if (isUserInitiated && observerStateStore) {
    census = await observerStateStore.readCurrent(sweepKey); // orientation only
  }
  const playbook = await readPlaybook(observerStateStore, playbookKey);

  const resolvedModel =
    model && !isFreeTier
      ? model
      : await resolveAiOperationModel({
          urlKey,
          workspacePreferencesStore,
          forceDefault: Boolean(isFreeTier),
          opKind,
        });

  const messages = buildTurnMessages({
    deps,
    census,
    timeZone,
    promptInput: { history, message, now, turnKind, playbook },
  });

  // --- Event forwarding ----------------------------------------------------

  const proposedCallIds = new Set();
  let usageTotal = null;
  let doneSeen = false;

  const emit = (type, data) => {
    if (type === 'usage') {
      // Accept a bare payload or one wrapped as `{ usage }`.
      usageTotal = sumUsage(usageTotal, data?.usage ?? data);
      onEvent(type, data);
      return;
    }
    if (type === 'tool' && data?.phase === 'result' && proposedCallIds.has(data.id)) {
      onEvent(type, { ...data, phase: 'proposed' });
      return;
    }
    if (type === 'done') {
      doneSeen = true;
      usageTotal = sumUsage(usageTotal, data?.usage);
      const done = { ...data, model: resolvedModel };
      if (usageTotal) done.usage = usageTotal;
      if (isAutoWake) done.surface = surface;
      onEvent(type, done);
      return;
    }
    onEvent(type, data);
  };

  // --- Model call ----------------------------------------------------------

  const callMeta = { urlKey, feature: opKind, issueIdentifier };
  if (via) callMeta.via = via;

  const chatOptions = {
    apiKey,
    model: resolvedModel,
    maxTokens,
    callMeta,
    signal,
    allowPartial: true,
  };

  let pendingPlaybook = null; // { notes }, boxed because '' is a real write

  if (isToolCapableModel(resolvedModel)) {
    // Auto-wake and boot turns read text anyone can author, so they never get
    // to write the playbook. Without a store there is nowhere to write it.
    const playbookWritable = Boolean(allowPlaybookWrite && isUserInitiated && observerStateStore);

    const catalog = deps.createToolCatalog({
      ...forwardedCatalogDeps(deps),
      provider: await deps.getProvider(workspace),
      scope: await deps.getScope(workspace),
      urlKey,
      workspaceId: workspace.id,
      workspacePreferencesStore,
      followUpEnabled: true,
      followUpMode: followUpMode ?? (isUserInitiated ? 'execute' : 'propose'),
      personTurn: personTurn === true,
      playbookEnabled: playbookWritable,
      onRemember: playbookWritable
        ? (value) => {
            pendingPlaybook = { notes: value };
          }
        : undefined,
    });

    const executeTool = async (call) => {
      const result = await catalog.executeTool(call);
      if (call.name === 'send_follow_up' && result?.proposed === true) {
        // Mark only after onProposal succeeds: if it throws, the call must
        // surface as a tool error rather than as a proposal.
        await onProposal?.(result);
        proposedCallIds.add(call.id);
      }
      return result;
    };

    const toolOptions = {
      ...chatOptions,
      tools: catalog.tools,
      executeTool,
      toolResultMaxCharsByTool: CHAT_TOOL_RESULT_BUDGETS,
      emitHopUsage: true,
    };
    if (maxIterations !== null) toolOptions.maxIterations = maxIterations;
    if (liveHopText && !isAutoWake) toolOptions.emitHopText = true;
    if (concurrentReads) toolOptions.concurrentTools = CONCURRENT_SAFE_TOOLS;

    await chatClient.streamChatWithTools(messages, toolOptions, emit);
  } else {
    await chatClient.streamChat(messages, chatOptions, emit);
  }

  // --- Post-turn writes: best effort, never reach the caller ---------------

  if (doneSeen && pendingPlaybook) {
    try {
      if (!isClientGone()) {
        await persistPlaybook(observerStateStore, playbookKey, pendingPlaybook.notes);
      }
    } catch (err) {
      console.error(`[agent-turn] playbook persist failed for ${playbookKey}:`, err);
    }
  }

  if (doneSeen && reservation) {
    try {
      if (!isClientGone()) {
        await commitBaseline({
          store: observerStateStore,
          key: companionKey,
          reservationId: reservation.reserveRecord?.reservationId,
          commitRecord: reservation.commitRecord,
          pendingPlaybook,
        });
      }
    } catch (err) {
      console.error(`[agent-turn] baseline commit failed for ${companionKey}:`, err);
    }
  }

  return { spent: true, turnKind };
}

/** Reads the shared playbook. Empty or missing notes come back as null. */
async function readPlaybook(store, key) {
  if (!store) return null;
  const envelope = await store.readCurrent(key);
  return envelope?.state?.notes || null;
}

function buildTurnMessages({ deps, census, timeZone, promptInput }) {
  if (deps.buildMessages) {
    const censusSeedText = deps.buildCensusSeedText ? deps.buildCensusSeedText(census) : null;
    return deps.buildMessages({ ...promptInput, censusSeedText });
  }
  return buildFlightCompanionMessages({
    ...promptInput,
    censusSeedText: deps.buildCensusSeedText(census),
    timeZone,
  });
}

/** The deps that pass through to the tool catalog under the same names. */
function forwardedCatalogDeps({
  recordsStore = null,
  dispatchQueueStore,
  agentStatusStore,
  proxyTokenStore,
  runIsTerminal,
  baseUrl = null,
  dispatchedBy = null,
  resolveCanonicalAccountId = null,
  listPeople = null,
  scopeByTier,
  includeTiers,
  includeTools,
  enqueueGuard,
  installationTokenFor,
}) {
  return {
    recordsStore,
    dispatchQueueStore,
    agentStatusStore,
    proxyTokenStore,
    runIsTerminal,
    baseUrl,
    dispatchedBy,
    resolveCanonicalAccountId,
    listPeople,
    scopeByTier,
    includeTiers,
    includeTools,
    enqueueGuard,
    installationTokenFor,
  };
}

/** Writes only `notes`, preserving the rest of the stored state. Retries once. */
async function persistPlaybook(store, key, notes) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // This may be the workspace's first write, so the first read also seeds.
    const envelope =
      attempt === 0
        ? await store.ensureSeeded(key, COMPANION_SEED_STATE)
        : await store.readCurrent(key);
    if (!envelope?.state) {
      console.error(`[agent-turn] playbook not saved: no stored state for ${key}`);
      return;
    }
    const written = await store.advance(
      key,
      envelope.rev,
      { ...envelope.state, notes },
      { reason: 'flight-companion-playbook' },
    );
    if (written === true) return;
  }
  console.error(`[agent-turn] playbook not saved: write did not land after a retry for ${key}`);
}

/** Moves the census baseline forward, if this turn still owns the reservation. */
async function commitBaseline({ store, key, reservationId, commitRecord, pendingPlaybook }) {
  // Re-read for the rev: the store does not bump it on identical writes, so
  // "reserved rev + 1" is not a safe assumption.
  const current = await store.readCurrent(key);
  if (!reservationId || current?.state?.reservationId !== reservationId) {
    console.error(`[agent-turn] baseline commit skipped: reservation no longer held for ${key}`);
    return;
  }

  // The notes inside commitRecord date from before the model call and may be stale.
  const notes = pendingPlaybook ? pendingPlaybook.notes : (current.state.notes ?? '');
  const committed = await store.advance(
    key,
    current.rev,
    { ...commitRecord, notes },
    { reason: 'flight-companion-commit' },
  );
  if (committed !== true) {
    console.error(`[agent-turn] baseline commit did not land for ${key}`);
  }
}
```

I haven't run this or tested it against the project. These are the choices I made where the definition was open:

- **Unknown `turnKind`:** it throws a `TypeError`, because otherwise a typo would skip the gate and spend without a reservation.
- **No `observerStateStore` on a user-initiated turn:** the playbook is also treated as not writable. This stops the model from being offered a "remember" tool whose writes would be lost.
- **`usage` frames:** the total accepts either a bare payload or one wrapped as `{ usage: … }`, since the frame's shape wasn't specified. The frame itself is forwarded unchanged.
- **`getProvider` and `getScope`:** both are awaited, so sync and async versions work. They are only called when the model is tool capable.
- **Missing `onProposal`:** a proposed follow-up is still marked as `proposed` in the event stream, but nothing else receives it.