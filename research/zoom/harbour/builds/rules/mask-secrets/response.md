```js
// lib/mask-secrets.js
//
// The single place that masks secrets in plain text. Every hit from the
// project's secret scanner is replaced with MASK. The HTML masking path uses
// secretRangesIn and spliceMask; feedback intake and readers of stored text use
// maskSecretsInText.
//
// Everything here is synchronous and pure.

import { findSecretMatches } from './secret-scan.js';
import { unescapeMarkdownWithMap } from './utils/markdown-escapes.js';

export const MASK = '[redacted]';

const rangeKey = ({ start, end, ruleId }) => `${start}:${end}:${ruleId}`;

/**
 * List every secret hit in `text` as half-open [start, end) offsets.
 *
 * The text is scanned as given, then again with its markdown backslash escapes
 * removed, which catches secrets that only become whole when rendered (Jira
 * escapes every `_`, giving `ghp\_…`). Hits from the second scan are reported
 * as offsets into the original text, so they cover the backslashes too.
 *
 * Escapes inside code spans are removed like any other, although a renderer
 * would keep them: over-masking is the safe direction.
 *
 * Ranges are in scan order, not sorted by position, and may overlap.
 *
 * @param {string} text
 * @returns {Array<{ start: number, end: number, ruleId: string }>}
 */
export function secretRangesIn(text) {
  const ranges = [];
  for (const { index, length, ruleId } of findSecretMatches(text)) {
    if (length > 0) ranges.push({ start: index, end: index + length, ruleId });
  }

  if (typeof text !== 'string' || !text.includes('\\')) return ranges;

  const { text: unescaped, starts, ends } = unescapeMarkdownWithMap(text);
  if (unescaped === text) return ranges;

  const seen = new Set(ranges.map(rangeKey));
  for (const { index, length, ruleId } of findSecretMatches(unescaped)) {
    if (!(length > 0)) continue;
    const range = { start: starts[index], end: ends[index + length - 1], ruleId };
    const key = rangeKey(range);
    if (seen.has(key)) continue;
    seen.add(key);
    ranges.push(range);
  }
  return ranges;
}

/**
 * Replace each merged [start, end) range of `src` with one MASK. Ranges may
 * arrive in any order; those that overlap or touch collapse into one. Empty
 * ranges cover no text and are ignored. The caller's array is not mutated.
 *
 * @param {string} src
 * @param {Array<[number, number]>} ranges
 * @returns {string}
 */
export function spliceMask(src, ranges) {
  // filter() copies the array, so sorting leaves the caller's order alone.
  const sorted = ranges
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  if (sorted.length === 0) return src;

  let out = '';
  let cursor = 0; // end of the text already copied or masked
  let [start, end] = sorted[0];
  for (const [nextStart, nextEnd] of sorted) {
    if (nextStart <= end) {
      end = Math.max(end, nextEnd);
      continue;
    }
    out += src.slice(cursor, start) + MASK;
    cursor = end;
    start = nextStart;
    end = nextEnd;
  }
  return out + src.slice(cursor, start) + MASK + src.slice(end);
}

/**
 * Mask every secret in `text`. `hits` holds the id of each rule that matched,
 * once, in the order first found; it never contains matched text or offsets.
 * Non-string and empty input is returned as is.
 *
 * @param {string} text
 * @returns {{ text: string, hits: string[] }}
 */
export function maskSecretsInText(text) {
  if (typeof text !== 'string' || text === '') return { text, hits: [] };

  const ranges = secretRangesIn(text);
  if (ranges.length === 0) return { text, hits: [] };

  return {
    text: spliceMask(text, ranges.map(({ start, end }) => [start, end])),
    hits: [...new Set(ranges.map(({ ruleId }) => ruleId))],
  };
}
```

I haven't run this. The definition left one case open: what `spliceMask` does with an empty range such as `[5, 5]`. I made it ignore those, so it never inserts a `[redacted]` where no text was covered.