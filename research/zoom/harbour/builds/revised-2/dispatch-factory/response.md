```js
// lib/dispatch-factory.js
//
// The single place where an external dispatch request becomes a queued dispatch
// item: refusal guards, ticket work, routing, inheritance from the resumed row,
// prompt finalization, one enqueue. Store-internal writes (cascade aborts, wake
// follow-ups) do not come through here.
//
// This file is also read as text. Keep every helper above createDispatchItem,
// and keep closures out of its body ahead of the enqueue.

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

// Whitespace-only is deliberately not blank: it answers its routing tier.
function isBlank(value) {
  return value === null || value === undefined || value === '';
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value !== '';
}

function epochMs(now) {
  const value = typeof now === 'function' ? now() : now;
  const ms = value instanceof Date ? value.getTime() : value;
  return Number.isFinite(ms) ? ms : Date.now();
}

function errorText(error) {
  try {
    return String(error?.message || error);
  } catch {
    return 'unknown error';
  }
}

function refusal(message, status, tag, body) {
  const error = new Error(message);
  error.status = status;
  error[tag] = body;
  return error;
}

// An optional store read: a missing method, a synchronous throw and a rejection
// all count as null, and a plain value is accepted.
async function readOptional(target, method, ...args) {
  if (typeof target?.[method] !== 'function') return null;
  try {
    return (await target[method](...args)) ?? null;
  } catch {
    return null;
  }
}

// Runs the thunk against a deadline and reports which way it ended. The timer is
// left ref'd so it keeps the process alive, and both settlement handlers stay
// attached, so a rejection after the deadline is still handled.
function settleWithin(thunk, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ status: 'timeout' }), ms);
    const finish = (outcome) => {
      clearTimeout(timer);
      resolve(outcome);
    };
    new Promise((start) => start(thunk())).then(
      (value) => finish({ status: 'done', value }),
      (error) => finish({ status: 'failed', error }),
    );
  });
}

/** The thunk's value if it settles within `ms`, else `fallback`. Never rejects. */
export async function valueWithin(thunk, ms, fallback = null) {
  const outcome = await settleWithin(thunk, ms);
  return outcome.status === 'done' ? outcome.value : fallback;
}

function assertDispatchable(store, urlKey) {
  if (typeof store?.addItem !== 'function') {
    throw new Error('createDispatchItem requires a dispatch store with addItem');
  }
  if (!urlKey) {
    throw new Error('createDispatchItem requires a urlKey');
  }
}

// ---------------------------------------------------------------------------
// Refusal guards
// ---------------------------------------------------------------------------

function refuseJudgingFollowUp(kind, fields) {
  if (fields.abort === true || fields.followUpTo == null || !judgesAs(kind)) return;
  throw refusal(
    `A ${kind} run judges work, so it must start in a fresh session from its template alone, never as a follow-up: start it with POST /api/proxy/recommend-and-dispatch {"issueIdentifier": "<id>", "kind": "${kind}"} and no followUpTo`,
    400,
    'judgingRunNotFresh',
    { code: JUDGING_RUN_NOT_FRESH_CODE, kind, followUpTo: fields.followUpTo },
  );
}

function runStoppedRefusal(id) {
  return refusal(
    'The run was stopped and takes no more work. Start a new run instead.',
    409,
    'runStopped',
    { code: RUN_STOPPED_CODE, id },
  );
}

// Returns true only when a person's forced follow-up was admitted into a run
// that really is stopped; that row alone is stored as person-originated.
async function refuseStoppedRun({ store, urlKey, kind, fields, personOriginated }) {
  if (fields.abort === true) return false;
  const { reportsTo, followUpTo } = fields;

  if (reportsTo && (await readOptional(store, 'isRunStopped', urlKey, reportsTo)) === true) {
    throw runStoppedRefusal(reportsTo);
  }
  if (followUpTo && (await readOptional(store, 'isRunStopped', urlKey, followUpTo)) === true) {
    const personInsists =
      personOriginated === true && fields.force === true && !reportsTo && kind !== 'wake';
    if (!personInsists) throw runStoppedRefusal(followUpTo);
    return true;
  }
  return false;
}

async function refuseDuplicate({ store, urlKey, kind, fields, fresh, nowMs }) {
  const { issueIdentifier } = fields;
  if (!fresh || fields.force === true || !issueIdentifier) return;

  const earlier = await readOptional(store, 'findRecentFreshDispatch', urlKey, {
    issueIdentifier,
    kind,
    since: new Date(nowMs - DUPLICATE_DISPATCH_WINDOW_MS),
  });
  // Compared with null rather than for truthiness: 0 is a valid instant.
  if (earlier?.dispatchedAt == null) return;
  const dispatchedAt = new Date(earlier.dispatchedAt);
  const dispatchedMs = dispatchedAt.getTime();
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
      dispatchedAt: dispatchedAt.toISOString(),
      retryAfter: Math.min(DUPLICATE_DISPATCH_WINDOW_MS / 1000, Math.max(1, secondsLeft)),
    },
  );
}

// Fails closed: anything but an explicit `allowed: true` is refused.
async function refuseOverRunLimit({ runGate, kind, fields, fresh, nowMs }) {
  if (runGate == null) return;
  if (!fresh || fields.cascade === true || fields.reportsTo || kind === 'wake') return;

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

function budgetGuardApplies({ store, fields, fresh }) {
  return Boolean(
    fresh &&
      fields.issueIdentifier &&
      fields.reportsTo &&
      typeof store.countDistinctTasksForRun === 'function',
  );
}

function wantsInheritedStopAt({ kind, fields, fresh }) {
  return Boolean(fresh && kind === 'autopilot' && fields.reportsTo && isBlank(fields.stopAt));
}

function needsReportsToRun({ store, kind, fields, fresh }) {
  if (!fresh || !fields.reportsTo) return false;
  return (
    kind === 'close-out' ||
    budgetGuardApplies({ store, fields, fresh }) ||
    wantsInheritedStopAt({ kind, fields, fresh })
  );
}

// Returns the budget position to report on the admitted item, or null when the
// run declares no budget.
async function refuseOverTaskBudget({ store, urlKey, fields, fresh, run }) {
  if (!budgetGuardApplies({ store, fields, fresh })) return null;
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

function refuseCloseOut({ kind, fields, fresh, run }) {
  if (!fresh || kind !== 'close-out' || !fields.reportsTo || run?.stopAt !== 'pr') return;
  throw refusal(
    "This run stops at its PR — close-out is the person's to send",
    409,
    'closeOutRefusal',
    { code: CLOSE_OUT_IS_THE_PERSONS_CODE, reportsTo: fields.reportsTo },
  );
}

async function readIssueIsTerminal({
  urlKey,
  issueIdentifier,
  getWorkspaceAccessToken,
  fetchIssueContext,
}) {
  const token = await getWorkspaceAccessToken(urlKey);
  if (!token) throw new Error('no workspace access token');
  const answer = await fetchIssueContext(token, issueIdentifier);
  const issue =
    answer && typeof answer === 'object' && 'issue' in answer ? answer.issue : answer;
  const type = issue?.state?.type;
  // An issue whose state cannot be seen has not been shown to be open.
  if (!type) throw new Error('issue state unavailable');
  return TERMINAL_TYPES.includes(type);
}

// Triggered by the marker, never by kind: some kinds target closed work on purpose.
async function refuseTerminalAnchor({
  urlKey,
  issueIdentifier,
  composedRunMarker,
  getWorkspaceAccessToken,
  fetchIssueContext,
  cache,
}) {
  if (composedRunMarker == null) return;

  const invalid = validateOpaqueDispatchField(composedRunMarker, 'composedRunMarker', {
    maxLength: COMPOSED_RUN_MARKER_MAX_LENGTH,
  });
  if (invalid?.error) {
    throw refusal(invalid.error, 400, 'composedRunMarkerInvalid', { field: 'composedRunMarker' });
  }

  if (
    !issueIdentifier ||
    typeof getWorkspaceAccessToken !== 'function' ||
    typeof fetchIssueContext !== 'function'
  ) {
    return;
  }

  let terminal;
  try {
    terminal = await cache.get(`${urlKey}::${issueIdentifier}`, () =>
      readIssueIsTerminal({ urlKey, issueIdentifier, getWorkspaceAccessToken, fetchIssueContext }),
    );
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
// Ticket work at dispatch
// ---------------------------------------------------------------------------

async function resolveIssueAccess(issueAccess) {
  if (typeof issueAccess !== 'function') return null;
  try {
    const { provider, token } = (await issueAccess()) ?? {};
    if (!provider || !token) return null;
    if (
      typeof provider.issueDescription !== 'function' &&
      typeof provider.fetchIssueContext !== 'function'
    ) {
      return null;
    }
    if (provider.testTransport && isHermeticTestToken(token)) return null;
    return { provider, token };
  } catch {
    return null;
  }
}

// Lazy, and resolved at most once however many steps ask.
function shareIssueAccess(issueAccess) {
  let pending = null;
  return () => {
    pending ??= resolveIssueAccess(issueAccess);
    return pending;
  };
}

async function ensureTicketTask({ store, urlKey, ticket, accessFn, ms }) {
  if (typeof store.taskOnDispatch !== 'function') return;
  const where = `(${urlKey} ${ticket})`;
  const outcome = await settleWithin(() => store.taskOnDispatch(urlKey, ticket, accessFn), ms);
  if (outcome.status === 'timeout') {
    console.log(`[task-missing-at-dispatch] ${where} timed out (a task may still be made)`);
  } else if (outcome.status === 'failed') {
    console.log(`[task-missing-at-dispatch] ${where} failed (${errorText(outcome.error)})`);
  } else if (!outcome.value?.id) {
    const problem = outcome.value?.problem ? errorText(outcome.value.problem) : 'no task made';
    console.log(`[task-missing-at-dispatch] ${where} ${problem}`);
  }
}

async function ingestTicketComments({ urlKey, ticket, accessFn, ms }) {
  const where = `(${urlKey} ${ticket})`;
  const outcome = await settleWithin(async () => {
    const access = await accessFn();
    if (typeof access?.provider.fetchIssueComments !== 'function') return;
    const comments = await access.provider.fetchIssueComments(access.token, ticket);
    await ingestPersonComments({ urlKey, ticket, comments });
  }, ms);
  if (outcome.status === 'timeout') {
    console.log(
      `[comment-ingest] the seat's comment ingest timed out ${where} (a finding may still land)`,
    );
  } else if (outcome.status === 'failed') {
    console.log(
      `[comment-ingest] the seat's comment ingest failed: ${errorText(outcome.error)} ${where}`,
    );
  }
}

