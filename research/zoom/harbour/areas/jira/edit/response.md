## Surface

This area is the Jira Cloud provider. It maps Jira REST data to the project's canonical issue/project/team shapes and writes edits back, converting between Jira's rich text (ADF) and Markdown in both directions. Importing the front door registers the provider singleton.

### Exports

**Provider**

- `jiraProvider`: singleton `JiraProvider`, passed to `registerProvider` at module load.
- `class JiraProvider extends ProviderInterface`: described below.
- `createJiraClient`: re-exported unchanged from `./client.js`.

**Mapping helpers**

- `jiraStatusToType(status, resolution = null)` → `'backlog'|'unstarted'|'started'|'completed'|'canceled'|'duplicate'`. Takes Jira's status and resolution objects.
- `jiraStatusToCanonical(issue = {})` → `{ id, name, type }`. `id` is the real Jira status id as a string, or null. `name` defaults to `'Unknown'`.
- `CANONICAL_TYPE_TO_JIRA_STATUS_CATEGORY` = `{ started: 'In Progress', unstarted: 'To Do', completed: 'Done' }`.
- `jiraCategoryTierOrder()` → `['started','unstarted','completed']`. These are the keys of the map above, sorted by `STATE_ORDER`.
- `jiraPriorityToHarbour(priority)` → 0–4. Takes `{ id, name }` or nothing, and never throws.
- `isEpicParent(parentField)` → boolean. True when a Jira `fields.parent` value is an epic.
- `jiraIssueLinks(issuelinks)` → `{ relations: { nodes: [{ id, type, relatedIssue }] }, inverseRelations: { nodes: [{ id, type, issue }] } }`. Each linked issue is a ref `{ id, identifier, title, state }`.

**Constants and errors**

- `JIRA_ISSUE_FIELDS` = `['summary','status','description','project','parent','issuetype','assignee','labels','created','updated','duedate','resolutiondate','priority','resolution']`. These are the fields requested in every search.
- `JIRA_READ_TIERS`: frozen `['in-progress','to-do','done','epics','mine','projects']`.
- `JIRA_TIER_CAPS`: frozen `{ 'in-progress': 2000, 'to-do': 200, done: 200, epics: 500, mine: DEFAULT_SEARCH_CAP, projects: DEFAULT_PROJECT_CAP }`.
- `JIRA_DETAIL_CHILD_CAP` = `DEFAULT_SEARCH_CAP`.
- `class JiraInProgressCapExceededError extends Error`, constructed as `(jql, cap)`. Its `name` is the class name. Its message is `Jira in-progress tier hit its ${cap}-issue safety cap (jql: ${jql}) — the in-progress guarantee cannot be honored`.

### `JiraProvider` construction and scope

- `new JiraProvider({ client, clientFactory, site } = {})` has these properties:
  - `name = 'jira'`
  - `pageCopy = true`, meaning pages may be served from a held copy of the read
  - `readTierCaps = JIRA_TIER_CAPS`
  - `client`, `clientFactory` and `site`, each null when not given
- `configure({ client, clientFactory, site })` sets only the truthy values given and returns the provider.
- `scope`, the first argument of most methods, is one of:
  - Basic: `{ email, apiToken, site }`
  - OAuth: `{ authType: 'oauth', accessToken, cloudId, site }`
  - absent, or not an object: the configured `client` is used
- `_clientFor(scope)` (sync) → the client for that scope, or throws as described under Credentials. Callers outside the area use it by this exact name, underscore included.
- Every method that takes a `scope` gets its client by calling `_clientFor(scope)` on the provider instance, so replacing `_clientFor` on an instance changes the client all of them use.
- A per-request client comes from `clientFactory(credential)` if set, otherwise from `createJiraClient(credential)`. For a scope, `credential` holds exactly the fields listed above for its shape; a Basic credential has no `authType`.

### Canonical shapes

- **Issue**:
  ```
  { source: SOURCE_JIRA, id, identifier (key), title, description (Markdown), estimate: null,
    priority, priorityLabel: PRIORITY_LABELS[priority], sortOrder: 0, createdAt, updatedAt,
    dueDate, completedAt, url, parent: { id, identifier }|null, project: { id, name }|null,
    team: { id, name }|null, state: { id, name, type }, assignee: { name }|null,
    labels: { nodes: [{ name }] }, relations: { nodes: [] } }
  ```
  - `title` defaults to `''`; missing dates are null.
  - `relations` is always empty here. Only `issueDetail` and `relations` fill it.
