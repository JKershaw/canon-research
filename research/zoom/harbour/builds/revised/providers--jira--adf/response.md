I haven't run this module or tested it against your project.

```js
// Converts between Jira's ADF (Atlassian Document Format) and Markdown, and
// decides whether a stored ADF document survives being read, edited and
// rewritten. Everything here is pure.
//
// The three parts depend on each other: the renderer escapes whatever the
// parser would otherwise treat as markup, and the write gate accepts only what
// the parser can emit again. A change to one usually needs a change to the rest.

import { ASCII_PUNCTUATION, markdownEscapeRegex } from '../../utils/markdown-escapes.js';

const FENCE = '```';

const ESCAPABLE_CHAR = new RegExp(`^(?:${ASCII_PUNCTUATION})$`);

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function childrenOf(node) {
  return Array.isArray(node.content) ? node.content : [];
}

function textOf(node) {
  return typeof node.text === 'string' ? node.text : '';
}

function marksOf(node) {
  return Array.isArray(node.marks) ? node.marks.filter(isObject) : [];
}

function isList(node) {
  return isObject(node) && (node.type === 'bulletList' || node.type === 'orderedList');
}

function stripTrailingNewlines(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === '\n') end--;
  return text.slice(0, end);
}

function hasEdgeWhitespace(text) {
  return /^\s|\s$/.test(text);
}

// ---------------------------------------------------------------------------
// ADF to Markdown
// ---------------------------------------------------------------------------

/**
 * Renders an ADF document as trimmed Markdown.
 *
 * @param {object|null|undefined} doc
 * @returns {string}
 */
export function adfToMarkdown(doc) {
  if (!isObject(doc)) return '';
  return renderNodes(childrenOf(doc)).trim();
}

function renderNodes(nodes) {
  let out = '';
  for (const node of nodes) out += renderNode(node);
  return out;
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
      return firstString(node.attrs?.text, node.attrs?.shortName);
    case 'inlineCard':
      return firstString(node.attrs?.url);
    case 'blockCard': {
      const url = firstString(node.attrs?.url);
      return url === '' ? '' : `${url}\n\n`;
    }
    case 'paragraph':
      return `${renderParagraph(node)}\n\n`;
    case 'heading':
      return `${'#'.repeat(headingLevel(node))} ${renderNodes(childrenOf(node))}\n\n`;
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
      return renderNodes(childrenOf(node));
  }
}

function firstString(...candidates) {
  return candidates.find((value) => typeof value === 'string' && value !== '') ?? '';
}

function renderMention(node) {
  const text = firstString(node.attrs?.text);
  if (text !== '') return text;

  const id = node.attrs?.id;
  const hasId = (typeof id === 'string' && id !== '') || typeof id === 'number';
  return hasId ? `@${id}` : '';
}

function headingLevel(node) {
  const raw = node.attrs?.level;
  const level =
    typeof raw === 'number' || typeof raw === 'string' ? Math.trunc(Number(raw)) : NaN;
  return Number.isNaN(level) ? 1 : Math.min(6, Math.max(1, level));
}

function renderText(node) {
  const marks = marksOf(node);
  const isCode = marks.some((mark) => mark.type === 'code');

  // Code is always innermost, because its content cannot hold other markup.
  let out = isCode ? renderCodeSpan(textOf(node)) : escapeInline(textOf(node));

  for (const mark of marks) {
    switch (mark.type) {
      case 'strong':
        out = `**${out}**`;
        break;
      case 'em':
        out = `_${out}_`;
        break;
      case 'strike':
        out = `~~${out}~~`;
        break;
      case 'link':
        out = `[${out}](${escapeHref(mark.attrs?.href)})`;
        break;
      default:
        break;
    }
  }
  return out;
}