async function retryChildTickets({ urlKey, ticket, childTickets, accessFn, ms }) {
  const where = `(${urlKey} ${ticket})`;
  const outcome = await settleWithin(async () => {
    const access = await accessFn();
    return access ? childTickets(urlKey, ticket, access) : [];
  }, ms);
  if (outcome.status === 'timeout') {
    console.log(`[records] child-ticket retry timed out (a ticket may still land) ${where}`);
    return;
  }
  if (outcome.status === 'failed') {
    console.log(`[records] child-ticket retry failed: ${errorText(outcome.error)} ${where}`);
    return;
  }
  if (!Array.isArray(outcome.value)) return;
  for (const answer of outcome.value) {
    if (!answer?.error) continue;
    console.log(
      `[records] child ticket for ${answer.task} not made: ${errorText(answer.error)} ${where}`,
    );
  }
}

// Three best-effort steps in sequence, each with its own full deadline. None of
// them can refuse or fail the dispatch.
async function doTicketWork({
  store,
  urlKey,
  ticket,
  fresh,
  issueAccess,
  childTickets,
  seatTimeoutMs,
}) {
  if (!ticket) return;
  const ms = Number.isFinite(seatTimeoutMs) && seatTimeoutMs > 0 ? seatTimeoutMs : SEAT_TIMEOUT_MS;
  const accessFn = shareIssueAccess(issueAccess);

  await ensureTicketTask({ store, urlKey, ticket, accessFn, ms });
  if (typeof issueAccess !== 'function') return;
  await ingestTicketComments({ urlKey, ticket, accessFn, ms });
  if (fresh && typeof childTickets === 'function') {
    await retryChildTickets({ urlKey, ticket, childTickets, accessFn, ms });
  }
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

// Explicit value, then each preset config in order. When all are blank, the last
// config read decides which blank value (null or '') is kept.
function pickBeforeWorkspace(field, explicit, configTiers, kind, options) {
  if (!isBlank(explicit)) return { value: explicit, source: 'explicit' };
  let value = null;
  for (const { source, config } of configTiers) {
    const routing = options
      ? resolveRoutingFromConfig(config, kind, options)
      : resolveRoutingFromConfig(config, kind);
    value = routing?.[field] ?? null;
    if (!isBlank(value)) return { value, source };
  }
  return { value, source: 'none' };
}

function fillFromWorkspace(field, picked, workspace) {
  if (!isBlank(picked.value) || !workspace) return picked;
  return {
    value: workspace.values?.[field] ?? null,
    source: workspace.sources?.[field] ?? 'none',
    fromWorkspace: true,
  };
}

async function readWorkspaceDefaults({ urlKey, kind, store, harnessInForce, settleHarness }) {
  if (!store) return null;
  try {
    const defaults = await resolveDispatchDefaultsWithSources({
      urlKey,
      kind,
      store,
      harnessInForce,
      settleHarness,
    });
    return defaults ?? null;
  } catch {
    // Unreadable defaults are no defaults, as with an unreadable preset.
    return null;
  }
}

/**
 * Resolves model, harness and effort, each through its own tiers: explicit,
 * selected preset, anchor, workspace defaults. Harness goes first, because it
 * decides which config rows may supply the other two.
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
  const settling = Boolean(settleHarness && applyDefaultHarness);
  const configTiers = [
    { source: 'preset', config: preset?.config },
    { source: 'anchor', config: anchor?.presetConfig },
  ].filter((tier) => tier.config);
  const workspaceArgs = {
    urlKey,
    kind,
    store: workspacePreferencesStore,
    settleHarness: settling ? DEFAULT_DISPATCH_HARNESS : null,
  };
  let workspace; // undefined until read, null when there is nothing to read

  let harnessPick = pickBeforeWorkspace('harness', harness, configTiers, kind);
  if (isBlank(harnessPick.value) && !isBlank(anchor?.harness)) {
    harnessPick = { value: anchor.harness, source: 'anchor' };
  }
  if (settling && isBlank(harnessPick.value)) {
    workspace = await readWorkspaceDefaults({ ...workspaceArgs, harnessInForce: null });
    harnessPick = fillFromWorkspace('harness', harnessPick, workspace);
    // Only a blank harness is filled here. A whitespace-only one stays in force
    // until model and effort have been read.
    if (isBlank(harnessPick.value)) {
      harnessPick = { value: DEFAULT_DISPATCH_HARNESS, source: 'fallback' };
    }
  }

  const harnessInForce = isBlank(harnessPick.value) ? null : harnessPick.value;
  const options = { harnessInForce };
  let modelPick = pickBeforeWorkspace('model', model, configTiers, kind, options);
  let effortPick = pickBeforeWorkspace('effort', effort, configTiers, kind, options);

  if ([harnessPick, modelPick, effortPick].some((pick) => isBlank(pick.value))) {
    if (workspace === undefined) {
      workspace = await readWorkspaceDefaults({ ...workspaceArgs, harnessInForce });
    }
    harnessPick = fillFromWorkspace('harness', harnessPick, workspace);
    modelPick = fillFromWorkspace('model', modelPick, workspace);
    effortPick = fillFromWorkspace('effort', effortPick, workspace);
  }

  if (applyDefaultHarness) {
    const applied = applyDefaultDispatchHarness(harnessPick.value);
    if (applied !== harnessPick.value) harnessPick = { value: applied, source: 'fallback' };
  }

  let effortNotApplied = null;
  if (!isBlank(effortPick.value) && !effortAppliesTo(harnessPick.value)) {
    effortNotApplied = {
      requested: effortPick.value,
      harness: harnessPick.value,
      layer: effortPick.fromWorkspace ? 'workspace' : effortPick.source,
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
      effort: isBlank(effortPick.value) ? 'none' : effortPick.source,
    },
    ...(effortNotApplied ? { effortNotApplied } : {}),
  };
}

/** The resolved routing without its `sources`. */
export async function resolveRouting(args) {
  const { sources: _sources, ...routing } = await resolveRoutingWithSources(args);
  return routing;
}

// ---------------------------------------------------------------------------
// Row assembly
// ---------------------------------------------------------------------------

async function readSelectedPreset(dispatchPresetsStore, urlKey, presetId) {
  if (!presetId) return null;
  const preset = await readOptional(dispatchPresetsStore, 'get', urlKey, presetId);
  return preset?.config ? preset : null;
}

// Only autopilot rows carry a preset. It is copied so that later edits to the
// preset cannot reach a queued run.
function snapshotPreset(kind, preset, anchor) {
  if (kind !== 'autopilot') return { presetConfig: null, presetName: null };
  const config = preset ? preset.config : anchor?.presetConfig;
  const name = preset ? preset.name : anchor?.presetName;
  return {
    presetConfig: config ? structuredClone(config) : null,
    presetName: name ?? null,
  };
}

function acceptedCallerFields(fields) {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) => value !== undefined && !SERVER_ONLY_FIELDS.has(key),
    ),
  );
}

