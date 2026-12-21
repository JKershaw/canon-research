## Surface

This module is the Jira Cloud provider. It maps Jira projects, epics, issues, comments, links and statuses onto the app's canonical provider shapes, and performs the supported writes. Importing it registers a singleton provider in the provider registry under the name `jira`.

### Exports

**`createJiraClient`**: re-exported unchanged from `./client.js`.

**`jiraStatusToType(status, resolution = null)`** → `'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled' | 'duplicate'`. Takes a Jira status `{ name, statusCategory: { key } }` and the issue's resolution `{ name }`. This is the only status mapping, used everywhere.

**`jiraStatusToCanonical(issue = {})`** → `{ id, name, type }`. Reads `issue.fields.status` and `issue.fields.resolution`. `id` is the real Jira status id as a string, or null.

**`CANONICAL_TYPE_TO_JIRA_STATUS_CATEGORY`**: `{ started: 'In Progress', unstarted: 'To Do', completed: 'Done' }`.

**`jiraCategoryTierOrder()`** → `['started', 'unstarted', 'completed']`, derived from the canonical `STATE_ORDER`.

**`JIRA_ISSUE_FIELDS`**: array of fields requested by searches: `summary, status, description, project, parent, issuetype, assignee, labels, created, updated, duedate, resolutiondate, priority, resolution`.

**`jiraPriorityToHarbour(priority)`** → 0–4. Maps a Jira `{ id, name }` priority to the app's scale (0 none, 1 urgent, 2 high, 3 medium, 4 low). Never throws.

**`isEpicParent(parentField)`** → boolean. True when an issue's `fields.parent` value points to an epic.

**`JIRA_READ_TIERS`**: frozen array `['in-progress', 'to-do', 'done', 'epics', 'mine', 'projects']`.

**`JIRA_TIER_CAPS`**: frozen object keyed by those names: `in-progress` 2000, `to-do` 200, `done` 200, `epics` 500, `mine` = the client's `DEFAULT_SEARCH_CAP`, `projects` = the client's `DEFAULT_PROJECT_CAP` (both 500).

**`JiraInProgressCapExceededError`**: Error subclass, constructed with `(jql, cap)`, with `name` equal to the class name.

**`JIRA_DETAIL_CHILD_CAP`**: equals `DEFAULT_SEARCH_CAP`. Caps child-issue searches.

**`jiraIssueLinks(issuelinks)`** → `{ relations: { nodes: [{ id, type, relatedIssue }] }, inverseRelations: { nodes: [{ id, type, issue }] } }`. The linked issue is an *issue ref*: `{ id, identifier, title, state }`.

**`JiraProvider`**: class extending `ProviderInterface`, described below.

**`jiraProvider`**: the singleton, constructed with no options and registered at module load.

### Scope

Most methods take `scope` first. It is one of:

- Basic: `{ email, apiToken, site }`
- OAuth: `{ authType: 'oauth', accessToken, cloudId, site }`
- absent or not an object: uses the boot-configured client

A scope may also carry `ambiguousCallScope`, which is refused.

### `JiraProvider` construction and properties

- `new JiraProvider({ client, clientFactory, site } = {})`. `clientFactory(credential)` replaces `createJiraClient` when set.
- `configure({ client, clientFactory, site } = {})` → `this`. Sets only the truthy values given.
- Instance properties: `name` `'jira'`, `pageCopy` `true`, `readTierCaps` (= `JIRA_TIER_CAPS`), `client`, `clientFactory`, `site` (null when unset).
- Getter `ui`: the base `ui` with `estimates: false, subtasks: true, priority: false, displayName: 'Jira'`.
- Getter `landingCatalogue`: `{ blurb: 'your Jira Cloud sites, by API token or OAuth', order: 3 }`.
- Getter `addProvider`: `{ blockedBy: null, createsWorkspace: false, authShapes: [{ value: 'basic', label: 'API token' }, { value: 'oauth', label: 'OAuth', requiresConfig: 'jiraOAuth' }] }`.
- Getter `entryCta`: `{ href: '/auth/jira/oauth?mode=new', isConfigured: isJiraOAuthConfigured, makes: 'A new workspace for a Jira Cloud site. If you already have a Jira workspace, this opens that one instead.' }`. `isConfigured` is the function itself.
- Getters `connectionUnit` and `scopeType`: both `'site'`.

