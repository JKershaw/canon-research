```js
// lib/task-stack.js
//
// Turns already-fetched projects and issues into the sorted "task stack": the
// swipe-view ordering as a compact list. Shared by the /api/proxy/stack route
// and the get_stack chat tool so that their output cannot drift.
//
// No network, file or environment access. The only outside effects are the
// injected store read in askedForStack and its console.error on failure.

import {
  buildForest,
  partitionCompleted,
  buildInProgressForest,
  buildRecentActivityForest,
  RECENT_WINDOW_DAYS,
  NO_PROJECT_ID,
} from './tree.js';
import {
  keyOf,
  flattenTrees,
  sortIssuesForSwipe,
  applyBlockingOrder,
  clusterByParent,
  buildWhy,
} from './task-order.js';
import { buildBlockingGraph, computeGraphFeatures } from './graph-features.js';

export const STACK_HEADLINE_MAX = 140;

const DEFAULT_LIMIT = 10;
const MIN_LIMIT = 1;
const MAX_LIMIT = 50;

/**
 * Reduce a task's `asked` text to one headline line: the first line with real
 * content, without markdown decoration, at most STACK_HEADLINE_MAX long.
 * Returns '' when there is nothing usable.
 */
export function toStackHeadline(asked) {
  if (typeof asked !== 'string') return '';
  for (const line of asked.split(/\r\n|[\n\r\u2028\u2029]/)) {
    const text = cleanLine(line);
    if (text) return truncate(text, STACK_HEADLINE_MAX);
  }
  return '';
}

function cleanLine(line) {
  const trimmed = line.trim();
  // Code fences and horizontal rules carry no content of their own.
  if (/^(?:```|~~~)/.test(trimmed) || /^(?:[-*_=]\s*){3,}$/.test(trimmed)) return '';
  return trimmed
    .replace(/^(?:>\s*)+/, '') // blockquote
    .replace(/^(?:#{1,6}|[-*+]|\d+[.)])(?:\s+|$)/, '') // heading, bullet, number
    .replace(/^\[[ xX]\](?:\s+|$)/, '') // checkbox
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images keep their text
    .replace(/\*\*|`/g, '') // bold, inline code
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text, max) {
  if (text.length <= max) return text;
  const room = max - 1; // leave space for the ellipsis
  let cut = text.slice(0, room);
  if (text[room] !== ' ') {
    // Mid-word: back up to a word boundary unless that loses too much text.
    const lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > room / 2) cut = cut.slice(0, lastSpace);
  }
  // Never leave half of a surrogate pair behind.
  return `${cut.replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`;
}

/**
 * Read the `asked` text for all the issues in one batch, keyed by ticket
 * identifier. Headlines are an enhancement, so a missing store or a failed
 * read gives an empty Map rather than failing the stack.
 */
export async function askedForStack(recordsStore, urlKey, issues) {
  if (!recordsStore) return new Map();
  const identifiers = [
    ...new Set((issues ?? []).map((issue) => issue.identifier).filter(Boolean)),
  ];
  if (identifiers.length === 0) return new Map();
  try {
    return (await recordsStore.askedForTickets(urlKey, identifiers)) ?? new Map();
  } catch (err) {
    console.error('[task-stack] failed to read asked text:', err);
    return new Map();
  }
}

/**
 * Turn any requested limit into an integer from 1 to 50. Missing or
 * non-numeric input gets the default; out-of-range numbers are clamped.
 */
export function clampStackLimit(raw) {
  const isNumeric =
    typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '');
  const value = isNumeric ? Number(raw) : NaN;
  if (Number.isNaN(value)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, Math.trunc(value)));
}

/**
 * Run the whole pipeline. `total` counts the stack before the limit applies.
 * Any `view` other than 'digest' is treated as 'full'.
 */
export function buildTaskStack({
  projects,
  issues,
  limit,
  view = 'full',
  askedByTicket = new Map(),
}) {
  const max = clampStackLimit(limit);
  const resolvedView = view === 'digest' ? 'digest' : 'full';

  const sorted = orderIssues(collectIssues(projects ?? [], issues ?? []));
  const offPageBlockers = computeOffPageBlockers(sorted, max);

  const tasks = sorted.slice(0, max).map((issue) => {
    const heldBy = offPageBlockers.get(keyOf(issue)) ?? [];
    return resolvedView === 'digest'
      ? toDigestTask(issue, heldBy, askedByTicket?.get(issue.identifier))
      : toFullTask(issue, heldBy);
  });

  return { tasks, total: sorted.length, view: resolvedView };
}

/**
 * For each issue within the limit, list the identifiers of its direct blockers
 * positioned beyond it, in stack order. Without this, a reader of the
 * truncated list could not tell that a visible task is blocked.
 */
export function computeOffPageBlockers(sortedIssues, limit) {
  const { reverseAdj } = buildBlockingGraph(sortedIssues);
  const positions = new Map(sortedIssues.map((issue, index) => [keyOf(issue), index]));
  const result = new Map();

  for (const issue of sortedIssues.slice(0, limit)) {
    const key = keyOf(issue);
    const offPage = [...new Set(reverseAdj.get(key) ?? [])]
      .map((blockerKey) => positions.get(blockerKey))
      .filter((position) => position !== undefined && position >= limit)
      .sort((a, b) => a - b)
      .map((position) => sortedIssues[position].identifier);
    if (offPage.length > 0) result.set(key, offPage);
  }
  return result;
}

/**
 * Flatten every section into one list with each issue appearing once. An issue
 * can be in several sections; the most specific one wins, so the order of the
 * sections here matters.
 */
function collectIssues(projects, issues) {
  const sections = [
    [buildInProgressForest(issues, projects), 'in-progress'],
    [buildRecentActivityForest(issues, projects, RECENT_WINDOW_DAYS), 'recent-activity'],
    [buildProjectTrees(projects, issues), 'project'],
  ];

  const byId = new Map();
  for (const [trees, section] of sections) {
    for (const issue of flattenTrees(trees, section)) {
      // Copy, so that later stamping reaches neither the caller's objects nor
      // an entry already collected from an earlier section.
      if (!byId.has(issue.id)) byId.set(issue.id, { ...issue });
    }
  }
  return [...byId.values()];
}

function buildProjectTrees(projects, issues) {
  const forest = buildForest(issues);
  const ordered = [
    ...[...projects].sort(compareProjects),
    // The empty name keeps `project` null in the output for these issues.
    { id: NO_PROJECT_ID, name: '' },
  ];

  const trees = [];
  for (const project of ordered) {
    const roots = forest.get(project.id)?.roots;
    if (!roots?.length) continue;
    const { incomplete } = partitionCompleted(roots);
    if (incomplete.length > 0) trees.push({ project, incomplete });
  }
  return trees;
}

/** By sortOrder, with projects lacking one last, then by name. */
function compareProjects(a, b) {
  const aOrder = a.sortOrder ?? Infinity;
  const bOrder = b.sortOrder ?? Infinity;
  if (aOrder !== bOrder) return aOrder < bOrder ? -1 : 1;
  return (a.name ?? '').localeCompare(b.name ?? '');
}

function orderIssues(issues) {
  // Stamp the graph features first so that the ordering steps can use them.
  computeGraphFeatures(issues);
  sortIssuesForSwipe(issues);
  return clusterByParent(applyBlockingOrder(issues));
}

/** Fields that are identical in both views. */
function commonFields(issue) {
  return {
    priority: issue.priority ?? 0,
    state: { name: issue.stateName ?? null, type: issue.stateType ?? null },
    labels: issue.labels ?? [],
    project: issue.projectName ? { name: issue.projectName } : null,
    downstreamUnblocks: issue.downstreamUnblocks ?? 0,
    criticalPathLen: issue.criticalPathLen ?? 0,
  };
}

function toFullTask(issue, heldBy) {
  const { priority, state, labels, project, downstreamUnblocks, criticalPathLen } =
    commonFields(issue);
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    description: issue.description ?? null,
    priority,
    state,
    labels,
    project,
    parent: issue.parentId
      ? {
          id: issue.parentId,
          identifier: issue.parentIdentifier ?? null,
          title: issue.parentTitle ?? null,
        }
      : null,
    children: (issue.children ?? []).map((child) => ({
      id: child.id,
      identifier: child.identifier,
      title: child.title,
      state: { type: child.stateType ?? child.state?.type ?? null },
    })),
    blocksIds: issue.blocksIds ?? [],
    downstreamUnblocks,
    criticalPathLen,
    ...(heldBy.length > 0 && { heldBy }),
  };
}

function toDigestTask(issue, heldBy, asked) {
  const { priority, state, labels, project, downstreamUnblocks, criticalPathLen } =
    commonFields(issue);
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    headline: toStackHeadline(asked),
    priority,
    state,
    labels,
    section: issue.section ?? null,
    assignee: issue.assignee ?? null,
    project,
    parent: issue.parentIdentifier ? { identifier: issue.parentIdentifier } : null,
    blocks: issue.blocksIds?.length ?? 0,
    children: issue.children?.length ?? 0,
    downstreamUnblocks,
    criticalPathLen,
    ...(heldBy.length > 0 && { heldBy }),
    why: buildWhy(issue, heldBy),
  };
}
```

I haven't run this or checked it against the real helper files. These are the choices I made where the definition was open, and the first three are worth comparing with the current swipe view:

- **Section precedence:** an issue in several sections appears once, taking the first match from `in-progress`, `recent-activity`, then `project`.
- **Completed issues:** these are removed only from the project trees, using `partitionCompleted`. If `buildRecentActivityForest` returns finished issues and `flattenTrees` keeps them, they will appear in the stack.
- **Unlisted projects:** issues whose project isn't in `projects` don't get a project section. They appear only if the in-progress or recent-activity trees include them.
- **Limit:** a missing or non-numeric limit becomes 10. Numbers outside the range are clamped to 1 or 50.
- **View:** any `view` other than `'digest'` is treated as `'full'`, and the returned `view` shows which one was used.
- **Headline:** this is the first line with real content, with basic markdown removed. Long lines are cut at a word boundary where possible and end in `…`, within the 140 limit. It is `''` when there is no `asked` text.
- **Store result:** `askedForTickets` is assumed to resolve to a `Map`.