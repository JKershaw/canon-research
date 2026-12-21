# OpenRouter client and next-step recommendations

## Surface

This area is Harbour's only route to OpenRouter. It recommends the next stage for a Linear task and assembles that stage's prompt, runs general and tool-calling chat, and answers questions about models: names, prices, abilities, and the free-tier model. It also formats tickets for prompts.

### Shared shapes

- **issue**: `{identifier, title, description, state: {name, type}, labels: string[], createdAt, updatedAt, blockedBy: [{identifier, title, state}]}`.
- **context** (every field may be absent):
  - Ticket surroundings:
    - `parent`, `parentChildCount`, `project: {name}`
    - `siblings`, `siblingsTotal`, `siblingsCut`
    - `cousins`, `cousinsTotal`, `cousinsCut`
    - `children` (each `{id, identifier, title, state, children: {nodes}}`)
    - `focusedChild: {issue}`
    - `comments: [{user, body, createdAt}]` (`user` is a string), plus whatever attachments the attachment formatter reads
  - Facts read earlier by the caller:
    - `runs` (recent slice)
    - `allRuns` (oldest first, each `{stage, dispatchedAt, at, outcome, pr}`)
    - `trail` (uses `landing: string[]` and `review.blindRead.at`)
    - `planFacts: {measured, hasPlan}`, `openFindings`, `planReviewRun`, `planReviewLoop`
    - `personFindings: [{at, …}]`, `answeredQuestions`, `runTimes`, `sizeDecisions: []`, `asked`
- **usage**: `{promptTokens, completionTokens, totalTokens, cost, reasoningTokens}`, each a finite number or null.
- **recommendation**: `{reasoning, prompt: string|null, recommendedAction: string|null, deferTo: string|null, truncated: boolean, completionTokens: number|null, codeRoute?, liveWait?}`.
- **callMeta**: caller attribution, `{urlKey, feature, issueIdentifier}`.

### Exports: recommendations

- `async getRecommendation(issue, context, options = {})` → recommendation. Picks the next stage by a code route or one buffered model call, then assembles its prompt. Options: `apiKey, model, featureFlags, providerUi, signal, callMeta, skipLiveWait`.
- `async getRecommendationStream(issue, context, options = {}, onEvent)` → the same recommendation, with the same options. Calls `onEvent(type, data)` with `phase {phase}`, `delta {section, content}` and `done {truncated, completionTokens}`. Sections are `reasoning` and `prompt`.
- `composeRoutedRecommendation(parsed, issue, context = {}, featureFlags = {}, providerUi = null)` → `parsed` with `prompt` filled in. Turns a chosen action into that stage's prompt. For a `defer` action it returns the same `parsed` object it was given, not a copy, with nothing added or changed.
- `parseRecommendedAction`, `parseDeferTo`: re-exported unchanged from `./stage-router.js`.
- `buildSelectorArgs(issue, context = {}, featureFlags = {}, providerUi = null)` → `{view, identifier, facts, featureFlags, providerUi}`. The input to `buildRouterPrompt`.
- `class StreamingSectionParser`: splits streamed markdown into sections. `processChunk(text)` and `flush()` each return `[{section, content}]`. Static `MAX_BUFFER_SIZE` = 51200.
- `parseSseData(data)` → object or null. Parses one SSE payload and never throws on malformed text.

### Exports: chat

