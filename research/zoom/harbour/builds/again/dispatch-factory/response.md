```js
// lib/dispatch-factory.js
//
// The single place where an external dispatch request becomes a queued
// dispatch item: refusal guards, routing, inheritance from the resumed row,
// prompt finalization, then one enqueue. Store-internal writes (cascade
// aborts, wake follow-ups) do not come through here.
//
// Tests read this file as text. Keep every helper above createDispatchItem.

import { randomUUID } from 'node:crypto';

import { ingestPersonComments } from './comment-ingest.js';
import { getConsumerLastSeenAt } from './consumer-poll-warning.js';
import { isQueueLife } from './dispatch-fields.js';
import { effectiveDispatchKind } from './dispatch-kind.js';
import { validateOpaqueDispatchField } from './dispatch-validation.js';
import { getJob, SURFACES } from './llm-jobs.js';
import { effortAppliesTo } from './model-routing.js';
import { runRefusal } from './plan-allowance.js';
import { TERMINAL_TYPES } from './providers/models.js';
import { applyDefaultDispatchHarness, DEFAULT_DISPATCH_HARNESS } from './proxy-preamble.js';
import { judgesAs } from './records/check.js';
import { kickoffHeadingFor, passIdFor } from './run-identity.js';
import { isHermeticTestToken } from './should-mock-ai.js';
import { createTaskDoneCache } from './task-done-cache.js';
import { resolveDispatchDefaultsWithSources, resolveRoutingFromConfig } from './workspace-preferences.js';

export { RUN_LIMIT_CODE, RUN_LIMIT_UNVERIFIED_CODE } from './plan-allowance.js';

/** Deadline for each piece of ticket work done at dispatch. */
export const SEAT_TIMEOUT_MS = 3000;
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

// Only the server may set these, so a caller's copy in `fields` is dropped.
const SERVER_ONLY_FIELDS = new Set([
  'grantDeclaration',
  'grantRefusal',
  'personOriginated',
  'heldWakeFor',
  'resumesQuestion',
  'passId',
  '_id',
]);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isBlank(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

function presentOrNull(value) {
  return isBlank(value) ? null : value;
}

function firstPresent(...values) {
  return values.find((value) => !isBlank(value)) ?? null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function hasMethod(target, name) {
  return typeof target?.[name] === 'function';
}

function errorText(error) {
  try {
    return String(error?.message || error);
  } catch {
    return 'unknown error';
  }
}

function epochMs(now) {
  const value = typeof now === 'function' ? now() : now;
  const ms = value instanceof Date ? value.getTime() : value;
  return typeof ms === 'number' && Number.isFinite(ms) ? ms : Date.now();
}

/** An optional read: a throw, a rejection or an undefined answer all become null. */
async function readOrNull(thunk) {
  try {
    return (await thunk()) ?? null;
  } catch {
    return null;
  }
}

function refusal(message, status, tag, body) {
  return Object.assign(new Error(message), { status, [tag]: body });
}

/**
 * Run a thunk against a deadline. Never rejects. The timer is deliberately not
 * unref'd: the process must stay alive until the deadline has been reported.
 * Both outcomes of the work are handled, so a late rejection is never unhandled.
 */
function settleWithin(thunk, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ status: 'timeout' }), ms);
    new Promise((start) => start(thunk())).then(
      (value) => {
        clearTimeout(timer);
        resolve({ status: 'done', value });
      },
      (error) => {
        clearTimeout(timer);
        resolve({ status: 'failed', error });
      },
    );
  });
}

/** The thunk's value if it settles within `ms`, else `fallback`. Never rejects. */
export async function valueWithin(thunk, ms, fallback = null) {
  const outcome = await settleWithin(thunk, ms);
  return outcome.status === 'done' ? outcome.value : fallback;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/** The first non-blank candidate from a list of [source, value] pairs. */
function pickFirst(candidates) {
  for (const [source, value] of candidates) {
    if (!isBlank(value)) return { value, source };
  }
  return { value: null, source: 'none' };
}

function configRouting(config, kind, options) {
  if (!config) return {};
  const routing = options
    ? resolveRoutingFromConfig(config, kind, options)
    : resolveRoutingFromConfig(config, kind);
  return routing ?? {};
}

async function readWorkspaceDefaults({ urlKey, kind, store, harnessInForce, settling }) {
  const defaults = store
    ? await readOrNull(() => resolveDispatchDefaultsWithSources({
      urlKey,
      kind,
      store,
      harnessInForce,
      settleHarness: settling ? DEFAULT_DISPATCH_HARNESS : null,
    }))
    : null;
  return { values: defaults?.values ?? {}, sources: defaults?.sources ?? {} };
}

function orWorkspace(pick, workspace, field) {
  if (!isBlank(pick.value) || !workspace) return pick;
  return pickFirst([[workspace.sources[field] ?? 'default', workspace.values[field]]]);
}

function orDefaultHarness(pick) {
  if (!isBlank(pick.value)) return pick;
  return pickFirst([['fallback', applyDefaultDispatchHarness(null)]]);
}

/**
 * Resolve model, harness and effort separately, reporting which tier supplied
 * each: explicit, selected preset, anchor, workspace defaults, then nothing.
 */
export async function resolveRoutingWithSources({
  urlKey,
  kind,
  model,
  harness,
  effort,
  preset,
  anchor,
  workspacePreferencesStore,
  applyDefaultHarness,
  settleHarness = false,
}) {
  const presetConfig = preset?.config ?? null;
  const anchorConfig = anchor?.presetConfig ?? null;
  const settling = Boolean(settleHarness && applyDefaultHarness);
  const workspaceArgs = { urlKey, kind, store: workspacePreferencesStore, settling };
  let workspace = null;

  // Harness first, because it decides which config rows may supply the rest.
  let harnessPick = pickFirst([
    ['explicit', harness],
    ['preset', configRouting(presetConfig, kind).harness],
    ['anchor', configRouting(anchorConfig, kind).harness],
    ['anchor', anchor?.harness],
  ]);
  if (isBlank(harnessPick.value)) {
    workspace = await readWorkspaceDefaults({ ...workspaceArgs, harnessInForce: null });
    harnessPick = orWorkspace(harnessPick, workspace, 'harness');
  }
  if (settling) harnessPick = orDefaultHarness(harnessPick);

  // Unless settling, a blank harness stays blank here: the default filled in
  // below must not count as an explicit choice of that harness.
  const harnessInForce = harnessPick.value;
  const fromPreset = configRouting(presetConfig, kind, { harnessInForce });
  const fromAnchor = configRouting(anchorConfig, kind, { harnessInForce });
  let modelPick = pickFirst([
    ['explicit', model],
    ['preset', fromPreset.model],
    ['anchor', fromAnchor.model],
  ]);
  let effortPick = pickFirst([
    ['explicit', effort],
    ['preset', fromPreset.effort],
    ['anchor', fromAnchor.effort],
  ]);
  if (!workspace && (isBlank(modelPick.value) || isBlank(effortPick.value))) {
    workspace = await readWorkspaceDefaults({ ...workspaceArgs, harnessInForce });
  }
  modelPick = orWorkspace(modelPick, workspace, 'model');
  effortPick = orWorkspace(effortPick, workspace, 'effort');

  if (applyDefaultHarness) harnessPick = orDefaultHarness(harnessPick);

  let effortNotApplied = null;
  if (effortPick.value !== null && harnessPick.value !== null && !effortAppliesTo(harnessPick.value)) {
    effortNotApplied = {
      requested: effortPick.value,
      harness: harnessPick.value,
      layer: ['explicit', 'preset', 'anchor'].includes(effortPick.source) ? effortPick.source : 'workspace',
    };
    effortPick = { value: null, source: 'none' };
  }

  return {
    model: modelPick.value,
    harness: harnessPick.value,
    effort: effortPick.value,
    sources: {
      harness: harnessPick.source,
      model: modelPick.source,
      effort: effortPick.source,
    },
    ...(effortNotApplied ? { effortNotApplied } : {}),
  };
}

/** resolveRoutingWithSources without the `sources`. */
export async function resolveRouting(args) {
  const { sources: _sources, ...routing } = await resolveRoutingWithSources(args);
  return routing;
}

// ---------------------------------------------------------------------------
// Refusal guards
// ---------------------------------------------------------------------------

/** A run that judges work must start fresh, never inside an earlier session. */
function guardJudgingRun({ kind, abort, followUpTo }) {
  if (abort || followUpTo === null || !judgesAs(kind)) return;
  throw refusal(
    `A ${kind} run judges work, so it must start in a fresh session from its template alone, never as a follow-up: start it with POST /api/proxy/recommend-and-dispatch {"issueIdentifier": "<id>", "kind": "${kind}"} and no followUpTo`,
    400,
    'judgingRunNotFresh',
    { code: JUDGING_RUN_NOT_FRESH_CODE, kind, followUpTo },
  );
}

/**
 * Refuse work for a stopped run. Returns true only when a person's forced
 * follow-up was let into a run that really is stopped.
 */
async function guardStoppedRun({ store, urlKey, kind, abort, force, reportsTo, followUpTo, personOriginated }) {
  if (abort || !hasMethod(store, 'isRunStopped')) return false;

  let stoppedId = null;
  for (const runId of new Set([reportsTo, followUpTo])) {
    if (isBlank(runId)) continue;
    // Only an exact `true` is a stop; a failed read admits.
    if ((await readOrNull(() => store.isRunStopped(urlKey, runId))) === true) {
      stoppedId = runId;
      break;
    }
  }
  if (stoppedId === null) return false;
  if (personOriginated === true && force && reportsTo === null && kind !== 'wake') return true;

  throw refusal(
    'The run was stopped and takes no more work. Start a new run instead.',
    409,
    'runStopped',
    { code: RUN_STOPPED_CODE, id: stoppedId },
  );
}

async function guardDuplicate({ store, urlKey, kind, fresh, force, ticket, nowMs }) {
  if (!fresh || force || ticket === null || !hasMethod(store, 'findRecentFreshDispatch')) return;

  const earlier = await readOrNull(() => store.findRecentFreshDispatch(urlKey, {
    issueIdentifier: ticket,
    kind,
    since: new Date(nowMs - DUPLICATE_DISPATCH_WINDOW_MS),
  }));
  if (isBlank(earlier?.dispatchedAt)) return;
  const dispatchedMs = new Date(earlier.dispatchedAt).getTime();
  if (!Number.isFinite(dispatchedMs)) return;

  const secondsLeft = Math.ceil((dispatchedMs + DUPLICATE_DISPATCH_WINDOW_MS - nowMs) / 1000);
  throw refusal(
    'A dispatch for this issue and kind was created moments ago',
    409,
    'duplicateDispatch',
    {
      code: DUPLICATE_DISPATCH_CODE,
      id: earlier.id,
      issueIdentifier: ticket,
      kind,
      dispatchedAt: new Date(dispatchedMs).toISOString(),
      retryAfter: Math.min(DUPLICATE_DISPATCH_WINDOW_MS / 1000, Math.max(1, secondsLeft)),
    },
  );
}

/** Fails closed: a gate that cannot answer is refused as unverified. */
async function guardRunLimit({ runGate, kind, fresh, cascade, reportsTo, nowMs }) {
  if (runGate === null || runGate === undefined) return;
  if (!fresh || cascade || reportsTo !== null || kind === 'wake') return;

  const gate = await readOrNull(() => runGate());
  if (gate?.allowed === true) return;
  const { status, body } = runRefusal(gate, nowMs);
  throw refusal(body.error, status, 'runLimit', body);
}

/** Returns the budget position including this task, or null when no budget applies. */
async function guardTaskBudget({ store, urlKey, run, reportsTo, ticket }) {
  const maxTasks = run?.maxTasks;
  if (typeof maxTasks !== 'number' || !(maxTasks >= 1)) return null;

  const tally = await readOrNull(() => store.countDistinctTasksForRun(urlKey, reportsTo, ticket));
  const count = tally?.count;
  if (typeof count !== 'number' || !Number.isFinite(count)) {
    throw refusal(
      'Could not verify the task budget for this run',
      409,
      'budgetExhausted',
      { code: BUDGET_EXHAUSTED_CODE, bound: 'tasks', count: null, maxTasks, reportsTo },
    );
  }
  if (tally.alreadyCounted) return { tasks: { count, maxTasks } };
  if (count >= maxTasks) {
    throw refusal(
      `This run's task budget (${maxTasks}) has been reached`,
      409,
      'budgetExhausted',
      { code: BUDGET_EXHAUSTED_CODE, bound: 'tasks', count, maxTasks, reportsTo },
    );
  }
  return { tasks: { count: count + 1, maxTasks } };
}

