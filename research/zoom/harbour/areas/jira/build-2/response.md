```js
// lib/providers/jira/index.js
//
// Jira Cloud provider: maps Jira REST data to the canonical issue/project/team
// shapes, writes edits back, and converts between ADF and Markdown.
//
// Hierarchy: a Jira project is the canonical *team*; an epic is the canonical
// *project*. Importing this module registers the provider singleton.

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
  }
}

const EPIC_LINK_NAME = 'Epic Link';
const EPIC_LINK_SCHEMA = 'com.pyxis.greenhopper.jira:gh-epic-link';
const GUARD_COMMENT_LIMIT = 20;
const UNKNOWN_STATE_ORDER = 2;

// Create-screen fields we either set ourselves or that Jira fills in.
const NEVER_REPORTED_FIELDS = new Set([
  'summary',
  'project',
  'issuetype',
  'description',
  'reporter',
  'parent',
]);

const LOSSY_DESCRIPTION_MESSAGE =
  "Cannot overwrite this issue's description: it contains Jira content this integration cannot round-trip losslessly — " +
  'an @-mention, emoji, smart link, table, attachment or panel; ' +
  'a list item holding more than one paragraph, or a nested list that starts with an empty item, has text after it, or sits beside another list of the same kind; ' +
  'a multi-paragraph quote, or a code block containing a blank line; ' +
  'text carrying two formatting marks at once; ' +
  'or a numbered list that does not start at 1. ' +
  'Edit the description in Jira instead';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const refuse = (message) => new RefResolutionError(message, { status: 422 });

const idOf = (value) => (value?.id === null || value?.id === undefined ? null : String(value.id));

/** What to address an issue by: its key, else its id. */
const refOf = (issue) => issue?.key ?? idOf(issue);

const quoteJql = (value) => `"${String(value).replace(/["\\]/g, '\\$&')}"`;

const isObject = (value) => value !== null && typeof value === 'object';

const trimSite = (site) =>
  typeof site === 'string' ? site.trim().replace(/\/+$/, '') || null : null;

const browseUrl = (site, key) => (site && key ? `${site}/browse/${key}` : null);

function warnDegraded(what, err) {
  console.warn(`[jira] ${what} failed, continuing without it: ${err?.message ?? err}`);
}

function partialWrite(message, details) {
  console.warn(`[jira] partial write: ${message}`);
  return new PartialWriteError(message, details);
}

/** Run a read that is allowed to fail. Resolves to null when it does. */
async function tryRead(what, read) {
  try {
    const result = await read();
    if (!result) {
      warnDegraded(what, new Error('nothing returned'));
      return null;
    }
    return result;
  } catch (err) {
    warnDegraded(what, err);
    return null;
  }
}

/** Real clients throw a 404 for a missing issue; test clients return null. */
async function readIssueOrNull(client, issueId) {
  try {
    return (await client.getIssue(issueId)) ?? null;
  } catch (err) {
    if (err?.status === 404) return null;
    throw err;
  }
}