### Canonical issue shape

`{ source, id, identifier, title, description, estimate, priority, priorityLabel, sortOrder, createdAt, updatedAt, dueDate, completedAt, url, parent, project, team, state, assignee, labels, relations }`

- `source` is `SOURCE_JIRA`, `id` is Jira's issue id, and `identifier` is its key.
- `title` defaults to `''`. `description` is Markdown.
- `estimate` is always null and `sortOrder` is always 0.
- `priorityLabel` is `PRIORITY_LABELS[priority]`.
- `createdAt`, `updatedAt` and `dueDate` come from `created`, `updated` and `duedate`, or null.
- `url` is `<site>/browse/<key>`, or null without a site or key.
- `parent` is `{ id, identifier }` or null. `project` is `{ id, name }` or null (the epic).
- `team` is `{ id, name }` or null (the Jira project).
- `assignee` is `{ name }` (display name) or null.
- `labels` is `{ nodes: [{ name }] }`.
- `relations` is always `{ nodes: [] }` in this shape.

Canonical project: `{ id, name, content: null, url, sortOrder: 0 }`, built from an epic issue (its id, summary and browse URL).

Canonical comment: `{ id, body, createdAt, user, authorId }`. `id` is a string, `body` is Markdown, `user` is the author's display name or `'jira'`, and `authorId` is the account id or null.

### Read methods (all async)

- `fetchProjects(scope, teamId = null, opts = {})` → `{ organizationName, projects, issues, truncated, cappedTiers, failedTiers }`. The dashboard read. `opts.allowCut` accepts a capped in-progress pass.
- `fetchProjectsList(scope)` → array of canonical projects, using the same walk over all Jira projects without `allowCut`.
- `fetchTeams(scope)` → array of `{ id, name, key }`, where `id` and `key` are both the Jira project key. The array itself carries a boolean `truncated` property.
- `fetchIssueFields(scope, issueId)` → canonical issue. Throws `Issue not found: <issueId>` if missing.
- `fetchIssueContext(scope, issueId)` → prompt context; same throw if missing. Its shape is:
  - `issue`: `{ id, identifier, title, description, url, state, labels, blockedBy, createdAt, updatedAt }`. `labels` is an array of strings. `blockedBy` is an array of `{ identifier, title, state: { name, type } }`.
  - `parent`: `{ id, identifier, title, state, description? }` or null.
  - `siblings`, `siblingsTotal`, `siblingsCut`, `parentChildCount`, `cousins`, `cousinsTotal`, `cousinsCut`. The lists hold issue refs.
  - `project`: `{ name, description }` or null.
  - `children`: canonical issues. `childrenCapped`: boolean.
  - `attachments`: result of the shared attachment collectors.
  - `comments`: as `fetchIssueComments`.
- `fetchRecommendationContext(scope, issueId, { noDescend = false } = {})` → the same context, plus `focusedChild` (the full context of the chosen subtask) when there is one. A `signal` option is tolerated and ignored.
- `fetchAttachment(scope, attachmentId)` → `{ id, title, url }` or null.
- `fetchIssueComments(scope, issueId)` → all canonical comments, oldest first.
- `issueDetail(scope, issueId)` → null if missing, else the canonical issue plus:
  - `trashed: false`
  - `parent` with an added `title` (nested summary or null)
  - `children: { nodes: [issue ref] }`
  - `comments: { nodes: [{ id, body, createdAt, user: { id, name } }] }`, where `user.id` is the author's account id
  - `relations` and `inverseRelations` from `jiraIssueLinks`
  - `truncated: { children: true }`, present only when the subtask list was cut
- `relations(scope, issueId)` → `{ trashed: false, relations, inverseRelations }`, or null if missing.
- `states(scope, teamId = null)` → array of `{ id, name, type, position }`, the project's real workflow statuses.
- `labels(scope)` → array of `{ id: name, name }`, site-wide.
- `viewer(scope)` → `{ id, name, email }` from the account id, display name and email address. `name` and `email` may be null.
- `validateCredential(credential)` → Jira's raw "myself" object (`{ accountId, emailAddress?, displayName? }`). Takes either credential shape; client errors propagate.
- `listScopes(accessToken)` → the output of `fetchJiraAccessibleResources(accessToken)` unchanged: `[{ cloudId, url, name }]`.

