I haven't run or tested this module. The write gate does the actual round trip and compares the results, so it can't drift from the renderer and parser.

```js
/**
 * Conversion between Jira's ADF (Atlassian Document Format) and Markdown.
 *
 * The renderer accepts any ADF and degrades gracefully, because reads must
 * always work. The parser emits only a small, Jira-valid ADF subset. The write
 * gate runs the real round trip and compares the result with the original, so
 * it cannot drift out of step with either of them.
 *
 * All exports are pure and never throw.
 */

import { isDeepStrictEqual } from 'node:util';

import { ASCII_PUNCTUATION, markdownEscapeRegex } from '../../utils/markdown-escapes.js';

/** Nesting bound, so hostile input cannot overflow the stack. */
const MAX_DEPTH = 100;

const LIST_TYPES = new Set(['bulletList', 'orderedList']);

const INLINE_TYPES = new Set([
  'text',
  'hardBreak',
  'mention',
  'emoji',
  'inlineCard',
  'date',
  'status',
  'placeholder',
  'mediaInline',
  'inlineExtension',
]);

const ESCAPABLE = new RegExp(`^(?:${ASCII_PUNCTUATION})$`);
const WORD = /[\p{L}\p{N}]/u;

const isEscapable = (ch) => ch !== undefined && ESCAPABLE.test(ch);
const isWord = (ch) => ch !== undefined && WORD.test(ch);
const isSpace = (ch) => ch === undefined || /\s/.test(ch);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nodesOf = (value) => (Array.isArray(value) ? value.filter(isObject) : []);
const attrsOf = (node) => (isObject(node.attrs) ? node.attrs : {});
const str = (value) => (typeof value === 'string' ? value : '');

// ---------------------------------------------------------------------------
// ADF -> Markdown
// ---------------------------------------------------------------------------

/**
 * Render an ADF document to Markdown. Nodes with no Markdown equivalent are
 * rendered as readable approximations.
 *
 * @param {object|null|undefined} doc
 * @returns {string}
 */
export function adfToMarkdown(doc) {
  if (!isObject(doc)) return '';
  return renderBlocks(nodesOf(doc.content), 0).trim();
}

/** Render sibling blocks. `tight` lets a list directly follow a paragraph. */
function renderBlocks(nodes, depth, tight = false) {
  if (depth > MAX_DEPTH) return '';

  let out = '';
  let previousType = null;
  let alternate = false;

  for (const node of nodes) {
    // Adjacent lists of one type would merge, so alternate their markers.
    const adjacentList = LIST_TYPES.has(node.type) && node.type === previousType;
    const useAlternate = adjacentList && !alternate;
    const rendered = renderBlock(node, depth, useAlternate);
    if (rendered === '') continue;

    if (out !== '') {
      // Only a non-empty item numbered 1, or a bullet, can interrupt a paragraph.
      const canInterrupt =
        tight &&
        previousType === 'paragraph' &&
        LIST_TYPES.has(node.type) &&
        /^(?:[-*]|1[.)]) /.test(rendered);
      out += canInterrupt ? '\n' : '\n\n';
    }
    out += rendered;
    previousType = node.type;
    alternate = useAlternate;
  }
  return out;
}

function renderBlock(node, depth, alternate) {
  const attrs = attrsOf(node);
  const children = nodesOf(node.content);

  switch (node.type) {
    case 'paragraph':
      return renderParagraph(children);
    case 'heading':
      return renderHeading(attrs, children);
    case 'bulletList':
    case 'orderedList':
      return renderList(node, depth, alternate);
    case 'codeBlock':
      return renderCodeBlock(attrs, children);
    case 'blockquote':
    case 'panel':
      return quote(renderBlocks(children, depth + 1));
    case 'rule':
      return '---';
    case 'table':
      return renderTable(children, depth);
    case 'taskList':
    case 'decisionList':
      return renderTaskList(children, depth);
    case 'expand':
    case 'nestedExpand': {
      const title = str(attrs.title).trim();
      const heading = title
        ? renderParagraph([{ type: 'text', text: title, marks: [{ type: 'strong' }] }])
        : '';
      return [heading, renderBlocks(children, depth + 1)].filter(Boolean).join('\n\n');
    }
    case 'media':
      return attachmentLabel(attrs);
    case 'blockCard':
    case 'embedCard':
      return escapeLineStarts(escapeText(str(attrs.url)));
    case 'extension':
      return `(extension: ${escapeText(str(attrs.extensionKey) || 'unknown')})`;
    default:
      if (INLINE_TYPES.has(node.type)) return renderParagraph([node]);
      return renderUnknown(children, depth);
  }
}

function renderUnknown(children, depth) {
  return children.some((child) => INLINE_TYPES.has(child.type))
    ? renderParagraph(children)
    : renderBlocks(children, depth + 1);
}

function renderParagraph(children) {
  return escapeLineStarts(trimBlanks(renderInline(children, '\\\n')));
}

function renderHeading(attrs, children) {
  const level = Number.isInteger(attrs.level) ? Math.min(6, Math.max(1, attrs.level)) : 1;
  // A heading is a single line, and trailing hashes would read as a closing run.
  const text = trimBlanks(renderInline(children, ' ')).replace(/(^|\s)(#+)$/, '$1\\$2');
  return text ? `${'#'.repeat(level)} ${text}` : '#'.repeat(level);
}

function renderList(node, depth, alternate) {
  const ordered = node.type === 'orderedList';
  const { order } = attrsOf(node);
  const start = Number.isInteger(order) && order >= 0 ? order : 1;

  return nodesOf(node.content)
    .map((item, index) => {
      const marker = ordered
        ? `${start + index}${alternate ? ')' : '.'}`
        : alternate
          ? '*'
          : '-';
      return renderItem(marker, renderBlocks(nodesOf(item.content), depth + 1, true));
    })
    .join('\n');
}

function renderItem(marker, body) {
  if (body === '') return marker;
  const indented = indent(body, marker.length + 1);
  // Paragraph text is escaped, so a leading marker here is a real nested list.
  // It goes on its own line: "- - x" is hard to read and can look like a rule.
  if (/^(?:[-*]|\d+[.)])(?:\s|$)/.test(body)) return `${marker}\n${indented}`;
  return `${marker} ${indented.slice(marker.length + 1)}`;
}

function renderCodeBlock(attrs, children) {
  const text = children.map((child) => str(child.text)).join('');
  const language = /^[^\s`]+$/.test(str(attrs.language)) ? attrs.language : '';
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(text) + 1));
  return `${fence}${language}\n${text === '' ? '' : `${text}\n`}${fence}`;
}

