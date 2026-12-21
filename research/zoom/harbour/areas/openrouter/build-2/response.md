```js
/**
 * OpenRouter client and next-step recommendations.
 *
 * Harbour's only route to OpenRouter: stage recommendations, general and
 * tool-calling chat, model facts (names, prices, abilities, free tier), and the
 * ticket views that go into prompts.
 */

import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

import {
  buildRouterPrompt,
  routeStage,
  parseRecommendedAction,
  parseDeferTo,
} from './stage-router.js';
import { deriveDispatchKind, generatePrompt } from './prompt-templates.js';
import { ticketText, formatAttachmentsSection } from './prompt-formatters.js';
import {
  compareByIdentifier,
  assembleTrailFacts,
  formatTrailFactsBlock,
  assembleNodeFacts,
  formatNodeFactsBlock,
  reviewLoopStep,
} from './recommendation-facts.js';
import { formatRecentRuns, WAITING_ON_A_PERSON, IMPLEMENTATION_KIND } from './recent-runs.js';
import { liveWaitOf, isLiveRun } from './run-live-wait.js';
import { closeOutDecision } from './run-closeout-state.js';
import { findingsNotRead } from './close-out-findings.js';
import { planFactsNotMeasured } from './records/plan-facts.js';
import { isSummaryBody } from './records/summary.js';
import { personFindingOfComment } from './comment-ingest.js';
import { textWithoutPlan } from './legacy-plan-text.js';
import { isTerminalState } from './providers/state-map.js';
import { BLIND_READ_KIND } from './prompts/blind-read-words.js';
import { isPeriodicalReview } from './periodicals.js';
import { toEpochMs } from './utils/time.js';
import { getDisplayPricing, resolveWorkerModelId } from './model-pricing.js';
import { getCachedCatalogModel } from './openrouter-catalog.js';
import { claudeAliasModel } from './model-routing-harnesses.js';
import { openRouterHttpError, openRouterTimeoutError } from './openrouter-error.js';
import { PUBLIC_REPO_URL } from './public-repo.js';

export { parseRecommendedAction, parseDeferTo };

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const OPENROUTER_API_URL =
  process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions';

/** Sent on every request. Nothing may remove or weaken it. */
export const OPENROUTER_DATA_POLICY = Object.freeze({ zdr: true, data_collection: 'deny' });

export const DEFAULT_MODEL = 'openai/gpt-5.4-mini';

export const SUGGESTED_MODEL_IDS = Object.freeze([
  'openai/gpt-5.4-mini',
  'openai/gpt-6.1-sol',
  'anthropic/claude-haiku-5.5',
  'anthropic/claude-sonnet-4.6',
  'anthropic/claude-opus-4.8',
  'openai/gpt-5.5',
  'openai/gpt-5.5-pro',
  'anthropic/claude-sonnet-5',
  'anthropic/claude-opus-5',
  'anthropic/claude-fable-5',
  'anthropic/claude-haiku-4.5',
  'openai/gpt-5.6-sol',
]);

/**
 * Models allowed on the operator's shared key. Kept by hand on purpose: this
 * list decides what may be spent on that key, so it must never be derived from
 * the suggested list or the catalog.
 */
export const FREE_TIER_MODEL_IDS = Object.freeze([
  'openai/gpt-5.4-mini',
  'anthropic/claude-sonnet-4.6',
  'anthropic/claude-opus-4.8',
  'openai/gpt-5.5',
  'openai/gpt-5.5-pro',
  'anthropic/claude-sonnet-5',
  'anthropic/claude-opus-5',
  'anthropic/claude-fable-5',
  'anthropic/claude-haiku-4.5',
  'openai/gpt-5.6-sol',
]);

export const DEFAULT_MAX_TOOL_ITERATIONS = 4;
export const TOOL_RESULT_MAX_CHARS = 4000;

export const EPIC_CHILD_THRESHOLD = 4;
export const EPIC_TITLE_PATTERN = /\b(?:phase|migration|epic)\b|\u2014/i;
export const COUSIN_CAP = 20;
export const SIBLING_CAP = 5;
export const SELECTOR_COMMENTS = 3;
export const SELECTOR_COMMENT_CAP = 2000;

const REQUEST_TIMEOUT_MS = 120_000;
const CHARS_PER_TOKEN = 4;
const MIN_REASONING_ALLOWANCE = 2000;
const MAX_REASONING_ALLOWANCE = 8000;
const ROUTING_PROSE_TOKENS = 8000;
const BLIND_READ_ATTEMPTS = 2;
const LOOK_FIRST_STEPS = ['survey-task', 'survey-place', 'scoping'];

const KEY_MISSING = 'OpenRouter API key is not configured.';
const RECOMMENDATION_KEY_MISSING =
  `${KEY_MISSING} Connect your OpenRouter account or set OPENROUTER_API_KEY.`;
const NO_RECORDS_REASON = 'no records read for this selector';

const noop = () => {};

const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const finiteOrNull = (value) => (Number.isFinite(value) ? value : null);
const listOf = (value) => (Array.isArray(value) ? value : []);

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

let llmCallRecorder = null;
let promptTraceRecorder = null;
let fetchImpl = null;

const functionOrNull = (fn) => (typeof fn === 'function' ? fn : null);

export function setLlmCallRecorder(fn) {
  llmCallRecorder = functionOrNull(fn);
}

export function setPromptTraceRecorder(fn) {
  promptTraceRecorder = functionOrNull(fn);
}

export function setFetchImpl(fn) {
  fetchImpl = functionOrNull(fn);
}

/** Fire and forget: neither a throw nor a rejection may reach the call. */
function fireHook(hook, payload) {
  if (!hook) return;
  try {
    Promise.resolve(hook(payload)).catch(noop);
  } catch {
    // A recorder must never affect the call it records.
  }
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

const trimmedOrUndefined = (value) =>
  (typeof value === 'string' && value.trim()) || undefined;

export function getPaidEnvKey() {
  return trimmedOrUndefined(process.env.OPENROUTER_API_KEY);
}

export function hasPaidEnvKey() {
  return getPaidEnvKey() !== undefined;
}

export function isRecommendationEnabled(sessionApiKey = null) {
  return resolveApiKey(sessionApiKey) !== undefined;
}

function resolveApiKey(explicitKey) {
  return trimmedOrUndefined(explicitKey) ?? getPaidEnvKey();
}

/** The checks every call makes before anything else: key, then abort. */
function requireCallable({ apiKey, signal }, missingKeyMessage) {
  const key = resolveApiKey(apiKey);
  if (!key) throw new Error(missingKeyMessage);
  throwIfAborted(signal);
  return key;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw openRouterTimeoutError();
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export function isSuggestedModel(id) {
  return SUGGESTED_MODEL_IDS.includes(id);
}

export function suggestedModels() {
  return SUGGESTED_MODEL_IDS.map((id) => ({
    id,
    name: getModelDisplayName(id),
    pricing: getDisplayPricing(id) ?? null,
  }));
}

export function resolveFreeTierModel() {
  const configured = trimmedOrUndefined(process.env.OPENROUTER_FREE_TIER_MODEL);
  return FREE_TIER_MODEL_IDS.includes(configured) ? configured : DEFAULT_MODEL;
}

export function getFreeTierModelConfigWarning() {
  const configured = trimmedOrUndefined(process.env.OPENROUTER_FREE_TIER_MODEL);
  if (!configured || FREE_TIER_MODEL_IDS.includes(configured)) return null;
  return (
    `OPENROUTER_FREE_TIER_MODEL="${configured}" is not a curated model id — ignoring it. ` +
    `Free-tier requests stay on ${DEFAULT_MODEL}. Valid ids: ${FREE_TIER_MODEL_IDS.join(', ')}`
  );
}

export function getModelDisplayName(modelId) {
  const id = modelId || DEFAULT_MODEL;

  const catalogName = getCachedCatalogModel(id)?.name;
  if (typeof catalogName === 'string' && catalogName.trim() && catalogName !== id) {
    return catalogName.replace(/^[^:]{1,40}:\s+/, '');
  }

  const aliased = claudeAliasModel(id);
  if (aliased && aliased !== id) return getModelDisplayName(aliased);

  const claude = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (claude) {
    const [, family, major, minor] = claude;
    const version = minor === undefined ? major : `${major}.${minor}`;
    return `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version}`;
  }

  return id.slice(id.indexOf('/') + 1);
}

export function formatModelPricing(model) {
  const { prompt, completion } = model?.pricing ?? {};
  if (!Number.isFinite(prompt) || !Number.isFinite(completion)) return null;
  return `$${prompt.toFixed(2)} in / $${completion.toFixed(2)} out per 1M tokens`;
}

export function getModelPricingHint(modelId) {
  if (!modelId) return null;
  // An alias resolves to a Claude id, which needs mapping to a priceable one.
  if (claudeAliasModel(modelId)) return workerModelPricingHint(modelId);
  return formatModelPricing({ pricing: getDisplayPricing(modelId) });
}

export function workerModelPricingHint(workerId) {
  if (!workerId) return null;
  const priceableId = resolveWorkerModelId(claudeAliasModel(workerId) || workerId);
  return priceableId ? formatModelPricing({ pricing: getDisplayPricing(priceableId) }) : null;
}

export function supportsTools(modelId) {
  const parameters = modelId ? getCachedCatalogModel(modelId)?.supported_parameters : undefined;
  return Array.isArray(parameters) ? parameters.includes('tools') : isSuggestedModel(modelId);
}

export const isToolCapableModel = supportsTools;

/** Whether the model thinks by default; merely being able to does not count. */
export function isReasoningModel(model) {
  const reasoning = model ? getCachedCatalogModel(model)?.reasoning : undefined;
  return reasoning?.mandatory === true || reasoning?.default_enabled === true;
}

// ---------------------------------------------------------------------------
// Token budgets
// ---------------------------------------------------------------------------

function reasoningAllowance(proseTokens) {
  return Math.min(MAX_REASONING_ALLOWANCE, Math.max(MIN_REASONING_ALLOWANCE, proseTokens));
}

export function resolveReasoningBudget({ model, proseTokens, reasoningTokens }) {
  if (!isReasoningModel(model)) return { reasoning: undefined, maxTokens: proseTokens };
  const hidden =
    Number.isFinite(reasoningTokens) && reasoningTokens >= 0
      ? reasoningTokens
      : reasoningAllowance(proseTokens);
  return { reasoning: { max_tokens: hidden }, maxTokens: proseTokens + hidden };
}

function estimatePromptTokens(messages, tools) {
  let chars = tools ? JSON.stringify(tools).length : 0;
  for (const { content, tool_calls: toolCalls } of messages) {
    if (typeof content === 'string') chars += content.length;
    else if (content) chars += JSON.stringify(content).length;
    if (toolCalls) chars += JSON.stringify(toolCalls).length;
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** The most output the catalog allows for this prompt; Infinity when unknown. */
function outputLimit(model, messages, tools) {
  const entry = getCachedCatalogModel(model);
  const limits = [
    entry?.max_completion_tokens,
    entry?.context_length - estimatePromptTokens(messages, tools),
  ].filter((limit) => Number.isFinite(limit) && limit > 0);
  return Math.min(...limits);
}

/** The `max_tokens` to send for a requested cap. */
function sizeOutputCap({ model, messages, tools, maxTokens, reasoning }) {
  const catalogReasoning = getCachedCatalogModel(model)?.reasoning;
  if (!catalogReasoning || typeof catalogReasoning !== 'object') return maxTokens;

  const limit = outputLimit(model, messages, tools);
  if (reasoning !== undefined) return Math.min(maxTokens, limit);
  return Math.max(maxTokens, Math.min(maxTokens + reasoningAllowance(maxTokens), limit));
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

function proxyUrlFromEnv() {
  const { HTTPS_PROXY, HTTP_PROXY, https_proxy: httpsProxy, http_proxy: httpProxy } = process.env;
  return [HTTPS_PROXY, HTTP_PROXY, httpsProxy, httpProxy]
    .map(trimmedOrUndefined)
    .find(Boolean);
}

/** Proxy URL → promise of an agent, or of null when setup failed. */
const proxyAgents = new Map();

function proxyAgentFor(proxyUrl) {
  if (!proxyAgents.has(proxyUrl)) {
    proxyAgents.set(
      proxyUrl,
      (async () => {
        try {
          const { HttpsProxyAgent } = await import('https-proxy-agent');
          return new HttpsProxyAgent(proxyUrl);
        } catch (err) {
          console.warn('Failed to initialize proxy for OpenRouter:', err.message);
          return null;
        }
      })(),
    );
  }
  return proxyAgents.get(proxyUrl);
}

/** Node's fetch takes no agent, so proxied calls go through node:http(s). */
function requestThroughAgent(url, { method, headers, body, signal }, agent) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const send = target.protocol === 'http:' ? httpRequest : httpsRequest;
    const req = send(
      target,
      {
        method,
        agent,
        signal,
        headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode;
          resolve({ ok: status >= 200 && status < 300, status, text: async () => text });
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

async function resolveTransport() {
  if (fetchImpl) return fetchImpl;
  const proxyUrl = proxyUrlFromEnv();
  const agent = proxyUrl ? await proxyAgentFor(proxyUrl) : null;
  if (agent) return (url, init) => requestThroughAgent(url, init, agent);
  return (url, init) => globalThis.fetch(url, init);
}

/**
 * Joins the caller's signal and a re-armable timer into one abort. `race` also
 * settles on abort itself, so a transport that ignores its signal cannot hang
 * the call. Only one race is pending at a time.
 */
function createDeadline(callerSignal) {
  const controller = new AbortController();
  let timer = null;
  let rejectPending = noop;

  const abort = () => {
    controller.abort();
    rejectPending(openRouterTimeoutError());
  };
  if (callerSignal?.aborted) abort();
  else callerSignal?.addEventListener('abort', abort, { once: true });

  const disarm = () => clearTimeout(timer);

  return {
    signal: controller.signal,
    get aborted() {
      return controller.signal.aborted;
    },
    arm() {
      disarm();
      timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
    },
    disarm,
    race(promise) {
      return new Promise((resolve, reject) => {
        rejectPending = reject;
        promise.then(resolve, (err) => {
          const cutOff =
            controller.signal.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError';
          reject(cutOff ? openRouterTimeoutError() : err);
        });
        if (controller.signal.aborted) reject(openRouterTimeoutError());
      });
    },
    dispose() {
      disarm();
      callerSignal?.removeEventListener('abort', abort);
    },
  };
}

/** Sends the request and resolves to a 2xx response, or throws. */
async function openResponse(transport, deadline, apiKey, body) {
  if (deadline.aborted) throw openRouterTimeoutError();
  deadline.arm();
  const send = async () =>
    transport(OPENROUTER_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': PUBLIC_REPO_URL,
        'X-Title': 'Harbour',
      },
      body: JSON.stringify(body),
      signal: deadline.signal,
    });
  const response = await deadline.race(send());
  if (response.ok) return response;

  let bodyText = '';
  try {
    bodyText = await deadline.race((async () => response.text())());
  } catch (err) {
    if (deadline.aborted) throw err;
    // The status alone still makes a useful error.
  }
  throw openRouterHttpError(response.status, bodyText);
}

function buildBody({ model, messages, maxTokens, temperature, reasoning, tools, toolChoice }) {
  return {
    model,
    messages,
    max_tokens: maxTokens,
    temperature,
    ...(reasoning !== undefined && { reasoning }),
    ...(tools && { tools, tool_choice: toolChoice }),
    usage: { include: true },
    provider: { ...OPENROUTER_DATA_POLICY },
  };
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

function normalizeUsage(raw) {
  return {
    promptTokens: finiteOrNull(raw?.prompt_tokens),
    completionTokens: finiteOrNull(raw?.completion_tokens),
    totalTokens: finiteOrNull(raw?.total_tokens),
    cost: finiteOrNull(raw?.cost),
    reasoningTokens: finiteOrNull(raw?.completion_tokens_details?.reasoning_tokens),
  };
}

function providerErrorText(error) {
  if (typeof error === 'string') return error;
  return typeof error.message === 'string' && error.message
    ? error.message
    : JSON.stringify(error);
}

function contentText(content) {
  if (typeof content === 'string') return content;
  return listOf(content)
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('');
}

const emptyReply = () => ({
  text: '',
  finishReason: null,
  usage: normalizeUsage(null),
  model: null,
  provider: null,
  providerError: null,
  toolCalls: [],
});

/**
 * Folds one payload (a stream chunk or a whole reply) into `reply` and returns
 * the visible text it added.
 */
function absorbPayload(reply, payload) {
  if (!payload) return '';
  const choice = payload.choices?.[0];
  const turn = choice?.delta ?? choice?.message;

  if (payload.model) reply.model = payload.model;
  if (payload.provider) reply.provider = payload.provider;
  if (payload.usage) reply.usage = normalizeUsage(payload.usage);
  if (choice?.finish_reason) reply.finishReason = choice.finish_reason;
  const error = payload.error ?? choice?.error;
  if (error) reply.providerError = providerErrorText(error);
  if (Array.isArray(turn?.tool_calls)) reply.toolCalls.push(...turn.tool_calls);

  const text = contentText(turn?.content);
  reply.text += text;
  return text;
}

export function parseSseData(data) {
  try {
    const parsed = JSON.parse(data);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Turns string or byte chunks into complete lines. */
function createLineSplitter() {
  const decoder = new TextDecoder();
  let pending = '';
  return {
    push(chunk) {
      pending += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop();
      return lines;
    },
    end() {
      const rest = pending + decoder.decode();
      pending = '';
      return rest ? [rest] : [];
    },
  };
}

async function readStreamedReply({ apiKey, body, signal, onText }) {
  const transport = await resolveTransport();
  const deadline = createDeadline(signal);
  const reply = emptyReply();
  let iterator;
  let exhausted = false;
  try {
    const response = await openResponse(transport, deadline, apiKey, { ...body, stream: true });
    iterator = response.body?.[Symbol.asyncIterator]?.();
    const splitter = createLineSplitter();
    while (iterator && !exhausted) {
      deadline.arm();
      const { done, value } = await deadline.race(iterator.next());
      deadline.disarm();
      exhausted = Boolean(done);
      for (const line of done ? splitter.end() : splitter.push(value)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice('data:'.length).trim();
        if (data === '[DONE]') return reply;
        const text = absorbPayload(reply, parseSseData(data));
        if (text) await onText(text);
      }
    }
    return reply;
  } finally {
    deadline.dispose();
    if (iterator && !exhausted) {
      // Release the connection without waiting on it.
      try {
        Promise.resolve(iterator.return?.()).catch(noop);
      } catch {
        // Nothing left to release.
      }
    }
  }
}

async function readJson(response) {
  try {
    return typeof response.json === 'function'
      ? await response.json()
      : JSON.parse(await response.text());
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new Error('OpenRouter sent a reply that is not valid JSON', { cause: err });
    }
    throw err;
  }
}

async function readBufferedReply({ apiKey, body, signal }) {
  const transport = await resolveTransport();
  const deadline = createDeadline(signal);
  try {
    const response = await openResponse(transport, deadline, apiKey, body);
    const reply = emptyReply();
    absorbPayload(reply, await deadline.race(readJson(response)));
    return reply;
  } finally {
    deadline.dispose();
  }
}

/**
 * Makes one model call and records it. With `stream` the text arrives through
 * `onText` as it is generated, or in one piece when a proxy forces buffering.
 */
async function complete({
  apiKey,
  body,
  stream = false,
  signal,
  callMeta,
  recordedMaxTokens = body.max_tokens,
  retry,
  onText = noop,
}) {
  const live = stream && !proxyUrlFromEnv();
  const startedAt = Date.now();
  const reply = live
    ? await readStreamedReply({ apiKey, body, signal, onText })
    : await readBufferedReply({ apiKey, body, signal });
  if (reply.providerError && !reply.finishReason) reply.finishReason = 'error';

  fireHook(llmCallRecorder, {
    ...callMeta,
    model: reply.model ?? body.model,
    provider: reply.provider,
    finishReason: reply.finishReason,
    durationMs: Date.now() - startedAt,
    maxTokens: recordedMaxTokens,
    ...reply.usage,
    ...(retry && { retry }),
  });

  if (!live && reply.text) await onText(reply.text);
  return { ...reply, buffered: !live };
}

// ---------------------------------------------------------------------------
// Truncation
// ---------------------------------------------------------------------------

export function isCompleteFinish(finishReason) {
  return finishReason === 'stop' || finishReason === 'tool_calls';
}

export class TruncatedOutputError extends Error {
  constructor({
    model,
    finishReason = null,
    completionTokens = null,
    reasoningTokens = null,
    maxTokens = null,
    providerError = null,
    retried = false,
  }) {
    const reason = finishReason
      ? `finish_reason '${finishReason}'`
      : 'no finish_reason (the stream ended early)';

    const counts = [];
    if (completionTokens !== null) {
      counts.push(`${completionTokens} of ${maxTokens ?? '?'} output tokens`);
    } else if (maxTokens !== null) {
      counts.push(`a cap of ${maxTokens} output tokens`);
    }
    if (reasoningTokens) counts.push(`${reasoningTokens} of them hidden reasoning`);

    super(
      `OpenRouter output cut off: ${model} stopped with ${reason}` +
        (counts.length ? ` (${counts.join(', ')})` : '') +
        (providerError ? `: ${providerError}` : '') +
        (retried ? ', after one retry with a larger budget' : '') +
        '. The partial result was not kept.',
    );
    this.name = 'TruncatedOutputError';
    this.code = 'OUTPUT_TRUNCATED';
    this.model = model;
    this.finishReason = finishReason;
    this.completionTokens = completionTokens;
    this.reasoningTokens = reasoningTokens;
    this.maxTokens = maxTokens;
    this.retried = retried;
  }
}

export function truncationFailureOf(err) {
  if (err?.code !== 'OUTPUT_TRUNCATED') return null;
  return [
    502,
    "The model's output was cut off, so nothing was kept",
    { code: err.code, message: err.message, model: err.model, finishReason: err.finishReason },
  ];
}

function truncatedError(model, reply, maxTokens, retried) {
  return new TruncatedOutputError({
    model,
    finishReason: reply.finishReason,
    completionTokens: reply.usage.completionTokens,
    reasoningTokens: reply.usage.reasoningTokens,
    maxTokens,
    providerError: reply.providerError,
    retried,
  });
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

/** The larger budget for a second try after `length`, or null when none helps. */
function planLengthRetry({ model, messages, maxTokens, reasoning, firstCap, usage }) {
  const limit = outputLimit(model, messages);
  if (usage.reasoningTokens > 0 && reasoning === undefined) {
    const allowance = reasoningAllowance(maxTokens);
    const cap = Math.min(maxTokens + allowance, limit);
    return cap > allowance ? { cap, reasoning: { max_tokens: allowance } } : null;
  }
  const cap = Math.min(firstCap * 2, limit);
  return cap > firstCap ? { cap, reasoning } : null;
}

export async function streamChat(messages, options = {}, onEvent = noop) {
  const { maxTokens = 1000, temperature = 0.3, allowPartial = false, signal, callMeta } = options;
  const model = options.model || DEFAULT_MODEL;
  const reasoning = options.reasoning ?? undefined;
  const apiKey = requireCallable(options, KEY_MISSING);

  let held = [];
  const attempt = (cap, attemptReasoning, retry) => {
    held = [];
    return complete({
      apiKey,
      body: buildBody({
        model,
        messages,
        maxTokens: cap,
        temperature,
        reasoning: attemptReasoning,
      }),
      stream: true,
      signal,
      callMeta,
      retry,
      onText: allowPartial ? (token) => onEvent('token', { token }) : (token) => held.push(token),
    });
  };

  let cap = sizeOutputCap({ model, messages, maxTokens, reasoning });
  let reply = await attempt(cap, reasoning);

  if (!allowPartial) {
    let retried = false;
    if (reply.finishReason === 'length') {
      const plan = planLengthRetry({
        model,
        messages,
        maxTokens,
        reasoning,
        firstCap: cap,
        usage: reply.usage,
      });
      if (plan) {
        retried = true;
        cap = plan.cap;
        reply = await attempt(cap, plan.reasoning, 'length');
      }
    }
    if (!isCompleteFinish(reply.finishReason)) throw truncatedError(model, reply, cap, retried);
    for (const token of held) await onEvent('token', { token });
  }

  const { text, finishReason, usage } = reply;
  await onEvent('done', { finishReason, usage });
  return { text, finishReason, usage, complete: isCompleteFinish(finishReason) };
}

export function truncateToolResult(value, max = TOOL_RESULT_MAX_CHARS) {
  const text = toolResultText(value);
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n… [truncated ${text.length - max} chars]`;
}

