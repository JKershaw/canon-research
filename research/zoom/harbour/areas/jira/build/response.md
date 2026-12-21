```js
/**
 * Jira Cloud provider.
 *
 * Maps Jira REST data to the canonical issue/project/team shapes and writes edits back.
 * A Jira project is the canonical *team*; an epic is the canonical *project*.
 * Importing this module registers the provider singleton.
 */
import { isDeepStrictEqual } from 'node:util';

import { ProviderInterface } from '../interface.js';
import { registerProvider } from '../registry.js';
import { SOURCE_JIRA, STATE_ORDER, PRIORITY_LABELS } from '../models.js';
import { getStateOrder } from '../state-map.js';
import { RefResolutionError } from '../../proxy-ref-resolver.js';
import { PartialWriteError } from '../../partial-write-error.js';
import { parentNextOf } from '../../recommendation-facts.js';
import { extractPeriodicalGateId } from '../../periodicals.js';
import { SIBLING_CAP, COUSIN_CAP } from '../../openrouter.js';
import { collectIssueAttachments, mergeAncestorAttachments } from '../../proxy-wire.js';
import { ASCII_PUNCTUATION, markdownEscapeRegex } from '../../utils/markdown-escapes.js';
import { isJiraOAuthConfigured, fetchJiraAccessibleResources } from './oauth.js';
import { DEFAULT_SEARCH_CAP, DEFAULT_PROJECT_CAP, createJiraClient } from './client.js';

export { createJiraClient };

// ---------------------------------------------------------------------------
// Constants and errors
// ---------------------------------------------------------------------------

/** Fields requested in every search. */
export const JIRA_ISSUE_FIELDS = [
  'summary',
  'status',
  'description',
  'project',
  'parent',
  'issuetype',
  'assignee',
  'labels',
  'created',
  'updated',
  'duedate',
  'resolutiondate',
  'priority',
  'resolution',
];

export const JIRA_READ_TIERS = Object.freeze([
  'in-progress',
  'to-do',
  'done',
  'epics',
  'mine',
  'projects',
]);

export const JIRA_TIER_CAPS = Object.freeze({
  'in-progress': 2000,
  'to-do': 200,
  done: 200,
  epics: 500,
  mine: DEFAULT_SEARCH_CAP,
  projects: DEFAULT_PROJECT_CAP,
});

export const JIRA_DETAIL_CHILD_CAP = DEFAULT_SEARCH_CAP;

export class JiraInProgressCapExceededError extends Error {
  constructor(jql, cap) {
    super(
      `Jira in-progress tier hit its ${cap}-issue safety cap (jql: ${jql}) — the in-progress guarantee cannot be honored`,
    );
    this.name = 'JiraInProgressCapExceededError';
    this.jql = jql;
    this.cap = cap;
  }
}

const EPIC_LINK_NAME = 'Epic Link';
const EPIC_LINK_SCHEMA = 'com.pyxis.greenhopper.jira:gh-epic-link';
const GUARD_COMMENT_LIMIT = 20;
const UNKNOWN_STATE_ORDER = 2;

/** Create-screen fields we set ourselves, or that Jira fills in for us. */
const NEVER_REPORTED_CREATE_FIELDS = new Set([
  'summary',
  'project',
  'issuetype',
  'description',
  'reporter',
  'parent',
]);

const DESCRIPTION_REFUSAL =
  "Cannot overwrite this issue's description: it contains Jira content this integration cannot round-trip losslessly — " +
  'an @-mention, emoji, smart link, table, attachment or panel; ' +
  'a list item holding more than one paragraph, or a nested list that starts with an empty item, has text after it, or sits beside another list of the same kind; ' +
  'a multi-paragraph quote, or a code block containing a blank line; ' +
  'text carrying two formatting marks at once; ' +
  'or a numbered list that does not start at 1. Edit the description in Jira instead';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const idOf = (value) => (value === null || value === undefined ? null : String(value));

/** The handle used to address an issue: its key, or its id when no key is known. */
const refOf = (issue) => idOf(issue?.key ?? issue?.id);

const quoteJql = (value) => `"${String(value).replace(/[\\"]/g, '\\$&')}"`;

const refuse = (message) => new RefResolutionError(message, { status: 422 });

const notFound = (issueId) => new Error(`Issue not found: ${issueId}`);

function warn(what, err) {
  console.warn(`[jira] ${what}: ${err?.message ?? err}`);
}

/** Runs an optional read. A failure or an empty answer is logged and becomes null. */
async function degrade(what, read) {
  try {
    const result = await read();
    if (result !== null && result !== undefined) return result;
    warn(`${what} degraded`, 'nothing returned');
  } catch (err) {
    warn(`${what} degraded`, err);
  }
  return null;
}