function givenValueMatches(given, anchored) {
  return isBlank(given) || given === anchored;
}

function inheritFromAnchor(fields, anchor) {
  if (!anchor) return {};
  const inherited = {
    runId: anchor.runId || anchor.reportsTo || fields.followUpTo,
    // Never the anchor's reportsTo: that would merge sibling workers into one step.
    stepId: anchor.stepId || fields.followUpTo,
  };
  if (isBlank(fields.issueIdentifier) && !isBlank(anchor.issueIdentifier)) {
    inherited.issueIdentifier = anchor.issueIdentifier;
    for (const key of ['issueId', 'issueTitle', 'issueUrl']) {
      inherited[key] = fields[key] || anchor[key] || null;
    }
  }
  if (
    isBlank(fields.issueSource) &&
    !isBlank(anchor.issueSource) &&
    givenValueMatches(fields.issueIdentifier, anchor.issueIdentifier) &&
    givenValueMatches(fields.issueId, anchor.issueId)
  ) {
    inherited.issueSource = anchor.issueSource;
  }
  return inherited;
}

function inheritStopAt({ kind, fields, fresh, run }) {
  return wantsInheritedStopAt({ kind, fields, fresh }) && run?.stopAt === 'pr'
    ? { stopAt: 'pr' }
    : {};
}