function toolResultText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    // Circular structures and BigInts have no JSON form.
    return String(value);
  }
}

function parseToolArguments(rawArguments) {
  return parseSseData(rawArguments) ?? {};
}

/** Reads the provider's tool calls, giving an id to any that lack one. */
function readToolCalls(rawCalls, iteration) {
  return rawCalls
    .filter((raw) => raw && typeof raw === 'object')
    .map((raw, index) => {
      const id = raw.id || `call_${iteration}_${index}`;
      const given = raw.function?.arguments;
      const rawArguments =
        typeof given === 'string' ? given : given === undefined ? '' : JSON.stringify(given);
      return {
        id,
        name: raw.function?.name ?? '',
        arguments: parseToolArguments(rawArguments),
        rawArguments,
        wire: raw.id ? raw : { ...raw, id },
      };
    });
}

export async function streamChatWithTools(messages, options = {}, onEvent = noop) {
  const {
    tools,
    executeTool,
    toolChoice = 'auto',
    toolResultMaxChars,
    toolResultMaxCharsByTool,
    emitHopText = false,
    emitHopUsage = false,
    concurrentTools,
    maxTokens = 1000,
    temperature = 0.3,
    allowPartial = false,
    signal,
    callMeta,
  } = options;
  const chatOptions = {
    apiKey: options.apiKey,
    model: options.model,
    maxTokens,
    temperature,
    allowPartial,
    signal,
    callMeta,
  };

  if (!Array.isArray(tools) || tools.length === 0 || typeof executeTool !== 'function') {
    return streamChat(messages, chatOptions, onEvent);
  }

  const apiKey = requireCallable(options, KEY_MISSING);
  const model = options.model || DEFAULT_MODEL;
  const maxIterations = isPositiveInteger(options.maxIterations)
    ? options.maxIterations
    : DEFAULT_MAX_TOOL_ITERATIONS;
  const generalLimit = isPositiveInteger(toolResultMaxChars)
    ? toolResultMaxChars
    : TOOL_RESULT_MAX_CHARS;
  const limitFor = (name) => {
    const own = toolResultMaxCharsByTool?.[name];
    return isPositiveInteger(own) ? own : generalLimit;
  };

  const conversation = [...messages];

  const runTool = async (call) => {
    try {
      const result = await executeTool({
        id: call.id,
        name: call.name,
        arguments: call.arguments,
        rawArguments: call.rawArguments,
      });
      return { result };
    } catch (err) {
      return { error: err?.message || String(err) };
    }
  };
  const announce = (iteration, { id, name, arguments: args }) =>
    onEvent('tool', { phase: 'call', iteration, id, name, arguments: args });
  const settle = async (iteration, { id, name }, outcome) => {
    const failed = outcome.error !== undefined;
    conversation.push({
      role: 'tool',
      tool_call_id: id,
      name,
      content: truncateToolResult(
        failed ? `Error: ${outcome.error}` : outcome.result,
        limitFor(name),
      ),
    });
    await onEvent(
      'tool',
      failed
        ? { phase: 'error', iteration, id, name, error: outcome.error }
        : { phase: 'result', iteration, id, name, result: outcome.result },
    );
  };

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    throwIfAborted(signal);
    const cap = sizeOutputCap({ model, messages: conversation, tools, maxTokens });
    const reply = await complete({
      apiKey,
      body: buildBody({
        model,
        messages: conversation,
        maxTokens: cap,
        temperature,
        tools,
        toolChoice,
      }),
      signal,
      callMeta,
      recordedMaxTokens: maxTokens,
    });
    const { text, finishReason, usage } = reply;
    const calls = readToolCalls(reply.toolCalls, iteration);

    if (calls.length === 0 && iteration === 1 && text) {
      if (allowPartial || isCompleteFinish(finishReason)) {
        await onEvent('token', { token: text });
        await onEvent('done', { finishReason, usage });
        return undefined;
      }
    }

    if (emitHopUsage) await onEvent('usage', { iteration, usage });
    if (calls.length === 0) break;

    // Arguments cut off mid-way must not reach a tool.
    if (finishReason === 'length' && !allowPartial) {
      throw truncatedError(model, reply, cap, false);
    }
    if (emitHopText && text.trim()) await onEvent('hop-text', { text });

    conversation.push({
      role: 'assistant',
      content: text || null,
      tool_calls: calls.map((call) => call.wire),
    });

    const together =
      calls.length > 1 && calls.every((call) => concurrentTools?.has(call.name) === true);
    if (together) {
      for (const call of calls) await announce(iteration, call);
      throwIfAborted(signal);
      const outcomes = await Promise.all(calls.map(runTool));
      for (const [index, call] of calls.entries()) await settle(iteration, call, outcomes[index]);
    } else {
      for (const call of calls) {
        throwIfAborted(signal);
        await announce(iteration, call);
        await settle(iteration, call, await runTool(call));
      }
    }

    if (iteration === maxIterations) {
      await onEvent('tool', { phase: 'cap', iteration, maxIterations });
    }
  }

  return streamChat(conversation, chatOptions, onEvent);
}

