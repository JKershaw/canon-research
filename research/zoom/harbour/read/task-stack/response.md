## Surface

This module turns already-fetched projects and issues into the sorted "task stack": the swipe-view ordering as a compact list. The `/api/proxy/stack` route and the `get_stack` chat tool share it so that their output cannot drift. It makes no network calls and reads no files or environment variables. Its only outside effects are one injected store read and one `console.error` on failure.

### Exports

- `STACK_HEADLINE_MAX`: the number `140`, the maximum headline length.
- `toStackHeadline(asked) → string`: reduces a task's `asked` text to one headline line, possibly empty.
- `async askedForStack(recordsStore, urlKey, issues) → Promise<Map<string, string>>`: reads the `asked` text for all the issues in one batch, keyed by ticket identifier. It calls `recordsStore.askedForTickets(urlKey, identifiers)` on the injected store, which may be null.
- `clampStackLimit(raw) → number`: turns any requested limit into an integer from 1 to 50.
- `buildTaskStack({ projects, issues, limit, view = 'full', askedByTicket = new Map() }) → { tasks, total, view }`: synchronously runs the whole pipeline. `total` is the number of issues in the stack before the limit is applied.
- `computeOffPageBlockers(sortedIssues, limit) → Map<string, string[]>`: for each issue within the limit, lists the identifiers of its direct blockers positioned beyond it. Keys are `keyOf(issue)`, and issues with no such blockers have no entry.

### Input fields used

- **Projects:** `id`, `name`, `sortOrder`.
- **Issues:** `id`, `identifier`, `title`, `description`, `priority`, `stateName`, `stateType`, `labels`, `section`, `assignee`, `projectName`, `parentId`, `parentIdentifier`, `parentTitle`, `children`, `blocksIds`, `downstreamUnblocks`, `criticalPathLen`. The imported helpers may read or stamp others.

### Full task shape

- `id`, `identifier`, `title`, `description`, `priority`
- `state: { name, type }`
- `labels` (array)
- `project: { name } | null`
- `parent: { id, identifier, title } | null`
- `children: [{ id, identifier, title, state: { type } }]`
- `blocksIds` (array)
- `downstreamUnblocks`, `criticalPathLen` (numbers)
- `heldBy` (string array, only when non-empty)

### Digest task shape

- `id`, `identifier`, `title`, `headline`, `priority`
- `state: { name, type }`
- `labels` (array)
- `section`, `assignee` (each the issue's value or null)
- `project: { name } | null`
- `parent: { identifier } | null`
- `blocks`, `children` (both counts)
- `downstreamUnblocks`, `criticalPathLen` (numbers)
- `heldBy` (string array, only when non-empty)
- `why` (the result of `buildWhy`)

### Imports

From `./tree.js`:

- `buildForest(issues)`: returns a Map from project id to `{ roots }`.
- `partitionCompleted(roots)`: returns an object whose `incomplete` is used.
- `buildInProgressForest(issues, projects)`: returns the in-progress trees.
- `buildRecentActivityForest(issues, projects, RECENT_WINDOW_DAYS)`: returns the recently active trees.
- `RECENT_WINDOW_DAYS`: passed as above.
- `NO_PROJECT_ID`: the forest key for issues with no project.

From `./task-order.js`:

- `keyOf(issue)`: an issue's key in the blocking graph.
- `flattenTrees(trees, section)`: returns a flat issue array. Project trees are passed as `{ project, incomplete }`, and the section names are `'project'`, `'in-progress'` and `'recent-activity'`.
- `sortIssuesForSwipe(issues)`: sorts in place.
- `applyBlockingOrder(issues)`: returns the reordered array.
- `clusterByParent(issues)`: returns the reordered array.
- `buildWhy(issue, heldBy)`: returns the digest `why` value. `heldBy` is an empty array when there are no off-page blockers.

From `./graph-features.js`:

- `buildBlockingGraph(issues)`: returns an object whose `reverseAdj` is a Map from issue key to an array of its direct blockers' keys.
- `computeGraphFeatures(issues)`: stamps `downstreamUnblocks` and `criticalPathLen` onto the issues in place.

## Rules

**Headline**

- The headline is the first line that is non-empty after trimming, in trimmed form. Falsy or non-string input gives `''`.
- A line of 140 characters or fewer is kept whole. A longer one becomes its first 139 characters, with trailing whitespace trimmed, followed by `…` (the single character).
- Headline text comes only from `askedByTicket`, looked up by issue `identifier`. A ticket missing from it has an empty headline. Never fall back to the description.

**Reading `asked`**

- `askedForStack` returns an empty Map, without logging, when the store is missing, has no `askedForTickets` function, or `urlKey` is falsy.
- If the read fails, it does not throw. It returns an empty Map and logs with `console.error`: `[stack] the tasks' asked could not be read (<urlKey>): <error message, or the error itself if it has none>`.
- A missing `issues` is treated as an empty list, and the store is still called.

**Limit**

- Strings are parsed as leading base-10 integers, so `"10abc"` is 10. Fractional numbers are truncated.
- Anything that is not a finite number after that, including null, booleans and infinity, gives 5. Finite values out of range go to the nearest bound, so 0 and negatives give 1, not 5.
- `buildTaskStack` applies this clamp itself. `computeOffPageBlockers` uses its limit as given.

**Building the stack**

- Mutating the caller's `projects` and `issues` is intended.
- When the forest has a `NO_PROJECT_ID` entry, append this project to `projects` before building the in-progress and recent-activity forests: `id` `NO_PROJECT_ID`, `name` `'No Project'`, `content` null, `url` null, `sortOrder` `Number.MAX_SAFE_INTEGER`.
- Build the in-progress and recent-activity forests before sorting `projects`. Then sort `projects` in place by ascending `sortOrder` for the project trees.
- Project trees contain only the `incomplete` part of each project's roots. A project with no forest entry contributes an empty tree.
- Merge in the order in-progress, project, recent-activity, removing duplicates by `id`. The first occurrence wins.
- Parent and child links are made only between issues in the merged list. Each linked child gets its parent's identifier and title, and each such parent's `children` is replaced with the linked children in merged order, before any sorting.
- `children` therefore includes children that fall beyond the limit.
- After linking, the order of operations is: graph features, swipe sort, blocking order, parent clustering, then the limit.

**Output**

- Any `view` other than `'digest'` produces the full shape, and the returned `view` is then `'full'`.
- `parent` is non-null whenever the issue has a `parentId`, even if the parent is not in the stack. Its identifier and title are then whatever the issue already carried, or null.
- `project` is null when the issue has no `projectName`.
- Missing `labels`, `children` and `blocksIds` become empty arrays (0 for the digest counts), and missing graph features become 0. `description` and `priority` are passed through without a default.
- `section`, `assignee` and `why` appear only in the digest. `heldBy` is omitted entirely when empty, in both views.

**Off-page blockers**

- Positions come from the final order after clustering. A blocker is off-page when its zero-based position is at or beyond the limit.
- Only direct blockers are reported, never transitive ones. Blockers absent from the list or lacking an identifier are left out.
- `buildTaskStack` looks up an issue's `heldBy` by its `id`.