## Surface

This module filters Harbour's own summary comments out of a ticket's comment list, because they repeat a plan the records already hold and are noise to briefs, prompts and the selector. It is pure: no I/O, clock, store or environment access. It is an ES module with named exports only.

A **comment** is either a plain string (the comment text itself) or an object whose text is in a string `body` property.

**Exports**

- `isHarbourSummary(comment)` returns the result of `isSummaryBody` for the comment's text, true when the comment is a Harbour summary. It accepts a string or a comment object.
- `withoutHarbourSummaries(comments)` takes an array of comments (strings, objects or a mix) and returns a new array without the Harbour summaries.

**Imports**

- `isSummaryBody` from `./records/summary.js`. It is called with one argument, the comment's text as a string, and says whether that text is a Harbour summary. It is the sole authority on what counts as a summary.

## Rules

- A comment with no usable text (null, undefined, another type, or an object whose `body` is missing or not a string) is treated as having the empty string as its text. It never throws.
- `withoutHarbourSummaries` returns an empty array when given anything that is not an array, including null and undefined.
- Kept comments are the original elements, unchanged and in their original order. Malformed or empty entries are not dropped for being malformed; only those recognised as summaries are removed.
- Do not define or duplicate any summary marker or pattern here. Recognition belongs entirely to `isSummaryBody`.
- Being a summary is only a noise filter. It must not be used or documented as evidence of who wrote a comment, and the comment's author is not consulted.
- This module does not read verdicts, changes, landings, reviews, blind reads or authorship from comments. Those come from records and findings elsewhere, and their absence here is intended.