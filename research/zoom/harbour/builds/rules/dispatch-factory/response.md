```js
/**
 * The single place where an external dispatch request becomes a queued dispatch
 * item: guards, routing, inheritance from the resumed row, prompt finalization,
 * then one enqueue. Store-internal writes (cascade aborts, wake follow-ups) do
 * not come through here.
 *
 * Every refusal happens before `finalizePrompt`, because that call mints a
 * single-use credential.
 *
 * Tests read this file as text. Keep helpers above createDispatchItem, declare
 * none inside it, and keep the run and anchor reads directly under their
 * `const … = (` lines.
 */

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
import {
  resolveDispatchDefaultsWithSources,
  resolveRoutingFromConfig,
} from './workspace-preferences.js';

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

/** Keys only the server may set, so a caller's copy in `fields` is always dropped. */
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

function isFn(value) {
  return typeof value === 'function';
}

function blankToNull(value) {
  if (typeof value === 'string' && value.trim() === '') return null;
  return value ?? null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value !== '';
}

function errorText(error) {
  return error?.message ?? String(error);
}

/** Awaits a read; a sync throw, a rejection or an undefined answer all become null. */
async function readOrNull(read) {
  try {
    return (await read()) ?? null;
  } catch {
    return null;
  }
}

/**
 * Runs a thunk against a deadline and reports what happened. Never rejects.
 * The timer is deliberately not unref'd: it must keep the process alive. A
 * rejection arriving after the deadline is still handled here.
 */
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

function epochMs(now) {
  const value = isFn(now) ? now() : now;
  const ms = value instanceof Date ? value.getTime() : value;
  return Number.isFinite(ms) ? ms : Date.now();
}

function refusal(status, tag, body, message) {
  return Object.assign(new Error(message), { status, [tag]: body });
}

function assertSetup(store, urlKey) {
  if (!isFn(store?.addItem)) {
    throw new Error('createDispatchItem requires a dispatch store with addItem');
  }
  if (!urlKey) throw new Error('createDispatchItem requires a urlKey');
}

function isFreshRow(fields) {
  return fields.followUpTo == null && fields.abort !== true;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/** First non-blank candidate from `[source, value]` pairs. */
function firstSet(candidates) {
  for (const [source, candidate] of candidates) {
    const value = blankToNull(candidate);
    if (value !== null) return { value, source };
  }
  return { value: null, source: 'none' };
}

function routingFromConfig(config, kind, harnessInForce = null) {
  if (!config) return {};
  const routing = harnessInForce === null
    ? resolveRoutingFromConfig(config, kind)
    : resolveRoutingFromConfig(config, kind, { harnessInForce });
  return routing ?? {};
}

function orWorkspaceDefault(current, defaults, field) {
  if (current.value !== null) return current;
  const value = blankToNull(defaults?.values?.[field]);
  if (value === null) return current;
  return { value, source: defaults.sources?.[field] ?? 'default' };
}

function orDefaultHarness(current) {
  if (current.value !== null) return current;
  return { value: applyDefaultDispatchHarness(null), source: 'fallback' };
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
  const presetConfig = preset?.config ?? null;
  const anchorConfig = anchor?.presetConfig ?? null;

  const readDefaults = async (harnessInForce) => {
    if (!workspacePreferencesStore) return null;
    return readOrNull(() => resolveDispatchDefaultsWithSources({
      urlKey,
      kind,
      store: workspacePreferencesStore,
      harnessInForce,
      settleHarness: settling ? DEFAULT_DISPATCH_HARNESS : null,
    }));
  };

  let defaults; // undefined until read; read at most once

  let harnessPick = firstSet([
    ['explicit', harness],
    ['preset', routingFromConfig(presetConfig, kind).harness],
    ['anchor', routingFromConfig(anchorConfig, kind).harness],
    ['anchor', anchor?.harness],
  ]);

  if (settling && harnessPick.value === null) {
    defaults = await readDefaults(null);
    harnessPick = orDefaultHarness(orWorkspaceDefault(harnessPick, defaults, 'harness'));
  }

  // Without settling, this harness may still be blank. It is left blank here so
  // it does not filter config rows as if the caller had asked for the default.
  const fromPreset = routingFromConfig(presetConfig, kind, harnessPick.value);
  const fromAnchor = routingFromConfig(anchorConfig, kind, harnessPick.value);

  let modelPick = firstSet([
    ['explicit', model],
    ['preset', fromPreset.model],
    ['anchor', fromAnchor.model],
  ]);
  let effortPick = firstSet([
    ['explicit', effort],
    ['preset', fromPreset.effort],
    ['anchor', fromAnchor.effort],
  ]);

  const someBlank = [harnessPick, modelPick, effortPick].some((pick) => pick.value === null);
  if (defaults === undefined && someBlank) {
    defaults = await readDefaults(harnessPick.value);
  }
  harnessPick = orWorkspaceDefault(harnessPick, defaults, 'harness');
  modelPick = orWorkspaceDefault(modelPick, defaults, 'model');
  effortPick = orWorkspaceDefault(effortPick, defaults, 'effort');

  if (applyDefaultHarness) harnessPick = orDefaultHarness(harnessPick);

  let effortNotApplied = null;
  if (
    effortPick.value !== null
    && harnessPick.value !== null
    && !effortAppliesTo(harnessPick.value)
  ) {
    effortNotApplied = {
      requested: effortPick.value,
      harness: harnessPick.value,
      layer: ['explicit', 'preset', 'anchor'].includes(effortPick.source)
        ? effortPick.source
        : 'workspace',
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

export async function resolveRouting(args) {
  const { sources: _sources, ...routing } = await resolveRoutingWithSources(args);
  return routing;
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

function guardJudgingRun({ kind, fields }) {
  const { followUpTo } = fields;
  if (fields.abort === true || followUpTo == null || !judgesAs(kind)) return;
  throw refusal(
    400,
    'judgingRunNotFresh',
    { code: JUDGING_RUN_NOT_FRESH_CODE, kind, followUpTo },
    `A ${kind} run judges work, so it must start in a fresh session from its template alone, never as a follow-up: start it with POST /api/proxy/recommend-and-dispatch {"issueIdentifier": "<id>", "kind": "${kind}"} and no followUpTo`,
  );
}

/**
 * Refuses work for a stopped run. Returns true only for the one admitted
 * exception: a person forcing a follow-up into a run that is stopped.
 */
async function guardStoppedRun({ store, urlKey, kind, fields, personOriginated }) {
  if (fields.abort === true) return false;
  const { reportsTo, followUpTo } = fields;

  for (const id of [reportsTo, followUpTo]) {
    if (!id) continue;
    const stopped = await readOrNull(() => store.isRunStopped(urlKey, id));
    if (stopped !== true) continue;

    const personReopens = personOriginated === true
      && fields.force === true
      && !reportsTo
      && kind !== 'wake';
    if (personReopens) return true;

    throw refusal(
      409,
      'runStopped',
      { code: RUN_STOPPED_CODE, id },
      'The run was stopped and takes no more work. Start a new run instead.',
    );
  }
  return false;
}

async function guardDuplicate({ store, urlKey, kind, fields, nowMs }) {
  const { issueIdentifier } = fields;
  if (!isFreshRow(fields) || fields.force === true || !issueIdentifier) return;

  const earlier = await readOrNull(() => store.findRecentFreshDispatch(urlKey, {
    issueIdentifier,
    kind,
    since: new Date(nowMs - DUPLICATE_DISPATCH_WINDOW_MS),
  }));
  if (!earlier?.dispatchedAt) return;
  const dispatchedMs = new Date(earlier.dispatchedAt).getTime();
  if (!Number.isFinite(dispatchedMs)) return;

  const secondsLeft = Math.ceil((dispatchedMs + DUPLICATE_DISPATCH_WINDOW_MS - nowMs) / 1000);
  throw refusal(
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
    'A dispatch for this issue and kind was created moments ago',
  );
}

/** Fails closed: a gate that throws or answers nothing is refused as unverified. */
async function guardRunLimit({ runGate, kind, fields, nowMs }) {
  if (runGate == null) return;
  if (!isFreshRow(fields) || fields.cascade === true || fields.reportsTo || kind === 'wake') return;

  const gate = await readOrNull(runGate);
  if (gate?.allowed === true) return;
  const { status, body } = runRefusal(gate, nowMs);
  throw refusal(status, 'runLimit', body, body.error);
}

function budgetApplies(store, fields) {
  return isFreshRow(fields)
    && Boolean(fields.issueIdentifier)
    && Boolean(fields.reportsTo)
    && isFn(store.countDistinctTasksForRun);
}

function mayInheritStopAt(kind, fields) {
  return kind === 'autopilot' && isFreshRow(fields) && fields.stopAt == null;
}

/** Whether anything in this dispatch depends on the `reportsTo` run's row. */
function needsRunRow(store, kind, fields) {
  if (!fields.reportsTo) return false;
  return budgetApplies(store, fields)
    || (kind === 'close-out' && isFreshRow(fields))
    || mayInheritStopAt(kind, fields);
}

/** Returns the admitted budget position, or null when no budget applies. */
async function guardTaskBudget({ store, urlKey, fields, run }) {
  if (!budgetApplies(store, fields)) return null;
  const maxTasks = run?.maxTasks;
  if (typeof maxTasks !== 'number' || !(maxTasks >= 1)) return null;

  const { reportsTo, issueIdentifier } = fields;
  const tally = await readOrNull(
    () => store.countDistinctTasksForRun(urlKey, reportsTo, issueIdentifier),
  );
  const count = Number.isFinite(tally?.count) ? tally.count : null;
  if (count === null) {
    throw refusal(
      409,
      'budgetExhausted',
      { code: BUDGET_EXHAUSTED_CODE, bound: 'tasks', count: null, maxTasks, reportsTo },
      'Could not verify the task budget for this run',
    );
  }

  if (tally.alreadyCounted) return { tasks: { count, maxTasks } };
  if (count >= maxTasks) {
    throw refusal(
      409,
      'budgetExhausted',
      { code: BUDGET_EXHAUSTED_CODE, bound: 'tasks', count, maxTasks, reportsTo },
      `This run's task budget (${maxTasks}) has been reached`,
    );
  }
  return { tasks: { count: count + 1, maxTasks } };
}

