## Surface

This module is Harbour's OpenRouter client. It recommends the next stage prompt for a ticket, runs generic streamed chat with or without tools, renders ticket context as text for those prompts, and answers questions about models (names, prices, capabilities, free-tier choice).

### Constants

- `OPENROUTER_DATA_POLICY`: frozen `{ zdr: true, data_collection: 'deny' }`.
- `DEFAULT_MODEL`: `'openai/gpt-5.4-mini'`.
- `EPIC_CHILD_THRESHOLD` = 4, `COUSIN_CAP` = 20, `SIBLING_CAP` = 5.
- `EPIC_TITLE_PATTERN`: case-insensitive regex matching the whole words phase, migration or epic, or an em-dash (U+2014, not a hyphen) anywhere.
- `SELECTOR_COMMENTS` = 3, `SELECTOR_COMMENT_CAP` = 2000.
- `DEFAULT_MAX_TOOL_ITERATIONS` = 4, `TOOL_RESULT_MAX_CHARS` = 4000.
- `SUGGESTED_MODEL_IDS`: frozen array, in this order: `openai/gpt-5.4-mini`, `openai/gpt-6.1-sol`, `anthropic/claude-haiku-5.5`, `anthropic/claude-sonnet-4.6`, `anthropic/claude-opus-4.8`, `openai/gpt-5.5`, `openai/gpt-5.5-pro`, `anthropic/claude-sonnet-5`, `anthropic/claude-opus-5`, `anthropic/claude-fable-5`, `anthropic/claude-haiku-4.5`, `openai/gpt-5.6-sol`.
- `FREE_TIER_MODEL_IDS`: array, in this order: `openai/gpt-5.4-mini`, `anthropic/claude-sonnet-4.6`, `anthropic/claude-opus-4.8`, `openai/gpt-5.5`, `openai/gpt-5.5-pro`, `anthropic/claude-sonnet-5`, `anthropic/claude-opus-5`, `anthropic/claude-fable-5`, `anthropic/claude-haiku-4.5`, `openai/gpt-5.6-sol`.

### Model facts (all synchronous)

- `isReasoningModel(model) → boolean`: whether the model thinks by default.
- `resolveReasoningBudget({ model, proseTokens, reasoningTokens }) → { reasoning: {max_tokens}|undefined, maxTokens }`: splits a budget so visible prose survives hidden reasoning.
- `isSuggestedModel(id) → boolean`: whether the id is in `SUGGESTED_MODEL_IDS`.
- `suggestedModels() → [{ id, name, pricing: {prompt, completion}|null }]`: the suggested models in order, with facts read at call time.
- `formatModelPricing(model) → string|null`: formats the `pricing` of any object, e.g. `$0.75 in / $4.50 out per 1M tokens`.
- `workerModelPricingHint(workerId) → string|null`: the same text for a worker-reported Claude id.
- `getModelPricingHint(modelId) → string|null`: the same text for any model id or bare Claude Code alias.
- `getModelDisplayName(modelId) → string`: short friendly name; a falsy id means `DEFAULT_MODEL`.
- `supportsTools(modelId) → boolean`, and `isToolCapableModel(modelId)`, which is the same answer: whether tool calling may be used.
- `resolveFreeTierModel() → string`: the model free-tier requests run on.
- `getFreeTierModelConfigWarning() → string|null`: boot warning text when the free-tier setting is ignored.

### Keys and hooks

- `getPaidEnvKey() → string|undefined`: trimmed `OPENROUTER_API_KEY`; blank counts as unset.
- `hasPaidEnvKey() → boolean`: whether that key is usable.
- `isRecommendationEnabled(sessionApiKey = null) → boolean`: true with a session key or a usable env key.
- `setLlmCallRecorder(fn|null)`: registers the receiver of per-call metadata.
- `setPromptTraceRecorder(fn|null)`: registers the receiver of recommendation traces.
- `setFetchImpl(fn|null)`: replaces the transport for every OpenRouter call.
- For all three setters, a non-function clears the hook.