- **Project** (an epic): `{ id, name (summary or null), content: null, url, sortOrder: 0 }`.
- **Comment**: `{ id (string), body (Markdown), createdAt, user (display name, default 'jira'), authorId (account id or null) }`.
- Issue and project `url` is `${site}/browse/${key}`, or null without a site or key. `site` comes from the scope, else the configured one, with trailing slashes removed.

### `JiraProvider` reads (async)

- `fetchProjects(scope, teamId = null, opts = {})` → `{ organizationName, projects, issues, truncated, cappedTiers, failedTiers }`. This is the dashboard read. `opts.allowCut` is honoured; `opts.slim` is ignored.
- `fetchProjectsList(scope)` → canonical projects only.
- `fetchTeams(scope)` → array of `{ id: key, name, key }`, one per Jira project, with a boolean `truncated` property on the array itself.
- `fetchIssueFields(scope, issueId)` → canonical issue. Throws `Issue not found: ${issueId}` when the client returns nothing.
- `fetchIssueContext(scope, issueId)` → prompt context. Throws the same not-found error.
  ```
  { issue: { id, identifier, title, description, url, state, labels: string[],
             blockedBy: [{ identifier, title, state: { name, type } }], createdAt, updatedAt },
    parent: { id, identifier, title, state, description? }|null,
    siblings, siblingsTotal, siblingsCut, parentChildCount, cousins, cousinsTotal, cousinsCut,
    project: { name, description? }|null, children: canonical issues, childrenCapped,
    attachments, comments }
  ```
  Siblings and cousins are issue refs.
- `fetchRecommendationContext(scope, issueId, { noDescend = false } = {})` → the same context, plus `focusedChild` (the full context of the child picked by `parentNextOf`). There is no `focusedChild` when `noDescend` is set, there are no children, or no child is picked. A `signal` option is accepted and has no effect.
- `fetchIssueComments(scope, issueId)` → comments, oldest first.
- `fetchAttachment(scope, attachmentId)` → `{ id, title, url }`, or null when missing (client returns nothing or throws `status: 404`). `url` is the attachment's `content`, else `${site}/rest/api/3/attachment/content/${encoded id}`, else null.
- `issueDetail(scope, issueId)` → null when missing (nothing returned, or a 404), else the canonical issue with these differences:
  - `trashed: false`
  - `parent: { id, identifier, title }|null`
  - `children: { nodes: refs }`
  - `comments: { nodes: [{ id, body, createdAt, user: { id: authorId, name } }] }`
  - `relations` and `inverseRelations` from `jiraIssueLinks`
  - `truncated: { children: true }`, present only when the subtask list was cut
- `relations(scope, issueId)` → `{ trashed: false, relations, inverseRelations }`, or null when missing (as above).
- `states(scope, teamId = null)` → `[{ id, name, type, position }]`, the project's real workflow statuses. `[]` without a `teamId`.
- `labels(scope)` → `[{ id: name, name }]`, site-wide.
- `viewer(scope)` → `{ id: accountId, name, email }`, with name and email null when absent.
- `validateCredential(credential)` → the raw `getMyself()` result. Takes either credential shape, passes it straight to client construction, and lets failures throw.
- `listScopes(accessToken)` → `fetchJiraAccessibleResources(accessToken)` verbatim.

### Reads used by the write routes (async, null when the client returns no issue)

- `issueWriteGuard(scope, issueId)` → `{ id, identifier, trashed: false, team: { id }, title, description, comments: { nodes: [{ id, body }] } }`.
- `issueDescription(scope, issueId)` → `{ id, description (Markdown string), trashed: false }`.
- `issueLabels(scope, issueId)` → `{ id, trashed: false, labels: { nodes: [{ id: name, name }] } }`.

### Writes (async)

