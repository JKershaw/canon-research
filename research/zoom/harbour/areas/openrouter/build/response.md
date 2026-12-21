```js
// lib/openrouter.js
//
// Harbour's only route to OpenRouter: next-stage recommendations, general and
// tool-calling chat, model facts, and the ticket views that go into prompts.

import http from 'node:http';
import https from 'node:https';

import { buildRouterPrompt, routeStage } from './stage-router.js';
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

export { parseRecommendedAction, parseDeferTo } from './stage-router.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const OPENROUTER_API_URL =
  process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions';

/** Sent with every request. Nothing may remove or weaken it. */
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
 * list decides what may be spent on that key, so it must not be derived from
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
const ROUTING_MAX_TOKENS = 8000;
const BLIND_READ_ATTEMPTS = 2;
const LOOK_FIRST_STEPS = ['survey-task', 'survey-place', 'scoping'];
const NO_RECORDS_REASON = 'no records read for this selector';

const NO_KEY_MESSAGE = 'OpenRouter API key is not configured.';
const NO_KEY_RECOMMENDATION_MESSAGE =
  'OpenRouter API key is not configured. Connect your OpenRouter account or set OPENROUTER_API_KEY.';

const noop = () => {};

const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const isPositiveNumber = (value) => Number.isFinite(value) && value > 0;
const finiteOrNull = (value) => (Number.isFinite(value) ? value : null);
const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

let llmCallRecorder = null;
let promptTraceRecorder = null;
let fetchImpl = null;

export function setLlmCallRecorder(fn) {
  llmCallRecorder = typeof fn === 'function' ? fn : null;
}

export function setPromptTraceRecorder(fn) {
  promptTraceRecorder = typeof fn === 'function' ? fn : null;
}

export function setFetchImpl(fn) {
  fetchImpl = typeof fn === 'function' ? fn : null;
}

/** Fire-and-forget: neither a throw nor a rejection may reach the call. */
function notifyRecorder(recorder, record) {
  if (!recorder) return;
  try {
    Promise.resolve(recorder(record)).catch(noop);
  } catch {
    // A recorder's failure is never the caller's problem.
  }
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

export function getPaidEnvKey() {
  return process.env.OPENROUTER_API_KEY?.trim() || undefined;
}

export function hasPaidEnvKey() {
  return Boolean(getPaidEnvKey());
}

function resolveApiKey(explicitKey) {
  const explicit = typeof explicitKey === 'string' ? explicitKey.trim() : '';
  return explicit || getPaidEnvKey();
}

function requireApiKey(explicitKey, message = NO_KEY_MESSAGE) {
  const key = resolveApiKey(explicitKey);
  if (!key) throw new Error(message);
  return key;
}

export function isRecommendationEnabled(sessionApiKey = null) {
  return Boolean(resolveApiKey(sessionApiKey));
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

function catalogEntry(modelId) {
  return modelId ? getCachedCatalogModel(modelId) : undefined;
}

export function isSuggestedModel(id) {
  return SUGGESTED_MODEL_IDS.includes(id);
}

export function suggestedModels() {
  return SUGGESTED_MODEL_IDS.map((id) => {
    const pricing = getDisplayPricing(id);
    return {
      id,
      name: getModelDisplayName(id),
      pricing: pricing ? { prompt: pricing.prompt, completion: pricing.completion } : null,
    };
  });
}

function configuredFreeTierModel() {
  return process.env.OPENROUTER_FREE_TIER_MODEL?.trim() || null;
}

export function resolveFreeTierModel() {
  const configured = configuredFreeTierModel();
  return FREE_TIER_MODEL_IDS.includes(configured) ? configured : DEFAULT_MODEL;
}

export function getFreeTierModelConfigWarning() {
  const configured = configuredFreeTierModel();
  if (!configured || FREE_TIER_MODEL_IDS.includes(configured)) return null;
  return (
    `OPENROUTER_FREE_TIER_MODEL="${configured}" is not a curated model id — ignoring it. ` +
    `Free-tier requests stay on ${DEFAULT_MODEL}. Valid ids: ${FREE_TIER_MODEL_IDS.join(', ')}`
  );
}

export function getModelDisplayName(modelId) {
  const id = modelId || DEFAULT_MODEL;

  const catalogName = catalogEntry(id)?.name;
  if (catalogName && catalogName !== id) {
    return catalogName.replace(/^[^:]{1,40}: +/, '');
  }

  const aliased = claudeAliasModel(id);
  if (aliased && aliased !== id) return getModelDisplayName(aliased);

  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (claude) {
    const [, family, major, minor] = claude;
    const version = minor ? `${major}.${minor}` : major;
    return `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version}`;
  }

  return id.slice(id.indexOf('/') + 1);
}

export function formatModelPricing(model) {
  const pricing = model?.pricing;
  if (!Number.isFinite(pricing?.prompt) || !Number.isFinite(pricing?.completion)) return null;
  return `$${pricing.prompt.toFixed(2)} in / $${pricing.completion.toFixed(2)} out per 1M tokens`;
}

export function getModelPricingHint(modelId) {
  if (!modelId) return null;
  const aliased = claudeAliasModel(modelId);
  const priceable = aliased ? resolveWorkerModelId(aliased) || aliased : modelId;
  return formatModelPricing({ pricing: getDisplayPricing(priceable) });
}

export function workerModelPricingHint(workerId) {
  if (!workerId) return null;
  const priceable = resolveWorkerModelId(claudeAliasModel(workerId) || workerId);
  return priceable ? formatModelPricing({ pricing: getDisplayPricing(priceable) }) : null;
}

export function supportsTools(modelId) {
  const parameters = catalogEntry(modelId)?.supported_parameters;
  return Array.isArray(parameters) ? parameters.includes('tools') : isSuggestedModel(modelId);
}

export const isToolCapableModel = supportsTools;

export function isReasoningModel(model) {
  const reasoning = catalogEntry(model)?.reasoning;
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
  const budget =
    Number.isFinite(reasoningTokens) && reasoningTokens >= 0
      ? reasoningTokens
      : reasoningAllowance(proseTokens);
  return { reasoning: { max_tokens: budget }, maxTokens: proseTokens + budget };
}

function estimatePromptTokens(messages, tools) {
  let chars = tools ? JSON.stringify(tools).length : 0;
  for (const message of messages) {
    const { content, tool_calls: toolCalls } = message;
    if (typeof content === 'string') chars += content.length;
    else if (content != null) chars += JSON.stringify(content).length;
    if (toolCalls) chars += JSON.stringify(toolCalls).length;
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** The most output tokens the catalog allows for this prompt, or Infinity. */
function outputLimitOf(model, messages, tools) {
  const entry = catalogEntry(model);
  const limits = [];
  if (isPositiveNumber(entry?.max_completion_tokens)) limits.push(entry.max_completion_tokens);
  if (isPositiveNumber(entry?.context_length)) {
    const room = entry.context_length - estimatePromptTokens(messages, tools);
    if (room > 0) limits.push(room);
  }
  return Math.min(Infinity, ...limits);
}

/** The cap and `reasoning` field to send for a requested budget. */
function sizeRequest({ model, messages, tools, maxTokens, reasoning }) {
  // Without a catalog `reasoning` object nothing is known to adjust for.
  if (!isObject(catalogEntry(model)?.reasoning)) return { maxTokens, reasoning };

  const limit = outputLimitOf(model, messages, tools);
  if (reasoning != null) return { maxTokens: Math.min(maxTokens, limit), reasoning };

  const enlarged = Math.min(maxTokens + reasoningAllowance(maxTokens), limit);
  return { maxTokens: Math.max(maxTokens, enlarged), reasoning: undefined };
}

/** The budget for the one retry after `length`, or null when it cannot help. */
function sizeLengthRetry({ model, messages, proseTokens, reasoning, firstCap, usage }) {
  const limit = outputLimitOf(model, messages);

  if (usage.reasoningTokens > 0 && reasoning == null) {
    const allowance = reasoningAllowance(proseTokens);
    const cap = Math.min(proseTokens + allowance, limit);
    return cap > allowance
      ? { maxTokens: cap, reasoning: { max_tokens: allowance } }
      : null;
  }

  const cap = Math.min(firstCap * 2, limit);
  return cap > firstCap ? { maxTokens: cap, reasoning } : null;
}

// ---------------------------------------------------------------------------
// Truncation
// ---------------------------------------------------------------------------

const TRUNCATED_CODE = 'OUTPUT_TRUNCATED';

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
    this.code = TRUNCATED_CODE;
    this.model = model;
    this.finishReason = finishReason;
    this.completionTokens = completionTokens;
    this.reasoningTokens = reasoningTokens;
    this.maxTokens = maxTokens;
    this.retried = retried;
  }
}

export function truncationFailureOf(err) {
  if (err?.code !== TRUNCATED_CODE) return null;
  return [
    502,
    "The model's output was cut off, so nothing was kept",
    {
      code: err.code,
      message: err.message,
      model: err.model ?? null,
      finishReason: err.finishReason ?? null,
    },
  ];
}

function truncatedOutput({ model, reply, maxTokens, retried = false }) {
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
// Transport
// ---------------------------------------------------------------------------

function configuredProxy() {
  const { HTTPS_PROXY, HTTP_PROXY, https_proxy, http_proxy } = process.env;
  return HTTPS_PROXY || HTTP_PROXY || https_proxy || http_proxy || null;
}

let cachedProxy = { url: null, agent: null };

async function proxyAgentFor(url) {
  if (cachedProxy.url !== url) {
    const { HttpsProxyAgent } = await import('https-proxy-agent');
    cachedProxy = { url, agent: new HttpsProxyAgent(url) };
  }
  return cachedProxy.agent;
}

/** A buffered, fetch-like request. Node's own fetch does not accept an agent. */
function requestThroughAgent(agent, url, { method, headers, body, signal }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'http:' ? http : https;
    const request = client.request(
      target,
      {
        method,
        headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
        agent,
        signal,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const status = response.statusCode;
          resolve({ ok: status >= 200 && status < 300, status, text: async () => text });
        });
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

async function resolveTransport(proxy) {
  if (fetchImpl) return fetchImpl;
  if (proxy) {
    try {
      const agent = await proxyAgentFor(proxy);
      return (url, init) => requestThroughAgent(agent, url, init);
    } catch (err) {
      console.warn('Failed to initialize proxy for OpenRouter:', err?.message ?? String(err));
    }
  }
  return (url, init) => globalThis.fetch(url, init);
}

/**
 * One timer plus the caller's signal. `race` settles as soon as either fires,
 * even if the transport ignores its abort signal.
 */
function openDeadline(callerSignal) {
  const controller = new AbortController();
  let timer = null;
  let rejectExpired;
  const expired = new Promise((_, reject) => {
    rejectExpired = reject;
  });
  expired.catch(noop);

  const expire = () => {
    controller.abort();
    rejectExpired(new Error('OpenRouter request expired'));
  };
  callerSignal?.addEventListener('abort', expire, { once: true });

  const pause = () => clearTimeout(timer);

  return {
    signal: controller.signal,
    pause,
    restart() {
      pause();
      timer = setTimeout(expire, REQUEST_TIMEOUT_MS);
    },
    check() {
      if (controller.signal.aborted) throw openRouterTimeoutError();
    },
    async race(work) {
      try {
        return await Promise.race([expired, (async () => work())()]);
      } catch (err) {
        const aborted =
          controller.signal.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError';
        throw aborted ? openRouterTimeoutError() : err;
      }
    },
    cancel() {
      controller.abort();
    },
    close() {
      pause();
      callerSignal?.removeEventListener('abort', expire);
    },
  };
}

export function parseSseData(data) {
  try {
    const parsed = JSON.parse(data);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function readSseStream(body, deadline, onPayload) {
  if (!body) return;
  const iterator = body[Symbol.asyncIterator]();
  const decoder = new TextDecoder();
  let pending = '';
  let ended = false;

  try {
    while (!ended) {
      deadline.restart();
      const { done, value } = await deadline.race(() => iterator.next());
      // Time the caller spends handling events is not silence from OpenRouter.
      deadline.pause();

      if (done) {
        pending += `${decoder.decode()}\n`;
        ended = true;
      } else {
        pending += typeof value === 'string' ? value : decoder.decode(value, { stream: true });
      }

      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice('data:'.length).trim();
        if (data === '[DONE]') {
          ended = true;
          break;
        }
        const payload = parseSseData(data);
        if (!payload) continue;
        deadline.check();
        await onPayload(payload);
      }
    }
  } finally {
    // Not awaited: a stalled source may never answer.
    try {
      Promise.resolve(iterator.return?.()).catch(noop);
    } catch {
      // The stream is being dropped either way.
    }
  }
}

async function readJsonReply(response) {
  if (typeof response.text !== 'function') return response.json();
  const payload = parseSseData(await response.text());
  if (!payload) throw new Error('OpenRouter returned a reply that is not a JSON object');
  return payload;
}

function normalizeUsage(usage) {
  return {
    promptTokens: finiteOrNull(usage?.prompt_tokens),
    completionTokens: finiteOrNull(usage?.completion_tokens),
    totalTokens: finiteOrNull(usage?.total_tokens),
    cost: finiteOrNull(usage?.cost),
    reasoningTokens: finiteOrNull(usage?.completion_tokens_details?.reasoning_tokens),
  };
}

function describeProviderError(error) {
  if (typeof error === 'string') return error;
  return error.message ? String(error.message) : JSON.stringify(error);
}

/** Folds one payload (a stream chunk or a whole reply) in; returns its text. */
function absorbPayload(reply, payload) {
  const choice = payload.choices?.[0];
  const part = choice?.delta ?? choice?.message;
  const text = typeof part?.content === 'string' ? part.content : '';

  reply.text += text;
  if (choice?.message) reply.message = choice.message;
  if (choice?.finish_reason) reply.finishReason = choice.finish_reason;
  if (payload.model) reply.model = payload.model;
  if (payload.provider) reply.provider = payload.provider;
  if (payload.usage) reply.usage = normalizeUsage(payload.usage);

  const error = payload.error ?? choice?.error;
  if (error) reply.providerError = describeProviderError(error);
  return text;
}

async function exchange({ apiKey, body, stream, signal, onText }) {
  if (signal?.aborted) throw openRouterTimeoutError();

  const proxy = configuredProxy();
  const streaming = stream && !proxy;
  const reply = {
    text: '',
    message: null,
    finishReason: null,
    usage: normalizeUsage(null),
    model: null,
    provider: null,
    providerError: null,
  };
  const absorb = async (payload) => {
    const text = absorbPayload(reply, payload);
    if (text && onText) await onText(text);
  };

  const deadline = openDeadline(signal);
  try {
    deadline.restart();
    const transport = await resolveTransport(proxy);
    deadline.check();

    const response = await deadline.race(() =>
      transport(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': PUBLIC_REPO_URL,
          'X-Title': 'Harbour',
        },
        body: JSON.stringify({
          ...body,
          stream: streaming,
          usage: { include: true },
          provider: { ...OPENROUTER_DATA_POLICY },
        }),
        signal: deadline.signal,
      }),
    );

    const ok = response.ok ?? (response.status >= 200 && response.status < 300);
    if (!ok) {
      const errorText = await deadline.race(() => response.text?.() ?? '');
      throw openRouterHttpError(response.status, errorText);
    }

    if (streaming) {
      await readSseStream(response.body, deadline, absorb);
    } else {
      const payload = await deadline.race(() => readJsonReply(response));
      deadline.pause();
      await absorb(payload);
    }
  } catch (err) {
    deadline.cancel();
    throw err;
  } finally {
    deadline.close();
  }

  if (reply.providerError && !reply.finishReason) reply.finishReason = 'error';
  return reply;
}

/** One model call, recorded once its response has been read. */
async function requestCompletion({
  apiKey,
  model,
  messages,
  maxTokens,
  temperature,
  reasoning,
  tools,
  toolChoice,
  stream = false,
  signal,
  callMeta,
  onText,
  recordedMaxTokens = maxTokens,
  retry,
}) {
  const body = { model, messages, max_tokens: maxTokens, temperature };
  if (reasoning != null) body.reasoning = reasoning;
  if (tools) {
    body.tools = tools;
    body.tool_choice = toolChoice;
  }

  const startedAt = Date.now();
  const reply = await exchange({ apiKey, body, stream, signal, onText });

  notifyRecorder(llmCallRecorder, {
    ...callMeta,
    model: reply.model ?? model,
    provider: reply.provider,
    finishReason: reply.finishReason,
    durationMs: Date.now() - startedAt,
    maxTokens: recordedMaxTokens,
    ...reply.usage,
    ...(retry ? { retry } : {}),
  });
  return reply;
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export async function streamChat(messages, options = {}, onEvent = noop) {
  const {
    maxTokens = 1000,
    temperature = 0.3,
    reasoning,
    allowPartial = false,
    signal,
    callMeta,
  } = options;
  const apiKey = requireApiKey(options.apiKey);
  const model = options.model || DEFAULT_MODEL;

  let held = [];
  const onText = allowPartial
    ? (token) => onEvent('token', { token })
    : (token) => {
        held.push(token);
      };

  const request = { apiKey, model, messages, temperature, stream: true, signal, callMeta, onText };
  let budget = sizeRequest({ model, messages, maxTokens, reasoning });
  let reply = await requestCompletion({ ...request, ...budget });
  let retried = false;

  if (!allowPartial && reply.finishReason === 'length') {
    const larger = sizeLengthRetry({
      model,
      messages,
      proseTokens: maxTokens,
      reasoning,
      firstCap: budget.maxTokens,
      usage: reply.usage,
    });
    if (larger) {
      held = [];
      budget = larger;
      retried = true;
      reply = await requestCompletion({ ...request, ...budget, retry: 'length' });
    }
  }

  const complete = isCompleteFinish(reply.finishReason);
  if (!complete && !allowPartial) {
    throw truncatedOutput({ model, reply, maxTokens: budget.maxTokens, retried });
  }

  for (const token of held) await onEvent('token', { token });

  const { text, finishReason, usage } = reply;
  await onEvent('done', { finishReason, usage });
  return { text, finishReason, usage, complete };
}

export function truncateToolResult(value, max = TOOL_RESULT_MAX_CHARS) {
  let text;
  if (value === null || value === undefined) {
    text = '';
  } else if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value) ?? '';
    } catch {
      // Circular structures and BigInts have no JSON form.
      text = String(value);
    }
  }
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n… [truncated ${text.length - max} chars]`;
}