// Keys that are present only when they apply, never as null.
function conditionalFields({
  kind,
  admittedByPerson,
  heldWakeFor,
  resumesQuestion,
  grantDeclaration,
}) {
  const extra = {};
  if (kind && getJob(kind)?.surface === SURFACES.AGENT_SESSION) extra.jobId = kind;
  if (admittedByPerson) extra.personOriginated = true;
  if (isNonEmptyString(heldWakeFor)) extra.heldWakeFor = heldWakeFor;
  if (isNonEmptyString(resumesQuestion)) extra.resumesQuestion = resumesQuestion;
  if (grantDeclaration != null) extra.grantDeclaration = grantDeclaration;
  return extra;
}

// Telemetry only, so it is bounded as well as caught.
async function readConsumerLastSeen(dispatchTokenStore, urlKey, proxyTokenStore) {
  if (!dispatchTokenStore && !proxyTokenStore) return null;
  const stamp = await valueWithin(
    () => getConsumerLastSeenAt(dispatchTokenStore, urlKey, proxyTokenStore),
    SEAT_TIMEOUT_MS,
  );
  return stamp ?? null;
}

// Attaches to a copy: a store may hand back the very object it keeps, and these
// notes must never be stored.
function withNotes(item, { budgetPosition, effortNotApplied }) {
  if (!item || (!budgetPosition && !effortNotApplied)) return item;
  return {
    ...item,
    ...(budgetPosition ? { budgetPosition } : {}),
    ...(effortNotApplied ? { effortNotApplied } : {}),
  };
}