- `createFields()` (sync) → `['title','description','teamId']`.
- `apiWriteFields()` (sync) → `['title','description','teamId','projectId']`.
- `createIssue(scope, { teamId, title, description, projectId })` → canonical issue, re-read after the create. `teamId` is the project key and `projectId` is an epic id.
- `updateIssue(scope, issueId, patch = {})` → canonical issue, or null when missing. Handles `title`, `description` (Markdown) and `stateId`.
- `updateIssueLabels(scope, issueId, labelIds)` → `{ success, issue }`. Sets the full label set. `{ success: false, issue: null }` when the issue is missing.
- `addLabel(scope, issueId, label)` and `removeLabel(scope, issueId, label)` → boolean, false when the issue is missing. Adding a label already present returns true without writing.
- `createComment(scope, issueId, body)` → the created comment, taken from the response without a re-read. Throws `Issue not found: ${issueId}` on an empty response.

### UI and identity

- `getCreateTaskUrl(urlKey, projectId)` → `${configured site}/secure/CreateIssue!default.jspa`, or `https://www.atlassian.com/software/jira` when no site is configured.
- `ui` (getter) → `{ ...super.ui, estimates: false, subtasks: true, priority: false, displayName: 'Jira' }`.
- `landingCatalogue` (getter) → `{ blurb: 'your Jira Cloud sites, by API token or OAuth', order: 3 }`.
- `addProvider` (getter) → `{ blockedBy: null, createsWorkspace: false, authShapes: [{ value: 'basic', label: 'API token' }, { value: 'oauth', label: 'OAuth', requiresConfig: 'jiraOAuth' }] }`.
- `entryCta` (getter) → `{ href: '/auth/jira/oauth?mode=new', isConfigured: isJiraOAuthConfigured, makes: 'A new workspace for a Jira Cloud site. If you already have a Jira workspace, this opens that one instead.' }`.
- `connectionUnit` and `scopeType` (getters) → `'site'`.

### Imports from elsewhere

- `../interface.js`: `ProviderInterface`, the base class. Its no-argument constructor is called. Its `ui` getter and `supports()` derive capabilities from which methods are overridden, so implement only the methods listed here.
- `../registry.js`: `registerProvider(provider)`.
- `../models.js`:
  - `SOURCE_JIRA`, the provenance stamp
  - `STATE_ORDER`, an object of canonical type → sort number
  - `PRIORITY_LABELS`, indexed by 0–4
- `../state-map.js`: `getStateOrder(type)` → sort number, or nullish when unknown.
- `../../proxy-ref-resolver.js`: `RefResolutionError(message, { status })`, used for every refusal, always with status 422.
- `../../partial-write-error.js`: `PartialWriteError(message, { applied, failed, status, cause })`.
- `../../recommendation-facts.js`: `parentNextOf(children)` → the child to focus on, or a falsy value.
- `../../periodicals.js`: `extractPeriodicalGateId(markdown)`, truthy when the description carries the gate marker.
- `../../openrouter.js`: `SIBLING_CAP` and `COUSIN_CAP`, numeric list limits.
- `../../proxy-wire.js`:
  - `collectIssueAttachments({ description, formalAttachmentNodes })`, with nodes `{ id (string), title, url, contentType }`
  - `mergeAncestorAttachments(own, ancestors)`, with ancestors `{ identifier, title, description, attachments: nodes }`
- `../../utils/markdown-escapes.js`:
  - `ASCII_PUNCTUATION`, a regex-source string matching one ASCII punctuation character
  - `markdownEscapeRegex()`, a global regex matching a backslash plus one such character, with the character in capture group 1
- `./oauth.js`:
  - `isJiraOAuthConfigured`, passed by reference
  - `fetchJiraAccessibleResources(accessToken)` → `[{ cloudId, url, name }]`
