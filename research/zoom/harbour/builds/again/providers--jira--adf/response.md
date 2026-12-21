```js
/**
 * Converts between Jira's ADF (Atlassian Document Format) and Markdown.
 *
 * The three exports are tightly coupled. `adfToMarkdown` escapes anything that
 * `markdownToAdf` would otherwise interpret, and `adfHasUnrenderableContent`
 * describes exactly the documents that survive the trip through both. A change
 * to one of them usually needs a matching change in the others.
 */

import { ASCII_PUNCTUATION, markdownEscapeRegex } from '../../utils/markdown-escapes.js';

const FENCE = '```';
const LIST_TYPES = new Set(['bulletList', 'orderedList']);
const WRITABLE_MARKS = new Set(['strong', 'em', 'strike', 'code', 'link']);

// Marker whitespace beyond this many characters does not widen an item's content column.
const MAX_MARKER_SPACING = 5;

// Line-level syntax, shared by the parser and the escaper. Each is tested
// against a single line, so `\s` can never match a "\n" here.
const RULE_LINE = /^\s*-{3,}\s*$/;
const QUOTE_PREFIX = /^\s*>\s/;
const BULLET_PREFIX = /^\s*[-*]\s/;
const ORDERED_PREFIX = /^\s*\d+\.\s/;
const HEADING_PREFIX = /^#{1,6}(?:\s|$)/;
const LIST_ITEM_LINE = /^(\s*)([-*]|\d+\.)(\s+)([^]*)$/;

// Tested against a whole block: the whitespace and the text may include "\n".
const HEADING_BLOCK = /^(#{1,6})\s+(\S[^]*)$/;

const ESCAPABLE_CHARACTER = new RegExp(`^(?:${ASCII_PUNCTUATION})$`);

// Tested against one UTF-16 code unit. A lone surrogate is in none of these
// classes, so half of an astral character counts as word text.
const NON_WORD_UNIT = /^[\s\p{P}\p{S}]$/u;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function childrenOf(node) {
  return Array.isArray(node.content) ? node.content : [];
}

function attrsOf(node) {
  return isObject(node.attrs) ? node.attrs : {};
}

function marksOf(node) {
  return Array.isArray(node.marks) ? node.marks.filter(isObject) : [];
}

function textOf(node) {
  return typeof node.text === 'string' ? node.text : '';
}

function isList(node) {
  return isObject(node) && LIST_TYPES.has(node.type);
}

function stripTrailingNewlines(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === '\n') end -= 1;
  return text.slice(0, end);
}

function hasEdgeWhitespace(text) {
  return text !== text.trim();
}

/** True when a code span has padding semantics: a space on each side of real content. */
function isSpacePadded(text) {
  return text.startsWith(' ') && text.endsWith(' ') && /[^ \n]/.test(text);
}

// ---------------------------------------------------------------------------
// ADF to Markdown
// ---------------------------------------------------------------------------

/**
 * Renders an ADF document to Markdown.
 *
 * @param {unknown} doc
 * @returns {string}
 */
export function adfToMarkdown(doc) {
  return isObject(doc) ? renderChildren(doc).trim() : '';
}

function renderChildren(node) {
  return renderNodes(childrenOf(node));
}

function renderNodes(nodes) {
  return nodes.map(renderNode).join('');
}

function renderNode(node) {
  if (!isObject(node)) return '';

  switch (node.type) {
    case 'text':
      return renderText(node);
    case 'hardBreak':
      return '\n';
    case 'mention':
      return renderMention(node);
    case 'emoji':
      return firstLabel(attrsOf(node).text, attrsOf(node).shortName);
    case 'inlineCard':
      return firstLabel(attrsOf(node).url);
    case 'blockCard': {
      const url = firstLabel(attrsOf(node).url);
      return url && `${url}\n\n`;
    }
    case 'paragraph':
      return `${renderParagraphText(node)}\n\n`;
    case 'heading':
      return `${'#'.repeat(headingLevel(node))} ${renderChildren(node)}\n\n`;
    case 'bulletList':
    case 'orderedList':
      return `${renderList(node)}\n\n`;
    case 'codeBlock':
      return `${renderCodeBlock(node)}\n\n`;
    case 'blockquote':
      return `${renderBlockquote(node)}\n\n`;
    case 'rule':
      return '---\n\n';
    default:
      return renderChildren(node);
  }
}