### Ticket text

An issue has `identifier, title, description, state {name, type}, labels (strings), createdAt, updatedAt, blockedBy [{identifier, title, state}]`. A context may have `parent, parentChildCount, siblings, siblingsTotal, siblingsCut, cousins, cousinsTotal, cousinsCut, project {name}, children, focusedChild {issue}, comments [{user, body, createdAt}]`, attachments, and the selector facts listed under `buildSelectorArgs`.

- `isEpicShapedParent(parent, parentChildCount) → boolean`: whether a parent is big enough for cousins to matter.
- `formatSubtaskOverview(children, focusedId) → string`: done and remaining subtasks.
- `formatIssueContext(issue, context) → string`: the full ticket view.
- `formatSelectorView(issue, context) → string`: the shorter view the stage selector reads.
- `buildSelectorArgs(issue, context = {}, featureFlags = {}, providerUi = null) → { view, identifier, facts, featureFlags, providerUi }`: the parameters for `buildRouterPrompt`. It also reads `context.runs, openFindings, planFacts, trail, planReviewRun, personFindings, answeredQuestions, runTimes, sizeDecisions`.

### Recommendation

- `getRecommendation(issue, context, options = {}) → Promise<Recommendation>`: picks the next stage in one buffered call and assembles its prompt.
- `getRecommendationStream(issue, context, options = {}, onEvent) → Promise<Recommendation>`: the same result, with reasoning streamed live. Events are `onEvent('phase', { phase: 'reasoning'|'prompt' })`, `onEvent('delta', { section, content })` and `onEvent('done', { truncated, completionTokens })`.
- Options for both: `apiKey, model, featureFlags, providerUi, signal, callMeta, skipLiveWait`.
- `Recommendation` is `{ reasoning, prompt: string|null, truncated, recommendedAction: string|null, deferTo: string|null, completionTokens: number|null }`, plus `codeRoute` when code decided and `liveWait` when a live run is being waited for.
- `composeRoutedRecommendation(parsed, issue, context = {}, featureFlags = {}, providerUi = null) → Recommendation`: fills in `prompt` for `parsed.recommendedAction`.
- `parseRecommendedAction`, `parseDeferTo`: re-exported unchanged from `./stage-router.js`.

### Streaming helpers

- `class StreamingSectionParser`: static `MAX_BUFFER_SIZE` (50 × 1024); `processChunk(chunk)` and `flush()` each return `[{ section: 'reasoning'|'prompt', content }]`. Splits streamed Markdown into sections. Instance fields are `buffer`, `state` (`waiting_for_header`, `reasoning`, `prompt`) and `pendingEmit` (initially `''`).
- `parseSseData(data) → object|null`: parses one SSE data payload, with null meaning skip it.

### Chat

- `streamChat(messages, options = {}, onEvent = no-op) → Promise<{ text, finishReason, usage, complete }>`: one chat answer. Options: `apiKey, model, maxTokens (1000), temperature (0.3), reasoning, allowPartial (false), signal, callMeta`. Events: `token { token }` and `done { finishReason, usage }`.
- `usage` is always `{ promptTokens, completionTokens, totalTokens, cost, reasoningTokens }`, each a finite number or null.
- `streamChatWithTools(messages, options = {}, onEvent)`: a tool loop followed by a streamed answer. Callers should rely on events, not the resolved value.
  - Options are those of `streamChat` except `reasoning` (not used here), plus `tools, executeTool, toolChoice ('auto'), maxIterations, toolResultMaxChars, toolResultMaxCharsByTool {name: max}, emitHopText, emitHopUsage, concurrentTools (Set of names)`.
  - `executeTool({ id, name, arguments, rawArguments })` is async and may return any value.
  - Extra events:
    - `tool` with `{ phase: 'call', iteration, id, name, arguments }`, `{ phase: 'result', iteration, id, name, result }`, `{ phase: 'error', iteration, id, name, error }` or `{ phase: 'cap', iteration, maxIterations }`
    - `hop-text { text }`
    - `usage { iteration, usage }`