function guardCloseOut({ run, reportsTo }) {
  if (run?.stopAt !== 'pr') return;
  throw refusal(
    "This run stops at its PR — close-out is the person's to send",
    409,
    'closeOutRefusal',
    { code: CLOSE_OUT_IS_THE_PERSONS_CODE, reportsTo },
  );
}

/** Whether the issue is terminal. Throws when that cannot be established. */
async function readIssueTerminal({ urlKey, ticket, getWorkspaceAccessToken, fetchIssueContext }) {
  const token = await getWorkspaceAccessToken(urlKey);
  if (!token) throw new Error('no workspace access token');
  const context = await fetchIssueContext(token, ticket);
  const issue = context && typeof context === 'object' && 'issue' in context ? context.issue : context;
  const stateType = issue?.state?.type;
  if (!stateType) throw new Error('issue state unavailable');
  return TERMINAL_TYPES.includes(stateType);
}

/** Triggered by the marker alone, because some kinds deliberately target closed work. */
async function guardTerminalAnchor({
  urlKey,
  ticket,
  composedRunMarker,
  getWorkspaceAccessToken,
  fetchIssueContext,
  cache,
}) {
  if (composedRunMarker === null || composedRunMarker === undefined) return;

  const invalid = validateOpaqueDispatchField(composedRunMarker, 'composedRunMarker', {
    maxLength: COMPOSED_RUN_MARKER_MAX_LENGTH,
  });
  if (invalid) {
    throw refusal(invalid.error, 400, 'composedRunMarkerInvalid', { field: 'composedRunMarker' });
  }
  if (ticket === null) return;
  if (typeof getWorkspaceAccessToken !== 'function' || typeof fetchIssueContext !== 'function') return;

  let terminal;
  try {
    // The producer throws on any failure, so a failed check is never cached.
    terminal = await cache.get(`${urlKey}::${ticket}`, async () => readIssueTerminal({
      urlKey,
      ticket,
      getWorkspaceAccessToken,
      fetchIssueContext,
    }));
  } catch {
    throw refusal(
      'Could not verify the anchor issue is not terminal — refusing this composed-run dispatch',
      409,
      'anchorTerminalRefusal',
      { code: ANCHOR_TERMINAL_CODE, issueIdentifier: ticket, verified: false },
    );
  }
  if (terminal) {
    throw refusal(
      'The anchor issue is terminal — refusing this composed-run dispatch',
      409,
      'anchorTerminalRefusal',
      { code: ANCHOR_TERMINAL_CODE, issueIdentifier: ticket, verified: true },
    );
  }
}

