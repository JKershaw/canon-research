## Surface

This module builds the deterministic model behind "The Ship's Biscuit", a newspaper-style edition covering a workspace's recent time window. It also renders that model as grounding text for an editor LLM. It is ESM and does no I/O: callers fetch all data and pass it in, and the same inputs always give the same output. The only ambient read is the clock, as the default for `now`.

### Constants

- `WINDOWS = ['day', 'week', 'month']`
- `DEFAULT_WINDOW = 'week'`
- `MAX_WINDOW = 'month'`
- `OVERSIZED_WINDOWS = ['quarter', 'year', 'all']`
- `WINDOW_DAYS = { day: 1, week: 7, month: 30 }`
- `DESKS = ['Front Page', 'The Wire', 'Deep Dive', 'The Column', 'Weather']`: suggested desks, a hint only.
- `RUN_SOURCE_KIND = 'run'`: a run slice's kind and its id prefix.
- `MAX_LANDED = 25`: cap on landed slices.
- `MAX_BACKGROUND = 35`: cap on background slices (60 in total, less the landed cap).

### Functions

**`resolveWindow(requested?) → 'day' | 'week' | 'month'`** clamps a requested window key to an allowed one.

**`windowRange(window, now = Date.now()) → { window, since: Date, now: Date, days }`** resolves the key and returns the concrete range. `now` is a Date or epoch ms, and `since` is `days` × 24 hours before it.

**`landedInWindow({ merges = [], issues = [], since, now } = {}) → Array`** joins merges to tracker completions, one item per issue.
- `merges`: `{ prUrl, issueIdentifier, mergedAt }`, where `mergedAt` is a string or Date.
- `issues`: `{ identifier, title, state: { type }, completedAt }`.
- `since`, `now`: Date or epoch ms.
- Returned items: `{ identifier, title: string|null, prs: [{ url, mergedAt: ISO string }], merged: boolean, finished: boolean, completedAt: ISO string|null, time: epoch ms }`. `time` is the item's latest in-window timestamp.

**`buildEditionModel(input = {}) → model`** builds the edition model. Input fields, all optional:
- `window`
- `now` (default `Date.now()`)
- `workspaceName` (`''`)
- `merges` (`[]`) and `issues` (`[]`), as above.
- `sourcesUnread` (`[]`): names of sources that could not be read, e.g. `['tracker']`.
- `runs` (`[]`): `{ runId, seedIssue, tasksTouched, dispatchedAt, completedAt, telemetry: { runtime }, loops: [{ issueIdentifier, issueTitle, promptName, stage, agentSummary, …step-state fields }] }`.
- `agentStatusItems` (`[]`): `{ id, taskIdentifier, action, status, summary, timestamp }`.
- `llmStats` (`null`): `{ totalCalls, pricedUsd, unpricedCalls, totalTokens, byFeature: [] }`.
- `roadmapReport` (`null`): the newest saved report whatever its age, `{ id, generatedAt, northStar, narrative: { digest, technical, product }, orientation: [{ identifier, bearing, reason, archived }] }`.

Returned model:
- `window`, `windowDays`
- `since`, `generatedAt`: ISO strings for the range start and `now`.
- `workspaceName`
- `isQuiet`: boolean
- `counts`: `{ landed, runs, status, roadmap, total }`
- `landedOmitted`: number of landed items dropped by the cap.
- `sourcesUnread`: string array
- `sources`: slices, as below.
- `weather`: `{ totalCalls, pricedUsd, unpricedCalls, totalTokens, byFeature }` or `null`.

Every slice is `{ id, kind, desk, headline, timestamp, weight, snapshot }`:

| kind | id | desk | weight | timestamp |
|---|---|---|---|---|
| `landed` | `landed:<identifier>` | `Front Page` | 5 | the item's `time`, as ISO |
| `run` | `run:<runId>` | `The Wire` | 3 | `completedAt`, else `dispatchedAt`, else null |
| `status` | `status:<id>` | `Deep Dive` | 2 | the entry's `timestamp`, else null |
| `roadmap` | `roadmap:<id>` | `Deep Dive` | 2 | `generatedAt` |