function renderTable(rows, depth) {
  const cells = rows.map((row) =>
    nodesOf(row.content).map((cell) =>
      renderBlocks(nodesOf(cell.content), depth + 1)
        .replace(/\\?\n\s*/g, ' ')
        .replace(/\|/g, '\\|')
    )
  );
  const width = cells.reduce((max, row) => Math.max(max, row.length), 0);
  if (width === 0) return '';

  const line = (row) =>
    `| ${Array.from({ length: width }, (_, index) => row[index] ?? '').join(' | ')} |`;
  const separator = line(Array.from({ length: width }, () => '---'));
  return [line(cells[0]), separator, ...cells.slice(1).map(line)].join('\n');
}

function renderTaskList(items, depth) {
  if (depth > MAX_DEPTH) return '';
  return items
    .map((item) => {
      if (item.type === 'taskList') return indent(renderTaskList(nodesOf(item.content), depth + 1), 2);
      const body = renderUnknown(nodesOf(item.content), depth);
      if (item.type === 'decisionItem') return renderItem('-', body);
      const box = attrsOf(item).state === 'DONE' ? '[x]' : '[ ]';
      return `- ${box} ${indent(body, 2).trimStart()}`.trimEnd();
    })
    .filter(Boolean)
    .join('\n');
}

function renderInline(nodes, lineBreak) {
  let out = '';
  for (const node of mergeText(nodes)) {
    let piece;
    if (node.type === 'text') piece = renderText(node);
    else if (node.type === 'hardBreak') piece = lineBreak;
    else piece = escapeText(inlineFallback(node, 0));

    // "!" directly before a link would turn it into image syntax.
    if (piece.startsWith('[') && out.endsWith('!')) out = `${out.slice(0, -1)}\\!`;
    out += piece;
  }
  // A break at the end of a block shows nothing, and would leave a stray "\".
  return out.replace(/(?:\\\n)+$/, '');
}

