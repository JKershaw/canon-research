Nothing has been run: I had no way to execute code here, so run your test suite before merging.

```js
/**
 * Conversion between Jira's ADF (Atlassian Document Format) and Markdown, plus
 * the write gate that decides whether a stored ADF document survives the trip
 * ADF -> Markdown -> ADF.
 *
 * The three parts depend on each other: the reader (adfToMarkdown) escapes
 * whatever the writer (markdownToAdf) would interpret, and the gate
 * (adfHasUnrenderableContent) accepts only what the writer can emit. A change
 * to one usually needs a matching change in the others.
 *
 * Everything here is pure and does no I/O.
 */

import { ASCII_PUNCTUATION, markdownEscapeRegex } from '../../utils/markdown-escapes.js';

const FENCE = '```';

// Line shapes shared by the parser and the reader's neutraliser, so that the
// two cannot disagree about what opens a block.
const RULE_LINE = /^\s*-{3,}\s*$/;
const QUOTE_PREFIX = /^\s*>\s/;
const LIST_ITEM_LINE = /^(\s*)([-*]|\d+\.)(\s+)(.*)$/s;
const HEADING_BLOCK = /^(#{1,6})\s+(\S.*)$/s;

const ORDERED_OPENER = /^\s*\d+\.\s/;
const BULLET_OPENER = /^\s*[-*]\s/;
const HEADING_OPENER = /^#{1,6}(?:\s|$)/;

const CLOSING_FENCE_LINE = /^```\s*$/;

const ESCAPABLE_CHAR = new RegExp(`^(?:${ASCII_PUNCTUATION})$`);

// Tested against one UTF-16 code unit. Half a surrogate pair matches none of
// these classes, so it counts as word text.
const EMPHASIS_BOUNDARY = /^[\s\p{P}\p{S}]$/u;

const LIST_TYPES = new Set(['bulletList', 'orderedList']);

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A node's raw children. Non-array content counts as empty. */
function contentOf(node) {
  return Array.isArray(node.content) ? node.content : [];
}

function attrsOf(node) {
  return isObject(node.attrs) ? node.attrs : {};
}

/** A node's marks, ignoring entries that are not objects. */
function marksOf(node) {
  return Array.isArray(node.marks) ? node.marks.filter(isObject) : [];
}

function textOf(node) {
  return typeof node.text === 'string' ? node.text : '';
}

function stripTrailingNewlines(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === '\n') end -= 1;
  return text.slice(0, end);
}

function hasEdgeWhitespace(text) {
  return text !== text.trim();
}

/**
 * Whether a code span with this content has one space of padding per side:
 * the reader must add it, and the parser must strip it.
 */
function isSpacePadded(text) {
  return text.startsWith(' ') && text.endsWith(' ') && /[^ \n]/.test(text);
}

// ---------------------------------------------------------------------------
// ADF -> Markdown
// ---------------------------------------------------------------------------

/**
 * Render an ADF document to Markdown.
 *
 * @param {object|null|undefined} doc
 * @returns {string} trimmed Markdown
 */
export function adfToMarkdown(doc) {
  return isObject(doc) ? renderChildren(doc).trim() : '';
}

function renderChildren(node) {
  return renderNodes(contentOf(node));
}

function renderNodes(nodes) {
  return nodes.map(renderNode).join('');
}

function renderNode(node) {
  if (!isObject(node)) return '';
  const attrs = attrsOf(node);

  switch (node.type) {
    // Inline
    case 'text':
      return renderText(node);
    case 'hardBreak':
      return '\n';
    case 'mention': {
      const id = attrString(attrs.id);
      return attrString(attrs.text) || (id && `@${id}`);
    }
    case 'emoji':
      return attrString(attrs.text) || attrString(attrs.shortName);
    case 'inlineCard':
      return attrString(attrs.url);

    // Blocks
    case 'paragraph':
      return `${renderParagraphText(node)}\n\n`;
    case 'heading':
      return `${'#'.repeat(headingLevel(attrs.level))} ${renderChildren(node)}\n\n`;
    case 'bulletList':
    case 'orderedList':
      return `${renderListItems(node)}\n\n`;
    case 'codeBlock':
      return `${renderCodeBlock(node)}\n\n`;
    case 'blockquote':
      return `${prefixLines(renderChildren(node).trim(), '> ')}\n\n`;
    case 'rule':
      return '---\n\n';
    case 'blockCard': {
      const url = attrString(attrs.url);
      return url && `${url}\n\n`;
    }

    default:
      return renderChildren(node);
  }
}

function attrString(value) {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : '';
}

function headingLevel(level) {
  const number = typeof level === 'number' || typeof level === 'string' ? Number(level) : NaN;
  if (Number.isNaN(number)) return 1;
  return Math.min(6, Math.max(1, Math.trunc(number)));
}

function prefixLines(text, prefix) {
  return text
    .split('\n')
    .map((line) => prefix + line)
    .join('\n');
}

function renderParagraphText(node) {
  return renderChildren(node).split('\n').map(neutralizeLine).join('\n');
}

/** Escape a paragraph line that would otherwise open a block. */
function neutralizeLine(line) {
  if (ORDERED_OPENER.test(line)) return line.replace('.', '\\.');

  const opensBlock =
    HEADING_OPENER.test(line) ||
    RULE_LINE.test(line) ||
    QUOTE_PREFIX.test(line) ||
    BULLET_OPENER.test(line);
  return opensBlock ? line.replace(/\S/, '\\$&') : line;
}

function renderText(node) {
  const marks = marksOf(node);
  const isCode = marks.some((mark) => mark.type === 'code');
  const text = isCode ? textOf(node) : escapeInline(textOf(node));
  return marks.reduce(applyMark, text);
}

function escapeInline(text) {
  return text.replace(/[\\[\]`*_~]/g, '\\$&');
}