function parseToolArguments(raw) {
  if (isObject(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function toolCallsOf(reply, iteration) {
  const calls = reply.message?.tool_calls;
  if (!Array.isArray(calls)) return [];
  return calls.filter(isObject).map((call, index) => {
    const raw = call.function?.arguments ?? '';
    return {
      id: call.id || `call_${iteration}_${index}`,
      name: call.function?.name ?? '',
      arguments: parseToolArguments(raw),
      rawArguments: typeof raw === 'string' ? raw : JSON.stringify(raw),
    };
  });
}

function assistantToolMessage(reply, calls) {
  const message = {
    role: 'assistant',
    content: reply.text || null,
    tool_calls: calls.map((call) => ({
      id: call.id,
      type: 'function',
      function: { name: call.name, arguments: call.rawArguments },
    })),
  };
  // Some providers need their reasoning blocks back to continue after a tool.
  const details = reply.message?.reasoning_details;
  if (Array.isArray(details)) message.reasoning_details = details;
  return message;
}

export async function streamChatWithTools(messages, options = {}, onEvent = noop) {
  const {
    maxTokens = 1000,
    temperature = 0.3,
    allowPartial = false,
    signal,
    callMeta,
    tools,
    executeTool,
    toolChoice = 'auto',
    toolResultMaxChars,
    toolResultMaxCharsByTool,
    emitHopText = false,
    emitHopUsage = false,
    concurrentTools,
  } = options;
  const apiKey = requireApiKey(options.apiKey);
  const model = options.model || DEFAULT_MODEL;
  const chatOptions = { apiKey, model, maxTokens, temperature, allowPartial, signal, callMeta };

  if (!Array.isArray(tools) || tools.length === 0 || typeof executeTool !== 'function') {
    return streamChat(messages, chatOptions, onEvent);
  }

  const maxIterations = isPositiveInteger(options.maxIterations)
    ? options.maxIterations
    : DEFAULT_MAX_TOOL_ITERATIONS;
  const generalLimit = isPositiveInteger(toolResultMaxChars)
    ? toolResultMaxChars
    : TOOL_RESULT_MAX_CHARS;
  const limitFor = (name) => {
    const own =
      toolResultMaxCharsByTool && Object.hasOwn(toolResultMaxCharsByTool, name)
        ? toolResultMaxCharsByTool[name]
        : null;
    return isPositiveInteger(own) ? own : generalLimit;
  };

  const conversation = [...messages];

  const announce = (call, iteration) =>
    onEvent('tool', {
      phase: 'call',
      iteration,
      id: call.id,
      name: call.name,
      arguments: call.arguments,
    });

  const run = async (call) => {
    try {
      return { result: await executeTool({ ...call }) };
    } catch (err) {
      return { error: String(err?.message ?? err) };
    }
  };

  const report = async (call, outcome, iteration) => {
    const failed = outcome.error !== undefined;
    const identity = { iteration, id: call.id, name: call.name };
    await onEvent(
      'tool',
      failed
        ? { phase: 'error', ...identity, error: outcome.error }
        : { phase: 'result', ...identity, result: outcome.result },
    );
    conversation.push({
      role: 'tool',
      tool_call_id: call.id,
      content: truncateToolResult(
        failed ? `Error: ${outcome.error}` : outcome.result,
        limitFor(call.name),
      ),
    });
  };

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    const budget = sizeRequest({ model, messages: conversation, tools, maxTokens });
    const reply = await requestCompletion({
      apiKey,
      model,
      messages: conversation,
      temperature,
      tools,
      toolChoice,
      signal,
      callMeta,
      ...budget,
      recordedMaxTokens: maxTokens,
    });
    const { text, finishReason, usage } = reply;
    const calls = toolCallsOf(reply, iteration);

    if (calls.length === 0) {
      const usable = text && (allowPartial || isCompleteFinish(finishReason));
      if (iteration === 1 && usable) {
        await onEvent('token', { token: text });
        await onEvent('done', { finishReason, usage });
        return undefined;
      }
      if (emitHopUsage) await onEvent('usage', { iteration, usage });
      break;
    }

    // Cut-off arguments must never reach a tool.
    if (finishReason === 'length' && !allowPartial) {
      throw truncatedOutput({ model, reply, maxTokens: budget.maxTokens });
    }

    if (emitHopUsage) await onEvent('usage', { iteration, usage });
    if (emitHopText && text.trim()) await onEvent('hop-text', { text });

    conversation.push(assistantToolMessage(reply, calls));

    const together =
      calls.length > 1 && calls.every((call) => concurrentTools?.has(call.name));
    if (together) {
      for (const call of calls) await announce(call, iteration);
      if (signal?.aborted) throw openRouterTimeoutError();
      const outcomes = await Promise.all(calls.map(run));
      for (const [index, call] of calls.entries()) {
        await report(call, outcomes[index], iteration);
      }
    } else {
      for (const call of calls) {
        if (signal?.aborted) throw openRouterTimeoutError();
        await announce(call, iteration);
        await report(call, await run(call), iteration);
      }
    }

    if (iteration === maxIterations) {
      await onEvent('tool', { phase: 'cap', iteration, maxIterations });
    }
  }

  // Sent without tools, so the model must answer from what it has gathered.
  return streamChat(conversation, chatOptions, onEvent);
}

// ---------------------------------------------------------------------------
// Streamed sections
// ---------------------------------------------------------------------------

export class StreamingSectionParser {
  static MAX_BUFFER_SIZE = 51200;

  #buffer = '';
  #section = null;
  #atLineStart = true;

  processChunk(text) {
    if (this.#buffer.length + text.length > StreamingSectionParser.MAX_BUFFER_SIZE) {
      throw new Error('Buffer overflow: response too large');
    }
    this.#buffer += text;
    return this.#drain(false);
  }

  flush() {
    const out = this.#drain(true);
    this.#buffer = '';
    return out;
  }

  #drain(final) {
    const out = [];
    const emit = (section, content) => {
      if (content) out.push({ section, content });
    };

    if (this.#section === null) {
      const header = /## Reasoning[ \t]*\r?\n/.exec(this.#buffer);
      if (!header) return out;
      this.#buffer = this.#buffer.slice(header.index + header[0].length);
      this.#section = 'reasoning';
      this.#atLineStart = true;
    }

    if (this.#section === 'reasoning') {
      // One stand-in character says whether the buffer begins a line, so an
      // index of "\n" in `probe` is the index of the following line in buffer.
      const probe = (this.#atLineStart ? '\n' : ' ') + this.#buffer;
      const pattern = final ? /\n## Prompt\r?(?:\n|$)/ : /\n## Prompt\r?\n/;
      const header = pattern.exec(probe);

      if (header) {
        emit('reasoning', this.#buffer.slice(0, header.index));
        this.#buffer = this.#buffer.slice(header.index + header[0].length - 1);
        this.#section = 'prompt';
      } else {
        const lastBreak = probe.lastIndexOf('\n');
        const lastLine = lastBreak === -1 ? '' : probe.slice(lastBreak + 1);
        const held = !final && '## Prompt\r'.startsWith(lastLine) ? lastLine : '';
        const ready = this.#buffer.slice(0, this.#buffer.length - held.length);
        emit('reasoning', ready);
        if (ready) this.#atLineStart = ready.endsWith('\n');
        this.#buffer = held;
      }
    }

    if (this.#section === 'prompt') {
      emit('prompt', this.#buffer);
      this.#buffer = '';
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Ticket formatting
// ---------------------------------------------------------------------------

const quoted = (value) => ticketText(String(value ?? ''));

function stateLabel(state) {
  const name = typeof state === 'string' ? state : state?.name;
  return name ? quoted(name) : 'Unknown';
}

function isResolved(item) {
  const type = typeof item?.state === 'string' ? item.state : item?.state?.type;
  return Boolean(type) && isTerminalState(type);
}

function childrenOf(context) {
  return Array.isArray(context.children) ? context.children : [];
}

/** The suggested child, only when there is a list of children to place it in. */
function focusedIssueOf(context) {
  return childrenOf(context).length > 0 ? (context.focusedChild?.issue ?? null) : null;
}

export function isEpicShapedParent(parent, parentChildCount) {
  if (!parent) return false;
  return parentChildCount >= EPIC_CHILD_THRESHOLD || EPIC_TITLE_PATTERN.test(parent.title ?? '');
}

export function formatSubtaskOverview(children, focusedId) {
  const sorted = [...(children ?? [])].sort(compareByIdentifier);
  const done = sorted.filter(isResolved);
  const remaining = sorted.filter((child) => !isResolved(child));
  const lines = [];

  if (done.length > 0) {
    lines.push(`✓ Done: ${done.map((child) => child.identifier).join(', ')}`);
  }
  if (remaining.length > 0) {
    lines.push('○ Remaining:');
    for (const child of remaining) {
      const focused =
        focusedId != null && (child.id === focusedId || child.identifier === focusedId);
      const count = child.children?.nodes?.length ?? 0;
      lines.push(
        `${focused ? '  → ' : '    '}${child.identifier} ${quoted(child.title)}` +
          (child.state?.type === 'started' ? ' (in progress)' : '') +
          (count > 0 ? ` [${count} ${count === 1 ? 'subtask' : 'subtasks'}]` : ''),
      );
    }
  }
  return lines.join('\n');
}

function issueLines(issue) {
  return [
    `**Issue:** ${issue.identifier} - ${quoted(issue.title)}`,
    `**State:** ${stateLabel(issue.state)} (${issue.state?.type || 'unknown'})`,
  ];
}

function descriptionLines(issue) {
  const description = issue.description ? textWithoutPlan(issue.description) : '';
  return description?.trim() ? [`**Description:** ${quoted(description)}`] : [];
}

function blockerLines(issue) {
  const blockers = issue.blockedBy ?? [];
  const list = (items) =>
    items
      .map((item) => {
        const title = item.title ? ` — ${quoted(item.title)}` : '';
        return `${item.identifier}${title} (${stateLabel(item.state)})`;
      })
      .join('; ');

  const open = blockers.filter((item) => !isResolved(item));
  const resolved = blockers.filter(isResolved);
  const lines = [];
  if (open.length > 0) lines.push(`**Blocked by (open):** ${list(open)}`);
  if (resolved.length > 0) lines.push(`**Blockers already resolved:** ${list(resolved)}`);
  return lines;
}

function labelLines(issue) {
  return issue.labels?.length ? [`**Labels:** ${issue.labels.map(quoted).join(', ')}`] : [];
}

function projectLines(context) {
  return context.project?.name ? [`**Project:** ${quoted(context.project.name)}`] : [];
}

function parentLines({ parent }) {
  if (!parent) return [];
  const state = stateLabel(parent.state);
  if (parent.title) {
    return [`**Parent Task:** ${parent.identifier} - ${quoted(parent.title)} (${state})`];
  }
  const suffix = state === 'Unknown' ? '' : ` (${state})`;
  return [`**Parent Task:** ${parent.identifier}${suffix}`];
}

function relatedItemLine(item) {
  return `  - ${item.identifier}: ${quoted(item.title)} (${stateLabel(item.state)})`;
}

/** Heading, items and the "not shown" note shared by siblings and cousins. */
function relatedLines({ heading, items, total, cut, noun, advice }) {
  const hidden = Math.max(0, total - items.length);
  if (items.length === 0 && hidden === 0 && !cut) return [];

  const lines = [heading, ...items.map(relatedItemLine)];
  if (cut || hidden > 0) {
    const count = cut
      ? `${hidden}+ ${noun} not shown (the read stopped at its cap, so more exist than were counted)`
      : `${hidden} ${noun} not shown`;
    lines.push(`*${count}.${advice}*`);
  }
  return lines;
}

function fetchAdvice(what) {
  return (
    " If the plan's approach routes around a contract gap not in this list, " +
    `fetch the parent epic's ${what} via the API before committing to a strategy.`
  );
}

function siblingLines(context, advice) {
  const items = context.siblings ?? [];
  return relatedLines({
    heading: '**Sibling Tasks:**',
    items,
    total: context.siblingsTotal ?? items.length,
    cut: context.siblingsCut === true,
    noun: 'siblings',
    advice,
  });
}

function cousinLines(context) {
  if (!isEpicShapedParent(context.parent, context.parentChildCount)) return [];
  if (focusedIssueOf(context)) return [];
  const items = context.cousins ?? [];
  const total = context.cousinsTotal ?? items.length;
  const cut = context.cousinsCut === true;
  return relatedLines({
    heading:
      `**Related work in the parent epic:** (top ${COUSIN_CAP} by relevance; ` +
      `${total}${cut ? '+' : ''} total)`,
    items,
    total,
    cut,
    noun: 'cousins',
    advice: fetchAdvice('full descendant tree'),
  });
}

function subtaskLines(context) {
  const children = childrenOf(context);
  if (children.length === 0) return [];
  const focused = focusedIssueOf(context);
  if (focused) {
    return [
      '**Subtasks Overview:**',
      formatSubtaskOverview(children, focused.identifier ?? focused.id),
    ];
  }
  return [
    `**Existing Subtasks:** ${children.length} subtasks`,
    ...children.map(relatedItemLine),
  ];
}

function suggestionLines(context) {
  const focused = focusedIssueOf(context);
  if (!focused) return [];
  return [
    `**→ SUGGESTED NEXT (defer candidate): ${focused.identifier} - ` +
      `${quoted(focused.title)} (${stateLabel(focused.state)})**`,
  ];
}

function attachmentLines(context) {
  const block = formatAttachmentsSection(context);
  return block ? [block] : [];
}

const LONG_DATE = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

function longDate(value) {
  const ms = toEpochMs(value);
  return ms === null ? 'unknown date' : LONG_DATE.format(ms);
}

function shortDate(value) {
  const ms = toEpochMs(value);
  return ms === null ? 'unknown date' : new Date(ms).toISOString().slice(0, 10);
}

const authorOf = (comment) => (comment.user ? quoted(comment.user) : 'Unknown');

function discussionLines(context) {
  const comments = (context.comments ?? []).filter((comment) => !isSummaryBody(comment.body));
  if (comments.length === 0) return [];
  const heading = context.focusedChild ? 'Parent Discussion' : 'Discussion History';
  const lines = [`**${heading}:** ${comments.length} comment(s)`];
  for (const comment of comments) {
    lines.push(
      '',
      `**${authorOf(comment)}** (${longDate(comment.createdAt)}):`,
      quoted(comment.body),
    );
  }
  return lines;
}

function selectorCommentLines(context) {
  const comments = [...(context.comments ?? [])].sort(
    (a, b) => (toEpochMs(a.createdAt) ?? 0) - (toEpochMs(b.createdAt) ?? 0),
  );
  if (comments.length === 0) return [];

  const newest = comments.slice(-SELECTOR_COMMENTS);
  const findings = context.personFindings ?? [];
  const latestPerson = comments.findLast((comment) => personFindingOfComment(findings, comment));

  const render = (comment, label) => {
    const body = String(comment.body ?? '');
    const extra = body.length - SELECTOR_COMMENT_CAP;
    const shown =
      extra > 0
        ? `${quoted(body.slice(0, SELECTOR_COMMENT_CAP))}… [${extra} more characters]`
        : quoted(body);
    return ['', `**${label}** (${shortDate(comment.createdAt)}):`, shown];
  };

  const lines = [];
  if (latestPerson && !newest.includes(latestPerson)) {
    lines.push(...render(latestPerson, "Latest person's comment"));
  }
  lines.push(
    '',
    `**Comments:** Latest ${newest.length} of ${comments.length} comments, oldest first ` +
      '(older bodies are not shown; the trail facts read all of them).',
  );
  for (const comment of newest) {
    const author = authorOf(comment);
    lines.push(
      ...render(comment, comment === latestPerson ? `${author}, the latest person's comment` : author),
    );
  }
  return lines;
}

/** The full ticket view. Ticket text stays tokenised; callers decode it. */
export function formatIssueContext(issue, context) {
  const ctx = context ?? {};
  const suggestion = suggestionLines(ctx);
  return [
    ...issueLines(issue),
    ...(issue.createdAt ? [`**Created:** ${issue.createdAt}`] : []),
    ...(issue.updatedAt ? [`**Updated:** ${issue.updatedAt}`] : []),
    ...descriptionLines(issue),
    ...blockerLines(issue),
    ...labelLines(issue),
    ...projectLines(ctx),
    ...parentLines(ctx),
    ...siblingLines(ctx, fetchAdvice('full child list')),
    ...cousinLines(ctx),
    ...subtaskLines(ctx),
    ...discussionLines(ctx),
    ...(suggestion.length > 0 ? ['', ...suggestion] : []),
    ...attachmentLines(ctx),
  ].join('\n');
}

/** The shorter view used to choose a stage. Also returned tokenised. */
export function formatSelectorView(issue, context) {
  const ctx = context ?? {};
  return [
    ...issueLines(issue),
    ...labelLines(issue),
    ...projectLines(ctx),
    ...parentLines(ctx),
    ...siblingLines(ctx, ''),
    ...blockerLines(issue),
    ...subtaskLines(ctx),
    ...suggestionLines(ctx),
    ...descriptionLines(issue),
    ...selectorCommentLines(ctx),
    ...attachmentLines(ctx),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Selector input
// ---------------------------------------------------------------------------

export function buildSelectorArgs(issue, context = {}, featureFlags = {}, providerUi = null) {
  const ctx = context ?? {};
  const children = childrenOf(ctx);
  // Unread facts are reported as not measured, never as "none".
  const planFacts = ctx.planFacts ?? planFactsNotMeasured(NO_RECORDS_REASON);
  const openFindings = ctx.openFindings ?? findingsNotRead(NO_RECORDS_REASON);
  const runsBlock = formatRecentRuns(ctx.runs);

  const trailFacts = assembleTrailFacts(ctx.comments ?? [], issue.description, {
    leaf: children.length === 0,
    planFacts,
    openFindings,
    trail: ctx.trail ?? null,
    planReviewRun: ctx.planReviewRun ?? null,
    personFindings: ctx.personFindings ?? null,
    answeredQuestions: ctx.answeredQuestions ?? null,
    runTimes: ctx.runTimes ?? [],
    sizeDecisions: ctx.sizeDecisions ?? null,
  });
  const trailBlock = formatTrailFactsBlock(trailFacts, { runs: Boolean(runsBlock) });
  const nodeBlock =
    children.length > 0
      ? formatNodeFactsBlock(assembleNodeFacts(issue, children, { planFacts }), children.length)
      : '';

  return {
    view: formatSelectorView(issue, ctx),
    identifier: issue.identifier,
    facts: [trailBlock, nodeBlock, runsBlock].filter(Boolean).join('\n'),
    featureFlags,
    providerUi,
  };
}

// ---------------------------------------------------------------------------
// Code routes
// ---------------------------------------------------------------------------

const dispatchedMs = (run) => toEpochMs(run.dispatchedAt ?? run.at);

function dispatchTimes(runs) {
  return runs.map(dispatchedMs).filter((ms) => ms !== null);
}

function liveWaitRoute(context, decision) {
  if (!Array.isArray(context.allRuns)) return null;
  const parked = decision?.waitsOn === BLIND_READ_KIND;
  const live = liveWaitOf(context.allRuns, { parked });
  if (!live) return null;
  return { action: null, codeRoute: 'live-wait', why: live.why, liveWait: live.wait };
}

function planReviewRoute(issue, context) {
  const bound = reviewLoopStep(issue, context.planReviewLoop ?? null);
  return bound ? { action: bound.step, codeRoute: bound.codeRoute, why: bound.why } : null;
}

function reReviewRoute(decision) {
  if (decision?.routesReview !== true) return null;
  const moved = (decision.movedPrs ?? []).join(', ');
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
  const landing = (context.trail.landing ?? []).join(', ');
  const lastReadAt = toEpochMs(context.trail.review?.blindRead?.at ?? null);

  const ended = (context.allRuns ?? []).filter(
    (run) =>
      run.stage === BLIND_READ_KIND &&
      !isLiveRun(run) &&
      (lastReadAt === null || dispatchedMs(run) > lastReadAt),
  );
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

/** A person wrote mid-work and nothing has been dispatched since. */
function personHoldsRoute(personFindings, runs) {
  const times = dispatchTimes(runs);
  if (times.length === 0) return false;
  const first = Math.min(...times);
  const latest = Math.max(...times);
  return personFindings.some((finding) => {
    const at = toEpochMs(finding.at);
    return at !== null && at > first && latest <= at;
  });
}

function lookFirstRoute(issue, context) {
  const { allRuns, asked, sizeDecisions, planFacts, personFindings } = context;
  const applies =
    Array.isArray(allRuns) &&
    asked != null &&
    childrenOf(context).length === 0 &&
    !isResolved(issue) &&
    Array.isArray(sizeDecisions) &&
    sizeDecisions.length === 0 &&
    Boolean(planFacts?.measured) &&
    !planFacts.hasPlan &&
    Array.isArray(personFindings) &&
    !allRuns.some((run) => run.stage === IMPLEMENTATION_KIND && run.pr) &&
    (issue.blockedBy ?? []).every(isResolved) &&
    allRuns.at(-1)?.outcome !== WAITING_ON_A_PERSON &&
    !personHoldsRoute(personFindings, allRuns);
  if (!applies) return null;

  const periodical = isPeriodicalReview(issue.description);
  const steps = periodical ? ['scoping'] : LOOK_FIRST_STEPS;
  const attempted = new Set(allRuns.map((run) => run.stage));
  const index = steps.findIndex((step) => !attempted.has(step));
  if (index === -1) return null;

  const step = steps[index];
  const before = steps.slice(0, index);
  const lead = periodical
    ? 'a Periodical review lands no code, so survey-task and survey-place are skipped; '
    : '';
  const done =
    before.length > 0
      ? ` and ${before.join(' and ')} ${before.length === 1 ? 'has' : 'have'} been attempted`
      : '';
  return {
    action: step,
    codeRoute: 'look-first',
    why:
      `the look-first sequence: ${lead}no size of the move is decided${done}, so ${step} is next; ` +
      'code sends each step once, whatever an earlier step said.',
  };
}

/** The first route that applies, or null when the model should decide. */
function findCodeRoute(issue, context, skipLiveWait) {
  const decision = context.trail
    ? closeOutDecision({
        trail: context.trail,
        openFindings: context.openFindings ?? findingsNotRead(NO_RECORDS_REASON),
      })
    : null;

  return (
    (skipLiveWait ? null : liveWaitRoute(context, decision)) ??
    planReviewRoute(issue, context) ??
    reReviewRoute(decision) ??
    blindReadRoute(context, decision) ??
    lookFirstRoute(issue, context)
  );
}

function recommendationOfRoute({ action, codeRoute, why, liveWait }) {
  const head = liveWait ? `→ **wait** for ${liveWait.kind}` : `→ **${action}**`;
  return {
    reasoning: `${head}\n**Why now:** ${why}`,
    prompt: null,
    recommendedAction: action,
    deferTo: null,
    truncated: false,
    completionTokens: null,
    codeRoute,
    ...(liveWait ? { liveWait } : {}),
  };
}

// ---------------------------------------------------------------------------
// Recommendations
// ---------------------------------------------------------------------------

export function composeRoutedRecommendation(
  parsed,
  issue,
  context = {},
  featureFlags = {},
  providerUi = null,
) {
  const action = parsed.recommendedAction ?? parsed.action ?? null;
  // Nothing to dispatch: a defer, a live wait, or a reply cut before its action.
  if (action === null || action === 'defer') return { ...parsed, prompt: null };

  const kind = deriveDispatchKind(action);
  const stage = kind ? generatePrompt(kind, issue, context, featureFlags, providerUi) : null;
  if (!stage) throw new Error(`Invalid response: action "${action}" names no stage`);
  return { ...parsed, prompt: stage.prompt };
}

/** Both recommendation calls. `onEvent` is null for the buffered one. */
async function recommend(issue, context, options, onEvent) {
  const { signal, callMeta, skipLiveWait = false } = options;
  const featureFlags = options.featureFlags ?? {};
  const providerUi = options.providerUi ?? null;
  const ctx = context ?? {};

  const apiKey = requireApiKey(
    options.apiKey,
    onEvent ? NO_KEY_MESSAGE : NO_KEY_RECOMMENDATION_MESSAGE,
  );
  if (signal?.aborted) throw openRouterTimeoutError();

  const model = options.model || DEFAULT_MODEL;
  const emit = onEvent ?? noop;
  const route = findCodeRoute(issue, ctx, skipLiveWait);
  const metaPrompt = buildRouterPrompt(buildSelectorArgs(issue, ctx, featureFlags, providerUi));

  let parsed;
  let rawContent;
  let finishReason;
  let reasoningStreamed = false;

  await emit('phase', { phase: 'reasoning' });

  if (route) {
    parsed = recommendationOfRoute(route);
    rawContent = parsed.reasoning;
    finishReason = 'code-route';
  } else {
    const parser = new StreamingSectionParser();
    // Only reasoning is forwarded: the model never supplies the prompt.
    const forward = async (pieces) => {
      for (const { section, content } of pieces) {
        if (section !== 'reasoning') continue;
        if (content.trim()) reasoningStreamed = true;
        await emit('delta', { section, content });
      }
    };

    const messages = [{ role: 'user', content: metaPrompt }];
    const reply = await requestCompletion({
      apiKey,
      model,
      messages,
      temperature: 0,
      ...sizeRequest({ model, messages, maxTokens: ROUTING_MAX_TOKENS }),
      stream: Boolean(onEvent),
      signal,
      callMeta,
      onText: onEvent ? (text) => forward(parser.processChunk(text)) : undefined,
    });
    if (onEvent) await forward(parser.flush());
    else if (!reply.text) throw new Error('No response content from OpenRouter');

    rawContent = reply.text;
    finishReason = reply.finishReason;
    const routed = routeStage(rawContent, finishReason, reply.usage.completionTokens);
    parsed = {
      reasoning: routed.reasoning,
      prompt: null,
      recommendedAction: routed.action ?? null,
      deferTo: routed.deferTo ?? null,
      truncated: Boolean(routed.truncated),
      completionTokens: routed.completionTokens ?? null,
    };
  }

  const result = composeRoutedRecommendation(parsed, issue, ctx, featureFlags, providerUi);

  notifyRecorder(promptTraceRecorder, {
    ...callMeta,
    metaPrompt,
    model,
    featureFlags,
    providerUi,
    rawContent,
    reasoning: result.reasoning,
    prompt: null,
    finalPrompt: result.prompt,
    finishReason,
    truncated: result.truncated,
    ...(result.codeRoute ? { codeRoute: result.codeRoute } : {}),
  });

  if (!reasoningStreamed && result.reasoning) {
    await emit('delta', { section: 'reasoning', content: result.reasoning });
  }
  if (result.prompt) {
    await emit('phase', { phase: 'prompt' });
    await emit('delta', { section: 'prompt', content: result.prompt });
  }
  await emit('done', {
    truncated: result.truncated,
    completionTokens: result.completionTokens,
  });
  return result;
}

export async function getRecommendation(issue, context, options = {}) {
  return recommend(issue, context, options, null);
}

export async function getRecommendationStream(issue, context, options = {}, onEvent = noop) {
  return recommend(issue, context, options, onEvent);
}
```

I haven't run this or tested it against the project's other modules. Where the definition left room, I chose the following:

- **Tool iterations:** `iteration` in tool and usage events counts from 1.
- **Tool result events:** the `result` event carries the tool's raw return value. Only the model's copy is clipped.
- **`reasoning` in `streamChatWithTools`:** it is ignored even when there are no tools and the call falls through to `streamChat`.
- **Async `onEvent`:** handlers are awaited, so a rejected promise fails the call just as a throw does.
- **Close-out decision:** `closeOutDecision` is called once, without a ticket state, and that result serves the live-wait, re-review and blind-read routes.
- **No action in the reply:** if `routeStage` returns a null action, the recommendation has `prompt: null` instead of throwing.
- **Node facts:** the node block is built only when the ticket has children.
- **Comment dates:** dates in both views are in UTC.