function renderText(node) {
  const text = flattenNewlines(str(node.text));
  if (text === '') return '';

  const marks = new Map(nodesOf(node.marks).map((mark) => [mark.type, mark]));
  let lead = '';
  let trail = '';
  let body;

  if (marks.has('code')) {
    body = codeSpan(text);
  } else if (marks.has('strong') || marks.has('em') || marks.has('strike')) {
    // Delimiters must touch non-space characters, so move edge spaces outside.
    const core = text.trim();
    if (core === '') return text;
    const offset = text.indexOf(core);
    lead = text.slice(0, offset);
    trail = text.slice(offset + core.length);
    body = escapeText(core);
  } else {
    body = escapeText(text);
  }

  if (marks.has('em')) body = `*${body}*`;
  if (marks.has('strong')) body = `**${body}**`;
  if (marks.has('strike')) body = `~~${body}~~`;

  const href = marks.has('link') ? str(attrsOf(marks.get('link')).href) : '';
  if (href) body = `[${body}](${renderHref(href)})`;

  return lead + body + trail;
}

/** Plain-text stand-in for inline nodes Markdown cannot express. */
function inlineFallback(node, depth) {
  if (depth > MAX_DEPTH) return '';
  const attrs = attrsOf(node);
  switch (node.type) {
    case 'mention':
      return str(attrs.text) || `@${str(attrs.id) || 'unknown'}`;
    case 'emoji':
      return str(attrs.text) || str(attrs.shortName);
    case 'inlineCard':
      return str(attrs.url);
    case 'date':
      return formatDate(attrs.timestamp);
    case 'status':
    case 'placeholder':
      return flattenNewlines(str(attrs.text));
    case 'mediaInline':
      return '(attachment)';
    default:
      return flattenNewlines(
        str(node.text) ||
          str(attrs.text) ||
          nodesOf(node.content)
            .map((child) => inlineFallback(child, depth + 1))
            .join('')
      );
  }
}

function formatDate(timestamp) {
  if (typeof timestamp !== 'string' && typeof timestamp !== 'number') return '';
  const date = new Date(Number(timestamp));
  return Number.isNaN(date.getTime()) ? String(timestamp) : date.toISOString().slice(0, 10);
}

function attachmentLabel(attrs) {
  const name = flattenNewlines(str(attrs.alt)).trim();
  return name ? `(attachment: ${escapeText(name)})` : '(attachment)';
}

function codeSpan(text) {
  const fence = '`'.repeat(longestBacktickRun(text) + 1);
  const spacePadded = text.startsWith(' ') && text.endsWith(' ') && /[^ ]/.test(text);
  const pad = text.startsWith('`') || text.endsWith('`') || spacePadded ? ' ' : '';
  return fence + pad + text + pad + fence;
}

function renderHref(href) {
  const url = href.replace(/[\r\n]+/g, '%0A');
  return /[\s<>]/.test(url)
    ? `<${url.replace(/[\\<>]/g, '\\$&')}>`
    : url.replace(/[\\()]/g, '\\$&');
}

/**
 * Escape inline syntax. Underscores inside words and lone tildes are left
 * alone, because the parser never treats them as delimiters.
 */
