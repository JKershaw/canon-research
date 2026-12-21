```js
// lib/dispatch-factory.js
//
// The single place where an external dispatch request becomes a queued
// dispatch item: refusal guards, routing, inheritance from the resumed row,
// prompt finalization, then one enqueue. Store-internal writes (cascade
// aborts, wake follow-ups) do not come through here.
//
// Tests read this file as text: every helper is declared above
// createDispatchItem, and its body holds no nested functions.

import { randomUUID } from 'node:crypto';

import { runRefusal } from './plan-allowance.js';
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

// Only the server may set these, so a copy in the caller's fields is dropped.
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
  return value === null || value === undefined || value === '';
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value !== '';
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
  return Number.isFinite(ms) ? ms : Date.now();
}

/** Epoch ms for a Date, number or date string; NaN when it is not a date. */
function instantOf(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return NaN;
  try {
    return new Date(value).getTime();
  } catch {
    return NaN;
  }
}

/** An Error carrying its HTTP status and the tagged response body routes relay. */
function refusal(message, status, tag, body) {
  const error = new Error(message);
  error.status = status;
  error[tag] = body;
  return error;
}

/**
 * Call an optional store method. A missing method, a synchronous throw and a
 * rejection all read as null; a plain non-promise return is accepted.
 */
async function readOptional(target, method, ...args) {
  if (typeof target?.[method] !== 'function') return null;
  try {
    return (await target[method](...args)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Run a thunk against a deadline and report how it ended. Never rejects, and a
 * rejection arriving after the deadline is still handled. The timer is
 * deliberately not unref'd: the process must live to see the outcome.
 */
function settleWithin(thunk, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ outcome: 'timeout' }), ms);
    const finish = (result) => {
      clearTimeout(timer);
      resolve(result);
    };
    new Promise((start) => start(thunk())).then(
      (value) => finish({ outcome: 'value', value }),
      (error) => finish({ outcome: 'error', error }),
    );
  });
}

/** The thunk's value if it settles within `ms`, else `fallback`. Never rejects. */
export async function valueWithin(thunk, ms, fallback = null) {
  const result = await settleWithin(thunk, ms);
  return result.outcome === 'value' ? result.value : fallback;
}

// ---------------------------------------------------------------------------
// Refusal guards
// ---------------------------------------------------------------------------

function assertUsable(store, urlKey) {
  if (typeof store?.addItem !== 'function') {
    throw new Error('createDispatchItem requires a dispatch store with addItem');
  }
  if (!urlKey) throw new Error('createDispatchItem requires a urlKey');
}

function guardJudgingRun({ kind, fields }) {
  const { followUpTo } = fields;
  if (fields.abort === true || followUpTo === null || followUpTo === undefined) return;
  if (!judgesAs(kind)) return;
  throw refusal(
    `A ${kind} run judges work, so it must start in a fresh session from its template alone, never as a follow-up: start it with POST /api/proxy/recommend-and-dispatch {"issueIdentifier": "<id>", "kind": "${kind}"} and no followUpTo`,
    400,
    'judgingRunNotFresh',
    { code: JUDGING_RUN_NOT_FRESH_CODE, kind, followUpTo },
  );
}

/**
 * Refuse work for a stopped run. Resolves true only for the one admitted
 * exception: a person's forced follow-up into a run that is stopped.
 */
async function guardStoppedRun({ store, urlKey, kind, fields, personOriginated }) {
  if (fields.abort === true) return false;
  for (const runId of [fields.reportsTo, fields.followUpTo]) {
    if (isBlank(runId)) continue;
    // Only a recorded stop counts; a failed read admits.
    if ((await readOptional(store, 'isRunStopped', urlKey, runId)) !== true) continue;

    const personResumes = personOriginated === true
      && fields.force === true
      && isBlank(fields.reportsTo)
      && kind !== 'wake';
    if (personResumes) return true;

    throw refusal(
      'The run was stopped and takes no more work. Start a new run instead.',
      409,
      'runStopped',
      { code: RUN_STOPPED_CODE, id: runId },
    );
  }
  return false;
}

async function guardDuplicate({ store, urlKey, kind, fields, fresh, nowMs }) {
  const { issueIdentifier } = fields;
  if (!fresh || fields.force === true || isBlank(issueIdentifier)) return;

  const earlier = await readOptional(store, 'findRecentFreshDispatch', urlKey, {
    issueIdentifier,
    kind,
    since: new Date(nowMs - DUPLICATE_DISPATCH_WINDOW_MS),
  });
  if (!earlier) return;

  // 0 is a valid instant, so test for NaN rather than truthiness.
  const dispatchedMs = instantOf(earlier.dispatchedAt);
  if (Number.isNaN(dispatchedMs)) return;

  const secondsLeft = Math.ceil((dispatchedMs + DUPLICATE_DISPATCH_WINDOW_MS - nowMs) / 1000);
  throw refusal(
    'A dispatch for this issue and kind was created moments ago',
    409,
    'duplicateDispatch',
    {
      code: DUPLICATE_DISPATCH_CODE,
      id: earlier.id,
      issueIdentifier,
      kind,
      dispatchedAt: new Date(dispatchedMs).toISOString(),
      retryAfter: Math.min(DUPLICATE_DISPATCH_WINDOW_MS / 1000, Math.max(1, secondsLeft)),
    },
  );
}

/** Fails closed: a gate that throws or answers nothing is refused as unverified. */
async function guardRunLimit({ runGate, kind, fields, fresh, nowMs }) {
  if (runGate === null || runGate === undefined) return;
  if (!fresh || fields.cascade === true || !isBlank(fields.reportsTo) || kind === 'wake') return;

  let gate = null;
  try {
    gate = (await runGate()) ?? null;
  } catch {
    gate = null;
  }
  if (gate?.allowed === true) return;

  const { status, body } = runRefusal(gate, nowMs);
  throw refusal(body.error, status, 'runLimit', body);
}

/** Whether this row can be subject to its run's task budget at all. */
function budgetCanApply({ store, fields, fresh }) {
  return fresh
    && !isBlank(fields.issueIdentifier)
    && !isBlank(fields.reportsTo)
    && typeof store.countDistinctTasksForRun === 'function';
}

/** The reportsTo run is read only when one of its three consumers needs it. */
function needsRunRow({ store, kind, fields, fresh }) {
  if (!fresh || isBlank(fields.reportsTo)) return false;
  return budgetCanApply({ store, fields, fresh })
    || kind === 'close-out'
    || (kind === 'autopilot' && isBlank(fields.stopAt));
}

/** Resolves the budget position including this task, or null when unbudgeted. */
async function guardTaskBudget({ store, urlKey, fields, fresh, run }) {
  if (!budgetCanApply({ store, fields, fresh })) return null;
  const maxTasks = run?.maxTasks;
  if (typeof maxTasks !== 'number' || !(maxTasks >= 1)) return null;

  const { reportsTo, issueIdentifier } = fields;
  const tally = await readOptional(
    store,
    'countDistinctTasksForRun',
    urlKey,
    reportsTo,
    issueIdentifier,
  );
  const count = Number.isFinite(tally?.count) ? tally.count : null;
  const body = { code: BUDGET_EXHAUSTED_CODE, bound: 'tasks', count, maxTasks, reportsTo };

  if (count === null) {
    throw refusal(
      'Could not verify the task budget for this run',
      409,
      'budgetExhausted',
      body,
    );
  }
  if (tally.alreadyCounted) return { tasks: { count, maxTasks } };
  if (count >= maxTasks) {
    throw refusal(
      `This run's task budget (${maxTasks}) has been reached`,
      409,
      'budgetExhausted',
      body,
    );
  }
  return { tasks: { count: count + 1, maxTasks } };
}

