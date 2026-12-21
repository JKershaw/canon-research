```js
// lib/dispatch-factory.js
//
// The single place where an external dispatch request becomes a queued dispatch
// item: refusal guards, routing, inheritance from the resumed row, prompt
// finalization, one enqueue. Store-internal writes (cascade aborts, wake
// follow-ups) do not come through here.

import { randomUUID } from 'node:crypto';

import {
  runRefusal,
  RUN_LIMIT_CODE,
  RUN_LIMIT_UNVERIFIED_CODE,
} from './plan-allowance.js';
import { effectiveDispatchKind } from './dispatch-kind.js';
import {
  resolveDispatchDefaultsWithSources,
  resolveRoutingFromConfig,
} from './workspace-preferences.js';
import { effortAppliesTo } from './model-routing.js';
import { applyDefaultDispatchHarness, DEFAULT_DISPATCH_HARNESS } from './proxy-preamble.js';
import { validateOpaqueDispatchField } from './dispatch-validation.js';
import { createTaskDoneCache } from './task-done-cache.js';
import { TERMINAL_TYPES } from './providers/models.js';
import { getConsumerLastSeenAt } from './consumer-poll-warning.js';
import { getJob, SURFACES } from './llm-jobs.js';
import { isHermeticTestToken } from './should-mock-ai.js';
import { ingestPersonComments } from './comment-ingest.js';
import { passIdFor, kickoffHeadingFor } from './run-identity.js';
import { isQueueLife } from './dispatch-fields.js';
import { judgesAs } from './records/check.js';

export { RUN_LIMIT_CODE, RUN_LIMIT_UNVERIFIED_CODE };

/** Deadline for each piece of ticket work done at dispatch. */
export const SEAT_TIMEOUT_MS = 3000;
/** How long a fresh dispatch blocks another of the same kind on the same ticket. */
export const DUPLICATE_DISPATCH_WINDOW_MS = 300000;

export const DUPLICATE_DISPATCH_CODE = 'DUPLICATE_DISPATCH';
export const BUDGET_EXHAUSTED_CODE = 'BUDGET_EXHAUSTED';
export const CLOSE_OUT_IS_THE_PERSONS_CODE = 'CLOSE_OUT_IS_THE_PERSONS';
export const RUN_STOPPED_CODE = 'RUN_STOPPED';
export const ANCHOR_TERMINAL_CODE = 'ANCHOR_TERMINAL';
export const JUDGING_RUN_NOT_FRESH_CODE = 'JUDGING_RUN_NOT_FRESH';

/** Default cache for the terminal-anchor guard; exported so the server can reset it. */
export const dispatchGuardTaskDoneCache = createTaskDoneCache();

const COMPOSED_RUN_MARKER_MAX_LENGTH = 200;
const UNSETTLED = Symbol('unsettled');

const ISSUE_FIELDS = ['issueId', 'issueIdentifier', 'issueTitle', 'issueUrl', 'issueSource'];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/**
 * The thunk's value if it settles within `ms`, else `fallback`. Never rejects:
 * a throw or a rejection also yields the fallback.
 */
export function valueWithin(thunk, ms, fallback = null) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    new Promise((settle) => settle(thunk()))
      .then(resolve, () => resolve(fallback))
      .finally(() => clearTimeout(timer));
  });
}

/** A trimmed non-empty string, or null. */
function clean(value) {
  if (typeof value !== 'string') return null;
  return value.trim() || null;
}

function isBlank(value) {
  return value === undefined || value === null || value === '';
}

function toEpochMs(now) {
  const value = typeof now === 'function' ? now() : now;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
}

function refusal(message, status, tag, body) {
  const err = new Error(message);
  err.status = status;
  err[tag] = body;
  return err;
}

function logLine(message, err) {
  console.log(`[dispatch] ${message}${err ? `: ${err?.message || err}` : ''}`);
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/**
 * A dispatched run is always an agent session. A kind naming some other sort of
 * job must not lend that job's model row to it, so it routes as if unnamed.
 */
function routingKindOf(kind) {
  if (!kind) return kind;
  const surface = getJob(kind)?.surface;
  return surface && surface !== SURFACES.AGENT_SESSION ? null : kind;
}

function readConfig(config, kind, harnessInForce) {
  if (!config) return {};
  const routing = harnessInForce
    ? resolveRoutingFromConfig(config, kind, { harnessInForce })
    : resolveRoutingFromConfig(config, kind);
  return routing || {};
}

/** The first [source, value] pair with a non-blank value. */
function firstOf(...candidates) {
  for (const [source, candidate] of candidates) {
    const value = clean(candidate);
    if (value) return { value, source };
  }
  return { value: null, source: 'none' };
}

/**
 * Resolve harness, model and effort through the layers
 * explicit > preset > anchor > workspace > fallback, reporting which one won.
 */
export async function resolveRoutingWithSources({
  urlKey,
  kind,
  model,
  harness,
  effort,
  preset = null,
  anchor = null,
  workspacePreferencesStore = null,
  applyDefaultHarness,
  settleHarness = false,
}) {
  const routingKind = routingKindOf(kind);
  const askedHarness = clean(harness);
  const anchorHarness = clean(anchor?.harness);
  const presetConfig = preset?.config || null;
  // A newly selected preset replaces the one the resumed row ran with. The
  // anchor's harness still counts: its session exists only on that harness.
  const anchorConfig = presetConfig ? null : anchor?.presetConfig || null;

  let presetLayer = readConfig(presetConfig, routingKind, askedHarness);
  let anchorLayer = readConfig(anchorConfig, routingKind, askedHarness || anchorHarness);

  let settled = firstOf(
    ['explicit', askedHarness],
    ['preset', presetLayer.harness],
    ['anchor', anchorHarness || anchorLayer.harness],
  );

  const workspace = workspacePreferencesStore
    ? await resolveDispatchDefaultsWithSources({
        urlKey,
        kind: routingKind,
        store: workspacePreferencesStore,
        harnessInForce: settled.value,
        settleHarness: settleHarness ? DEFAULT_DISPATCH_HARNESS : null,
      })
    : null;
  const workspaceValues = workspace?.values || {};
  const workspaceSource = (name) => workspace?.sources?.[name] || 'default';

  if (!settled.value) {
    settled = firstOf([workspaceSource('harness'), workspaceValues.harness]);
  }
  if (!settled.value && applyDefaultHarness) {
    settled = firstOf(['fallback', applyDefaultDispatchHarness(settled.value)]);
  }

  if (settleHarness) {
    // The harness is now known, so rows scoped to any other one drop out.
    const inForce = settled.value || DEFAULT_DISPATCH_HARNESS;
    presetLayer = readConfig(presetConfig, routingKind, inForce);
    anchorLayer = readConfig(anchorConfig, routingKind, inForce);
  }

  const pickedModel = firstOf(
    ['explicit', model],
    ['preset', presetLayer.model],
    ['anchor', anchorLayer.model],
    [workspaceSource('model'), workspaceValues.model],
  );
  let pickedEffort = firstOf(
    ['explicit', effort],
    ['preset', presetLayer.effort],
    ['anchor', anchorLayer.effort],
    [workspaceSource('effort'), workspaceValues.effort],
  );

  let effortNotApplied = null;
  if (pickedEffort.value && settled.value && !effortAppliesTo(settled.value)) {
    effortNotApplied = {
      requested: pickedEffort.value,
      harness: settled.value,
      layer: ['explicit', 'preset', 'anchor'].includes(pickedEffort.source)
        ? pickedEffort.source
        : 'workspace',
    };
    pickedEffort = { value: null, source: 'none' };
  }

  return {
    model: pickedModel.value,
    harness: settled.value,
    effort: pickedEffort.value,
    sources: {
      harness: settled.source,
      model: pickedModel.source,
      effort: pickedEffort.source,
    },
    ...(effortNotApplied ? { effortNotApplied } : {}),
  };
}

/** `resolveRoutingWithSources` without `sources`. */
export async function resolveRouting(args) {
  const { sources: _sources, ...routing } = await resolveRoutingWithSources(args);
  return routing;
}

// ---------------------------------------------------------------------------
// Guards: each returns quietly or throws a refusal
// ---------------------------------------------------------------------------

function assertComposedRunMarker(composedRunMarker) {
  if (composedRunMarker === undefined || composedRunMarker === null) return;
  const invalid = validateOpaqueDispatchField(composedRunMarker, 'composedRunMarker', {
    maxLength: COMPOSED_RUN_MARKER_MAX_LENGTH,
  });
  if (invalid) {
    throw refusal(
      invalid.error || 'composedRunMarker is invalid',
      400,
      'composedRunMarkerInvalid',
      { field: 'composedRunMarker' },
    );
  }
}

function assertJudgingRunIsFresh(kind, followUpTo) {
  if (!followUpTo || !judgesAs(kind)) return;
  throw refusal(
    `A ${kind} run has to start fresh; it cannot resume ${followUpTo}. Dispatch it without followUpTo.`,
    400,
    'judgingRunNotFresh',
    { code: JUDGING_RUN_NOT_FRESH_CODE, kind, followUpTo },
  );
}

async function assertRunsNotStopped({ store, urlKey, runIds }) {
  if (typeof store.isRunStopped !== 'function') return;
  for (const id of new Set(runIds.filter(Boolean))) {
    if (await store.isRunStopped(urlKey, id)) {
      throw refusal(
        `Run ${id} was stopped, so nothing more can be dispatched for it.`,
        409,
        'runStopped',
        { code: RUN_STOPPED_CODE, id },
      );
    }
  }
}

async function assertNotDuplicate({ store, urlKey, issueIdentifier, kind, nowMs }) {
  if (typeof store.findRecentFreshDispatch !== 'function') return;
  if (!issueIdentifier || !kind) return;

  let earlier = null;
  try {
    earlier = await store.findRecentFreshDispatch(urlKey, {
      issueIdentifier,
      kind,
      since: new Date(nowMs - DUPLICATE_DISPATCH_WINDOW_MS),
    });
  } catch (err) {
    // This guard is a convenience; failing to look is no reason to refuse work.
    logLine(`duplicate check failed for ${issueIdentifier}`, err);
  }
  if (!earlier) return;

  const parsedMs = new Date(earlier.dispatchedAt ?? NaN).getTime();
  const dispatchedMs = Number.isFinite(parsedMs) ? parsedMs : nowMs;
  const remainingMs = dispatchedMs + DUPLICATE_DISPATCH_WINDOW_MS - nowMs;
  const retryAfter = Math.max(1, Math.ceil(remainingMs / 1000));
  throw refusal(
    `${issueIdentifier} already had a ${kind} dispatch moments ago (${earlier.id}). ` +
      `Retry in ${retryAfter}s, or send force to dispatch anyway.`,
    409,
    'duplicateDispatch',
    {
      code: DUPLICATE_DISPATCH_CODE,
      id: earlier.id,
      issueIdentifier,
      kind,
      dispatchedAt: new Date(dispatchedMs).toISOString(),
      retryAfter,
    },
  );
}

async function assertRunAllowed(runGate, nowMs) {
  if (!runGate) return;
  let gate;
  try {
    gate = await runGate();
  } catch (err) {
    logLine('run allowance check failed', err);
  }
  // A gate that could not answer has not allowed the run.
  gate ??= { allowed: false, reason: 'unverified' };
  if (gate.allowed) return;
  const { status, body } = runRefusal(gate, nowMs);
  throw refusal(body?.error || 'Run limit reached', status, 'runLimit', body);
}

/** Returns the budget position including this dispatch, or null when unbounded. */
async function assertWithinTaskBudget({ store, urlKey, parent, reportsTo, issueIdentifier }) {
  const maxTasks = parent?.maxTasks;
  if (!Number.isFinite(maxTasks) || maxTasks < 0) return null;
  if (!issueIdentifier || typeof store.countDistinctTasksForRun !== 'function') return null;

  const { count, alreadyCounted } = await store.countDistinctTasksForRun(
    urlKey,
    reportsTo,
    issueIdentifier,
  );
  if (!alreadyCounted && count >= maxTasks) {
    throw refusal(
      `Run ${reportsTo} has used its budget of ${maxTasks} task(s); ${issueIdentifier} would be one more.`,
      409,
      'budgetExhausted',
      { code: BUDGET_EXHAUSTED_CODE, bound: 'tasks', count, maxTasks, reportsTo },
    );
  }
  return {
    bound: 'tasks',
    count: alreadyCounted ? count : count + 1,
    maxTasks,
    reportsTo,
  };
}

function isCloseOut(kind) {
  return typeof kind === 'string' && kind.toLowerCase().replace(/[^a-z]/g, '') === 'closeout';
}

/** A run given a stopping point leaves the close-out to the person. */
function assertCloseOutAllowed({ kind, parent, reportsTo, personOriginated }) {
  if (personOriginated || !parent?.stopAt || !isCloseOut(kind)) return;
  throw refusal(
    `Run ${reportsTo} was told to stop at ${parent.stopAt}; closing out is the person's to do.`,
    409,
    'closeOutRefusal',
    { code: CLOSE_OUT_IS_THE_PERSONS_CODE, reportsTo },
  );
}