function guardCloseOut({ kind, fields, run }) {
  if (kind !== 'close-out' || !isFreshRow(fields) || run?.stopAt !== 'pr') return;
  throw refusal(
    409,
    'closeOutRefusal',
    { code: CLOSE_OUT_IS_THE_PERSONS_CODE, reportsTo: fields.reportsTo },
    "This run stops at its PR — close-out is the person's to send",
  );
}

/** Reads whether an issue is in a terminal state; throws when it cannot tell. */
async function readIssueIsTerminal({
  urlKey,
  issueIdentifier,
  getWorkspaceAccessToken,
  fetchIssueContext,
}) {
  const token = await getWorkspaceAccessToken(urlKey);
  if (!token) throw new Error('no workspace access token');
  const context = await fetchIssueContext(token, issueIdentifier);
  const issue = context && 'issue' in context ? context.issue : context;
  const stateType = issue?.state?.type;
  if (!stateType) throw new Error('issue state is unreadable');
  return TERMINAL_TYPES.includes(stateType);
}

/** Triggered by the marker, never by kind: some kinds deliberately target closed work. */
async function guardTerminalAnchor({
  urlKey,
  fields,
  composedRunMarker,
  getWorkspaceAccessToken,
  fetchIssueContext,
  guardTaskDoneCache,
}) {
  if (composedRunMarker == null) return;

  const invalid = validateOpaqueDispatchField(composedRunMarker, 'composedRunMarker', {
    maxLength: COMPOSED_RUN_MARKER_MAX_LENGTH,
  });
  if (invalid) {
    throw refusal(400, 'composedRunMarkerInvalid', { field: 'composedRunMarker' }, invalid.error);
  }

  const { issueIdentifier } = fields;
  if (!issueIdentifier || !isFn(getWorkspaceAccessToken) || !isFn(fetchIssueContext)) return;

  const cache = guardTaskDoneCache ?? dispatchGuardTaskDoneCache;
  let terminal;
  try {
    // A producer error propagates out of the cache uncached.
    terminal = await cache.get(`${urlKey}::${issueIdentifier}`, () => readIssueIsTerminal({
      urlKey,
      issueIdentifier,
      getWorkspaceAccessToken,
      fetchIssueContext,
    }));
  } catch {
    throw refusal(
      409,
      'anchorTerminalRefusal',
      { code: ANCHOR_TERMINAL_CODE, issueIdentifier, verified: false },
      'Could not verify the anchor issue is not terminal — refusing this composed-run dispatch',
    );
  }
  if (terminal) {
    throw refusal(
      409,
      'anchorTerminalRefusal',
      { code: ANCHOR_TERMINAL_CODE, issueIdentifier, verified: true },
      'The anchor issue is terminal — refusing this composed-run dispatch',
    );
  }
}