function guardCloseOut({ kind, fields, fresh, run }) {
  if (!fresh || kind !== 'close-out' || run?.stopAt !== 'pr') return;
  throw refusal(
    "This run stops at its PR — close-out is the person's to send",
    409,
    'closeOutRefusal',
    { code: CLOSE_OUT_IS_THE_PERSONS_CODE, reportsTo: fields.reportsTo },
  );
}

/** Whether the issue is terminal. Throws whenever that cannot be established. */
async function readIssueIsTerminal({
  urlKey, issueIdentifier, getWorkspaceAccessToken, fetchIssueContext,
}) {
  const token = await getWorkspaceAccessToken(urlKey);
  if (!token) throw new Error('no workspace access token');
  const result = await fetchIssueContext(token, issueIdentifier);
  // `{ issue: null }` means not found, not an issue lacking a state.
  const issue = result && typeof result === 'object' && 'issue' in result ? result.issue : result;
  const type = issue?.state?.type;
  if (!isNonEmptyString(type)) throw new Error('issue state unavailable');
  return TERMINAL_TYPES.includes(type);
}

/**
 * Triggered by the marker alone, never by kind: some kinds deliberately target
 * closed work.
 */
async function guardTerminalAnchor({
  urlKey, issueIdentifier, composedRunMarker, getWorkspaceAccessToken, fetchIssueContext, cache,
}) {
  if (composedRunMarker === null || composedRunMarker === undefined) return;

  const invalid = validateOpaqueDispatchField(composedRunMarker, 'composedRunMarker', {
    maxLength: COMPOSED_RUN_MARKER_MAX_LENGTH,
  });
  if (invalid) {
    throw refusal(invalid.error, 400, 'composedRunMarkerInvalid', { field: 'composedRunMarker' });
  }

  if (isBlank(issueIdentifier)) return;
  if (typeof getWorkspaceAccessToken !== 'function' || typeof fetchIssueContext !== 'function') return;

  let terminal;
  try {
    // Producer errors propagate out of the cache uncached.
    terminal = await cache.get(`${urlKey}::${issueIdentifier}`, () => readIssueIsTerminal({
      urlKey, issueIdentifier, getWorkspaceAccessToken, fetchIssueContext,
    }));
  } catch {
    throw refusal(
      'Could not verify the anchor issue is not terminal — refusing this composed-run dispatch',
      409,
      'anchorTerminalRefusal',
      { code: ANCHOR_TERMINAL_CODE, issueIdentifier, verified: false },
    );
  }
  if (terminal) {
    throw refusal(
      'The anchor issue is terminal — refusing this composed-run dispatch',
      409,
      'anchorTerminalRefusal',
      { code: ANCHOR_TERMINAL_CODE, issueIdentifier, verified: true },
    );
  }
}

