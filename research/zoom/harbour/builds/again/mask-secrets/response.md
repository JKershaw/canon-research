```js
// lib/mask-secrets.js
//
// Masks secrets in plain text: every hit from the project's secret scanner is
// replaced with `[redacted]`. This is the only place that does so. The HTML
// masking path uses `secretRangesIn` and `spliceMask`; feedback intake and
// readers of stored text use `maskSecretsInText`.
//
// Everything here is synchronous and pure.

import { findSecretMatches } from './secret-scan.js';
import { unescapeMarkdownWithMap } from './utils/markdown-escapes.js';

/** The text that replaces each masked range. */
export const MASK = '[redacted]';

const rangeKey = ({ start, end, ruleId }) => `${start}:${end}:${ruleId}`;

/**
 * Lists every secret hit in `text` as half-open `[start, end)` offsets.
 *
 * The text is scanned as given and again with its markdown backslash escapes
 * removed, which catches secrets that only become whole when rendered (Jira
 * escapes every `_`, giving `ghp\_…`). Hits from the second scan are reported
 * as offsets into the original text, so they cover the backslashes inside them.
 *
 * Escapes inside code spans are removed too, although a renderer would keep
 * them: masking too much is the safe direction.
 *
 * Raw-scan hits come first, then the extra unescaped-scan hits, each in scanner
 * order. Ranges may overlap; `spliceMask` merges them.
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

  const unescaped = unescapeMarkdownWithMap(text);
  if (unescaped.text === text) return ranges;

  const seen = new Set(ranges.map(rangeKey));

  for (const { index, length, ruleId } of findSecretMatches(unescaped.text)) {
    if (!(length > 0)) continue;

    const range = {
      start: unescaped.starts[index],
      end: unescaped.ends[index + length - 1],
      ruleId,
    };
    const key = rangeKey(range);
    if (seen.has(key)) continue;

    seen.add(key);
    ranges.push(range);
  }

  return ranges;
}

/**
 * Returns `src` with each merged `[start, end)` range replaced by one `MASK`.
 *
 * Ranges may arrive in any order. Those that overlap or touch collapse into a
 * single mask. The caller's array and its pairs are not modified.
 *
 * @param {string} src
 * @param {Array<[number, number]>} ranges
 * @returns {string}
 */
export function spliceMask(src, ranges) {
  if (ranges.length === 0) return src;

  const merged = [];
  for (const [start, end] of ranges.toSorted((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      merged.push({ start, end });
    }
  }

  let out = '';
  let cursor = 0;
  for (const { start, end } of merged) {
    out += src.slice(cursor, start) + MASK;
    cursor = end;
  }
  return out + src.slice(cursor);
}

/**
 * Masks every secret in `text` and reports which rules matched.
 *
 * Text outside the masked ranges is unchanged, including its backslash escapes.
 * `hits` holds each rule id once, in the order first found, and never contains
 * matched text or offsets. Non-string and empty inputs are returned as is.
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

I haven't run this or tested it against the real `secret-scan.js` and `markdown-escapes.js`.

The definition doesn't say what `spliceMask` should do with a zero-length range such as `[3, 3]`. This version inserts a `[redacted]` at that point, unless the range touches or overlaps another one. `secretRangesIn` never produces such ranges, so it only matters if another caller builds its own.