/**
 * Refuse a composed run on a ticket that is already finished. Fails closed: a
 * check that errors, times out or cannot be made refuses with verified false.
 */
async function assertAnchorNotTerminal({
  urlKey,
  issueIdentifier,
  getWorkspaceAccessToken,
  fetchIssueContext,
  cache,
  timeoutMs,
}) {
  const readDone = async () => {
    if (typeof getWorkspaceAccessToken !== 'function' || typeof fetchIssueContext !== 'function') {
      throw new Error('no way to read the ticket was provided');
    }
    const token = await getWorkspaceAccessToken(urlKey);
    if (!token) throw new Error('no workspace access token');
    const context = await fetchIssueContext(token, issueIdentifier);
    const issue = context?.issue ?? context;
    const stateType = issue?.state?.type;
    if (!stateType) throw new Error('ticket state unavailable');
    return TERMINAL_TYPES.includes(stateType);
  };

  const done = await valueWithin(
    async () => {
      try {
        return await cache.get(`${urlKey}:${issueIdentifier}`, readDone);
      } catch (err) {
        logLine(`terminal check failed for ${issueIdentifier}`, err);
        return UNSETTLED;
      }
    },
    timeoutMs,
    UNSETTLED,
  );

  if (done === false) return;
  const verified = done !== UNSETTLED;
  throw refusal(
    verified
      ? `${issueIdentifier} is already finished, so the composed run was not dispatched.`
      : `Could not verify that ${issueIdentifier} is still open, so the composed run was not dispatched.`,
    409,
    'anchorTerminalRefusal',
    { code: ANCHOR_TERMINAL_CODE, issueIdentifier, verified },
  );
}