// ---------------------------------------------------------------------------
// Streamed sections
// ---------------------------------------------------------------------------

const PROMPT_HEADER = '## Prompt';

/**
 * Splits streamed markdown into its `reasoning` and `prompt` sections. Only
 * text that could still turn out to be a header is held back.
 */
export class StreamingSectionParser {
  static MAX_BUFFER_SIZE = 51200;

  constructor() {
    this.buffer = '';
    this.section = null;
    this.atLineStart = true;
  }

  processChunk(text) {
    const chunk = text ?? '';
    if (this.buffer.length + chunk.length > StreamingSectionParser.MAX_BUFFER_SIZE) {
      throw new Error('Buffer overflow: response too large');
    }
    this.buffer += chunk;
    return this.#drain(false);
  }

  flush() {
    const pieces = this.#drain(true);
    this.buffer = '';
    return pieces;
  }

  #drain(final) {
    if (this.section === null) {
      const header = /## Reasoning\r?\n/.exec(this.buffer);
      if (!header) return [];
      this.buffer = this.buffer.slice(header.index + header[0].length);
      this.section = 'reasoning';
      this.atLineStart = true;
    }

    const pieces = [];
    if (this.section === 'reasoning') {
      const content = this.#takeReasoning(final);
      if (content) pieces.push({ section: 'reasoning', content });
    }
    if (this.section === 'prompt' && this.buffer) {
      pieces.push({ section: 'prompt', content: this.buffer });
      this.buffer = '';
    }
    return pieces;
  }

  #takeReasoning(final) {
    let taken = '';
    let newline = this.buffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline + 1);
      this.buffer = this.buffer.slice(newline + 1);
      if (this.atLineStart && line.replace(/\r?\n$/, '') === PROMPT_HEADER) {
        this.section = 'prompt';
        return taken;
      }
      taken += line;
      this.atLineStart = true;
      newline = this.buffer.indexOf('\n');
    }

    const rest = this.buffer;
    if (!rest) return taken;
    if (this.atLineStart) {
      const isHeader = rest === PROMPT_HEADER || rest === `${PROMPT_HEADER}\r`;
      if (final && isHeader) {
        this.section = 'prompt';
        this.buffer = '';
        return taken;
      }
      if (!final && (isHeader || PROMPT_HEADER.startsWith(rest))) return taken;
    }
    this.buffer = '';
    this.atLineStart = false;
    return taken + rest;
  }
}

