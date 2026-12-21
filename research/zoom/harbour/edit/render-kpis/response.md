## Surface

This module renders the public `/kpis` page ("Harbour in numbers") as a full HTML document. It works only from the public view of the stats, never from a raw stats object. The page is unauthenticated, noindex and deliberately not linked from navigation.

### Export

`renderKpisPage(view, { deployInfo } = {})` returns the HTML document as a string. It is synchronous, and it is the only export.

`view` is the output of `toPublicKpis()` in `lib/kpi-stats.js`. A "count leaf" below is either a number or a hidden object `{ hidden: 'below-floor' | 'withheld' }`. Fields read:

- `generatedAt`: timestamp.
- `outcomes`: `{ rate, done, failed, aborted, resolved, total, windowDays }`. All are plain numbers; `rate` is a 0–1 fraction or `null`.
- `cost`: `null`, or `{ perTaskUsd, tasks, shares }`. `shares` holds 0–1 fractions (or non-numbers when absent) under `attributableLineageShare`, `captureRateShare`, `pricedLineageShare`, `closeOutLineageShare`, `evidenceLinkedShare`, `opencodeSummedShare`, `unknownHarnessShare`.
- `doneTotal`: `null`, or `{ since, through, total }`. The first two are day keys and `total` is a number.
- `totals`: `{ workspaces, workspacesBasis, agentActions, dispatches, autopilotRuns }`. `workspacesBasis` is text; the rest are count leaves.
- `milestoneFunnel.steps`: object keyed `login`, `connected`, `firstGo`, `prOpened`, `mergeClicked`. Each is `{ state, count, coverage }`, where `count` is a count leaf and `coverage` is text used when `state` is `'no-signal'`. A step may be missing.
- `milestoneFunnel.mode`: absent, or `{ total, byRung: [{ rung, entries, notReady }] }`. `total`, `entries` and `notReady` are count leaves.

`deployInfo` is optional and passed straight to the frame (see `lib/deploy-info.js`).

### Imports from the project

- `./utils/html.js`: `escapeHtml(text)`.
- `./components/frame.js`: `renderPublicFrame({ title, subtitle, deployInfo, stylesheets, bodyClass, followSystemTheme, headExtra, embeddedData: { globalVar, value }, scripts, content })` returns the document. It supplies the h1 and tab title from `title`.
- `./components/card.js`: `renderCard({ className, attrs, body })`. `attrs` is a raw attribute string and `body` is HTML.
- `./components/section.js`: `renderSection({ boxed, className, attrs, titleTag, titleClass, title, body })`. `title` and `body` are HTML, and `attrs` lands on the section wrapper.
- `./render.js`: `formatDayKey(dayKey)` for display dates, and `formatRelativeTime(timestamp)`.
- `./kpi-stats.js`: `PUBLIC_COUNT_FLOOR`, the small-count floor, interpolated into text.
- `./cost-format.js`: `formatUsd(value)`, which returns text, or null/undefined when there is no value.

### Reads and writes outside itself

None directly. The page it returns loads `/style.css`, `/kpis.css`, `/chart.umd.min.js`, `/chart-helpers.js` and `/kpis.js`, embeds the view as the global `__KPI_DATA__`, and links to `/privacy`. The browser script `/kpis.js` depends on the ids, `data-` attributes and classes listed below.

## Rules

### Markup form

The exact text of the markup matters, not only its meaning.

- Attributes are double-quoted and separated by one space. `hidden` is written bare, with no value.
- Attributes on an element come in this order, skipping any it does not have: `class`, `href`, `hidden`, `data-testid`, `data-hidden`, then any other `data-` attribute. For example, a hidden funnel row has `class`, `data-testid`, `data-hidden`, `data-milestone-step`, and the running-total caption has `class`, `hidden`, `data-testid`.
- Three exceptions: a mode value span puts `data-field` first, a canvas has `id` then `data-empty-class`, and the chart box wrapper that carries an id has `data-testid` then `id`.
- An element's text starts right after its opening tag and ends right before its closing tag, with no padding or line breaks.
- Elements carry no classes or attributes beyond those listed here.

### Frame

- Title is `Harbour in numbers`. Subtitle is `Harbour hands tickets to AI agents. Here is how much of that work lands, what the agents do, and how new people get from signing up to a merged pull request.`
- Body class is `is-landing kpis-page`, `followSystemTheme` is true, and the head extra is `<meta name="robots" content="noindex">`.
- Stylesheets in order: `/style.css`, `/kpis.css`. Scripts in order: `/chart.umd.min.js`, `/chart-helpers.js`, `/kpis.js`.
- `__KPI_DATA__` is the whole view, unchanged.
- The content is one `div.kpis-content` whose `data-hidden-text` attribute is the escaped JSON of the hidden-text map: `below-floor` → `fewer than {PUBLIC_COUNT_FLOOR}`, `withheld` → `not shown`.
- Content order: generated line, outcome section, activity section, people section, privacy line.
- The generated line is `p.kpi-subtitle` with `data-testid="kpis-generated"` and `data-timestamp` set to `generatedAt`. It reads `collected {relative time}`.
- The privacy line is `p.kpi-privacy` with `data-testid="kpis-privacy"`: `Counts below {floor} show as “fewer than {floor}”. This page shows totals and counts only, and never shows names, workspace keys or content. See the privacy policy.` The quotes are curly, and "privacy policy" links to `/privacy`.
- Each of the three sections is `section.kpi-section` with an `h2.kpi-section-title`. Test ids and headings: `kpis-section-outcome` "Does the work land?", `kpis-section-activity` "What the agents do", `kpis-section-people` "How people get started".