/** Returns the first candidate that is a non-empty string or a number, else ''. */
function firstLabel(...candidates) {
  const label = candidates.find(
    (value) => (typeof value === 'string' && value !== '') || typeof value === 'number',
  );
  return label === undefined ? '' : String(label);
}

function renderMention(node) {
  const { text, id } = attrsOf(node);
  const label = firstLabel(text);
  if (label) return label;
  const fallback = firstLabel(id);
  return fallback && `@${fallback}`;
}

function headingLevel(node) {
  const { level } = attrsOf(node);
  const numeric = typeof level === 'number' || typeof level === 'string' ? Number(level) : NaN;
  if (Number.isNaN(numeric)) return 1;
  return Math.min(6, Math.max(1, Math.trunc(numeric)));
}

function renderText(node) {
  const text = textOf(node);
  const marks = marksOf(node);
  const isCode = marks.some((mark) => mark.type === 'code');
  return marks.reduce(applyMark, isCode ? text : escapeText(text));
}

function applyMark(text, mark) {
  switch (mark.type) {
    case 'strong':
      return `**${text}**`;
    case 'em':
      // Always "_": "*" next to "**" would be ambiguous when read back.
      return `_${text}_`;
    case 'strike':
      return `~~${text}~~`;
    case 'code':
      return renderCodeSpan(text);
    case 'link':
      return `[${text}](${escapeHref(attrsOf(mark).href)})`;
    default:
      return text;
  }
}

