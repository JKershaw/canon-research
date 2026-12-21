```js
/**
 * Masks secrets in plain text.
 *
 * This is the single place that turns secret-scanner hits into `[redacted]`.
 * The HTML masking path uses `secretRangesIn` and `spliceMask`; feedback intake
 * and readers of stored text use `maskSecretsInText`.
 *
 * Everything here is synchronous and pure. Secret values are never logged,
 * thrown or returned: callers only get offsets, rule ids and masked text.
 */

import { findSecretMatches } from './secret-scan.js';
import { unescapeMarkdownWithMap } from './utils/markdown-escapes.js';

/** The text that replaces each masked range. */
export const MASK = '[redacted]';

/**
 * Lists every secret hit in `text`.
 *
 * The text is scanned as written and again with its markdown backslash escapes
 * removed, because an escape inside a token (`ghp\_abc…`) hides it from the
 * scanner while the rendered text still shows the secret. Neither scan replaces
 * the other: unescaping can also break a match that relies on a literal
 * backslash. Hits from the second scan are mapped back to offsets in `text`,
 * and cover the backslashes of any escapes they include.
 *
 * Hits come in rule order, those from the text as written first. Ranges may
 * overlap, but the same range is listed only once per rule.
 *
 * @param {string} text
 * @returns {Array<{ start: number, end: number, ruleId: string }>} Half-open
 *   `[start, end)` offsets into `text`.
 */
export function secretRangesIn(text) {
  const ranges = [];
  const seen = new Set();

  const add = (start, end, ruleId) => {
    const key = `${start}:${end}:${ruleId}`;
    if (seen.has(key)) return;
    seen.add(key);
    ranges.push({ start, end, ruleId });
  };

  for (const { index, length, ruleId } of findSecretMatches(text)) {
    if (length > 0) add(index, index + length, ruleId);
  }

  // Without a backslash there are no escapes, so a second scan finds nothing new.
  if (!text.includes('\\')) return ranges;

  const unescaped = unescapeMarkdownWithMap(text);
  if (unescaped.text === text) return ranges;

  for (const { index, length, ruleId } of findSecretMatches(unescaped.text)) {
    if (length > 0) {
      // `ends` is looked up at the last matched character, not the one after
      // it, so an escape that follows the secret is left alone.
      add(unescaped.starts[index], unescaped.ends[index + length - 1], ruleId);
    }
  }

  return ranges;
}

/**
 * Sorts ranges and joins those that overlap or touch. Offsets are clamped to
 * the source length, and empty ranges are dropped. The input is not modified.
 *
 * @param {Array<[number, number]>} ranges
 * @param {number} sourceLength
 * @returns {Array<[number, number]>}
 */
function mergeRanges(ranges, sourceLength) {
  const sorted = ranges
    .map(([start, end]) => [Math.max(0, start), Math.min(sourceLength, end)])
    .filter(([start, end]) => start < end)
    .sort((a, b) => a[0] - b[0]);

  const merged = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) {
      last[1] = Math.max(last[1], range[1]);
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/**
 * Returns `src` with each merged range replaced by one `MASK`.
 *
 * Ranges may be given in any order. Those that overlap or touch are merged
 * first, so no fragment of a secret survives between two partial hits.
 *
 * @param {string} src
 * @param {Array<[number, number]>} ranges Half-open `[start, end)` offsets into `src`.
 * @returns {string}
 */
export function spliceMask(src, ranges) {
  let out = '';
  let cursor = 0;
  for (const [start, end] of mergeRanges(ranges, src.length)) {
    out += src.slice(cursor, start) + MASK;
    cursor = end;
  }
  return out + src.slice(cursor);
}

/**
 * Masks every secret in `text`.
 *
 * @param {string} text
 * @returns {{ text: string, hits: string[] }} The masked text, and the id of
 *   each rule that matched, listed once each in the order first found. `hits`
 *   is empty when nothing was masked.
 */
export function maskSecretsInText(text) {
  const ranges = secretRangesIn(text);
  return {
    text: spliceMask(text, ranges.map(({ start, end }) => [start, end])),
    hits: [...new Set(ranges.map(({ ruleId }) => ruleId))],
  };
}
```

I haven't run this against the project. Where the definition was open, I chose the following:

- **Two scans:** `secretRangesIn` scans both the raw text and the unescaped text, so a token like `ghp\_abc…` is caught and masked along with its backslashes.
- **Overlapping hits:** `secretRangesIn` can return overlapping ranges, for example when two rules match the same token. It only removes exact duplicates, and `spliceMask` does the merging.
- **Touching ranges:** ranges that touch are merged as well as those that overlap, so two back-to-back secrets become one `[redacted]`.
- **Unique rule ids:** `hits` lists each rule id once, however many times it matched. If a caller needs counts per rule, it can get them from `secretRangesIn`, though a secret containing escapes may be counted once per scan.