// ---------------------------------------------------------------------------
// Ticket work at dispatch
// ---------------------------------------------------------------------------

function usableAccess(access) {
  const provider = access?.provider;
  const token = access?.token;
  if (!provider || !token) return null;
  if (!hasMethod(provider, 'issueDescription') && !hasMethod(provider, 'fetchIssueContext')) return null;
  if (provider.testTransport && isHermeticTestToken(token)) return null;
  return { provider, token };
}

/** A reader that resolves issue access at most once, on first use. Never rejects. */
function sharedAccess(issueAccess) {
  let pending = null;
  return () => {
    pending ??= typeof issueAccess === 'function'
      ? readOrNull(async () => usableAccess(await issueAccess()))
      : Promise.resolve(null);
    return pending;
  };
}

async function makeTicketTask({ store, urlKey, ticket, access, ms }) {
  if (!hasMethod(store, 'taskOnDispatch')) return;
  const prefix = `[task-missing-at-dispatch] (${urlKey} ${ticket})`;
  const outcome = await settleWithin(() => store.taskOnDispatch(urlKey, ticket, access), ms);
  if (outcome.status === 'timeout') {
    console.log(`${prefix} timed out (a task may still be made)`);
  } else if (outcome.status === 'failed') {
    console.log(`${prefix} failed (${errorText(outcome.error)})`);
  } else if (!outcome.value?.id) {
    console.log(`${prefix} ${outcome.value?.problem || 'no task made'}`);
  }
}

