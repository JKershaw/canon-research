I haven't run this module or tested it against your project.

```js
/**
 * Conversion between Jira's ADF (Atlassian Document Format) and Markdown, plus
 * the write gate that decides whether a stored document survives the round trip.
 *
 * The three parts are coupled: the renderer escapes whatever the parser would
 * otherwise treat as markup, and the gate refuses exactly what the pair cannot
 * reproduce. A change to one usually needs a matching change in the others.
 *
 * All functions are pure.
 */

import { ASCII_PUNCTUATION, markdownEscapeRegex } from '../../utils/markdown-escapes.js';

const FENCE = '```';
const BLOCK_END = '\n\n';

const ESCAPABLE_CHAR = new RegExp(`^(?:${ASCII_PUNCTUATION})$`);
const RULE_LINE = /^\s*-{3,}\s*$/;
const HEADING_BLOCK = /^(#{1,6})\s+(\S[\s\S]*)$/;
const QUOTE_PREFIX = /^\s*>\s/;
const LIST_LINE = /^(\s*)([-*]|\d+\.)(\s+)([\s\S]*)$/;
const FENCE_CLOSE = /^```\s*$/;

// Whitespace after a list marker counts towards the content column up to here.
const MAX_MARKER_PADDING = 5;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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
  return isObject(node) && (node.type === 'bulletList' || node.type === 'orderedList');
}

function trimTrailingNewlines(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === '\n') end -= 1;
  return text.slice(0, end);
}

// ---------------------------------------------------------------------------
// ADF to Markdown
// ---------------------------------------------------------------------------

/**
 * Render an ADF document to trimmed Markdown.
 *
 * @param {object|null|undefined} doc
 * @returns {string}
 */
export function adfToMarkdown(doc) {
  return isObject(doc) ? renderNodes(childrenOf(doc)).trim() : '';
}

function renderNodes(nodes) {
  return nodes.map(renderNode).join('');
}

function renderNode(node) {
  if (!isObject(node)) return '';

  switch (node.type) {
    case 'paragraph':
      return renderParagraph(node) + BLOCK_END;
    case 'heading':
      return `${'#'.repeat(headingLevel(node))} ${renderNodes(childrenOf(node))}${BLOCK_END}`;
    case 'bulletList':
    case 'orderedList':
      return renderList(node) + BLOCK_END;
    case 'codeBlock':
      return renderCodeBlock(node) + BLOCK_END;
    case 'blockquote':
      return renderBlockquote(node) + BLOCK_END;
    case 'rule':
      return `---${BLOCK_END}`;
    case 'blockCard': {
      const url = cardUrl(node);
      return url && url + BLOCK_END;
    }
    case 'text':
      return renderText(node);
    case 'hardBreak':
      return '\n';
    case 'mention':
      return renderMention(node);
    case 'emoji':
      return renderEmoji(node);
    case 'inlineCard':
      return cardUrl(node);
    default:
      return renderNodes(childrenOf(node));
  }
}

function headingLevel(node) {
  const { level } = attrsOf(node);
  if (typeof level !== 'number' && typeof level !== 'string') return 1;
  const truncated = Math.trunc(Number(level));
  return Number.isNaN(truncated) ? 1 : Math.min(6, Math.max(1, truncated));
}

/** Paragraph Markdown without the two newlines that end the block. */
function renderParagraph(node) {
  return renderNodes(childrenOf(node)).split('\n').map(neutraliseLine).join('\n');
}

/** Escape a paragraph line that the parser could take for the start of a block. */
function neutraliseLine(line) {
  if (/^\s*\d+\.\s/.test(line)) return line.replace('.', '\\.');

  const opensBlock =
    /^#{1,6}(?:\s|$)/.test(line) ||
    RULE_LINE.test(line) ||
    QUOTE_PREFIX.test(line) ||
    /^\s*[-*]\s/.test(line);
  return opensBlock ? line.replace(/\S/, '\\$&') : line;
}

function renderList(list) {
  const ordered = list.type === 'orderedList';
  return childrenOf(list)
    .filter(isObject)
    .map((item, index) => renderListItem(item, ordered ? `${index + 1}. ` : '- '))
    .join('\n');
}

function renderListItem(item, marker) {
  // A stray non-item child is shown as though it were wrapped in an item.
  const children = item.type === 'listItem' ? childrenOf(item) : [item];
  const firstList = children.findIndex(isList);
  if (firstList === -1) return marker + renderNodes(children).trim();

  const indent = ' '.repeat(marker.length);
  let output = marker + renderNodes(children.slice(0, firstList)).trim();

  for (const child of children.slice(firstList)) {
    // Newlines only: the trailing space of an empty nested item is significant.
    const body = trimTrailingNewlines(renderNode(child));
    if (body === '') continue;
    const indented = body
      .split('\n')
      .map((line) => (line === '' ? line : indent + line))
      .join('\n');
    output += (isList(child) ? '\n' : '\n\n') + indented;
  }
  return output;
}

function renderCodeBlock(node) {
  const { language } = attrsOf(node);
  const opening = FENCE + (typeof language === 'string' ? language : '');
  const body = trimTrailingNewlines(childrenOf(node).map(plainText).join(''));
  return body === '' ? `${opening}\n${FENCE}` : `${opening}\n${body}\n${FENCE}`;
}

function plainText(node) {
  if (!isObject(node)) return '';
  if (node.type === 'hardBreak') return '\n';
  return textOf(node) + childrenOf(node).map(plainText).join('');
}

function renderBlockquote(node) {
  return renderNodes(childrenOf(node))
    .trim()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

function renderMention(node) {
  const { text, id } = attrsOf(node);
  if (typeof text === 'string' && text !== '') return text;
  const hasId = (typeof id === 'string' && id !== '') || typeof id === 'number';
  return hasId ? `@${id}` : '';
}

function renderEmoji(node) {
  const { text, shortName } = attrsOf(node);
  if (typeof text === 'string' && text !== '') return text;
  return typeof shortName === 'string' ? shortName : '';
}

function cardUrl(node) {
  const { url } = attrsOf(node);
  return typeof url === 'string' ? url : '';
}

function renderText(node) {
  const marks = marksOf(node);
  const text = textOf(node);
  // Code goes innermost whatever its position, as its content cannot hold markup.
  const inner = marks.some((mark) => mark.type === 'code')
    ? renderCodeSpan(text)
    : text.replace(/[\\[\]`*_~]/g, '\\$&');
  return marks.reduce(applyMark, inner);
}