Snapshots:
- landed: `{ identifier, title, prs: [{ url, mergedAt }], merged, finished, completedAt }`
- run: `{ runId, seedIssue, seedTitle, tasksTouched, outcome, dispatchedAt, completedAt, runtime, beats: [{ issue, title, phase, state, summary }] }`. `runtime` comes from `telemetry.runtime`, `phase` is `promptName`, else `stage`, and `state` is the loop's step state.
- status: `{ statusId, taskIdentifier, action, status, summary, timestamp }`
- roadmap: `{ reportId, generatedAt, northStar, digest, technical, product, orientation: [{ identifier, bearing, reason }] }`

Missing scalar values in snapshots are `null`; missing clamped prose (summaries and all roadmap text) is `''`; missing `tasksTouched` is `[]`.

**`formatEditionContext(model) → string`** renders the model as newline-joined text for the editor LLM. The model may be partial (see Rendered text).

### Imports from the project

- `./utils/time.js`: `toEpochMs(value)` converts a timestamp (string, Date or number) to epoch ms, or `null` when missing or junk. Used for every timestamp comparison.
- `./cost-format.js`: `sumWords({ usd, priced, unpriced }, { fine: true })` returns the worded cost for the by-the-numbers line. `priced` is total calls minus unpriced calls.
- `./step-state.js`: `stepStateOfLoop(loop)` returns an object whose `.state` is a string. The values that matter here are `failed`, `waiting`, `done`, `working` and `parked`. Used for run outcomes and beat states.

## Rules

### Windows

- Window keys are trimmed and matched case-insensitively. An oversized key gives `month`; anything else unrecognised, including non-strings, gives `week`.
- Both ends of the window are inclusive everywhere.

### Text clamping

- Clamped text is trimmed, then cut at the limit with no ellipsis. A non-string becomes `''`.
- The limit is 200 characters for headlines, `workspaceName`, `northStar` and a bearing's `bearing`; 100 for a bearing's `identifier`; and 2000 for summaries, `digest`, `technical`, `product` and a bearing's `reason`.

### Landed work

- `landedInWindow` returns `[]` if `since` or `now` cannot be parsed.
- An issue counts as finished only when `state.type` is literally `'completed'` and `completedAt` is in the window. Do not use a broader "is completed" helper, because those admit canceled and duplicate states.
- Merges outside the window are ignored, so an issue finished now but merged earlier appears as finished with no PRs and `merged: false`.
- Merges or issues without a non-empty string identifier are skipped. Missing or junk timestamps are excluded, never coerced.
- A merge whose issue is not in `issues` is still listed, with `title: null`. Titles are trimmed, and a blank title is `null`.
- If an issue identifier appears twice in `issues`, the first wins.
- PRs are deduplicated per issue by URL, keeping the first one seen. A repeat still counts towards the item's `time`. A merge without a string URL is kept with `url: ''`.
- PRs sort newest first, then by URL ascending. Items sort by `time` newest first, then by identifier ascending.
- The landed headline is `<title, or identifier if none> — <outcome>`. The outcome is `finished, and its PR merged` when both apply, `finished` when only finished, and `its PR merged` when only merged.

### Runs

- A run without a `runId` is skipped. A run is included if either `dispatchedAt` or `completedAt` is in the window.
- The run outcome comes from its loops' step states, first match wins:
  1. any `failed`: `ran into trouble`
  2. any `waiting`: `is waiting on a human`
  3. at least one loop and all `done`: `completed cleanly`
  4. any `done`: `made progress`
  5. any `working` or `parked`: `is still running`
  6. otherwise: `was dispatched`
- The seed issue is `seedIssue`, else the first loop's issue identifier. The seed title is the `issueTitle` of the first loop on that issue.
- The run headline is `<seed> — <seedTitle> <outcome>`, or `<seed> <outcome>` without a title, or `An autopilot run <outcome>` without a seed.
- Beats cover the first 12 loops only, including those with no summary.

### Status entries and the roadmap report

- Status entries with no `id`, outside the window, or with a blank summary are skipped.
- The status headline is `<task>: <action> (<status>)`, omitting the task or status part when missing. A missing action becomes `update`.
- The roadmap report is included only if it has an `id` and its `generatedAt` is in the window. Otherwise one old report would stop every edition from being quiet.
- Bearings with `archived: true` are dropped first, then the first 12 are kept.
- The roadmap headline is `The roadmap, measured against "<northStar>"`, or `The roadmap, re-read` without a north star.

### Assembling the model