- `truncateToolResult(text, max = TOOL_RESULT_MAX_CHARS) → string`: clips a tool result, stringifying non-strings as JSON.
- `isCompleteFinish(finishReason) → boolean`: true only for `stop` and `tool_calls`.
- `class TruncatedOutputError extends Error`: constructed from `{ model, finishReason, completionTokens, reasoningTokens, maxTokens, providerError, retried }`. It carries `name` `'TruncatedOutputError'`, `code` `'OUTPUT_TRUNCATED'` and all those fields except `providerError`.
- `truncationFailureOf(err) → [status, message, details]|null`: the HTTP reply for that error.

### Outside effects

- Sends POST requests to `OPENROUTER_API_URL` (read at load), defaulting to `https://openrouter.ai/api/v1/chat/completions`.
- Reads `OPENROUTER_API_KEY` and `OPENROUTER_FREE_TIER_MODEL` on every call.
- Reads the proxy from the first set of `HTTPS_PROXY`, `HTTP_PROXY`, `https_proxy`, `http_proxy`. Uses the `https-proxy-agent` package (`HttpsProxyAgent`), loaded only when a proxy is set.
- Touches no files or collections. Persistence happens only through the two recorder hooks.

### Imports from the project

- `./close-out-findings.js`: `findingsNotRead(reason)` builds the "not measured" value for open findings.
- `./records/plan-facts.js`: `planFactsNotMeasured(reason)` does the same for plan facts.
- `./legacy-plan-text.js`: `textWithoutPlan(description)` returns the description without its old plan section.
- `./prompt-templates.js`: `deriveDispatchKind(action)` gives a stage kind; `generatePrompt(kind, issue, context, featureFlags, providerUi)` gives `{ prompt }` or a falsy value.
- `./prompt-formatters.js`: `ticketText(value)` wraps ticket-authored text in tokens that callers decode later; `formatAttachmentsSection(context)` gives a block or `''`.
- `./stage-router.js`: `buildRouterPrompt(selectorArgs)` gives the routing prompt string; `routeStage(rawText, finishReason, completionTokens)` gives `{ reasoning, action, deferTo, truncated, completionTokens }`; also the two re-exported parsers.
- `./providers/state-map.js`: `isTerminalState(stateType)` is true for done or canceled.
- `./recommendation-facts.js`:
  - `compareByIdentifier` is a sort comparator.
  - `assembleTrailFacts(comments, description, { leaf, planFacts, openFindings, trail, planReviewRun, personFindings, answeredQuestions, runTimes, sizeDecisions })` feeds `formatTrailFactsBlock(facts, { runs: boolean })`.
  - `assembleNodeFacts(issue, children, { planFacts })` feeds `formatNodeFactsBlock(facts, childCount)`.
- `./run-trail.js`: `withoutHarbourSummaries(comments)` gives an array without Harbour's plan summaries, and accepts missing comments.
- `./comment-ingest.js`: `personFindingOfComment(findings, comment)` is truthy when the comment is a person's.
- `./model-pricing.js`: `getDisplayPricing(id)` gives `{prompt, completion}` in USD per 1M tokens, or null; `resolveWorkerModelId(workerId)` gives a priceable id.
- `./openrouter-catalog.js`: `getCachedCatalogModel(id)` gives the cached entry (`name`, `reasoning {mandatory, default_enabled}`, `supported_parameters`) or nothing. It never fetches.
- `./call-budget.js`:
  - `defaultReasoningTokens(prose)` gives the default reasoning allowance.
  - `planCallBudget({ model, maxTokens, reasoning, promptChars })` gives `{ maxTokens, reasoning }`.
  - `planRetryBudget({ model, first, usage, promptChars })` gives the same shape or null; `first` is the first plan.
  - `promptCharsOf(messages)` gives a character count.
  - `REASONING_MIN_TOKENS` and `REASONING_MAX_TOKENS` are the bounds `defaultReasoningTokens` clamps to; they are not needed directly.