function escapeText(text) {
  return text.replace(/[\\`*[\]_~]/g, (ch, index) => {
    const before = text[index - 1];
    const after = text[index + 1];
    if (ch === '_' && isWord(before) && isWord(after)) return ch;
    if (ch === '~' && before && after && before !== '~' && after !== '~') return ch;
    return `\\${ch}`;
  });
}

/** Escape text that would start a block at the beginning of a line. */
function escapeLineStarts(text) {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/^(\s*)(?=#{1,6}(?:\s|$)|[-+](?:\s|$)|>|(?:-\s*){3,}$)/, '$1\\')
        .replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
    )
    .join('\n');
}

function longestBacktickRun(text) {
  return (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
}

const flattenNewlines = (text) => text.replace(/[ \t]*[\r\n]+[ \t]*/g, ' ');
const trimBlanks = (text) => text.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');

function indent(text, width) {
  const pad = ' '.repeat(width);
  return text
    .split('\n')
    .map((line) => (line === '' ? '' : pad + line))
    .join('\n');
}

function quote(text) {
  return text
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

/** Drop empty text nodes and join neighbours carrying identical marks. */
function mergeText(nodes) {
  const out = [];
  for (const node of nodes) {
    if (node.type !== 'text') {
      out.push(node);
      continue;
    }
    if (node.text === '') continue;
    const previous = out.at(-1);
    if (
      previous?.type === 'text' &&
      typeof previous.text === 'string' &&
      typeof node.text === 'string' &&
      isDeepStrictEqual(previous.marks ?? [], node.marks ?? [])
    ) {
      out[out.length - 1] = { ...previous, text: previous.text + node.text };
    } else {
      out.push(node);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Markdown -> ADF: blocks
// ---------------------------------------------------------------------------

const BLANK = /^[ \t]*$/;
const HEADING = /^[ \t]*(#{1,6})(?:[ \t]+(.*))?$/s;
const RULE = /^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE = /^[ \t]*> ?/;
const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/s;
const ITEM = /^[ \t]*([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/s;
const TABLE_ROW = /^[ \t]*\|/;

/**
 * Parse Markdown into ADF. Unsupported syntax is kept as plain text.
 *
 * @param {string|null|undefined} markdown
 * @returns {{ type: 'doc', version: 1, content: Array }}
 */
export function markdownToAdf(markdown) {
  const lines = str(markdown).split(/\r\n?|\n/);
  return { type: 'doc', version: 1, content: parseBlocks(lines, 0) };
}

/**
 * Parse lines into blocks. Below the top level (depth > 0) ADF does not allow
 * headings, rules or blockquotes, so there they stay plain text.
 */
function parseBlocks(lines, depth) {
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (BLANK.test(line)) {
      index += 1;
      continue;
    }

    const fence = matchFence(line);
    if (fence) {
      const result = parseCodeBlock(lines, index, fence);
      blocks.push(result.node);
      index = result.next;
      continue;
    }

    if (depth === 0) {
      const heading = HEADING.exec(line);
      if (heading) {
        const text = trimBlanks((heading[2] ?? '').replace(/(^|[ \t])#+[ \t]*$/, '$1'));
        blocks.push({
          type: 'heading',
          attrs: { level: heading[1].length },
          content: parseInline(text),
        });
        index += 1;
        continue;
      }
      if (RULE.test(line)) {
        blocks.push({ type: 'rule' });
        index += 1;
        continue;
      }
      if (QUOTE.test(line)) {
        const result = parseQuote(lines, index, depth);
        blocks.push(result.node);
        index = result.next;
        continue;
      }
    }

    if (depth < MAX_DEPTH && matchItem(line)) {
      const result = parseList(lines, index, depth);
      blocks.push(result.node);
      index = result.next;
      continue;
    }

    const start = index;
    index += 1;
    while (
      index < lines.length &&
      !BLANK.test(lines[index]) &&
      !interruptsParagraph(lines[index], depth)
    ) {
      index += 1;
    }
    blocks.push(paragraph(lines.slice(start, index)));
  }
  return blocks;
}

function paragraph(lines) {
  const text = lines
    .map((line, index) => {
      const trimmed = trimBlanks(line);
      if (index === lines.length - 1) return trimmed;
      // Tables are unsupported, but keeping their rows apart keeps them legible.
      const tableBreak =
        TABLE_ROW.test(line) && TABLE_ROW.test(lines[index + 1]) && !trimmed.endsWith('\\');
      return / {2}$/.test(line) || tableBreak ? `${trimmed}  ` : trimmed;
    })
    .join('\n');
  return { type: 'paragraph', content: parseInline(text) };
}

function parseCodeBlock(lines, start, fence) {
  const width = indentOf(lines[start]);
  const body = [];
  let index = start + 1;
  while (index < lines.length && !closesFence(lines[index], fence)) {
    body.push(stripIndent(lines[index], width));
    index += 1;
  }

  const node = { type: 'codeBlock' };
  if (fence.language) node.attrs = { language: fence.language };
  const text = body.join('\n');
  node.content = text === '' ? [] : [{ type: 'text', text }];
  return { node, next: index + 1 };
}

function parseQuote(lines, start, depth) {
  const inner = [];
  const lazy = lazyTracker();
  let index = start;

  while (index < lines.length) {
    const line = lines[index];
    let content;
    if (QUOTE.test(line)) content = line.replace(QUOTE, '');
    else if (lazy.allows(line, depth)) content = line;
    else break;
    inner.push(content);
    lazy.add(content);
    index += 1;
  }

  const content = parseBlocks(inner, depth + 1);
  return {
    node: { type: 'blockquote', content: content.length ? content : [emptyParagraph()] },
    next: index,
  };
}

function parseList(lines, start, depth) {
  const first = matchItem(lines[start]);
  const items = [];
  let index = start;

  while (index < lines.length) {
    const item = matchItem(lines[index]);
    if (!item || item.delimiter !== first.delimiter) break;

    const inner = [item.rest];
    const lazy = lazyTracker();
    lazy.add(item.rest);
    index += 1;

    while (index < lines.length) {
      const line = lines[index];
      const width = indentOf(line);
      // Also accept sublists indented by two spaces under a wider marker ("1.").
      const belongs =
        BLANK.test(line) ||
        width >= item.contentIndent ||
        (width >= item.indent + 2 && matchItem(line) !== null);
      if (!belongs && !lazy.allows(line, depth)) break;

      const content = stripIndent(line, item.contentIndent);
      inner.push(content);
      lazy.add(content);
      index += 1;
    }

    const content = parseBlocks(inner, depth + 1);
    // Jira expects an item to open with a paragraph or code block.
    if (content.length === 0 || LIST_TYPES.has(content[0].type)) content.unshift(emptyParagraph());
    items.push({ type: 'listItem', content });
  }

  return {
    node: { type: first.ordered ? 'orderedList' : 'bulletList', content: items },
    next: index,
  };
}

const emptyParagraph = () => ({ type: 'paragraph', content: [] });

/**
 * Tracks whether an unprefixed line may continue the paragraph that is open
 * inside a quote or list item (CommonMark's "lazy continuation").
 */
function lazyTracker() {
  let fence = null;
  let open = false;
  return {
    add(line) {
      if (fence) {
        if (closesFence(line, fence)) fence = null;
        open = false;
        return;
      }
      fence = matchFence(line);
      open = !fence && !BLANK.test(line) && !HEADING.test(line) && !RULE.test(line);
    },
    allows(line, depth) {
      return (
        open && !BLANK.test(line) && !matchItem(line) && !interruptsParagraph(line, depth)
      );
    },
  };
}

function interruptsParagraph(line, depth) {
  if (matchFence(line)) return true;
  if (depth === 0 && (HEADING.test(line) || RULE.test(line) || QUOTE.test(line))) return true;
  const item = matchItem(line);
  // As in CommonMark, so wrapped prose such as "in\n2024. Then" stays prose.
  return item !== null && item.rest !== '' && (!item.ordered || item.number === 1);
}

function matchItem(line) {
  if (RULE.test(line)) return null;
  const match = ITEM.exec(line);
  if (!match) return null;
  const [, marker, gap = ' ', rest = ''] = match;
  const width = indentOf(line);
  const ordered = marker.length > 1;
  return {
    ordered,
    number: ordered ? Number.parseInt(marker, 10) : null,
    delimiter: marker.at(-1),
    rest,
    indent: width,
    contentIndent: width + marker.length + (gap.length <= 4 ? gap.length : 1),
  };
}

function matchFence(line) {
  const match = FENCE.exec(line);
  if (!match) return null;
  const [, run, info] = match;
  // Otherwise this is an inline code span that happens to start the line.
  if (run[0] === '`' && info.includes('`')) return null;
  return { char: run[0], length: run.length, language: info.trim().split(/\s+/)[0] };
}

function closesFence(line, fence) {
  const text = trimBlanks(line);
  return text.length >= fence.length && runLength(text, 0, fence.char) === text.length;
}

/** Width of a line's leading whitespace in columns, with tab stops of four. */
function indentOf(line) {
  let column = 0;
  for (const ch of line) {
    if (ch === ' ') column += 1;
    else if (ch === '\t') column += 4 - (column % 4);
    else break;
  }
  return column;
}

/** Remove up to `width` columns of leading whitespace. */
function stripIndent(line, width) {
  let column = 0;
  let index = 0;
  while (column < width && (line[index] === ' ' || line[index] === '\t')) {
    column += line[index] === '\t' ? 4 - (column % 4) : 1;
    index += 1;
  }
  return ' '.repeat(Math.max(0, column - width)) + line.slice(index);
}

// ---------------------------------------------------------------------------
// Markdown -> ADF: inline
// ---------------------------------------------------------------------------

const LINK_END = /(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\s*\)/sy;

const unescape = (text) => text.replace(markdownEscapeRegex(), '$1');

/**
 * Parse inline Markdown. A text node carries at most one mark, so syntax
 * nested inside a marked span is kept as literal text.
 */
function parseInline(src) {
  const out = [];
  let plainStart = 0;
  let index = 0;

  const flushPlain = () => pushLiteral(out, src.slice(plainStart, index));
  const moveTo = (end) => {
    index = end;
    plainStart = end;
  };

  while (index < src.length) {
    const ch = src[index];

    if (ch === '\\') {
      index += isEscapable(src[index + 1]) ? 2 : 1;
    } else if (ch === '`') {
      const span = matchCodeSpan(src, index);
      if (span) {
        flushPlain();
        out.push({ type: 'text', text: span.text, marks: [{ type: 'code' }] });
        moveTo(span.end);
      } else {
        index += runLength(src, index, '`');
      }
    } else if (ch === '!' && src[index + 1] === '[') {
      // Images are unsupported: step over the whole construct as plain text.
      index = matchLink(src, index + 1)?.end ?? index + 1;
    } else if (ch === '[') {
      const link = matchLink(src, index);
      if (link) {
        flushPlain();
        pushLiteral(out, link.text, { type: 'link', attrs: { href: link.href } });
        moveTo(link.end);
      } else {
        index += 1;
      }
    } else if (ch === '*' || ch === '_' || ch === '~') {
      const span = matchDelimited(src, index, ch);
      if (span) {
        flushPlain();
        pushLiteral(out, span.text, { type: span.mark });
        moveTo(span.end);
      } else {
        index += runLength(src, index, ch);
      }
    } else {
      index += 1;
    }
  }

  flushPlain();
  return out;
}