- `./client.js`: `DEFAULT_SEARCH_CAP` (500), `DEFAULT_PROJECT_CAP` (500) and `createJiraClient(credential)`. The client makes all Jira requests, and its errors carry `status`. A real client throws 404 for a missing issue; test clients return null. Methods used:
  - `searchAllIssues(jql, { fields, cap })` and `listAllProjects()` → arrays with a `.truncated` property
  - `getProject(key)`, `getProjectStatuses(key)` → `[{ statuses: [{ id, name, statusCategory: { key } }] }]`
  - `getIssue(idOrKey)`, `listAllComments(id)`, `getAttachment(id)` → `{ id, filename, content }`
  - `listFields()` → `[{ id, name, schema: { custom } }]`, `listAllLabels()` → `string[]`, `getMyself()`
  - `listCreateIssueTypes(projectKey)` → `[{ id, name, subtask, hierarchyLevel }]`
  - `listCreateIssueTypeFields(projectKey, typeId)` → `[{ fieldId, name, required, hasDefaultValue }]`
  - `createIssue({ fields })` → `{ id, key }`, `updateIssue(id, { fields } or { update })`
  - `getTransitions(id)` → `{ transitions: [{ id, name, hasScreen, to: { id } }] }`, `doTransition(id, transitionId)`
  - `createComment(id, { body: adf })`

The area reads no environment variables, files or collections directly. It logs a `console.warn` for each degraded read and each partial write.

## Rules

### Credentials

- A scope object with truthy `ambiguousCallScope` throws `JiraProvider: this workspace has several Jira bindings and the active one could not be identified — refusing to guess which site to call`.
- An OAuth scope lacking `accessToken` or `cloudId` throws `JiraProvider: OAuth credential is missing accessToken/cloudId (cannot build a request-time client)`.
- A Basic scope lacking `apiToken` or `site` throws `JiraProvider: credential is missing apiToken/site (cannot build a request-time client)`. A missing `email` is not checked.
- An incomplete scope object never falls back to the configured client. With no scope and no client, throw `JiraProvider: client not configured (call configure({ client }) at boot)`.

### Status, priority and links

- The status category decides the type, and the name only refines it within that category. `new` is unstarted, or backlog for a backlog name. `indeterminate` is always started. `done` is completed, canceled or duplicate. A missing or unknown category is unstarted.
- Backlog names are `backlog`, `triage`, `icebox`. Canceled names are `cancelled`, `canceled`, `not planned`, `won't do`, `wont do`, `abandoned`.
- In `done`, a resolution named `duplicate` wins and gives duplicate. Otherwise a canceled name, or a resolution of `won't do`, `won't fix`, `cannot reproduce` or `incomplete`, gives canceled. Resolution is ignored in every other category.
- Status and resolution names match whole, never as substrings, after trimming, lowercasing and turning curly apostrophes into straight ones.
- `completedAt` is Jira's `resolutiondate` only when the type is completed. Canceled and duplicate issues have null.
- Priority goes by trimmed, case-insensitive name first: highest/blocker 1, high/critical 2, medium/major 3, low/minor/lowest/trivial 4. If the name is unknown, built-in ids 1, 2, 3, 4, 5 map to 1, 2, 3, 4, 4. Anything else is 0.
- An outward link goes in `relations` and an inward link in `inverseRelations`. Both take the outward verb, so "B blocks A" appears on A as an inverse `blocks` with `issue` B.
- Link types `Blocks`, `Duplicate` and `Relates` become `blocks`, `duplicate` and `related`. Others keep their outward phrase, then their name, then `related`. Only a link naming no other issue is dropped.
- `blockedBy` is the inverse relations of type `blocks`.

### Hierarchy

- A Jira project is the canonical team, with its key as the id (numeric id only if the key is missing). An epic is the canonical project. A Jira project never appears as a canonical project in lists or on issues.
- An issue type is an epic when `hierarchyLevel` is 1. The name `Epic` counts only when `hierarchyLevel` is absent.
- An epic in `fields.parent` sets `project` and leaves `parent` null. A non-epic parent sets `parent` and leaves `project` null, even when that parent has an epic.
- With no `fields.parent`, the legacy Epic Link field supplies `project`. That field is the one named `Epic Link` or with schema custom type `com.pyxis.greenhopper.jira:gh-epic-link`. Its value may be a string, a number or an object with a string `key`. Having no such field is normal.
- Bulk reads resolve Epic Link only from epics already in the batch. `fetchIssueFields` and `issueDetail` may make one extra issue read for it. Issues returned by create, update and label writes, and context `children`, do not resolve it.

### Dashboard read