- `./model-routing-harnesses.js`: `claudeAliasModel(id)` gives the worker model id a bare Claude Code alias runs, or a falsy value.
- `./recent-runs.js`: `formatRecentRuns(runs)` gives a text block or a falsy value.
- `./code-routes.js`: `CODE_ROUTES` is an ordered array of entries with `route(issue, context)`, giving null or `{ action, why, codeRoute }` or `{ wait: { kind, … }, why, codeRoute }`. The first entry is the live-stage wait.
- `./openrouter-error.js`: `openRouterHttpError(status, bodyText)` and `openRouterTimeoutError()` build the errors to throw.
- `./public-repo.js`: `PUBLIC_REPO_URL`, used as the referer header.

## Rules

### Every request

- Every request body carries `provider` equal to the data policy, and nothing a caller passes can remove or weaken it. There is no setting, exemption or opt-out.
- Headers are `Content-Type: application/json`, `Authorization: Bearer <key>`, `HTTP-Referer: <PUBLIC_REPO_URL>` and `X-Title: Harbour`.
- Every body includes `usage: { include: true }`. Streaming bodies add `stream: true`. `reasoning` is omitted entirely when there is no bound.
- An explicit `apiKey` beats the env key. With neither, throw `OpenRouter API key is not configured.`; `getRecommendation` alone instead says `OpenRouter API key is not configured. Connect your OpenRouter account or set OPENROUTER_API_KEY.`
- The transport is the `setFetchImpl` override if set, else a proxy-aware one if a proxy variable is set, else native fetch.
- The proxy transport buffers whole responses, so when a proxy variable is set, streaming functions make a non-streaming request, even if a transport override is also set.
- If proxy setup fails, warn on the console with `Failed to initialize proxy for OpenRouter:` and the message, then carry on with native fetch.
- The timeout is 120000 ms. For streamed calls it covers the wait for headers, then restarts at the headers and on each body chunk, so it limits silence, not total length. For `getRecommendation` and tool hops it covers the whole request.
- A timeout and a caller's abort both surface as `openRouterTimeoutError()`. A signal already aborted on entry throws that same error before any request is sent.
- A non-2xx response throws `openRouterHttpError` with the status and the body text.
- Malformed SSE chunks, and JSON payloads that are not objects, are skipped silently. SSE comment frames and `[DONE]` are ignored.
- An exception thrown by the caller's `onEvent` is never swallowed: it rejects the call and no `done` follows.

### Recorders

- Recorders are fire-and-forget: neither a throw nor a rejection may affect the call.
- Every completed model response, including each tool hop, sends the call recorder the caller's `callMeta` merged with `model, provider, finishReason, durationMs, maxTokens` and the five usage fields. Captured values win over `callMeta`. Model and provider come from the response, falling back to the requested model and null.
- The recorded `maxTokens` is the planned wire value, except for a tool hop, which records the caller's requested value.
- A retried chat attempt adds `retry: 'length'` to its call metadata.
- Traces come only from the two recommendation functions, never from chat, because they contain ticket content. A trace is `callMeta` plus `metaPrompt, model, featureFlags, providerUi, rawContent, reasoning, prompt, finalPrompt, finishReason, truncated`. `prompt` is always null and `finalPrompt` is the assembled prompt.
- Code-routed traces use `finishReason: 'code-route'`, `rawContent` equal to the reasoning, `truncated: false`, and add `codeRoute`. They make no call record.

### Model facts