### Route-internal methods

Routes check that these exist. They are not declared provider capabilities.

- `issueWriteGuard(scope, issueId)` → `{ id, identifier, trashed: false, team: { id }, title, description, comments: { nodes: [{ id, body }] } }` or null.
- `issueDescription(scope, issueId)` → `{ id, description, trashed: false }` or null. The description is a Markdown string.
- `issueLabels(scope, issueId)` → `{ id, trashed: false, labels: { nodes: [{ id: name, name }] } }` or null.
- `updateIssueLabels(scope, issueId, labelIds)` → `{ success, issue }`. Replaces the full label set. Gives `{ success: false, issue: null }` if the issue is missing before or after the write.

### Write methods

- `createFields()` → `['title', 'description', 'teamId']` (synchronous).
- `apiWriteFields()` → `['title', 'description', 'teamId', 'projectId']` (synchronous).
- `createIssue(scope, input = {})` → canonical issue. Input is `{ teamId, title, description, projectId }`: `teamId` is a Jira project key, `projectId` is an epic id.
- `updateIssue(scope, issueId, patch = {})` → canonical issue, or null if missing. Reads `title`, `description`, `stateId`, `projectId` and `parentId`.
- `createComment(scope, issueId, body)` → canonical comment. Takes Markdown.
- `addLabel(scope, issueId, label)` and `removeLabel(scope, issueId, label)` → boolean; false if the issue is missing.
- `getCreateTaskUrl(urlKey, projectId)` → string (synchronous).

### Imports from the project

- `../interface.js`: `ProviderInterface`, the base class. It supplies `supports()` and derives `ui` flags from which methods are implemented.
- `../registry.js`: `registerProvider(provider)`, called once with the singleton.
- `../models.js`: `SOURCE_JIRA` (source stamp), `STATE_ORDER` (object of canonical type → sort number), `PRIORITY_LABELS` (indexed by 0–4).
- `../status-words.js`: `BACKLOG_STATUS_WORDS` and `CANCELED_STATUS_WORDS` (lists of normalized names), and `normalizeStatusName(name)` (lowercases, trims, folds curly apostrophes, tolerates undefined).
- `../../proxy-ref-resolver.js`: `RefResolutionError(message, { status })`, used for every refusal, always with status 422.
- `../../partial-write-error.js`: `PartialWriteError(message, { applied, failed, status, cause })`.
- `./client.js`: `createJiraClient(credential)`, `DEFAULT_SEARCH_CAP`, `DEFAULT_PROJECT_CAP`.
- `./oauth.js`: `isJiraOAuthConfigured`, `fetchJiraAccessibleResources(accessToken)`.
- `../../recommendation-facts.js`: `parentNextOf(children)`, which returns the subtask to focus on, or nothing when all are terminal.
- `../../periodicals.js`: `extractPeriodicalGateId(description)`, truthy when the Markdown carries a Periodical gate marker.
- `./adf.js`: `adfToMarkdown(adf)` (tolerates missing input), `markdownToAdf(markdown)`, `adfHasUnrenderableContent(adf)`.
- `../state-map.js`: `getStateOrder(type)`, a sort number or null/undefined for unknown types.
- `../../openrouter.js`: `COUSIN_CAP`, `SIBLING_CAP`.
- `../../proxy-wire.js`:
  - `collectIssueAttachments({ description, formalAttachmentNodes })`. Nodes are `{ id, title, url, contentType }`, from Jira's `id` (as a string), `filename`, `content` and `mimeType`.
  - `mergeAncestorAttachments(own, ancestors)`. Ancestors are `{ identifier, title, description, attachments }`, where `attachments` are nodes of that same shape.

### External access

All Jira traffic goes through the client; `listScopes` goes through `./oauth.js`. The module reads no environment variables or files itself. It logs degraded reads and partial writes with `console.warn`. Client methods used:

