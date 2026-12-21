```js
// lib/task-stack.js
//
// Turns already-fetched projects and issues into the sorted "task stack": the
// swipe-view ordering as a compact list. Shared by the /api/proxy/stack route
// and the get_stack chat tool so their output cannot drift.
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

/**
 * Reduce a task's `asked` text to a single headline line.
 *
 * @param {unknown} asked
 * @returns {string} the first non-empty line, truncated if long, or ''
 */
export function toStackHeadline(asked) {
  if (!asked || typeof asked !== 'string') return '';

  for (const rawLine of asked.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.length <= STACK_HEADLINE_MAX) return line;

    const cut = line
      .slice(0, STACK_HEADLINE_MAX - 1)
      // Don't leave half of a surrogate pair (e.g. a split emoji) at the cut.
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd();
    return `${cut}…`;
  }

  return '';
}

/**
 * Read the `asked` text for all the issues in one batch. Never throws: a stack
 * without headlines is better than no stack.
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
      .map((issue) => issue?.identifier)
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
  let parsed = NaN;
  if (typeof raw === 'string') parsed = Number.parseInt(raw, 10);
  else if (typeof raw === 'number') parsed = Math.trunc(raw);

  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, parsed));
}

/**
 * For each issue within the limit, list the identifiers of its direct blockers
 * positioned at or beyond the limit.
 *
 * @param {Array<object>} sortedIssues issues in their final order
 * @param {number} limit used as given, not clamped
 * @returns {Map<string, string[]>} keyed by keyOf(issue); no empty entries
 */
export function computeOffPageBlockers(sortedIssues, limit) {
  const { reverseAdj } = buildBlockingGraph(sortedIssues);

  // Identifiers of everything beyond the limit. Blockers that are on the page,
  // or not in the list at all, are simply not found here.
  const offPageIdentifiers = new Map();
  sortedIssues.forEach((issue, position) => {
    if (position >= limit && issue.identifier) {
      offPageIdentifiers.set(keyOf(issue), issue.identifier);
    }
  });

  const heldByKey = new Map();
  sortedIssues.forEach((issue, position) => {
    if (position >= limit) return;

    const key = keyOf(issue);
    const heldBy = new Set();
    for (const blockerKey of reverseAdj.get(key) ?? []) {
      const identifier = offPageIdentifiers.get(blockerKey);
      if (identifier) heldBy.add(identifier);
    }
    if (heldBy.size > 0) heldByKey.set(key, [...heldBy]);
  });

  return heldByKey;
}

/**
 * Run the whole pipeline. Mutates the caller's `projects` and `issues`.
 *
 * @param {object} options
 * @param {Array<object>} options.projects
 * @param {Array<object>} options.issues
 * @param {unknown} [options.limit] clamped with clampStackLimit
 * @param {string} [options.view] 'digest', or anything else for 'full'
 * @param {Map<string, string>} [options.askedByTicket] from askedForStack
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
  const pageSize = clampStackLimit(limit);
  const resolvedView = view === 'digest' ? 'digest' : 'full';

  const merged = collectIssues(projects, issues);
  linkFamilies(merged);

  computeGraphFeatures(merged);
  sortIssuesForSwipe(merged);
  const ordered = clusterByParent(applyBlockingOrder(merged));

  const offPageBlockers = computeOffPageBlockers(ordered, pageSize);

  const tasks = ordered.slice(0, pageSize).map((issue) => {
    const heldBy = offPageBlockers.get(issue.id) ?? [];
    return resolvedView === 'digest'
      ? toDigestTask(issue, heldBy, askedByTicket)
      : toFullTask(issue, heldBy);
  });

  return { tasks, total: ordered.length, view: resolvedView };
}

/** Build the three sections and merge them; the first occurrence of an id wins. */
function collectIssues(projects, issues) {
  const forest = buildForest(issues);

  if (
    forest.has(NO_PROJECT_ID) &&
    // Guards against a caller reusing the array we appended to last time.
    !projects.some((project) => project.id === NO_PROJECT_ID)
  ) {
    projects.push({
      id: NO_PROJECT_ID,
      name: 'No Project',
      content: null,
      url: null,
      sortOrder: Number.MAX_SAFE_INTEGER,
    });
  }

  // These two see `projects` in the caller's order, so build them before the sort.
  const inProgressTrees = buildInProgressForest(issues, projects);
  const recentTrees = buildRecentActivityForest(issues, projects, RECENT_WINDOW_DAYS);

  projects.sort((a, b) => sortOrderOf(a) - sortOrderOf(b));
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

/** Projects without a sort order go last, rather than making the sort inconsistent. */
function sortOrderOf(project) {
  return project.sortOrder ?? Number.MAX_SAFE_INTEGER;
}

/** Link parents and children in place, only where both are in the list. */
function linkFamilies(issues) {
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const childrenByParent = new Map();

  for (const issue of issues) {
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
      // Children that were not linked here may still carry a nested state.
      state: { type: child.stateType ?? child.state?.type },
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
    // Only ever the asked text: a missing one stays empty, with no fallback to
    // the description.
    headline: toStackHeadline(askedByTicket?.get(issue.identifier)),
    priority: issue.priority,
    state: { name: issue.stateName, type: issue.stateType },
    labels: issue.labels ?? [],
    section: issue.section ?? null,
    assignee: issue.assignee ?? null,
    project: issue.projectName ? { name: issue.projectName } : null,
    parent: issue.parentId ? { identifier: issue.parentIdentifier ?? null } : null,
    blocks: issue.blocksIds?.length ?? 0,
    children: issue.children?.length ?? 0,
    downstreamUnblocks: issue.downstreamUnblocks ?? 0,
    criticalPathLen: issue.criticalPathLen ?? 0,
    ...(heldBy.length > 0 && { heldBy }),
    why: buildWhy(issue, heldBy),
  };
}
```

I haven't run this, since I have no access to the project here.

I made these choices where the definition was open:

- **Emoji at the headline cut:** if the 139-character cut would split an emoji, the broken half is dropped, so that headline can be one character shorter.
- **Repeat calls:** "No Project" isn't appended again if `projects` already contains it, for example when a caller reuses the array.
- **Missing `sortOrder`:** projects without one sort last.
- **Duplicate blockers:** each off-page blocker is listed once, even if the graph repeats it.

**Check `keyOf`:** `computeOffPageBlockers` keys its result by `keyOf(issue)`, but `buildTaskStack` looks up `heldBy` by `id`, as specified. If `keyOf` ever returns something other than `id`, `heldBy` will be silently missing for that issue.