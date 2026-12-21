```js
// lib/agent-turn.js
//
// Runs one companion chat turn for any caller (browser route, proxy route,
// boot, Task Chat). Knows nothing about HTTP: output leaves through `onEvent`,
// and refusals come back as return values.
//
// Order: gate and records -> onBeforeSpend -> reservation -> onStreamStart ->
// remaining reads and model resolution -> model call -> playbook persist ->
// baseline commit.

import {
  shouldSpendTurn,
  buildTurnRecords,
  deriveReservationLeaseMs,
  COMPANION_SEED_STATE,
} from './flight-companion-gate.js';
import { buildFlightCompanionMessages } from './prompts/flight-companion-brief.js';
import { CHAT_TOOL_RESULT_BUDGETS, CONCURRENT_SAFE_TOOLS } from './chat-tools.js';
import { resolveAiOperationModel } from './workspace-preferences.js';
import { isToolCapableModel } from './openrouter.js';

/** Token cap Flight Companion callers pass as `budget.maxTokens`. Not applied here. */
export const FC_MAX_TOKENS = 4000;

const DEFAULT_MAX_TOKENS = 1500;
const LOG_PREFIX = 'Flight Companion turn:';

const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;

/**
 * Adds two usage payloads field by field. Returns null only when both are
 * missing, and never returns one of its inputs.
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
 * Reads the gate inputs and builds this turn's records.
 *
 * `reservation` is null when the turn runs without one. `refusal` is set only
 * when the auto-wake gate says no.
 */
async function prepareTurn({ store, turnKind, instanceKey, sweepKey, now, leaseMs }) {
  // A person asked for this turn, so there is nothing to gate or reserve.
  if (turnKind === 'user-initiated') {
    return { refusal: null, census: null, surface: undefined, reservation: null };
  }

  const companion = await store.ensureSeeded(instanceKey, COMPANION_SEED_STATE);
  const census = await store.readCurrent(sweepKey);
  const recordInputs = {
    currentCensusDoc: census,
    companionDoc: companion?.state ?? null,
    now,
    leaseMs,
  };

  if (turnKind === 'auto-wake') {
    const gate = shouldSpendTurn(recordInputs);
    if (!gate.spend) {
      return {
        refusal: {
          spent: false,
          turnKind,
          reason: gate.reason,
          sweepLastSeenAt: gate.sweepLastSeenAt,
        },
      };
    }
    return {
      refusal: null,
      census,
      surface: gate.surface,
      reservation: companion
        ? { rev: companion.rev, reserveRecord: gate.reserveRecord, commitRecord: gate.nextRecord }
        : null,
    };
  }

  // Boot: a person asked for it, so the gate is never consulted.
  // buildTurnRecords throws on a null census, hence the guard.
  let reservation = null;
  if (census && companion) {
    const { reserveRecord, commitRecord } = buildTurnRecords(recordInputs);
    reservation = { rev: companion.rev, reserveRecord, commitRecord };
  }
  return { refusal: null, census, surface: undefined, reservation };
}

/**
 * Writes the buffered playbook, changing only `notes`. Retries once on any
 * write that does not land. Never throws.
 */
async function persistPlaybook({ store, instanceKey, urlKey, notes }) {
  try {
    let result;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // The first write may be the workspace's first, so seed before it.
      const envelope = attempt === 0
        ? await store.ensureSeeded(instanceKey, COMPANION_SEED_STATE)
        : await store.readCurrent(instanceKey);
      if (!envelope?.state) {
        console.error(`${LOG_PREFIX} playbook persist skipped, record has no state`, {
          instanceKey,
          urlKey,
        });
        return;
      }
      result = await store.advance(
        instanceKey,
        envelope.rev,
        { ...envelope.state, notes },
        { reason: 'flight-companion-playbook' },
      );
      if (result === true) return;
    }
    console.error(`${LOG_PREFIX} playbook persist did not land after retry`, {
      instanceKey,
      result,
    });
  } catch (error) {
    console.error(`${LOG_PREFIX} playbook persist threw`, { instanceKey, error });
  }
}

/**
 * Commits the census baseline if the stored reservation is still this turn's.
 * Not retried. Never throws.
 */
async function commitBaseline({ store, instanceKey, urlKey, reservation, bufferedPlaybook }) {
  try {
    // Use the current rev rather than the reserved rev plus one: the store does
    // not bump rev on identical writes, and a playbook write may have landed
    // while the model was running.
    const envelope = await store.readCurrent(instanceKey);
    if (!envelope) {
      console.error(`${LOG_PREFIX} commit skipped, instance vanished`, { instanceKey });
      return;
    }
    if (!envelope.state) {
      console.error(`${LOG_PREFIX} commit skipped, record has no state`, { instanceKey, urlKey });
      return;
    }

    const ownId = reservation.reserveRecord?.reservationId;
    if (!ownId || envelope.state.reservationId !== ownId) {
      console.error(`${LOG_PREFIX} commit skipped, reservation no longer ours`, {
        instanceKey,
        urlKey,
      });
      return;
    }

    // The commit record was built before the model call, so its own notes may
    // be stale and must not be written back.
    const notes = bufferedPlaybook !== undefined
      ? bufferedPlaybook
      : envelope.state.notes || '';
    const result = await store.advance(
      instanceKey,
      envelope.rev,
      { ...reservation.commitRecord, notes },
      { reason: 'flight-companion-commit' },
    );
    if (result !== true) {
      console.error(`${LOG_PREFIX} commit advance() did not land`, { instanceKey, result });
    }
  } catch (error) {
    console.error(`${LOG_PREFIX} commit write threw`, { instanceKey, error });
  }
}

/**
 * Runs one turn.
 *
 * Resolves to `{ spent: true, turnKind }` once the model call has completed, or
 * `{ spent: false, turnKind, reason?, sweepLastSeenAt? }` if the turn was
 * refused before any model call. Setup and model errors reject to the caller,
 * leaving any reservation to expire.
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
  const { observerStateStore: store, workspacePreferencesStore, chatClient } = deps;
  const { urlKey } = workspace;
  const isUserInitiated = turnKind === 'user-initiated';
  const isAutoWake = turnKind === 'auto-wake';

  const playbookKey = `companion:v1:${urlKey}`;
  const instanceKey = `${playbookKey}${instanceKeySuffix}`;
  const sweepKey = `sweep:v1:${urlKey}`;

  const now = deps.now ? deps.now() : Date.now();

  // One normalised value feeds both the lease and the model call, so the two
  // cannot disagree.
  const maxIterations = isPositiveInteger(budget?.maxIterations) ? budget.maxIterations : null;
  const maxTokens = isPositiveInteger(budget?.maxTokens) ? budget.maxTokens : DEFAULT_MAX_TOKENS;

  // --- Gate and record building ---

  const prepared = await prepareTurn({
    store,
    turnKind,
    instanceKey,
    sweepKey,
    now,
    leaseMs: deriveReservationLeaseMs(maxIterations),
  });
  if (prepared.refusal) return prepared.refusal;
  const { surface, reservation } = prepared;

  // --- Caller's last chance to refuse ---

  const callerRefusal = await onBeforeSpend?.();
  if (callerRefusal) return { spent: false, turnKind, ...callerRefusal };

  // --- Reservation ---

  if (reservation) {
    const reserved = await store.advance(
      instanceKey,
      reservation.rev,
      reservation.reserveRecord,
      { reason: 'agent-turn' },
    );
    if (reserved !== true) {
      if (reserved === null) {
        console.error(`${LOG_PREFIX} advance() backend error`, { instanceKey });
        return { spent: false, turnKind, reason: 'advance-error' };
      }
      return { spent: false, turnKind, reason: 'lost-race' };
    }
  }

  onStreamStart?.();

  // --- Remaining reads and model resolution ---

  const useExplicitModel = Boolean(model) && !isFreeTier;
  const [census, playbookEnvelope, modelId] = await Promise.all([
    // Orientation only for user-initiated turns. Boot and auto-wake keep the
    // census they already read, even if it was null.
    isUserInitiated && store ? store.readCurrent(sweepKey) : prepared.census,
    store ? store.readCurrent(playbookKey) : null,
    useExplicitModel
      ? model
      : resolveAiOperationModel({
        urlKey,
        workspacePreferencesStore,
        forceDefault: Boolean(isFreeTier),
        opKind,
      }),
  ]);
  const playbook = playbookEnvelope?.state?.notes || null;

  // --- Prompt ---

  const censusSeedText = deps.buildMessages && !deps.buildCensusSeedText
    ? null
    : deps.buildCensusSeedText(census);
  const promptInputs = { history, message, censusSeedText, now, turnKind, playbook };
  const messages = deps.buildMessages
    ? deps.buildMessages(promptInputs)
    : buildFlightCompanionMessages({ ...promptInputs, timeZone });

  // --- Event forwarding ---

  const proposedCallIds = new Set();
  let runningUsage = null;
  let doneSeen = false;

  const emit = (type, data) => {
    if (data?.usage) runningUsage = sumUsage(runningUsage, data.usage);

    if (type === 'done') {
      doneSeen = true;
      const doneData = { ...data, model: modelId };
      if (runningUsage) doneData.usage = runningUsage;
      if (isAutoWake) doneData.surface = surface;
      onEvent(type, doneData);
      return;
    }

    if (type === 'tool' && data?.phase === 'result' && proposedCallIds.has(data.id)) {
      onEvent(type, { ...data, phase: 'proposed' });
      return;
    }

    onEvent(type, data);
  };

  // --- Model call ---

  // undefined means "no write"; an empty string is a real write that clears.
  let bufferedPlaybook;

  const callMeta = { urlKey, feature: opKind, issueIdentifier };
  if (via) callMeta.via = via;

  const chatOptions = {
    apiKey,
    model: modelId,
    maxTokens,
    callMeta,
    signal,
    allowPartial: true,
  };

  if (isToolCapableModel(modelId)) {
    // Auto-wake and boot turns read text anyone can author, so they must never
    // write the playbook. Without a store a write could not be saved, so the
    // tool is not offered then either.
    const playbookWritable = Boolean(allowPlaybookWrite && isUserInitiated && store);

    const catalog = deps.createToolCatalog({
      provider: await deps.getProvider(workspace),
      scope: await deps.getScope(workspace),
      urlKey,
      workspaceId: workspace.id,
      workspacePreferencesStore,
      recordsStore: deps.recordsStore ?? null,
      dispatchQueueStore: deps.dispatchQueueStore,
      agentStatusStore: deps.agentStatusStore,
      proxyTokenStore: deps.proxyTokenStore,
      runIsTerminal: deps.runIsTerminal,
      baseUrl: deps.baseUrl ?? null,
      dispatchedBy: deps.dispatchedBy ?? null,
      resolveCanonicalAccountId: deps.resolveCanonicalAccountId ?? null,
      listPeople: deps.listPeople ?? null,
      scopeByTier: deps.scopeByTier,
      includeTiers: deps.includeTiers,
      includeTools: deps.includeTools,
      enqueueGuard: deps.enqueueGuard,
      installationTokenFor: deps.installationTokenFor,
      followUpEnabled: true,
      followUpMode: followUpMode ?? (isUserInitiated ? 'execute' : 'propose'),
      personTurn: personTurn === true,
      playbookEnabled: playbookWritable,
      onRemember: playbookWritable
        ? (value) => { bufferedPlaybook = value; }
        : undefined,
    });

    const executeTool = async (call) => {
      const result = await catalog.executeTool(call);
      if (call.name === 'send_follow_up' && result?.proposed === true) {
        // Mark only after onProposal succeeds: if it throws, the call must
        // surface as a tool error and not as a proposal.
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

  // --- Post-turn writes: failures are logged and never reach the caller ---

  if (bufferedPlaybook !== undefined && doneSeen && !isClientGone()) {
    await persistPlaybook({
      store,
      instanceKey: playbookKey,
      urlKey,
      notes: bufferedPlaybook,
    });
  }

  if (reservation && doneSeen && !isClientGone()) {
    await commitBaseline({ store, instanceKey, urlKey, reservation, bufferedPlaybook });
  }

  return { spent: true, turnKind };
}
```

I haven't run this or tested it against the project. These are the choices I made where the definition was open:

- **Playbook without a store:** if `observerStateStore` is missing, a user-initiated turn gets `playbookEnabled: false`. Otherwise the model could tell someone it had saved a note that can't be stored.
- **Invalid `maxTokens`:** anything that isn't a positive integer falls back to 1500, not just a missing value.
- **Null census:** `buildCensusSeedText` is still called with `null` when there is no census, so it needs to handle that.
- **Provider and scope:** `getProvider` and `getScope` are awaited, so they can be sync or async. They and the tool catalog are skipped for models that can't use tools.
- **Missing `onProposal`:** a proposed follow-up is still sent out with `phase: 'proposed'` if the caller gave no handler.