// ---------------------------------------------------------------------------
// Ticket work at dispatch: best effort, bounded, never refuses
// ---------------------------------------------------------------------------

async function resolveIssueAccess(issueAccess) {
  if (!isFn(issueAccess)) return null;
  try {
    const { provider, token } = (await issueAccess()) ?? {};
    if (!provider || !token) return null;
    if (!isFn(provider.issueDescription) && !isFn(provider.fetchIssueContext)) return null;
    if (provider.testTransport && isHermeticTestToken(token)) return null;
    return { provider, token };
  } catch {
    return null;
  }
}

/** An access reader that resolves at most once, on first use. */
function shareIssueAccess(issueAccess) {
  let pending = null;
  return () => {
    pending ??= resolveIssueAccess(issueAccess);
    return pending;
  };
}

async function makeTicketTask({ store, urlKey, ticket, accessFn, deadlineMs }) {
  if (!isFn(store.taskOnDispatch)) return;
  const prefix = `[task-missing-at-dispatch] (${urlKey} ${ticket})`;
  const outcome = await settleWithin(
    () => store.taskOnDispatch(urlKey, ticket, accessFn),
    deadlineMs,
  );
  if (outcome.status === 'timeout') {
    console.log(`${prefix} timed out (a task may still be made)`);
  } else if (outcome.status === 'failed') {
    console.log(`${prefix} failed (${errorText(outcome.error)})`);
  } else if (!outcome.value?.id) {
    console.log(`${prefix} ${outcome.value?.problem || 'no task made'}`);
  }
}