// ---------------------------------------------------------------------------
// Code routes
// ---------------------------------------------------------------------------

/** When a run was dispatched, falling back to its `at`. */
function dispatchTimeOf(run) {
  return toEpochMs(run.dispatchedAt) ?? toEpochMs(run.at);
}

const openFindingsOf = (context) => context.openFindings ?? findingsNotRead(NO_RECORDS_REASON);
const planFactsOf = (context) => context.planFacts ?? planFactsNotMeasured(NO_RECORDS_REASON);

function liveWaitRoute(context) {
  if (!Array.isArray(context.allRuns)) return null;
  const { trail } = context;
  const parked =
    Boolean(trail) &&
    closeOutDecision({ trail, openFindings: openFindingsOf(context) })?.waitsOn === BLIND_READ_KIND;
  const live = liveWaitOf(context.allRuns, { parked });
  return live ? { action: null, codeRoute: 'live-wait', why: live.why, liveWait: live.wait } : null;
}

function planReviewRoute(issue, context) {
  const bound = reviewLoopStep(issue, context.planReviewLoop ?? null);
  return bound ? { action: bound.step, codeRoute: bound.codeRoute, why: bound.why } : null;
}

function reReviewRoute(decision) {
  if (decision?.routesReview !== true) return null;
  const moved = listOf(decision.movedPrs).join(', ');
  return {
    action: 'review',
    codeRoute: 're-review',
    why:
      `the latest code review approved this landing, but ${moved} moved since it judged the head: ` +
      "a push the review never saw (close-out's own commits included). Close-out merges only at " +
      'the head the reviewer approved, so code sends review to judge the new head first.',
  };
}

