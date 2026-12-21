```js
// lib/task-board-view.js
//
// View model for the task boards (Swipe, Swim, Ship) and Home: which trees feed
// each board, how cards are deduplicated, linked, ordered and demoted, and what
// decision data and count wording Home shows. Returns plain data, never HTML.
// Everything here is synchronous and free of I/O.

import { nodeKey, PERIODICALS_PROJECT_ID } from './tree.js';
import { computeGraphFeatures } from './graph-features.js';
import {
  flattenTrees,
  sortIssuesForSwipe,
  applyBlockingOrder,
  clusterByParent,
  buildWhy,
} from './task-order.js';
import { starterSeedIssueIds } from './starter-seed.js';

const CLOSED_STATE_TYPES = new Set(['completed', 'canceled', 'cancelled', 'duplicate']);

const TRACKER_WORDS = new Map([
  ['triage', 'Triage'],
  ['backlog', 'Backlog'],
  ['unstarted', 'Todo'],
  ['started', 'In progress'],
  ['completed', 'Done'],
  ['canceled', 'Canceled'],
  ['cancelled', 'Canceled'],
  ['duplicate', 'Duplicate'],
]);

const COPY_STEPS = {
  plan: { label: 'Copy plan step', name: 'plan', why: 'Not scoped yet, so plan it first.' },
  start: { label: 'Copy start step', name: 'start', why: 'Ready to pick up.' },
  resume: { label: 'Copy resume step', name: 'resume', why: 'Already under way, so pick up where it left off.' },
  review: { label: 'Copy review step', name: 'review', why: 'Closed, so look back over the result.' },
};

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const isOpen = (card) => !CLOSED_STATE_TYPES.has(card.stateType);

const stateTypeOf = (issue) => issue.state?.type ?? issue.stateType ?? null;

const summaryOf = ({ id, identifier, title, stateType }) => ({ id, identifier, title, stateType });

/**
 * Flattens every feed into one card list with one card per task. The feeds are
 * read most specific first, and the first copy of a task wins, so a task that is
 * in progress keeps its in-progress card. Periodicals recur on their own
 * schedule, so their project does not feed the boards.
 */
function collectCards({ projectTrees = [], inProgressTrees = [], recentActivityTrees = [] }) {
  const boardProjects = projectTrees.filter((tree) => tree.project?.id !== PERIODICALS_PROJECT_ID);
  const cards = [
    ...flattenTrees(inProgressTrees, 'in-progress'),
    ...flattenTrees(boardProjects, 'project'),
    ...flattenTrees(recentActivityTrees, 'recent-activity'),
  ];

  const byKey = new Map();
  for (const card of cards) {
    const key = nodeKey(card);
    if (!byKey.has(key)) byKey.set(key, card);
  }
  return byKey;
}

/**
 * Stamps `parentInfo` on cards whose parent is also in the collection and, when
 * asked, `subtasks` on those parents. Runs before closed cards are dropped, so
 * an open card can still name a closed parent or list its finished subtasks.
 */
function linkFamilies(byKey, { withSubtasks = false } = {}) {
  for (const card of byKey.values()) {
    if (!card.parentId) continue;
    // A parent always lives in the same source as its child.
    const parent = byKey.get(nodeKey({ id: card.parentId, source: card.source }));
    if (!parent || parent === card) continue;

    card.parentInfo = summaryOf(parent);
    if (withSubtasks) (parent.subtasks ??= []).push(summaryOf(card));
  }
}

/** Ranks open cards, then moves blockers ahead of what they block. */
function rankCards(cards) {
  computeGraphFeatures(cards);
  sortIssuesForSwipe(cards);
  return applyBlockingOrder(cards);
}

function* walkNodes(nodes = []) {
  for (const node of nodes) {
    yield node;
    yield* walkNodes(node.children);
  }
}

// ---------------------------------------------------------------------------
// Boards
// ---------------------------------------------------------------------------

/**
 * Swipe deck order; the first element is the front card. Closed tasks are left
 * out, and starter-seed tasks sit behind all of the user's own work.
 */
export function orderIssuesForSwipe({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
  urlKey = null,
} = {}) {
  const byKey = collectCards({ projectTrees, inProgressTrees, recentActivityTrees });
  linkFamilies(byKey, { withSubtasks: true });

  const ordered = clusterByParent(rankCards([...byKey.values()].filter(isOpen)));

  const seedIds = urlKey ? starterSeedIssueIds(urlKey) : new Set();
  for (const card of ordered) {
    card.isSeed = seedIds.has(card.id);
    card.why = buildWhy(card);
    card.row = rowRecordOf({ stateType: card.stateType });
  }

  // Demote last, so neither blocking nor clustering can pull a seed forward.
  return [...ordered.filter((card) => !card.isSeed), ...ordered.filter((card) => card.isSeed)];
}

/** Swim board: open tasks, ranked, with blockers first. */
export function orderIssuesForSwim({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
} = {}) {
  const byKey = collectCards({ projectTrees, inProgressTrees, recentActivityTrees });
  linkFamilies(byKey);
  return rankCards([...byKey.values()].filter(isOpen));
}

/** Ship board: every task once, closed ones included, in feed order. */
export function flattenIssuesForShip({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
} = {}) {
  return [...collectCards({ projectTrees, inProgressTrees, recentActivityTrees }).values()];
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

/**
 * Home's In Progress roots as one list across projects, lowest rank first.
 * Roots without a rank go last; ties keep their incoming order.
 */
export function orderInProgress(inProgressTrees = [], rowStates = null) {
  const rankOf = ({ node }) => {
    const rank = rowStates?.get(node.issue.identifier)?.rank;
    return Number.isFinite(rank) ? rank : Number.MAX_VALUE;
  };

  return inProgressTrees
    .flatMap(({ projectName, roots = [] }) => roots.map((node) => ({ projectName, node })))
    .sort((a, b) => rankOf(a) - rankOf(b));
}

function copyStepFor(stateType) {
  if (CLOSED_STATE_TYPES.has(stateType)) return COPY_STEPS.review;
  if (stateType === 'started') return COPY_STEPS.resume;
  if (stateType === 'triage' || stateType === 'backlog') return COPY_STEPS.plan;
  return COPY_STEPS.start;
}

/**
 * One task's decision record: the action its row state offers (or null), the
 * step to copy, and the tracker's own word for its state ('' when unknown).
 */
export function rowRecordOf({ stateType = null, decided = null } = {}) {
  return {
    action: decided?.action ?? null,
    copyStep: { ...copyStepFor(stateType) },
    trackerWord: TRACKER_WORDS.get(stateType) ?? '',
  };
}

/**
 * Decision records for every Home row, subtasks included, keyed by node key.
 * When a task appears in several trees, the first copy read supplies its record.
 * `urlKey` is part of the accepted options but has no effect.
 */
export function rowDataByNodeKey({
  inProgressTrees = [],
  recentActivityTrees = [],
  projectTrees = [],
  rowStates = null,
} = {}) {
  const rootLists = [
    ...inProgressTrees.map((tree) => tree.roots),
    ...recentActivityTrees.map((tree) => tree.roots),
    ...projectTrees.flatMap((tree) => [tree.incomplete, tree.completed]),
  ];

  const records = {};
  for (const roots of rootLists) {
    for (const { issue } of walkNodes(roots)) {
      const key = nodeKey(issue);
      if (Object.hasOwn(records, key)) continue;
      records[key] = rowRecordOf({
        stateType: stateTypeOf(issue),
        decided: rowStates?.get(issue.identifier) ?? null,
      });
    }
  }
  return records;
}

/** "no open questions", "1 open question", "2 open questions". */
export function questionsWords(n) {
  if (!n) return 'no open questions';
  return `${n} open ${n === 1 ? 'question' : 'questions'}`;
}

/**
 * Parts of the count line under Home's In Progress heading. Counts the listed
 * roots, not their subtasks. Zero counts are left out, so an empty array means
 * there is nothing to say.
 */
export function buildInProgressCountParts(
  inProgressTrees = [],
  rowStates = null,
  { rulingCount = 0 } = {},
) {
  const roots = inProgressTrees.flatMap((tree) => tree.roots ?? []);
  const withAction = roots.filter(({ issue }) => rowStates?.get(issue.identifier)?.action).length;

  const parts = [];
  if (roots.length > 0) parts.push({ text: `${roots.length} in progress`, tone: 'neutral' });
  if (withAction > 0) parts.push({ text: `${withAction} with a next action`, tone: 'action' });
  if (rulingCount > 0) parts.push({ text: questionsWords(rulingCount), tone: 'attention' });
  return parts;
}
```

I haven't run this, and I couldn't see the file it replaces or its imports. Check these points before merging:

- **`flattenTrees` input:** I pass whole tree objects, including project trees with their `incomplete` and `completed` lists. If it expects something else for `'project'`, change `collectCards`.
- **What feeds the boards:** the Periodicals project is excluded from all three boards, though its tasks can still arrive through the in-progress or recent-activity trees. Swipe and Swim drop closed tasks, while Ship keeps any that `flattenTrees` returns.
- **Deduplication:** all three boards use `nodeKey`, not just Swipe, so tasks from different sources that share a raw id aren't merged. In-progress copies win, then project, then recent activity.
- **Wording and tones:** the `copyStep` text, `trackerWord` values, count wording and tone names (`neutral`, `action`, `attention`) are my choices. Match them to whatever your templates, CSS and tests expect.
- **Row `state`:** the definition doesn't list its possible values, so nothing here reads it. The count line uses whether a row has an `action` instead.