async function ingestTicketComments({ urlKey, ticket, accessFn, deadlineMs }) {
  const where = `(${urlKey} ${ticket})`;
  const outcome = await settleWithin(async () => {
    const access = await accessFn();
    if (!isFn(access?.provider.fetchIssueComments)) return;
    const comments = await access.provider.fetchIssueComments(access.token, ticket);
    await ingestPersonComments({ urlKey, ticket, comments });
  }, deadlineMs);
  if (outcome.status === 'timeout') {
    console.log(`[comment-ingest] the seat's comment ingest timed out ${where} (a finding may still land)`);
  } else if (outcome.status === 'failed') {
    console.log(`[comment-ingest] the seat's comment ingest failed: ${errorText(outcome.error)} ${where}`);
  }
}

async function retryChildTickets({ urlKey, ticket, childTickets, accessFn, deadlineMs }) {
  const where = `(${urlKey} ${ticket})`;
  const outcome = await settleWithin(async () => {
    const access = await accessFn();
    return access ? childTickets(urlKey, ticket, access) : [];
  }, deadlineMs);
  if (outcome.status === 'timeout') {
    console.log(`[records] child-ticket retry timed out (a ticket may still land) ${where}`);
    return;
  }
  if (outcome.status === 'failed') {
    console.log(`[records] child-ticket retry failed: ${errorText(outcome.error)} ${where}`);
    return;
  }
  const answers = Array.isArray(outcome.value) ? outcome.value : [];
  for (const answer of answers) {
    if (!answer?.error) continue;
    console.log(`[records] child ticket for ${answer.task} not made: ${errorText(answer.error)} ${where}`);
  }
}