// ---------------------------------------------------------------------------
// Ticket work at dispatch: best effort, bounded, never refuses
// ---------------------------------------------------------------------------

/** Usable `{ provider, token }`, or null. Never rejects. */
async function readIssueAccess(issueAccess) {
  if (typeof issueAccess !== 'function') return null;
  try {
    const { provider, token } = (await issueAccess()) ?? {};
    if (!provider || !token) return null;
    if (typeof provider.issueDescription !== 'function'
      && typeof provider.fetchIssueContext !== 'function') return null;
    if (provider.testTransport && isHermeticTestToken(token)) return null;
    return { provider, token };
  } catch {
    return null;
  }
}

/** Resolve access lazily, at most once, for every step of one dispatch. */
function shareIssueAccess(issueAccess) {
  let pending = null;
  return () => {
    pending ??= readIssueAccess(issueAccess);
    return pending;
  };
}

async function ensureTask({ store, urlKey, ticket, accessFn, timeoutMs }) {
  if (typeof store.taskOnDispatch !== 'function') return;
  const where = `(${urlKey} ${ticket})`;
  const result = await settleWithin(
    () => store.taskOnDispatch(urlKey, ticket, accessFn),
    timeoutMs,
  );
  if (result.outcome === 'timeout') {
    console.log(`[task-missing-at-dispatch] ${where} timed out (a task may still be made)`);
  } else if (result.outcome === 'error') {
    console.log(`[task-missing-at-dispatch] ${where} failed (${errorText(result.error)})`);
  } else if (isBlank(result.value?.id)) {
    console.log(`[task-missing-at-dispatch] ${where} ${result.value?.problem || 'no task made'}`);
  }
}

