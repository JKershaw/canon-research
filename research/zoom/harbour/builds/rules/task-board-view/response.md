```js
// lib/task-board-view.js
//
// View model for the task boards (Swipe, Swim, Ship) and Home. It decides which
// trees feed each board, how cards are deduplicated, linked, ordered and
// demoted, and what decision data and count wording Home shows.
//
// Returns plain data, never HTML. Everything here is synchronous and free of
// I/O. Input trees are never mutated: stamps go only on the cards that
// flattenTrees builds.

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

// Rank of an In Progress row that has no row state, or a state with no rank.
const DEFAULT_ROW_RANK = 3;

// These deliberately do not name the step: they are shown before the prompt
// has been written.
const STEP_WHY = 'Write the prompt for this task. The prompt says which step it is for.';
const GENERIC_WHY = 'Generate the next prompt for this task';

const TRACKER_WORDS = new Map([
  ['started', 'In progress'],
  ['unstarted', 'Todo'],
  ['backlog', 'Backlog'],
  ['completed', 'Done'],
  ['canceled', 'Cancelled'],
  ['duplicate', 'Duplicate'],
]);

// ---------------------------------------------------------------------------
// Shared card helpers
// ---------------------------------------------------------------------------

/**
 * Flatten the three tree lists into one card list, keeping the first sighting
 * of each key. The order here decides which label a duplicate keeps.
 */
function collectCards({ projectTrees, inProgressTrees, recentActivityTrees }, keyOf) {
  const cards = [
    ...flattenTrees(inProgressTrees ?? [], 'in-progress'),
    ...flattenTrees(projectTrees ?? [], 'project'),
    ...flattenTrees(recentActivityTrees ?? [], 'recent-activity'),
  ];
  const byKey = new Map();
  for (const card of cards) {
    const key = keyOf(card);
    if (!byKey.has(key)) byKey.set(key, card);
  }
  return [...byKey.values()];
}

const rawId = (card) => card.id;

const sourceKey = (card) => nodeKey({ id: card.id, source: card.source });

// A parent is looked up under the child's own source.
const parentSourceKey = (card) => nodeKey({ id: card.parentId, source: card.source });

function summaryOf({ id, identifier, title, stateType }) {
  return { id, identifier, title, stateType };
}

/**
 * Stamp `parentInfo` on every card whose parent is also in the set.
 * Returns the children of each such parent, in the order of `cards`.
 */
function stampParentInfo(cards, keyOf, parentKeyOf) {
  const byKey = new Map(cards.map((card) => [keyOf(card), card]));
  const childrenByParent = new Map();
  for (const card of cards) {
    if (!card.parentId) continue;
    const parent = byKey.get(parentKeyOf(card));
    if (!parent) continue;
    card.parentInfo = summaryOf(parent);
    const siblings = childrenByParent.get(parent);
    if (siblings) siblings.push(card);
    else childrenByParent.set(parent, [card]);
  }
  return childrenByParent;
}

// ---------------------------------------------------------------------------
// Boards
// ---------------------------------------------------------------------------

/**
 * Swipe deck order. The first element is the deck's front card, which Home
 * also uses for its top-task mark.
 *
 * Cards are embedded as JSON, so the order in which keys are added matters:
 * parentInfo, subtasks, graph features, isSeed, why, row.
 */
export function orderIssuesForSwipe({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
  urlKey = null,
} = {}) {
  const deckProjectTrees = (projectTrees ?? []).filter(
    (tree) => tree.project?.id !== PERIODICALS_PROJECT_ID,
  );
  const cards = collectCards(
    { projectTrees: deckProjectTrees, inProgressTrees, recentActivityTrees },
    sourceKey,
  );

  // Subtasks are stamped in a second pass so that a card which is both child
  // and parent always gets parentInfo first.
  const childrenByParent = stampParentInfo(cards, sourceKey, parentSourceKey);
  for (const [parent, children] of childrenByParent) {
    parent.subtasks = children.map(summaryOf);
  }

  computeGraphFeatures(cards);
  sortIssuesForSwipe(cards);
  const ordered = clusterByParent(applyBlockingOrder(cards));

  const seedIds = urlKey ? starterSeedIssueIds(urlKey) : null;
  for (const card of ordered) {
    card.isSeed = seedIds?.has(card.id) ?? false;
    card.why = buildWhy(card);
    card.row = rowRecordOf({ stateType: card.stateType });
  }

  if (!seedIds) return ordered;
  return [
    ...ordered.filter((card) => !card.isSeed),
    ...ordered.filter((card) => card.isSeed),
  ];
}

/**
 * Swim board: ranked, blocker-ordered list. Unlike Swipe, it deduplicates and
 * matches parents by raw id. That difference is intended.
 */
export function orderIssuesForSwim({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
} = {}) {
  const cards = collectCards({ projectTrees, inProgressTrees, recentActivityTrees }, rawId);
  stampParentInfo(cards, rawId, (card) => card.parentId);
  sortIssuesForSwipe(cards);
  return applyBlockingOrder(cards);
}

/** Ship board: deduplicated by raw id, with no ranking and no links. */
export function flattenIssuesForShip({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
} = {}) {
  return collectCards({ projectTrees, inProgressTrees, recentActivityTrees }, rawId);
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

/**
 * Home's In Progress roots as one flat list across projects, lowest rank
 * first. The sort is stable, so ties keep the incoming project and root order.
 */
export function orderInProgress(inProgressTrees, rowStates) {
  const rankOf = ({ node }) =>
    rowStates?.get(node.issue.identifier)?.rank ?? DEFAULT_ROW_RANK;

  return (inProgressTrees ?? [])
    .flatMap(({ projectName, roots }) => (roots ?? []).map((node) => ({ projectName, node })))
    .sort((a, b) => rankOf(a) - rankOf(b));
}

function copyStepOf(stateType) {
  switch (stateType) {
    case 'unstarted':
      return { label: 'plan', name: 'Plan', why: STEP_WHY };
    case 'backlog':
      return { label: 'scoping', name: 'Scoping', why: STEP_WHY };
    default:
      return { label: '__ai__', name: null, why: GENERIC_WHY };
  }
}

/**
 * One task's decision record. `decided` is the task's row state, or null.
 * State words, finished and container flags and subtask lines are left out on
 * purpose, because those come from /state.
 */
export function rowRecordOf({ stateType = null, decided = null } = {}) {
  return {
    action: decided?.action ?? null,
    copyStep: copyStepOf(stateType),
    trackerWord: TRACKER_WORDS.get(stateType) ?? 'Open',
  };
}

/**
 * Decision records for every Home row, roots and descendants alike, keyed by
 * node key. Row states are looked up by issue identifier. When a task appears
 * more than once, the last visit wins.
 *
 * Callers may also pass `urlKey`. It has no effect, so it is not read here.
 */
export function rowDataByNodeKey({
  inProgressTrees,
  recentActivityTrees,
  projectTrees,
  rowStates,
} = {}) {
  const records = {};

  const visit = (nodes) => {
    for (const { issue, children } of nodes ?? []) {
      records[nodeKey(issue)] = rowRecordOf({
        stateType: issue.state?.type ?? issue.stateType ?? null,
        decided: rowStates?.get(issue.identifier) ?? null,
      });
      visit(children);
    }
  };

  for (const tree of inProgressTrees ?? []) visit(tree.roots);
  for (const tree of recentActivityTrees ?? []) visit(tree.roots);
  for (const tree of projectTrees ?? []) {
    visit(tree.incomplete);
    visit(tree.completed);
  }

  return records;
}

/**
 * Words a number of open questions. Must stay matched with `questionsWords`
 * in public/common.js.
 */
export function questionsWords(n) {
  return n === 1 ? '1 question' : `${n} questions`;
}

/**
 * Parts of the count line under Home's In Progress heading, in display order.
 * The caller joins them. Only root rows count, queued tasks get no part, and
 * "Waiting on you" is left to the section header, which already says it.
 */
export function buildInProgressCountParts(inProgressTrees, rowStates, { rulingCount = 0 } = {}) {
  let failed = 0;
  let running = 0;
  for (const tree of inProgressTrees ?? []) {
    for (const { issue } of tree.roots ?? []) {
      const state = rowStates?.get(issue.identifier)?.state;
      if (state === 'failed') failed += 1;
      else if (state === 'running') running += 1;
    }
  }

  const parts = [];
  if (rulingCount > 0) parts.push({ text: questionsWords(rulingCount), tone: 'needs-you' });
  if (failed > 0) parts.push({ text: `${failed} failed`, tone: 'failed' });
  if (running > 0) parts.push({ text: `${running} running`, tone: 'running' });
  return parts;
}
```

I haven't run this or checked it against the real imported modules. Three choices the definition left open:

- **Project trees:** they go to `flattenTrees` whole, on the assumption that it reads `incomplete` and `completed` itself.
- **Missing inputs:** Swim and Ship treat missing or null tree lists as empty, the same as Swipe.
- **Swipe stamping:** `isSeed`, `why` and `row` are added after clustering, just before seeds are moved to the end. This way `buildWhy` sees the finished graph features and the key order holds.