- Run these searches one after another, never in parallel, in this order. `K` is the comma-separated list of double-quoted project keys. Each uses its tier's cap and requests `JIRA_ISSUE_FIELDS` plus the Epic Link field id if there is one.
  - in-progress: `project in (K) AND statusCategory = "In Progress" ORDER BY updated DESC, key ASC`
  - to-do: `project in (K) AND statusCategory = "To Do" ORDER BY updated DESC, key ASC`
  - done: `project in (K) AND statusCategory = "Done" ORDER BY updated DESC, key ASC`
  - epics: `project in (K) AND issuetype = Epic ORDER BY key ASC`
  - mine: `project in (K) AND assignee = currentUser() AND statusCategory != "Done" ORDER BY updated DESC, key ASC`
- With no project keys, run no search and return empty lists, `truncated: false` and empty tier lists.
- A `teamId` reads that single project instead of walking all projects.
- If the in-progress search throws, the whole read fails. If it hits its cap, throw `JiraInProgressCapExceededError`, unless `allowCut` is true, in which case keep the cut result and name the tier in `cappedTiers`.
- If any other search throws, return what the rest found and name the tier in `failedTiers`. A tier is never in both lists.
- `truncated` is true when any issue search was capped or failed. A capped project walk adds `projects` to the end of `cappedTiers` but does not set `truncated`.
- Merge results by issue id, first seen wins, keeping search order.
- Epics are left out of `issues` and returned as `projects`. An epic known only from some issue's `fields.parent` is also added to `projects`, with no extra request.
- `organizationName` is the site's hostname without `.atlassian.net`, or `Jira` when the site is missing or invalid.

### Other reads

- `states` flattens across issue types, removes duplicates by status id (never by name), and sets `position` to order of first appearance from 0. Statuses without an id are skipped.
- Children, siblings and cousins are searched with `parent = "<key>" ORDER BY key ASC`, `JIRA_ISSUE_FIELDS` and cap `JIRA_DETAIL_CHILD_CAP`.
- In `fetchIssueContext`, failure of the task read, its subtask search or its comments fails the call. Parent, epic, sibling and cousin reads degrade instead. All reads run one after another.
- Context `parent` is set only for a non-epic parent and comes from reading that parent. If the read fails, use the nested title and status and omit `description`. Omit `description` when empty too. `state` is null when no status is known.
- Context `project` is the epic as `{ name, description }`, with description null when empty. The epic is the task's own, or for a subtask its story's, by native parent or Epic Link. If a native epic's read fails, return only `{ name }` from the nested summary.
- When no epic is found, the story read fails, the Epic Link lookup fails, or the task is itself an epic, context `project` is `{ name: <Jira project name>, description: null }`. An epic task triggers no Epic Link lookup.
- Siblings are the other children of the task's story if it is a subtask, otherwise of its epic. Cousins exist only for a subtask whose story has an epic: that epic's other issues, excluding the story and the task.
- Siblings sort by `getStateOrder`, with unknown treated as 2. Cousins sort the same way, then by identifier compared as plain text in default locale order, not by the number in it, so `ENG-200` comes before `ENG-52`. Totals count everything read before slicing to `SIBLING_CAP` and `COUSIN_CAP`. The `...Cut` flags mean the search itself hit its cap.
- `parentChildCount` is the story's child count including the task, and null when there is no subtask parent or the search failed.
- Context attachments are the task's own, then those inherited from a successfully read non-epic parent. An epic contributes none.
- `issueWriteGuard` uses team id = project key, else project id, else `jira`; it is never null. It fetches comments only when the description carries the periodical gate marker, and then returns the last 20 of the full comment walk. Otherwise `nodes` is empty.
- `getCreateTaskUrl` ignores its project id on purpose: it is an epic id and could open an unrelated Jira project.

### Creating