async function fetchAndIngestComments({ urlKey, ticket, accessFn }) {
  const access = await accessFn();
  if (typeof access?.provider.fetchIssueComments !== 'function') return;
  const comments = await access.provider.fetchIssueComments(access.token, ticket);
  await ingestPersonComments({ urlKey, ticket, comments });
}

async function ingestComments({ urlKey, ticket, accessFn, timeoutMs }) {
  const where = `(${urlKey} ${ticket})`;
  const result = await settleWithin(
    () => fetchAndIngestComments({ urlKey, ticket, accessFn }),
    timeoutMs,
  );
  if (result.outcome === 'timeout') {
    console.log(`[comment-ingest] the seat's comment ingest timed out ${where} (a finding may still land)`);
  } else if (result.outcome === 'error') {
    console.log(`[comment-ingest] the seat's comment ingest failed: ${errorText(result.error)} ${where}`);
  }
}

async function makeChildTickets({ urlKey, ticket, accessFn, childTickets }) {
  const access = await accessFn();
  return access ? childTickets(urlKey, ticket, access) : [];
}

async function retryChildTickets({ urlKey, ticket, accessFn, childTickets, timeoutMs }) {
  const where = `(${urlKey} ${ticket})`;
  const result = await settleWithin(
    () => makeChildTickets({ urlKey, ticket, accessFn, childTickets }),
    timeoutMs,
  );
  if (result.outcome === 'timeout') {
    console.log(`[records] child-ticket retry timed out (a ticket may still land) ${where}`);
    return;
  }
  if (result.outcome === 'error') {
    console.log(`[records] child-ticket retry failed: ${errorText(result.error)} ${where}`);
    return;
  }
  for (const answer of Array.isArray(result.value) ? result.value : []) {
    if (!answer?.error) continue;
    console.log(`[records] child ticket for ${answer.task} not made: ${errorText(answer.error)} ${where}`);
  }
}

/** The three steps in sequence, each with its own full deadline. */
async function doTicketWork({
  store, urlKey, ticket, fresh, issueAccess, childTickets, seatTimeoutMs,
}) {
  if (isBlank(ticket)) return;
  const timeoutMs = seatDeadline(seatTimeoutMs);
  const accessFn = shareIssueAccess(issueAccess);
  const accessGiven = typeof issueAccess === 'function';

  await ensureTask({ store, urlKey, ticket, accessFn, timeoutMs });
  if (accessGiven) await ingestComments({ urlKey, ticket, accessFn, timeoutMs });
  if (accessGiven && fresh && typeof childTickets === 'function') {
    await retryChildTickets({ urlKey, ticket, accessFn, childTickets, timeoutMs });
  }
}