- `searchAllIssues(jql, { fields, cap })` → array of raw issues with a `truncated` property
- `listAllProjects()` → array with a `truncated` property; `getProject(key)`
- `getIssue(idOrKey)`: the real client throws an error with `status: 404` when missing, a test fake returns null
- `listFields()`, `listAllLabels()` (names), `listAllComments(issueId)`, `getAttachment(id)`, `getMyself()`
- `getProjectStatuses(projectKey)` → one entry per issue type, each with `statuses`
- `updateIssue(id, { fields })` or `updateIssue(id, { update })`, `getTransitions(id)` → `{ transitions: [{ id, name, hasScreen, to: { id } }] }`, `doTransition(id, transitionId)`
- `createComment(id, { body })` with an ADF body → the full comment
- `createIssue({ fields })` → `{ id, key, self }`
- `listCreateIssueTypes(projectKey)` → `[{ id, name, subtask, hierarchyLevel }]`
- `listCreateIssueTypeFields(projectKey, issueTypeId)` → `[{ fieldId, name, required, hasDefaultValue }]`

## Rules

### Credentials

- An object scope never falls back to the boot client; an incomplete one throws a plain Error before any request.
- An ambiguous scope throws `JiraProvider: this workspace has several Jira bindings and the active one could not be identified — refusing to guess which site to call`.
- OAuth without `accessToken` or `cloudId` throws `JiraProvider: OAuth credential is missing accessToken/cloudId (cannot build a request-time client)`. A missing `site` is allowed.
- Basic without `apiToken` or `site` throws `JiraProvider: credential is missing apiToken/site (cannot build a request-time client)`. A missing `email` is not checked.
- With no scope and no boot client, throw `JiraProvider: client not configured (call configure({ client }) at boot)`.
- The site used in URLs is the scope's, else the boot default, with trailing slashes removed.

### Status and priority mapping

- The status category key decides first, and names only refine within a category. `new` is backlog if the normalized name is in the backlog words, else unstarted. `indeterminate` is always started. A missing or unknown category is unstarted.
- In category `done`, resolution `duplicate` gives duplicate and takes precedence. Next, a canceled status word, or a resolution of `won't do`, `won't fix`, `cannot reproduce` or `incomplete`, gives canceled. Anything else is completed.
- Names match whole, after normalization, never as substrings. Resolution is ignored outside `done`.
- A missing status name reads `Unknown`.
- `completedAt` is the resolution date only when the type is `completed`. Canceled and duplicate issues get null.
- Priority matches by trimmed, case-insensitive name first: highest/blocker 1, high/critical 2, medium/major 3, low/minor/lowest/trivial 4.
- If the priority name is unknown, fall back to built-in ids `1`→1, `2`→2, `3`→3, `4`→4, `5`→4. Anything else is 0.

### Teams, epics and parents

- A Jira project is the canonical team and an epic is the canonical project. A Jira project object never appears as a canonical project in project lists.
- An issue's team id is the project key, falling back to the project id, as a string.
- An issue type is an epic when `hierarchyLevel` is 1. Only when that level is absent does the exact name `Epic` count.
- An epic parent becomes `project` and leaves `parent` null. A non-epic parent becomes `parent` and leaves `project` null, even if that story has an epic.
- Only an issue with no native parent falls back to the legacy Epic Link field. That field is found by the name `Epic Link` or schema custom type `com.pyxis.greenhopper.jira:gh-epic-link`. Not finding one is normal.
- An Epic Link value may be a string key or id, a number, or an object with a string `key`. Anything else means no epic.
- In the dashboard read, an Epic Link resolves only against epics already in the batch, with no extra request. Single-issue reads (`fetchIssueFields`, `issueDetail`) may fetch that one epic.
- Field discovery is done per call and never cached across requests.

### Dashboard read

