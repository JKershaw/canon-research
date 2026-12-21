```js
// lib/agent-turn.js
//
// Runs one companion chat turn: gate, reservation, model choice, tool catalog,
// streaming and post-turn commit. Knows nothing about HTTP: output leaves
// through `onEvent`, and refusals come back as return values.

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
const PLAYBOOK_WRITE_ATTEMPTS = 2;

const USER_INITIATED = 'user-initiated';
const AUTO_WAKE = 'auto-wake';
const BOOT = 'boot';
const TURN_KINDS = new Set([USER_INITIATED, AUTO_WAKE, BOOT]);

const companionKeyFor = (urlKey, suffix = '') => `companion:v1:${urlKey}${suffix}`;
const sweepKeyFor = (urlKey) => `sweep:v1:${urlKey}`;

const positiveIntegerOrNull = (value) => (Number.isInteger(value) && value > 0 ? value : null);

/**
 * Add two usage payloads field by field. Either may be null; the result is null
 * only when both are missing, and is never one of the inputs.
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

/** A `usage` frame may be the payload itself or wrap it as `{ usage }`. */
function usageFromFrame(data) {
  if (data == null || typeof data !== 'object') return null;
  return 'usage' in data ? data.usage : data;
}

/**
 * Gate the turn and build its records. User-initiated turns never come here.
 *
 * Returns `{ refusal }`, or `{ census, surface, reservation }` where
 * `reservation` is null when the turn should run without one.
 */
async function prepareGatedTurn({ turnKind, store, companionKey, sweepKey, now, leaseMs }) {
  const companion = await store.ensureSeeded(companionKey, COMPANION_SEED_STATE);
  const census = await store.readCurrent(sweepKey);

  if (turnKind === BOOT) {
    // A person asked for this turn, so the gate is not consulted. Without both
    // documents there is nothing to reserve against.
    if (!census || !companion) {
      return { census: census ?? null, reservation: null };
    }
    const { reserveRecord, commitRecord } = buildTurnRecords({
      currentCensusDoc: census,
      companionDoc: companion.state,
      now: now(),
      leaseMs,
    });
    return { census, reservation: { rev: companion.rev, reserveRecord, commitRecord } };
  }

  const gate = shouldSpendTurn({
    currentCensusDoc: census ?? null,
    companionDoc: companion?.state ?? null,
    now: now(),
    leaseMs,
  });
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
    census: census ?? null,
    surface: gate.surface,
    reservation: companion
      ? { rev: companion.rev, reserveRecord: gate.reserveRecord, commitRecord: gate.nextRecord }
      : null,
  };
}

/** Write the buffered playbook, changing only `notes`. Retries a failed write once. */
async function persistPlaybook({ store, playbookKey, notes }) {
  if (!store) {
    console.error(`[agent-turn] playbook not saved for ${playbookKey}: no observer state store`);
    return;
  }
  for (let attempt = 0; attempt < PLAYBOOK_WRITE_ATTEMPTS; attempt += 1) {
    // This may be the workspace's first write, so the first read also seeds.
    const envelope =
      attempt === 0
        ? await store.ensureSeeded(playbookKey, COMPANION_SEED_STATE)
        : await store.readCurrent(playbookKey);
    if (!envelope?.state) {
      console.error(`[agent-turn] playbook not saved for ${playbookKey}: no stored state`);
      return;
    }
    const written = await store.advance(
      playbookKey,
      envelope.rev,
      { ...envelope.state, notes },
      { reason: 'flight-companion-playbook' },
    );
    if (written === true) return;
  }
  console.error(`[agent-turn] playbook not saved for ${playbookKey}: write failed after a retry`);
}

/** Advance the census baseline, provided this turn still holds the reservation. */
async function commitBaseline({ store, companionKey, reservation, bufferedNotes }) {
  // Use the current rev, not reserved rev + 1: the store does not bump the rev
  // on identical writes, and a playbook write may have moved it.
  const current = await store.readCurrent(companionKey);
  const ownId = reservation.reserveRecord?.reservationId;
  if (!ownId || current?.state?.reservationId !== ownId) {
    console.error(
      `[agent-turn] baseline commit skipped for ${companionKey}: reservation no longer held`,
    );
    return;
  }
  // The notes inside commitRecord date from the gate read and may be stale.
  const notes = bufferedNotes !== undefined ? bufferedNotes : current.state.notes || '';
  const written = await store.advance(
    companionKey,
    current.rev,
    { ...reservation.commitRecord, notes },
    { reason: 'flight-companion-commit' },
  );
  if (written !== true) {
    console.error(`[agent-turn] baseline commit did not land for ${companionKey}`);
  }
}

/**
 * Run one companion chat turn.
 *
 * Resolves to `{ spent: true, turnKind }` once the model call has run to
 * completion, or `{ spent: false, turnKind, reason, ... }` when the turn was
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
  // Fail closed: a mistyped kind must not slip past the gate as an ungated turn.
  if (!TURN_KINDS.has(turnKind)) {
    throw new TypeError(`runAgentTurn: unknown turnKind ${JSON.stringify(turnKind)}`);
  }

  const { observerStateStore: store, workspacePreferencesStore, chatClient } = deps;
  const now = deps.now ?? (() => Date.now());
  const { urlKey } = workspace;
  const isUserInitiated = turnKind === USER_INITIATED;
  const isAutoWake = turnKind === AUTO_WAKE;

  const companionKey = companionKeyFor(urlKey, instanceKeySuffix);
  const playbookKey = companionKeyFor(urlKey);
  const sweepKey = sweepKeyFor(urlKey);

  // One normalised value feeds both the lease and the model call, so the two
  // can never disagree about how long the turn may run.
  const maxIterations = positiveIntegerOrNull(budget?.maxIterations);
  const maxTokens = positiveIntegerOrNull(budget?.maxTokens) ?? DEFAULT_MAX_TOKENS;

  // --- Gate and record building -------------------------------------------

  let census = null;
  let surface;
  let reservation = null;

  if (!isUserInitiated) {
    const prepared = await prepareGatedTurn({
      turnKind,
      store,
      companionKey,
      sweepKey,
      now,
      leaseMs: deriveReservationLeaseMs(maxIterations),
    });
    if (prepared.refusal) return prepared.refusal;
    ({ census, surface, reservation } = prepared);
  }

  // --- Caller's last word, then the reservation ---------------------------

  const callerRefusal = await onBeforeSpend?.();
  if (callerRefusal) return { spent: false, turnKind, ...callerRefusal };

  if (reservation) {
    const reserved = await store.advance(
      companionKey,
      reservation.rev,
      reservation.reserveRecord,
      { reason: 'agent-turn' },
    );
    if (reserved === null) {
      console.error(`[agent-turn] reservation write failed for ${companionKey}`);
      return { spent: false, turnKind, reason: 'advance-error' };
    }
    if (reserved !== true) return { spent: false, turnKind, reason: 'lost-race' };
  }

  onStreamStart?.();

  // --- Remaining reads and model resolution -------------------------------

  const readOptional = async (key) => (store || !isUserInitiated ? store.readCurrent(key) : null);
  const resolveModel = async () =>
    model && !isFreeTier
      ? model
      : resolveAiOperationModel({
          urlKey,
          workspacePreferencesStore,
          forceDefault: Boolean(isFreeTier),
          opKind,
        });

  const [censusEnvelope, playbookEnvelope, resolvedModel] = await Promise.all([
    // Gated turns already read the census; a null one is not read again.
    isUserInitiated ? readOptional(sweepKey) : census,
    readOptional(playbookKey),
    resolveModel(),
  ]);
  census = censusEnvelope ?? null;
  const playbook = playbookEnvelope?.state?.notes || null;

  // --- Prompt -------------------------------------------------------------

  const promptInput = { history, message, now: now(), turnKind, playbook };
  const messages = deps.buildMessages
    ? deps.buildMessages({
        ...promptInput,
        censusSeedText: deps.buildCensusSeedText ? deps.buildCensusSeedText(census) : null,
      })
    : buildFlightCompanionMessages({
        ...promptInput,
        censusSeedText: deps.buildCensusSeedText(census),
        timeZone,
      });

  // --- Event forwarding ---------------------------------------------------

  const proposedCallIds = new Set();
  let usageTotal = null;
  let doneSeen = false;

  const emit = (type, data) => {
    if (type === 'usage') {
      usageTotal = sumUsage(usageTotal, usageFromFrame(data));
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

  // --- Model call ---------------------------------------------------------

  // Undefined means "no write this turn"; an empty string clears the playbook.
  let bufferedNotes;

  const callMeta = { urlKey, feature: opKind, issueIdentifier };
  if (via) callMeta.via = via;

  const callOptions = {
    apiKey,
    model: resolvedModel,
    maxTokens,
    callMeta,
    signal,
    allowPartial: true,
  };

  if (isToolCapableModel(resolvedModel)) {
    // Auto-wake and boot turns read text that anyone can author, so they must
    // never be able to write the playbook.
    const playbookWritable = Boolean(allowPlaybookWrite) && isUserInitiated;

    const [provider, scope] = await Promise.all([
      deps.getProvider(workspace),
      deps.getScope(workspace),
    ]);

    const catalog = deps.createToolCatalog({
      provider,
      scope,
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
        ? (value) => {
            bufferedNotes = value;
          }
        : undefined,
    });

    const executeTool = async (call) => {
      const result = await catalog.executeTool(call);
      if (call.name === 'send_follow_up' && result?.proposed === true) {
        // Mark only after the caller has accepted the proposal. If it throws,
        // the call surfaces as a tool error rather than as a proposal.
        await onProposal?.(result);
        proposedCallIds.add(call.id);
      }
      return result;
    };

    const toolOptions = {
      ...callOptions,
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
    await chatClient.streamChat(messages, callOptions, emit);
  }

  // --- Post-turn writes ---------------------------------------------------
  // The reply is already out, so nothing below may fail the turn. Each step has
  // its own guard so that a playbook failure cannot block the baseline commit.

  try {
    if (bufferedNotes !== undefined && doneSeen && !isClientGone()) {
      await persistPlaybook({ store, playbookKey, notes: bufferedNotes });
    }
  } catch (err) {
    console.error(`[agent-turn] playbook persist failed for ${playbookKey}:`, err);
  }

  try {
    if (reservation && doneSeen && !isClientGone()) {
      await commitBaseline({ store, companionKey, reservation, bufferedNotes });
    }
  } catch (err) {
    console.error(`[agent-turn] baseline commit failed for ${companionKey}:`, err);
  }

  return { spent: true, turnKind };
}
```

I haven't run this or checked it against the rest of the project. These are the choices I made where the definition left room:

- **Unknown `turnKind`:** it throws a `TypeError`, so a typo can't become an ungated turn.
- **`usage` frame shape:** the definition doesn't say whether the frame is the payload itself or wraps it as `{ usage }`. Both are summed correctly, and the frame is forwarded untouched.
- **`getProvider` and `getScope`:** their results are awaited, so either can be sync or async. They are only called when the model can use tools.
- **`maxTokens`:** anything that isn't a positive integer falls back to 1500, not just a missing value.
- **No state store on a user-initiated turn:** the playbook tool is still offered, as the rules imply, but the write is logged as not saved.
- **Null census:** `buildCensusSeedText` is called with `null` in that case, so it needs to handle that.