- `async streamChat(messages, options = {}, onEvent = no-op)` → `{text, finishReason, usage, complete}`. General chat. Options: `apiKey, model, maxTokens = 1000, temperature = 0.3, reasoning, allowPartial = false, signal, callMeta`. Events: `token {token}`, `done {finishReason, usage}`.
- `async streamChatWithTools(messages, options = {}, onEvent)`: a tool-calling loop followed by a final answer. Resolves to `streamChat`'s result, or to undefined when the first hop's answer is used directly.
  - Options are `streamChat`'s except `reasoning`, which is not used, plus:
    - `tools`
    - `executeTool({id, name, arguments, rawArguments})`
    - `toolChoice = 'auto'`
    - `maxIterations`
    - `toolResultMaxChars`
    - `toolResultMaxCharsByTool: {name: max}`
    - `emitHopText = false`
    - `emitHopUsage = false`
    - `concurrentTools: Set<string>`
  - Extra events:
    - `tool {phase: 'call', iteration, id, name, arguments}`
    - `tool {phase: 'result', iteration, id, name, result}`
    - `tool {phase: 'error', iteration, id, name, error}`
    - `tool {phase: 'cap', iteration, maxIterations}`
    - `hop-text {text}`
    - `usage {iteration, usage}`
- `DEFAULT_MAX_TOOL_ITERATIONS` = 4; `TOOL_RESULT_MAX_CHARS` = 4000.
- `truncateToolResult(value, max = 4000)` → string. Clips a tool result.
- `isCompleteFinish(finishReason)` → boolean. True only for `stop` and `tool_calls`.
- `class TruncatedOutputError extends Error`: constructed from `{model, finishReason, completionTokens, reasoningTokens, maxTokens, providerError, retried}`. Has `name` `'TruncatedOutputError'`, `code` `'OUTPUT_TRUNCATED'`, and all those fields except `providerError`.
- `truncationFailureOf(err)` → `[502, message, {code, message, model, finishReason}]`, or null for any other error. The HTTP reply for a cut-off output.

### Exports: ticket formatting

- `formatIssueContext(issue, context)` → string. The full ticket view.
- `formatSelectorView(issue, context)` → string. The shorter view used for choosing a stage.
- `formatSubtaskOverview(children, focusedId)` → string. Done and remaining subtasks.
- `isEpicShapedParent(parent, parentChildCount)` → boolean. True when there are at least `EPIC_CHILD_THRESHOLD` children or the title matches `EPIC_TITLE_PATTERN`; false without a parent.
- `EPIC_CHILD_THRESHOLD` = 4, `COUSIN_CAP` = 20, `SIBLING_CAP` = 5, `SELECTOR_COMMENTS` = 3, `SELECTOR_COMMENT_CAP` = 2000.
- `EPIC_TITLE_PATTERN`: case-insensitive regex matching the whole words phase, migration or epic, or an em-dash (U+2014) anywhere.

### Exports: models, keys and policy

- `OPENROUTER_DATA_POLICY`: frozen `{zdr: true, data_collection: 'deny'}`.
- `DEFAULT_MODEL` = `'openai/gpt-5.4-mini'`.
- `SUGGESTED_MODEL_IDS` (frozen array), `isSuggestedModel(id)` → boolean.
- `suggestedModels()` → `[{id, name, pricing: {prompt, completion}|null}]`, read from the catalog at call time, in list order.
- `FREE_TIER_MODEL_IDS`: array of ids allowed on the operator's shared key.
- `resolveFreeTierModel()` → model id. `getFreeTierModelConfigWarning()` → string or null.
- `getModelDisplayName(modelId)` → string. A falsy id means `DEFAULT_MODEL`.
- `formatModelPricing({pricing})`, `getModelPricingHint(modelId)`, `workerModelPricingHint(workerId)` → string or null. The last prices an id reported by a worker run.
- `supportsTools(modelId)` → boolean. `isToolCapableModel(modelId)` is the same function under another name.
- `isReasoningModel(model)` → boolean. Whether the model thinks by default.
- `resolveReasoningBudget({model, proseTokens, reasoningTokens})` → `{reasoning: {max_tokens}|undefined, maxTokens}`. Splits a budget between hidden reasoning and visible prose.
- `getPaidEnvKey()` → trimmed key or undefined. `hasPaidEnvKey()` → boolean. `isRecommendationEnabled(sessionApiKey = null)` → boolean, true with either a session key or an env key.