/** Append raw text, resolving escapes and line breaks but no other syntax. */
function pushLiteral(out, raw, mark) {
  let text = '';
  let start = 0;

  const emit = () => {
    if (text !== '') out.push({ type: 'text', text, ...(mark && { marks: [{ ...mark }] }) });
    text = '';
  };

  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index];
    if (ch === '\\' && raw[index + 1] === '\n') {
      text += unescape(raw.slice(start, index));
      emit();
      out.push({ type: 'hardBreak' });
      index += 1;
      start = index + 1;
    } else if (ch === '\\' && isEscapable(raw[index + 1])) {
      index += 1;
    } else if (ch === '\n') {
      const line = raw.slice(start, index);
      if (line.endsWith('  ')) {
        text += unescape(trimBlanksEnd(line));
        emit();
        out.push({ type: 'hardBreak' });
      } else {
        text += `${unescape(line)} `;
      }
      start = index + 1;
    }
  }
  text += unescape(raw.slice(start));
  emit();
}

const trimBlanksEnd = (text) => text.replace(/[ \t]+$/, '');

function runLength(src, start, ch) {
  let end = start;
  while (src[end] === ch) end += 1;
  return end - start;
}

function matchCodeSpan(src, start) {
  const size = runLength(src, start, '`');
  let index = src.indexOf('`', start + size);
  while (index !== -1) {
    const run = runLength(src, index, '`');
    if (run === size) {
      let text = src.slice(start + size, index).replace(/\n/g, ' ');
      if (text.startsWith(' ') && text.endsWith(' ') && /[^ ]/.test(text)) {
        text = text.slice(1, -1);
      }
      return { text, end: index + size };
    }
    index = src.indexOf('`', index + run);
  }
  return null;
}

