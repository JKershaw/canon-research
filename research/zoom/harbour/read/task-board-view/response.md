## Surface

This module is the view model for the task boards and Home. It decides which trees feed each board, how cards are deduplicated, linked, ordered and demoted, and what per-row decision data and count wording Home shows. It returns plain data and never HTML. Everything is synchronous, with no I/O, environment variables or requests.

**Shared shapes**

- *Tree node*: `{ issue, children? }`. `issue` has at least `id`, `identifier`, `source`, and a state type at `state.type` or `stateType`.
- *In-progress tree / recent-activity tree*: `{ projectName, roots: node[] }`.
- *Project tree*: `{ project: { id }, incomplete: node[], completed: node[] }`.
- *Card*: a flat object produced by `flattenTrees`. This module reads `id`, `identifier`, `title`, `stateType`, `parentId` and `source`.
- *Card summary*: `{ id, identifier, title, stateType }`, in that key order.
- *Row states*: a `Map` keyed by issue identifier. Values may carry `rank` (number), `state` (string) and `action` (object or null).

**Exports**

- `orderIssuesForSwipe({ projectTrees = [], inProgressTrees = [], recentActivityTrees = [], urlKey = null } = {})` → card array. It gives the Swipe deck order, and Home uses it for its top-task mark. The first element is the deck's front card. Cards gain:
  - `parentInfo` (a summary) and `subtasks` (an array of summaries), where they apply
  - the graph features
  - `isSeed` (boolean)
  - `why` (the result of `buildWhy`; an empty array means nothing to say)
  - `row` (a decision record)
- `orderIssuesForSwim({ projectTrees, inProgressTrees, recentActivityTrees })` → card array. It gives the Swim board's ranked, blocker-ordered list, with `parentInfo` where it applies.
- `flattenIssuesForShip({ projectTrees, inProgressTrees, recentActivityTrees })` → card array. It gives the Ship board's deduplicated, unranked list.
- `orderInProgress(inProgressTrees, rowStates)` → `Array<{ projectName, node }>`. It gives Home's In Progress roots as one flat list across projects, ordered by row-state rank.
- `rowRecordOf({ stateType = null, decided = null })` → `{ action, copyStep: { label, name, why }, trackerWord }`. It builds one task's decision record. `decided` is that task's row state, or null.
- `rowDataByNodeKey({ urlKey, inProgressTrees, recentActivityTrees, projectTrees, rowStates })` → plain object mapping node key to decision record, for every Home row. `rowStates` may be null. `urlKey` is accepted but has no effect.
- `questionsWords(n)` → string. It words a number of open questions.
- `buildInProgressCountParts(inProgressTrees, rowStates, { rulingCount = 0 } = {})` → `Array<{ text, tone }>`. It gives the parts of the count line under Home's In Progress heading. The caller joins them.

**Imports**

- `./tree.js`
  - `nodeKey({ id, source })` returns the source-qualified key string. It is used for Swipe deduplication and parent matching, and on a node's `issue` for the keys of `rowDataByNodeKey`.
  - `PERIODICALS_PROJECT_ID` is compared with `tree.project?.id`.
- `./graph-features.js`
  - `computeGraphFeatures(cards)` stamps ranking features onto the cards in place.
- `./task-order.js`
  - `flattenTrees(trees, label)` returns newly built cards. The labels are `'in-progress'`, `'project'` and `'recent-activity'`.
  - `sortIssuesForSwipe(cards)` sorts in place.
  - `applyBlockingOrder(cards)` returns the blocker-ordered array.
  - `clusterByParent(cards)` returns the array with families grouped.
  - `buildWhy(card)` returns the card's ranking reasons as an array.
- `./starter-seed.js`
  - `starterSeedIssueIds(urlKey)` returns a `Set` of raw issue ids.

## Rules

**Boards**