async function ingestTicketComments({ urlKey, ticket, access, ms }) {
  const where = `(${urlKey} ${ticket})`;
  const outcome = await settleWithin(async () => {
    const resolved = await access();
    if (!hasMethod(resolved?.provider, 'fetchIssueComments')) return;
    const comments = await resolved.provider.fetchIssueComments(resolved.token, ticket);
    await ingestPersonComments({ urlKey, ticket, comments });
  }, ms);
  if (outcome.status === 'timeout') {
    console.log(`[comment-ingest] the seat's comment ingest timed out ${where} (a finding may still land)`);
  } else if (outcome.status === 'failed') {
    console.log(`[comment-ingest] the seat's comment ingest failed: ${errorText(outcome.error)} ${where}`);
  }
}

async function retryChildTickets({ urlKey, ticket, access, childTickets, ms }) {
  const where = `(${urlKey} ${ticket})`;
  const outcome = await settleWithin(async () => {
    const resolved = await access();
    return resolved ? childTickets(urlKey, ticket, resolved) : [];
  }, ms);
  if (outcome.status === 'timeout') {
    console.log(`[records] child-ticket retry timed out (a ticket may still land) ${where}`);
  } else if (outcome.status === 'failed') {
    console.log(`[records] child-ticket retry failed: ${errorText(outcome.error)} ${where}`);
  } else if (Array.isArray(outcome.value)) {
    for (const answer of outcome.value) {
      if (!answer?.error) continue;
      console.log(`[records] child ticket for ${answer.task} not made: ${errorText(answer.error)} ${where}`);
    }
  }
}

