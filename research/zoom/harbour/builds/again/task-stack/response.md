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

const DEFAULT_LIMIT = 5;
const MIN_LIMIT = 1;
const MAX_LIMIT = 50;

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;
const TRAILING_HIGH_SURROGATE = /[\uD800-\uDBFF]$/;

/**
 * Reduce a task's `asked` text to its first non-empty line, capped at
 * STACK_HEADLINE_MAX characters including the ellipsis.
 *
 * @param {unknown} asked
 * @returns {string} possibly empty
 */
export function toStackHeadline(asked) {
  if (!asked || typeof asked !== 'string') return '';

  for (const rawLine of asked.split(LINE_BREAK)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.length <= STACK_HEADLINE_MAX) return line;

    const cut = line
      .slice(0, STACK_HEADLINE_MAX - 1)
      // Don't leave half an emoji behind when the cut lands inside a pair.
      .replace(TRAILING_HIGH_SURROGATE, '')
      .trimEnd();
    return `${cut}…`;
  }

  return '';
}

/**
 * Read the `asked` text for all the issues in one batch. Never throws: the
 * stack is still useful without headlines.
 *
 * @param {{ askedForTickets?: Function } | null | undefined} recordsStore
 * @param {string} urlKey
 * @param {Array<object> | null | undefined} issues
 * @returns {Promise<Map<string, string>>} keyed by ticket identifier
 */
export async function askedForStack(recordsStore, urlKey, issues) {
  if (!urlKey || typeof recordsStore?.askedForTickets !== 'function') {
    return new Map();
  }

  try {
    const identifiers = (issues ?? [])
      .map((issue) => issue.identifier)
      .filter(Boolean);
    const asked = await recordsStore.askedForTickets(urlKey, identifiers);
    return asked ?? new Map();
  } catch (err) {
    console.error(
      `[stack] the tasks' asked could not be read (${urlKey}): ${err?.message || err}`,
    );
    return new Map();
  }
}

/**
 * Turn any requested limit into an integer from 1 to 50. Unusable values give
 * the default; finite values out of range go to the nearest bound.
 *
 * @param {unknown} raw
 * @returns {number}
 */
export function clampStackLimit(raw) {
  let limit = NaN;
  if (typeof raw === 'string') limit = Number.parseInt(raw, 10);
  // Not parseInt: it would read 1e21 as 1.
  else if (typeof raw === 'number') limit = Math.trunc(raw);

  if (!Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, limit));
}

/**
 * For each issue within the limit, list the identifiers of its direct blockers
 * positioned beyond it. Issues with no such blockers have no entry.
 *
 * @param {Array<object>} sortedIssues in final stack order
 * @param {number} limit used as given
 * @returns {Map<string, string[]>} keyed by keyOf(issue)
 */
export function computeOffPageBlockers(sortedIssues, limit) {
  const { reverseAdj } = buildBlockingGraph(sortedIssues);

  const offPageIdentifiers = new Map();
  sortedIssues.forEach((issue, position) => {
    if (position >= limit && issue.identifier) {
      offPageIdentifiers.set(keyOf(issue), issue.identifier);
    }
  });

  const heldByKey = new Map();
  for (let i = 0; i < sortedIssues.length && i < limit; i++) {
    const key = keyOf(sortedIssues[i]);
    const heldBy = [];
    for (const blockerKey of new Set(reverseAdj.get(key) ?? [])) {
      const identifier = offPageIdentifiers.get(blockerKey);
      if (identifier) heldBy.push(identifier);
    }
    if (heldBy.length > 0) heldByKey.set(key, heldBy);
  }
  return heldByKey;
}

/**
 * Run the whole pipeline. Mutates the caller's `projects` and `issues`.
 *
 * @param {object} options
 * @param {Array<object>} options.projects
 * @param {Array<object>} options.issues
 * @param {unknown} [options.limit] clamped here
 * @param {string} [options.view] 'digest', or anything else for 'full'
 * @param {Map<string, string>} [options.askedByTicket] keyed by identifier
 * @returns {{ tasks: Array<object>, total: number, view: 'full' | 'digest' }}
 *   `total` counts the stack before the limit is applied
 */
export function buildTaskStack({
  projects,
  issues,
  limit,
  view = 'full',
  askedByTicket = new Map(),
}) {
  const merged = mergeSections(projects, issues);
  linkParentsAndChildren(merged);

  computeGraphFeatures(merged);
  sortIssuesForSwipe(merged);
  const ordered = clusterByParent(applyBlockingOrder(merged));

  const max = clampStackLimit(limit);
  const heldByIssue = computeOffPageBlockers(ordered, max);
  const isDigest = view === 'digest';

  const tasks = ordered.slice(0, max).map((issue) => {
    const heldBy = heldByIssue.get(issue.id) ?? [];
    return isDigest
      ? toDigestTask(issue, heldBy, askedByTicket)
      : toFullTask(issue, heldBy);
  });

  return { tasks, total: ordered.length, view: isDigest ? 'digest' : 'full' };
}

