```js
// lib/task-board-view.js
//
// View model for the task boards (Swipe, Swim, Ship) and Home. It decides which
// trees feed each board, how cards are deduplicated, linked, ordered and
// demoted, and what per-row decision data and count wording Home shows.
//
// Returns plain data, never HTML. Synchronous, with no I/O. Input trees are
// never mutated: stamps go only on the cards flattenTrees builds.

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

// Rank for an In Progress root with no row state, or a row state with no rank.
const DEFAULT_RANK = 3;

// `why` deliberately does not name the step: it is shown before the prompt is
// written, and the prompt itself says which step it is for.
const STEP_WHY = 'Write the prompt for this task. The prompt says which step it is for.';

const COPY_STEPS = new Map([
  ['unstarted', { label: 'plan', name: 'Plan', why: STEP_WHY }],
  ['backlog', { label: 'scoping', name: 'Scoping', why: STEP_WHY }],
]);

const DEFAULT_COPY_STEP = {
  label: '__ai__',
  name: null,
  why: 'Generate the next prompt for this task',
};

const TRACKER_WORDS = new Map([
  ['started', 'In progress'],
  ['unstarted', 'Todo'],
  ['backlog', 'Backlog'],
  ['completed', 'Done'],
  ['canceled', 'Cancelled'],
  ['duplicate', 'Duplicate'],
]);

// ---------------------------------------------------------------------------
// Boards
// ---------------------------------------------------------------------------

const rawId = (card) => card.id;

// Flattens all three feeds in board order and keeps the first sighting of each
// key, so a duplicate keeps the label of the earliest feed it appeared in.
function collectCards({ projectTrees, inProgressTrees, recentActivityTrees }, keyOf) {
  const byKey = new Map();
  const cards = [
    ...flattenTrees(inProgressTrees ?? [], 'in-progress'),
    ...flattenTrees(projectTrees ?? [], 'project'),
    ...flattenTrees(recentActivityTrees ?? [], 'recent-activity'),
  ];
  for (const card of cards) {
    const key = keyOf(card);
    if (!byKey.has(key)) byKey.set(key, card);
  }
  return byKey;
}

function summaryOf({ id, identifier, title, stateType }) {
  return { id, identifier, title, stateType };
}

// Stamps parentInfo where the parent is itself in the set, and returns the
// children of each such parent in the set's own (pre-sort) order.
function linkParents(byKey, parentKeyOf) {
  const childrenByParent = new Map();
  for (const card of byKey.values()) {
    if (!card.parentId) continue;
    const parent = byKey.get(parentKeyOf(card));
    if (!parent) continue;
    card.parentInfo = summaryOf(parent);
    const children = childrenByParent.get(parent);
    if (children) children.push(card);
    else childrenByParent.set(parent, [card]);
  }
  return childrenByParent;
}

/**
 * The Swipe deck order. The first element is the deck's front card, which Home
 * also uses for its top-task mark.
 */
export function orderIssuesForSwipe({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
  urlKey = null,
} = {}) {
  const byKey = collectCards(
    {
      projectTrees: (projectTrees ?? []).filter(
        (tree) => tree.project?.id !== PERIODICALS_PROJECT_ID,
      ),
      inProgressTrees,
      recentActivityTrees,
    },
    nodeKey,
  );

  // Cards are embedded as JSON, so key order matters. Subtasks are stamped only
  // once every parentInfo is in place, so that a card which is both child and
  // parent always has parentInfo first.
  const childrenByParent = linkParents(byKey, (card) =>
    nodeKey({ id: card.parentId, source: card.source }),
  );
  for (const [parent, children] of childrenByParent) {
    parent.subtasks = children.map(summaryOf);
  }

  const cards = [...byKey.values()];
  computeGraphFeatures(cards);
  sortIssuesForSwipe(cards);
  const ordered = clusterByParent(applyBlockingOrder(cards));

  const seedIds = urlKey ? starterSeedIssueIds(urlKey) : null;
  const real = [];
  const seeds = [];
  for (const card of ordered) {
    card.isSeed = seedIds?.has(card.id) ?? false;
    card.why = buildWhy(card);
    card.row = rowRecordOf({ stateType: card.stateType });
    (card.isSeed ? seeds : real).push(card);
  }
  return [...real, ...seeds];
}

/**
 * The Swim board's ranked, blocker-ordered list. Unlike Swipe, it deduplicates
 * and matches parents by raw id; the difference is intended.
 */
export function orderIssuesForSwim({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
} = {}) {
  const byId = collectCards({ projectTrees, inProgressTrees, recentActivityTrees }, rawId);
  linkParents(byId, (card) => card.parentId);
  const cards = [...byId.values()];
  sortIssuesForSwipe(cards);
  return applyBlockingOrder(cards);
}

/** The Ship board's list: deduplicated by raw id, with no links or ranking. */
export function flattenIssuesForShip({
  projectTrees = [],
  inProgressTrees = [],
  recentActivityTrees = [],
} = {}) {
  return [
    ...collectCards({ projectTrees, inProgressTrees, recentActivityTrees }, rawId).values(),
  ];
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

/**
 * Home's In Progress roots as one flat list across projects, lowest row-state
 * rank first. Ties keep the incoming project and root order.
 */
export function orderInProgress(inProgressTrees, rowStates) {
  const rankOf = ({ node }) => rowStates?.get(node.issue.identifier)?.rank ?? DEFAULT_RANK;
  return (inProgressTrees ?? [])
    .flatMap(({ projectName, roots }) => (roots ?? []).map((node) => ({ projectName, node })))
    .sort((a, b) => rankOf(a) - rankOf(b));
}

/**
 * One task's decision record. It holds nothing about live state (state word,
 * finished or container flags, subtask line), because those come from /state.
 */
export function rowRecordOf({ stateType = null, decided = null } = {}) {
  return {
    action: decided?.action ?? null,
    // Copied so that records never share a mutable object.
    copyStep: { ...(COPY_STEPS.get(stateType) ?? DEFAULT_COPY_STEP) },
    trackerWord: TRACKER_WORDS.get(stateType) ?? 'Open',
  };
}

/**
 * Decision records for every Home row, keyed by node key. Row states are looked
 * up by issue identifier. When a task appears more than once, the last visit
 * wins. `urlKey` is accepted from callers but has no effect.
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
 * Words a number of open questions. The browser's questionsWords in
 * public/common.js follows the same rule; keep the two matched.
 */
export function questionsWords(n) {
  return n === 1 ? '1 question' : `${n} questions`;
}

/**
 * The parts of the count line under Home's In Progress heading, for the caller
 * to join. Only root rows are counted, zero counts are left out, and queued
 * tasks get no part. "Waiting on you" is left to the section header.
 */
export function buildInProgressCountParts(inProgressTrees, rowStates, { rulingCount = 0 } = {}) {
  let failed = 0;
  let running = 0;
  for (const { roots } of inProgressTrees ?? []) {
    for (const { issue } of roots ?? []) {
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

I haven't run this or checked it against the real `./tree.js`, `./graph-features.js`, `./task-order.js` or `./starter-seed.js`.

Where the definition left things open, I chose the following:

- **Missing inputs:** `null` or missing tree lists count as empty on all three boards as well as on Home.
- **Empty `urlKey`:** an empty string is treated as no `urlKey`, so no seed lookup or demotion happens.
- **`copyStep` objects:** each record gets its own copy, so changing one row's record can't affect another's.