- A model counts as reasoning only if its catalog entry has `reasoning.mandatory === true` or `reasoning.default_enabled === true`. Merely being able to reason does not count, because sending a bound would switch thinking on. An unknown model is false.
- `resolveReasoningBudget` floors prose to an integer of at least 1. For a non-reasoning model it returns that with `reasoning` undefined. Otherwise the reasoning allowance is the explicit value (floored, at least 0) or `defaultReasoningTokens(prose)`, and `maxTokens` is the sum of the two.
- `supportsTools` follows the catalog's `supported_parameters` array when there is one. Without one, suggested models count as capable and everything else does not.
- Prices show two decimals. The hint is null unless both prices are numbers.
- `getModelPricingHint` resolves a Claude Code alias to its worker model before pricing.
- The display name is the first of these that applies:
  1. The catalog name, if it differs from the id, without its leading `Provider: ` prefix (up to 40 non-colon characters, a colon, whitespace).
  2. The display name of the model an alias runs.
  3. For ids like `claude-sonnet-5-5`, optionally ending in an 8-digit date, `Claude Sonnet 5.5`. The minor version is one or two digits and optional.
  4. The id after its first slash, or the whole id.
- The free-tier list is deliberately separate from the suggested list and the catalog, because it governs spending on the operator's key. Do not derive one from the other.
- `OPENROUTER_FREE_TIER_MODEL` is trimmed and used only if it is in the free-tier list. Otherwise `DEFAULT_MODEL` is used silently.
- The warning for a set but unlisted value is: `OPENROUTER_FREE_TIER_MODEL="<id>" is not a curated model id — ignoring it. Free-tier requests stay on <DEFAULT_MODEL>. Valid ids: <ids joined with ", ">`.

### Ticket text, shared

- Pass all ticket-authored text (titles, descriptions, state names, labels, project names, comment authors and bodies) through `ticketText`, and return it still tokenised. Identifiers, state types and dates are not wrapped.
- A parent is epic-shaped if its known child count is at least the threshold or its title matches the pattern. A small known count does not override a matching title. No parent means false.
- Lines in a view are joined with a single newline, and absent items produce no line.
- The state line is `**State:** <name or Unknown> (<type or unknown>)`. The issue line is `**Issue:** <identifier> - <title>`.
- Labels are `**Labels:** ` joined with `, `; the project is `**Project:** <name>`.
- The parent line is `**Parent Task:** <identifier> - <title> (<status or Unknown>)`. A parent without a title shows its identifier alone, plus ` (<status>)` when known.
- Related tasks (siblings, cousins, children) are listed as `  - <identifier>: <title> (<status or Unknown>)`, under `**Sibling Tasks:**` for siblings.
- Blockers are split into `**Blocked by (open):** …` and `**Blockers already resolved:** …`, each item `<identifier> — <title> (<status or Unknown>)`, joined with `; `. Canceled counts as resolved. The ` — <title>` part is dropped when there is no title.
- The description line is `**Description:** ` plus the description without its old plan section, omitted if nothing remains.
- The formatters render every sibling and cousin given. They do not apply the caps themselves.
- The attachments block comes last, when not empty.

### Subtask overview

- Terminal children come first on one line: `✓ Done: A-1, A-2`. The rest follow under `○ Remaining:`. Both groups are sorted by `compareByIdentifier`.
- Each remaining line is two spaces, then `→ ` for the focused child or two more spaces, then the identifier, title, ` (in progress)` if the state type is `started`, and ` [N subtasks]` (`[1 subtask]`) if `children.nodes` is non-empty.

### Full view (`formatIssueContext`)

