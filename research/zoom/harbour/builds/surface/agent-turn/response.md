```js
// lib/agent-turn.js
//
// Runs one companion chat turn: gate, reservation, model choice, tool catalog,
// streaming and post-turn commit. Knows nothing about HTTP: output leaves
// through `onEvent`, refusals come back as return values.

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

const TURN_KINDS = new Set(['user-initiated', 'auto-wake', 'boot']);

/** Attempts at a compare-and-swap that may lose to an unrelated write. */
const MAX_CAS_ATTEMPTS = 4;

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Adds two usage payloads field by field. Numbers are summed, nested detail
 * objects are summed recursively, and for anything else the later value wins.
 *
 * @param {object|null|undefined} a
 * @param {object|null|undefined} b
 * @returns {object|null} a new object, or null when both inputs are absent
 */
export function sumUsage(a, b) {
  if (!a && !b) return null;

  const total = { ...a };
  for (const [field, value] of Object.entries(b ?? {})) {
    const previous = total[field];
    if (value === null || value === undefined) {
      total[field] = previous ?? value;
    } else if (typeof previous === 'number' && typeof value === 'number') {
      total[field] = previous + value;
    } else if (isPlainObject(previous) && isPlainObject(value)) {
      total[field] = sumUsage(previous, value);
    } else {
      total[field] = value;
    }
  }
  return total;
}

/**
 * The playbook (`notes`) shares a document with the reservation, and may be
 * written while a turn is in flight. Gate records are built from an earlier
 * snapshot, so every record write carries over the notes stored right now.
 */
function withCurrentNotes(record, currentState) {
  return currentState && 'notes' in currentState
    ? { ...record, notes: currentState.notes }
    : record;
}

/**
 * Replaces our reservation with `record`, provided we still hold it.
 *
 * Re-reads instead of reusing the reserved rev, because a playbook write during
 * the turn bumps the rev without affecting the reservation. Never throws: by
 * the time this runs, the turn's outcome is already decided, and an unsettled
 * reservation simply expires with its lease.
 */
async function settleReservation({ store, reservation, record, reason }) {
  const { key, reservationId } = reservation;
  try {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const current = await store.readCurrent(key);
      if (!current) break;
      // Our lease lapsed and another turn took over; the document is theirs.
      if (current.state?.reservationId !== reservationId) return false;

      const written = await store.advance(
        key,
        current.rev,
        withCurrentNotes(record, current.state),
        { reason },
      );
      if (written === true) return true;
      if (written !== false) break; // backend error
    }
    console.warn(`[agent-turn] ${reason} not written for ${key}; lease will expire`);
  } catch (err) {
    console.warn(`[agent-turn] ${reason} failed for ${key}:`, err);
  }
  return false;
}

/** Builds the function the catalog uses to save the workspace playbook. */
function createPlaybookWriter(store, key) {
  return async function writePlaybook(notes) {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const envelope = await store.ensureSeeded(key, COMPANION_SEED_STATE);
      if (!envelope) return { ok: false, reason: 'state-unavailable' };

      // Spread the live state so an in-flight reservation survives the write.
      const written = await store.advance(
        key,
        envelope.rev,
        { ...envelope.state, notes },
        { reason: 'playbook-write' },
      );
      if (written === true) return { ok: true };
      if (written !== false) return { ok: false, reason: 'state-unavailable' };
    }
    return { ok: false, reason: 'conflict' };
  };
}

/** Wraps the catalog's executor so proposed follow-ups reach the caller. */
function createToolExecutor(catalog, onProposal) {
  return async function executeTool(call) {
    const result = await catalog.executeTool(call);
    if (result?.proposed !== true || !onProposal) return result;

    try {
      await onProposal(result);
    } catch (err) {
      console.warn('[agent-turn] onProposal failed:', err);
      // Without this the model would tell the person about a proposal they
      // will never be shown.
      return { error: 'The follow-up could not be presented for approval.' };
    }
    return result;
  };
}

/**
 * Decides whether an unattended turn may run, and builds its records.
 * Auto-wakes go through the spend gate; boots always run if there is a census.
 */
function decideGatedTurn({ turnKind, census, companionState, now, leaseMs }) {
  const input = {
    currentCensusDoc: census,
    companionDoc: companionState,
    now,
    leaseMs,
  };

  if (turnKind === 'auto-wake') {
    const verdict = shouldSpendTurn(input);
    return {
      spend: verdict.spend,
      reason: verdict.reason,
      sweepLastSeenAt: verdict.sweepLastSeenAt,
      reserveRecord: verdict.reserveRecord,
      commitRecord: verdict.nextRecord,
    };
  }

  // buildTurnRecords throws on a null census, and there is nothing to brief on.
  if (!census) return { spend: false, reason: 'no-census' };
  return { spend: true, ...buildTurnRecords(input) };
}

/**
 * Runs one companion turn.
 *
 * User-initiated turns are never gated and take no reservation. Auto-wake and
 * boot turns must win a reservation first, and fail closed when state storage
 * is unavailable.
 *
 * `spent: true` means the model call ran; if the client reported a failure via
 * an `error` event instead of throwing, `reason` is `'stream-error'`. Errors
 * thrown by the model call propagate. In both cases the census baseline stays
 * put, and the lease acts as a back-off before the next attempt.
 *
 * @returns {Promise<{ spent: boolean, turnKind: string, reason?: string, sweepLastSeenAt?: * }>}
 */
export async function runAgentTurn({
  workspace,
  turnKind,
  message = null,
  history = [],
  apiKey,
  isFreeTier = false,
  model = null,
  followUpMode = turnKind === 'user-initiated' ? 'execute' : 'propose',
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
  if (!TURN_KINDS.has(turnKind)) {
    throw new TypeError(`runAgentTurn: unknown turnKind "${turnKind}"`);
  }

  const { observerStateStore: store, workspacePreferencesStore, chatClient } = deps;
  const { urlKey } = workspace;
  const now = deps.now ? deps.now() : Date.now();
  const maxIterations = budget?.maxIterations ?? null;
  const maxTokens = budget?.maxTokens ?? null;

  const playbookKey = `companion:v1:${urlKey}`;
  const instanceKey = `${playbookKey}${instanceKeySuffix}`;
  const censusKey = `sweep:v1:${urlKey}`;

  const isGated = turnKind !== 'user-initiated';
  const isAbandoned = () => Boolean(signal?.aborted) || isClientGone();

  // --- Load state ---------------------------------------------------------

  const [census, instanceEnvelope, separatePlaybookEnvelope] = await Promise.all([
    store.readCurrent(censusKey),
    isGated ? store.ensureSeeded(instanceKey, COMPANION_SEED_STATE) : null,
    // A gated turn with no suffix already loads this document above.
    isGated && instanceKey === playbookKey ? null : store.readCurrent(playbookKey),
  ]);
  const playbookEnvelope =
    isGated && instanceKey === playbookKey ? instanceEnvelope : separatePlaybookEnvelope;
  const playbook = playbookEnvelope?.state?.notes ?? null;

  // --- Gate and reserve ---------------------------------------------------

  let decision = null;
  let reservation = null;

  const finish = (spent, reason) => {
    const result = { spent, turnKind };
    if (reason) result.reason = reason;
    if (decision?.sweepLastSeenAt !== undefined) {
      result.sweepLastSeenAt = decision.sweepLastSeenAt;
    }
    return result;
  };

  if (isGated) {
    if (!instanceEnvelope) return finish(false, 'state-unavailable');

    decision = decideGatedTurn({
      turnKind,
      census,
      companionState: instanceEnvelope.state,
      now,
      leaseMs: deriveReservationLeaseMs(maxIterations),
    });
    if (!decision.spend) return finish(false, decision.reason);

    const reserved = await store.advance(
      instanceKey,
      instanceEnvelope.rev,
      withCurrentNotes(decision.reserveRecord, instanceEnvelope.state),
      { reason: `${turnKind}-reserve` },
    );
    // A lost swap is not retried: the likely winner is another turn, and boot
    // has no gate that would notice that turn's lease on a second look.
    if (reserved === false) return finish(false, 'reservation-lost');
    if (reserved !== true) return finish(false, 'state-unavailable');

    reservation = {
      key: instanceKey,
      reservationId: decision.reserveRecord.reservationId,
    };
  }

  // Nothing was spent, so hand the slot back instead of waiting out the lease.
  const releaseReservation = async () => {
    if (!reservation) return;
    await settleReservation({
      store,
      reservation,
      record: instanceEnvelope.state,
      reason: `${turnKind}-release`,
    });
  };

  // --- Prepare the call ---------------------------------------------------
  // Everything that can fail or refuse happens before onStreamStart, so the
  // caller can still answer with a plain refusal or error until then.

  let streamFailed = false;
  const emit = (type, data) => {
    if (type === 'error') streamFailed = true;
    onEvent(type, data);
  };

  let startStream;
  try {
    const modelId =
      model && !isFreeTier
        ? model
        : await resolveAiOperationModel({
            urlKey,
            workspacePreferencesStore,
            forceDefault: isFreeTier,
            opKind,
          });

    const promptInput = {
      history,
      message,
      censusSeedText: deps.buildCensusSeedText ? deps.buildCensusSeedText(census) : '',
      now,
      turnKind,
      playbook,
    };
    const messages = deps.buildMessages
      ? deps.buildMessages(promptInput)
      : buildFlightCompanionMessages({ ...promptInput, timeZone });

    const options = {
      apiKey,
      model: modelId,
      signal,
      attribution: {
        opKind,
        urlKey,
        workspaceId: workspace.id,
        turnKind,
        issueIdentifier,
        via,
      },
      ...(maxTokens !== null && { maxTokens }),
    };

    if (isToolCapableModel(modelId)) {
      const [provider, scope] = await Promise.all([
        deps.getProvider(workspace),
        deps.getScope(workspace),
      ]);
      const catalog = deps.createToolCatalog({
        workspace,
        urlKey,
        provider,
        scope,
        followUpMode,
        personTurn,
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
        // Absent when writes are disallowed, so the catalog cannot offer them.
        ...(allowPlaybookWrite && {
          writePlaybook: createPlaybookWriter(store, playbookKey),
        }),
      });

      const toolOptions = {
        ...options,
        tools: catalog.tools,
        executeTool: createToolExecutor(catalog, onProposal),
        toolResultMaxCharsByTool: CHAT_TOOL_RESULT_BUDGETS,
        liveHopText,
        ...(maxIterations !== null && { maxIterations }),
        ...(concurrentReads && { concurrentTools: CONCURRENT_SAFE_TOOLS }),
      };
      startStream = () => chatClient.streamChatWithTools(messages, toolOptions, emit);
    } else {
      startStream = () => chatClient.streamChat(messages, options, emit);
    }

    if (isAbandoned()) {
      await releaseReservation();
      return finish(false, 'client-gone');
    }

    // Last, because it may consume quota: only a turn that is otherwise ready
    // to run should be charged for.
    const refusal = await onBeforeSpend?.();
    if (refusal) {
      await releaseReservation();
      return finish(false, refusal.reason);
    }

    onStreamStart?.();
  } catch (err) {
    await releaseReservation();
    throw err;
  }

  // --- Stream -------------------------------------------------------------

  await startStream();

  // --- Commit -------------------------------------------------------------
  // Advance the baseline only if the person could have seen the result;
  // otherwise the same news should come up again on a later turn.

  if (reservation && !streamFailed && !isAbandoned()) {
    await settleReservation({
      store,
      reservation,
      record: decision.commitRecord,
      reason: `${turnKind}-commit`,
    });
  }

  return finish(true, streamFailed ? 'stream-error' : decision?.reason);
}
```

I haven't run this, and a few names weren't in the definition, so check them against the existing project:

- **Chat client options:** I used `apiKey`, `model`, `signal`, `maxTokens`, `maxIterations`, `tools`, `executeTool`, `liveHopText` and a nested `attribution` object. Only `toolResultMaxCharsByTool` and `concurrentTools` came from the definition. A mismatch in `attribution` could silently lose cost tagging.
- **Playbook writes:** the catalog receives `writePlaybook(notes)`, which resolves to `{ ok, reason? }`. It is left out when `allowPlaybookWrite` is false.
- **Catalog identity options:** I also pass `workspace` and `urlKey`.

I made these behaviour choices where the definition was open:

- **User-initiated turns:** they skip the gate and take no reservation.
- **Boot without a census:** the turn is refused with `no-census`.
- **Storage errors:** auto-wake and boot turns are refused if state can't be read or reserved.
- **Refusal or error before the model call:** the reservation is released.
- **Failed or abandoned streams:** the census baseline isn't advanced, so the news can come up again once the lease expires.
- **`error` events:** if the chat client emits one instead of throwing, the result is `spent: true` with reason `stream-error`.