function seatDeadline(seatTimeoutMs) {
  return Number.isFinite(seatTimeoutMs) && seatTimeoutMs > 0 ? seatTimeoutMs : SEAT_TIMEOUT_MS;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/**
 * Resolve one field through the explicit value and the config tiers. When all
 * are blank, the last config tier's blank is kept as given ('' stays '').
 */
function answerFromConfigs({ field, explicit, configs, kind, harnessInForce = null }) {
  if (!isBlank(explicit)) return { value: explicit, source: 'explicit', layer: 'explicit' };
  let blank = null;
  for (const { layer, config } of configs) {
    const routing = isBlank(harnessInForce)
      ? resolveRoutingFromConfig(config, kind)
      : resolveRoutingFromConfig(config, kind, { harnessInForce });
    const value = routing?.[field] ?? null;
    if (!isBlank(value)) return { value, source: layer, layer };
    blank = value;
  }
  return { value: blank, source: 'none', layer: null };
}

/** Let a still-blank answer fall through to the workspace defaults, if read. */
function orWorkspace(answer, field, workspace) {
  if (!isBlank(answer.value) || !workspace) return answer;
  const value = workspace.values?.[field] ?? null;
  const source = field === 'effort' && isBlank(value)
    ? 'none'
    : workspace.sources?.[field] ?? 'none';
  return { value, source, layer: 'workspace' };
}

function orDefaultHarness(answer) {
  if (!isBlank(answer.value)) return answer;
  return { value: applyDefaultDispatchHarness(answer.value), source: 'fallback', layer: null };
}

/** Workspace defaults, or null when there is no store or it cannot be read. */
async function readWorkspaceDefaults({ urlKey, kind, store, harness, settling }) {
  if (!store) return null;
  try {
    return (await resolveDispatchDefaultsWithSources({
      urlKey,
      kind,
      store,
      harnessInForce: isBlank(harness) ? null : harness,
      settleHarness: settling ? DEFAULT_DISPATCH_HARNESS : null,
    })) ?? null;
  } catch {
    return null;
  }
}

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
  const settling = Boolean(settleHarness && applyDefaultHarness);
  const configs = [
    { layer: 'preset', config: preset?.config },
    { layer: 'anchor', config: anchor?.presetConfig },
  ].filter(({ config }) => config !== null && config !== undefined);

  let harnessAnswer = answerFromConfigs({ field: 'harness', explicit: harness, configs, kind });
  if (isBlank(harnessAnswer.value) && !isBlank(anchor?.harness)) {
    harnessAnswer = { value: anchor.harness, source: 'anchor', layer: 'anchor' };
  }

  const workspaceArgs = { urlKey, kind, store: workspacePreferencesStore, settling };
  let workspace = null;
  let workspaceRead = false;

  if (settling && isBlank(harnessAnswer.value)) {
    workspace = await readWorkspaceDefaults({ ...workspaceArgs, harness: null });
    workspaceRead = true;
    harnessAnswer = orDefaultHarness(orWorkspace(harnessAnswer, 'harness', workspace));
  }

  // Unless settled above, a blank harness stays blank here, so it is not
  // mistaken for an explicit choice of the default harness.
  const harnessInForce = harnessAnswer.value;
  let modelAnswer = answerFromConfigs({
    field: 'model', explicit: model, configs, kind, harnessInForce,
  });
  let effortAnswer = answerFromConfigs({
    field: 'effort', explicit: effort, configs, kind, harnessInForce,
  });

  const someBlank = [harnessAnswer, modelAnswer, effortAnswer].some(({ value }) => isBlank(value));
  if (!workspaceRead && someBlank) {
    workspace = await readWorkspaceDefaults({ ...workspaceArgs, harness: harnessInForce });
  }
  harnessAnswer = orWorkspace(harnessAnswer, 'harness', workspace);
  modelAnswer = orWorkspace(modelAnswer, 'model', workspace);
  effortAnswer = orWorkspace(effortAnswer, 'effort', workspace);
  if (applyDefaultHarness) harnessAnswer = orDefaultHarness(harnessAnswer);

  let effortNotApplied = null;
  if (!isBlank(effortAnswer.value) && !effortAppliesTo(harnessAnswer.value)) {
    effortNotApplied = {
      requested: effortAnswer.value,
      harness: harnessAnswer.value,
      layer: effortAnswer.layer,
    };
    effortAnswer = { value: null, source: 'none', layer: null };
  }

  return {
    model: modelAnswer.value,
    harness: harnessAnswer.value,
    effort: effortAnswer.value,
    sources: {
      harness: harnessAnswer.source,
      model: modelAnswer.source,
      effort: effortAnswer.source,
    },
    ...(effortNotApplied ? { effortNotApplied } : {}),
  };
}

export async function resolveRouting(args) {
  const { sources, ...routing } = await resolveRoutingWithSources(args);
  return routing;
}

// ---------------------------------------------------------------------------
// Row assembly
// ---------------------------------------------------------------------------

function callerFields(fields) {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) => value !== undefined && !SERVER_ONLY_FIELDS.has(key),
    ),
  );
}