- Order: issue, state, `**Created:** `, `**Updated:** ` (raw dates), description, blockers, labels, project, parent, siblings, cousins, children and comments, attachments.
- When the sibling total exceeds those shown, or `siblingsCut` is true, add: `*<N> siblings not shown. If the plan's approach routes around a contract gap not in this list, fetch the parent epic's full child list via the API before committing to a strategy.*`
- When `siblingsCut` is true, `<N> siblings not shown` becomes `<N>+ siblings not shown (the read stopped at its cap, so more exist than were counted)`.
- A missing or non-numeric total means the number shown.
- Cousins appear only when there is no focused child with children, the parent is epic-shaped and there are cousins. The heading is `**Related work in the parent epic:** (top 20 by relevance; <total> total)`, with `+` after the total when `cousinsCut` is true.
- The cousin overflow note has the same wording as the sibling note, with `cousins` for `siblings` and `full descendant tree` for `full child list`.
- With a focused child and children, show `**Subtasks Overview:**`, the overview, `**Parent Discussion:** <N> comment(s)` with the comments, a blank line, then `**→ SUGGESTED NEXT (defer candidate): <identifier> - <title> (<status or Unknown>)**`. Never include the focused child's own description, labels or comments, because it is read afresh if the recommendation defers to it.
- Otherwise show `**Existing Subtasks:** <N> subtasks` with the list, then `**Discussion History:** <N> comment(s)` with the comments.
- Comments exclude Harbour's plan summaries, are shown in full in the order given, and each starts with a blank line then `**<user>** (<Mon D, YYYY>):` in en-US form, with the body on the next line.

### Selector view (`formatSelectorView`)

- Order: issue, state, labels, project, parent, siblings, blockers, children, description, comments, attachments. It has no dates and no cousins.
- Its sibling overflow note is only `*<N> siblings not shown.*`, with the same cut wording, and no advice to fetch.
- With a focused child, the overview is followed directly by the SUGGESTED NEXT line.
- Comments without a string body are dropped, and the rest are sorted oldest first by date. Harbour summaries are not filtered here.
- Only the newest 3 are shown, under a blank line and `**Comments:** Latest <n> of <total> comments, oldest first (older bodies are not shown; the trail facts read all of them).`
- A person's comment is one matched by `personFindingOfComment` against `context.personFindings`, never judged by author or wording. If the latest one is older than the newest 3, show it before the Comments heading with the label `Latest person's comment` in place of the author. If it is among them, label it `<user or Unknown>, the latest person's comment`.
- Each comment is a blank line, `**<label or user or Unknown>** (<YYYY-MM-DD>):`, then the body. A body over 2000 characters is cut there and followed by `… [<N> more characters]`.

### Selector arguments

- `facts` is the trail block, the node block and the recent runs block, joined by newlines with empty ones dropped.
- Missing `openFindings` or `planFacts` become the "not measured" values with reason `no records read for this selector`, never "none".
- Missing `trail`, `planReviewRun`, `personFindings`, `answeredQuestions` and `sizeDecisions` are passed as null, and missing `runTimes` as an empty array. `leaf` means there are no children.

### Section parser

- Nothing is emitted until `## Reasoning` followed by a newline is seen, and anything before it is discarded. The prompt section starts at a line that is exactly `## Prompt`. Both headers must be recognised when split across chunks.
- While reading reasoning, hold back the last 11 characters (the length of the prompt header with its newlines) until more text or `flush()` arrives.
- `flush()` emits nothing if the reasoning header never came.
- If the held buffer plus a new chunk would exceed the maximum, throw `Buffer overflow: response too large`.

### Recommendations

- Try the code routes first, in order; the first that returns a route wins and no model call is made. An API key is still required. `skipLiveWait: true` skips only the first entry.
- A code route's reasoning is `→ **<action>**`, newline, `**Why now:** <why>`. A wait's is `→ **wait** for <kind>`, newline, `**Why now:** <why>`.
- A wait returns null for prompt, action, defer target and completion tokens, with `liveWait` set to the route's `wait`.
- The routing call sends the routing prompt as a single user message at temperature 0, with a budget planned from 8000 visible tokens. The buffered and streamed calls use the same budget.
- The model only chooses the stage. The prompt is always what `generatePrompt` returns for that stage, and any prompt section in the reply is discarded and never streamed.
- Action `defer` returns with `prompt` null. An action that yields no prompt throws `Invalid response: action "<action>" names no stage`.
- A routing reply cut off by length is returned with `truncated: true`, not thrown.
- `getRecommendation` throws `No response content from OpenRouter` on an empty reply, after recording the call.
- A `phase` event comes before the first delta of each section. The finished prompt goes out as one delta, which consumers depend on. A defer or wait emits no prompt events.
- If no reasoning streamed live because the header was missing or in another form, emit the finally parsed reasoning as one delta before the prompt.
- Behind a proxy, and for code routes, the stream function emits the same events from the finished result.