// ---------------------------------------------------------------------------
// The factory
// ---------------------------------------------------------------------------

/**
 * Turns one external dispatch request into one queued item. Refusals are thrown
 * Errors with a `status` and a single tag property holding the response body.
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
  assertDispatchable(store, urlKey);

  const fields = requestedFields ?? {};
  const kind =
    effectiveDispatchKind({ kind: requestedKind, promptName: fields.promptName }) ?? null;
  const followUpTo = fields.followUpTo ?? null;
  const fresh = followUpTo === null && fields.abort !== true;
  const nowMs = epochMs(now);

  // Every refusal comes before finalizePrompt, which mints a single-use credential.
  refuseJudgingFollowUp(kind, fields);
  const admittedByPerson = await refuseStoppedRun({
    store,
    urlKey,
    kind,
    fields,
    personOriginated,
  });
  await refuseDuplicate({ store, urlKey, kind, fields, fresh, nowMs });
  await refuseOverRunLimit({ runGate, kind, fields, fresh, nowMs });

  // Read once, for the budget guard, the close-out guard and stopAt.
  const run = (needsReportsToRun({ store, kind, fields, fresh })
    ? await readOptional(store, 'getItemStatus', urlKey, fields.reportsTo)
    : null);
  const budgetPosition = await refuseOverTaskBudget({ store, urlKey, fields, fresh, run });
  refuseCloseOut({ kind, fields, fresh, run });
  await refuseTerminalAnchor({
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

  // The row being resumed, if there is one and it can be read.
  const anchor = (followUpTo
    ? await readOptional(store, 'getItemStatus', urlKey, followUpTo)
    : null);
  const preset = await readSelectedPreset(dispatchPresetsStore, urlKey, presetId);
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
  const { presetConfig, presetName } = snapshotPreset(kind, preset, anchor);

  const id = randomUUID();
  const passId = passIdFor({ kind, id, resumedPassId: anchor?.passId ?? null, followUpTo });
  const finalized = finalizePrompt
    ? await finalizePrompt(routing.harness, kind, { id, passId })
    : { prompt };
  const consumerLastSeenAt = await readConsumerLastSeen(
    dispatchTokenStore,
    urlKey,
    proxyTokenStore,
  );

  const row = {
    ...acceptedCallerFields(fields),
    ...inheritFromAnchor(fields, anchor),
    ...inheritStopAt({ kind, fields, fresh, run }),
    prompt: kickoffHeadingFor(finalized?.prompt, kind, followUpTo, id),
    kind,
    model: routing.model,
    harness: routing.harness,
    terminal: isBlank(terminal) ? null : terminal,
    effort: routing.effort,
    presetConfig,
    presetName,
    bootstrapToken: finalized?.bootstrapToken ?? null,
    consumerLastSeenAt,
    ...conditionalFields({
      kind,
      admittedByPerson,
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

  return withNotes(item, { budgetPosition, effortNotApplied: routing.effortNotApplied });
}
```

I haven't run this or checked it against the project's other files. Where the definition left room, I chose the following:

- **Attached notes:** `budgetPosition` and `effortNotApplied` go on a shallow copy of the store's item, so a store that returns its own live object never ends up holding them. With nothing to attach, you get the store's object itself.
- **Unreadable workspace defaults:** if the workspace resolver throws, it counts as having no defaults, the same as an unreadable preset.
- **Harness in force without settling:** preset and anchor configs are read against the harness from the explicit, preset or anchor tiers. A harness that comes only from workspace defaults isn't used to filter them unless `settleHarness` is on.
- **Terminal-anchor guard:** an issue that comes back without a state type is refused as unverified.
- **Last-seen stamp:** the read is limited to `SEAT_TIMEOUT_MS`, so a hung read can't block the enqueue.
- **Log lines:** `${error}` prints the error's message, without the `Error:` prefix.