function blindReadRoute(context, decision) {
  if (decision?.routesRead !== true) return null;
  const { trail, allRuns } = context;
  const landing = listOf(trail.landing).join(', ');
  const lastReadAt = toEpochMs(trail.review?.blindRead?.at);

  const ended = listOf(allRuns).filter((run) => {
    if (run.stage !== BLIND_READ_KIND || isLiveRun(run)) return false;
    if (lastReadAt === null) return true;
    const dispatched = dispatchTimeOf(run);
    return dispatched !== null && dispatched > lastReadAt;
  });

  if (ended.length >= BLIND_READ_ATTEMPTS) {
    return {
      action: 'blocked',
      codeRoute: 'blocked',
      why:
        `blind reads ended without a verdict: ${BLIND_READ_ATTEMPTS} blind-read runs ended since ` +
        "the last blind read on record (or the ticket's first run), and no read naming " +
        `${landing} is on record. A person decides whether to send another or close out without one.`,
    };
  }
  return {
    action: BLIND_READ_KIND,
    codeRoute: BLIND_READ_KIND,
    why:
      `the latest code review approved, and no blind read on record names ${landing}; ` +
      'close-out merges only after one does, so code sends the read first.',
  };
}

/** A person wrote after the first dispatch and nothing was dispatched since. */
function personHoldsRoute(personFindings, allRuns) {
  const dispatches = allRuns.map(dispatchTimeOf).filter((time) => time !== null);
  if (dispatches.length === 0) return false;
  const first = Math.min(...dispatches);
  const latest = Math.max(...dispatches);
  return personFindings.some((finding) => {
    const at = toEpochMs(finding.at);
    return at !== null && at > first && latest <= at;
  });
}