/** Reads an issue, treating both an empty answer and a 404 as missing. */
async function readIssueOrNull(client, issueId) {
  try {
    return (await client.getIssue(issueId)) ?? null;
  } catch (err) {
    if (err?.status === 404) return null;
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Status, priority and links
// ---------------------------------------------------------------------------

const BACKLOG_NAMES = new Set(['backlog', 'triage', 'icebox']);
const CANCELED_NAMES = new Set([
  'cancelled',
  'canceled',
  'not planned',
  "won't do",
  'wont do',
  'abandoned',
]);
const CANCELED_RESOLUTIONS = new Set(["won't do", "won't fix", 'cannot reproduce', 'incomplete']);

function normalizeName(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase().replace(/[\u2018\u2019]/g, "'");
}

/** The status category decides the type; names only refine it within that category. */
export function jiraStatusToType(status, resolution = null) {
  const name = normalizeName(status?.name);
  switch (status?.statusCategory?.key) {
    case 'indeterminate':
      return 'started';
    case 'done': {
      const resolved = normalizeName(resolution?.name);
      if (resolved === 'duplicate') return 'duplicate';
      if (CANCELED_NAMES.has(name) || CANCELED_RESOLUTIONS.has(resolved)) return 'canceled';
      return 'completed';
    }
    case 'new':
      return BACKLOG_NAMES.has(name) ? 'backlog' : 'unstarted';
    default:
      return 'unstarted';
  }
}

export function jiraStatusToCanonical(issue = {}) {
  const status = issue?.fields?.status;
  return {
    id: idOf(status?.id),
    name: status?.name || 'Unknown',
    type: jiraStatusToType(status, issue?.fields?.resolution),
  };
}

export const CANONICAL_TYPE_TO_JIRA_STATUS_CATEGORY = {
  started: 'In Progress',
  unstarted: 'To Do',
  completed: 'Done',
};

export function jiraCategoryTierOrder() {
  return Object.keys(CANONICAL_TYPE_TO_JIRA_STATUS_CATEGORY).sort(
    (a, b) => STATE_ORDER[a] - STATE_ORDER[b],
  );
}

const PRIORITY_BY_NAME = new Map([
  ['highest', 1],
  ['blocker', 1],
  ['high', 2],
  ['critical', 2],
  ['medium', 3],
  ['major', 3],
  ['low', 4],
  ['minor', 4],
  ['lowest', 4],
  ['trivial', 4],
]);
const PRIORITY_BY_ID = new Map([
  ['1', 1],
  ['2', 2],
  ['3', 3],
  ['4', 4],
  ['5', 4],
]);

export function jiraPriorityToHarbour(priority) {
  const byName = PRIORITY_BY_NAME.get(normalizeName(priority?.name));
  if (byName !== undefined) return byName;
  const id = priority?.id;
  if (typeof id !== 'string' && typeof id !== 'number') return 0;
  return PRIORITY_BY_ID.get(String(id)) ?? 0;
}

function isEpicType(issuetype) {
  if (!issuetype) return false;
  const level = issuetype.hierarchyLevel;
  if (level === null || level === undefined) return issuetype.name === 'Epic';
  return level === 1;
}

export function isEpicParent(parentField) {
  return isEpicType(parentField?.fields?.issuetype);
}

function toIssueRef(raw) {
  return {
    id: idOf(raw.id),
    identifier: raw.key ?? null,
    title: raw.fields?.summary ?? '',
    state: jiraStatusToCanonical(raw),
  };
}

const LINK_TYPES = new Map([
  ['Blocks', 'blocks'],
  ['Duplicate', 'duplicate'],
  ['Relates', 'related'],
]);

/** Outward links are relations, inward ones inverse relations; both carry the outward verb. */
export function jiraIssueLinks(issuelinks) {
  const relations = [];
  const inverseRelations = [];
  for (const link of Array.isArray(issuelinks) ? issuelinks : []) {
    const id = idOf(link?.id);
    const type =
      LINK_TYPES.get(link?.type?.name) ?? (link?.type?.outward || link?.type?.name || 'related');
    if (refOf(link?.outwardIssue)) {
      relations.push({ id, type, relatedIssue: toIssueRef(link.outwardIssue) });
    }
    if (refOf(link?.inwardIssue)) {
      inverseRelations.push({ id, type, issue: toIssueRef(link.inwardIssue) });
    }
  }
  return { relations: { nodes: relations }, inverseRelations: { nodes: inverseRelations } };
}

// ---------------------------------------------------------------------------
// Rich text (ADF) to Markdown
// ---------------------------------------------------------------------------

// Built rather than written out, so this file never contains a literal fence.
const FENCE = '`'.repeat(3);

const INLINE_TYPES = new Set([
  'text',
  'hardBreak',
  'mention',
  'emoji',
  'inlineCard',
  'date',
  'status',
  'mediaInline',
  'inlineExtension',
  'placeholder',
]);

const childrenOf = (node) => (Array.isArray(node?.content) ? node.content : []);

const isListNode = (node) => node?.type === 'bulletList' || node?.type === 'orderedList';

function adfToMarkdown(doc) {
  if (!doc || typeof doc !== 'object') return '';
  return joinBlocks(childrenOf(doc)).trim();
}

function joinBlocks(nodes) {
  return blockPieces(nodes)
    .map((piece) => piece.text)
    .join('\n\n');
}

/** Renders block content; stray inline nodes are gathered into implicit paragraphs. */
function blockPieces(nodes) {
  const pieces = [];
  let inlineRun = [];
  const add = (text, isList = false) => {
    if (text !== '') pieces.push({ text, isList });
  };
  const flush = () => {
    if (inlineRun.length) add(renderParagraph(inlineRun));
    inlineRun = [];
  };
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (INLINE_TYPES.has(node.type)) {
      inlineRun.push(node);
      continue;
    }
    flush();
    add(renderBlock(node), isListNode(node));
  }
  flush();
  return pieces;
}

function renderBlock(node) {
  switch (node.type) {
    case 'paragraph':
      return renderParagraph(childrenOf(node));
    case 'heading':
      return `${'#'.repeat(headingLevel(node.attrs?.level))} ${renderInline(childrenOf(node))}`;
    case 'rule':
      return '---';
    case 'blockquote':
      return joinBlocks(childrenOf(node))
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    case 'codeBlock':
      return renderCodeBlock(node);
    case 'bulletList':
    case 'orderedList':
      return renderList(node);
    case 'blockCard':
      return cardUrl(node);
    default:
      return joinBlocks(childrenOf(node));
  }
}

function headingLevel(level) {
  const parsed = Math.trunc(Number(level));
  return Number.isNaN(parsed) ? 1 : Math.min(6, Math.max(1, parsed));
}

function renderCodeBlock(node) {
  const language = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
  const body = childrenOf(node)
    .map((child) => (typeof child?.text === 'string' ? child.text : ''))
    .join('')
    .replace(/\n+$/, '');
  return `${FENCE}${language}\n${body === '' ? '' : `${body}\n`}${FENCE}`;
}

function renderList(node) {
  return childrenOf(node)
    .filter((item) => item && typeof item === 'object')
    .map((item, index) => {
      const marker = node.type === 'orderedList' ? `${index + 1}. ` : '- ';
      return renderListItem(item.type === 'listItem' ? childrenOf(item) : [item], marker);
    })
    .join('\n');
}

function renderListItem(nodes, marker) {
  let body = '';
  blockPieces(nodes).forEach((piece, index) => {
    if (piece.isList) body += `\n${piece.text}`;
    else body += index === 0 ? piece.text : `\n\n${piece.text}`;
  });
  const pad = ' '.repeat(marker.length);
  return (
    marker +
    body
      .split('\n')
      .map((line, index) => (index === 0 || line === '' ? line : pad + line))
      .join('\n')
  );
}

function renderParagraph(nodes) {
  return renderInline(nodes).split('\n').map(escapeLineStart).join('\n');
}

/** Stops a line of prose from reading as a heading, rule, quote or list item. */
function escapeLineStart(line) {
  if (/^\s*\d+\.(?=\s|$)/.test(line)) return line.replace('.', '\\.');
  if (/^\s*(?:#{1,6}(?=\s|$)|-{3,}\s*$|>(?=\s|$)|[-*](?=\s|$))/.test(line)) {
    return line.replace(/\S/, '\\$&');
  }
  return line;
}

const cardUrl = (node) => node.attrs?.url ?? node.attrs?.data?.url ?? '';

function renderInline(nodes) {
  return nodes
    .map((node) => {
      switch (node?.type) {
        case 'text':
          return renderText(node);
        case 'hardBreak':
          return '\n';
        case 'mention':
          return node.attrs?.text || (node.attrs?.id ? `@${node.attrs.id}` : '');
        case 'emoji':
          return node.attrs?.text || node.attrs?.shortName || '';
        case 'inlineCard':
        case 'blockCard':
          return cardUrl(node);
        default:
          return renderInline(childrenOf(node));
      }
    })
    .join('');
}

function renderText(node) {
  const text = typeof node.text === 'string' ? node.text : '';
  const marks = Array.isArray(node.marks) ? node.marks : [];
  const isCode = marks.some((mark) => mark?.type === 'code');
  let out = isCode ? renderCodeSpan(text) : text.replace(/[\\[\]*_~`]/g, '\\$&');
  for (const mark of marks) {
    if (mark?.type === 'link') {
      out = `[${out}](${String(mark.attrs?.href ?? '').replace(/[\\()]/g, '\\$&')})`;
    } else if (out !== '') {
      // Delimiters around nothing would only read back as literal characters.
      if (mark?.type === 'strong') out = `**${out}**`;
      else if (mark?.type === 'em') out = `_${out}_`;
      else if (mark?.type === 'strike') out = `~~${out}~~`;
    }
  }
  return out;
}

function renderCodeSpan(text) {
  if (text === '') return '';
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const touchesBacktick = text.startsWith('`') || text.endsWith('`');
  const wouldBeStripped = text.startsWith(' ') && text.endsWith(' ') && /[^ \n]/.test(text);
  const pad = touchesBacktick || wouldBeStripped ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

// ---------------------------------------------------------------------------
// Markdown to rich text (ADF)
// ---------------------------------------------------------------------------

function markdownToAdf(markdown) {
  const text = typeof markdown === 'string' ? markdown.replace(/\r\n/g, '\n').trim() : '';
  const content = text === '' ? [] : text.split(/\n{2,}/).map(parseBlock);
  return { type: 'doc', version: 1, content };
}

function parseBlock(block) {
  return (
    parseFence(block) ??
    parseHeading(block) ??
    (/^ *-{3,} *$/.test(block) ? { type: 'rule' } : null) ??
    parseQuote(block) ??
    parseList(block) ??
    paragraphOf(block)
  );
}

function paragraphOf(text) {
  return { type: 'paragraph', content: parseInline(text, { hardBreaks: true }) };
}

function parseFence(block) {
  const lineEnd = block.indexOf('\n');
  if (!block.startsWith(FENCE) || lineEnd === -1) return null;
  const language = block.slice(FENCE.length, lineEnd).trim();
  const lines = block.slice(lineEnd + 1).split('\n');
  // Only the block's last line can close the fence, so nothing after an inner one is lost.
  if (lines.at(-1).trim() === FENCE) lines.pop();
  const body = lines.join('\n');
  return {
    type: 'codeBlock',
    ...(language ? { attrs: { language } } : {}),
    content: body === '' ? [] : [{ type: 'text', text: body }],
  };
}

function parseHeading(block) {
  const match = /^(#{1,6})\s+(\S[\s\S]*)$/.exec(block);
  if (!match) return null;
  return {
    type: 'heading',
    attrs: { level: match[1].length },
    content: parseInline(match[2].trim(), { hardBreaks: false }),
  };
}

function parseQuote(block) {
  const lines = block.split('\n');
  if (!lines.every((line) => /^>\s/.test(line))) return null;
  const text = lines
    .map((line) => line.slice(2))
    .join('\n')
    .trim();
  return { type: 'blockquote', content: [paragraphOf(text)] };
}

/** Column reached after `whitespace` when starting at `column`, with 4-wide tab stops. */
function advanceColumn(whitespace, column) {
  let at = column;
  for (const ch of whitespace) at += ch === '\t' ? 4 - (at % 4) : 1;
  return at;
}

function parseListLine(line) {
  const match = /^(\s*)([-*]|\d+\.)(?:(\s+)([\s\S]*))?$/.exec(line);
  if (!match) return null;
  const [, lead, marker, gap = '', text = ''] = match;
  const indent = advanceColumn(lead, 0);
  const markerEnd = indent + marker.length;
  const gapWidth = gap === '' ? 1 : advanceColumn(gap, markerEnd) - markerEnd;
  return {
    type: marker === '-' || marker === '*' ? 'bulletList' : 'orderedList',
    indent,
    column: markerEnd + Math.min(gapWidth, 5),
    text: text.trim(),
  };
}

function parseList(block) {
  const items = [];
  for (const line of block.split('\n')) {
    const item = parseListLine(line);
    if (!item) return null;
    items.push(item);
  }
  const lists = buildLists(items);
  return lists.length === 1 ? lists[0] : null;
}

function buildLists(items) {
  const lists = [];
  let index = 0;
  while (index < items.length) {
    const item = items[index];
    let end = index + 1;
    while (end < items.length && items[end].indent >= item.column) end += 1;
    const node = {
      type: 'listItem',
      content: [paragraphOf(item.text), ...buildLists(items.slice(index + 1, end))],
    };
    const current = lists.at(-1);
    if (current?.type === item.type) current.content.push(node);
    else lists.push({ type: item.type, content: [node] });
    index = end;
  }
  return lists;
}

const PUNCTUATION_CHAR = new RegExp(`^(?:${ASCII_PUNCTUATION})$`);
const BOUNDARY_UNIT = /[\s\p{P}\p{S}]/u;

const isEscapeAt = (source, at) =>
  source[at] === '\\' && at + 1 < source.length && PUNCTUATION_CHAR.test(source[at + 1]);

const unescapeText = (text) => text.replace(markdownEscapeRegex(), '$1');

const isBoundary = (unit) => unit === undefined || BOUNDARY_UNIT.test(unit);

/**
 * Inline constructs do not nest and the leftmost one wins. When an opener turns out to be
 * literal, only its first character is consumed (a whole run, for backticks).
 */
function parseInline(source, { hardBreaks }) {
  const nodes = [];
  const matchLink = linkMatcher(source);
  let literal = '';
  const flush = () => {
    if (literal !== '') nodes.push({ type: 'text', text: literal });
    literal = '';
  };

  let at = 0;
  while (at < source.length) {
    if (isEscapeAt(source, at)) {
      literal += source[at + 1];
      at += 2;
      continue;
    }
    const ch = source[at];
    let span = null;
    if (ch === '`') {
      const length = backtickRun(source, at);
      span = matchCodeSpan(source, at, length);
      if (!span) {
        literal += source.slice(at, at + length);
        at += length;
        continue;
      }
    } else if (ch === '[') {
      span = matchLink(at);
    } else if (ch === '*') {
      span = matchDelimited(source, at, '**', 'strong') ?? matchStarEmphasis(source, at);
    } else if (ch === '~') {
      span = matchDelimited(source, at, '~~', 'strike');
    } else if (ch === '_') {
      span = matchDelimited(source, at, '_', 'em');
    }
    if (span) {
      flush();
      nodes.push({ type: 'text', text: span.text, marks: [span.mark] });
      at = span.end;
    } else {
      literal += ch;
      at += 1;
    }
  }
  flush();

  const result = hardBreaks ? nodes.flatMap(splitHardBreaks) : nodes;
  return result.length ? result : [{ type: 'text', text: '' }];
}

function splitHardBreaks(node) {
  if (!node.text.includes('\n')) return [node];
  const out = [];
  node.text.split('\n').forEach((piece, index) => {
    if (index > 0) out.push({ type: 'hardBreak' });
    if (piece !== '') out.push({ ...node, text: piece });
  });
  return out;
}

function backtickRun(source, at) {
  let end = at;
  while (source[end] === '`') end += 1;
  return end - at;
}

function matchCodeSpan(source, at, length) {
  const start = at + length;
  let close = source.indexOf('`', start);
  while (close !== -1) {
    const run = backtickRun(source, close);
    if (run === length) {
      let text = source.slice(start, close);
      if (text.startsWith(' ') && text.endsWith(' ') && /[^ \n]/.test(text)) {
        text = text.slice(1, -1);
      }
      return { text, mark: { type: 'code' }, end: close + run };
    }
    close = source.indexOf('`', close + run);
  }
  return null;
}

/** Strong, strike and underscore emphasis: the first unescaped delimiter character must close. */
function matchDelimited(source, at, delimiter, type) {
  if (!source.startsWith(delimiter, at)) return null;
  const start = at + delimiter.length;
  let scan = start;
  while (scan < source.length) {
    if (isEscapeAt(source, scan)) {
      scan += 2;
    } else if (source[scan] === delimiter[0]) {
      if (scan === start || !source.startsWith(delimiter, scan)) return null;
      return {
        text: unescapeText(source.slice(start, scan)),
        mark: { type },
        end: scan + delimiter.length,
      };
    } else {
      scan += 1;
    }
  }
  return null;
}

/** `*text*`, kept strict so arithmetic and globs such as `2*3*4` stay text. */
function matchStarEmphasis(source, at) {
  if (!isBoundary(source[at - 1])) return null;
  const start = at + 1;
  let scan = start;
  while (scan < source.length && source[scan] !== '*') {
    if (isEscapeAt(source, scan)) {
      scan += 2;
    } else if ('[`_~'.includes(source[scan])) {
      return null;
    } else {
      scan += 1;
    }
  }
  if (scan >= source.length || scan === start) return null;
  if (/\s/.test(source[start]) || /\s/.test(source[scan - 1])) return null;
  if (!isBoundary(source[scan + 1])) return null;
  return { text: unescapeText(source.slice(start, scan)), mark: { type: 'em' }, end: scan + 1 };
}

/** Link matching for one source; remembers scan results so bracket-heavy text stays linear. */
function linkMatcher(source) {
  let bracket = -1;
  let hrefCannotClose = false;

  const nextBracket = (from) => {
    if (bracket >= from) return bracket;
    let scan = from;
    while (scan < source.length && source[scan] !== ']') scan += isEscapeAt(source, scan) ? 2 : 1;
    bracket = Math.min(scan, source.length);
    return bracket;
  };

  return (at) => {
    if (hrefCannotClose) return null;
    const close = nextBracket(at + 1);
    if (source[close] !== ']' || source[close + 1] !== '(') return null;
    const hrefStart = close + 2;
    let scan = hrefStart;
    while (scan < source.length && source[scan] !== ')') {
      const escaped =
        source[scan] === '\\' && scan + 1 < source.length && '\\()'.includes(source[scan + 1]);
      scan += escaped ? 2 : 1;
    }
    if (scan >= source.length) {
      hrefCannotClose = true;
      return null;
    }
    const href = source.slice(hrefStart, scan).replace(/\\([\\()])/g, '$1');
    return {
      text: unescapeText(source.slice(at + 1, close)),
      mark: { type: 'link', attrs: { href } },
      end: scan + 1,
    };
  };
}

// ---------------------------------------------------------------------------
// Round-trip check on a stored description
// ---------------------------------------------------------------------------

const hasMarks = (node) => Array.isArray(node?.marks) && node.marks.length > 0;
const isPlainRun = (node) => node?.type === 'text' && !hasMarks(node);
const isMarkedRun = (node) => node?.type === 'text' && hasMarks(node);
const isCodeRun = (node) => isMarkedRun(node) && node.marks.some((mark) => mark?.type === 'code');
const isEmptyRun = (node) => isPlainRun(node) && node.text === '';

/** True when stored -> Markdown -> stored reproduces the content, bar the accepted losses. */
function survivesRoundTrip(doc) {
  if (doc === null || doc === undefined) return true;
  if (typeof doc !== 'object') return false;
  const content = doc.content ?? [];
  if (!Array.isArray(content)) return false;
  if (content.length === 0) return true;
  if (hasUnsafeShape(content, 'doc')) return false;

  const stored = comparableContent(content);
  if (isEmptyParagraph(stored[0])) return false;
  const expected = stored.filter((node) => !isEmptyParagraph(node));
  const actual = comparableContent(markdownToAdf(adfToMarkdown({ content })).content);
  return isDeepStrictEqual(expected, actual);
}

/** Shapes refused explicitly instead of relying on the comparison to notice them. */
function hasUnsafeShape(nodes, parentType) {
  return nodes.some((node, index) => {
    if (!node || typeof node !== 'object') return true;
    const previous = nodes[index - 1];
    if (node.type === 'text') {
      if (hasMarks(node) && node.marks.length > 1) return true;
      if (isPlainRun(previous) && isPlainRun(node)) return true;
      if (isCodeRun(previous) && isCodeRun(node)) return true;
      if (parentType === 'paragraph' && String(node.text).includes('\n')) return true;
    }
    // "text" followed by a bare "-" line displays as a heading on the dashboard.
    if (parentType === 'listItem' && isListNode(node) && startsWithEmptyItem(node)) return true;
    return hasUnsafeShape(childrenOf(node), node.type);
  });
}

function startsWithEmptyItem(list) {
  const first = childrenOf(childrenOf(list)[0])[0];
  return !first || (first.type === 'paragraph' && childrenOf(first).every(isEmptyRun));
}

/** Expects a node from `comparableNode`, which drops empty content. */
function isEmptyParagraph(node) {
  return node?.type === 'paragraph' && Object.keys(node).length === 1;
}

function comparableContent(nodes) {
  if (nodes.length === 1 && isEmptyRun(nodes[0])) return [];
  return nodes
    .filter(
      (node, index) =>
        !(isEmptyRun(node) && (isMarkedRun(nodes[index - 1]) || isMarkedRun(nodes[index + 1]))),
    )
    .map(comparableNode);
}

/** A copy of a node or mark with the accepted losses removed. */
function comparableNode(node) {
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (value === undefined) continue;
    if (key === 'attrs') {
      const attrs = comparableAttrs(value, node.type);
      if (attrs !== undefined) out.attrs = attrs;
    } else if (key === 'content' && Array.isArray(value)) {
      const content = comparableContent(value);
      if (content.length) out.content = content;
    } else if (key === 'marks' && Array.isArray(value)) {
      out.marks = value.map(comparableNode);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function comparableAttrs(attrs, type) {
  if (!attrs || typeof attrs !== 'object') return attrs;
  const { localId, ...rest } = attrs;
  const keys = Object.keys(rest);
  if (keys.length === 0 && (localId !== undefined || type === 'orderedList')) return undefined;
  if (type === 'orderedList' && keys.length === 1 && rest.order === 1) return undefined;
  return rest;
}

// ---------------------------------------------------------------------------
// Canonical shapes
// ---------------------------------------------------------------------------

const browseUrl = (site, key) => (site && key ? `${site}/browse/${key}` : null);

const teamIdOf = (project) => idOf(project?.key ?? project?.id);

const descriptionOf = (raw) => adfToMarkdown(raw?.fields?.description);

const labelsOf = (raw) => (Array.isArray(raw?.fields?.labels) ? raw.fields.labels : []);

const toEpicRef = (raw) => ({ id: idOf(raw.id), name: raw.fields?.summary ?? null });

/** `linkedEpic` is the `{ id, name }` a legacy Epic Link resolved to, when the caller has one. */
function toCanonicalIssue(raw, site, linkedEpic = null) {
  const fields = raw.fields ?? {};
  const state = jiraStatusToCanonical(raw);
  const priority = jiraPriorityToHarbour(fields.priority);
  const parentField = fields.parent || null;
  const parentIsEpic = isEpicParent(parentField);
  const teamId = teamIdOf(fields.project);

  let project = null;
  if (parentIsEpic) project = toEpicRef(parentField);
  else if (!parentField) project = linkedEpic;

  return {
    source: SOURCE_JIRA,
    id: idOf(raw.id),
    identifier: raw.key ?? null,
    title: fields.summary ?? '',
    description: adfToMarkdown(fields.description),
    estimate: null,
    priority,
    priorityLabel: PRIORITY_LABELS[priority],
    sortOrder: 0,
    createdAt: fields.created ?? null,
    updatedAt: fields.updated ?? null,
    dueDate: fields.duedate ?? null,
    completedAt: state.type === 'completed' ? (fields.resolutiondate ?? null) : null,
    url: browseUrl(site, raw.key),
    parent:
      parentField && !parentIsEpic
        ? { id: idOf(parentField.id), identifier: parentField.key ?? null }
        : null,
    project,
    team: teamId ? { id: teamId, name: fields.project.name ?? teamId } : null,
    state,
    assignee: fields.assignee?.displayName ? { name: fields.assignee.displayName } : null,
    labels: { nodes: labelsOf(raw).map((name) => ({ name })) },
    relations: { nodes: [] },
  };
}

function toCanonicalProject(rawEpic, site) {
  return {
    ...toEpicRef(rawEpic),
    content: null,
    url: browseUrl(site, rawEpic.key),
    sortOrder: 0,
  };
}

function toCanonicalComment(raw) {
  return {
    id: String(raw.id),
    body: adfToMarkdown(raw.body),
    createdAt: raw.created ?? null,
    user: raw.author?.displayName || 'jira',
    authorId: raw.author?.accountId ?? null,
  };
}

function attachmentUrl(attachment, id, site) {
  if (attachment.content) return attachment.content;
  return site ? `${site}/rest/api/3/attachment/content/${encodeURIComponent(id)}` : null;
}

function attachmentNodes(raw, site) {
  const attachments = raw.fields?.attachment;
  return (Array.isArray(attachments) ? attachments : []).map((attachment) => ({
    id: String(attachment.id),
    title: attachment.filename ?? null,
    url: attachmentUrl(attachment, attachment.id, site),
    contentType: attachment.mimeType ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Scope, client and site
// ---------------------------------------------------------------------------

function buildClient(provider, credential) {
  return provider.clientFactory
    ? provider.clientFactory(credential)
    : createJiraClient(credential);
}

function clientFor(provider, scope) {
  if (scope && typeof scope === 'object') {
    if (scope.ambiguousCallScope) {
      throw new Error(
        'JiraProvider: this workspace has several Jira bindings and the active one could not be identified — refusing to guess which site to call',
      );
    }
    if (scope.authType === 'oauth') {
      if (!scope.accessToken || !scope.cloudId) {
        throw new Error(
          'JiraProvider: OAuth credential is missing accessToken/cloudId (cannot build a request-time client)',
        );
      }
    } else if (!scope.apiToken || !scope.site) {
      throw new Error(
        'JiraProvider: credential is missing apiToken/site (cannot build a request-time client)',
      );
    }
    return buildClient(provider, scope);
  }
  if (provider.client) return provider.client;
  throw new Error('JiraProvider: client not configured (call configure({ client }) at boot)');
}

function cleanSite(site) {
  return typeof site === 'string' && site !== '' ? site.replace(/\/+$/, '') || null : null;
}

function siteFor(provider, scope) {
  const scoped = scope && typeof scope === 'object' ? cleanSite(scope.site) : null;
  return scoped ?? cleanSite(provider.site);
}

function organizationNameOf(site) {
  try {
    return new URL(site).hostname.replace(/\.atlassian\.net$/, '') || 'Jira';
  } catch {
    return 'Jira';
  }
}

// ---------------------------------------------------------------------------
// Shared reads
// ---------------------------------------------------------------------------

const isEpicLinkSchema = (field) => field?.schema?.custom === EPIC_LINK_SCHEMA;
const findEpicLinkField = (fields) =>
  fields.find(isEpicLinkSchema) ?? fields.find((field) => field?.name === EPIC_LINK_NAME) ?? null;

/** Id of the site's legacy Epic Link field; null when there is none, which is normal. */
async function readEpicLinkFieldId(client) {
  const fields = await degrade('Epic Link field lookup', () => client.listFields());
  return Array.isArray(fields) ? (findEpicLinkField(fields)?.id ?? null) : null;
}

function epicLinkRef(raw, fieldId) {
  const value = fieldId ? raw.fields?.[fieldId] : null;
  if (typeof value === 'number') return String(value);
  const text = typeof value === 'string' ? value : value?.key;
  return typeof text === 'string' ? text.trim() || null : null;
}

/** Reads the epic a legacy Epic Link points at, or null. Never fails the caller. */
async function readLinkedEpic(client, raw) {
  if (raw.fields?.parent || isEpicType(raw.fields?.issuetype)) return null;
  const ref = epicLinkRef(raw, await readEpicLinkFieldId(client));
  return ref ? degrade(`Epic Link read of ${ref}`, () => client.getIssue(ref)) : null;
}

async function searchChildren(client, ref) {
  const jql = `parent = ${quoteJql(ref)} ORDER BY key ASC`;
  const found = await client.searchAllIssues(jql, {
    fields: [...JIRA_ISSUE_FIELDS],
    cap: JIRA_DETAIL_CHILD_CAP,
  });
  return found ?? [];
}

/** Every comment on an issue, oldest first. */
async function readComments(client, issueId) {
  const timeOf = (comment) => {
    const time = Date.parse(comment.createdAt);
    return Number.isNaN(time) ? Infinity : time;
  };
  return ((await client.listAllComments(issueId)) ?? [])
    .map(toCanonicalComment)
    .map((comment) => ({ comment, time: timeOf(comment) }))
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
    .map(({ comment }) => comment);
}

const epicsJql = (keyList) => `project in (${keyList}) AND issuetype = Epic ORDER BY key ASC`;

const projectKeyList = (projects) =>
  (projects ?? []).map(teamIdOf).filter(Boolean).map(quoteJql).join(',');

function dashboardSearches(keyList) {
  const byCategory = (type) =>
    `project in (${keyList}) AND statusCategory = "${CANONICAL_TYPE_TO_JIRA_STATUS_CATEGORY[type]}" ORDER BY updated DESC, key ASC`;
  return [
    ['in-progress', byCategory('started')],
    ['to-do', byCategory('unstarted')],
    ['done', byCategory('completed')],
    ['epics', epicsJql(keyList)],
    [
      'mine',
      `project in (${keyList}) AND assignee = currentUser() AND statusCategory != "Done" ORDER BY updated DESC, key ASC`,
    ],
  ];
}

// ---------------------------------------------------------------------------
// Prompt-context helpers
// ---------------------------------------------------------------------------

function contextParent(field, story) {
  const source = story ?? field;
  const status = source.fields?.status ?? field.fields?.status;
  const description = story ? descriptionOf(story) : '';
  return {
    id: idOf(source.id ?? field.id),
    identifier: source.key ?? field.key ?? null,
    title: source.fields?.summary ?? field.fields?.summary ?? '',
    state: status
      ? jiraStatusToCanonical({ fields: { status, resolution: source.fields?.resolution } })
      : null,
    ...(description ? { description } : {}),
  };
}

/** The epic above `owner`, native parent first, as `{ ref, project }`; null when there is none. */
async function readContextEpic(client, owner) {
  const parent = owner.fields?.parent;
  if (parent) {
    if (!isEpicParent(parent)) return null;
    const ref = refOf(parent);
    const nestedName = parent.fields?.summary ?? parent.key ?? null;
    const epic = await degrade(`epic read of ${ref}`, () => client.getIssue(ref));
    return {
      ref,
      project: epic
        ? { name: epic.fields?.summary ?? nestedName, description: descriptionOf(epic) || null }
        : { name: nestedName },
    };
  }
  const epic = await readLinkedEpic(client, owner);
  if (!epic) return null;
  return {
    ref: refOf(epic),
    project: {
      name: epic.fields?.summary ?? epic.key ?? null,
      description: descriptionOf(epic) || null,
    },
  };
}

/** Refs for everything found except the given issues. */
function refsExcluding(raws, excluded) {
  const skip = new Set(excluded.filter(Boolean).map((issue) => idOf(issue.id)));
  return (raws ?? []).map(toIssueRef).filter((ref) => !skip.has(ref.id));
}

const compareByState = (a, b) =>
  (getStateOrder(a.state.type) ?? UNKNOWN_STATE_ORDER) -
  (getStateOrder(b.state.type) ?? UNKNOWN_STATE_ORDER);

const compareByIdentifier = (a, b) =>
  String(a.identifier).localeCompare(String(b.identifier), 'en', { numeric: true });

// ---------------------------------------------------------------------------
// Write helpers
// ---------------------------------------------------------------------------

async function readCreateIssueType(client, projectKey) {
  let types;
  try {
    types = (await client.listCreateIssueTypes(projectKey)) ?? [];
  } catch (err) {
    if (err?.status === 404) throw refuse(`Jira project ${projectKey} was not found`);
    throw err;
  }
  const standard = types.filter((type) => !type.subtask);
  const chosen =
    standard.find((type) => type.name === 'Task') ??
    standard.find((type) => (type.hierarchyLevel ?? 0) === 0);
  if (!chosen) {
    throw refuse(
      `Jira project ${projectKey} offers no standard issue type this integration can file`,
    );
  }
  return chosen;
}

/** Re-reads after a landed update; a failure is reported as a partial write. */
async function rereadAfterUpdate(client, issueId, applied) {
  try {
    return (await client.getIssue(issueId)) ?? null;
  } catch (err) {
    warn(`update of ${issueId} landed (${applied.join('/')}) but its re-read failed`, err);
    throw new PartialWriteError(
      `Jira update landed (${applied.join('/')}) but the confirmation re-read failed — retrying is safe`,
      { applied, failed: 're-read', status: err?.status, cause: err },
    );
  }
}

/** Finds the transition to a status, or refuses. */
async function findTransition(client, issueId, stateId) {
  const { transitions } = (await client.getTransitions(issueId)) ?? {};
  const transition = (transitions ?? []).find((candidate) => idOf(candidate?.to?.id) === stateId);
  if (!transition) {
    throw refuse(
      `No available Jira transition moves this issue to status '${stateId}' from its current status`,
    );
  }
  if (transition.hasScreen) {
    throw refuse(
      `Jira transition '${transition.name}' requires a screen (additional required fields) this integration cannot drive`,
    );
  }
  return transition;
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export class JiraProvider extends ProviderInterface {
  constructor({ client, clientFactory, site } = {}) {
    super();
    this.name = 'jira';
    this.pageCopy = true;
    this.readTierCaps = JIRA_TIER_CAPS;
    this.client = client ?? null;
    this.clientFactory = clientFactory ?? null;
    this.site = site ?? null;
  }

  configure({ client, clientFactory, site } = {}) {
    if (client) this.client = client;
    if (clientFactory) this.clientFactory = clientFactory;
    if (site) this.site = site;
    return this;
  }

  // --- Reads ---------------------------------------------------------------

  async fetchProjects(scope, teamId = null, opts = {}) {
    const allowCut = opts?.allowCut === true;
    const client = clientFor(this, scope);
    const site = siteFor(this, scope);
    const organizationName = organizationNameOf(site);

    let jiraProjects;
    if (teamId) {
      const single = await client.getProject(teamId);
      jiraProjects = single ? [single] : [];
    } else {
      jiraProjects = (await client.listAllProjects()) ?? [];
    }

    const keyList = projectKeyList(jiraProjects);
    if (!keyList) {
      return {
        organizationName,
        projects: [],
        issues: [],
        truncated: false,
        cappedTiers: [],
        failedTiers: [],
      };
    }

    const epicLinkFieldId = await readEpicLinkFieldId(client);
    const fields = epicLinkFieldId
      ? [...JIRA_ISSUE_FIELDS, epicLinkFieldId]
      : [...JIRA_ISSUE_FIELDS];

    const cappedTiers = [];
    const failedTiers = [];
    const rawById = new Map();
    // One after another on purpose: parallel searches trip Jira's rate limits.
    for (const [tier, jql] of dashboardSearches(keyList)) {
      const cap = JIRA_TIER_CAPS[tier];
      let found;
      try {
        found = (await client.searchAllIssues(jql, { fields: [...fields], cap })) ?? [];
      } catch (err) {
        if (tier === 'in-progress') throw err;
        warn(`dashboard tier '${tier}' failed`, err);
        failedTiers.push(tier);
        continue;
      }
      if (found.truncated) {
        if (tier === 'in-progress' && !allowCut) {
          throw new JiraInProgressCapExceededError(jql, cap);
        }
        cappedTiers.push(tier);
      }
      for (const raw of found) {
        const id = idOf(raw.id);
        if (!rawById.has(id)) rawById.set(id, raw);
      }
    }
    const truncated = cappedTiers.length > 0 || failedTiers.length > 0;
    if (jiraProjects.truncated) cappedTiers.push('projects');

    const raws = [...rawById.values()];
    const epics = new Map();
    const epicByRef = new Map();
    const addEpic = (rawEpic) => {
      const id = idOf(rawEpic.id);
      if (epics.has(id)) return;
      epics.set(id, toCanonicalProject(rawEpic, site));
      epicByRef.set(id, toEpicRef(rawEpic));
      if (rawEpic.key) epicByRef.set(rawEpic.key, toEpicRef(rawEpic));
    };
    raws.filter((raw) => isEpicType(raw.fields?.issuetype)).forEach(addEpic);
    // Epics the searches missed but some issue names as its parent.
    raws
      .map((raw) => raw.fields?.parent)
      .filter(isEpicParent)
      .forEach(addEpic);

    const issues = raws
      .filter((raw) => !isEpicType(raw.fields?.issuetype))
      .map((raw) =>
        toCanonicalIssue(raw, site, epicByRef.get(epicLinkRef(raw, epicLinkFieldId)) ?? null),
      );

    return {
      organizationName,
      projects: [...epics.values()],
      issues,
      truncated,
      cappedTiers,
      failedTiers,
    };
  }

  async fetchProjectsList(scope) {
    const client = clientFor(this, scope);
    const site = siteFor(this, scope);
    const keyList = projectKeyList(await client.listAllProjects());
    if (!keyList) return [];
    const found = await client.searchAllIssues(epicsJql(keyList), {
      fields: [...JIRA_ISSUE_FIELDS],
      cap: JIRA_TIER_CAPS.epics,
    });
    return (found ?? [])
      .filter((raw) => isEpicType(raw.fields?.issuetype))
      .map((raw) => toCanonicalProject(raw, site));
  }

  async fetchTeams(scope) {
    const projects = (await clientFor(this, scope).listAllProjects()) ?? [];
    const teams = Array.from(projects, (project) => {
      const id = teamIdOf(project);
      return { id, name: project.name ?? id, key: id };
    });
    teams.truncated = Boolean(projects.truncated);
    return teams;
  }

  async fetchIssueFields(scope, issueId) {
    const client = clientFor(this, scope);
    const raw = await client.getIssue(issueId);
    if (!raw) throw notFound(issueId);
    const epic = await readLinkedEpic(client, raw);
    return toCanonicalIssue(raw, siteFor(this, scope), epic ? toEpicRef(epic) : null);
  }

  async fetchIssueContext(scope, issueId) {
    const client = clientFor(this, scope);
    const site = siteFor(this, scope);

    // The task, its subtasks and its comments are essential: their failures propagate.
    const raw = await client.getIssue(issueId);
    if (!raw) throw notFound(issueId);
    const issue = toCanonicalIssue(raw, site);
    const childRaws = await searchChildren(client, refOf(raw));
    const comments = await readComments(client, issueId);

    // Everything around the task degrades instead.
    const fields = raw.fields ?? {};
    const storyField = fields.parent && !isEpicParent(fields.parent) ? fields.parent : null;
    const storyRef = refOf(storyField);
    const story = storyField
      ? await degrade(`parent read of ${storyRef}`, () => client.getIssue(storyRef))
      : null;

    const epicOwner = storyField ? story : raw;
    const epic =
      epicOwner && !isEpicType(fields.issuetype) ? await readContextEpic(client, epicOwner) : null;

    const siblingHome = storyField ? storyRef : (epic?.ref ?? null);
    const siblingRaws = siblingHome
      ? await degrade(`sibling search under ${siblingHome}`, () =>
          searchChildren(client, siblingHome),
        )
      : null;
    const cousinRaws =
      storyField && epic
        ? await degrade(`cousin search under ${epic.ref}`, () => searchChildren(client, epic.ref))
        : null;

    const siblings = refsExcluding(siblingRaws, [raw]).sort(compareByState);
    const cousins = refsExcluding(cousinRaws, [raw, story ?? storyField]).sort(
      (a, b) => compareByState(a, b) || compareByIdentifier(a, b),
    );

    let project = epic?.project ?? null;
    if (!project && fields.project?.name) {
      project = { name: fields.project.name, description: null };
    }

    let attachments = collectIssueAttachments({
      description: issue.description,
      formalAttachmentNodes: attachmentNodes(raw, site),
    });
    if (story) {
      attachments = mergeAncestorAttachments(attachments, [
        {
          identifier: story.key ?? storyField.key ?? null,
          title: story.fields?.summary ?? '',
          description: descriptionOf(story),
          attachments: attachmentNodes(story, site),
        },
      ]);
    }

    return {
      issue: {
        id: issue.id,
        identifier: issue.identifier,
        title: issue.title,
        description: issue.description,
        url: issue.url,
        state: issue.state,
        labels: [...labelsOf(raw)],
        blockedBy: jiraIssueLinks(fields.issuelinks)
          .inverseRelations.nodes.filter((relation) => relation.type === 'blocks')
          .map(({ issue: blocker }) => ({
            identifier: blocker.identifier,
            title: blocker.title,
            state: { name: blocker.state.name, type: blocker.state.type },
          })),
        createdAt: issue.createdAt,
        updatedAt: issue.updatedAt,
      },
      parent: storyField ? contextParent(storyField, story) : null,
      siblings: siblings.slice(0, SIBLING_CAP),
      siblingsTotal: siblings.length,
      siblingsCut: Boolean(siblingRaws?.truncated),
      parentChildCount: storyField && siblingRaws ? siblingRaws.length : null,
      cousins: cousins.slice(0, COUSIN_CAP),
      cousinsTotal: cousins.length,
      cousinsCut: Boolean(cousinRaws?.truncated),
      project,
      children: Array.from(childRaws, (child) => toCanonicalIssue(child, site)),
      childrenCapped: Boolean(childRaws.truncated),
      attachments,
      comments,
    };
  }

  async fetchRecommendationContext(scope, issueId, { noDescend = false } = {}) {
    const context = await this.fetchIssueContext(scope, issueId);
    if (noDescend || context.children.length === 0) return context;
    const next = parentNextOf(context.children);
    if (!next) return context;
    return { ...context, focusedChild: await this.fetchIssueContext(scope, next.id) };
  }

  async fetchIssueComments(scope, issueId) {
    return readComments(clientFor(this, scope), issueId);
  }

  async fetchAttachment(scope, attachmentId) {
    const client = clientFor(this, scope);
    let attachment;
    try {
      attachment = await client.getAttachment(attachmentId);
    } catch (err) {
      if (err?.status === 404) return null;
      throw err;
    }
    if (!attachment) return null;
    const id = String(attachment.id ?? attachmentId);
    return {
      id,
      title: attachment.filename ?? null,
      url: attachmentUrl(attachment, id, siteFor(this, scope)),
    };
  }

  async issueDetail(scope, issueId) {
    const client = clientFor(this, scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return null;
    const epic = await readLinkedEpic(client, raw);
    const childRaws = await searchChildren(client, refOf(raw));
    const comments = await readComments(client, issueId);
    const issue = toCanonicalIssue(raw, siteFor(this, scope), epic ? toEpicRef(epic) : null);
    return {
      ...issue,
      trashed: false,
      parent: issue.parent
        ? { ...issue.parent, title: raw.fields.parent.fields?.summary ?? '' }
        : null,
      children: { nodes: Array.from(childRaws, toIssueRef) },
      comments: {
        nodes: comments.map(({ id, body, createdAt, user, authorId }) => ({
          id,
          body,
          createdAt,
          user: { id: authorId, name: user },
        })),
      },
      ...jiraIssueLinks(raw.fields?.issuelinks),
      ...(childRaws.truncated ? { truncated: { children: true } } : {}),
    };
  }

  async relations(scope, issueId) {
    const raw = await readIssueOrNull(clientFor(this, scope), issueId);
    if (!raw) return null;
    return { trashed: false, ...jiraIssueLinks(raw.fields?.issuelinks) };
  }

  async states(scope, teamId = null) {
    if (!teamId) return [];
    const issueTypes = (await clientFor(this, scope).getProjectStatuses(teamId)) ?? [];
    const byId = new Map();
    for (const status of issueTypes.flatMap((issueType) => issueType?.statuses ?? [])) {
      const id = idOf(status?.id);
      if (!id || byId.has(id)) continue;
      byId.set(id, {
        id,
        name: status.name || 'Unknown',
        type: jiraStatusToType(status),
        position: byId.size,
      });
    }
    return [...byId.values()];
  }

  async labels(scope) {
    const names = (await clientFor(this, scope).listAllLabels()) ?? [];
    return Array.from(names, (name) => ({ id: name, name }));
  }

  async viewer(scope) {
    const me = await clientFor(this, scope).getMyself();
    return {
      id: me?.accountId ?? null,
      name: me?.displayName ?? null,
      email: me?.emailAddress ?? null,
    };
  }

  async validateCredential(credential) {
    return buildClient(this, credential).getMyself();
  }

  async listScopes(accessToken) {
    return fetchJiraAccessibleResources(accessToken);
  }

  // --- Reads used by the write routes ----------------------------------------

  async issueWriteGuard(scope, issueId) {
    const client = clientFor(this, scope);
    const raw = await client.getIssue(issueId);
    if (!raw) return null;
    const description = descriptionOf(raw);
    // Walking the comments is only worth it for a periodical gate issue.
    const comments = extractPeriodicalGateId(description)
      ? (await readComments(client, issueId)).slice(-GUARD_COMMENT_LIMIT)
      : [];
    return {
      id: idOf(raw.id),
      identifier: raw.key ?? null,
      trashed: false,
      team: { id: teamIdOf(raw.fields?.project) || 'jira' },
      title: raw.fields?.summary ?? '',
      description,
      comments: { nodes: comments.map(({ id, body }) => ({ id, body })) },
    };
  }

  async issueDescription(scope, issueId) {
    const raw = await clientFor(this, scope).getIssue(issueId);
    if (!raw) return null;
    return { id: idOf(raw.id), description: descriptionOf(raw), trashed: false };
  }

  async issueLabels(scope, issueId) {
    const raw = await clientFor(this, scope).getIssue(issueId);
    if (!raw) return null;
    return {
      id: idOf(raw.id),
      trashed: false,
      labels: { nodes: labelsOf(raw).map((name) => ({ id: name, name })) },
    };
  }

  // --- Writes ----------------------------------------------------------------

  createFields() {
    return ['title', 'description', 'teamId'];
  }

  apiWriteFields() {
    return ['title', 'description', 'teamId', 'projectId'];
  }

  async createIssue(scope, { teamId, title, description, projectId } = {}) {
    if (!teamId) throw refuse('Jira needs a project to file the issue in');
    const client = clientFor(this, scope);

    const issueType = await readCreateIssueType(client, teamId);
    const screen = (await client.listCreateIssueTypeFields(teamId, issueType.id)) ?? [];

    const fields = {
      project: { key: String(teamId) },
      issuetype: { id: String(issueType.id) },
      summary: title ?? '',
    };
    const body = markdownToAdf(description);
    if (body.content.length) fields.description = body;

    const epicId = idOf(projectId) || null;
    let epicLinkField = null;
    if (epicId) {
      if (screen.some((field) => field.fieldId === 'parent')) {
        fields.parent = { id: epicId };
      } else {
        epicLinkField = findEpicLinkField(screen);
        if (!epicLinkField) {
          throw refuse(
            "This project's create screen for this issue type offers no epic field, so the issue cannot be filed under an epic",
          );
        }
      }
    }

    const unsettable = screen.filter(
      (field) =>
        field.required &&
        !field.hasDefaultValue &&
        !NEVER_REPORTED_CREATE_FIELDS.has(field.fieldId) &&
        field !== epicLinkField,
    );
    if (unsettable.length) {
      const names = unsettable.map((field) => field.name ?? field.fieldId).join(', ');
      throw refuse(
        `Jira needs ${names} to file a ${issueType.name}, which this integration cannot set; file it in Jira instead`,
      );
    }

    if (epicLinkField) {
      const epic = await readIssueOrNull(client, epicId);
      if (!epic) throw refuse(`Epic ${epicId} was not found`);
      fields[epicLinkField.fieldId] = epic.key;
    }

    let created;
    try {
      created = await client.createIssue({ fields });
    } catch (err) {
      if (err?.status === 400) throw refuse(`Jira refused the new issue: ${err.message}`);
      throw err;
    }

    const key = refOf(created) ?? 'the issue';
    let raw = null;
    let failure;
    try {
      raw = await client.getIssue(key);
    } catch (err) {
      failure = err;
    }
    if (!raw) {
      warn(`created ${key} but its re-read failed`, failure ?? 'nothing returned');
      throw new PartialWriteError(
        `Jira created ${key} but the confirmation re-read failed — do not retry the create, read the issue instead`,
        { applied: ['created'], failed: 're-read', status: failure?.status, cause: failure },
      );
    }
    return toCanonicalIssue(raw, siteFor(this, scope));
  }

  async updateIssue(scope, issueId, patch = {}) {
    const { title, description, stateId, projectId, parentId } = patch ?? {};
    if (projectId) {
      throw refuse(
        'Jira does not support moving an issue between projects through this integration yet',
      );
    }
    if (parentId === null) {
      throw refuse(
        'Jira does not support promoting an issue to top-level through this integration yet',
      );
    }

    const client = clientFor(this, scope);
    const site = siteFor(this, scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return null;

    // Settle every refusal before the first write, so a refused patch changes nothing.
    const fields = {};
    const applied = [];
    if (title !== undefined && title !== null) {
      fields.summary = title;
      applied.push('title');
    }
    if (description !== undefined) {
      if (!survivesRoundTrip(raw.fields?.description)) throw refuse(DESCRIPTION_REFUSAL);
      fields.description = markdownToAdf(description);
      applied.push('description');
    }
    const targetState = idOf(stateId);
    const transition =
      targetState !== null && targetState !== idOf(raw.fields?.status?.id)
        ? await findTransition(client, issueId, targetState)
        : null;

    if (applied.length) await client.updateIssue(issueId, { fields });
    if (transition) {
      try {
        await client.doTransition(issueId, transition.id);
      } catch (err) {
        if (!applied.length) throw err;
        warn(`update of ${issueId} landed ${applied.join('/')} but its transition failed`, err);
        throw new PartialWriteError(
          `Jira update partially applied: ${applied.join('/')} landed, stateId failed — retrying is safe (both writes are idempotent)`,
          { applied, failed: 'stateId', status: err?.status, cause: err },
        );
      }
      applied.push('stateId');
    }

    if (!applied.length) return toCanonicalIssue(raw, site);
    const fresh = await rereadAfterUpdate(client, issueId, applied);
    return fresh ? toCanonicalIssue(fresh, site) : null;
  }

  async updateIssueLabels(scope, issueId, labelIds) {
    const client = clientFor(this, scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return { success: false, issue: null };

    const current = new Set(labelsOf(raw));
    const wanted = new Set(labelIds ?? []);
    const changes = [
      ...[...wanted].filter((label) => !current.has(label)).map((label) => ({ add: label })),
      ...[...current].filter((label) => !wanted.has(label)).map((label) => ({ remove: label })),
    ];

    let fresh;
    if (changes.length) {
      await client.updateIssue(issueId, { update: { labels: changes } });
      fresh = await rereadAfterUpdate(client, issueId, ['labels']);
    } else {
      fresh = await readIssueOrNull(client, issueId);
    }
    if (!fresh) return { success: false, issue: null };
    return { success: true, issue: toCanonicalIssue(fresh, siteFor(this, scope)) };
  }

  async addLabel(scope, issueId, label) {
    const client = clientFor(this, scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return false;
    if (!labelsOf(raw).includes(label)) {
      await client.updateIssue(issueId, { update: { labels: [{ add: label }] } });
    }
    return true;
  }

  async removeLabel(scope, issueId, label) {
    const client = clientFor(this, scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return false;
    if (labelsOf(raw).includes(label)) {
      await client.updateIssue(issueId, { update: { labels: [{ remove: label }] } });
    }
    return true;
  }

  async createComment(scope, issueId, body) {
    const created = await clientFor(this, scope).createComment(issueId, {
      body: markdownToAdf(body),
    });
    if (!created) throw notFound(issueId);
    return toCanonicalComment(created);
  }

  // --- UI and identity ---------------------------------------------------------

  /** The project id is ignored: it is an epic id and could open an unrelated Jira project. */
  getCreateTaskUrl(_urlKey, _projectId) {
    const site = cleanSite(this.site);
    return site
      ? `${site}/secure/CreateIssue!default.jspa`
      : 'https://www.atlassian.com/software/jira';
  }

  get ui() {
    return {
      ...super.ui,
      estimates: false,
      subtasks: true,
      priority: false,
      displayName: 'Jira',
    };
  }

  get landingCatalogue() {
    return { blurb: 'your Jira Cloud sites, by API token or OAuth', order: 3 };
  }

  get addProvider() {
    return {
      blockedBy: null,
      createsWorkspace: false,
      authShapes: [
        { value: 'basic', label: 'API token' },
        { value: 'oauth', label: 'OAuth', requiresConfig: 'jiraOAuth' },
      ],
    };
  }

  get entryCta() {
    return {
      href: '/auth/jira/oauth?mode=new',
      isConfigured: isJiraOAuthConfigured,
      makes:
        'A new workspace for a Jira Cloud site. If you already have a Jira workspace, this opens that one instead.',
    };
  }

  get connectionUnit() {
    return 'site';
  }

  get scopeType() {
    return 'site';
  }
}

export const jiraProvider = new JiraProvider();
registerProvider(jiraProvider);
```

I haven't run this or tested it against your project. These are the choices I made where the definition was open:

- **Missing issues:** `updateIssue` and the label writes treat both an empty result and a 404 as missing. `issueWriteGuard`, `issueDescription`, `issueLabels`, `fetchIssueFields` and `fetchIssueContext` only handle an empty result, so a 404 passes through.
- **Label writes:** if the labels were saved but the re-read throws, you get a `PartialWriteError` with `applied: ['labels']`.
- **Clearing a description:** a `null` description is sent to Jira as an empty document, not as a literal `null`.
- **Bare list markers:** a line containing only `-` or `1.` reads as an empty list item. This lets a list that ends in an empty item survive the round trip.
- **Tabs in lists:** tabs in list indentation count as 4-column tab stops.
- **Text after a closing fence:** if text follows a closing code fence with no blank line between them, the whole block stays code, so nothing is lost.
- **`fetchProjectsList`:** it runs only the epics search. Epics known only from an issue's parent field appear in the dashboard read but not here.