### Exports: hooks

A non-function argument clears the hook.

- `setLlmCallRecorder(fn)`: `fn` receives one record per completed model response: callMeta fields plus `{model, provider, finishReason, durationMs, maxTokens, …usage}`.
- `setPromptTraceRecorder(fn)`: `fn` receives one trace per recommendation: callMeta fields plus `{metaPrompt, model, featureFlags, providerUi, rawContent, reasoning, prompt, finalPrompt, finishReason, truncated, codeRoute?}`.
- `setFetchImpl(fn)`: replaces the transport for every request. `fn` is fetch-like, and its streamed `body` is an async iterable of strings or bytes.

### Outside effects

- **Requests:** POST to `OPENROUTER_API_URL`, default `https://openrouter.ai/api/v1/chat/completions`.
- **Environment:**
  - `OPENROUTER_API_URL` (read at load)
  - `OPENROUTER_API_KEY` and `OPENROUTER_FREE_TIER_MODEL` (read per call)
  - the first set of `HTTPS_PROXY`, `HTTP_PROXY`, `https_proxy`, `http_proxy`
- **Package:** `https-proxy-agent`, needed only when a proxy is set.
- It touches no files or collections. Persistence happens only through the recorder hooks.

### Imports from the project

- `./stage-router.js`
  - `buildRouterPrompt(selectorArgs)` → prompt string.
  - `routeStage(rawText, finishReason, completionTokens)` → `{reasoning, action, deferTo, truncated, completionTokens}`.
  - `parseRecommendedAction`, `parseDeferTo`: re-exported.
- `./prompt-templates.js`
  - `deriveDispatchKind(action)` → stage kind.
  - `generatePrompt(kind, issue, context, featureFlags, providerUi)` → `{prompt}`, or falsy when there is no such stage.
- `./prompt-formatters.js`
  - `ticketText(text)`: wraps ticket-authored text as tokens that are decoded later.
  - `formatAttachmentsSection(context)` → block, or `''`.
- `./recommendation-facts.js`
  - `compareByIdentifier`: sort comparator.
  - `assembleTrailFacts(comments, description, {leaf, planFacts, openFindings, trail, planReviewRun, personFindings, answeredQuestions, runTimes, sizeDecisions})`.
  - `formatTrailFactsBlock(facts, {runs: boolean})`.
  - `assembleNodeFacts(issue, children, {planFacts})`.
  - `formatNodeFactsBlock(facts, childCount)`.
  - `reviewLoopStep(issue, planReviewLoop|null)` → `{step, codeRoute, why}` or null.
- `./recent-runs.js`
  - `formatRecentRuns(context.runs)` → block or falsy.
  - `WAITING_ON_A_PERSON`: an outcome value.
  - `IMPLEMENTATION_KIND`: a stage value.
- `./run-live-wait.js`
  - `liveWaitOf(allRuns, {parked})` → `{wait: {kind, …}, why}` or null.
  - `isLiveRun(run)` → boolean.
- `./run-closeout-state.js`: `closeOutDecision({trail, ticketState, openFindings})` → uses `waitsOn`, `routesReview`, `movedPrs: string[]`, `routesRead`.
- `./close-out-findings.js`: `findingsNotRead(reason)` → the "not measured" value for open findings.
- `./records/plan-facts.js`: `planFactsNotMeasured(reason)` → the "not measured" value for plan facts.
- `./records/summary.js`: `isSummaryBody(body)` → whether a comment is a Harbour summary.
- `./comment-ingest.js`: `personFindingOfComment(findings, comment)` → the matching finding, truthy when a person wrote the comment.
- `./legacy-plan-text.js`: `textWithoutPlan(description)` → description without its old plan section.
- `./providers/state-map.js`: `isTerminalState(stateType)` → true for completed or canceled types.
- `./prompts/blind-read-words.js`: `BLIND_READ_KIND`, the stage kind `blind-read`.
- `./periodicals.js`: `isPeriodicalReview(description)` → boolean.
- `./utils/time.js`: `toEpochMs(value)` → number or null.
- `./model-pricing.js`
  - `getDisplayPricing(id)` → `{prompt, completion}` in USD per 1M tokens, or null.
  - `resolveWorkerModelId(workerId)` → a priceable id.