function firstSet(...values) {
  return values.find((value) => !isBlank(value)) ?? null;
}

/** Keys a follow-up takes from the row it resumes. Empty without an anchor. */
function inheritedFromAnchor(fields, anchor) {
  if (!anchor) return {};
  const { followUpTo } = fields;
  const inherited = {
    runId: firstSet(anchor.runId, anchor.reportsTo, followUpTo),
    // Never reportsTo: that would merge sibling workers into one step.
    stepId: firstSet(anchor.stepId, followUpTo),
  };

  if (isBlank(fields.issueIdentifier) && !isBlank(anchor.issueIdentifier)) {
    inherited.issueIdentifier = anchor.issueIdentifier;
    for (const key of ['issueId', 'issueTitle', 'issueUrl']) {
      inherited[key] = firstSet(fields[key], anchor[key]);
    }
  }

  // The source describes the anchor's issue, so every reference the caller
  // gave must point at that same issue.
  const sameIssue = ['issueIdentifier', 'issueId'].every(
    (key) => isBlank(fields[key]) || fields[key] === anchor[key],
  );
  if (isBlank(fields.issueSource) && !isBlank(anchor.issueSource) && sameIssue) {
    inherited.issueSource = anchor.issueSource;
  }
  return inherited;
}

function inheritedFromRun({ kind, fields, fresh, run }) {
  const inherits = fresh
    && kind === 'autopilot'
    && isBlank(fields.stopAt)
    && run?.stopAt === 'pr';
  return inherits ? { stopAt: 'pr' } : {};
}

/** Deep copy, so later edits to the preset cannot reach the row. */
function presetSnapshot({ kind, preset, anchor }) {
  if (kind !== 'autopilot') return { presetConfig: null, presetName: null };
  const config = preset ? preset.config : anchor?.presetConfig;
  const name = preset ? preset.name : anchor?.presetName;
  return { presetConfig: structuredClone(config ?? null), presetName: name ?? null };
}

/** Telemetry only: a failed or hanging read becomes null. */
async function readConsumerLastSeen({ dispatchTokenStore, proxyTokenStore, urlKey, seatTimeoutMs }) {
  const seenAt = await valueWithin(
    () => getConsumerLastSeenAt(dispatchTokenStore, urlKey, proxyTokenStore),
    seatDeadline(seatTimeoutMs),
  );
  return seenAt ?? null;
}

/** Keys written only when they apply, never as null. */
function conditionalFields({
  kind, resumesStoppedRun, heldWakeFor, resumesQuestion, grantDeclaration,
}) {
  const extra = {};
  if (getJob(kind)?.surface === SURFACES.AGENT_SESSION) extra.jobId = kind;
  if (resumesStoppedRun) extra.personOriginated = true;
  if (isNonEmptyString(heldWakeFor)) extra.heldWakeFor = heldWakeFor;
  if (isNonEmptyString(resumesQuestion)) extra.resumesQuestion = resumesQuestion;
  if (grantDeclaration !== null && grantDeclaration !== undefined) {
    extra.grantDeclaration = grantDeclaration;
  }
  return extra;
}

/** Attach response-only details to the store's item, after it was enqueued. */
function withResponseDetails(item, { budgetPosition, effortNotApplied }) {
  const details = {
    ...(budgetPosition ? { budgetPosition } : {}),
    ...(effortNotApplied ? { effortNotApplied } : {}),
  };
  if (!item || Object.keys(details).length === 0) return item;
  // The row is already queued, so a frozen item must not turn into a failure.
  return Object.isExtensible(item) ? Object.assign(item, details) : { ...item, ...details };
}