- With a `teamId`, read only that one project and do not list all projects. With no project keys, return empty results without searching.
- Run searches one at a time, never in parallel, in this order: in-progress, to-do, done, epics, mine. The client shares a per-tenant rate budget.
- Every search is limited with `project in ("KEY1","KEY2")`, keys joined by a comma without a space.
- The three status passes add `AND statusCategory = "<category name>"` and end `ORDER BY updated DESC, key ASC`.
- The epics pass adds `AND issuetype = Epic ORDER BY key ASC`.
- The mine pass adds `AND assignee = currentUser() AND statusCategory != "Done" ORDER BY updated DESC, key ASC`.
- Each pass requests `JIRA_ISSUE_FIELDS` plus the Epic Link field id when one exists, with the cap from `JIRA_TIER_CAPS`.
- A failed in-progress pass fails the whole read. A capped one throws `JiraInProgressCapExceededError` unless `allowCut` is truthy, in which case the cut result is used and `in-progress` is listed in `cappedTiers`.
- That error's message is `Jira in-progress tier hit its <cap>-issue safety cap (jql: <jql>) — the in-progress guarantee cannot be honored`.
- A failure in any later pass is logged and named in `failedTiers`, and the other passes are still returned. A pass is never in both `cappedTiers` and `failedTiers`.
- `truncated` is true when any issue pass was capped or failed. A capped listing of all projects adds `projects` at the end of `cappedTiers` but does not set `truncated`.
- Issues are merged by id, first pass wins, keeping pass order.
- Epics are returned as projects and excluded from `issues`. A Jira project with no epics contributes no canonical project.
- If an issue's epic parent is not in the batch (for example, it is in another project), still list that epic in `projects`, built from the nested parent data without another request.
- `opts.slim` is ignored: the result must be the same for every page.
- `organizationName` is the site's hostname without a trailing `.atlassian.net`, or `Jira` if the site is missing or invalid.

### States

- `states` without a `teamId` returns `[]` without a request.
- Statuses are flattened across issue types and deduplicated by id, never by name. Those without an id are skipped. `position` is the zero-based order of first appearance.

### Issue links

- `outwardIssue` produces a relation and `inwardIssue` an inverse relation. Both use the outward sense for `type`, so "B blocks A" appears on A as an inverse `blocks` with issue B.
- Link type names map `Blocks`→`blocks`, `Duplicate`→`duplicate`, `Relates`→`related`. Others use the type's outward phrase, then its name, then `related`. Only a link naming no other issue is skipped.
- `blockedBy` is exactly the inverse relations of type `blocks`, whatever the blocker's state.

### Issue context

- Child searches use `parent = "<key>" ORDER BY key ASC` with `JIRA_ISSUE_FIELDS` and `JIRA_DETAIL_CHILD_CAP`.
- Extra reads for the parent, epic, siblings and cousins run one at a time. If one fails, it is logged and the context degrades. Failures reading the task itself, its subtasks or its comments do fail the call.
- `parent` is null when the native parent is an epic. If the parent read fails, use the nested title and status and omit `description`. `description` is also omitted when empty. A parent without a status has `state: null`.
- `project` is the task's own epic parent; for a subtask, its story's epic; otherwise the Epic Link of the task (no parent) or of the story (story has no parent).
- With no epic found, `project` is the native Jira project's name with `description: null`. An epic task always gets this and triggers no Epic Link lookup.
- If a native epic's own read fails, `project` is just the nested name with no `description` key, and the epic is still used for the sibling and cousin searches.
- Siblings are the other children of the story for a subtask, otherwise of the epic. Cousins exist only for a subtask whose story has an epic: that epic's other issues, excluding the story and the task.
- Both lists sort by `getStateOrder`, unknown types counting as 2. Cousins then sort by identifier. Lists are cut to `SIBLING_CAP` and `COUSIN_CAP`, while totals count everything read.
- `siblingsCut` and `cousinsCut` mean the search itself hit its cap, not that the display list was shortened. A failed search gives an empty list, total 0 and cut false.
- `parentChildCount` counts the story's children including the task. It is null when there is no subtask parent or the search failed.
- Attachments are the task's own merged with those of its non-epic parent, if that parent was read. An epic's attachments are never inherited.
- `fetchRecommendationContext` returns the plain context when `noDescend` is set, there are no children, or no child is chosen.

### Other reads

- `issueDetail`, `relations` and `fetchAttachment` turn a 404 error or a null result into null. Other errors propagate.
- The attachment `url` is Jira's content URL, falling back to `<site>/rest/api/3/attachment/content/<encoded id>`, or null without a site. It is deliberately a URL the app's relay will refuse; do not fetch the bytes or attach credentials.
- `issueWriteGuard` uses `'jira'` as the team id if the issue has no project; it must never be null.
- `issueWriteGuard` reads comments only when the description carries the Periodical gate marker, and then returns the last 20 from the full comment list. Otherwise `comments.nodes` is empty.

### Creating issues