/** The three steps, one after another, each with its own full deadline. */
async function doTicketWork({ store, urlKey, ticket, fresh, issueAccess, childTickets, seatTimeoutMs }) {
  if (ticket === null) return;
  const ms = Number.isFinite(seatTimeoutMs) && seatTimeoutMs > 0 ? seatTimeoutMs : SEAT_TIMEOUT_MS;
  const access = sharedAccess(issueAccess);

  await makeTicketTask({ store, urlKey, ticket, access, ms });
  if (typeof issueAccess !== 'function') return;
  await ingestTicketComments({ urlKey, ticket, access, ms });
  if (fresh && typeof childTickets === 'function') {
    await retryChildTickets({ urlKey, ticket, access, childTickets, ms });
  }
}

// ---------------------------------------------------------------------------
// Row assembly
// ---------------------------------------------------------------------------

async function readPreset(dispatchPresetsStore, urlKey, presetId) {
  if (isBlank(presetId) || !hasMethod(dispatchPresetsStore, 'get')) return null;
  const preset = await readOrNull(() => dispatchPresetsStore.get(urlKey, presetId));
  return preset?.config ? preset : null;
}

/** The deep-copied preset an autopilot row carries. Throws if it cannot be cloned. */
function presetSnapshot(kind, preset, anchor) {
  const config = preset?.config ?? anchor?.presetConfig ?? null;
  if (kind !== 'autopilot' || config === null) return { presetConfig: null, presetName: null };
  const name = preset ? preset.name : anchor.presetName;
  return { presetConfig: structuredClone(config), presetName: name ?? null };
}

function callerFields(fields) {
  return Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => value !== undefined && !SERVER_ONLY_FIELDS.has(key)),
  );
}

function matchesIfGiven(given, anchored) {
  return isBlank(given) || given === anchored;
}