/** Position after an escape or code span at `index`, or `index` if neither. */
function skipOpaque(src, index) {
  if (src[index] === '\\') return index + (isEscapable(src[index + 1]) ? 2 : 1);
  if (src[index] === '`') {
    return matchCodeSpan(src, index)?.end ?? index + runLength(src, index, '`');
  }
  return index;
}

function matchDelimited(src, start, ch) {
  const run = runLength(src, start, ch);
  if (isSpace(src[start + run])) return null;

  if (ch === '~') {
    if (run !== 2) return null;
    const close = findStrikeClose(src, start + 2);
    if (close === -1) return null;
    return { mark: 'strike', text: src.slice(start + 2, close), end: close + 2 };
  }

  if (run > 3 || (ch === '_' && isWord(src[start - 1]))) return null;
  const size = run === 1 ? 1 : 2;
  const close = findEmphasisClose(src, start + size, ch, size);
  if (close === -1) return null;
  return {
    mark: size === 1 ? 'em' : 'strong',
    text: src.slice(start + size, close),
    end: close + size,
  };
}

function findStrikeClose(src, start) {
  let index = start;
  while (index < src.length) {
    const next = skipOpaque(src, index);
    if (next !== index) {
      index = next;
    } else if (src.startsWith('~~', index) && index > start && !isSpace(src[index - 1])) {
      return index;
    } else {
      index += 1;
    }
  }
  return -1;
}