### Numbers and hidden counts

- Counts use en-US thousands separators; a missing number shows as 0.
- A hidden leaf shows its text from the hidden-text map. The element holding it carries the hidden attributes, side by side in this order: `data-testid="kpis-hidden"` and `data-hidden="{reason}"`. Visible counts carry neither.

### Outcome section

Order: headline card, cost card, then chart boxes `outcome-trend`, `outcome-weekly`, `done-daily`.

**Headline card**

- Class `kpi-headline`, `data-testid="kpis-headline"`.
- The value has class `kpi-headline-value`. With a rate, it is a link to `#kpi-outcome-evidence` showing the rate as a whole percent. With `rate` null, it is a plain span showing `—` and no link. A rate of 0 is a linked `0%`.
- Then three spans, in order:
  - `kpi-headline-label`: `of dispatched work landed · {windowDays}d`
  - `kpi-headline-slices`: `done {n} · failed {n} · aborted {n}`
  - `kpi-headline-coverage`: `{resolved} of {total} dispatches resolved · {windowDays}d`

**Cost card**

- Class `kpi-headline kpi-cost`, `data-testid="kpis-cost"`.
- The value is a `kpi-headline-value` span with `data-testid="kpis-cost-value"`, showing the formatted `perTaskUsd`. It is `—` when there is no cost, never $0.
- Then three spans, in order:
  - `kpi-headline-label`: `Cost per finished task`
  - `kpi-headline-slices`: `API-equivalent · last {windowDays} days`
  - `kpi-headline-coverage`: `A task counts as finished when its agent marked it done.`
- No other figure sits beside the average. The qualifiers go in a closed fold at the end of the card, which is omitted entirely when `cost` is null.
- The fold is `details.kpi-numbers` with `data-testid="kpis-cost-numbers"` and summary `Show the numbers`. Its first paragraph is `Averaged over {tasks} finished tasks.` Two groups follow, each a heading paragraph and a `ul.kpi-cost-shares`. All paragraphs have class `kpi-numbers-note`.
- Each share is an `li` with `data-share="{key}"` reading `{label}: {share}`. Groups, order and labels:
  - `Coverage, of all runs`
    - `attributableLineageShare`: `runs tied to a task`
    - `captureRateShare`: `runs that reported usage`
    - `pricedLineageShare`: `priced, of runs that reported usage`
  - `Bias, of finished tasks`
    - `closeOutLineageShare`: `had a close-out run`
    - `evidenceLinkedShare`: `linked to evidence`
    - `opencodeSummedShare`: `on the summing runner, known runner only`
    - `unknownHarnessShare`: `with an unknown runner`
- Shares are whole percents. A non-number is `—`, exact zero is `0%`, and a non-zero share that rounds to zero is `<1%`.

### Chart boxes

- Each box is a boxed section with class `kpi-chart-box`, `data-testid="kpis-chart-{name}"`, an `h3` title and an empty title class. The title is a span with the title text, followed by `span.kpi-chart-caption` only if there is a caption.
- The default body is `div.kpi-chart-canvas` containing a canvas with `id="chart-{name}"` and `data-empty-class="kpi-chart-empty"`. Text rows come next, then the notes fold.
- Text rows sit outside the canvas wrapper, because the script replaces an empty canvas and the rows must survive.
- The id `kpi-outcome-evidence` goes on the `outcome-trend` section wrapper, never on the canvas, for the same reason.
- The notes fold is `details.kpi-numbers`, closed (no `open` attribute), with `data-testid="kpis-numbers-{name}"` and summary `Show the numbers`. The summary is a plain `summary` with no attributes. After it come one `p.kpi-numbers-note` per note, then an empty `div.kpi-numbers-wrap` with `data-testid="kpis-numbers-table-{name}"` for the script to fill. Boxes without notes have no fold.
- The notes fold is one unbroken run of markup: no spaces or line breaks between the `details` tag, the summary, the paragraphs, the empty `div` and the closing `details` tag, and nothing inside the empty `div`.

Boxes, as title / caption / notes (one paragraph each):

- `outcome-trend`: `work landed · weekly` / `share of resolved work that landed, by start week`
  - `Landed rate is done ÷ (done + failed + aborted) for work that started in each rolling 7-day week. The headline counts by start the same way.`
  - `A week with nothing resolved has no rate, so the line has a gap. Skipped tasks are left out.`