function applyMark(inner, mark) {
  switch (mark.type) {
    case 'strong':
      return `**${inner}**`;
    case 'em':
      return `_${inner}_`;
    case 'strike':
      return `~~${inner}~~`;
    case 'link': {
      const { href } = attrsOf(mark);
      const target = typeof href === 'string' ? href.replace(/[\\()]/g, '\\$&') : '';
      return `[${inner}](${target})`;
    }
    default:
      return inner;
  }
}

function renderCodeSpan(text) {
  let longestRun = 0;
  for (const [run] of text.matchAll(/`+/g)) longestRun = Math.max(longestRun, run.length);

  const fence = '`'.repeat(longestRun + 1);
  const touchesFence = text.startsWith('`') || text.endsWith('`');
  const pad = touchesFence || losesPadding(text) ? ' ' : '';
  return fence + pad + text + pad + fence;
}

/** Whether the parser strips one space from each side of this code span content. */
function losesPadding(content) {
  return content.startsWith(' ') && content.endsWith(' ') && /[^ \n]/.test(content);
}

// ---------------------------------------------------------------------------
// Markdown to ADF: blocks
// ---------------------------------------------------------------------------

/**
 * Parse Markdown into an ADF document. Unsupported syntax becomes plain text.
 *
 * @param {string|null|undefined} markdown
 * @returns {{type: 'doc', version: 1, content: Array}}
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
    paragraphFromLines(block.split('\n'))
  );
}

function parseFence(block) {
  if (!block.startsWith(FENCE) || !block.includes('\n')) return null;

  const [opening, ...body] = block.split('\n');
  // Only the last line can close the fence; earlier backtick lines are body.
  if (FENCE_CLOSE.test(body.at(-1))) body.pop();

  const language = opening.slice(FENCE.length).trim();
  const text = body.join('\n');
  return {
    type: 'codeBlock',
    ...(language !== '' && { attrs: { language } }),
    content: text === '' ? [] : [{ type: 'text', text }],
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
  const unquoted = lines.map((line) => line.replace(QUOTE_PREFIX, ''));
  return { type: 'blockquote', content: [paragraphFromLines(unquoted)] };
}

/** Parse a block as one list, or return null if any line prevents that. */
function parseList(block) {
  const topLevel = [];
  // Items that can still take nested lines, outermost first.
  const openItems = [];

  for (const line of block.split('\n')) {
    const match = LIST_LINE.exec(line);
    if (!match) return null;

    const [, indent, marker, padding, text] = match;
    while (openItems.length > 0 && indent.length < openItems.at(-1).column) openItems.pop();

    const siblings = openItems.at(-1)?.content ?? topLevel;
    const type = marker.endsWith('.') ? 'orderedList' : 'bulletList';
    if (siblings.at(-1)?.type !== type) siblings.push({ type, content: [] });
    // Mixed kinds at the top level are not a list.
    if (topLevel.length > 1) return null;

    const content = [{ type: 'paragraph', content: parseInline(text) }];
    siblings.at(-1).content.push({ type: 'listItem', content });
    openItems.push({
      column: indent.length + marker.length + Math.min(padding.length, MAX_MARKER_PADDING),
      content,
    });
  }
  return topLevel[0];
}

function paragraphFromLines(lines) {
  const content = lines.flatMap((line, index) =>
    index === 0 ? parseInline(line) : [{ type: 'hardBreak' }, ...parseInline(line)],
  );
  return { type: 'paragraph', content };
}

// ---------------------------------------------------------------------------
// Markdown to ADF: inline
// ---------------------------------------------------------------------------

function parseInline(source) {
  const nodes = [];
  let literal = '';
  let pos = 0;

  const flushLiteral = () => {
    if (literal !== '') nodes.push({ type: 'text', text: literal });
    literal = '';
  };

  while (pos < source.length) {
    const char = source[pos];

    if (char === '\\') {
      const next = source[pos + 1];
      const escapes = next !== undefined && ESCAPABLE_CHAR.test(next);
      literal += escapes ? next : char;
      pos += escapes ? 2 : 1;
      continue;
    }

    const construct = matchConstruct(source, pos);
    if (construct) {
      flushLiteral();
      nodes.push({ type: 'text', text: construct.text, marks: [construct.mark] });
      pos = construct.end;
      continue;
    }

    // An unclosed backtick run is literal as a whole, anything else by character.
    const length = char === '`' ? backtickRunLength(source, pos) : 1;
    literal += source.slice(pos, pos + length);
    pos += length;
  }

  flushLiteral();
  return nodes.length > 0 ? nodes : [{ type: 'text', text: '' }];
}

/** Match the construct opening at `pos`, giving its text, mark and end offset. */
function matchConstruct(source, pos) {
  switch (source[pos]) {
    case '[':
      return matchLink(source, pos);
    case '`':
      return matchCodeSpan(source, pos);
    case '_':
      return matchUnderscoreEm(source, pos);
    case '*':
      return source[pos + 1] === '*'
        ? matchDoubled(source, pos, '*', 'strong')
        : matchStarEm(source, pos);
    case '~':
      return source[pos + 1] === '~' ? matchDoubled(source, pos, '~', 'strike') : null;
    default:
      return null;
  }
}

/** Index of the first unescaped character found in `chars`, or -1. */
function findUnescaped(source, from, chars) {
  for (let i = from; i < source.length; i += 1) {
    if (source[i] === '\\') i += 1;
    else if (chars.includes(source[i])) return i;
  }
  return -1;
}

function unescapeInline(text) {
  return text.replace(markdownEscapeRegex(), '$1');
}

function matchLink(source, pos) {
  const textEnd = findUnescaped(source, pos + 1, ']');
  if (textEnd === -1 || source[textEnd + 1] !== '(') return null;

  const hrefStart = textEnd + 2;
  const hrefEnd = findUnescaped(source, hrefStart, ')');
  if (hrefEnd === -1) return null;

  const href = source.slice(hrefStart, hrefEnd).replace(/\\([\\()])/g, '$1');
  return {
    text: unescapeInline(source.slice(pos + 1, textEnd)),
    mark: { type: 'link', attrs: { href } },
    end: hrefEnd + 1,
  };
}

function backtickRunLength(source, pos) {
  let end = pos;
  while (source[end] === '`') end += 1;
  return end - pos;
}

function matchCodeSpan(source, pos) {
  const size = backtickRunLength(source, pos);
  const start = pos + size;
  const runs = /`+/g;
  runs.lastIndex = start;

  for (let run = runs.exec(source); run !== null; run = runs.exec(source)) {
    if (run[0].length !== size) continue;
    const content = source.slice(start, run.index);
    return {
      text: losesPadding(content) ? content.slice(1, -1) : content,
      mark: { type: 'code' },
      end: run.index + size,
    };
  }
  return null;
}

/** Match `**strong**` or `~~strike~~`. A lone delimiter character inside fails it. */
function matchDoubled(source, pos, char, type) {
  const start = pos + 2;
  const close = findUnescaped(source, start, char);
  if (close === -1 || close === start || source[close + 1] !== char) return null;
  return { text: unescapeInline(source.slice(start, close)), mark: { type }, end: close + 2 };
}

function matchUnderscoreEm(source, pos) {
  const start = pos + 1;
  const close = findUnescaped(source, start, '_');
  if (close === -1 || close === start) return null;
  return {
    text: unescapeInline(source.slice(start, close)),
    mark: { type: 'em' },
    end: close + 1,
  };
}

/**
 * Match `*em*`. This is stricter than `_em_` because the result is later shown
 * as `_em_`, which other renderers only accept in some positions.
 */
function matchStarEm(source, pos) {
  const start = pos + 1;
  const close = findUnescaped(source, start, '*[`_~');
  if (close === -1 || source[close] !== '*') return null;

  const content = source.slice(start, close);
  if (content !== content.trim()) return null;
  if (!isEmBoundary(source[pos - 1]) || !isEmBoundary(source[close + 1])) return null;
  return { text: unescapeInline(content), mark: { type: 'em' }, end: close + 1 };
}

/** Takes one UTF-16 code unit, so half a surrogate pair is not a boundary. */
function isEmBoundary(unit) {
  return unit === undefined || /[\s\p{P}\p{S}]/u.test(unit);
}

// ---------------------------------------------------------------------------
// The write gate
// ---------------------------------------------------------------------------

const LIST_TYPES = ['bulletList', 'orderedList'];
const DOCUMENT_CHILDREN = [
  'paragraph',
  'heading',
  ...LIST_TYPES,
  'codeBlock',
  'blockquote',
  'rule',
];
const MARK_TYPES = ['strong', 'em', 'strike', 'code', 'link'];

// `key` is the only attribute allowed besides `localId`.
const NO_ATTRS = {};
const HEADING_ATTRS = {
  key: 'level',
  required: true,
  isValid: (level) => Number.isInteger(level) && level >= 1 && level <= 6,
};
const CODE_BLOCK_ATTRS = {
  key: 'language',
  isValid: (language) =>
    typeof language === 'string' &&
    language !== '' &&
    language === language.trim() &&
    !language.includes('\n'),
};
const ORDERED_LIST_ATTRS = {
  key: 'order',
  allowEmpty: true,
  isValid: (order) => order === 1,
};
const LINK_ATTRS = {
  key: 'href',
  required: true,
  isValid: (href) => typeof href === 'string' && !href.includes('\n'),
};

/**
 * Whether overwriting `doc` with its own Markdown round trip would lose content.
 * Callers must refuse the write when this is true; it never applies to reads.
 *
 * Deliberately accepted losses: an empty unmarked run beside a marked one, an
 * ordered list's `{}` or `{order: 1}`, `localId`, and a top-level empty
 * paragraph with other content before it.
 *
 * @param {object|null|undefined} doc
 * @returns {boolean}
 */
export function adfHasUnrenderableContent(doc) {
  if (!isObject(doc)) return false;
  const blocks = childrenOf(doc);
  if (blocks.length === 0) return false;

  if (!onlyHasTypes(blocks, DOCUMENT_CHILDREN) || blocks.some(isUnsafeBlock)) return true;

  // The final trim would eat whitespace at either edge of the document.
  const rendered = renderNodes(blocks);
  return /^\s/.test(rendered) || /\s$/.test(trimTrailingNewlines(rendered));
}

function onlyHasTypes(nodes, types) {
  return nodes.every((node) => isObject(node) && types.includes(node.type));
}

function hasEdgeWhitespace(text) {
  return text !== text.trim();
}

function hasUnsafeAttrs(owner, rule) {
  const { attrs } = owner;
  if (attrs === undefined) return Boolean(rule.required);
  if (!isObject(attrs)) return true;

  const keys = Object.keys(attrs).filter((key) => key !== 'localId');
  if (keys.length === 0) {
    const emptyIsFine = rule.allowEmpty || Object.hasOwn(attrs, 'localId');
    return Boolean(rule.required) || !emptyIsFine;
  }
  return keys.length > 1 || keys[0] !== rule.key || !rule.isValid(attrs[rule.key]);
}

/** Checks for nodes other than text, where the writer never emits marks. */
function hasUnsafeWrapper(node, attrRule = NO_ATTRS) {
  return marksOf(node).length > 0 || hasUnsafeAttrs(node, attrRule);
}

function isUnsafeBlock(node) {
  switch (node.type) {
    case 'paragraph':
      return isUnsafeParagraph(node);
    case 'heading':
      return isUnsafeHeading(node);
    case 'bulletList':
    case 'orderedList':
      return isUnsafeList(node);
    case 'codeBlock':
      return isUnsafeCodeBlock(node);
    case 'blockquote':
      return isUnsafeBlockquote(node);
    case 'rule':
      return hasUnsafeWrapper(node) || childrenOf(node).length > 0;
    default:
      return true;
  }
}

function isUnsafeParagraph(node) {
  const children = childrenOf(node);
  if (hasUnsafeWrapper(node) || !onlyHasTypes(children, ['text', 'hardBreak'])) return true;
  if (hasUnsafeInline(children)) return true;
  if (children.some((child) => child.type === 'text' && textOf(child).includes('\n'))) return true;

  const rendered = renderParagraph(node);
  return (
    rendered.includes('\n\n') ||
    rendered.startsWith('\n') ||
    rendered.endsWith('\n') ||
    // A code span with a long fence can open a multi-line paragraph.
    (rendered.startsWith(FENCE) && rendered.includes('\n'))
  );
}

function isUnsafeHeading(node) {
  const children = childrenOf(node);
  if (hasUnsafeWrapper(node, HEADING_ATTRS) || !onlyHasTypes(children, ['text'])) return true;
  if (hasUnsafeInline(children)) return true;

  const rendered = renderNodes(children);
  return rendered === '' || hasEdgeWhitespace(rendered) || rendered.includes('\n\n');
}

function hasUnsafeInline(children) {
  const isUnsafeChild = (child) =>
    child.type === 'text'
      ? isUnsafeText(child)
      : hasUnsafeWrapper(child) || childrenOf(child).length > 0;
  return children.some(isUnsafeChild) || hasMergingRuns(children);
}

function isUnsafeText(node) {
  if (hasUnsafeAttrs(node, NO_ATTRS) || childrenOf(node).length > 0) return true;

  const marks = marksOf(node);
  if (marks.length === 0) return false;
  if (marks.length > 1) return true;

  const [mark] = marks;
  if (!MARK_TYPES.includes(mark.type)) return true;
  if (hasUnsafeAttrs(mark, mark.type === 'link' ? LINK_ATTRS : NO_ATTRS)) return true;
  return textOf(node) === '' && mark.type !== 'link';
}

/** Whether neighbouring unmarked runs, or neighbouring code runs, would merge. */
function hasMergingRuns(children) {
  let previousKind = null;
  // Skips empty unmarked runs: they render as nothing, so code runs on either
  // side of one still end up with their backticks touching.
  let previousVisibleKind = null;

  for (const child of children) {
    const kind = child.type === 'text' ? (marksOf(child)[0]?.type ?? 'plain') : child.type;
    if (kind === 'plain' && previousKind === 'plain') return true;
    if (kind === 'code' && previousVisibleKind === 'code') return true;

    previousKind = kind;
    if (kind !== 'plain' || textOf(child) !== '') previousVisibleKind = kind;
  }
  return false;
}

function isUnsafeList(node) {
  const attrRule = node.type === 'orderedList' ? ORDERED_LIST_ATTRS : NO_ATTRS;
  const items = childrenOf(node);
  return (
    hasUnsafeWrapper(node, attrRule) ||
    items.length === 0 ||
    !onlyHasTypes(items, ['listItem']) ||
    items.some(isUnsafeListItem)
  );
}

function isUnsafeListItem(item) {
  const [paragraph, ...lists] = childrenOf(item);
  if (hasUnsafeWrapper(item)) return true;
  if (!onlyHasTypes([paragraph], ['paragraph']) || !onlyHasTypes(lists, LIST_TYPES)) return true;
  if (isUnsafeNestedParagraph(paragraph)) return true;
  if (renderParagraph(paragraph).includes('\n')) return true;

  return lists.some(
    (list, index) =>
      list.type === lists[index - 1]?.type || isUnsafeList(list) || startsWithEmptyItem(list),
  );
}

/**
 * `- a` above an indented `- ` round-trips here, but the dashboard's `marked`
 * reads the second line as a heading underline. Expects an already safe list.
 */
function startsWithEmptyItem(list) {
  const [firstItem] = childrenOf(list);
  const [paragraph] = childrenOf(firstItem);
  return renderParagraph(paragraph) === '';
}

function isUnsafeBlockquote(node) {
  const children = childrenOf(node);
  return (
    hasUnsafeWrapper(node) ||
    children.length !== 1 ||
    !onlyHasTypes(children, ['paragraph']) ||
    isUnsafeNestedParagraph(children[0])
  );
}

/** Checks for a paragraph whose container trims it and always reads it back. */
function isUnsafeNestedParagraph(paragraph) {
  return (
    // Reads back holding an empty text run, which is not an accepted loss here.
    childrenOf(paragraph).length === 0 ||
    isUnsafeParagraph(paragraph) ||
    hasEdgeWhitespace(renderParagraph(paragraph))
  );
}

function isUnsafeCodeBlock(node) {
  const children = childrenOf(node);
  if (hasUnsafeWrapper(node, CODE_BLOCK_ATTRS)) return true;
  if (children.length === 0) return false;
  if (children.length > 1 || !onlyHasTypes(children, ['text'])) return true;

  const [run] = children;
  const text = textOf(run);
  return (
    isUnsafeText(run) ||
    marksOf(run).length > 0 ||
    text === '' ||
    text.includes('\n\n') ||
    text.startsWith('\n') ||
    text.endsWith('\n')
  );
}
```

I made these choices where the definition was open:

- **Empty nested paragraphs:** the gate refuses a list item or blockquote whose paragraph has no `content` at all. It would read back with an empty text run, and that isn't one of your four accepted losses. A paragraph holding a single `text: ''` run is still accepted there, subject to the other rules. If Jira often stores empty list items without content and you'd rather accept them, remove the `childrenOf(paragraph).length === 0` check in `isUnsafeNestedParagraph`.
- **Code runs split by an empty run:** two code runs with only an empty unmarked run between them are refused. Their backticks would touch and read back as one span.
- **Marks on non-text nodes:** marks such as alignment on a paragraph are refused, because the writer would drop them.
- **Extremely deep nesting:** rendering and the gate are recursive, so a document nested thousands of levels deep could overflow the stack. That is the one exception to "never throws".