/**
 * Find the delimiter closing emphasis of `size` (1 = em, 2 = strong), stepping
 * over nested emphasis of the other size. A run of three or more is shared
 * between two spans: "*a***b**" is em then strong, while in "*a **b***" the
 * nested strong closes first.
 */
function findEmphasisClose(src, start, ch, size) {
  const otherSize = 3 - size;
  let nested = false;
  let index = start;

  while (index < src.length) {
    const next = skipOpaque(src, index);
    if (next !== index) {
      index = next;
      continue;
    }
    if (src[index] !== ch) {
      index += 1;
      continue;
    }

    const run = runLength(src, index, ch);
    const before = src[index - 1];
    const after = src[index + run];
    const canClose = index > start && !isSpace(before) && (ch === '*' || !isWord(after));
    const canOpen = !isSpace(after) && (ch === '*' || !isWord(before));

    if (run === otherSize) {
      if (nested && canClose) nested = false;
      else if (canOpen) nested = true;
    } else if (canClose) {
      return run > 2 && nested ? index + otherSize : index;
    }
    index += run;
  }
  return -1;
}

/** Match `[text](href)` or `[text](href "title")`; ADF output has no title. */
function matchLink(src, start) {
  let depth = 0;
  let index = start;
  while (index < src.length) {
    const next = skipOpaque(src, index);
    if (next !== index) {
      index = next;
      continue;
    }
    if (src[index] === '[') depth += 1;
    else if (src[index] === ']') {
      depth -= 1;
      if (depth === 0) break;
    }
    index += 1;
  }
  if (index >= src.length || src[index + 1] !== '(') return null;

  const text = src.slice(start + 1, index);
  const destination = matchDestination(src, index + 2);
  if (text === '' || !destination) return null;

  LINK_END.lastIndex = destination.end;
  if (!LINK_END.test(src)) return null;
  return { text, href: destination.href, end: LINK_END.lastIndex };
}

function matchDestination(src, from) {
  let start = from;
  while (start < src.length && isSpace(src[start])) start += 1;

  const angled = src[start] === '<';
  if (angled) start += 1;

  let depth = 0;
  let index = start;
  while (index < src.length) {
    const ch = src[index];
    if (ch === '\\' && isEscapable(src[index + 1])) {
      index += 2;
      continue;
    }
    if (angled) {
      if (ch === '>') break;
      if (ch === '<' || ch === '\n') return null;
    } else {
      if (isSpace(ch)) break;
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        if (depth === 0) break;
        depth -= 1;
      }
    }
    index += 1;
  }
  if (index >= src.length || index === start || depth !== 0) return null;

  return { href: unescape(src.slice(start, index)), end: angled ? index + 1 : index };
}

// ---------------------------------------------------------------------------
// Write gate
// ---------------------------------------------------------------------------