function organizationNameOf(site) {
  try {
    return new URL(site).hostname.replace(/\.atlassian\.net$/i, '') || 'Jira';
  } catch {
    return 'Jira';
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
const CANCELED_RESOLUTIONS = new Set([
  "won't do",
  "won't fix",
  'cannot reproduce',
  'incomplete',
]);

const normalizeName = (name) =>
  typeof name === 'string'
    ? name.trim().toLowerCase().replace(/[\u2018\u2019]/g, "'")
    : '';

export function jiraStatusToType(status, resolution = null) {
  const name = normalizeName(status?.name);
  switch (status?.statusCategory?.key) {
    case 'new':
      return BACKLOG_NAMES.has(name) ? 'backlog' : 'unstarted';
    case 'indeterminate':
      return 'started';
    case 'done': {
      const resolved = normalizeName(resolution?.name);
      if (resolved === 'duplicate') return 'duplicate';
      if (CANCELED_NAMES.has(name) || CANCELED_RESOLUTIONS.has(resolved)) return 'canceled';
      return 'completed';
    }
    default:
      return 'unstarted';
  }
}

export function jiraStatusToCanonical(issue = {}) {
  const status = issue?.fields?.status;
  return {
    id: idOf(status),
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

const LINK_TYPES = new Map([
  ['Blocks', 'blocks'],
  ['Duplicate', 'duplicate'],
  ['Relates', 'related'],
]);

const linkTypeOf = (type) =>
  LINK_TYPES.get(type?.name) ?? (type?.outward || type?.name || 'related');

/** `{ id, identifier, title, state }` for any full or nested Jira issue. */
function toIssueRef(raw) {
  return {
    id: idOf(raw),
    identifier: raw?.key ?? null,
    title: raw?.fields?.summary ?? '',
    state: jiraStatusToCanonical(raw),
  };
}

export function jiraIssueLinks(issuelinks) {
  const relations = [];
  const inverseRelations = [];
  for (const link of Array.isArray(issuelinks) ? issuelinks : []) {
    const id = idOf(link);
    const type = linkTypeOf(link?.type);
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
// Hierarchy
// ---------------------------------------------------------------------------

function isEpicType(issuetype) {
  const level = issuetype?.hierarchyLevel;
  if (level === null || level === undefined) return issuetype?.name === 'Epic';
  return level === 1;
}

export function isEpicParent(parentField) {
  return isEpicType(parentField?.fields?.issuetype);
}

const isEpicIssue = (raw) => isEpicType(raw?.fields?.issuetype);

function parentOf(raw) {
  const parent = raw?.fields?.parent;
  return refOf(parent) ? parent : null;
}

/** The legacy Epic Link custom field's id, or null when the site has none. */
async function findEpicLinkFieldId(client) {
  const fields = (await client.listFields()) ?? [];
  const field =
    fields.find((f) => f?.schema?.custom === EPIC_LINK_SCHEMA) ??
    fields.find((f) => f?.name === EPIC_LINK_NAME);
  return field?.id ?? null;
}

/** The epic key (or id) an Epic Link field value names, or null. */
function epicLinkRef(raw, fieldId) {
  const value = fieldId ? raw?.fields?.[fieldId] : null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number') return String(value);
  if (typeof value?.key === 'string') return value.key || null;
  return null;
}

/**
 * Read the epic named by an issue's legacy Epic Link. Null when the issue has a
 * native parent, is itself an epic, has no link, or the lookup fails.
 */
async function readLinkedEpic(client, raw) {
  if (parentOf(raw) || isEpicIssue(raw)) return null;
  try {
    const ref = epicLinkRef(raw, await findEpicLinkFieldId(client));
    if (!ref) return null;
    const epic = await client.getIssue(ref);
    if (!epic) throw new Error(`epic ${ref} not found`);
    return epic;
  } catch (err) {
    warnDegraded(`Epic Link lookup for ${refOf(raw)}`, err);
    return null;
  }
}

const epicSummary = (epic) => ({ id: idOf(epic), name: epic?.fields?.summary ?? null });

function toCanonicalProject(epic, site) {
  return {
    ...epicSummary(epic),
    content: null,
    url: browseUrl(site, epic?.key),
    sortOrder: 0,
  };
}

const teamIdOf = (project) => project?.key || idOf(project);

// ---------------------------------------------------------------------------
// Canonical mapping
// ---------------------------------------------------------------------------

/** `linkedEpic` is `{ id, name }`, used only when there is no native parent. */
function toCanonicalIssue(raw, site, linkedEpic = null) {
  const fields = raw?.fields ?? {};
  const parent = parentOf(raw);
  const parentIsEpic = parent !== null && isEpicParent(parent);
  const state = jiraStatusToCanonical(raw);
  const priority = jiraPriorityToHarbour(fields.priority);
  const teamId = teamIdOf(fields.project);

  let project = null;
  if (parentIsEpic) project = epicSummary(parent);
  else if (!parent && linkedEpic) project = linkedEpic;

  return {
    source: SOURCE_JIRA,
    id: idOf(raw),
    identifier: raw?.key ?? null,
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
    url: browseUrl(site, raw?.key),
    parent: parent && !parentIsEpic ? { id: idOf(parent), identifier: parent.key ?? null } : null,
    project,
    team: teamId ? { id: teamId, name: fields.project.name ?? null } : null,
    state,
    assignee: fields.assignee ? { name: fields.assignee.displayName ?? null } : null,
    labels: { nodes: labelsOf(raw).map((name) => ({ name })) },
    relations: { nodes: [] },
  };
}

function labelsOf(raw) {
  const labels = raw?.fields?.labels;
  return Array.isArray(labels) ? labels : [];
}

function toCanonicalComment(comment) {
  return {
    id: idOf(comment),
    body: adfToMarkdown(comment?.body),
    createdAt: comment?.created ?? null,
    user: comment?.author?.displayName || 'jira',
    authorId: comment?.author?.accountId ?? null,
  };
}

async function readComments(client, issueId) {
  const comments = ((await client.listAllComments(issueId)) ?? []).map(toCanonicalComment);
  return comments.sort((a, b) => {
    const delta = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    return Number.isNaN(delta) ? 0 : delta;
  });
}

function attachmentUrl(attachment, id, site) {
  if (attachment?.content) return attachment.content;
  return site && id ? `${site}/rest/api/3/attachment/content/${encodeURIComponent(id)}` : null;
}

function attachmentNodes(raw, site) {
  const attachments = raw?.fields?.attachment;
  return (Array.isArray(attachments) ? attachments : []).map((attachment) => {
    const id = idOf(attachment);
    return {
      id,
      title: attachment?.filename ?? null,
      url: attachmentUrl(attachment, id, site),
      contentType: attachment?.mimeType ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Searches
// ---------------------------------------------------------------------------

function tierSearches(projectKeys) {
  const scope = `project in (${projectKeys.map(quoteJql).join(',')})`;
  const newest = 'ORDER BY updated DESC, key ASC';
  return [
    { tier: 'in-progress', jql: `${scope} AND statusCategory = "In Progress" ${newest}` },
    { tier: 'to-do', jql: `${scope} AND statusCategory = "To Do" ${newest}` },
    { tier: 'done', jql: `${scope} AND statusCategory = "Done" ${newest}` },
    { tier: 'epics', jql: `${scope} AND issuetype = Epic ORDER BY key ASC` },
    {
      tier: 'mine',
      jql: `${scope} AND assignee = currentUser() AND statusCategory != "Done" ${newest}`,
    },
  ];
}

async function searchChildren(client, parentRef) {
  const rows = await client.searchAllIssues(`parent = ${quoteJql(parentRef)} ORDER BY key ASC`, {
    fields: [...JIRA_ISSUE_FIELDS],
    cap: JIRA_DETAIL_CHILD_CAP,
  });
  return rows ?? [];
}

function isSameIssue(a, b) {
  const idA = idOf(a);
  const idB = idOf(b);
  if (idA !== null && idB !== null) return idA === idB;
  return Boolean(a?.key) && a.key === b?.key;
}

const stateRank = (ref) => getStateOrder(ref.state.type) ?? UNKNOWN_STATE_ORDER;

/** Turn search rows into a sorted, sliced ref list. Null rows mean "not read". */
function relatedList(rows, { exclude, limit, thenByIdentifier = false }) {
  const refs = (rows ?? [])
    .filter((row) => !exclude.some((other) => isSameIssue(row, other)))
    .map(toIssueRef)
    .sort((a, b) => {
      const byState = stateRank(a) - stateRank(b);
      if (byState !== 0 || !thenByIdentifier) return byState;
      return String(a.identifier).localeCompare(String(b.identifier));
    });
  return { items: refs.slice(0, limit), total: refs.length, cut: rows?.truncated === true };
}

/** The epic above `owner`, as `{ ref, project }` for the prompt context, or null. */
async function readContextEpic(client, owner) {
  const describe = (epic, fallbackName) => ({
    name: epic.fields?.summary ?? fallbackName ?? null,
    description: adfToMarkdown(epic.fields?.description) || null,
  });

  const parent = parentOf(owner);
  if (parent) {
    if (!isEpicParent(parent)) return null;
    const ref = refOf(parent);
    const nestedName = parent.fields?.summary ?? parent.key ?? null;
    const epic = await tryRead(`epic ${ref} read`, () => client.getIssue(ref));
    return { ref, project: epic ? describe(epic, nestedName) : { name: nestedName } };
  }

  const linked = await readLinkedEpic(client, owner);
  return linked ? { ref: refOf(linked), project: describe(linked, linked.key) } : null;
}

// ---------------------------------------------------------------------------
// ADF -> Markdown
// ---------------------------------------------------------------------------

const INLINE_TYPES = new Set(['text', 'hardBreak', 'mention', 'emoji', 'inlineCard']);
const LIST_TYPES = new Set(['bulletList', 'orderedList']);
const MARK_DELIMITERS = new Map([
  ['strong', '**'],
  ['em', '_'],
  ['strike', '~~'],
]);

const childrenOf = (node) =>
  Array.isArray(node?.content) ? node.content.filter(isObject) : [];

function adfToMarkdown(doc) {
  if (!isObject(doc)) return '';
  return renderBlocks(childrenOf(doc)).trim();
}

function renderBlocks(nodes) {
  return renderChunks(nodes)
    .map((chunk) => chunk.md)
    .filter((md) => md !== '')
    .join('\n\n');
}

/** Render block nodes to `{ md, list }` chunks; stray inline runs become paragraphs. */
function renderChunks(nodes) {
  const chunks = [];
  let inline = [];
  const flush = () => {
    if (inline.length > 0) chunks.push({ md: renderParagraph(inline), list: false });
    inline = [];
  };
  for (const node of nodes) {
    if (INLINE_TYPES.has(node.type)) {
      inline.push(node);
    } else {
      flush();
      chunks.push(...renderBlock(node));
    }
  }
  flush();
  return chunks;
}

function renderBlock(node) {
  const block = (md) => [{ md, list: false }];
  switch (node.type) {
    case 'paragraph':
      return block(renderParagraph(childrenOf(node)));
    case 'heading':
      return block(`${'#'.repeat(headingLevel(node))} ${renderInline(childrenOf(node))}`);
    case 'rule':
      return block('---');
    case 'blockquote':
      return block(renderBlocks(childrenOf(node)).replace(/^/gm, '> '));
    case 'codeBlock':
      return block(renderCodeBlock(node));
    case 'blockCard':
      return block(cardUrl(node));
    case 'bulletList':
    case 'orderedList':
      return [{ md: renderList(node), list: true }];
    default:
      return renderChunks(childrenOf(node));
  }
}

function headingLevel(node) {
  const level = Math.trunc(Number(node.attrs?.level));
  return Number.isNaN(level) ? 1 : Math.min(6, Math.max(1, level));
}

function renderCodeBlock(node) {
  const language = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
  const body = childrenOf(node)
    .map((child) => (child.type === 'hardBreak' ? '\n' : textOf(child)))
    .join('')
    .replace(/\n+$/, '');
  return `\`\`\`${language}\n${body === '' ? '' : `${body}\n`}\`\`\``;
}

function renderList(node) {
  return childrenOf(node)
    .map((item, index) => renderListItem(item, node.type === 'orderedList' ? `${index + 1}. ` : '- '))
    .join('\n');
}

function renderListItem(item, marker) {
  let body = '';
  let started = false;
  for (const { md, list } of renderChunks(childrenOf(item))) {
    if (md === '') continue;
    if (list) body += `\n${md}`;
    else body += started ? `\n\n${md}` : md;
    started = true;
  }
  return marker + body.replace(/\n(?!\n|$)/g, `\n${' '.repeat(marker.length)}`);
}

/** Inline nodes as `{ md, code }` pieces; `code` marks text that must stay verbatim. */
function inlinePieces(nodes) {
  return nodes.flatMap((node) => {
    switch (node.type) {
      case 'text':
        return [{ md: renderText(node), code: marksOf(node).some((m) => m.type === 'code') }];
      case 'hardBreak':
        return [{ md: '\n', code: false }];
      case 'mention':
        return [{ md: mentionText(node), code: false }];
      case 'emoji':
        return [{ md: String(node.attrs?.text || node.attrs?.shortName || ''), code: false }];
      case 'inlineCard':
      case 'blockCard':
        return [{ md: cardUrl(node), code: false }];
      default:
        return inlinePieces(childrenOf(node));
    }
  });
}

function mentionText(node) {
  if (node.attrs?.text) return String(node.attrs.text);
  return node.attrs?.id ? `@${node.attrs.id}` : '';
}

const cardUrl = (node) => (typeof node.attrs?.url === 'string' ? node.attrs.url : '');

const renderInline = (nodes) =>
  inlinePieces(nodes)
    .map((piece) => piece.md)
    .join('');

function renderParagraph(nodes) {
  // Track which lines begin inside a code span: a backslash there would be content.
  const lines = [{ text: '', inCode: false }];
  for (const { md, code } of inlinePieces(nodes)) {
    const [head, ...rest] = md.split('\n');
    lines.at(-1).text += head;
    for (const text of rest) lines.push({ text, inCode: code });
  }
  return lines
    .map(({ text, inCode }) => (inCode ? text : escapeLineStart(text)))
    .join('\n');
}

/** Stop a paragraph line from reading as a heading, rule, quote or list item. */
function escapeLineStart(line) {
  const numbered = /^\s*\d+(?=\.(?:\s|$))/.exec(line);
  if (numbered) return `${numbered[0]}\\${line.slice(numbered[0].length)}`;
  if (/^\s*(?:#{1,6}(?:\s|$)|-{3,}\s*$|-(?:\s|$)|>\s)/.test(line)) {
    return line.replace(/\S/, '\\$&');
  }
  return line;
}

const textOf = (node) => (typeof node.text === 'string' ? node.text : '');
const marksOf = (node) => (Array.isArray(node.marks) ? node.marks.filter(isObject) : []);

function renderText(node) {
  const marks = marksOf(node);
  const text = textOf(node);
  let md = marks.some((mark) => mark.type === 'code')
    ? renderCodeSpan(text)
    : text.replace(/[\\[\]*_~`]/g, '\\$&');
  for (const mark of marks) {
    if (mark.type === 'link') {
      if (typeof mark.attrs?.href === 'string') {
        md = `[${md}](${mark.attrs.href.replace(/[\\()]/g, '\\$&')})`;
      }
      continue;
    }
    const delimiter = MARK_DELIMITERS.get(mark.type);
    if (delimiter && md !== '') md = `${delimiter}${md}${delimiter}`;
  }
  return md;
}

function renderCodeSpan(text) {
  if (text === '') return '';
  const longest = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
  const fence = '`'.repeat(longest + 1);
  const needsPad =
    text.startsWith('`') ||
    text.endsWith('`') ||
    (text.startsWith(' ') && text.endsWith(' ') && /[^ \n]/.test(text));
  const pad = needsPad ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

// ---------------------------------------------------------------------------
// Markdown -> ADF
// ---------------------------------------------------------------------------

function markdownToAdf(markdown) {
  const text = typeof markdown === 'string' ? markdown.replace(/\r\n/g, '\n').trim() : '';
  return {
    type: 'doc',
    version: 1,
    content: text === '' ? [] : text.split(/\n{2,}/).map(parseBlock),
  };
}

function parseBlock(block) {
  const lines = block.split('\n');

  if (lines.length > 1 && lines[0].startsWith('```')) return parseFence(lines);

  if (/^[^\S\n]*-{3,}[^\S\n]*$/.test(block)) return { type: 'rule' };

  const heading = /^(#{1,6})\s+(\S[\s\S]*)$/.exec(block);
  if (heading) {
    return {
      type: 'heading',
      attrs: { level: heading[1].length },
      content: parseInline(heading[2].trim()),
    };
  }

  if (lines.every((line) => /^>\s/.test(line))) {
    const quoted = lines.map((line) => line.slice(2)).join('\n').trim();
    return { type: 'blockquote', content: [paragraphOf(quoted)] };
  }

  return parseList(lines) ?? paragraphOf(block);
}

function parseFence([opening, ...body]) {
  const language = opening.slice(3).trim();
  if (body.at(-1).trim() === '```') body.pop();
  const text = body.join('\n');
  return {
    type: 'codeBlock',
    ...(language ? { attrs: { language } } : {}),
    content: text === '' ? [] : [{ type: 'text', text }],
  };
}

function paragraphOf(text) {
  const content = parseInline(text).flatMap(splitHardBreaks);
  return { type: 'paragraph', content: content.length > 0 ? content : [{ type: 'text', text: '' }] };
}

/** A newline inside a run becomes a hardBreak between runs carrying the same marks. */
function splitHardBreaks(node) {
  if (!node.text.includes('\n')) return [node];
  return node.text.split('\n').flatMap((text, index) => [
    ...(index > 0 ? [{ type: 'hardBreak' }] : []),
    ...(text === '' ? [] : [{ ...node, text }]),
  ]);
}

/** Display width of leading whitespace, with tabs advancing to multiples of 4. */
function indentWidth(whitespace) {
  let width = 0;
  for (const ch of whitespace) width += ch === '\t' ? 4 - (width % 4) : 1;
  return width;
}

/** The single list a block forms, or null when it is not entirely one list. */
function parseList(lines) {
  const items = [];
  for (const line of lines) {
    const match = /^(\s*)([-*]|\d+\.)(?:(\s+)([\s\S]*))?$/.exec(line);
    if (!match) return null;
    const [, lead, marker, gap = '', text = ''] = match;
    const indent = indentWidth(lead);
    items.push({
      indent,
      column: indent + marker.length + Math.min(gap.length, 5),
      type: marker.endsWith('.') ? 'orderedList' : 'bulletList',
      text: text.trim(),
    });
  }
  const lists = buildLists(items);
  return lists.length === 1 ? lists[0] : null;
}

function buildLists(items) {
  const lists = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    let end = i + 1;
    while (end < items.length && items[end].indent >= item.column) end += 1;
    const node = {
      type: 'listItem',
      content: [paragraphOf(item.text), ...buildLists(items.slice(i + 1, end))],
    };
    if (lists.at(-1)?.type === item.type) lists.at(-1).content.push(node);
    else lists.push({ type: item.type, content: [node] });
    i = end;
  }
  return lists;
}

const PUNCTUATION_CHAR = new RegExp(`^(?:${ASCII_PUNCTUATION})$`);
const OUTSIDE_STAR = /^[\s\p{P}\p{S}]$/u;

const isEscapeAt = (src, i) =>
  src[i] === '\\' && i + 1 < src.length && PUNCTUATION_CHAR.test(src[i + 1]);

const unescapeMarkdown = (text) => text.replace(markdownEscapeRegex(), '$1');

const markedText = (text, type, attrs) => ({
  type: 'text',
  text,
  marks: [attrs ? { type, attrs } : { type }],
});

/** Parse inline Markdown to text nodes. Newlines stay inside the text. */
function parseInline(src) {
  const nodes = [];
  const unclosedRuns = new Set(); // backtick run lengths known to have no closer ahead
  let literal = '';
  let i = 0;

  while (i < src.length) {
    if (isEscapeAt(src, i)) {
      literal += src[i + 1];
      i += 2;
      continue;
    }

    let match = null;
    if (src[i] === '`') {
      const length = backtickRun(src, i);
      match = unclosedRuns.has(length) ? null : matchCodeSpan(src, i, length);
      if (!match) {
        unclosedRuns.add(length);
        literal += src.slice(i, i + length);
        i += length;
        continue;
      }
    } else if (src[i] === '[') {
      match = matchLink(src, i);
    } else if (src[i] === '*') {
      match = matchDelimited(src, i, '**', 'strong') ?? matchStarEm(src, i);
    } else if (src[i] === '~') {
      match = matchDelimited(src, i, '~~', 'strike');
    } else if (src[i] === '_') {
      match = matchDelimited(src, i, '_', 'em');
    }

    if (match) {
      if (literal !== '') nodes.push({ type: 'text', text: literal });
      literal = '';
      nodes.push(match.node);
      i = match.end;
    } else {
      literal += src[i];
      i += 1;
    }
  }

  if (literal !== '') nodes.push({ type: 'text', text: literal });
  return nodes;
}

function backtickRun(src, start) {
  let end = start;
  while (src[end] === '`') end += 1;
  return end - start;
}

function matchCodeSpan(src, start, length) {
  let i = src.indexOf('`', start + length);
  while (i !== -1) {
    const run = backtickRun(src, i);
    if (run === length) {
      let text = src.slice(start + length, i);
      if (text.startsWith(' ') && text.endsWith(' ') && /[^ \n]/.test(text)) {
        text = text.slice(1, -1);
      }
      return { node: markedText(text, 'code'), end: i + run };
    }
    i = src.indexOf('`', i + run);
  }
  return null;
}

/** Index of the first unescaped character of `stops` at or after `from`, or -1. */
function findUnescaped(src, from, stops) {
  let i = from;
  while (i < src.length) {
    if (isEscapeAt(src, i)) i += 2;
    else if (stops.includes(src[i])) return i;
    else i += 1;
  }
  return -1;
}

function matchDelimited(src, start, delimiter, type) {
  if (!src.startsWith(delimiter, start)) return null;
  const from = start + delimiter.length;
  const close = findUnescaped(src, from, delimiter[0]);
  // A lone delimiter character before the closer makes the opener literal.
  if (close <= from || !src.startsWith(delimiter, close)) return null;
  return {
    node: markedText(unescapeMarkdown(src.slice(from, close)), type),
    end: close + delimiter.length,
  };
}

function matchStarEm(src, start) {
  const close = findUnescaped(src, start + 1, '*[`_~');
  if (close <= start + 1 || src[close] !== '*') return null;
  const inner = src.slice(start + 1, close);
  if (/^\s|\s$/.test(inner)) return null;
  const isOutside = (ch) => ch === undefined || OUTSIDE_STAR.test(ch);
  if (!isOutside(src[start - 1]) || !isOutside(src[close + 1])) return null;
  return { node: markedText(unescapeMarkdown(inner), 'em'), end: close + 1 };
}

function matchLink(src, start) {
  const close = findUnescaped(src, start + 1, '[]');
  if (close === -1 || src[close] !== ']' || src[close + 1] !== '(') return null;
  const hrefStart = close + 2;
  let i = hrefStart;
  while (i < src.length && src[i] !== ')') {
    i += src[i] === '\\' && i + 1 < src.length && '\\()'.includes(src[i + 1]) ? 2 : 1;
  }
  if (i >= src.length) return null;
  const href = src.slice(hrefStart, i).replace(/\\([\\()])/g, '$1');
  return {
    node: markedText(unescapeMarkdown(src.slice(start + 1, close)), 'link', { href }),
    end: i + 1,
  };
}

// ---------------------------------------------------------------------------
// Round-trip check
// ---------------------------------------------------------------------------

/**
 * True when Markdown can carry this stored description without loss, so that
 * overwriting it with edited Markdown destroys nothing the editor never saw.
 */
function isRoundTrippable(doc) {
  if (doc === null || doc === undefined) return true;
  if (!isObject(doc)) return false;
  const content = doc.content ?? [];
  if (!Array.isArray(content)) return false;

  const stored = content.map(normalizeNode).filter((node, i) => i === 0 || !isEmptyParagraph(node));
  if (stored.some(hasRefusedShape)) return false;

  const back = markdownToAdf(adfToMarkdown(doc)).content.map(normalizeNode);
  return isDeepStrictEqual(stored, back);
}

/** Remove only the differences accepted as losses; anything else must compare equal. */
function normalizeNode(node) {
  if (!isObject(node)) return node;
  const out = normalizeAttrs(node);
  if (Array.isArray(out.marks)) {
    out.marks = out.marks.map((mark) => (isObject(mark) ? normalizeAttrs(mark) : mark));
  }
  if (out.type === 'paragraph' || out.type === 'codeBlock') out.content ??= [];
  if (Array.isArray(out.content)) {
    out.content = dropEmptyRuns(out.content).map(normalizeNode);
  }
  return out;
}

function normalizeAttrs(node) {
  const out = { ...node };
  if (!isObject(out.attrs) || Array.isArray(out.attrs)) return out;
  const { localId, ...attrs } = out.attrs;
  const hadLocalId = Object.hasOwn(out.attrs, 'localId');
  const isOrdered = out.type === 'orderedList';
  if (isOrdered && attrs.order === 1) delete attrs.order;
  if (Object.keys(attrs).length === 0 && (hadLocalId || isOrdered)) delete out.attrs;
  else out.attrs = attrs;
  return out;
}

const isMarkedRun = (node) => node?.type === 'text' && node.marks?.length > 0;
const isEmptyRun = (node) => node?.type === 'text' && node.text === '' && !isMarkedRun(node);

function dropEmptyRuns(nodes) {
  if (nodes.every(isEmptyRun)) return [];
  return nodes.filter(
    (node, i) => !(isEmptyRun(node) && (isMarkedRun(nodes[i - 1]) || isMarkedRun(nodes[i + 1]))),
  );
}

/** An empty paragraph carrying nothing else, such as attrs or block marks. */
const isEmptyParagraph = (node) =>
  node?.type === 'paragraph' &&
  node.content?.length === 0 &&
  Object.keys(node).every((key) => key === 'type' || key === 'content');

const isCodeRun = (node) =>
  isMarkedRun(node) && Array.isArray(node.marks) && node.marks.some((m) => m?.type === 'code');

/** Shapes refused outright, whatever the comparison says. Expects normalized nodes. */
function hasRefusedShape(node) {
  if (!isObject(node)) return true;
  if (node.marks?.length > 1) return true;
  if (!Array.isArray(node.content)) return false;
  return node.content.some((child, i) => {
    if (isCodeRun(child) && isCodeRun(node.content[i + 1])) return true;
    // "- a\n  - " displays as a setext heading rather than a nested list.
    if (node.type === 'listItem' && LIST_TYPES.has(child?.type) && startsWithEmptyItem(child)) {
      return true;
    }
    return hasRefusedShape(child);
  });
}

function startsWithEmptyItem(list) {
  const first = list.content?.[0]?.content?.[0];
  return !first || (first.type === 'paragraph' && first.content?.length === 0);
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

  // --- Credentials ---------------------------------------------------------

  _clientFor(scope) {
    if (!isObject(scope)) {
      if (!this.client) {
        throw new Error(
          'JiraProvider: client not configured (call configure({ client }) at boot)',
        );
      }
      return this.client;
    }
    if (scope.ambiguousCallScope) {
      throw new Error(
        'JiraProvider: this workspace has several Jira bindings and the active one could not be identified — refusing to guess which site to call',
      );
    }
    if (scope.authType === 'oauth') {
      const { accessToken, cloudId, site } = scope;
      if (!accessToken || !cloudId) {
        throw new Error(
          'JiraProvider: OAuth credential is missing accessToken/cloudId (cannot build a request-time client)',
        );
      }
      return this.#buildClient({ authType: 'oauth', accessToken, cloudId, site });
    }
    const { email, apiToken, site } = scope;
    if (!apiToken || !site) {
      throw new Error(
        'JiraProvider: credential is missing apiToken/site (cannot build a request-time client)',
      );
    }
    return this.#buildClient({ email, apiToken, site });
  }

  #buildClient(credential) {
    return this.clientFactory ? this.clientFactory(credential) : createJiraClient(credential);
  }

  #siteFor(scope) {
    return trimSite(isObject(scope) ? scope.site : null) ?? trimSite(this.site);
  }

  async validateCredential(credential) {
    return this.#buildClient(credential).getMyself();
  }

  async listScopes(accessToken) {
    return fetchJiraAccessibleResources(accessToken);
  }

  // --- Dashboard reads -----------------------------------------------------

  async fetchProjects(scope, teamId = null, opts = {}) {
    const allowCut = opts?.allowCut === true;
    const client = this._clientFor(scope);
    const site = this.#siteFor(scope);
    const organizationName = organizationNameOf(site);

    let projectKeys = [teamId];
    let projectWalkCapped = false;
    if (!teamId) {
      const jiraProjects = (await client.listAllProjects()) ?? [];
      projectWalkCapped = jiraProjects.truncated === true;
      projectKeys = jiraProjects.map(teamIdOf).filter(Boolean);
    }
    if (projectKeys.length === 0) {
      return {
        organizationName,
        projects: [],
        issues: [],
        truncated: false,
        cappedTiers: [],
        failedTiers: [],
      };
    }

    let epicLinkFieldId = null;
    try {
      epicLinkFieldId = await findEpicLinkFieldId(client);
    } catch (err) {
      warnDegraded('Epic Link field lookup', err);
    }
    const fields = epicLinkFieldId
      ? [...JIRA_ISSUE_FIELDS, epicLinkFieldId]
      : [...JIRA_ISSUE_FIELDS];

    const cappedTiers = [];
    const failedTiers = [];
    const rowsById = new Map();
    for (const { tier, jql } of tierSearches(projectKeys)) {
      const cap = JIRA_TIER_CAPS[tier];
      let rows;
      try {
        rows = (await client.searchAllIssues(jql, { fields, cap })) ?? [];
      } catch (err) {
        if (tier === 'in-progress') throw err;
        warnDegraded(`dashboard tier "${tier}"`, err);
        failedTiers.push(tier);
        continue;
      }
      if (rows.truncated) {
        if (tier === 'in-progress' && !allowCut) {
          throw new JiraInProgressCapExceededError(jql, cap);
        }
        cappedTiers.push(tier);
      }
      for (const row of rows) {
        const id = refOf({ id: row?.id }) ?? row?.key;
        if (id && !rowsById.has(id)) rowsById.set(id, row);
      }
    }
    const truncated = cappedTiers.length > 0 || failedTiers.length > 0;
    if (projectWalkCapped) cappedTiers.push('projects');

    const rows = [...rowsById.values()];
    const epics = new Map();
    const epicsByRef = new Map();
    const addEpic = (epic) => {
      const id = idOf(epic) ?? epic.key;
      if (epics.has(id)) return;
      epics.set(id, epic);
      epicsByRef.set(id, epic);
      if (epic.key) epicsByRef.set(epic.key, epic);
    };
    rows.filter(isEpicIssue).forEach(addEpic);
    // Epics outside the searched set are still named by their issues.
    rows.map(parentOf).filter((parent) => parent && isEpicParent(parent)).forEach(addEpic);

    const issues = rows
      .filter((row) => !isEpicIssue(row))
      .map((row) => {
        const linked = epicsByRef.get(epicLinkRef(row, epicLinkFieldId));
        return toCanonicalIssue(row, site, linked ? epicSummary(linked) : null);
      });

    return {
      organizationName,
      projects: [...epics.values()].map((epic) => toCanonicalProject(epic, site)),
      issues,
      truncated,
      cappedTiers,
      failedTiers,
    };
  }

  async fetchProjectsList(scope) {
    const client = this._clientFor(scope);
    const site = this.#siteFor(scope);
    const projectKeys = ((await client.listAllProjects()) ?? []).map(teamIdOf).filter(Boolean);
    if (projectKeys.length === 0) return [];
    const { jql } = tierSearches(projectKeys).find(({ tier }) => tier === 'epics');
    const rows =
      (await client.searchAllIssues(jql, {
        fields: [...JIRA_ISSUE_FIELDS],
        cap: JIRA_TIER_CAPS.epics,
      })) ?? [];
    if (rows.truncated) {
      console.warn(`[jira] epic list was cut at its ${JIRA_TIER_CAPS.epics}-issue cap`);
    }
    return rows.filter(isEpicIssue).map((epic) => toCanonicalProject(epic, site));
  }

  async fetchTeams(scope) {
    const jiraProjects = (await this._clientFor(scope).listAllProjects()) ?? [];
    const teams = jiraProjects.map((project) => ({
      id: teamIdOf(project),
      name: project?.name ?? null,
      key: project?.key ?? null,
    }));
    teams.truncated = jiraProjects.truncated === true;
    return teams;
  }

  // --- Issue reads ---------------------------------------------------------

  async fetchIssueFields(scope, issueId) {
    const client = this._clientFor(scope);
    const raw = await client.getIssue(issueId);
    if (!raw) throw new Error(`Issue not found: ${issueId}`);
    const epic = await readLinkedEpic(client, raw);
    return toCanonicalIssue(raw, this.#siteFor(scope), epic ? epicSummary(epic) : null);
  }

  async fetchIssueContext(scope, issueId) {
    const client = this._clientFor(scope);
    const site = this.#siteFor(scope);

    // These three are the task itself: a failure here fails the call.
    const raw = await client.getIssue(issueId);
    if (!raw) throw new Error(`Issue not found: ${issueId}`);
    const childRows = await searchChildren(client, refOf(raw));
    const comments = await readComments(client, issueId);

    // Everything below is surrounding context and degrades instead.
    const nestedParent = parentOf(raw);
    const storyRef = nestedParent && !isEpicParent(nestedParent) ? nestedParent : null;
    const story = storyRef
      ? await tryRead(`parent ${refOf(storyRef)} read`, () => client.getIssue(refOf(storyRef)))
      : null;

    const epicOwner = storyRef ? story : raw;
    const epic =
      epicOwner && !isEpicIssue(raw) ? await readContextEpic(client, epicOwner) : null;

    const siblingParent = storyRef ? refOf(storyRef) : epic?.ref;
    const siblingRows = siblingParent
      ? await tryRead(`siblings under ${siblingParent}`, () =>
          searchChildren(client, siblingParent),
        )
      : null;
    const cousinRows =
      storyRef && epic
        ? await tryRead(`cousins under ${epic.ref}`, () => searchChildren(client, epic.ref))
        : null;

    const siblings = relatedList(siblingRows, { exclude: [raw], limit: SIBLING_CAP });
    const cousins = relatedList(cousinRows, {
      exclude: [raw, storyRef],
      limit: COUSIN_CAP,
      thenByIdentifier: true,
    });

    const fields = raw.fields ?? {};
    const description = adfToMarkdown(fields.description);
    const storyDescription = story ? adfToMarkdown(story.fields?.description) : '';

    let parent = null;
    if (storyRef) {
      const source = story ?? storyRef;
      const ref = toIssueRef(source);
      parent = {
        ...ref,
        id: ref.id ?? idOf(storyRef),
        identifier: ref.identifier ?? storyRef.key ?? null,
        state: source.fields?.status ? ref.state : null,
        ...(storyDescription ? { description: storyDescription } : {}),
      };
    }

    let project = epic?.project ?? null;
    if (!project && fields.project?.name) {
      project = { name: fields.project.name, description: null };
    }

    const ownAttachments = collectIssueAttachments({
      description,
      formalAttachmentNodes: attachmentNodes(raw, site),
    });
    const ancestors = story
      ? [
          {
            identifier: parent.identifier,
            title: parent.title,
            description: storyDescription,
            attachments: attachmentNodes(story, site),
          },
        ]
      : [];

    return {
      issue: {
        id: idOf(raw),
        identifier: raw.key ?? null,
        title: fields.summary ?? '',
        description,
        url: browseUrl(site, raw.key),
        state: jiraStatusToCanonical(raw),
        labels: [...labelsOf(raw)],
        blockedBy: jiraIssueLinks(fields.issuelinks)
          .inverseRelations.nodes.filter((link) => link.type === 'blocks')
          .map(({ issue }) => ({
            identifier: issue.identifier,
            title: issue.title,
            state: { name: issue.state.name, type: issue.state.type },
          })),
        createdAt: fields.created ?? null,
        updatedAt: fields.updated ?? null,
      },
      parent,
      siblings: siblings.items,
      siblingsTotal: siblings.total,
      siblingsCut: siblings.cut,
      parentChildCount: storyRef && siblingRows ? siblings.total + 1 : null,
      cousins: cousins.items,
      cousinsTotal: cousins.total,
      cousinsCut: cousins.cut,
      project,
      children: childRows.map((row) => toCanonicalIssue(row, site)),
      childrenCapped: childRows.truncated === true,
      attachments: mergeAncestorAttachments(ownAttachments, ancestors),
      comments,
    };
  }

  async fetchRecommendationContext(scope, issueId, { noDescend = false } = {}) {
    const context = await this.fetchIssueContext(scope, issueId);
    if (noDescend || context.children.length === 0) return context;
    const next = parentNextOf(context.children);
    if (!next) return context;
    const focusedChild = await this.fetchIssueContext(scope, next.id ?? next.identifier);
    return { ...context, focusedChild };
  }

  async fetchIssueComments(scope, issueId) {
    return readComments(this._clientFor(scope), issueId);
  }

  async fetchAttachment(scope, attachmentId) {
    const client = this._clientFor(scope);
    let attachment;
    try {
      attachment = await client.getAttachment(attachmentId);
    } catch (err) {
      if (err?.status === 404) return null;
      throw err;
    }
    if (!attachment) return null;
    const id = idOf(attachment) ?? String(attachmentId);
    return {
      id,
      title: attachment.filename ?? null,
      url: attachmentUrl(attachment, id, this.#siteFor(scope)),
    };
  }

  async issueDetail(scope, issueId) {
    const client = this._clientFor(scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return null;

    const epic = await readLinkedEpic(client, raw);
    const childRows = await searchChildren(client, refOf(raw));
    const comments = await readComments(client, issueId);

    const issue = toCanonicalIssue(raw, this.#siteFor(scope), epic ? epicSummary(epic) : null);
    return {
      ...issue,
      trashed: false,
      parent: issue.parent && {
        ...issue.parent,
        title: raw.fields.parent.fields?.summary ?? '',
      },
      children: { nodes: childRows.map(toIssueRef) },
      comments: {
        nodes: comments.map(({ id, body, createdAt, user, authorId }) => ({
          id,
          body,
          createdAt,
          user: { id: authorId, name: user },
        })),
      },
      ...jiraIssueLinks(raw.fields?.issuelinks),
      ...(childRows.truncated ? { truncated: { children: true } } : {}),
    };
  }

  async relations(scope, issueId) {
    const raw = await readIssueOrNull(this._clientFor(scope), issueId);
    return raw ? { trashed: false, ...jiraIssueLinks(raw.fields?.issuelinks) } : null;
  }

  // --- Catalogue reads -----------------------------------------------------

  async states(scope, teamId = null) {
    if (!teamId) return [];
    const issueTypes = (await this._clientFor(scope).getProjectStatuses(teamId)) ?? [];
    const byId = new Map();
    for (const status of issueTypes.flatMap((type) => type?.statuses ?? [])) {
      const id = idOf(status);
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
    const names = (await this._clientFor(scope).listAllLabels()) ?? [];
    return names.map((name) => ({ id: name, name }));
  }

  async viewer(scope) {
    const me = await this._clientFor(scope).getMyself();
    return {
      id: me?.accountId ?? null,
      name: me?.displayName || null,
      email: me?.emailAddress || null,
    };
  }

  // --- Reads used by the write routes --------------------------------------

  async issueWriteGuard(scope, issueId) {
    const client = this._clientFor(scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return null;
    const description = adfToMarkdown(raw.fields?.description);
    // Only periodical gates consult the comments, so other issues skip the walk.
    const comments = extractPeriodicalGateId(description)
      ? (await readComments(client, issueId)).slice(-GUARD_COMMENT_LIMIT)
      : [];
    return {
      id: idOf(raw),
      identifier: raw.key ?? null,
      trashed: false,
      team: { id: teamIdOf(raw.fields?.project) || 'jira' },
      title: raw.fields?.summary ?? '',
      description,
      comments: { nodes: comments.map(({ id, body }) => ({ id, body })) },
    };
  }

  async issueDescription(scope, issueId) {
    const raw = await readIssueOrNull(this._clientFor(scope), issueId);
    if (!raw) return null;
    return {
      id: idOf(raw),
      description: adfToMarkdown(raw.fields?.description),
      trashed: false,
    };
  }

  async issueLabels(scope, issueId) {
    const raw = await readIssueOrNull(this._clientFor(scope), issueId);
    if (!raw) return null;
    return {
      id: idOf(raw),
      trashed: false,
      labels: { nodes: labelsOf(raw).map((name) => ({ id: name, name })) },
    };
  }

  // --- Writes --------------------------------------------------------------

  createFields() {
    return ['title', 'description', 'teamId'];
  }

  apiWriteFields() {
    return ['title', 'description', 'teamId', 'projectId'];
  }

  async createIssue(scope, { teamId, title, description, projectId } = {}) {
    if (!teamId) throw refuse('Jira needs a project to file the issue in');
    const client = this._clientFor(scope);

    let issueTypes;
    try {
      issueTypes = (await client.listCreateIssueTypes(teamId)) ?? [];
    } catch (err) {
      if (err?.status === 404) throw refuse(`Jira project ${teamId} was not found`);
      throw err;
    }
    const standardTypes = issueTypes.filter((type) => type && !type.subtask);
    const issueType =
      standardTypes.find((type) => type.name === 'Task') ??
      standardTypes.find((type) => (type.hierarchyLevel ?? 0) === 0);
    if (!issueType) {
      throw refuse(
        `Jira project ${teamId} offers no standard issue type this integration can file`,
      );
    }

    const screen = (await client.listCreateIssueTypeFields(teamId, issueType.id)) ?? [];
    const wantsEpic = projectId !== null && projectId !== undefined && projectId !== '';
    const hasParentField = screen.some((field) => field?.fieldId === 'parent');
    const epicLinkField =
      wantsEpic && !hasParentField
        ? screen.find((field) => field?.name === EPIC_LINK_NAME)
        : undefined;
    if (wantsEpic && !hasParentField && !epicLinkField) {
      throw refuse(
        "This project's create screen for this issue type offers no epic field, so the issue cannot be filed under an epic",
      );
    }

    const unsettable = screen.filter(
      (field) =>
        field?.required &&
        !field.hasDefaultValue &&
        !NEVER_REPORTED_FIELDS.has(field.fieldId) &&
        field !== epicLinkField,
    );
    if (unsettable.length > 0) {
      const names = unsettable.map((field) => field.name ?? field.fieldId).join(', ');
      throw refuse(
        `Jira needs ${names} to file a ${issueType.name}, which this integration cannot set; file it in Jira instead`,
      );
    }

    const fields = {
      project: { key: teamId },
      issuetype: { id: issueType.id },
      summary: title,
    };
    if (description) fields.description = markdownToAdf(description);
    if (wantsEpic && hasParentField) {
      fields.parent = { id: String(projectId) };
    } else if (epicLinkField) {
      const epic = await readIssueOrNull(client, projectId);
      if (!epic) throw refuse(`Epic ${projectId} was not found`);
      fields[epicLinkField.fieldId] = epic.key;
    }

    let created;
    try {
      created = await client.createIssue({ fields });
    } catch (err) {
      if (err?.status === 400) throw refuse(`Jira refused the new issue: ${err.message}`);
      throw err;
    }

    const createdRef = refOf(created);
    let raw = null;
    let cause;
    try {
      raw = createdRef ? await client.getIssue(createdRef) : null;
    } catch (err) {
      cause = err;
    }
    if (!raw) {
      throw partialWrite(
        `Jira created ${createdRef ?? 'the issue'} but the confirmation re-read failed — do not retry the create, read the issue instead`,
        { applied: ['created'], failed: 're-read', status: cause?.status, cause },
      );
    }
    return toCanonicalIssue(raw, this.#siteFor(scope));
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

    const client = this._clientFor(scope);
    const site = this.#siteFor(scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return null;

    // Settle every refusal before the first write.
    const fields = {};
    const fieldNames = [];
    if (title !== undefined && title !== null) {
      fields.summary = title;
      fieldNames.push('title');
    }
    if (description !== undefined) {
      if (!isRoundTrippable(raw.fields?.description)) throw refuse(LOSSY_DESCRIPTION_MESSAGE);
      fields.description = markdownToAdf(description);
      fieldNames.push('description');
    }
    const wantsState =
      stateId !== undefined && stateId !== null && String(stateId) !== idOf(raw.fields?.status);
    const transition = wantsState ? await this.#findTransition(client, issueId, stateId) : null;

    const applied = [];
    if (fieldNames.length > 0) {
      await client.updateIssue(issueId, { fields });
      applied.push(...fieldNames);
    }
    if (transition) {
      try {
        await client.doTransition(issueId, transition.id);
      } catch (err) {
        if (applied.length === 0) throw err;
        throw partialWrite(
          `Jira update partially applied: ${applied.join('/')} landed, stateId failed — retrying is safe (both writes are idempotent)`,
          { applied, failed: 'stateId', status: err?.status, cause: err },
        );
      }
      applied.push('stateId');
    }

    if (applied.length === 0) return toCanonicalIssue(raw, site);
    const updated = await this.#rereadAfterWrite(client, issueId, applied);
    return updated ? toCanonicalIssue(updated, site) : null;
  }

  async #findTransition(client, issueId, stateId) {
    const transitions = (await client.getTransitions(issueId))?.transitions ?? [];
    const transition = transitions.find((candidate) => idOf(candidate?.to) === String(stateId));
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

  async #rereadAfterWrite(client, issueId, applied) {
    try {
      return await client.getIssue(issueId);
    } catch (err) {
      throw partialWrite(
        `Jira update landed (${applied.join('/')}) but the confirmation re-read failed — retrying is safe`,
        { applied, failed: 're-read', status: err?.status, cause: err },
      );
    }
  }

  async updateIssueLabels(scope, issueId, labelIds) {
    // A missing list must not be mistaken for "remove every label".
    if (!Array.isArray(labelIds)) throw refuse('Jira label updates need the full list of labels');
    const client = this._clientFor(scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return { success: false, issue: null };

    const wrote = await this.#writeLabelDiff(client, issueId, labelsOf(raw), labelIds);
    const updated = wrote
      ? await this.#rereadAfterWrite(client, issueId, ['labels'])
      : await readIssueOrNull(client, issueId);
    if (!updated) return { success: false, issue: null };
    return { success: true, issue: toCanonicalIssue(updated, this.#siteFor(scope)) };
  }

  async addLabel(scope, issueId, label) {
    const client = this._clientFor(scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return false;
    const current = labelsOf(raw);
    await this.#writeLabelDiff(client, issueId, current, [...current, label]);
    return true;
  }

  async removeLabel(scope, issueId, label) {
    const client = this._clientFor(scope);
    const raw = await readIssueOrNull(client, issueId);
    if (!raw) return false;
    const current = labelsOf(raw);
    await this.#writeLabelDiff(
      client,
      issueId,
      current,
      current.filter((name) => name !== label),
    );
    return true;
  }

  /** Send only the label difference. Resolves to whether anything was written. */
  async #writeLabelDiff(client, issueId, current, wanted) {
    const before = new Set(current);
    const after = new Set(wanted);
    const labels = [
      ...[...after].filter((name) => !before.has(name)).map((name) => ({ add: name })),
      ...[...before].filter((name) => !after.has(name)).map((name) => ({ remove: name })),
    ];
    if (labels.length === 0) return false;
    await client.updateIssue(issueId, { update: { labels } });
    return true;
  }

  async createComment(scope, issueId, body) {
    const created = await this._clientFor(scope).createComment(issueId, {
      body: markdownToAdf(body),
    });
    if (idOf(created) === null) throw new Error(`Issue not found: ${issueId}`);
    return toCanonicalComment(created);
  }

  // --- UI and identity -----------------------------------------------------

  // The project id is deliberately unused: it is an epic id, and Jira would read
  // it as a numeric project id and could open an unrelated project.
  getCreateTaskUrl(_urlKey, _projectId) {
    const site = trimSite(this.site);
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

I haven't run this or tested it against the project. These are the choices I made where the definition left room:

- **Missing issues:** the write-route reads, `updateIssue` and the label methods treat a client 404 the same as a null result. `fetchIssueFields` and `fetchIssueContext` let a real 404 through with its `status`.
- **`fetchProjectsList`:** it runs only the project walk and the epics search, so an in-progress cap can't break it. It therefore won't include epics known only from an issue's `parent`.
- **Label writes:**
  - If the re-read throws after labels were written, you get a `PartialWriteError` with `applied: ['labels']`.
  - A `labelIds` that isn't an array is refused, so it can't wipe every label.
- **Line breaks inside formatting:** `**a⏎b**` in a paragraph becomes two bold runs with a hard break between them.
- **Fenced code:** only the last line of a block can close the fence. Text directly after a closing fence, with no blank line between, stays in the code block.
- **Windows line endings:** `\r\n` is converted to `\n` before Markdown is parsed.
- **Empty paragraphs in list items:** the round-trip check treats no content, `[]` and a single empty text node as the same thing.