- `outcome-weekly`: `work resolved · weekly` / `done, failed and aborted, by start week`
  - `Each task counts once, in the week it started, with the outcome its last marker gave it. Done is resolved minus failed minus aborted.`
  - `Tasks still running are not shown. The four weeks are rolling 7-day spans, so they add up to less than the 30-day headline.`
- `done-daily`: `tasks finished · daily` / `tasks marked done each day, last 30 days`
  - `A task counts on the day the agent marked it [done], not on a verified merge, and not on the day it started, so this differs from the headline.`
  - `A done task with no marker time has no day and is not counted. Skipped tasks are not counted. The last day is today, so far.`
- `proxy-phases`: `proxy calls` / `per day by phase, with a 7-day average`
  - `Calls to the Harbour proxy per day, split by the phase of the agent loop. The line is the mean of the daily total over the 7 days up to each day.`
  - `The line starts on the seventh day and leaves out today, which is only part of a day.`
- `dispatch-kinds`: `dispatch kinds · 30d` / no caption / no notes.
- `milestone-funnel`: `from sign-up to merge · 30d` / `people who signed up in the last 30 days, and how many have reached each step so far` / no notes.

**`done-daily` body**

- This box has no server-rendered canvas or canvas wrapper. In their place, in order:
  1. If `doneTotal` exists, `p.kpi-done-since` with `data-testid="kpis-done-since"`: `Tasks finished since {since}: {total}`.
  2. An empty `div` with `data-testid="kpis-toggle-done-daily"`, always present.
  3. If `doneTotal` exists, a `p.kpi-numbers-note` with the `hidden` attribute, then `data-testid="kpis-total-caption"`: `Running total of tasks finished across every workspace, through {through}; the axis starts at {since}. Approximate: a task whose last run was dispatched more than 7 days before it finished can be missed.`
  4. A `p.kpi-chart-empty` with the `hidden` attribute, then `data-testid="kpis-total-empty"`, always present: `○ no running total yet`.
- The notes fold follows these, as in any other box with notes. The since line is the only paragraph outside the fold that is visible at first; the other two carry `hidden`.
- `since` and `through` are displayed through `formatDayKey`.
- The 7 in the caption is written in this module, not imported. It must equal `ROLLUP_LOOKBACK_DAYS` in `lib/kpi-daily-rollup.js`. Do not add that dependency.

### Activity section

- Four stat cards inside `div.kpi-cards`, then boxes `proxy-phases` and `dispatch-kinds`.
- Each card has class `kpi-card` and `data-testid="kpis-card-{name}"`. It contains spans in this order: `kpi-card-value`, `kpi-card-label`, `kpi-card-basis` (only if there is basis text), `kpi-card-spark` (only if there is a spark label).
- The spark span is empty, with `data-testid="kpis-spark-{name}"` and the spark label in `data-label`.
- Cards in order, as name / label / value / basis / spark label:
  - `workspaces` / `workspaces` / `totals.workspaces` / `totals.workspacesBasis` / none
  - `agent-actions` / `agent actions · 30d` / `totals.agentActions` / `line: proxy calls per day` / `proxy calls per day`
  - `dispatches` / `prompts dispatched · 30d` / `totals.dispatches` / none / `prompts dispatched per day`
  - `autopilot-runs` / `autopilot runs · 30d` / `totals.autopilotRuns` / none / `autopilot runs per day`

### People section

- Order: the `milestone-funnel` box, then the mode block.
- The funnel box has a text row only for steps the chart cannot draw. Rows follow this order, with these labels: `login` "signed up", `connected` "connected", `firstGo` "first go", `prOpened` "pr opened", `mergeClicked` "merge clicked".
- Each row is `p.kpi-chart-empty` with `data-milestone-step="{key}"` as its last attribute. A `no-signal` step reads `{label}: no signal, {coverage}` and takes precedence over a hidden count. A hidden count reads `{label}: {hidden text}` and carries the hidden attributes between the class and `data-milestone-step`.
- A step with a numeric count, including zero, gets no row. A missing step also gets no row.
- The mode block is omitted when `mode` is absent. Otherwise it is `div.kpi-mode` with `data-testid="kpis-mode"`, containing:
  - `p.kpi-mode-total`: `task entries in the window: {total}`
  - `ul.kpi-mode-rungs`, with one `li` per rung in the given order, carrying `data-mode-rung="{rung}"`: `{rung}: {entries} entries · {notReady} not ready`
- Each mode value is in its own span with `data-field` set to `total`, `entries` or `notReady`. Hidden values add the hidden attributes to that span, after `data-field`.

## Causes

- missing: the below-floor step row failed because the definition named the row's attributes but never said their order mattered or what it was.
- missing: the "Show the numbers" disclosure on `outcome-trend` most likely failed on exact markup, since the definition gave the fold's parts but not its attribute order or that nothing separates its elements. The failure output does not show the rebuilt markup, so this is inferred.
- missing: the `done-daily` paragraph failure most likely comes from the unstated position of the bare `hidden` attribute before `data-testid`, or from the same unstated fold markup, either of which could make a hidden or folded paragraph count as a visible one. This is also inferred, for the same reason.