function escapeText(text) {
  return text.replace(/[\\[\]`*_~]/g, '\\$&');
}

function escapeHref(href) {
  return typeof href === 'string' ? href.replace(/[\\()]/g, '\\$&') : '';
}

function renderCodeSpan(text) {
  const runs = text.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  const fence = '`'.repeat(longest + 1);
  const needsPadding = text.startsWith('`') || text.endsWith('`') || isSpacePadded(text);
  const padding = needsPadding ? ' ' : '';
  return `${fence}${padding}${text}${padding}${fence}`;
}

/** Renders a paragraph's content, without the block's trailing newlines. */
function renderParagraphText(node) {
  return renderChildren(node).split('\n').map(neutraliseLine).join('\n');
}

/** Escapes a line of prose that would otherwise open a block. */
function neutraliseLine(line) {
  if (ORDERED_PREFIX.test(line)) return line.replace('.', '\\.');

  const opensBlock =
    HEADING_PREFIX.test(line) ||
    RULE_LINE.test(line) ||
    QUOTE_PREFIX.test(line) ||
    BULLET_PREFIX.test(line);
  return opensBlock ? line.replace(/\S/, '\\$&') : line;
}

function renderBlockquote(node) {
  return renderChildren(node)
    .trim()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

function renderCodeBlock(node) {
  const { language } = attrsOf(node);
  const opening = FENCE + (typeof language === 'string' ? language : '');
  const body = stripTrailingNewlines(plainText(node));
  return body === '' ? `${opening}\n${FENCE}` : `${opening}\n${body}\n${FENCE}`;
}

function plainText(node) {
  if (!isObject(node)) return '';
  if (node.type === 'text') return textOf(node);
  if (node.type === 'hardBreak') return '\n';
  return childrenOf(node).map(plainText).join('');
}

function renderList(node) {
  return childrenOf(node)
    .filter(isObject)
    .map((item, index) => {
      const marker = node.type === 'orderedList' ? `${index + 1}. ` : '- ';
      // Malformed lists can hold bare blocks; treat each one as its own item.
      const children = item.type === 'listItem' ? childrenOf(item) : [item];
      return marker + renderItem(children, marker.length);
    })
    .join('\n');
}

function renderItem(children, indentWidth) {
  const firstList = children.findIndex(isList);
  if (firstList === -1) return renderNodes(children).trim();

  const indent = ' '.repeat(indentWidth);
  let output = renderNodes(children.slice(0, firstList)).trim();

  for (const child of children.slice(firstList)) {
    // Only newlines are stripped: a trailing empty item ends in a significant space.
    const rendered = stripTrailingNewlines(renderNode(child));
    if (rendered === '') continue;
    const indented = rendered
      .split('\n')
      .map((line) => (line === '' ? line : indent + line))
      .join('\n');
    output += (isList(child) ? '\n' : '\n\n') + indented;
  }
  return output;
}

// ---------------------------------------------------------------------------
// Markdown to ADF: blocks
// ---------------------------------------------------------------------------

/**
 * Parses Markdown into an ADF document. Unsupported syntax becomes plain text.
 *
 * @param {unknown} markdown
 * @returns {{ type: 'doc', version: 1, content: Array<object> }}
 */
export function markdownToAdf(markdown) {
  const source = typeof markdown === 'string' ? markdown.trim() : '';
  const content = source === '' ? [] : source.split(/\n{2,}/).map(parseBlock);
  return { type: 'doc', version: 1, content };
}

function parseBlock(block) {
  return (
    parseFence(block) ??
    parseHeading(block) ??
    parseRule(block) ??
    parseBlockquote(block) ??
    parseList(block) ??
    paragraph(parseLines(block.split('\n')))
  );
}

function paragraph(content) {
  return { type: 'paragraph', content };
}

function parseFence(block) {
  if (!block.startsWith(FENCE)) return null;
  const [opening, ...body] = block.split('\n');
  if (body.length === 0) return null;

  // Only the last line can close the fence; earlier backtick lines are content.
  if (/^```\s*$/.test(body.at(-1))) body.pop();

  const language = opening.slice(FENCE.length).trim();
  const text = body.join('\n');
  return {
    type: 'codeBlock',
    ...(language !== '' && { attrs: { language } }),
    content: text === '' ? [] : [textNode(text)],
  };
}

function parseHeading(block) {
  const match = HEADING_BLOCK.exec(block);
  if (!match) return null;
  return {
    type: 'heading',
    attrs: { level: match[1].length },
    content: parseInline(match[2]),
  };
}

function parseRule(block) {
  return !block.includes('\n') && RULE_LINE.test(block) ? { type: 'rule' } : null;
}

function parseBlockquote(block) {
  const lines = block.split('\n');
  if (!lines.every((line) => QUOTE_PREFIX.test(line))) return null;
  const content = parseLines(lines.map((line) => line.replace(QUOTE_PREFIX, '')));
  return { type: 'blockquote', content: [paragraph(content)] };
}

function parseList(block) {
  const lists = parseLists(block.split('\n'));
  return lists?.length === 1 ? lists[0] : null;
}

/**
 * Parses lines into consecutive lists, starting a new one when the kind changes.
 * Returns null if any line, at any depth, is not a list item.
 */
function parseLists(lines) {
  const lists = [];
  let index = 0;

  while (index < lines.length) {
    const match = LIST_ITEM_LINE.exec(lines[index]);
    if (!match) return null;
    const [, indent, marker, spacing, text] = match;
    const contentColumn =
      indent.length + marker.length + Math.min(spacing.length, MAX_MARKER_SPACING);
    index += 1;

    const nestedLines = [];
    while (index < lines.length && indentWidthOf(lines[index]) >= contentColumn) {
      nestedLines.push(lines[index].slice(contentColumn));
      index += 1;
    }
    const nestedLists = parseLists(nestedLines);
    if (!nestedLists) return null;

    const type = marker === '-' || marker === '*' ? 'bulletList' : 'orderedList';
    if (lists.at(-1)?.type !== type) lists.push({ type, content: [] });
    lists.at(-1).content.push({
      type: 'listItem',
      content: [paragraph(parseInline(text)), ...nestedLists],
    });
  }
  return lists;
}

function indentWidthOf(line) {
  return line.length - line.trimStart().length;
}

/** Parses each line on its own, joining them with hard breaks. */
function parseLines(lines) {
  return lines.flatMap((line, index) =>
    index === 0 ? parseInline(line) : [{ type: 'hardBreak' }, ...parseInline(line)],
  );
}

// ---------------------------------------------------------------------------
// Markdown to ADF: inline
// ---------------------------------------------------------------------------

function textNode(text, mark) {
  return mark ? { type: 'text', text, marks: [mark] } : { type: 'text', text };
}

function parseInline(source) {
  const nodes = [];
  const findUnescaped = createFinder(source);
  let literal = '';
  let index = 0;

  const flushLiteral = () => {
    if (literal !== '') nodes.push(textNode(literal));
    literal = '';
  };

  while (index < source.length) {
    if (isEscapeAt(source, index)) {
      literal += source[index + 1];
      index += 2;
      continue;
    }

    const match = matchConstruct(source, index, findUnescaped);
    if (match) {
      flushLiteral();
      nodes.push(textNode(match.text, match.mark));
      index = match.end;
      continue;
    }

    // An unclosed backtick run is literal as a whole; anything else fails one
    // character at a time.
    const width = source[index] === '`' ? backtickRunLength(source, index) : 1;
    literal += source.slice(index, index + width);
    index += width;
  }

  flushLiteral();
  return nodes.length > 0 ? nodes : [textNode('')];
}

function isEscapeAt(source, index) {
  return (
    source[index] === '\\' &&
    index + 1 < source.length &&
    ESCAPABLE_CHARACTER.test(source[index + 1])
  );
}

function unescapeText(text) {
  return text.replace(markdownEscapeRegex(), '$1');
}

/**
 * Returns a function giving the index of the next unescaped `char` at or after
 * `from`, or -1. The last answer per character is remembered, which keeps input
 * such as a long run of "[" from costing quadratic time.
 */
function createFinder(source) {
  const cache = new Map();

  return (char, from) => {
    const known = cache.get(char);
    if (known && from >= known.from && (known.at === -1 || from <= known.at)) return known.at;

    let at = from;
    while (at < source.length && source[at] !== char) {
      at += isEscapeAt(source, at) ? 2 : 1;
    }
    if (at >= source.length) at = -1;
    cache.set(char, { from, at });
    return at;
  };
}

/** Matches the construct opening at `index`, as `{ text, mark, end }`, or null. */
function matchConstruct(source, index, findUnescaped) {
  switch (source[index]) {
    case '[':
      return matchLink(source, index, findUnescaped);
    case '`':
      return matchCodeSpan(source, index);
    case '_':
      return matchUnderscoreEm(source, index, findUnescaped);
    case '~':
      return source[index + 1] === '~'
        ? matchDoubled(source, index, 'strike', findUnescaped)
        : null;
    case '*':
      return source[index + 1] === '*'
        ? matchDoubled(source, index, 'strong', findUnescaped)
        : matchAsteriskEm(source, index, findUnescaped);
    default:
      return null;
  }
}

function matchLink(source, index, findUnescaped) {
  const textEnd = findUnescaped(']', index + 1);
  if (textEnd === -1 || source[textEnd + 1] !== '(') return null;
  const hrefStart = textEnd + 2;
  const hrefEnd = findUnescaped(')', hrefStart);
  if (hrefEnd === -1) return null;

  const href = source.slice(hrefStart, hrefEnd).replace(/\\([\\()])/g, '$1');
  return {
    text: unescapeText(source.slice(index + 1, textEnd)),
    mark: { type: 'link', attrs: { href } },
    end: hrefEnd + 1,
  };
}

function backtickRunLength(source, index) {
  let end = index;
  while (source[end] === '`') end += 1;
  return end - index;
}

function matchCodeSpan(source, index) {
  const width = backtickRunLength(source, index);
  const start = index + width;
  const runs = /`+/g;
  runs.lastIndex = start;

  for (let run = runs.exec(source); run; run = runs.exec(source)) {
    if (run[0].length !== width) continue;
    const content = source.slice(start, run.index);
    return {
      text: isSpacePadded(content) ? content.slice(1, -1) : content,
      mark: { type: 'code' },
      end: run.index + width,
    };
  }
  return null;
}

/** Matches `**strong**` or `~~strike~~`. A lone delimiter character inside fails the run. */
function matchDoubled(source, index, type, findUnescaped) {
  const delimiter = source[index];
  const start = index + 2;
  const close = findUnescaped(delimiter, start);
  if (close === -1 || close === start || source[close + 1] !== delimiter) return null;
  return {
    text: unescapeText(source.slice(start, close)),
    mark: { type },
    end: close + 2,
  };
}

function matchUnderscoreEm(source, index, findUnescaped) {
  const start = index + 1;
  const close = findUnescaped('_', start);
  if (close === -1 || close === start) return null;
  return {
    text: unescapeText(source.slice(start, close)),
    mark: { type: 'em' },
    end: close + 1,
  };
}

/**
 * Matches `*em*`. Stricter than `_em_` because the result is later rendered with
 * underscores, which other Markdown renderers only honour at word boundaries.
 */
function matchAsteriskEm(source, index, findUnescaped) {
  const start = index + 1;
  const close = findUnescaped('*', start);
  if (close === -1 || close === start) return null;

  const content = source.slice(start, close);
  if (hasEdgeWhitespace(content)) return null;
  if (!isWordBoundary(source[index - 1]) || !isWordBoundary(source[close + 1])) return null;

  const containsMarkup = ['[', '`', '_', '~'].some((char) => {
    const at = findUnescaped(char, start);
    return at !== -1 && at < close;
  });
  if (containsMarkup) return null;

  return { text: unescapeText(content), mark: { type: 'em' }, end: close + 1 };
}

/** `unit` is a single UTF-16 code unit, or undefined at the edge of the string. */
function isWordBoundary(unit) {
  return unit === undefined || NON_WORD_UNIT.test(unit);
}

// ---------------------------------------------------------------------------
// The write gate
// ---------------------------------------------------------------------------

/**
 * Decides whether a stored document must not be overwritten, because reading it
 * as Markdown and writing it back would not reproduce it.
 *
 * Four losses are deliberately accepted: an empty unmarked run beside a marked
 * run, an ordered list's `{}` or `{ order: 1 }`, `localId`, and a top-level
 * empty paragraph anywhere but the start.
 *
 * @param {unknown} doc
 * @returns {boolean} true when the caller must refuse the overwrite
 */
export function adfHasUnrenderableContent(doc) {
  if (!isObject(doc)) return false;
  if (!childrenOf(doc).every(isWritableTopLevelBlock)) return true;

  // The final trim, and the parser's own trim, would eat whitespace at the edges.
  const rendered = stripTrailingNewlines(renderChildren(doc));
  const startsWithParagraphGap = rendered === '' && childrenOf(doc).length > 0;
  return startsWithParagraphGap || hasEdgeWhitespace(rendered);
}

function isWritableTopLevelBlock(node) {
  if (!isObject(node)) return false;

  switch (node.type) {
    case 'paragraph':
      return isWritableParagraph(node) && !readsBackAsFence(node);
    case 'heading':
      return isWritableHeading(node);
    case 'bulletList':
    case 'orderedList':
      return isWritableList(node);
    case 'codeBlock':
      return isWritableCodeBlock(node);
    case 'blockquote':
      return isWritableBlockquote(node);
    case 'rule':
      return isWritableLeaf(node);
    default:
      return false;
  }
}

/** Checks what every non-text node has in common: valid attrs and no marks to lose. */
function hasWritableShell(node) {
  return hasWritableAttrs(node) && marksOf(node).length === 0;
}

function isWritableLeaf(node) {
  return hasWritableShell(node) && childrenOf(node).length === 0;
}

/** Checks the attrs of a node or a mark; their type names do not overlap. */
function hasWritableAttrs({ type, attrs }) {
  const isRequired = type === 'heading' || type === 'link';
  if (attrs === undefined) return !isRequired;
  if (!isObject(attrs)) return false;

  const keys = Object.keys(attrs);
  const significant = keys.filter((key) => key !== 'localId');
  if (significant.length === 0) {
    return !isRequired && (keys.length > 0 || type === 'orderedList');
  }
  if (significant.length > 1) return false;

  const [key] = significant;
  const value = attrs[key];
  switch (type) {
    case 'heading':
      return key === 'level' && Number.isInteger(value) && value >= 1 && value <= 6;
    case 'codeBlock':
      return (
        key === 'language' &&
        typeof value === 'string' &&
        value !== '' &&
        !hasEdgeWhitespace(value) &&
        !value.includes('\n')
      );
    case 'orderedList':
      return key === 'order' && value === 1;
    case 'link':
      return key === 'href' && typeof value === 'string' && !value.includes('\n');
    default:
      return false;
  }
}

function isWritableRun(node) {
  if (!isObject(node) || node.type !== 'text') return false;
  if (!hasWritableAttrs(node) || childrenOf(node).length > 0) return false;

  const marks = marksOf(node);
  if (marks.length === 0) return true;
  if (marks.length > 1) return false;

  const [mark] = marks;
  if (!WRITABLE_MARKS.has(mark.type) || !hasWritableAttrs(mark)) return false;
  return textOf(node) !== '' || mark.type === 'link';
}

/**
 * True when neighbouring runs would merge or misparse: two unmarked runs become
 * one, and the touching fences of two code runs read as a single longer fence.
 */
function hasClashingRuns(nodes) {
  let previous = null;
  // Empty unmarked runs render as nothing, so code runs on either side still touch.
  let previousRendered = null;

  for (const node of nodes) {
    const kind = node.type === 'text' ? (marksOf(node)[0]?.type ?? 'plain') : 'break';
    if (kind === 'plain' && previous === 'plain') return true;
    if (kind === 'code' && previousRendered === 'code') return true;
    previous = kind;
    if (kind !== 'plain' || textOf(node) !== '') previousRendered = kind;
  }
  return false;
}

function isWritableParagraph(node) {
  if (!hasWritableShell(node)) return false;

  const children = childrenOf(node);
  const childrenAreWritable = children.every((child) => {
    if (isObject(child) && child.type === 'hardBreak') return isWritableLeaf(child);
    return isWritableRun(child) && !textOf(child).includes('\n');
  });
  if (!childrenAreWritable || hasClashingRuns(children)) return false;

  const rendered = renderParagraphText(node);
  return !rendered.includes('\n\n') && !rendered.startsWith('\n') && !rendered.endsWith('\n');
}

/** A leading code span with a long fence looks like a code block if more lines follow. */
function readsBackAsFence(node) {
  const rendered = renderParagraphText(node);
  return rendered.startsWith(FENCE) && rendered.includes('\n');
}

function isWritableHeading(node) {
  if (!hasWritableShell(node)) return false;

  const children = childrenOf(node);
  if (!children.every(isWritableRun) || hasClashingRuns(children)) return false;

  const rendered = renderChildren(node);
  return rendered !== '' && !hasEdgeWhitespace(rendered) && !rendered.includes('\n\n');
}

function isWritableList(node) {
  const items = childrenOf(node);
  return hasWritableShell(node) && items.length > 0 && items.every(isWritableListItem);
}

function isWritableListItem(node) {
  if (!isObject(node) || node.type !== 'listItem' || !hasWritableShell(node)) return false;

  const [first, ...nested] = childrenOf(node);
  if (!isObject(first) || first.type !== 'paragraph' || !isWritableParagraph(first)) return false;

  const rendered = renderParagraphText(first);
  if (rendered.includes('\n') || hasEdgeWhitespace(rendered)) return false;

  return nested.every((list, index) => {
    if (!isList(list) || !isWritableList(list)) return false;
    // Neighbouring lists of one kind would be read back as a single list.
    if (index > 0 && nested[index - 1].type === list.type) return false;
    // "- parent\n  - " would round-trip, but `marked` reads the lone dash as a
    // setext underline and shows the parent as a heading.
    const [firstItem] = list.content;
    return renderParagraphText(firstItem.content[0]) !== '';
  });
}

function isWritableBlockquote(node) {
  const children = childrenOf(node);
  if (!hasWritableShell(node) || children.length !== 1) return false;

  const [child] = children;
  return (
    isObject(child) &&
    child.type === 'paragraph' &&
    isWritableParagraph(child) &&
    !hasEdgeWhitespace(renderParagraphText(child))
  );
}

function isWritableCodeBlock(node) {
  const children = childrenOf(node);
  if (!hasWritableShell(node) || children.length > 1) return false;
  if (children.length === 0) return true;

  const [run] = children;
  if (!isWritableRun(run) || marksOf(run).length > 0) return false;

  const text = textOf(run);
  return (
    text !== '' && !text.includes('\n\n') && !text.startsWith('\n') && !text.endsWith('\n')
  );
}
```

I haven't run this or tested it against your project. These are the calls I made where the definition was open:

- **Empty paragraph in a list item or blockquote:** `content: []` is accepted, although it reads back as `[{ type: 'text', text: '' }]`. This is strictly a fifth accepted loss. I kept it because the listed rules don't refuse it, and refusing would block edits to any issue with a blank bullet.
- **Marks on non-text nodes:** the gate refuses these, for example `alignment` on a paragraph, because the writer would drop them.
- **Code runs separated only by an empty unmarked run:** the gate refuses these too. Their fences touch once rendered, so they would read back as one corrupted span.
- **Code-span paragraph that looks like a fence:** this is refused only at the top level. Inside a blockquote it round-trips correctly.
- **Lenient reading:** heading levels given as numeric strings are honoured. A `hardBreak` inside a code block becomes a newline. Children after a nested list that render to nothing add no blank lines.