- All refusals happen before the create request. Create metadata is read fresh each time, because it depends on the caller's permissions.
- No `teamId`: `Jira needs a project to file the issue in`.
- A 404 when listing issue types: `Jira project <key> was not found`. Other errors there propagate.
- Choose the type named `Task`, else the first type that is not a subtask and has hierarchy level 0 (absent counts as 0). If none: `Jira project <key> offers no standard issue type this integration can file`.
- A description is sent, converted to ADF, whenever it is not undefined.
- A non-empty `projectId` goes in `parent` as `{ id }` if the create screen lists `parent`. Otherwise it goes in the screen's field named `Epic Link`, as the epic's key, which requires reading the epic.
- Epic not found: `Epic <id> was not found`. Neither field on the screen: `This project's create screen for this issue type offers no epic field, so the issue cannot be filed under an epic`.
- Required fields with no default that are not being set are refused with `Jira needs <names joined by ", "> to file a <type name>, which this integration cannot set; file it in Jira instead`. Never report `summary`, `project`, `issuetype`, `description`, `reporter` or `parent` as missing.
- A 400 from the create becomes a 422 refusal: `Jira refused the new issue: <message>`. Other errors propagate.
- After creating, re-read the issue by id. If that fails or finds nothing, throw a `PartialWriteError` with `applied: ['created']`, `failed: 're-read'` and message `Jira created <key> but the confirmation re-read failed — do not retry the create, read the issue instead`.
- Other input, including priority, state and parent, is ignored by `createIssue`.

### Updating issues

- Every refusal happens before the first write, so a refused patch changes nothing.
- A truthy `projectId` is refused before any read: `Jira does not support moving an issue between projects through this integration yet`.
- `parentId` exactly null is refused before any read: `Jira does not support promoting an issue to top-level through this integration yet`. Other `parentId` values are ignored.
- `priority` in a patch is silently dropped, not refused.
- `title` is written when not null or undefined. `description` is written when not undefined.
- A description change is refused if the currently stored description has unrenderable content, with this exact message: `Cannot overwrite this issue's description: it contains Jira content this integration cannot round-trip losslessly — an @-mention, emoji, smart link, table, attachment or panel; a list item holding more than one paragraph, or a nested list that starts with an empty item, has text after it, or sits beside another list of the same kind; a multi-paragraph quote, or a code block containing a blank line; text carrying two formatting marks at once; or a numbered list that does not start at 1. Edit the description in Jira instead`
- `stateId` is matched only as an exact status id, compared as strings. If it equals the current status, no transitions are read or run. Never match by category or name.
- No transition leads to that id: `No available Jira transition moves this issue to status '<stateId>' from its current status`.
- The first matching transition has a screen: `Jira transition '<name>' requires a screen (additional required fields) this integration cannot drive`.
- Title and description go in one write, followed by the transition.
- If the first write fails, the original error propagates unchanged.
- If the transition fails after the fields were saved, throw a `PartialWriteError` with `failed: 'stateId'` and message `Jira update partially applied: <applied joined by "/"> landed, stateId failed — retrying is safe (both writes are idempotent)`.
- If the re-read throws, throw a `PartialWriteError` with `failed: 're-read'` and message `Jira update landed (<applied joined by "/">) but the confirmation re-read failed — retrying is safe`.
- `applied` uses the names `title`, `description` and `stateId`, in that order. Partial write errors carry the underlying error's `status` and the error as `cause`.
- When nothing was written, return the issue already read, without a second read. A re-read that finds nothing returns null.

### Labels and comments

- Label changes are sent as one update containing `{ add: name }` entries, then `{ remove: name }` entries, computed against the current labels. If nothing differs, skip the write but still re-read and return success.
- `addLabel` returns true without writing when the label is already present.
- `createComment` uses Jira's response directly, without a re-read. An empty response throws `Issue not found: <issueId>`.
- Issues returned by `updateIssue`, `updateIssueLabels` and `createIssue` do not resolve legacy Epic Links, so `project` is set there only from a native epic parent.

### Create link

- `getCreateTaskUrl` ignores both arguments and returns `<boot site>/secure/CreateIssue!default.jspa`, or `https://www.atlassian.com/software/jira` with no boot site. The project id is an epic id and must not be put in the link.
- Keep this override even though the in-app form replaces the link, because the base class derives `ui.write` from it.