function lookFirstApplies(issue, context) {
  const { allRuns, asked, children, sizeDecisions, planFacts, personFindings } = context;
  return (
    Array.isArray(allRuns) &&
    asked !== undefined &&
    asked !== null &&
    listOf(children).length === 0 &&
    !isTerminalState(issue.state?.type) &&
    Array.isArray(sizeDecisions) &&
    sizeDecisions.length === 0 &&
    planFacts?.measured === true &&
    !planFacts.hasPlan &&
    Array.isArray(personFindings) &&
    !allRuns.some((run) => run.stage === IMPLEMENTATION_KIND && run.pr) &&
    listOf(issue.blockedBy).every((blocker) => isTerminalState(blocker.state?.type)) &&
    allRuns.at(-1)?.outcome !== WAITING_ON_A_PERSON &&
    !personHoldsRoute(personFindings, allRuns)
  );
}

function lookFirstRoute(issue, context) {
  if (!lookFirstApplies(issue, context)) return null;

  const periodical = isPeriodicalReview(issue.description);
  const steps = periodical ? ['scoping'] : LOOK_FIRST_STEPS;
  const index = steps.findIndex((step) => !context.allRuns.some((run) => run.stage === step));
  if (index === -1) return null;

  const lead = periodical
    ? 'a Periodical review lands no code, so survey-task and survey-place are skipped; '
    : '';
  const attempted = steps.slice(0, index);
  const done = attempted.length
    ? ` and ${attempted.join(' and ')} ${attempted.length === 1 ? 'has' : 'have'} been attempted`
    : '';
  return {
    action: steps[index],
    codeRoute: 'look-first',
    why:
      `the look-first sequence: ${lead}no size of the move is decided${done}, ` +
      `so ${steps[index]} is next; code sends each step once, whatever an earlier step said.`,
  };
}

/** The first code route that applies, or null when the model decides. */
function pickCodeRoute(issue, context, skipLiveWait) {
  const early = (skipLiveWait ? null : liveWaitRoute(context)) ?? planReviewRoute(issue, context);
  if (early) return early;

  const decision = context.trail
    ? closeOutDecision({
        trail: context.trail,
        ticketState: issue.state?.type,
        openFindings: openFindingsOf(context),
      })
    : null;
  return (
    reReviewRoute(decision) ?? blindReadRoute(context, decision) ?? lookFirstRoute(issue, context)
  );
}

function recommendationOfRoute({ action, codeRoute, why, liveWait }) {
  const headline = liveWait ? `→ **wait** for ${liveWait.kind}` : `→ **${action}**`;
  return {
    reasoning: `${headline}\n**Why now:** ${why}`,
    prompt: null,
    recommendedAction: action,
    deferTo: null,
    truncated: false,
    completionTokens: null,
    codeRoute,
    ...(liveWait && { liveWait }),
  };
}

// ---------------------------------------------------------------------------
// Recommendations
// ---------------------------------------------------------------------------

export function buildSelectorArgs(issue, context = {}, featureFlags = {}, providerUi = null) {
  const ctx = context ?? {};
  const children = listOf(ctx.children);
  const planFacts = planFactsOf(ctx);
  const runsBlock = formatRecentRuns(ctx.runs);

  const trailFacts = assembleTrailFacts(listOf(ctx.comments), issue.description ?? '', {
    leaf: children.length === 0,
    planFacts,
    openFindings: openFindingsOf(ctx),
    trail: ctx.trail ?? null,
    planReviewRun: ctx.planReviewRun ?? null,
    personFindings: ctx.personFindings ?? null,
    answeredQuestions: ctx.answeredQuestions ?? null,
    runTimes: ctx.runTimes ?? [],
    sizeDecisions: ctx.sizeDecisions ?? null,
  });
  const nodeFacts = assembleNodeFacts(issue, children, { planFacts });

  return {
    view: formatSelectorView(issue, ctx),
    identifier: issue.identifier,
    facts: [
      formatTrailFactsBlock(trailFacts, { runs: Boolean(runsBlock) }),
      formatNodeFactsBlock(nodeFacts, children.length),
      runsBlock,
    ]
      .filter(Boolean)
      .join('\n'),
    featureFlags,
    providerUi,
  };
}

export function composeRoutedRecommendation(
  parsed,
  issue,
  context = {},
  featureFlags = {},
  providerUi = null,
) {
  const action = parsed.recommendedAction;
  if (action === 'defer') return parsed;

  const kind = action ? deriveDispatchKind(action) : null;
  const stage = kind ? generatePrompt(kind, issue, context, featureFlags, providerUi) : null;
  if (!stage) throw new Error(`Invalid response: action "${action}" names no stage`);
  return { ...parsed, prompt: stage.prompt };
}

/** Asks the model for a stage. `onReasoning` receives live reasoning text. */
async function askRouter({ apiKey, model, metaPrompt, signal, callMeta, stream, onReasoning }) {
  const messages = [{ role: 'user', content: metaPrompt }];
  const parser = new StreamingSectionParser();
  const forward = async (pieces) => {
    // The model never supplies the prompt, so only reasoning is passed on.
    for (const { section, content } of pieces) {
      if (section === 'reasoning') await onReasoning(content);
    }
  };

  const reply = await complete({
    apiKey,
    body: buildBody({
      model,
      messages,
      maxTokens: sizeOutputCap({ model, messages, maxTokens: ROUTING_PROSE_TOKENS }),
      temperature: 0,
    }),
    stream,
    signal,
    callMeta,
    onText: stream ? (text) => forward(parser.processChunk(text)) : noop,
  });
  if (reply.buffered && !reply.text.trim()) {
    throw new Error(
      'No response content from OpenRouter',
      reply.providerError ? { cause: reply.providerError } : undefined,
    );
  }
  if (stream) await forward(parser.flush());
  return reply;
}

