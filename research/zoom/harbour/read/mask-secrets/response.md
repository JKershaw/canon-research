## Surface

This module masks secrets in plain text by replacing every hit from the project's secret scanner with `[redacted]`. It is the single place that does this, shared by the HTML masking path (which uses `secretRangesIn` and `spliceMask`) and by feedback intake and readers of stored text (which use `maskSecretsInText`).

It is an ES module with named exports only. All functions are synchronous and pure. It reads and writes nothing outside itself: no files, environment variables, collections, requests or logs.

**Exports**

- `MASK`: the string `[redacted]`.
- `secretRangesIn(text: string) → Array<{ start: number, end: number, ruleId: string }>`: lists every secret hit in `text` as half-open `[start, end)` offsets into `text`, with the id of the rule that matched.
- `spliceMask(src: string, ranges: Array<[number, number]>) → string`: returns `src` with each merged `[start, end)` range replaced by one `MASK`.
- `maskSecretsInText(text: string) → { text: string, hits: string[] }`: masks every secret in `text` and reports the ids of the rules that matched.

**Imports**

- `findSecretMatches` from `./secret-scan.js`. Called with a text, it returns an iterable of matches in rule order. The fields used are `index` (start offset), `length` and `ruleId`.
- `unescapeMarkdownWithMap` from `./utils/markdown-escapes.js`. Called with a text, it returns `{ text, starts, ends }`. `text` is the input with its markdown backslash escapes removed. For the character at position `i` of that unescaped text, `starts[i]` and `ends[i]` are the start and exclusive end offsets of the span it came from in the original text.

## Rules

**Finding ranges (`secretRangesIn`)**

- Scan the text twice: once as given, and once with its markdown backslash escapes removed. The second scan catches secrets that become whole when rendered, such as `ghp\_…` from Jira, which escapes every `_`.
- Report hits from the unescaped scan as offsets into the original text, running from the `starts` value of the hit's first character to the `ends` value of its last character. Backslashes inside the secret therefore fall inside the range.
- List all raw-scan hits first, in the order the scanner gave them, then the additional hits from the unescaped scan in their scanner order. Do not sort by position.
- Drop zero-length matches in both scans.
- Leave out an unescaped-scan hit whose start, end and rule id all equal those of a range already listed. The same span under a different rule id is kept.
- Do not merge overlapping ranges here; return them separately.
- When the text has no backslash, or unescaping leaves it unchanged, return exactly the raw scan's hits without a second scan.
- A `\_` inside a code span is treated like any other escape, even though a renderer would keep the backslash. Over-masking is the intended safe direction.
- A non-string argument is still passed to `findSecretMatches`, and only the unescaped scan is skipped.

**Splicing (`spliceMask`)**

- Ranges may arrive in any order and may overlap or touch. Overlapping ranges, and ranges where one ends exactly where the next starts, collapse into a single `[redacted]`.
- Ranges separated by even one character each get their own `[redacted]`.
- An empty range list returns `src` itself.
- Do not mutate the caller's `ranges` array or the pairs in it.

**Masking text (`maskSecretsInText`)**

- A non-string or empty input is returned as is in `text`, with `hits` as `[]`. It does not throw and does not convert the value to a string.
- When nothing matches, `text` is the input unchanged, byte for byte, with any backslash escapes still in place, and `hits` is `[]`.
- When something matches, only the masked ranges change. Backslash escapes elsewhere in the text stay as they were.
- `hits` holds each rule id once, in the order first found by `secretRangesIn`. It never contains matched text or offsets.