// ---------------------------------------------------------------------------
// Ticket work: best effort, bounded, never blocks a dispatch
// ---------------------------------------------------------------------------

async function ticketWork(label, timeoutMs, thunk) {
  const value = await valueWithin(
    async () => {
      try {
        return await thunk();
      } catch (err) {
        logLine(`${label} failed`, err);
        return null;
      }
    },
    timeoutMs,
    UNSETTLED,
  );
  if (value === UNSETTLED) {
    logLine(`${label} did not finish within ${timeoutMs}ms`);
    return null;
  }
  return value;
}

/** Resolves provider access at most once, however many pieces of work need it. */
function onceAccess(issueAccess) {
  let pending = null;
  return () => {
    pending ??= (async () => {
      if (typeof issueAccess !== 'function') return null;
      try {
        const access = await issueAccess();
        if (!access?.provider) return null;
        // A test token must never reach a real tracker.
        if (isHermeticTestToken(access.token) && !access.provider.testTransport) return null;
        return access;
      } catch (err) {
        logLine('issue access failed', err);
        return null;
      }
    })();
    return pending;
  };
}

/** Seat the ticket's task, then its comments and children. Returns the task id or null. */
async function seatTicket({ store, urlKey, ticket, issueAccess, childTickets, timeoutMs }) {
  const access = onceAccess(issueAccess);
  let taskId = null;

  if (typeof store.taskOnDispatch === 'function') {
    // Only a provider that can read the ticket is any use for seating it.
    const readableAccess = async () => {
      const found = await access();
      const provider = found?.provider;
      return provider?.issueDescription || provider?.fetchIssueContext ? found : null;
    };
    const seated = await ticketWork(`seating ${ticket}`, timeoutMs, () =>
      store.taskOnDispatch(urlKey, ticket, readableAccess),
    );
    if (seated?.problem) {
      const { problem } = seated;
      const detail = typeof problem === 'string' ? problem : JSON.stringify(problem);
      logLine(`seating ${ticket}: ${detail}`);
    }
    taskId = seated?.id ?? null;
  }

  const seatComments = async () => {
    const found = await access();
    if (typeof found?.provider?.fetchIssueComments !== 'function') return;
    const fetched = await found.provider.fetchIssueComments(found.token, ticket);
    const comments = Array.isArray(fetched) ? fetched : fetched?.comments;
    if (!Array.isArray(comments) || comments.length === 0) return;
    await ingestPersonComments({ urlKey, ticket, comments });
  };

  const seatChildren = async () => {
    const found = await access();
    if (!found) return;
    const children = await childTickets(urlKey, ticket, found);
    for (const child of Array.isArray(children) ? children : []) {
      if (child?.error) logLine(`seating a child of ${ticket} failed`, child.error);
    }
  };

  const work = [];
  if (typeof issueAccess === 'function') {
    work.push(ticketWork(`reading comments on ${ticket}`, timeoutMs, seatComments));
    if (typeof childTickets === 'function') {
      work.push(ticketWork(`seating children of ${ticket}`, timeoutMs, seatChildren));
    }
  }
  await Promise.all(work);

  return taskId;
}