/** What a follow-up takes from the row it resumes. Empty without a readable anchor. */
function inheritedFields(fields, anchor, followUpTo) {
  if (!anchor) return {};
  const inherited = {
    runId: firstPresent(anchor.runId, anchor.reportsTo, followUpTo),
    // Never the anchor's reportsTo: that would merge sibling workers into one step.
    stepId: firstPresent(anchor.stepId, followUpTo),
  };
  if (isBlank(fields.issueIdentifier) && !isBlank(anchor.issueIdentifier)) {
    inherited.issueIdentifier = anchor.issueIdentifier;
    for (const key of ['issueId', 'issueTitle', 'issueUrl']) {
      inherited[key] = firstPresent(fields[key], anchor[key]);
    }
  }
  const sameIssue = matchesIfGiven(fields.issueIdentifier, anchor.issueIdentifier)
    && matchesIfGiven(fields.issueId, anchor.issueId);
  if (sameIssue && isBlank(fields.issueSource) && !isBlank(anchor.issueSource)) {
    inherited.issueSource = anchor.issueSource;
  }
  return inherited;
}

/** Keys the server adds only when they apply, never as null. */
function serverFields({ kind, admittedIntoStoppedRun, heldWakeFor, resumesQuestion, grantDeclaration }) {
  const added = {};
  const surface = kind ? getJob(kind)?.surface : undefined;
  if (surface !== undefined && surface === SURFACES.AGENT_SESSION) added.jobId = kind;
  if (admittedIntoStoppedRun) added.personOriginated = true;
  if (isNonEmptyString(heldWakeFor)) added.heldWakeFor = heldWakeFor;
  if (isNonEmptyString(resumesQuestion)) added.resumesQuestion = resumesQuestion;
  if (grantDeclaration !== null && grantDeclaration !== undefined) added.grantDeclaration = grantDeclaration;
  return added;
}

/** Telemetry only: a failed or hung read is null and never blocks the enqueue. */
async function readConsumerLastSeen(dispatchTokenStore, urlKey, proxyTokenStore) {
  const seenAt = await valueWithin(
    () => getConsumerLastSeenAt(dispatchTokenStore, urlKey, proxyTokenStore),
    SEAT_TIMEOUT_MS,
  );
  return seenAt ?? null;
}

/** Attach response-only details to the returned item, after it has been stored. */
function withDetails(item, { budgetPosition, effortNotApplied }) {
  const details = {
    ...(budgetPosition ? { budgetPosition } : {}),
    ...(effortNotApplied ? { effortNotApplied } : {}),
  };
  if (!item || Object.keys(details).length === 0) return item;
  return Object.isExtensible(item) ? Object.assign(item, details) : { ...item, ...details };
}

// ---------------------------------------------------------------------------
// The factory
// ---------------------------------------------------------------------------

/**
 * Turn one external dispatch request into one queued row. Every refusal comes
 * before finalizePrompt, because that call mints a single-use credential.
 */
