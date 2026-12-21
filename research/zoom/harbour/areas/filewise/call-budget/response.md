## Surface

This module sizes the token budget of one OpenRouter call from the model's cached catalog entry. Callers state only the visible output they need, and the call layer (`lib/openrouter.js`) asks this module what to put on the wire, both for the first attempt and for a single retry after a cut-off answer. It is an ES module, synchronous throughout. Its only outside read is the in-memory catalog cache, and it writes nothing.

**Import**

- `./openrouter-catalog.js`, name `getCachedCatalogModel`. It is called synchronously with the model id as a string (missing id becomes `''`) and returns the catalog entry, or a nullish value when the cache is cold or the id is not listed. The fields used are:
  - `reasoning`: an object if the model can reason, otherwise absent or null
  - `max_completion_tokens`: number, may be missing
  - `context_length`: number, may be missing

**Exports**

- `REASONING_MIN_TOKENS = 2000`: the floor of the reasoning allowance.
- `REASONING_MAX_TOKENS = 8000`: the ceiling of the reasoning allowance.
- `defaultReasoningTokens(proseTokens: number) → number`: the reasoning allowance for a prose budget, which is the prose budget clamped to the floor and ceiling.
- `promptCharsOf(messages: Array) → number`: total characters of text in a chat message list. It counts string `content`, and the string `text` of each part when `content` is an array.
- `planCallBudget({ model, maxTokens, reasoning?, promptChars = 0 }) → { maxTokens, reasoning, proseTokens, headroom }`: the wire budget for the first attempt.
  - Input `maxTokens` is the visible output needed. Input `reasoning` is the caller's explicit OpenRouter `reasoning` field.
  - Returned `maxTokens` is the cap to send. `reasoning` is the field to send, or `undefined` for none. `proseTokens` is the normalised requested cap. `headroom` is the number of tokens added on top of it.
- `planRetryBudget({ model, first, usage?, promptChars = 0 }) → { maxTokens, reasoning } | null`: the budget for the one retry after a call stopped with `finish_reason: 'length'`, or `null` when no retry can do better.
  - `first` is the first attempt's plan, of which `maxTokens`, `reasoning` and `proseTokens` are used.
  - `usage` is `{ reasoningTokens: number | null }` from the first attempt.

## Rules

**Normalising input**

- A prose budget is rounded down to a whole number and is at least 1. Missing or non-numeric values become 1, in both `defaultReasoningTokens` and `planCallBudget`.
- `promptCharsOf` returns 0 for missing messages and ignores null messages, parts without text and any other content shape.
- Both planners tolerate being called with no argument. `planRetryBudget` returns `null` when `first` is missing.

**Output limit**

- The output limit is the smaller of `max_completion_tokens` and the context left after the prompt. Context left is `context_length` minus the prompt characters divided by 4, with that quotient rounded up.
- A catalog number that is missing, non-finite or not positive does not constrain the limit. With neither number, there is no limit.
- If the estimated prompt already fills or exceeds the context, the context constraint is ignored rather than driving the limit to zero or below. `max_completion_tokens` still applies.

**First attempt**

- An explicit `reasoning` from the caller takes precedence over everything the catalog says about reasoning. Its `maxTokens` is taken to include reasoning already, so nothing is added: it is only lowered to the output limit, `reasoning` is passed through unchanged, and `headroom` is 0. `proseTokens` stays the requested value even when the cap was lowered.
- If the catalog entry has a non-null `reasoning` (an empty object counts), the cap is prose plus `defaultReasoningTokens(prose)`, held to the output limit but never below the requested prose, even when the prose alone exceeds the limit. `headroom` is what was actually added after limiting.
- In that case the returned `reasoning` is `undefined`. This is deliberate: a larger cap costs nothing unless used, whereas sending a `reasoning` field can switch thinking on.
- Do not consult `default_enabled` or similar catalog hints, and do not keep a list of model names. The catalog is unreliable about whether a model reasons when not asked, so the presence of `reasoning` is the only test.
- If the model is not in the cache, or its entry has no `reasoning`, the requested cap is returned with `reasoning: undefined` and `headroom: 0`. It is not lowered to the output limit, even when the catalog gives one.

**Retry**

- If `usage.reasoningTokens` is above 0 and the first plan had no `reasoning`, the retry bounds reasoning explicitly. The allowance is `defaultReasoningTokens(first.proseTokens)`, the field is `reasoning: { max_tokens: allowance }`, and the cap is `first.proseTokens` plus the allowance, held to the output limit.
- That applies whatever the catalog says about the model, including when it is not listed.
- That retry is valid even when its cap is no larger than the first attempt's, because the gain is the bound on reasoning. It returns `null` only when the limited cap is less than or equal to the allowance, which leaves no room for prose.
- In every other case, including when the caller set `reasoning` and reasoning tokens were spent, the retry doubles `first.maxTokens`, held to the output limit, and carries `first.reasoning` through unchanged. It returns `null` if the result is not greater than `first.maxTokens`.