- Every refusal below happens before the create request, and create metadata is read fresh each time, never cached.
- Missing `teamId`: `Jira needs a project to file the issue in`.
- A 404 when listing issue types: `Jira project ${projectKey} was not found`.
- Use the issue type named `Task`, else the first non-subtask type at hierarchy level 0 (a missing level counts as 0). If there is none: `Jira project ${projectKey} offers no standard issue type this integration can file`.
- `projectId` goes in `parent` as `{ id: "<epic id>" }` when the create screen lists `parent`. Otherwise it goes in the screen's `Epic Link` field as the epic's key, which needs one read of the epic (`Epic ${epicId} was not found` if missing).
- If the screen has neither epic field: `This project's create screen for this issue type offers no epic field, so the issue cannot be filed under an epic`. A null or empty `projectId` means no epic.
- Any other required field without a default is refused, listing field names joined by `, `: `Jira needs ${names} to file a ${typeName}, which this integration cannot set; file it in Jira instead`. Never report `summary`, `project`, `issuetype`, `description`, `reporter` or `parent`.
- A 400 from the create becomes a 422: `Jira refused the new issue: ${err.message}`. Other errors pass through.
- If the re-read fails or finds nothing, throw `PartialWriteError` with `applied: ['created']`, `failed: 're-read'` and message `Jira created ${key} but the confirmation re-read failed — do not retry the create, read the issue instead`.

### Updating

- All refusals happen before the first write, so a refused patch changes nothing.
- A truthy `projectId` is refused before any read: `Jira does not support moving an issue between projects through this integration yet`.
- `parentId` of exactly null is refused before any read: `Jira does not support promoting an issue to top-level through this integration yet`.
- `priority` is silently ignored, as are other unsupported fields. A null `title` is ignored. Any `description` other than undefined is written, and null clears it.
- A description write is refused when the currently stored description fails the round-trip check below, with this text: `Cannot overwrite this issue's description: it contains Jira content this integration cannot round-trip losslessly — an @-mention, emoji, smart link, table, attachment or panel; a list item holding more than one paragraph, or a nested list that starts with an empty item, has text after it, or sits beside another list of the same kind; a multi-paragraph quote, or a code block containing a blank line; text carrying two formatting marks at once; or a numbered list that does not start at 1. Edit the description in Jira instead`
- `stateId` matches real status ids exactly, never by category or name. If it equals the current status, make no transition calls. Otherwise use the first transition whose `to.id` equals it.
- No matching transition: `No available Jira transition moves this issue to status '${id}' from its current status`.
- A matching transition with `hasScreen`: `Jira transition '${name}' requires a screen (additional required fields) this integration cannot drive`.
- Title and description go in one request, then the transition. Re-read only if something was written.
- If the first write fails, rethrow the original error. If the transition fails after fields landed, throw `PartialWriteError` with `failed: 'stateId'`, the error's status, and message `Jira update partially applied: ${applied joined by /} landed, stateId failed — retrying is safe (both writes are idempotent)`.
- If the re-read throws, throw `PartialWriteError` with `failed: 're-read'`, the error's status, and message `Jira update landed (${applied joined by /}) but the confirmation re-read failed — retrying is safe`. `applied` uses `title`, `description`, `stateId`, in that order.
- Label writes send one request, `{ update: { labels: [{ add }..., { remove }...] } }`, containing only the difference from the current set. Send none when nothing changes, but still re-read.

### Rich text to Markdown