### Chat completeness

- By default an answer is whole or it fails. Hold tokens until the finish reason is complete, then emit them in order, then `done`. Nothing from a cut-off attempt ever reaches the caller.
- Only a `length` finish is retried, once, with the budget from `planRetryBudget`. If that returns null, or the retry is also incomplete, throw `TruncatedOutputError`. Any other incomplete finish, including a missing reason, throws at once.
- With `allowPartial: true`, forward tokens live, never retry, emit `done` whatever the finish reason, and return `complete` accordingly.
- A provider error object in the response, with no finish reason, is treated as finish reason `error`. Its message (or its JSON) goes into the thrown error.
- The error message is `OpenRouter output cut off: <model> stopped with <reason> (<spent>): <providerError>, after one retry with a larger budget. The partial result was not kept.` It must start with `OpenRouter`. Optional parts are left out when they do not apply.
- `<reason>` is `finish_reason '<x>'` or `no finish_reason (the stream ended early)`.
- `<spent>` joins with `, ` either `<n> of <max or ?> output tokens` or, when the count is unknown, `a cap of <max> output tokens`; then, if non-zero, `<n> of them hidden reasoning`.
- `truncationFailureOf` recognises the error by its `code` and returns 502, `The model's output was cut off, so nothing was kept`, and `{ code: 'OUTPUT_TRUNCATED', message, model, finishReason }`.

### Tool loop

- With no tools or no executor function, behave exactly as `streamChat`.
- Never change the caller's `messages` array.
- Each hop is non-streaming and offers the tools. Its `max_tokens` is planned from the requested budget, and no `reasoning` field is sent even if the plan has one.
- If the first hop returns non-empty text, no tool calls and a complete finish (or any finish with `allowPartial`), that text is the answer: emit one `token` and `done` and make no second call. Resolve with nothing and emit no `usage` event.
- In every other case the final answer is a fresh `streamChat` call without tools, over the accumulated conversation. A later hop's own text answer is discarded.
- With `emitHopUsage`, emit one `usage` event for every hop except that first-hop answer, before any of its tools run. This includes hops whose reply is discarded.
- A hop that finishes with `length` beside tool calls throws `TruncatedOutputError` before any tool runs, unless `allowPartial` is set, because its arguments may be cut.
- With `emitHopText`, a hop's non-blank text beside tool calls is emitted as `hop-text` before the tool events, never as `token`.
- Unparseable tool arguments become `{}`, and the original string is still passed as `rawArguments`.
- A tool that throws does not end the turn. Emit the `error` phase with the message, and give the model `Error: <message>` as the result.
- Tool results and error text are clipped to the tool's own positive integer limit if it has one, else the general limit. The clipped form is the first `max` characters, a newline, then `… [truncated <N> chars]`. The marker is on top of the limit.
- Tools in a hop run one at a time unless there are at least two calls and every one is named in `concurrentTools`. Then all `call` events come first, the tools run together, and results are emitted and appended in the original call order.
- Tool messages carry `role: 'tool'`, `tool_call_id`, `name` and `content`, following the assistant message that asked for them.
- A `maxIterations` that is not a positive integer means the default. On reaching the limit with tools still requested, run that hop's tools, emit the `cap` phase, then stream the final answer.