async function recommend(issue, givenContext, options, { stream, emit }) {
  const context = givenContext ?? {};
  const { featureFlags = {}, providerUi = null, signal, callMeta, skipLiveWait = false } = options;
  const model = options.model || DEFAULT_MODEL;
  const apiKey = requireCallable(options, RECOMMENDATION_KEY_MISSING);

  const route = pickCodeRoute(issue, context, skipLiveWait);
  const metaPrompt = buildRouterPrompt(
    buildSelectorArgs(issue, context, featureFlags, providerUi),
  );

  await emit('phase', { phase: 'reasoning' });

  let parsed;
  let rawContent;
  let finishReason;
  let reasoningSent = false;
  if (route) {
    parsed = recommendationOfRoute(route);
    rawContent = parsed.reasoning;
    finishReason = 'code-route';
  } else {
    const reply = await askRouter({
      apiKey,
      model,
      metaPrompt,
      signal,
      callMeta,
      stream,
      onReasoning: async (content) => {
        reasoningSent = true;
        await emit('delta', { section: 'reasoning', content });
      },
    });
    rawContent = reply.text;
    finishReason = reply.finishReason;
    const routed = routeStage(rawContent, finishReason, reply.usage.completionTokens);
    parsed = {
      reasoning: routed.reasoning,
      prompt: null,
      recommendedAction: routed.action,
      deferTo: routed.deferTo ?? null,
      truncated: routed.truncated,
      completionTokens: routed.completionTokens ?? null,
    };
  }

  const recommendation = parsed.liveWait
    ? parsed
    : composeRoutedRecommendation(parsed, issue, context, featureFlags, providerUi);

  fireHook(promptTraceRecorder, {
    ...callMeta,
    metaPrompt,
    model,
    featureFlags,
    providerUi,
    rawContent,
    reasoning: recommendation.reasoning,
    prompt: null,
    finalPrompt: recommendation.prompt,
    finishReason,
    truncated: recommendation.truncated,
    ...(recommendation.codeRoute && { codeRoute: recommendation.codeRoute }),
  });

  if (!reasoningSent && recommendation.reasoning) {
    await emit('delta', { section: 'reasoning', content: recommendation.reasoning });
  }
  if (recommendation.prompt) {
    await emit('phase', { phase: 'prompt' });
    await emit('delta', { section: 'prompt', content: recommendation.prompt });
  }
  await emit('done', {
    truncated: recommendation.truncated,
    completionTokens: recommendation.completionTokens,
  });
  return recommendation;
}

export async function getRecommendation(issue, context, options = {}) {
  return recommend(issue, context, options, { stream: false, emit: noop });
}

export async function getRecommendationStream(issue, context, options = {}, onEvent = noop) {
  return recommend(issue, context, options, { stream: true, emit: onEvent });
}

// ---------------------------------------------------------------------------
// Ticket views
//
// Ticket-authored text goes through `ticketText`; callers decode the result.
// Each section builder returns its lines, or none when it has no data.
// ---------------------------------------------------------------------------

const textOr = (text, fallback) => (text ? ticketText(text) : fallback);
const stateLabel = (state) => textOr(state?.name, 'Unknown');

export function isEpicShapedParent(parent, parentChildCount) {
  if (!parent) return false;
  return parentChildCount >= EPIC_CHILD_THRESHOLD || EPIC_TITLE_PATTERN.test(parent.title ?? '');
}

/** The focused child, when the ticket has children for it to stand among. */
function focusedChildOf(context) {
  return listOf(context.children).length > 0 ? (context.focusedChild?.issue ?? null) : null;
}

function headerLines(issue) {
  return [
    `**Issue:** ${issue.identifier} - ${textOr(issue.title, '')}`,
    `**State:** ${stateLabel(issue.state)} (${issue.state?.type || 'unknown'})`,
  ];
}

function descriptionLines(issue) {
  const description = issue.description ? textWithoutPlan(issue.description) : '';
  return description?.trim() ? [`**Description:** ${ticketText(description)}`] : [];
}

function labelLines(issue) {
  const labels = listOf(issue.labels);
  return labels.length ? [`**Labels:** ${labels.map((label) => ticketText(label)).join(', ')}`] : [];
}

function projectLines(context) {
  return context.project?.name ? [`**Project:** ${ticketText(context.project.name)}`] : [];
}

function blockerLines(issue) {
  const describe = ({ identifier, title, state }) =>
    `${identifier}${title ? ` — ${ticketText(title)}` : ''} (${stateLabel(state)})`;
  const blockers = listOf(issue.blockedBy);
  const open = blockers.filter((blocker) => !isTerminalState(blocker.state?.type));
  const resolved = blockers.filter((blocker) => isTerminalState(blocker.state?.type));
  const lines = [];
  if (open.length) lines.push(`**Blocked by (open):** ${open.map(describe).join('; ')}`);
  if (resolved.length) {
    lines.push(`**Blockers already resolved:** ${resolved.map(describe).join('; ')}`);
  }
  return lines;
}

function describeTicket({ identifier, title, state }) {
  if (title) return `${identifier} - ${ticketText(title)} (${stateLabel(state)})`;
  return state?.name ? `${identifier} (${ticketText(state.name)})` : identifier;
}

function parentLines(context) {
  return context.parent ? [`**Parent Task:** ${describeTicket(context.parent)}`] : [];
}

const itemLine = ({ identifier, title, state }) =>
  `  - ${identifier}: ${textOr(title, '')} (${stateLabel(state)})`;

/** The note on relatives left out of the list, or none when all are shown. */
function notShownLines({ noun, shown, total, cut, advice = '' }) {
  const missing = Math.max(total - shown, 0);
  if (!cut && missing === 0) return [];
  const count = cut
    ? `${missing}+ ${noun} not shown (the read stopped at its cap, so more exist than were counted)`
    : `${missing} ${noun} not shown`;
  return [`*${count}.${advice}*`];
}

const contractGapAdvice = (source) =>
  " If the plan's approach routes around a contract gap not in this list, fetch the parent " +
  `epic's ${source} via the API before committing to a strategy.`;

function siblingLines(context, advice) {
  const siblings = listOf(context.siblings);
  const body = [
    ...siblings.map(itemLine),
    ...notShownLines({
      noun: 'siblings',
      shown: siblings.length,
      total: context.siblingsTotal ?? siblings.length,
      cut: context.siblingsCut === true,
      advice,
    }),
  ];
  return body.length ? ['**Sibling Tasks:**', ...body] : [];
}