function applyMark(text, mark) {
  switch (mark.type) {
    case 'strong':
      return `**${text}**`;
    case 'em':
      return `_${text}_`;
    case 'strike':
      return `~~${text}~~`;
    case 'code':
      return renderCodeSpan(text);
    case 'link': {
      const { href } = attrsOf(mark);
      const target = typeof href === 'string' ? href.replace(/[\\()]/g, '\\$&') : '';
      return `[${text}](${target})`;
    }
    default:
      return text;
  }
}

function renderCodeSpan(text) {
  let longestRun = 0;
  for (const [run] of text.matchAll(/`+/g)) longestRun = Math.max(longestRun, run.length);

  const fence = '`'.repeat(longestRun + 1);
  const needsPadding = text.startsWith('`') || text.endsWith('`') || isSpacePadded(text);
  const pad = needsPadding ? ' ' : '';
  return fence + pad + text + pad + fence;
}

function renderCodeBlock(node) {
  const { language } = attrsOf(node);
  const opening = FENCE + (typeof language === 'string' ? language : '');
  const body = stripTrailingNewlines(plainText(node));
  return body === '' ? `${opening}\n${FENCE}` : `${opening}\n${body}\n${FENCE}`;
}

function plainText(node) {
  if (!isObject(node)) return '';
  return textOf(node) + contentOf(node).map(plainText).join('');
}

function renderListItems(list) {
  const ordered = list.type === 'orderedList';
  return contentOf(list)
    .filter(isObject)
    .map((item, index) => {
      const marker = ordered ? `${index + 1}. ` : '- ';
      return marker + renderListItem(item, marker.length);
    })
    .join('\n');
}

function renderListItem(item, markerWidth) {
  // A stray non-item child is shown as though it were wrapped in an item.
  const children = item.type === 'listItem' ? contentOf(item).filter(isObject) : [item];
  const firstList = children.findIndex((child) => LIST_TYPES.has(child.type));
  if (firstList === -1) return renderNodes(children).trim();

  let output = renderNodes(children.slice(0, firstList)).trim();
  for (const child of children.slice(firstList)) {
    // Only newlines are dropped: the trailing space of an empty nested item
    // ("- ") is what keeps it an item when parsed again.
    const text = stripTrailingNewlines(renderNode(child));
    if (text === '') continue;
    const separator = LIST_TYPES.has(child.type) ? '\n' : '\n\n';
    output += separator + indentLines(text, markerWidth);
  }
  return output;
}

function indentLines(text, width) {
  const indent = ' '.repeat(width);
  return text
    .split('\n')
    .map((line) => (line === '' ? line : indent + line))
    .join('\n');
}

// ---------------------------------------------------------------------------
// Markdown -> ADF: blocks
// ---------------------------------------------------------------------------

/**
 * Parse Markdown into an ADF document. Unsupported syntax becomes plain text.
 *
 * @param {string|null|undefined} markdown
 * @returns {{ type: 'doc', version: 1, content: Array<object> }}
 */
export function markdownToAdf(markdown) {
  const source = typeof markdown === 'string' ? markdown.trim() : '';
  const content = source === '' ? [] : source.split(/\n{2,}/).map(parseBlock);
  return { type: 'doc', version: 1, content };
}

function parseBlock(block) {
  return (
    parseCodeBlock(block) ??
    parseHeading(block) ??
    parseRule(block) ??
    parseBlockquote(block) ??
    parseList(block) ??
    paragraphFromLines(block.split('\n'))
  );
}

function parseCodeBlock(block) {
  if (!block.startsWith(FENCE)) return null;
  const [opening, ...body] = block.split('\n');
  if (body.length === 0) return null;

  if (CLOSING_FENCE_LINE.test(body.at(-1))) body.pop();

  const node = { type: 'codeBlock' };
  const language = opening.slice(FENCE.length).trim();
  if (language !== '') node.attrs = { language };
  node.content = body.length === 0 ? [] : [{ type: 'text', text: body.join('\n') }];
  return node;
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
  const inner = lines.map((line) => line.replace(QUOTE_PREFIX, ''));
  return { type: 'blockquote', content: [paragraphFromLines(inner)] };
}

function parseList(block) {
  const lists = parseListLines(block.split('\n'));
  return lists?.length === 1 ? lists[0] : null;
}

/**
 * Parse lines that must all be list items, at any depth.
 *
 * @returns {Array<object>|null} consecutive lists, a new one starting at each
 *   change of kind, or null if any line is not a list item
 */
function parseListLines(lines) {
  const lists = [];
  let index = 0;

  while (index < lines.length) {
    const match = LIST_ITEM_LINE.exec(lines[index]);
    if (!match) return null;
    const [, indent, marker, gap, text] = match;
    const contentColumn = indent.length + marker.length + Math.min(gap.length, 5);
    index += 1;

    const nestedLines = [];
    while (index < lines.length && indentWidth(lines[index]) >= contentColumn) {
      nestedLines.push(lines[index].slice(contentColumn));
      index += 1;
    }
    const nestedLists = parseListLines(nestedLines);
    if (nestedLists === null) return null;

    const item = { type: 'listItem', content: [paragraphFromLines([text]), ...nestedLists] };
    const type = marker.endsWith('.') ? 'orderedList' : 'bulletList';
    const current = lists.at(-1);
    if (current?.type === type) current.content.push(item);
    else lists.push({ type, content: [item] });
  }

  return lists;
}

function indentWidth(line) {
  return /^\s*/.exec(line)[0].length;
}

function paragraphFromLines(lines) {
  const content = [];
  lines.forEach((line, index) => {
    if (index > 0) content.push({ type: 'hardBreak' });
    for (const node of parseInline(line)) content.push(node);
  });
  return { type: 'paragraph', content };
}

// ---------------------------------------------------------------------------
// Markdown -> ADF: inline
// ---------------------------------------------------------------------------

function parseInline(source) {
  // Same length as the source, with every escape pair blanked out, so a plain
  // indexOf finds unescaped delimiters only. Code spans are matched against
  // the source instead, because backslashes mean nothing inside them.
  const masked = source.replace(markdownEscapeRegex(), 'xx');
  const nodes = [];
  let literal = '';
  let index = 0;

  while (index < source.length) {
    const char = source[index];

    if (char === '\\' && ESCAPABLE_CHAR.test(source[index + 1] ?? '')) {
      literal += source[index + 1];
      index += 2;
      continue;
    }

    const found = matchConstruct(source, masked, index);
    if (found) {
      if (literal !== '') nodes.push({ type: 'text', text: literal });
      literal = '';
      nodes.push({ type: 'text', text: found.text, marks: [found.mark] });
      index = found.end;
      continue;
    }

    // An unmatched backtick run is literal as a whole; any other failed
    // delimiter gives up one character only.
    const width = char === '`' ? backtickRunLength(source, index) : 1;
    literal += source.slice(index, index + width);
    index += width;
  }

  if (literal !== '' || nodes.length === 0) nodes.push({ type: 'text', text: literal });
  return nodes;
}

/**
 * Match the construct opening at `start`, if there is one.
 *
 * @returns {{ text: string, mark: object, end: number }|null}
 */
function matchConstruct(source, masked, start) {
  switch (source[start]) {
    case '[':
      return matchLink(source, masked, start);
    case '`':
      return matchCodeSpan(source, start);
    case '*':
      return masked[start + 1] === '*'
        ? matchDoubled(source, masked, start, 'strong')
        : matchStarEmphasis(source, masked, start);
    case '~':
      return masked[start + 1] === '~' ? matchDoubled(source, masked, start, 'strike') : null;
    case '_':
      return matchUnderscoreEmphasis(source, masked, start);
    default:
      return null;
  }
}

function unescapeInline(text) {
  return text.replace(markdownEscapeRegex(), '$1');
}

function matchLink(source, masked, start) {
  const textEnd = masked.indexOf(']', start + 1);
  if (textEnd === -1 || masked[textEnd + 1] !== '(') return null;
  const hrefStart = textEnd + 2;
  const hrefEnd = masked.indexOf(')', hrefStart);
  if (hrefEnd === -1) return null;

  const href = source.slice(hrefStart, hrefEnd).replace(/\\([\\()])/g, '$1');
  return {
    text: unescapeInline(source.slice(start + 1, textEnd)),
    mark: { type: 'link', attrs: { href } },
    end: hrefEnd + 1,
  };
}

function backtickRunLength(source, start) {
  let end = start;
  while (source[end] === '`') end += 1;
  return end - start;
}

function matchCodeSpan(source, start) {
  const width = backtickRunLength(source, start);
  const contentStart = start + width;

  let close = source.indexOf('`', contentStart);
  while (close !== -1) {
    const run = backtickRunLength(source, close);
    if (run === width) {
      const content = source.slice(contentStart, close);
      return {
        text: isSpacePadded(content) ? content.slice(1, -1) : content,
        mark: { type: 'code' },
        end: close + width,
      };
    }
    close = source.indexOf('`', close + run);
  }
  return null;
}

/** Match `**strong**` or `~~strike~~`. A lone delimiter character inside fails it. */
function matchDoubled(source, masked, start, type) {
  const delimiter = source[start];
  const contentStart = start + 2;
  const close = masked.indexOf(delimiter, contentStart);
  if (close === -1 || close === contentStart || masked[close + 1] !== delimiter) return null;
  return {
    text: unescapeInline(source.slice(contentStart, close)),
    mark: { type },
    end: close + 2,
  };
}

function matchUnderscoreEmphasis(source, masked, start) {
  const close = masked.indexOf('_', start + 1);
  if (close === -1 || close === start + 1) return null;
  return {
    text: unescapeInline(source.slice(start + 1, close)),
    mark: { type: 'em' },
    end: close + 1,
  };
}

/**
 * Match `*em*`. This is stricter than `_em_` because the result is later shown
 * as `_em_`, so prose such as `2*3*4` has to stay literal.
 */
function matchStarEmphasis(source, masked, start) {
  const close = masked.indexOf('*', start + 1);
  if (close === -1 || close === start + 1) return null;

  const content = source.slice(start + 1, close);
  if (hasEdgeWhitespace(content)) return null;
  if (/[[`_~]/.test(masked.slice(start + 1, close))) return null;
  if (!isEmphasisBoundary(source[start - 1]) || !isEmphasisBoundary(source[close + 1])) {
    return null;
  }

  return { text: unescapeInline(content), mark: { type: 'em' }, end: close + 1 };
}

function isEmphasisBoundary(codeUnit) {
  return codeUnit === undefined || EMPHASIS_BOUNDARY.test(codeUnit);
}

// ---------------------------------------------------------------------------
// Write gate
// ---------------------------------------------------------------------------

const DOCUMENT_CHILDREN = new Set([
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'codeBlock',
  'blockquote',
  'rule',
]);
const PARAGRAPH_CHILDREN = new Set(['text', 'hardBreak']);
const TEXT_ONLY = new Set(['text']);
const LIST_ITEM_ONLY = new Set(['listItem']);
const PARAGRAPH_ONLY = new Set(['paragraph']);

const WRITABLE_MARKS = new Set(['strong', 'em', 'strike', 'code', 'link']);

/** Attrs the writer can reproduce, by node or mark type. Other types allow none. */
const ATTR_RULES = new Map([
  [
    'heading',
    {
      required: 'level',
      valid: { level: (value) => Number.isInteger(value) && value >= 1 && value <= 6 },
    },
  ],
  [
    'codeBlock',
    {
      valid: {
        language: (value) =>
          typeof value === 'string' &&
          value !== '' &&
          !hasEdgeWhitespace(value) &&
          !value.includes('\n'),
      },
    },
  ],
  ['orderedList', { allowEmpty: true, valid: { order: (value) => value === 1 } }],
  [
    'link',
    {
      required: 'href',
      valid: { href: (value) => typeof value === 'string' && !value.includes('\n') },
    },
  ],
]);

const NO_ATTRS = { valid: {} };

/**
 * The write gate: true when `markdownToAdf(adfToMarkdown(doc))` would not
 * reproduce `doc`, so an overwrite must be refused. Never use it to refuse a
 * read.
 *
 * These losses are accepted on purpose: an empty unmarked run beside a marked
 * one, an ordered list's `{}` or `{order: 1}`, `localId`, and a top-level empty
 * paragraph that is not the first block.
 *
 * @param {object|null|undefined} doc
 * @returns {boolean}
 */
export function adfHasUnrenderableContent(doc) {
  if (!isObject(doc)) return false;
  if (!contentOf(doc).every((node) => isWritable(node, DOCUMENT_CHILDREN))) return true;

  // The final trim would eat whitespace that belongs to the first or last block.
  const rendered = renderChildren(doc);
  return /^\s/.test(rendered) || /\s$/.test(stripTrailingNewlines(rendered).slice(-1));
}

function isWritable(node, allowedTypes) {
  if (!isObject(node) || !allowedTypes.has(node.type)) return false;
  if (!hasWritableAttrs(node)) return false;
  // The writer puts marks on text only.
  if (node.type !== 'text' && marksOf(node).length > 0) return false;

  switch (node.type) {
    case 'text':
      return isWritableText(node);
    case 'paragraph':
      return isWritableParagraph(node);
    case 'heading':
      return isWritableHeading(node);
    case 'bulletList':
    case 'orderedList':
      return isWritableList(node);
    case 'listItem':
      return isWritableListItem(node);
    case 'blockquote':
      return isWritableBlockquote(node);
    case 'codeBlock':
      return isWritableCodeBlock(node);
    default:
      // rule and hardBreak
      return contentOf(node).length === 0;
  }
}

/** Check the attrs of a node or a mark. */
function hasWritableAttrs({ type, attrs }) {
  const { required, allowEmpty = false, valid } = ATTR_RULES.get(type) ?? NO_ATTRS;
  if (attrs === undefined) return required === undefined;
  if (!isObject(attrs)) return false;
  if (required !== undefined && !Object.hasOwn(attrs, required)) return false;

  const keys = Object.keys(attrs);
  if (keys.length === 0) return allowEmpty;
  return keys.every(
    (key) => key === 'localId' || (Object.hasOwn(valid, key) && valid[key](attrs[key])),
  );
}

function isWritableText(node) {
  if (contentOf(node).length > 0) return false;
  const marks = marksOf(node);
  if (marks.length === 0) return true;
  if (marks.length > 1) return false;

  const [mark] = marks;
  if (!WRITABLE_MARKS.has(mark.type) || !hasWritableAttrs(mark)) return false;
  return textOf(node) !== '' || mark.type === 'link';
}

/**
 * Whether neighbouring runs would merge when read back: two unmarked runs
 * become one, and two code spans run their backticks together.
 */
function hasMergingRuns(nodes) {
  let previous = null;
  // Ignores empty unmarked runs, which render as nothing and so do not keep
  // the code spans on either side of them apart.
  let previousVisible = null;

  for (const node of nodes) {
    const kind = node.type === 'text' ? (marksOf(node)[0]?.type ?? 'plain') : node.type;
    if (kind === 'plain' && previous === 'plain') return true;
    if (kind === 'code' && previousVisible === 'code') return true;
    previous = kind;
    if (kind !== 'plain' || textOf(node) !== '') previousVisible = kind;
  }
  return false;
}

function isWritableParagraph(node) {
  const children = contentOf(node);
  if (!children.every((child) => isWritable(child, PARAGRAPH_CHILDREN))) return false;
  if (children.some((child) => textOf(child).includes('\n'))) return false;
  if (hasMergingRuns(children)) return false;

  const text = renderParagraphText(node);
  if (text.includes('\n\n') || text.startsWith('\n') || text.endsWith('\n')) return false;
  // A code span with a long fence can open a multi-line paragraph.
  return parseCodeBlock(text) === null;
}

function isWritableHeading(node) {
  const children = contentOf(node);
  if (!children.every((child) => isWritable(child, TEXT_ONLY))) return false;
  if (hasMergingRuns(children)) return false;

  const text = renderChildren(node);
  return text !== '' && !hasEdgeWhitespace(text) && !text.includes('\n\n');
}

function isWritableList(node) {
  const items = contentOf(node);
  return items.length > 0 && items.every((item) => isWritable(item, LIST_ITEM_ONLY));
}

function isWritableListItem(node) {
  const [paragraph, ...lists] = contentOf(node);
  if (!isWritable(paragraph, PARAGRAPH_ONLY)) return false;

  const text = renderParagraphText(paragraph);
  if (text.includes('\n') || hasEdgeWhitespace(text)) return false;

  return lists.every((list, index) => {
    if (!isWritable(list, LIST_TYPES)) return false;
    // Neighbouring lists of one kind would be read back as a single list.
    if (index > 0 && lists[index - 1].type === list.type) return false;
    // This would round-trip, but the dashboard's renderer takes a bare "-"
    // under a line of text for a heading underline.
    const firstParagraph = contentOf(contentOf(list)[0])[0];
    return renderParagraphText(firstParagraph) !== '';
  });
}

function isWritableBlockquote(node) {
  const children = contentOf(node);
  return (
    children.length === 1 &&
    isWritable(children[0], PARAGRAPH_ONLY) &&
    !hasEdgeWhitespace(renderParagraphText(children[0]))
  );
}

function isWritableCodeBlock(node) {
  const children = contentOf(node);
  if (children.length === 0) return true;
  if (children.length > 1 || !isWritable(children[0], TEXT_ONLY)) return false;

  const [run] = children;
  const text = textOf(run);
  return (
    marksOf(run).length === 0 &&
    text !== '' &&
    !text.includes('\n\n') &&
    !text.startsWith('\n') &&
    !text.endsWith('\n')
  );
}
```

I made these choices where the definition was open or its rules pulled in different directions:

- **Empty paragraphs inside list items and blockquotes:** the gate accepts them, following your "that would round-trip" wording. However, a paragraph with `content: []` comes back as `[{ type: 'text', text: '' }]`, so a strict deep-equal test would show a difference.
- **Code runs separated only by an empty unmarked run:** the gate refuses these. The empty run renders as nothing, so the two code spans would merge, which goes beyond the accepted loss of the empty run itself.
- **Marks on anything other than text:** the gate refuses these, for example alignment on a paragraph. The writer can't emit them, and they aren't among the four accepted losses.
- **Numeric strings as heading levels:** `"3"` renders as level 3 when reading. The gate still requires a real integer.
- **Very deep nesting:** the functions are recursive, so an artificially deep document (thousands of levels) could overflow the stack despite the "never throw" rule.