- All landed slices come first in `sources`, then all background slices (runs, statuses and roadmap together), whatever their timestamps. Each group is sorted newest first, then by id ascending, before its own cap applies.
- Sorting uses the slice's own `timestamp`. A missing or junk one sorts as epoch 0, after every dated slice in its group. For example, a run with a junk `completedAt` and an in-window `dispatchedAt` is included, keeps the junk value as its `timestamp`, and sorts last.
- Spare room in one group is never given to the other.
- `weight` does not affect order.
- `counts` are taken after capping. Only landed omissions are reported.
- `sourcesUnread` keeps unique non-empty strings in their original order.
- `isQuiet` is true only when there are no slices and nothing is unread. Weather never affects it.
- `weather` is `null` unless `totalCalls` is above 0. Its missing numbers become 0, and `byFeature` keeps the first 8 entries (`[]` if not an array).
- Non-array list inputs are treated as empty.

### Rendered text

- A missing or non-object model returns `No workspace activity available.`
- A partial model must render without error. A missing or non-array `sourcesUnread` means nothing is unread. A missing `landedOmitted`, `weather` or `counts.roadmap` counts as none, and a missing list in a snapshot counts as empty.
- The text opens with these lines. The first is omitted when there is no workspace name, and `, <n> roadmap report(s)` is omitted when that count is 0.
  - `Workspace: <name>`
  - `Window: the last <windowDays> day(s) (<window>), <since> → <generatedAt>.`
  - `Activity: <n> landed item(s) (work merged or finished in the window), <n> autopilot run(s), <n> status update(s) with prose, <n> roadmap report(s).`
- Each of these is preceded by one blank line: the warning, the quiet message, the `Source slices` line, each group heading, each slice, the omitted-items line and the by-the-numbers line.
- If `sourcesUnread` includes `tracker`, this comes next. Other unread sources produce no text.
  - `WARNING: the issue tracker could not be read for this window, so landed work may be missing. Do not say nothing landed, and do not call this a slow news day. Say plainly that landed work could not be read.`
- If the model is quiet, the text ends with the following line, and weather is not shown even if present:
  - `There is NO activity in this window: no landed work and no runs. This is a genuinely slow news day.`
- Otherwise this line follows, even when there are no slices:
  - `Source slices (reference these by their exact id in your index sourceRefs):`
- A heading precedes each group that has slices:
  - `LANDED IN THIS WINDOW (work merged or finished; lead with these):`
  - `BACKGROUND (runs; context only, never the lead while landed work exists):`
- Every slice starts with these two lines. There are two spaces before the bracket, and all lines after the first are indented two spaces. A missing timestamp prints `undated`.
  - `- id: <id>  [<kind>, suggested desk: <desk>, <timestamp>]`
  - `  headline seed: <headline>`
- Landed slices then print, in order:
  - `  title: <title>`, if there is one
  - `  finished in the tracker: <completedAt>`, or `  not finished in the tracker within this window`
  - `  PR merged: <url> (<mergedAt>)` for each PR
- Run slices then print:
  - `  tasks touched: <comma-and-space-separated list>`, if any
  - `  outcome: <outcome>`
  - `  • <issue> [<phase>] <summary>` for each beat with a summary, leaving out the bracketed part when there is no phase
- Status slices then print `  detail: <summary>`.
- Roadmap slices then print the following, omitting empty parts. The `technical` and `product` prose is kept in the snapshot but not printed.
  - `  north star: <northStar>`
  - `  roadmap digest: <digest>`
  - `  • <identifier> — <bearing>: <reason>` for each bearing
- After the slices, if `landedOmitted` is above 0:
  - `<n> more landed item(s) in this window are not listed (the list is capped). Do not treat the list above as the complete set of landed work.`
- Last, if there is weather, with the cost worded by `sumWords`:
  - `By the numbers: <totalCalls> AI call(s), <cost>, <totalTokens> token(s).`

## Causes

- missing: The null call cost failure most likely comes from rendering a model that has no `sourcesUnread`. The definition listed that field as always present and never said the renderer must accept a partial model. This is inferred from the error message, since the rebuilt code was not shown.
- missing: The unparseable timestamp failure arises because the definition said slices sort newest first but not where a slice with a missing or junk `timestamp` goes. It now says such a slice sorts as epoch 0, after every dated slice in its group.