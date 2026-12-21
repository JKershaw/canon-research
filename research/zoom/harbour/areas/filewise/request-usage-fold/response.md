## Surface

This module folds one lineage's request records (each record is one model request) into a single usage and cost result. It is the sibling of the snapshot fold `foldLineageUsage` in `lib/row-usage.js` and returns the same shape, so the cost read (`lib/cost-read.js`) can treat either result alike. It is an ES module licensed AGPL-3.0-or-later (SPDX header).

### Export

**`foldRequestUsage(records)`** adds up a lineage's request records and returns its tokens, cost, completeness, labels and per-model breakdown.

`records` is an array with one entry per `requestId`, as returned by the loader `listForAnchors`. The fields are:

- `requestId`
- `at` and `updatedAt`, which are instants
- `itemId`, the row that posted the record
- `harness`, `model` and `effort`
- the five token counts, which this module passes through to `sumTokens` and never names itself
- optional native `costUsd`

It returns:

| Field | Type | Meaning |
|---|---|---|
| `source` | `'records'` | Always this string |
| `completeness` | `'no-usage' \| 'unpriced' \| 'complete'` | Whether the figure can be given |
| `tokens` | object or `null` | `sumTokens` over all records |
| `costUsd` | number or `null` | Total cost |
| `unpricedModels` | `string[]` | Models with at least one unpriced request |
| `lastIndex` | `null` | Always null |
| `lastItemId` | string or `null` | `itemId` of the latest record |
| `last` | `{harness, model, effort}` or `null` | The lineage's labels, each a string or null |
| `byModel` | array | `{model, requests, tokens, pricedRequests, pricedUsd, costUsd}` per model |
| `missingRowsCanChangeFigure` | `false` | Always false |

In each `byModel` entry:

- `model` is a string or null.
- `requests` and `pricedRequests` are counts.
- `tokens` is `sumTokens` over that model's own records.
- `pricedUsd` is the sum of the model's priced requests.
- `costUsd` is a number or null.

### Imports

- `./model-pricing.js`: `priceRequest(record)` is called once per record with the whole record. It returns the cost in USD as a number, or a non-number when the record cannot be priced. It handles tiering by the request's own prompt size and prefers a native `costUsd`.
- `./row-usage.js`: `sumTokens(records)` is called with an array of records and returns the summed token object, which is used as is.
- `./utils/time.js`: `toEpochMs(value)` converts an instant to epoch milliseconds, and returns null or undefined when the value is missing or unusable.

### Outside effects

None. The module is pure and uses no store, clock, network, files or environment variables.

## Rules

**Input**

- Anything that is not an array is treated as an empty list, and entries that are null or not objects are ignored. Neither throws.
- With no usable records, the result is `source: 'records'`, `completeness: 'no-usage'`, `tokens: null`, `costUsd: null`, `unpricedModels: []`, `lastIndex: null`, `lastItemId: null`, `last: null`, `byModel: []`, `missingRowsCanChangeFigure: false`.

**Time order**

- "Latest" is decided by `at`, then `updatedAt`, then `requestId` compared as strings with locale comparison. It never depends on input order, because the loader sorts records differently.
- A missing or unusable `at` or `updatedAt` sorts as oldest. Two records that both lack one tie on it and fall through to the next key. A missing `requestId` compares as an empty string.

**Pricing and completeness**

- A record is priced only when `priceRequest` returns a number, so a price of 0 counts as priced.
- `completeness` is `unpriced` if any record is unpriced, otherwise `complete`. There is no `unreadable` or `incomplete` outcome.
- When `completeness` is `unpriced`, the top-level `costUsd` is null, never a partial sum. `tokens` still covers every record, priced or not.
- Costs are not rounded.
- `unpricedModels` has no duplicates and is ordered by each model's earliest unpriced request. A record with a missing or empty model is listed as `'unknown'`.

**Per-model breakdown**

- A missing model is grouped under `model: null` in `byModel`, not `'unknown'`.
- `byModel` is ordered by `pricedUsd`, largest first. Ties go to the model whose latest request is more recent.
- A model's `costUsd` is null if any of its requests is unpriced. Its `pricedUsd` still reports the priced part, and is 0 when none are priced.
- `byModel` entries carry only the six listed fields.

**Labels**

- `last.model` is the first model in `byModel` order that has at least one priced request, not the latest record's model. This holds even when the lineage as a whole is `unpriced`.
- If that model is the null group, `last.model` is null and does not fall back to the latest record.
- Only when no record at all is priced is `last.model` the latest record's model, or null if it has none.
- `last.harness` and `last.effort` always come from the latest record, or are null if missing there, even when `last.model` comes from a different record.
- `lastItemId` is the latest record's `itemId` converted to a string, or null if that record has none. Earlier records are not searched for one.

**Deliberate decisions**

- `lastIndex` is null even when there are records, because records are not rows. The caller places the figure on a row using `lastItemId`.
- `missingRowsCanChangeFigure` is always false, because records are fetched by anchor and do not depend on which rows the caller read.
- This module never looks at snapshots or chooses between the two folds. That decision belongs to the cost read.
- Keep this fold out of `lib/row-usage.js`. `lib/model-pricing.js` imports from that file, so pricing there would create an import cycle.