- All three boards take cards in the order in-progress, project, recent-activity. The first sighting of a duplicate wins, including its label.
- Swipe deduplicates and matches parents by the source-qualified node key, so a same-id issue from another source is neither a duplicate nor a parent. A parent is looked up under the child's own `source`.
- Swim and Ship deduplicate by raw `id`, and Swim matches parents by raw `id`. This difference from Swipe is intended.
- Swipe stamps both `parentInfo` and `subtasks`, Swim stamps only `parentInfo`, and Ship stamps neither.
- Parent links are stamped only when the parent is itself in the deduplicated set. Otherwise the keys are absent, not null or empty.
- `subtasks` lists children in the pre-sort, deduplicated order.
- Key order on Swipe cards matters because they are embedded as JSON. New keys are added in this order: `parentInfo`, `subtasks`, graph features, `isSeed`, `why`, `row`. A card that is both child and parent still has `parentInfo` first.
- Swipe drops project trees whose project id is `PERIODICALS_PROJECT_ID`. This applies only to `projectTrees`, and Swim and Ship do not do it.
- Swipe's pipeline order is: link parents, compute graph features, sort, apply blocking order, cluster by parent, demote seeds.
- Swim sorts and then applies blocking order. It does not compute graph features, cluster, demote seeds, or stamp `isSeed`, `why` or `row`.
- Ship does no ranking at all.
- With a `urlKey`, Swipe moves starter-seed cards after every real card, keeping relative order within both groups. Seeds stay in the deck and are matched by raw `id`.
- Without a `urlKey`, no seed lookup or demotion happens and every card has `isSeed: false`.
- Swipe's `row` is built from the card's `stateType` alone, so its `action` is always null.
- Input trees are never mutated. Stamps go only on the cards.

**Home's In Progress order**

- Lower `rank` comes first. A missing row state, missing rank or missing map counts as rank 3.
- Ties keep the incoming project and root order.
- Only roots are listed, and children stay inside their node. Missing trees give an empty array.
- Returned entries contain only `projectName` and `node`.

**Decision record**

- `action` is `decided.action`, or null when there is none.
- `copyStep` depends on the state type:

| State type | `label` | `name` | `why` |
|---|---|---|---|
| `unstarted` | `plan` | `Plan` | `Write the prompt for this task. The prompt says which step it is for.` |
| `backlog` | `scoping` | `Scoping` | `Write the prompt for this task. The prompt says which step it is for.` |
| anything else, including null | `__ai__` | `null` | `Generate the next prompt for this task` |

- `why` deliberately does not name the step, because it is shown before the prompt is written.
- `trackerWord` maps `started` → `In progress`, `unstarted` → `Todo`, `backlog` → `Backlog`, `completed` → `Done`, `canceled` → `Cancelled`, `duplicate` → `Duplicate`. Anything else gives `Open`.
- The record holds nothing else. It has no state word, finished flag, container flag or subtask line, because those come from `/state`.

**Home row data**

- It covers every root and all descendants from the in-progress trees, the recent-activity trees, and the project trees' `incomplete` and `completed` lists. Any missing tree list or project-tree list counts as empty.
- Periodicals rows are not excluded here.
- Output is keyed by node key, but row states are looked up by issue identifier.
- The state type comes from `issue.state.type` first, then `issue.stateType`, then null.
- When a task appears more than once, the last visit wins, in the order in-progress, recent activity, projects.

**Count line**

- `questionsWords` gives `1 question` for 1 and `N questions` for every other number, including `0 questions`. The browser's `questionsWords` in `public/common.js` follows the same rule, so the two must stay matched.
- The parts appear in this fixed order, and zero counts are left out:

| Text | Tone |
|---|---|
| `questionsWords(rulingCount)` | `needs-you` |
| `N failed` | `failed` |
| `N running` | `running` |

- Failed and running count only root rows whose row state's `state` is exactly `failed` or `running`. Subtasks are not counted, and queued tasks get no part.
- Questions are still shown when there are no in-progress rows. No rows and no questions gives an empty array.
- The words "Waiting on you" do not appear here, because the section header already says them.