// ---------------------------------------------------------------------------
// Inheritance
// ---------------------------------------------------------------------------

/** Fill what the request left out from the row it resumes. */
function inheritFields(fields, anchor) {
  const merged = { ...fields };
  if (!anchor) return merged;

  // The ticket is inherited whole or not at all, never mixed from two tickets.
  if (isBlank(merged.issueId) && isBlank(merged.issueIdentifier)) {
    for (const name of ISSUE_FIELDS) {
      if (isBlank(merged[name]) && !isBlank(anchor[name])) merged[name] = anchor[name];
    }
  }
  // The session being resumed lives in one place.
  for (const name of ['repo', 'target']) {
    if (isBlank(merged[name]) && !isBlank(anchor[name])) merged[name] = anchor[name];
  }
  // A resume does not shed the run's bounds; an explicit null lifts them.
  for (const name of ['stopAt', 'maxTasks']) {
    if (merged[name] === undefined && !isBlank(anchor[name])) merged[name] = anchor[name];
  }
  return merged;
}

async function readPreset({ dispatchPresetsStore, urlKey, presetId }) {
  if (!presetId || !dispatchPresetsStore) return null;
  const preset = await dispatchPresetsStore.get(urlKey, presetId);
  if (!preset) logLine(`preset ${presetId} not found; dispatching without it`);
  return preset || null;
}