function cousinLines(context) {
  if (focusedChildOf(context)) return [];
  if (!isEpicShapedParent(context.parent, context.parentChildCount)) return [];

  const cousins = listOf(context.cousins);
  const total = context.cousinsTotal ?? cousins.length;
  const cut = context.cousinsCut === true;
  const body = [
    ...cousins.map(itemLine),
    ...notShownLines({
      noun: 'cousins',
      shown: cousins.length,
      total,
      cut,
      advice: contractGapAdvice('full descendant tree'),
    }),
  ];
  if (!body.length) return [];
  return [
    '**Related work in the parent epic:** ' +
      `(top ${COUSIN_CAP} by relevance; ${total}${cut ? '+' : ''} total)`,
    ...body,
  ];
}

export function formatSubtaskOverview(children, focusedId) {
  const sorted = [...listOf(children)].sort(compareByIdentifier);
  const done = sorted.filter((child) => isTerminalState(child.state?.type));
  const remaining = sorted.filter((child) => !isTerminalState(child.state?.type));

  const lines = [];
  if (done.length) lines.push(`✓ Done: ${done.map((child) => child.identifier).join(', ')}`);
  if (remaining.length) {
    lines.push('○ Remaining:');
    for (const child of remaining) {
      const focused =
        Boolean(focusedId) && (child.id === focusedId || child.identifier === focusedId);
      const nested = listOf(child.children?.nodes).length;
      lines.push(
        `${focused ? '  → ' : '    '}${child.identifier} ${textOr(child.title, '')}` +
          (child.state?.type === 'started' ? ' (in progress)' : '') +
          (nested ? ` [${nested} ${nested === 1 ? 'subtask' : 'subtasks'}]` : ''),
      );
    }
  }
  return lines.join('\n');
}

function subtaskLines(context) {
  const children = listOf(context.children);
  if (!children.length) return [];
  const focused = focusedChildOf(context);
  if (focused) {
    return [
      '**Subtasks Overview:**',
      formatSubtaskOverview(children, focused.id ?? focused.identifier),
    ];
  }
  return [`**Existing Subtasks:** ${children.length} subtasks`, ...children.map(itemLine)];
}

/** Names the focused child only; its description and comments stay out. */
function suggestionLine(focused) {
  return `**→ SUGGESTED NEXT (defer candidate): ${describeTicket(focused)}**`;
}

function attachmentLines(context) {
  const block = formatAttachmentsSection(context);
  return block ? [block] : [];
}

const longDate = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatCommentDate(value, format) {
  const ms = toEpochMs(value);
  return ms === null ? 'unknown date' : format(new Date(ms));
}

function discussionLines(context) {
  const comments = listOf(context.comments).filter((comment) => !isSummaryBody(comment.body ?? ''));
  if (!comments.length) return [];
  const heading = context.focusedChild?.issue ? 'Parent Discussion' : 'Discussion History';
  return [
    `**${heading}:** ${comments.length} comment(s)`,
    ...comments.flatMap(({ user, body, createdAt }) => [
      '',
      `**${textOr(user, 'Unknown')}** (${formatCommentDate(createdAt, (d) => longDate.format(d))}):`,
      textOr(body, ''),
    ]),
  ];
}

function selectorCommentLines(context) {
  const comments = listOf(context.comments)
    .map((comment) => ({ comment, time: toEpochMs(comment.createdAt) ?? 0 }))
    .sort((a, b) => a.time - b.time)
    .map(({ comment }) => comment);
  if (!comments.length) return [];

  const newest = comments.slice(-SELECTOR_COMMENTS);
  const findings = context.personFindings;
  const fromPerson = Array.isArray(findings)
    ? comments.findLast((comment) => personFindingOfComment(findings, comment))
    : undefined;

  const show = (comment, label) => {
    const body = comment.body ?? '';
    const extra = body.length - SELECTOR_COMMENT_CAP;
    const date = formatCommentDate(comment.createdAt, (d) => d.toISOString().slice(0, 10));
    return [
      '',
      `**${label}** (${date}):`,
      textOr(body.slice(0, SELECTOR_COMMENT_CAP), '') +
        (extra > 0 ? `… [${extra} more characters]` : ''),
    ];
  };

  return [
    ...(fromPerson && !newest.includes(fromPerson)
      ? show(fromPerson, "Latest person's comment")
      : []),
    '',
    `**Comments:** Latest ${newest.length} of ${comments.length} comments, oldest first ` +
      '(older bodies are not shown; the trail facts read all of them).',
    ...newest.flatMap((comment) => {
      const author = textOr(comment.user, 'Unknown');
      return show(
        comment,
        comment === fromPerson ? `${author}, the latest person's comment` : author,
      );
    }),
  ];
}

export function formatIssueContext(issue, context) {
  const ctx = context ?? {};
  const focused = focusedChildOf(ctx);
  return [
    ...headerLines(issue),
    ...(issue.createdAt ? [`**Created:** ${issue.createdAt}`] : []),
    ...(issue.updatedAt ? [`**Updated:** ${issue.updatedAt}`] : []),
    ...descriptionLines(issue),
    ...blockerLines(issue),
    ...labelLines(issue),
    ...projectLines(ctx),
    ...parentLines(ctx),
    ...siblingLines(ctx, contractGapAdvice('full child list')),
    ...cousinLines(ctx),
    ...subtaskLines(ctx),
    ...discussionLines(ctx),
    ...(focused ? ['', suggestionLine(focused)] : []),
    ...attachmentLines(ctx),
  ].join('\n');
}

export function formatSelectorView(issue, context) {
  const ctx = context ?? {};
  const focused = focusedChildOf(ctx);
  return [
    ...headerLines(issue),
    ...labelLines(issue),
    ...projectLines(ctx),
    ...parentLines(ctx),
    ...siblingLines(ctx),
    ...blockerLines(issue),
    ...subtaskLines(ctx),
    ...(focused ? [suggestionLine(focused)] : []),
    ...descriptionLines(issue),
    ...selectorCommentLines(ctx),
    ...attachmentLines(ctx),
  ].join('\n');
}
```

I haven't run this or checked it against the project's other modules. These are the places where the definition left room and I had to choose:

- **`closeOutDecision` ticket state:** I pass `issue.state.type`, a string, for the re-review and blind-read routes. If it expects the whole state object, change that one argument in `pickCodeRoute`.
- **Missing `openFindings`:** `closeOutDecision` also receives the "not measured" value, so a missing read is never taken as "no findings".
- **`formatTrailFactsBlock`'s `runs` flag:** it is true when the recent-runs block is non-empty.
- **Tool events:** `iteration` counts from 1, and the `result` event carries the raw result. Only the model's copy is clipped.
- **Event handlers:** `onEvent` is awaited, so a rejection from an async handler also rejects the call.
- **Reasoning on the tool-calling path:** `streamChatWithTools` ignores `reasoning` even when it falls through to `streamChat` because there are no tools.
- **Proxy failure:** if proxy setup fails, calls stay buffered over ordinary fetch, because the proxy variable is still set. The warning appears once per proxy URL.
- **Display names:** single-number Claude ids are also prettified, so `claude-opus-5` becomes `Claude Opus 5`.