function escapeInline(text) {
  return text.replace(/[\\[\]`*_~]/g, '\\$&');
}

function escapeHref(href) {
  return typeof href === 'string' ? href.replace(/[\\()]/g, '\\$&') : '';
}

function renderCodeSpan(text) {
  let longestRun = 0;
  for (const [run] of text.matchAll(/`+/g)) longestRun = Math.max(longestRun, run.length);

  const fence = '`'.repeat(longestRun + 1);
  const touchesFence = text.startsWith('`') || text.endsWith('`');
  // The parser strips one space per side from such content, so add a spare pair.
  const pad = touchesFence || isSpacePadded(text) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

// True when a code span's content has a space on each side that the parser
// would strip. Content made only of spaces and newlines is left alone.
function isSpacePadded(text) {
  return text.startsWith(' ') && text.endsWith(' ') && /[^ \n]/.test(text);
}

function renderParagraph(node) {
  return renderNodes(childrenOf(node)).split('\n').map(neutraliseLine).join('\n');
}

// Escapes a paragraph line that would otherwise open a block.
function neutraliseLine(line) {
  if (/^\s*\d+\.\s/.test(line)) return line.replace('.', '\\.');

  const opensBlock =
    /^#{1,6}(?:\s|$)/.test(line) ||
    /^\s*-{3,}\s*$/.test(line) ||
    /^\s*[>*-]\s/.test(line);
  return opensBlock ? line.replace(/\S/, '\\$&') : line;
}

function renderList(list) {
  const ordered = list.type === 'orderedList';
  return childrenOf(list)
    .filter(isObject)
    .map((item, index) => {
      // A stray non-item child is shown as though it had been wrapped in one.
      const children = item.type === 'listItem' ? childrenOf(item) : [item];
      return renderListItem(children, ordered ? `${index + 1}. ` : '- ');
    })
    .join('\n');
}

function renderListItem(children, marker) {
  const firstList = children.findIndex(isList);
  if (firstList === -1) return marker + renderNodes(children).trim();

  let out = marker + renderNodes(children.slice(0, firstList)).trim();
  for (const child of children.slice(firstList)) {
    // Newlines only: a trailing space may belong to an empty nested item's marker.
    const body = stripTrailingNewlines(renderNode(child));
    if (body === '') continue;
    out += (isList(child) ? '\n' : '\n\n') + indentLines(body, marker.length);
  }
  return out;
}

function indentLines(text, width) {
  const indent = ' '.repeat(width);
  return text
    .split('\n')
    .map((line) => (line === '' ? line : indent + line))
    .join('\n');
}

function renderCodeBlock(node) {
  const language = firstString(node.attrs?.language);
  const body = stripTrailingNewlines(plainText(node));
  const opening = `${FENCE}${language}\n`;
  return body === '' ? `${opening}${FENCE}` : `${opening}${body}\n${FENCE}`;
}

function plainText(node) {
  if (!isObject(node)) return '';
  let out = textOf(node);
  for (const child of childrenOf(node)) out += plainText(child);
  return out;
}

function renderBlockquote(node) {
  return renderNodes(childrenOf(node))
    .trim()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Markdown to ADF: blocks
// ---------------------------------------------------------------------------

/**
 * Parses Markdown into an ADF document. Unsupported syntax becomes plain text.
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
    parseFence(block) ??
    parseHeading(block) ??
    parseRule(block) ??
    parseBlockquote(block) ??
    parseList(block) ??
    parseParagraph(block.split('\n'))
  );
}

function isFenceBlock(block) {
  return block.startsWith(FENCE) && block.includes('\n');
}

function parseFence(block) {
  if (!isFenceBlock(block)) return null;

  const [opening, ...bodyLines] = block.split('\n');
  // Only the last line can close the fence, so backtick lines in the body are safe.
  if (/^```\s*$/.test(bodyLines[bodyLines.length - 1])) bodyLines.pop();

  const language = opening.slice(FENCE.length).trim();
  const body = bodyLines.join('\n');

  const node = { type: 'codeBlock' };
  if (language !== '') node.attrs = { language };
  node.content = body === '' ? [] : [{ type: 'text', text: body }];
  return node;
}

function parseHeading(block) {
  const match = /^(#{1,6})\s+(\S[^]*)$/.exec(block);
  if (!match) return null;
  return {
    type: 'heading',
    attrs: { level: match[1].length },
    content: parseInline(match[2]),
  };
}

function parseRule(block) {
  return !block.includes('\n') && /^\s*-{3,}\s*$/.test(block) ? { type: 'rule' } : null;
}

function parseBlockquote(block) {
  const prefix = /^\s*>\s/;
  const lines = block.split('\n');
  if (!lines.every((line) => prefix.test(line))) return null;
  return {
    type: 'blockquote',
    content: [parseParagraph(lines.map((line) => line.replace(prefix, '')))],
  };
}

function parseParagraph(lines) {
  const content = [];
  lines.forEach((line, index) => {
    if (index > 0) content.push({ type: 'hardBreak' });
    for (const node of parseInline(line)) content.push(node);
  });
  return { type: 'paragraph', content };
}

function parseList(block) {
  const lists = parseListLines(block.split('\n'));
  return lists?.length === 1 ? lists[0] : null;
}

// Parses lines that must all be list items. Returns the lists they form, with a
// new list at each change of kind, or null if any line at any depth is not an item.
function parseListLines(lines) {
  const lists = [];
  let index = 0;

  while (index < lines.length) {
    const match = /^(\s*)([-*]|\d+\.)(\s+)([^]*)$/.exec(lines[index]);
    if (!match) return null;
    index++;

    const [, indent, marker, gap, text] = match;
    const contentColumn = indent.length + marker.length + Math.min(gap.length, 5);

    const nestedLines = [];
    while (index < lines.length && indentWidth(lines[index]) >= contentColumn) {
      nestedLines.push(lines[index].slice(contentColumn));
      index++;
    }
    const nestedLists = parseListLines(nestedLines);
    if (nestedLists === null) return null;

    const item = {
      type: 'listItem',
      content: [{ type: 'paragraph', content: parseInline(text) }, ...nestedLists],
    };

    const type = marker === '-' || marker === '*' ? 'bulletList' : 'orderedList';
    const current = lists[lists.length - 1];
    if (current?.type === type) current.content.push(item);
    else lists.push({ type, content: [item] });
  }

  return lists;
}

function indentWidth(line) {
  return /^\s*/.exec(line)[0].length;
}

// ---------------------------------------------------------------------------
// Markdown to ADF: inline
// ---------------------------------------------------------------------------

function parseInline(source) {
  if (source === '') return [{ type: 'text', text: '' }];

  const nodes = [];
  let literal = '';
  let index = 0;

  while (index < source.length) {
    if (isEscapeAt(source, index)) {
      literal += source[index + 1];
      index += 2;
      continue;
    }

    const construct = matchConstruct(source, index);
    if (construct) {
      if (literal !== '') nodes.push({ type: 'text', text: literal });
      literal = '';
      nodes.push({ type: 'text', text: construct.text, marks: [construct.mark] });
      index = construct.end;
      continue;
    }

    // An unclosed backtick run is literal as a whole, so that its tail is not
    // retried as a shorter opener. Any other failure gives up one character.
    const width = source[index] === '`' ? backtickRunLength(source, index) : 1;
    literal += source.slice(index, index + width);
    index += width;
  }

  if (literal !== '') nodes.push({ type: 'text', text: literal });
  return nodes;
}

// Returns { text, mark, end } for a construct opening at `start`, or null.
function matchConstruct(source, start) {
  switch (source[start]) {
    case '[':
      return matchLink(source, start);
    case '`':
      return matchCodeSpan(source, start);
    case '*':
      return source[start + 1] === '*'
        ? matchDoubled(source, start, '*', 'strong')
        : matchStarEm(source, start);
    case '~':
      return source[start + 1] === '~' ? matchDoubled(source, start, '~', 'strike') : null;
    case '_':
      return matchUnderscoreEm(source, start);
    default:
      return null;
  }
}

function matchLink(source, start) {
  const textEnd = findUnescaped(source, start + 1, ']');
  if (textEnd === -1 || source[textEnd + 1] !== '(') return null;

  const hrefStart = textEnd + 2;
  const hrefEnd = findUnescaped(source, hrefStart, ')');
  if (hrefEnd === -1) return null;

  const href = source.slice(hrefStart, hrefEnd).replace(/\\([\\()])/g, '$1');
  return {
    text: unescapeInline(source.slice(start + 1, textEnd)),
    mark: { type: 'link', attrs: { href } },
    end: hrefEnd + 1,
  };
}

function matchCodeSpan(source, start) {
  const width = backtickRunLength(source, start);
  const contentStart = start + width;

  let close = source.indexOf('`', contentStart);
  while (close !== -1) {
    const closeWidth = backtickRunLength(source, close);
    if (closeWidth === width) {
      const content = source.slice(contentStart, close);
      return {
        text: isSpacePadded(content) ? content.slice(1, -1) : content,
        mark: { type: 'code' },
        end: close + width,
      };
    }
    close = source.indexOf('`', close + closeWidth);
  }
  return null;
}

// Matches `**strong**` and `~~strike~~`. The first unescaped delimiter character
// has to be the closing pair: a lone one, or an empty run, fails the match.
function matchDoubled(source, start, char, type) {
  const contentStart = start + 2;
  const close = findUnescaped(source, contentStart, char);
  if (close === -1 || close === contentStart || source[close + 1] !== char) return null;
  return {
    text: unescapeInline(source.slice(contentStart, close)),
    mark: { type },
    end: close + 2,
  };
}

function matchUnderscoreEm(source, start) {
  const close = findUnescaped(source, start + 1, '_');
  if (close === -1 || close === start + 1) return null;
  return {
    text: unescapeInline(source.slice(start + 1, close)),
    mark: { type: 'em' },
    end: close + 1,
  };
}

// `*text*` is stored as em and later rendered as `_text_`, so it is accepted
// only where the underscore form would also be read as emphasis elsewhere.
function matchStarEm(source, start) {
  const close = findUnescaped(source, start + 1, '*[`_~');
  if (close === -1 || source[close] !== '*') return null;

  const content = source.slice(start + 1, close);
  if (content === '' || hasEdgeWhitespace(content)) return null;
  if (!isWordBoundary(source[start - 1]) || !isWordBoundary(source[close + 1])) return null;

  return { text: unescapeInline(content), mark: { type: 'em' }, end: close + 1 };
}

// Takes a single UTF-16 code unit, or undefined at the string edge. Half of a
// surrogate pair matches none of these classes, so it counts as word text.
function isWordBoundary(unit) {
  return unit === undefined || /^[\s\p{P}\p{S}]$/u.test(unit);
}

function backtickRunLength(source, start) {
  let end = start;
  while (source[end] === '`') end++;
  return end - start;
}

function isEscapeAt(source, index) {
  return (
    source[index] === '\\' &&
    index + 1 < source.length &&
    ESCAPABLE_CHAR.test(source[index + 1])
  );
}

// Index of the first unescaped character that appears in `chars`, or -1.
function findUnescaped(source, from, chars) {
  let index = from;
  while (index < source.length) {
    if (isEscapeAt(source, index)) {
      index += 2;
    } else if (chars.includes(source[index])) {
      return index;
    } else {
      index++;
    }
  }
  return -1;
}

function unescapeInline(text) {
  return text.replace(markdownEscapeRegex(), '$1');
}

// ---------------------------------------------------------------------------
// The write gate
// ---------------------------------------------------------------------------

const WRITABLE_MARKS = new Set(['strong', 'em', 'strike', 'code', 'link']);

// The one attribute each node or mark type may carry, besides `localId`.
// Types not listed here may carry none.
const ATTR_RULES = new Map([
  [
    'heading',
    {
      key: 'level',
      required: true,
      isValid: (value) => Number.isInteger(value) && value >= 1 && value <= 6,
    },
  ],
  [
    'codeBlock',
    {
      key: 'language',
      isValid: (value) =>
        typeof value === 'string' &&
        value !== '' &&
        value === value.trim() &&
        !value.includes('\n'),
    },
  ],
  ['orderedList', { key: 'order', allowEmpty: true, isValid: (value) => value === 1 }],
  [
    'link',
    {
      key: 'href',
      required: true,
      isValid: (value) => typeof value === 'string' && !value.includes('\n'),
    },
  ],
]);

/**
 * The write gate. True means `markdownToAdf(adfToMarkdown(doc))` would not
 * reproduce `doc`, so overwriting it would lose content.
 *
 * Four losses are accepted on purpose: an empty unmarked run beside a marked
 * one, an ordered list's `{}` or `{ order: 1 }`, `localId`, and a top-level
 * empty paragraph that is not the first block.
 *
 * @param {object|null|undefined} doc
 * @returns {boolean}
 */
export function adfHasUnrenderableContent(doc) {
  if (!isObject(doc)) return false;

  const blocks = childrenOf(doc);
  if (!blocks.every(isWritableBlock)) return true;

  // The final trim would eat whitespace belonging to the first or last block.
  return hasEdgeWhitespace(stripTrailingNewlines(renderNodes(blocks)));
}

function isWritableBlock(node) {
  if (!isObject(node)) return false;

  switch (node.type) {
    case 'paragraph':
      return isWritableParagraph(node) && !isFenceBlock(renderParagraph(node));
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

function hasWritableAttrs(node) {
  const rule = ATTR_RULES.get(node.type);
  if (node.attrs === undefined) return !rule?.required;
  if (!isObject(node.attrs)) return false;

  const allKeys = Object.keys(node.attrs);
  const keys = allKeys.filter((key) => key !== 'localId');
  if (keys.length === 0) {
    if (rule?.required) return false;
    return allKeys.length > 0 || rule?.allowEmpty === true;
  }
  return keys.length === 1 && keys[0] === rule?.key && rule.isValid(node.attrs[rule.key]);
}

// Only text can carry marks in Markdown. Marks on anything else, such as an
// alignment mark on a paragraph, would be lost.
function hasWritableShell(node) {
  return hasWritableAttrs(node) && marksOf(node).length === 0;
}

function isWritableLeaf(node) {
  return hasWritableShell(node) && childrenOf(node).length === 0;
}

function isWritableText(node) {
  if (!hasWritableAttrs(node) || childrenOf(node).length > 0) return false;

  const marks = marksOf(node);
  if (marks.length === 0) return true;
  if (marks.length > 1) return false;

  const [mark] = marks;
  if (!WRITABLE_MARKS.has(mark.type) || !hasWritableAttrs(mark)) return false;
  return textOf(node) !== '' || mark.type === 'link';
}

function areWritableRuns(runs, { allowHardBreak }) {
  let previous = null;
  // Like `previous`, but skipping empty unmarked runs. They render as nothing,
  // so code runs on either side of one still end up touching.
  let previousVisible = null;

  for (const run of runs) {
    if (!isObject(run)) return false;

    if (run.type === 'hardBreak') {
      if (!allowHardBreak || !isWritableLeaf(run)) return false;
      previous = 'hardBreak';
      previousVisible = 'hardBreak';
      continue;
    }

    if (run.type !== 'text' || !isWritableText(run)) return false;

    const kind = marksOf(run)[0]?.type ?? 'unmarked';
    if (kind === 'unmarked' && previous === 'unmarked') return false;
    if (kind === 'code' && previousVisible === 'code') return false;

    previous = kind;
    if (kind !== 'unmarked' || textOf(run) !== '') previousVisible = kind;
  }
  return true;
}

function isWritableParagraph(node) {
  const runs = childrenOf(node);
  if (!hasWritableShell(node) || !areWritableRuns(runs, { allowHardBreak: true })) return false;
  // A newline inside a run would come back as a hardBreak.
  if (runs.some((run) => textOf(run).includes('\n'))) return false;

  const rendered = renderParagraph(node);
  return !rendered.includes('\n\n') && !rendered.startsWith('\n') && !rendered.endsWith('\n');
}

function isWritableHeading(node) {
  const runs = childrenOf(node);
  if (!hasWritableShell(node) || !areWritableRuns(runs, { allowHardBreak: false })) return false;

  const rendered = renderNodes(runs);
  return rendered !== '' && !hasEdgeWhitespace(rendered) && !rendered.includes('\n\n');
}

function isWritableList(node) {
  const items = childrenOf(node);
  return hasWritableShell(node) && items.length > 0 && items.every(isWritableListItem);
}

function isWritableListItem(node) {
  if (!isObject(node) || node.type !== 'listItem' || !hasWritableShell(node)) return false;

  const [paragraph, ...lists] = childrenOf(node);
  if (!isObject(paragraph) || paragraph.type !== 'paragraph') return false;
  if (!isWritableParagraph(paragraph)) return false;

  const rendered = renderParagraph(paragraph);
  if (rendered.includes('\n') || hasEdgeWhitespace(rendered)) return false;

  return lists.every(
    (list, index) =>
      isList(list) &&
      isWritableList(list) &&
      // Neighbouring lists of one kind would be read back as a single list.
      list.type !== lists[index - 1]?.type &&
      !startsWithEmptyItem(list),
  );
}

// An empty first item leaves a bare `-` under the parent's text. That does
// round-trip here, but `marked` takes it for a heading underline.
function startsWithEmptyItem(list) {
  const [firstItem] = childrenOf(list);
  const [paragraph] = childrenOf(firstItem);
  return renderParagraph(paragraph) === '';
}

function isWritableBlockquote(node) {
  const children = childrenOf(node);
  if (!hasWritableShell(node) || children.length !== 1) return false;

  const [paragraph] = children;
  return (
    isObject(paragraph) &&
    paragraph.type === 'paragraph' &&
    isWritableParagraph(paragraph) &&
    !hasEdgeWhitespace(renderParagraph(paragraph))
  );
}

function isWritableCodeBlock(node) {
  const runs = childrenOf(node);
  if (!hasWritableShell(node) || runs.length > 1) return false;
  if (runs.length === 0) return true;

  const [run] = runs;
  if (!isObject(run) || run.type !== 'text' || !isWritableLeaf(run)) return false;

  const text = textOf(run);
  return (
    text !== '' && !text.includes('\n\n') && !text.startsWith('\n') && !text.endsWith('\n')
  );
}
```

I made these choices where the definition was open:

- **Marks on non-text nodes are refused by the gate.** An example is Jira's alignment mark on a paragraph. They would be lost on rewrite, and they aren't among the four accepted losses.
- **Two code runs with an empty unmarked run between them are refused.** The empty run renders as nothing, so the backticks would touch and misparse.
- **The code-fence check applies only to top-level paragraphs.** Inside a blockquote, the `> ` prefix already prevents a misread.
- **A paragraph with `content: []` in a list item or blockquote is accepted.** It reads back as a single empty text node. I treated the two as equivalent, since your rules don't refuse it.
- **Empty children after an item's first nested list are skipped.** This applies to reading only and avoids stray blank lines.