- `./openrouter-catalog.js`: `getCachedCatalogModel(id)` → synchronous cached entry or undefined. Uses `name`, `reasoning {mandatory, default_enabled}`, `supported_parameters`, `max_completion_tokens`, `context_length`.
- `./model-routing-harnesses.js`: `claudeAliasModel(id)` → the Claude id a bare Claude Code alias runs, or falsy.
- `./openrouter-error.js`
  - `openRouterHttpError(status, bodyText)` → the error to throw for a non-2xx reply.
  - `openRouterTimeoutError()` → the error to throw for a timeout or abort.
- `./public-repo.js`: `PUBLIC_REPO_URL`, sent as the referer.

## Rules

### Every request

- Every request body carries `provider: {zdr: true, data_collection: 'deny'}`. No caller, setting or tier can remove or weaken it.
- Every request sends the headers `HTTP-Referer: <PUBLIC_REPO_URL>` and `X-Title: Harbour`, and `usage: {include: true}` in the body.
- A streamed request carries `stream: true` in the body. Every other request (`getRecommendation`, tool hops, and any call buffered because of a proxy) has no `stream` field at all, not `stream: false`.
- An explicit `options.apiKey` wins over the environment key. A blank or whitespace-only `OPENROUTER_API_KEY` counts as unset.
- With no key, `getRecommendation` throws `OpenRouter API key is not configured. Connect your OpenRouter account or set OPENROUTER_API_KEY.` The other three calls throw `OpenRouter API key is not configured.` This applies even when a code route would have needed no model call.
- Streamed calls allow 120 seconds until headers, then 120 seconds of silence between body chunks, with no overall limit. Buffered calls and tool hops have 120 seconds in total.
- A caller's abort, whether before or during the request, surfaces as the same error as a timeout. A signal that is already aborted must cause no transport call.
- When a proxy variable is set, no request streams: the call is buffered and the same events are emitted from the complete reply. This holds even when `setFetchImpl` is in use.
- If proxy setup fails, warn on the console with `Failed to initialize proxy for OpenRouter:` and the error message, then use ordinary fetch.
- A malformed or non-object SSE payload is skipped silently. An exception thrown by the caller's `onEvent` is never swallowed: it rejects the call and no `done` follows.
- Recorder hooks are fire-and-forget. Neither a throw nor a rejection from one may affect the call. Captured fields win over callMeta fields of the same name.
- Records name the model and provider OpenRouter reports, falling back to the requested model and to null.

### Token budgets

- The reasoning allowance for a prose budget is that budget clamped to 2000–8000 tokens.
- The catalog output limit is the smaller of `max_completion_tokens` and `context_length` minus the prompt, estimated at 4 characters per token. A missing or non-positive value sets no limit.
- If the catalog entry has a `reasoning` object and the caller passed no `reasoning` field, `max_tokens` is prose plus allowance, held to the output limit but never below the requested prose. No `reasoning` field is sent, because sending one can switch thinking on.
- If the caller passed a `reasoning` field, `maxTokens` is taken as already covering both. It is only lowered to the output limit, and the field is sent as given.
- If the model is not in the cached catalog, or has no `reasoning` object, the requested cap is sent unchanged, even above the catalog's output limit.
- `isReasoningModel` is true only when the catalog says `reasoning.mandatory` or `reasoning.default_enabled` is exactly true. Merely being able to reason does not count, and an unknown model is false.
- `resolveReasoningBudget` returns the prose budget and an undefined `reasoning` for a non-reasoning model. Otherwise it returns prose plus reasoning, using an explicit `reasoningTokens` (zero allowed) or the allowance.
- Routing calls ask for 8000 visible tokens at temperature 0, sized by the same rules, with the whole routing prompt as a single user message.