export async function createDispatchItem({
  store,
  urlKey,
  workspacePreferencesStore = null,
  dispatchPresetsStore = null,
  presetId = null,
  kind: requestedKind,
  model,
  harness,
  effort,
  terminal,
  applyDefaultHarness = true,
  settleHarness = false,
  prompt,
  finalizePrompt = null,
  fields: requestedFields = {},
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
} = {}) {
  if (!hasMethod(store, 'addItem')) {
    throw new Error('createDispatchItem requires a dispatch store with addItem');
  }
  if (isBlank(urlKey)) throw new Error('createDispatchItem requires a urlKey');

  const fields = requestedFields ?? {};
  const nowMs = epochMs(now);
  const kind = effectiveDispatchKind({ kind: requestedKind, promptName: fields.promptName }) ?? null;
  const ticket = presentOrNull(fields.issueIdentifier);
  const reportsTo = presentOrNull(fields.reportsTo);
  const followUpTo = fields.followUpTo ?? null;
  const abort = fields.abort === true;
  const force = fields.force === true;
  const fresh = followUpTo === null && !abort;

  // Guards.
  guardJudgingRun({ kind, abort, followUpTo });
  const admittedIntoStoppedRun = await guardStoppedRun({
    store, urlKey, kind, abort, force, reportsTo, followUpTo, personOriginated,
  });
  await guardDuplicate({ store, urlKey, kind, fresh, force, ticket, nowMs });
  await guardRunLimit({ runGate, kind, fresh, cascade: fields.cascade === true, reportsTo, nowMs });

  // The run row is read once, and only when one of these three needs it.
  const freshInRun = fresh && reportsTo !== null;
  const budgetApplies = freshInRun && ticket !== null && hasMethod(store, 'countDistinctTasksForRun');
  const closeOutApplies = freshInRun && kind === 'close-out';
  const stopAtApplies = freshInRun && kind === 'autopilot' && isBlank(fields.stopAt);
  const canReadRows = hasMethod(store, 'getItemStatus');
  const run = (canReadRows && (budgetApplies || closeOutApplies || stopAtApplies))
    ? await readOrNull(() => store.getItemStatus(urlKey, reportsTo))
    : null;

  const budgetPosition = budgetApplies
    ? await guardTaskBudget({ store, urlKey, run, reportsTo, ticket })
    : null;
  if (closeOutApplies) guardCloseOut({ run, reportsTo });
  await guardTerminalAnchor({
    urlKey,
    ticket,
    composedRunMarker,
    getWorkspaceAccessToken,
    fetchIssueContext,
    cache: guardTaskDoneCache ?? dispatchGuardTaskDoneCache,
  });

  // Best-effort ticket work: bounded, and unable to refuse the dispatch.
  await doTicketWork({ store, urlKey, ticket, fresh, issueAccess, childTickets, seatTimeoutMs });

  // Inheritance and routing.
  const anchor = (canReadRows && !isBlank(followUpTo))
    ? await readOrNull(() => store.getItemStatus(urlKey, followUpTo))
    : null;
  const preset = await readPreset(dispatchPresetsStore, urlKey, presetId);
  const routing = await resolveRouting({
    urlKey,
    kind,
    model,
    harness,
    effort,
    preset,
    anchor,
    workspacePreferencesStore,
    applyDefaultHarness,
    settleHarness,
  });
  const { presetConfig, presetName } = presetSnapshot(kind, preset, anchor);

  // Identity, then the prompt, which may embed it.
  const id = randomUUID();
  const passId = passIdFor({ kind, id, resumedPassId: anchor?.passId ?? null, followUpTo });
  const finalized = finalizePrompt
    ? await finalizePrompt(routing.harness, kind, { id, passId })
    : { prompt };
  const finalPrompt = finalized?.prompt ?? null;
  const storedPrompt = finalPrompt === null
    ? null
    : kickoffHeadingFor(finalPrompt, kind, followUpTo, id);

  const consumerLastSeenAt = await readConsumerLastSeen(dispatchTokenStore, urlKey, proxyTokenStore);

  const row = {
    ...callerFields(fields),
    ...inheritedFields(fields, anchor, followUpTo),
    ...(stopAtApplies && run?.stopAt === 'pr' ? { stopAt: 'pr' } : {}),
    ...serverFields({
      kind,
      admittedIntoStoppedRun,
      heldWakeFor,
      resumesQuestion,
      grantDeclaration: finalized?.grantDeclaration,
    }),
    prompt: storedPrompt,
    kind,
    model: routing.model,
    harness: routing.harness,
    terminal: presentOrNull(terminal),
    effort: routing.effort,
    presetConfig,
    presetName,
    bootstrapToken: finalized?.bootstrapToken ?? null,
    consumerLastSeenAt,
  };

  const item = await store.addItem(urlKey, row, {
    id,
    passId,
    ...(isQueueLife(queueLifeMs) ? { lifeMs: queueLifeMs } : {}),
  });
  return withDetails(item, { budgetPosition, effortNotApplied: routing.effortNotApplied });
}
```

I haven't run this or checked it against your project's tests. Where the definition left something open, I chose the following:

- **Workspace harness and presets:** if the harness comes from workspace defaults, preset and anchor rows are read against it even without `settleHarness`. A row scoped to another harness therefore can't supply the model or effort.
- **Dropped effort:** when the harness has no effort control, `sources.effort` becomes `none`. The original tier is still reported in `effortNotApplied.layer`.
- **Issue state:** the terminal-anchor guard reads `issue.state.type`. If that is missing, it refuses the dispatch as unverified.
- **Missing count method:** a store without `countDistinctTasksForRun` has no task budget guard, following the rule that a missing optional method disables its feature.
- **Last-seen stamp:** this read is also limited to `SEAT_TIMEOUT_MS`, so a hung token store can't block the enqueue.
- **Log text:** `${error}` in the log lines is the error's message, without the `Error:` prefix.