async function readConsumerLastSeen({ dispatchTokenStore, proxyTokenStore, urlKey }) {
  if (!dispatchTokenStore && !proxyTokenStore) return null;
  try {
    return (await getConsumerLastSeenAt(dispatchTokenStore, urlKey, proxyTokenStore)) ?? null;
  } catch (err) {
    logLine('reading consumer last-seen failed', err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// The factory
// ---------------------------------------------------------------------------

/**
 * Guard, route, finalize and enqueue one dispatch. Resolves to the store's own
 * item, with `budgetPosition` or `effortNotApplied` attached where they apply.
 *
 * An abort skips every guard and all ticket work: stopping a run must not
 * depend on allowances, budgets or a reachable tracker.
 */
export async function createDispatchItem({
  store,
  urlKey,
  workspacePreferencesStore = null,
  dispatchPresetsStore = null,
  presetId = null,
  kind,
  model,
  harness,
  effort,
  terminal,
  applyDefaultHarness = true,
  settleHarness = false,
  prompt,
  finalizePrompt = null,
  fields = {},
  runGate = null,
  now = Date.now,
  composedRunMarker,
  getWorkspaceAccessToken,
  fetchIssueContext,
  guardTaskDoneCache = dispatchGuardTaskDoneCache,
  dispatchTokenStore = null,
  proxyTokenStore = null,
  issueAccess = null,
  seatTimeoutMs = null,
  personOriginated = false,
  heldWakeFor = null,
  resumesQuestion = null,
  queueLifeMs = null,
  childTickets = null,
}) {
  const requested = fields || {};
  const nowMs = toEpochMs(now);
  const timeoutMs =
    typeof seatTimeoutMs === 'number' && Number.isFinite(seatTimeoutMs) && seatTimeoutMs > 0
      ? seatTimeoutMs
      : SEAT_TIMEOUT_MS;

  const isAbort = Boolean(requested.abort);
  const fromPerson = personOriginated === true;
  const followUpTo = requested.followUpTo || null;
  const reportsTo = requested.reportsTo || null;
  const resolvedKind = effectiveDispatchKind({ kind, promptName: requested.promptName });

  // Malformed requests are refused before anything is read.
  if (!isAbort) {
    assertComposedRunMarker(composedRunMarker);
    assertJudgingRunIsFresh(resolvedKind, followUpTo);
  }

  const canReadRows = typeof store.getItemStatus === 'function';
  const anchor =
    followUpTo && canReadRows ? (await store.getItemStatus(urlKey, followUpTo)) || null : null;
  const row = inheritFields(requested, anchor);
  const issueIdentifier = row.issueIdentifier || null;

  let budgetPosition = null;
  if (!isAbort) {
    // A person may pick a stopped run back up; nothing else may.
    if (!fromPerson) {
      await assertRunsNotStopped({
        store,
        urlKey,
        runIds: [reportsTo, followUpTo, anchor?.passId],
      });
    }
    if (!followUpTo && !requested.force) {
      await assertNotDuplicate({ store, urlKey, issueIdentifier, kind: resolvedKind, nowMs });
    }
    await assertRunAllowed(runGate, nowMs);

    const parent =
      reportsTo && canReadRows ? (await store.getItemStatus(urlKey, reportsTo)) || null : null;
    budgetPosition = await assertWithinTaskBudget({
      store,
      urlKey,
      parent,
      reportsTo,
      issueIdentifier,
    });
    assertCloseOutAllowed({
      kind: resolvedKind,
      parent,
      reportsTo,
      personOriginated: fromPerson,
    });
    if (composedRunMarker && issueIdentifier) {
      await assertAnchorNotTerminal({
        urlKey,
        issueIdentifier,
        getWorkspaceAccessToken,
        fetchIssueContext,
        cache: guardTaskDoneCache || dispatchGuardTaskDoneCache,
        timeoutMs,
      });
    }
  }

  const preset = await readPreset({ dispatchPresetsStore, urlKey, presetId });
  const routing = await resolveRoutingWithSources({
    urlKey,
    kind: resolvedKind,
    model,
    harness,
    effort,
    preset,
    anchor,
    workspacePreferencesStore,
    applyDefaultHarness,
    settleHarness,
  });

  // Seated before the prompt is finalized, so the prompt can rely on the records.
  const [taskId, consumerLastSeenAt] = await Promise.all([
    !isAbort && issueIdentifier
      ? seatTicket({
          store,
          urlKey,
          ticket: issueIdentifier,
          issueAccess,
          childTickets,
          timeoutMs,
        })
      : null,
    readConsumerLastSeen({ dispatchTokenStore, proxyTokenStore, urlKey }),
  ]);

  const id = randomUUID();
  const passId = passIdFor({
    kind: resolvedKind,
    id,
    resumedPassId: anchor?.passId ?? null,
    followUpTo,
  });

  // Finalizing may mint tokens, so it happens only once nothing can refuse.
  const finalized = finalizePrompt
    ? (await finalizePrompt(routing.harness, resolvedKind, { id, passId })) || {}
    : { prompt };
  const storedPrompt =
    isAbort || typeof finalized.prompt !== 'string'
      ? finalized.prompt
      : kickoffHeadingFor(finalized.prompt, resolvedKind, followUpTo, id);

  // Resolved and server-set values are written after the spread, so nothing
  // arriving in `fields` can stand in for them.
  const item = await store.addItem(
    urlKey,
    {
      ...row,
      kind: resolvedKind,
      model: routing.model,
      harness: routing.harness,
      effort: routing.effort,
      terminal: clean(terminal) || clean(anchor?.terminal),
      prompt: storedPrompt,
      bootstrapToken: finalized.bootstrapToken ?? null,
      grantDeclaration: finalized.grantDeclaration ?? null,
      presetConfig: preset?.config ?? anchor?.presetConfig ?? null,
      presetName: preset ? (preset.name ?? null) : (anchor?.presetName ?? null),
      composedRunMarker: composedRunMarker || null,
      taskId,
      consumerLastSeenAt,
      personOriginated: fromPerson,
      heldWakeFor: heldWakeFor || null,
      resumesQuestion: resumesQuestion || null,
    },
    { id, passId, ...(isQueueLife(queueLifeMs) ? { lifeMs: queueLifeMs } : {}) },
  );

  if (item && budgetPosition) item.budgetPosition = budgetPosition;
  if (item && routing.effortNotApplied) item.effortNotApplied = routing.effortNotApplied;
  return item;
}
```

I haven't run this or checked it against the project's other files. Where the definition was open, I made these choices.

**Check against your store and callers**
- **Row field names:** I guessed `taskId`, `consumerLastSeenAt`, `presetConfig`, `presetName`, `personOriginated`, `heldWakeFor`, `resumesQuestion` and `composedRunMarker`. If `addItem` uses other names, change them in that one object.
- **Ticket arguments:** `taskOnDispatch`, `childTickets`, `fetchIssueComments` and `ingestPersonComments` all receive the issue identifier string.
- **Close-out:** the refusal applies when the kind is `close-out` or `closeout` and the `reportsTo` run has any `stopAt` value.
- **Marker length:** `composedRunMarker` is capped at 200 characters.

**Guard behaviour**
- **Aborts:** they skip every guard and all ticket work.
- **Person-sent dispatches:** they bypass the stopped-run and close-out refusals only.
- **`force`:** it bypasses only the duplicate guard.
- **Failed checks:** the terminal-anchor check and `runGate` refuse if they fail. A failed duplicate lookup is logged and the dispatch continues.

**Inheritance**
- **Resumed rows:** a resume also inherits the ticket, `repo`, `target`, `terminal`, `stopAt` and `maxTasks` when the request omits them. An explicit null lifts `stopAt` or `maxTasks`.
- **Presets:** a newly selected preset replaces the resumed row's preset entirely, rather than being merged with it.

**Known gap:** the duplicate and budget checks aren't atomic with `addItem`, so two simultaneous requests can both pass. Closing that gap needs a uniqueness check inside the store.