// ---------------------------------------------------------------------------
// The factory
// ---------------------------------------------------------------------------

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
  assertUsable(store, urlKey);

  const fields = requestedFields ?? {};
  const kind = effectiveDispatchKind({ kind: requestedKind, promptName: fields.promptName });
  const nowMs = epochMs(now);
  const followUpTo = fields.followUpTo ?? null;
  const fresh = followUpTo === null && fields.abort !== true;

  // Every refusal comes before finalizePrompt, which mints a single-use credential.
  guardJudgingRun({ kind, fields });
  const resumesStoppedRun = await guardStoppedRun({
    store, urlKey, kind, fields, personOriginated,
  });
  await guardDuplicate({ store, urlKey, kind, fields, fresh, nowMs });
  await guardRunLimit({ runGate, kind, fields, fresh, nowMs });

  const run = (needsRunRow({ store, kind, fields, fresh }))
    ? await readOptional(store, 'getItemStatus', urlKey, fields.reportsTo)
    : null;
  const budgetPosition = await guardTaskBudget({ store, urlKey, fields, fresh, run });
  guardCloseOut({ kind, fields, fresh, run });
  await guardTerminalAnchor({
    urlKey,
    issueIdentifier: fields.issueIdentifier,
    composedRunMarker,
    getWorkspaceAccessToken,
    fetchIssueContext,
    cache: guardTaskDoneCache ?? dispatchGuardTaskDoneCache,
  });

  await doTicketWork({
    store,
    urlKey,
    ticket: fields.issueIdentifier,
    fresh,
    issueAccess,
    childTickets,
    seatTimeoutMs,
  });

  const anchor = (!isBlank(followUpTo))
    ? await readOptional(store, 'getItemStatus', urlKey, followUpTo)
    : null;
  const preset = isBlank(presetId)
    ? null
    : await readOptional(dispatchPresetsStore, 'get', urlKey, presetId);

  const routing = await resolveRoutingWithSources({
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
  const snapshot = presetSnapshot({ kind, preset, anchor });

  const id = randomUUID();
  const passId = passIdFor({ kind, id, resumedPassId: anchor?.passId ?? null, followUpTo });

  const finalized = finalizePrompt
    ? await finalizePrompt(routing.harness, kind, { id, passId })
    : { prompt };
  const storedPrompt = kickoffHeadingFor(finalized?.prompt, kind, followUpTo, id);

  const consumerLastSeenAt = await readConsumerLastSeen({
    dispatchTokenStore, proxyTokenStore, urlKey, seatTimeoutMs,
  });

  const row = {
    ...callerFields(fields),
    ...inheritedFromAnchor(fields, anchor),
    ...inheritedFromRun({ kind, fields, fresh, run }),
    prompt: storedPrompt,
    kind,
    model: routing.model,
    harness: routing.harness,
    terminal: isBlank(terminal) ? null : terminal,
    effort: routing.effort,
    ...snapshot,
    bootstrapToken: finalized?.bootstrapToken ?? null,
    consumerLastSeenAt,
    ...conditionalFields({
      kind,
      resumesStoppedRun,
      heldWakeFor,
      resumesQuestion,
      grantDeclaration: finalized?.grantDeclaration,
    }),
  };

  const item = await store.addItem(urlKey, row, {
    id,
    passId,
    ...(isQueueLife(queueLifeMs) ? { lifeMs: queueLifeMs } : {}),
  });

  return withResponseDetails(item, {
    budgetPosition,
    effortNotApplied: routing.effortNotApplied,
  });
}
```

I haven't run this or checked it against your project's tests. Where the definition was open, I chose the following:

- **Issue state:** the terminal-anchor guard reads `issue.state.type`. If the issue or its state type is missing, it refuses as unverified rather than admitting.
- **Blank `reportsTo`:** an empty string counts as no `reportsTo`, so it can't be used to skip the run limit.
- **Workspace defaults:** if reading them throws, routing carries on as if there were none.
- **Last-seen stamp:** this read uses the same deadline as the ticket work, so a hung read can't block the enqueue after the credential is minted.
- **Dropped effort:** when the harness has no effort control, `sources.effort` reports `none`, and the original tier appears in `effortNotApplied.layer`.
- **Returned item:** `budgetPosition` and `effortNotApplied` are added directly to the object `addItem` returns. If a store returns its live internal row, they will show up on that row too.