/**
 * Whether rewriting `doc` through Markdown would lose or change anything.
 * Fails closed: anything that cannot be compared counts as unrenderable.
 *
 * Only differences that carry no content are ignored; see `canonicalNode`. A
 * document holding nothing but empty paragraphs is blank, so it is safe too.
 *
 * @param {object|null|undefined} doc
 * @returns {boolean}
 */
export function adfHasUnrenderableContent(doc) {
  if (doc === null || doc === undefined) return false;
  try {
    if (!isObject(doc) || doc.type !== 'doc') return true;
    if (doc.version !== undefined && doc.version !== 1) return true;

    const original = canonicalContent(doc.content, 0);
    const isBlank = original.every((node) =>
      isDeepStrictEqual(node, { type: 'paragraph' })
    );
    if (isBlank) return false;

    const rewritten = canonicalContent(markdownToAdf(adfToMarkdown(doc)).content, 0);
    return !isDeepStrictEqual(original, rewritten);
  } catch {
    return true;
  }
}

function canonicalContent(content, depth) {
  if (content === undefined || content === null) return [];
  if (!Array.isArray(content)) throw new TypeError('ADF content must be an array');
  if (depth > MAX_DEPTH) throw new RangeError('ADF nested too deeply');
  return mergeText(content.map((node) => canonicalNode(node, depth)));
}

/**
 * Reduce a node to what matters for comparison. Absent and empty fields are
 * equal, as are defaults Jira spells out, and `localId` is only an
 * editor-generated identifier. Unknown fields are kept so they fail the match.
 */
function canonicalNode(node, depth) {
  if (!isObject(node)) throw new TypeError('ADF node must be an object');
  const { attrs, marks, content, ...rest } = node;
  const out = { ...rest };

  const cleanAttrs = canonicalAttrs(attrs);
  delete cleanAttrs.localId;
  if (node.type === 'orderedList' && cleanAttrs.order === 1) delete cleanAttrs.order;
  if (node.type === 'hardBreak' && cleanAttrs.text === '\n') delete cleanAttrs.text;
  if (Object.keys(cleanAttrs).length > 0) out.attrs = cleanAttrs;

  if (marks !== undefined && marks !== null) {
    if (!Array.isArray(marks)) throw new TypeError('ADF marks must be an array');
    if (marks.length > 0) {
      out.marks = marks.map((mark) => {
        if (!isObject(mark)) throw new TypeError('ADF mark must be an object');
        const { attrs: markAttrs, ...markRest } = mark;
        const clean = canonicalAttrs(markAttrs);
        return Object.keys(clean).length > 0 ? { ...markRest, attrs: clean } : markRest;
      });
    }
  }

  const children = canonicalContent(content, depth + 1);
  if (children.length > 0) out.content = children;
  return out;
}

function canonicalAttrs(attrs) {
  if (attrs === undefined || attrs === null) return {};
  if (!isObject(attrs)) throw new TypeError('ADF attrs must be an object');
  return Object.fromEntries(
    Object.entries(attrs).filter(([, value]) => value !== undefined && value !== null)
  );
}
```

These are the choices I made where the definition was open:

- **What the gate ignores:** It ignores split text nodes with identical marks, empty or null fields, `order: 1`, a hard break's default `text`, and `localId`. Rewriting a document therefore drops its `localId`s. A document containing only empty paragraphs counts as safe to overwrite.
- **What the gate refuses:** Everything else counts as a difference. This includes cosmetic ones such as trailing spaces in a paragraph, a bold run ending in a space, or an empty paragraph between others. Jira's editor produces these fairly often, so if you see too many 422s, relax `canonicalNode` first.
- **Code block language:** The writer sets `attrs: {language}` on a `codeBlock` when the fence names one, because dropping it would lose data.
- **Nested blocks:** Headings, rules and blockquotes inside a list item or blockquote stay as plain text, to keep the output within what I understand Jira's schema to allow there.
- **Nested marks:** With only one mark allowed per text node, the inner syntax stays literal. For example, `**see [x](u)**` becomes bold text reading `see [x](u)`.
- **Reading unsupported nodes:** Tables, panels, task lists, mentions, media and similar are rendered as readable approximations, and the gate then blocks overwriting them.