/** Flatten the three swipe sections into one list, first occurrence winning. */
function mergeSections(projects, issues) {
  const forest = buildForest(issues);

  if (forest.has(NO_PROJECT_ID)) {
    projects.push({
      id: NO_PROJECT_ID,
      name: 'No Project',
      content: null,
      url: null,
      sortOrder: Number.MAX_SAFE_INTEGER,
    });
  }

  // Both are built before `projects` is sorted: they see the caller's order.
  const inProgressTrees = buildInProgressForest(issues, projects);
  const recentTrees = buildRecentActivityForest(issues, projects, RECENT_WINDOW_DAYS);

  projects.sort((a, b) => a.sortOrder - b.sortOrder);
  const projectTrees = projects.map((project) => {
    const entry = forest.get(project.id);
    return {
      project,
      incomplete: entry ? partitionCompleted(entry.roots).incomplete : [],
    };
  });

  const byId = new Map();
  for (const issue of [
    ...flattenTrees(inProgressTrees, 'in-progress'),
    ...flattenTrees(projectTrees, 'project'),
    ...flattenTrees(recentTrees, 'recent-activity'),
  ]) {
    if (!byId.has(issue.id)) byId.set(issue.id, issue);
  }
  return [...byId.values()];
}

/** Link parents and children in place, only between issues in the list. */
function linkParentsAndChildren(merged) {
  const byId = new Map(merged.map((issue) => [issue.id, issue]));
  const childrenByParent = new Map();

  for (const issue of merged) {
    const parent = issue.parentId ? byId.get(issue.parentId) : undefined;
    if (!parent) continue;

    issue.parentIdentifier = parent.identifier;
    issue.parentTitle = parent.title;

    const siblings = childrenByParent.get(parent);
    if (siblings) siblings.push(issue);
    else childrenByParent.set(parent, [issue]);
  }

  for (const [parent, children] of childrenByParent) {
    parent.children = children;
  }
}

function toFullTask(issue, heldBy) {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    description: issue.description,
    priority: issue.priority,
    state: { name: issue.stateName, type: issue.stateType },
    labels: issue.labels ?? [],
    project: issue.projectName ? { name: issue.projectName } : null,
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
      state: { type: child.stateType },
    })),
    blocksIds: issue.blocksIds ?? [],
    downstreamUnblocks: issue.downstreamUnblocks ?? 0,
    criticalPathLen: issue.criticalPathLen ?? 0,
    ...(heldBy.length > 0 && { heldBy }),
  };
}

function toDigestTask(issue, heldBy, askedByTicket) {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    // No fallback to the description: a ticket without `asked` has no headline.
    headline: toStackHeadline(askedByTicket?.get(issue.identifier)),
    priority: issue.priority,
    state: { name: issue.stateName, type: issue.stateType },
    labels: issue.labels ?? [],
    section: issue.section ?? null,
    assignee: issue.assignee ?? null,
    project: issue.projectName ? { name: issue.projectName } : null,
    parent: issue.parentId
      ? { identifier: issue.parentIdentifier ?? null }
      : null,
    blocks: issue.blocksIds?.length ?? 0,
    children: issue.children?.length ?? 0,
    downstreamUnblocks: issue.downstreamUnblocks ?? 0,
    criticalPathLen: issue.criticalPathLen ?? 0,
    ...(heldBy.length > 0 && { heldBy }),
    why: buildWhy(issue, heldBy),
  };
}
```

I haven't run this, and I couldn't see the three imported modules. Two things to check against them:

- **`heldBy` lookup:** `computeOffPageBlockers` keys its map by `keyOf(issue)`, while `buildTaskStack` looks entries up by `issue.id`, as specified. If `keyOf` ever returns something other than `id`, `heldBy` will be silently missing for those issues.
- **`section` in the digest:** if `flattenTrees` stamps `section` on the original issue objects rather than on copies, an issue that appears in several sections will report the last one flattened. The merge itself still keeps the first occurrence.

I also made two choices the definition leaves open:

- **Headline length:** it is counted in JavaScript string units. If the cut lands inside an emoji, the leftover half is dropped.
- **Missing identifiers:** issues without an `identifier` are left out of the batch passed to `askedForTickets`.