### `streamChat`

- By default an answer is whole or it fails. Tokens are held until the model finishes with `stop` or `tool_calls`, then emitted in order, followed by `done`.
- A call that stops at `length` is retried once, and nothing from the failed attempt is emitted. No other finish reason is retried.
- If hidden reasoning was spent and the caller set no `reasoning`, the retry sends `reasoning: {max_tokens: allowance}` and a cap of prose plus allowance within the output limit. It is skipped if that leaves no room for prose.
- Otherwise the retry doubles the first cap within the output limit, keeping any caller `reasoning`. It is skipped if the cap would not grow.
- The retry's call record also carries `retry: 'length'`.
- A call that is still not whole throws `TruncatedOutputError` and emits no `done`. A missing finish reason counts as not whole.
- With `allowPartial: true`, tokens are forwarded live, there is no retry or truncation error, and `done` carries whatever finish reason arrived.
- A provider `error` object inside a reply or stream sets the finish reason to `error` if none was given. Its message (or its JSON) goes into the truncation error.
- The truncation message is `OpenRouter output cut off: <model> stopped with <reason>`, then the optional parts below in order, then `. The partial result was not kept.`
  - `<reason>` is `finish_reason '<x>'`, or `no finish_reason (the stream ended early)`.
  - First optional part, in parentheses and comma-separated: `<n> of <max or ?> output tokens`, or `a cap of <max> output tokens` when the count is unknown; then `<n> of them hidden reasoning` when non-zero.
  - Then `: <provider error>`.
  - Then `, after one retry with a larger budget`.
- `truncationFailureOf` recognises the error by its `code`. Its message is `The model's output was cut off, so nothing was kept`, and the detail object's `message` is the error's own message.

### `streamChatWithTools`

- With no tools or no executor function, it behaves exactly as `streamChat`.
- Tool hops are not streamed. The final answer is a fresh `streamChat` call without tools, so the model must answer from what it has gathered.
- If the first hop requests no tools and returns non-empty text that is whole (or `allowPartial` is set), that text is emitted as one `token` and a `done`, with no second call. Any later tool-free hop's text is discarded and the answer is requested again.
- A hop that requests tools but finished with `length` throws `TruncatedOutputError` before any tool runs, unless `allowPartial` is set.
- After a hop that requests tools, every later request's messages also carry that hop's assistant turn, `{role: 'assistant', content: <its text or null>, tool_calls}`, followed by one message per call in call order, `{role: 'tool', tool_call_id: <call id>, name: <tool name>, content: <clipped result or error text>}`.
- After the last permitted hop's tools have run, emit the `cap` event and go to the final answer. A `maxIterations` that is not a positive integer falls back to 4.
- With `emitHopUsage`, each hop emits one `usage` event before its tools run, including a discarded tool-free hop. A first-hop direct answer emits none, because its usage is on `done`.
- With `emitHopText`, non-blank prose beside tool calls is emitted as `hop-text`, after `usage` and before the tool events. It is never emitted as `token`.
- Tools run one at a time, each emitting its call event and then its outcome. If a hop has more than one call and every tool is in `concurrentTools`, all call events come first, the tools run together, and outcomes are reported in call order.
- A tool that throws is not fatal. The `error` event carries the full message, and the model receives `Error: <message>`, clipped like any result.
- Tool arguments that are not valid JSON become `{}`, and the original string is still passed as `rawArguments`.
- A positive integer in `toolResultMaxCharsByTool` overrides the general limit for that tool only.
- A clipped result is the first `max` characters followed by a newline and `… [truncated <n> chars]`; the marker is not counted in the limit. Non-string results are JSON-encoded first, and null or undefined becomes `""`.
- The caller's `messages` array is never changed.
- A tool hop's call record shows the requested `maxTokens`, not the enlarged figure sent.