/** The three steps run in sequence, each with its own full deadline. */
async function doTicketWork({ store, urlKey, fields, issueAccess, childTickets, deadlineMs }) {
  const ticket = fields.issueIdentifier;
  if (!ticket) return;
  const accessFn = shareIssueAccess(issueAccess);

  await makeTicketTask({ store, urlKey, ticket, accessFn, deadlineMs });
  if (!isFn(issueAccess)) return;
  await ingestTicketComments({ urlKey, ticket, accessFn, deadlineMs });
  if (isFn(childTickets) && isFreshRow(fields)) {
    await retryChildTickets({ urlKey, ticket, childTickets, accessFn, deadlineMs });
  }
}

function seatDeadline(seatTimeoutMs) {
  return Number.isFinite(seatTimeoutMs) && seatTimeoutMs > 0 ? seatTimeoutMs : SEAT_TIMEOUT_MS;
}

// ---------------------------------------------------------------------------
// Row assembly
// ---------------------------------------------------------------------------

async function readPreset(dispatchPresetsStore, urlKey, presetId) {
  if (!dispatchPresetsStore || !presetId) return null;
  const preset = await readOrNull(() => dispatchPresetsStore.get(urlKey, presetId));
  return preset?.config ? preset : null;
}

/** Only autopilot rows carry a snapshot. An uncloneable config throws. */
function snapshotPreset(kind, preset, anchor) {
  if (kind !== 'autopilot') return { presetConfig: null, presetName: null };
  const config = preset ? preset.config : anchor?.presetConfig;
  const name = preset ? preset.name : anchor?.presetName;
  return {
    presetConfig: config == null ? null : structuredClone(config),
    presetName: name ?? null,
  };
}

function callerFields(fields) {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) => value !== undefined && !SERVER_ONLY_FIELDS.has(key),
    ),
  );
}

function inheritFromAnchor(fields, anchor) {
  if (!anchor) return {};
  const { followUpTo } = fields;
  const inherited = {
    runId: anchor.runId || anchor.reportsTo || followUpTo,
    // Never reportsTo: that would merge sibling workers into one step.
    stepId: anchor.stepId || followUpTo,
  };

  if (!fields.issueIdentifier && anchor.issueIdentifier) {
    inherited.issueIdentifier = anchor.issueIdentifier;
    for (const key of ['issueId', 'issueTitle', 'issueUrl']) {
      inherited[key] = fields[key] || anchor[key] || null;
    }
  }

  const sameIssue = ['issueIdentifier', 'issueId'].every(
    (key) => !fields[key] || fields[key] === anchor[key],
  );
  if (!fields.issueSource && anchor.issueSource && sameIssue) {
    inherited.issueSource = anchor.issueSource;
  }
  return inherited;
}

function inheritStopAt(kind, fields, run) {
  return mayInheritStopAt(kind, fields) && run?.stopAt === 'pr' ? { stopAt: 'pr' } : {};
}

/** Keys that appear on the row only when they apply, never as null. */
function serverFields({
  kind,
  reopensStoppedRun,
  heldWakeFor,
  resumesQuestion,
  grantDeclaration,
}) {
  const extra = {};
  if (kind && getJob(kind)?.surface === SURFACES.AGENT_SESSION) extra.jobId = kind;
  if (reopensStoppedRun) extra.personOriginated = true;
  if (isNonEmptyString(heldWakeFor)) extra.heldWakeFor = heldWakeFor;
  if (isNonEmptyString(resumesQuestion)) extra.resumesQuestion = resumesQuestion;
  if (grantDeclaration != null) extra.grantDeclaration = grantDeclaration;
  return extra;
}

function storedPrompt(prompt, kind, followUpTo, id) {
  // An abort may carry no prompt at all, which leaves nothing to head.
  if (typeof prompt !== 'string') return prompt ?? null;
  return kickoffHeadingFor(prompt, kind, followUpTo, id);
}