- A non-object document gives `''`. The final output is trimmed. Blocks are separated by one blank line. Unknown nodes render as their children, and unknown marks are ignored.
- In text outside code, always backslash-escape every one of `\ [ ] * _ ~` and the backtick, even where it could not form markup.
- In paragraphs, each line that would read as a heading (including a line of only 1–6 hashes), rule, quote or list item gets a backslash directly before its first non-space character. Numbered items are escaped as `1\.` instead.
- Marks render as `**strong**`, `_em_`, `~~strike~~` and `[text](href)`, applied in stored order with the first innermost. In hrefs, escape `\`, `(` and `)`.
- Code spans are never escaped. The fence is one backtick longer than the longest run inside. Pad with one space each side when the text starts or ends with a backtick, or starts and ends with a space and contains something other than spaces and newlines.
- A hard break is a single newline. Heading levels are clamped to 1–6, with missing or invalid as 1. Rules are `---`. Quotes prefix every line with `> `.
- Code blocks use three backticks plus the language, with an unescaped body minus trailing newlines. An empty body has no blank line between the fences.
- Bullets use `- `. Numbered lists always count from 1, whatever the stored order.
- Nested lists follow their item's text on the next line, indented by the marker's width (2 for `- `, 3 for `1. `, 4 for `10. `). Other content after a nested list is shown after a blank line at the same indent.
- Mentions show their text, else `@id`. Emoji show their text, else short name. Inline and block cards show their URL. None of these is escaped.

### Markdown to rich text

- The result is `{ type: 'doc', version: 1, content }`. It never throws, and unsupported Markdown becomes plain paragraphs. Empty or non-string input gives empty `content`.
- Trim the input, then split into blocks only on two or more consecutive newlines, before looking at fences. A whitespace-only line is not a break. A code block containing a blank line is therefore split, and its first part, an unclosed fence, is still code.
- A fence needs an opening line of three backticks (the trimmed remainder is `attrs.language`, omitted if empty) and either a body or an immediate closing line. A lone fence line is text. An empty code block has `content: []`.
- A heading is 1–6 hashes, whitespace and text. The whole block becomes the heading, with any newline kept inside its text. `attrs` is `{ level }`.
- A rule is a one-line block of three or more hyphens, optionally with surrounding spaces.
- A block is a quote only if every line starts with `>` followed by whitespace. It becomes one paragraph with hard breaks.
- A block is a list only if every line at every depth is a list item (`-`, `*` or `1.` style) and the top level forms exactly one list. Otherwise the whole block is a paragraph.
- Lines indented to at least an item's content column belong to that item and must themselves form lists. The column is the indent plus the marker plus the spaces after it, counting at most 5 of those spaces. A change of list kind among nested items starts a new list. Numbered lists carry no `attrs`, whatever number they start at.
- In paragraphs, each newline becomes a `hardBreak`. Empty inline content is one empty text node.
- A backslash escapes only ASCII punctuation and is otherwise kept, so `C:\Users` survives. Inside hrefs it escapes only `\`, `(` and `)`. Inside code it escapes nothing.
- Inline constructs do not nest: the inner text is literal after unescaping. The leftmost wins. An href ends at the first unescaped `)`. Empty link text is allowed; empty strong, em or strike stays literal.
- A code span closes at the next backtick run of exactly the same length, and one space is stripped from each side when both are present and the content is not all spaces and newlines. With no closing run, the whole opening run is literal.
- Strong is `**`, strike is `~~`, em is `_`. An unescaped delimiter character inside that does not begin the closing delimiter makes the opener literal. `_` has no word-boundary rule.
- `*text*` is also em, and reads back as `_text_`. It applies only when the content has no whitespace at either edge, the characters just outside are whitespace, punctuation, symbols or the string's edge (tested per UTF-16 code unit), and the content has no unescaped `*`, `[`, backtick, `_` or `~`. So `2*3*4` stays text.

### Round-trip check on the stored description

- The check passes only when converting the stored document to Markdown and back would reproduce it exactly, apart from the accepted losses below. It judges `content` only, not the wrapper's type. A missing description passes. Reads are never refused.
- Accepted losses:
  - an empty unmarked text run beside a marked one
  - `attrs` of `{}` or `{ order: 1 }` on a numbered list
  - a `localId` attribute on any node or mark
  - an empty top-level paragraph in the middle or at the end; a leading or sole one is refused
- Any other attribute the Markdown writer would not itself produce is refused, including an empty `attrs` object on anything but a numbered list.
- Refuse these even though a looser check might pass them:
  - more than one mark on a text run
  - adjacent unmarked runs, or adjacent code runs
  - a newline inside a paragraph's text run
  - a hard break in a heading
  - leading or trailing whitespace that would be trimmed from the document, a heading, a list item or a quote
  - a paragraph that would read back as a fence
- Also refuse a nested list whose first item is empty. It would round-trip, but the dashboard would display it as a heading. Newly typed text in this shape is still stored, and is then refused on the next edit.
- Prose that merely looks like Markdown is never refused, because it is escaped.

## Causes

- missing: the four scope-routing and refusal failures (OAuth shape, Basic shape, missing `cloudId`, ambiguous binding) all call `_clientFor`, which the definition never named, while also telling the engineer to implement only the listed methods.
- missing: the listed and created comment failure most likely comes from replacing `_clientFor` on a provider instance. The definition did not say that scoped methods get their client through it, so the replacement had no effect and the unconfigured client was used.
- unclear: the cousin order failure. "Then by identifier" could fairly be read as ordering by issue number, but identifiers are compared as text, which puts `ENG-200` before `ENG-52`.