### Recommendations

- Check order is key, then aborted signal, then code routes, then the model call. A code route makes no model call and writes no call record, but does write a prompt trace.
- An action of `defer` returns with `prompt: null`. Any other action's prompt is exactly what `generatePrompt` gives for that stage. An action naming no stage throws `Invalid response: action "<action>" names no stage`.
- A buffered routing reply with no content throws `No response content from OpenRouter`, after the call has been recorded.
- The model never supplies the prompt. A `## Prompt` section in its reply is dropped, and the trace's `prompt` is always null, with the assembled one in `finalPrompt`.
- Stream events are phase `reasoning`, reasoning deltas, phase `prompt`, the whole prompt as one delta, then `done`. When there is no prompt, the prompt phase and delta are omitted. Failures reject the promise; no `error` event is sent.
- If no reasoning streamed live because the reply lacked the expected header, the parsed reasoning is sent as one delta before the prompt.
- `StreamingSectionParser` discards everything until `## Reasoning` followed by a newline, and switches to `prompt` at a line that is exactly `## Prompt`. Headers may be split across chunks. If the first header never appears, `flush` returns nothing.
- The parser throws `Buffer overflow: response too large` when its unemitted text plus the new chunk exceeds 51200 characters.

### Code routes

- Routes are tried in this order and the first that applies decides: live wait, plan-review bound, re-review, blind read, look-first. `skipLiveWait: true` drops only the live wait.
- A route's reasoning is `→ **<action>**`, a newline, then `**Why now:** <why>`. The result has `truncated: false`, null `deferTo` and `completionTokens`, and the `codeRoute` value.
- A route's trace has `finishReason: 'code-route'`, the `codeRoute`, the full routing prompt as `metaPrompt`, and the reasoning also as `rawContent`.
- **Live wait** applies when `liveWaitOf` returns a wait. `parked` is true only when a trail was read and `closeOutDecision` (called without a ticket state) waits on `blind-read`. The result has null `prompt` and `recommendedAction`, `codeRoute: 'live-wait'`, `liveWait` set to the wait object, and reasoning starting `→ **wait** for <wait.kind>`.
- **Plan-review bound** uses `reviewLoopStep`'s step, `codeRoute` and why as given.
- **Re-review** applies when a trail was read and the decision's `routesReview` is true. It sends `review` with `codeRoute` `re-review`. Its why is: `the latest code review approved this landing, but <movedPrs joined by ", "> moved since it judged the head: a push the review never saw (close-out's own commits included). Close-out merges only at the head the reviewer approved, so code sends review to judge the new head first.`
- **Blind read** applies when a trail was read and the decision's `routesRead` is true. It sends `blind-read` with the same `codeRoute`. Its why is: `the latest code review approved, and no blind read on record names <landing joined by ", ">; close-out merges only after one does, so code sends the read first.`
- The blind read becomes action and `codeRoute` `blocked` once 2 non-live `blind-read` runs, whatever their outcome, were dispatched after the last blind read on record (or ever, if none). A re-review does not restart this count. If `allRuns` is unknown, the read is still sent.
- The blocked why is: `blind reads ended without a verdict: 2 blind-read runs ended since the last blind read on record (or the ticket's first run), and no read naming <landing joined by ", "> is on record. A person decides whether to send another or close out without one.`
- **Look-first** sends `survey-task`, then `survey-place`, then `scoping`, with `codeRoute` `look-first`. It picks the first step with no run of that stage in `allRuns`. Any run counts as an attempt, whatever its outcome, so no step is sent twice. When all are attempted, the model decides. A Periodical review has `scoping` only.
- Look-first applies only if all of these hold:
  - `allRuns` is an array.
  - `asked` is present.
  - The ticket has no children and is not terminal.
  - `sizeDecisions` is an array and is empty.
  - Plan facts are measured and show no plan.
  - `personFindings` is an array.
  - No implementation run carries a `pr`.
  - There is no open blocker.
  - The newest run is not waiting on a person.
  - No person's comment holds the route (next rule).
- A person's finding written after the ticket's first dispatched run holds look-first until some run is dispatched after that finding. A run that merely ends later does not release it. Findings before the first run, or with no runs at all, never hold it.
- Dispatch time in these rules is `dispatchedAt`, else `at`.
- The look-first why is: `the look-first sequence: <lead>no size of the move is decided<done>, so <step> is next; code sends each step once, whatever an earlier step said.`
  - `<lead>` is empty, or for a Periodical review `a Periodical review lands no code, so survey-task and survey-place are skipped; `.
  - `<done>` is empty, ` and survey-task has been attempted`, or ` and survey-task and survey-place have been attempted`.

### Selector input

- `facts` is the trail block, the node block and the recent-runs block, in that order, omitting empty ones and joined by newlines.
- Missing `openFindings` or `planFacts` are passed as not measured, with the reason `no records read for this selector`, never as "none". Other missing record facts are passed as null, except `runTimes`, which is an empty list.

### Ticket views

- All ticket-authored text (titles, bodies, names of people, states, labels and projects) goes through `ticketText`. Both views return it still tokenised, and callers decode it.
- `formatIssueContext` emits these lines in this order, each only when it has data (Issue and State always appear):
  1. `**Issue:** <id> - <title>`
  2. `**State:** <name or Unknown> (<type or unknown>)`
  3. `**Created:** <raw value>`
  4. `**Updated:** <raw value>`
  5. `**Description:** <description without its old plan section>`
  6. Blockers
  7. `**Labels:** <comma-separated>`
  8. `**Project:** <name>`
  9. `**Parent Task:** …`
  10. Siblings
  11. Cousins
  12. Subtasks
  13. Comments
  14. Attachments
- `formatSelectorView` uses the order Issue, State, Labels, Project, Parent, Siblings, Blockers, Subtasks, Description, Comments, Attachments. It omits dates and cousins.
- Blockers are split into `**Blocked by (open):** ` and `**Blockers already resolved:** `, with canceled ones counted as resolved. Items are `<id> — <title> (<state or Unknown>)` joined by `; `, without the dash and title when there is no title.
- The parent reads `<id> - <title> (<state or Unknown>)`. With no title it is `<id> (<state>)`, or just `<id>`.
- Siblings are headed `**Sibling Tasks:**`, cousins as below, and leaf subtasks `**Existing Subtasks:** <n> subtasks`. Items in all three are `  - <id>: <title> (<state or Unknown>)`.
- The views print every sibling and cousin they are given. `SIBLING_CAP` and `COUSIN_CAP` are for the callers that gather them.
- When the sibling total exceeds those shown, `formatIssueContext` adds `*<n> siblings not shown. If the plan's approach routes around a contract gap not in this list, fetch the parent epic's full child list via the API before committing to a strategy.*` The selector view adds only `*<n> siblings not shown.*`
- When `siblingsCut` is true that note always appears, with `<n>+ siblings not shown (the read stopped at its cap, so more exist than were counted)` in place of `<n> siblings not shown`. `cousinsCut` works the same way for cousins.
- Cousins appear only when the parent is epic-shaped and there is no focused child with children. The heading is `**Related work in the parent epic:** (top 20 by relevance; <total> total)`, with `+` after the total when cut. The note is the sibling one with `cousins` for `siblings` and `full descendant tree` for `full child list`.
- With a focused child and children, both views show `**Subtasks Overview:**`, the overview, and `**→ SUGGESTED NEXT (defer candidate): <id> - <title> (<state or Unknown>)**`. The focused child's own description and comments are deliberately left out. In `formatIssueContext` the suggestion comes after the comments, preceded by a blank line.
- The overview is `✓ Done: <ids, comma-separated>`, then `○ Remaining:`, each group sorted by identifier and omitted when empty. A remaining line is four spaces (or two spaces and `→ ` for the focused child), then `<id> <title>`, then ` (in progress)` if its state type is `started`, then ` [<n> subtask(s)]` when it has any, written `1 subtask` or `2 subtasks`.
- `formatIssueContext` leaves out Harbour summary comments, from the count too, and prints the rest in full in the order given. The heading is `**Discussion History:** <n> comment(s)`, or `**Parent Discussion:** <n> comment(s)` with a focused child. Each comment is a blank line, `**<user>** (<Mon D, YYYY>):`, then the body.
- The selector view does not filter summaries. It sorts comments by date and shows the newest 3 under a blank line and `**Comments:** Latest <x> of <y> comments, oldest first (older bodies are not shown; the trail facts read all of them).`
- A selector comment is a blank line, `**<user or Unknown>** (<YYYY-MM-DD>):`, then the body cut at 2000 characters with `… [<n> more characters]` appended when longer.
- The latest comment matching a person's finding is always shown in the selector view. If it is older than the newest 3, it comes before the Comments heading with `Latest person's comment` in place of the author. If it is among them, its label is `<user or Unknown>, the latest person's comment`.

### Models

- `SUGGESTED_MODEL_IDS`, in order:
  - `openai/gpt-5.4-mini`
  - `openai/gpt-6.1-sol`
  - `anthropic/claude-haiku-5.5`
  - `anthropic/claude-sonnet-4.6`
  - `anthropic/claude-opus-4.8`
  - `openai/gpt-5.5`
  - `openai/gpt-5.5-pro`
  - `anthropic/claude-sonnet-5`
  - `anthropic/claude-opus-5`
  - `anthropic/claude-fable-5`
  - `anthropic/claude-haiku-4.5`
  - `openai/gpt-5.6-sol`
- `FREE_TIER_MODEL_IDS` is the same list in the same order without `openai/gpt-6.1-sol` and `anthropic/claude-haiku-5.5`. It is a separate, hand-kept list and must not be derived from the suggested list or the catalog, because it decides what may be spent on the operator's key.
- `resolveFreeTierModel` returns the trimmed `OPENROUTER_FREE_TIER_MODEL` only if it is on the free-tier list, and otherwise silently returns `DEFAULT_MODEL`.
- For a set but unlisted value the warning is `OPENROUTER_FREE_TIER_MODEL="<id>" is not a curated model id — ignoring it. Free-tier requests stay on openai/gpt-5.4-mini. Valid ids: <ids joined by ", ">`. Otherwise it is null.
- Display names are resolved in this order:
  1. The catalog name, unless it equals the id, without a leading `Provider: ` prefix of up to 40 characters.
  2. For a bare Claude Code alias, the name of the model it runs.
  3. For ids like `claude-sonnet-5-5`, with an optional 8-digit date suffix, `Claude Sonnet 5.5`.
  4. The id after its first `/`.
- Prices read `$0.75 in / $4.50 out per 1M tokens`, always with two decimals, and are null unless both prices are numbers. A bare Claude Code alias is priced as the model it runs.
- `supportsTools` follows the catalog's `supported_parameters` when that array exists. Without it, suggested models count as capable and all others do not.

## Causes

- missing: `getRecommendation` and the proxy branch of `streamChat` both sent a `stream` field on a buffered request. The definition said these calls are not streamed, but not that the field must be left out of the body entirely.
- missing: `composeRoutedRecommendation` returned a copy on `defer`. The definition gave only `prompt: null` for that case and did not say the same object comes back untouched.
- missing: the per-tool budget failure most likely comes from tool messages being looked up by tool name in the follow-up request and not found. The definition never gave the shape of the assistant and tool messages added to the conversation, including the `name` on each tool message. The failure text does not show the lookup itself, so this cause is inferred from the source.