/**
 * Adds response-only details to a copy of the item, so a store that returns its
 * live row never ends up holding them.
 */
function withResponseDetails(item, { budgetPosition, effortNotApplied }) {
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
  assertSetup(store, urlKey);

  const fields = requestedFields ?? {};
  const kind = effectiveDispatchKind({ kind: requestedKind, promptName: fields.promptName });
  const followUpTo = fields.followUpTo ?? null;
  const nowMs = epochMs(now);
  const deadlineMs = seatDeadline(seatTimeoutMs);

  // Guards. All of them come before the prompt is finalized.
  guardJudgingRun({ kind, fields });
  const reopensStoppedRun = await guardStoppedRun({
    store, urlKey, kind, fields, personOriginated,
  });
  await guardDuplicate({ store, urlKey, kind, fields, nowMs });
  await guardRunLimit({ runGate, kind, fields, nowMs });

  const run = (needsRunRow(store, kind, fields))
    ? await readOrNull(() => store.getItemStatus(urlKey, fields.reportsTo))
    : null;
  const budgetPosition = await guardTaskBudget({ store, urlKey, fields, run });
  guardCloseOut({ kind, fields, run });
  await guardTerminalAnchor({
    urlKey,
    fields,
    composedRunMarker,
    getWorkspaceAccessToken,
    fetchIssueContext,
    guardTaskDoneCache,
  });

  await doTicketWork({ store, urlKey, fields, issueAccess, childTickets, deadlineMs });

  // Routing and inheritance.
  const anchor = (followUpTo !== null)
    ? await readOrNull(() => store.getItemStatus(urlKey, followUpTo))
    : null;
  const preset = await readPreset(dispatchPresetsStore, urlKey, presetId);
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
  const snapshot = snapshotPreset(kind, preset, anchor);

  // Identity, then the prompt, which may embed that identity.
  const id = randomUUID();
  const passId = passIdFor({ kind, id, resumedPassId: anchor?.passId ?? null, followUpTo });
  const finalized = finalizePrompt
    ? await finalizePrompt(routing.harness, kind, { id, passId })
    : { prompt };

  // Telemetry only, so it is bounded: a hung read must not strand the credential.
  const consumerLastSeenAt = await valueWithin(
    () => getConsumerLastSeenAt(dispatchTokenStore, urlKey, proxyTokenStore),
    deadlineMs,
  );

  const row = {
    ...callerFields(fields),
    ...inheritFromAnchor(fields, anchor),
    ...inheritStopAt(kind, fields, run),
    prompt: storedPrompt(finalized?.prompt, kind, followUpTo, id),
    kind,
    model: routing.model,
    harness: routing.harness,
    terminal: blankToNull(terminal),
    effort: routing.effort,
    ...snapshot,
    bootstrapToken: finalized?.bootstrapToken ?? null,
    consumerLastSeenAt: consumerLastSeenAt ?? null,
    ...serverFields({
      kind,
      reopensStoppedRun,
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

I haven't run this or checked it against your test suite. These are the choices I made where the definition was open:

- **Person-forced follow-ups:** `personOriginated: true` is stored only when the run was actually read as stopped and the exception let the row in. A forced follow-up into a live run doesn't get it.
- **Response-only details:** `budgetPosition` and `effortNotApplied` go on a shallow copy of the store's item, so a store that returns its live row never ends up holding them. When neither applies, you get the store's own object back.
- **Dropped effort:** when the harness has no effort control, `sources.effort` becomes `none`, and the original tier is in `effortNotApplied.layer`. If no harness resolves at all, the effort is kept.
- **Last-seen stamp:** this read uses the same deadline as the ticket work, so a hung read can't block the enqueue after the credential is minted.
- **Terminal-anchor guard:** it reads `issue.state.type`. If that is missing, the issue counts as unverified and the dispatch is refused.
- **Missing count method:** if the store has no `countDistinctTasksForRun`, the task budget is disabled. If the method exists but fails, the dispatch is refused.
- **Null `stopAt`:** a caller's `stopAt: null` counts as not supplied, so an `autopilot` row can still inherit `'pr'`.