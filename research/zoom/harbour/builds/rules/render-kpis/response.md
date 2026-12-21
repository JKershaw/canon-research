```js
// Renders the public /kpis page ("Harbour in numbers").
//
// Works only from the output of toPublicKpis() in kpi-stats.js, never from a raw
// stats object: the page is unauthenticated, and the whole view is embedded in it.
// The ids, data- attributes and classes here are a contract with /kpis.js.

import { escapeHtml } from './utils/html.js';
import { renderPublicFrame } from './components/frame.js';
import { renderCard } from './components/card.js';
import { renderSection } from './components/section.js';
import { formatDayKey, formatRelativeTime } from './render.js';
import { PUBLIC_COUNT_FLOOR } from './kpi-stats.js';
import { formatUsd } from './cost-format.js';

const TITLE = 'Harbour in numbers';
const SUBTITLE =
  'Harbour hands tickets to AI agents. Here is how much of that work lands, what the agents do, and how new people get from signing up to a merged pull request.';

const NO_VALUE = '—';
const EVIDENCE_ID = 'kpi-outcome-evidence';

// Also sent to the browser script, so both sides word a hidden count the same way.
const HIDDEN_TEXT = {
  'below-floor': `fewer than ${PUBLIC_COUNT_FLOOR}`,
  withheld: 'not shown',
};

// Must equal ROLLUP_LOOKBACK_DAYS in kpi-daily-rollup.js. Written out rather than
// imported to keep that dependency out; tests/unit/render-kpis.test.js checks it.
const DONE_TOTAL_LOOKBACK_DAYS = 7;

const CHARTS = {
  'outcome-trend': {
    title: 'work landed · weekly',
    caption: 'share of resolved work that landed, by start week',
    notes: [
      'Landed rate is done ÷ (done + failed + aborted) for work that started in each rolling 7-day week. The headline counts by start the same way.',
      'A week with nothing resolved has no rate, so the line has a gap. Skipped tasks are left out.',
    ],
  },
  'outcome-weekly': {
    title: 'work resolved · weekly',
    caption: 'done, failed and aborted, by start week',
    notes: [
      'Each task counts once, in the week it started, with the outcome its last marker gave it. Done is resolved minus failed minus aborted.',
      'Tasks still running are not shown. The four weeks are rolling 7-day spans, so they add up to less than the 30-day headline.',
    ],
  },
  'done-daily': {
    title: 'tasks finished · daily',
    caption: 'tasks marked done each day, last 30 days',
    notes: [
      'A task counts on the day the agent marked it [done], not on a verified merge, and not on the day it started, so this differs from the headline.',
      'A done task with no marker time has no day and is not counted. Skipped tasks are not counted. The last day is today, so far.',
    ],
  },
  'proxy-phases': {
    title: 'proxy calls',
    caption: 'per day by phase, with a 7-day average',
    notes: [
      'Calls to the Harbour proxy per day, split by the phase of the agent loop. The line is the mean of the daily total over the 7 days up to each day.',
      'The line starts on the seventh day and leaves out today, which is only part of a day.',
    ],
  },
  'dispatch-kinds': {
    title: 'dispatch kinds · 30d',
  },
  'milestone-funnel': {
    title: 'from sign-up to merge · 30d',
    caption: 'people who signed up in the last 30 days, and how many have reached each step so far',
  },
};

const COST_SHARE_GROUPS = [
  {
    heading: 'Coverage, of all runs',
    shares: [
      ['attributableLineageShare', 'runs tied to a task'],
      ['captureRateShare', 'runs that reported usage'],
      ['pricedLineageShare', 'priced, of runs that reported usage'],
    ],
  },
  {
    heading: 'Bias, of finished tasks',
    shares: [
      ['closeOutLineageShare', 'had a close-out run'],
      ['evidenceLinkedShare', 'linked to evidence'],
      ['opencodeSummedShare', 'on the summing runner, known runner only'],
      ['unknownHarnessShare', 'with an unknown runner'],
    ],
  },
];

const MILESTONE_STEPS = [
  ['login', 'signed up'],
  ['connected', 'connected'],
  ['firstGo', 'first go'],
  ['prOpened', 'pr opened'],
  ['mergeClicked', 'merge clicked'],
];

// --- Values ---

function formatCount(value) {
  return Number.isFinite(value) ? value.toLocaleString('en-US') : '0';
}

function formatShare(value) {
  if (!Number.isFinite(value)) return NO_VALUE;
  const percent = Math.round(value * 100);
  return percent === 0 && value !== 0 ? '<1%' : `${percent}%`;
}

function isHidden(leaf) {
  return typeof leaf === 'object' && leaf !== null && 'hidden' in leaf;
}

/** Display text of a count leaf, escaped. An unknown reason still reads as hidden. */
function leafText(leaf) {
  if (!isHidden(leaf)) return formatCount(leaf);
  return escapeHtml(HIDDEN_TEXT[leaf.hidden] ?? HIDDEN_TEXT.withheld);
}

/** Attributes for the element holding a count leaf, with a leading space, or ''. */
function hiddenAttrs(leaf) {
  if (!isHidden(leaf)) return '';
  return ` data-testid="kpis-hidden" data-hidden="${escapeHtml(String(leaf.hidden))}"`;
}

// --- Shared pieces ---

function joinHtml(parts) {
  return parts.filter(Boolean).join('\n');
}

function renderNote(text) {
  return `<p class="kpi-numbers-note">${escapeHtml(text)}</p>`;
}

function renderNumbersFold(testId, body) {
  return `<details class="kpi-numbers" data-testid="${testId}">
<summary>Show the numbers</summary>
${body}
</details>`;
}

function renderPageSection(name, heading, parts) {
  return `<section class="kpi-section" data-testid="kpis-section-${name}">
<h2 class="kpi-section-title">${escapeHtml(heading)}</h2>
${joinHtml(parts)}
</section>`;
}

/**
 * One chart box. `rows` is HTML placed outside the canvas wrapper, because the
 * script replaces an empty canvas and the rows must survive. `body` replaces the
 * default canvas. `id` goes on the section wrapper for the same reason as `rows`.
 */
function renderChartBox(name, { id, rows = '', body } = {}) {
  const { title, caption, notes = [] } = CHARTS[name];

  const titleHtml = [
    `<span>${escapeHtml(title)}</span>`,
    caption && `<span class="kpi-chart-caption">${escapeHtml(caption)}</span>`,
  ]
    .filter(Boolean)
    .join(' ');

  const canvas = `<div class="kpi-chart-canvas"><canvas id="chart-${name}" data-empty-class="kpi-chart-empty" role="img" aria-label="${escapeHtml(title)}"></canvas></div>`;

  const fold =
    notes.length > 0 &&
    renderNumbersFold(
      `kpis-numbers-${name}`,
      joinHtml([
        ...notes.map(renderNote),
        `<div class="kpi-numbers-wrap" data-testid="kpis-numbers-table-${name}"></div>`,
      ]),
    );

  return renderSection({
    boxed: true,
    className: 'kpi-chart-box',
    attrs: `${id ? `id="${id}" ` : ''}data-testid="kpis-chart-${name}"`,
    titleTag: 'h3',
    titleClass: '',
    title: titleHtml,
    body: joinHtml([body ?? canvas, rows, fold]),
  });
}

// --- Outcome section ---

function renderHeadlineCard(outcomes) {
  const { rate, done, failed, aborted, resolved, total, windowDays } = outcomes;
  const days = formatCount(windowDays);

  const value = Number.isFinite(rate)
    ? `<a class="kpi-headline-value" href="#${EVIDENCE_ID}">${Math.round(rate * 100)}%</a>`
    : `<span class="kpi-headline-value">${NO_VALUE}</span>`;

  return renderCard({
    className: 'kpi-headline',
    attrs: 'data-testid="kpis-headline"',
    body: joinHtml([
      value,
      `<span class="kpi-headline-label">of dispatched work landed · ${days}d</span>`,
      `<span class="kpi-headline-slices">done ${formatCount(done)} · failed ${formatCount(failed)} · aborted ${formatCount(aborted)}</span>`,
      `<span class="kpi-headline-coverage">${formatCount(resolved)} of ${formatCount(total)} dispatches resolved · ${days}d</span>`,
    ]),
  });
}

function renderCostShareGroup({ heading, shares }, values) {
  const items = shares.map(
    ([key, label]) =>
      `<li data-share="${key}">${escapeHtml(`${label}: ${formatShare(values?.[key])}`)}</li>`,
  );
  return `${renderNote(heading)}
<ul class="kpi-cost-shares">
${joinHtml(items)}
</ul>`;
}

function renderCostCard(cost, windowDays) {
  const value = (cost && formatUsd(cost.perTaskUsd)) ?? NO_VALUE;

  // The average stands alone on the card; everything qualifying it is in the fold.
  const fold =
    cost &&
    renderNumbersFold(
      'kpis-cost-numbers',
      joinHtml([
        renderNote(`Averaged over ${formatCount(cost.tasks)} finished tasks.`),
        ...COST_SHARE_GROUPS.map((group) => renderCostShareGroup(group, cost.shares)),
      ]),
    );

  return renderCard({
    className: 'kpi-headline kpi-cost',
    attrs: 'data-testid="kpis-cost"',
    body: joinHtml([
      `<span class="kpi-headline-value" data-testid="kpis-cost-value">${escapeHtml(value)}</span>`,
      '<span class="kpi-headline-label">Cost per finished task</span>',
      `<span class="kpi-headline-slices">API-equivalent · last ${formatCount(windowDays)} days</span>`,
      '<span class="kpi-headline-coverage">A task counts as finished when its agent marked it done.</span>',
      fold,
    ]),
  });
}

/** The script builds this box's canvas itself, around the daily/total toggle. */
function renderDoneDailyBody(doneTotal) {
  const toggle = '<div data-testid="kpis-toggle-done-daily"></div>';
  const empty =
    '<p class="kpi-chart-empty" data-testid="kpis-total-empty" hidden>○ no running total yet</p>';
  if (!doneTotal) return joinHtml([toggle, empty]);

  const since = escapeHtml(formatDayKey(doneTotal.since));
  const through = escapeHtml(formatDayKey(doneTotal.through));
  return joinHtml([
    `<p class="kpi-done-since" data-testid="kpis-done-since">Tasks finished since ${since}: ${formatCount(doneTotal.total)}</p>`,
    toggle,
    `<p class="kpi-numbers-note" data-testid="kpis-total-caption" hidden>Running total of tasks finished across every workspace, through ${through}; the axis starts at ${since}. Approximate: a task whose last run was dispatched more than ${DONE_TOTAL_LOOKBACK_DAYS} days before it finished can be missed.</p>`,
    empty,
  ]);
}

function renderOutcomeSection({ outcomes, cost, doneTotal }) {
  return renderPageSection('outcome', 'Does the work land?', [
    renderHeadlineCard(outcomes),
    renderCostCard(cost, outcomes.windowDays),
    renderChartBox('outcome-trend', { id: EVIDENCE_ID }),
    renderChartBox('outcome-weekly'),
    renderChartBox('done-daily', { body: renderDoneDailyBody(doneTotal) }),
  ]);
}

// --- Activity section ---

function renderStatCard({ name, label, value, basis, spark }) {
  return renderCard({
    className: 'kpi-card',
    attrs: `data-testid="kpis-card-${name}"`,
    body: joinHtml([
      `<span class="kpi-card-value"${hiddenAttrs(value)}>${leafText(value)}</span>`,
      `<span class="kpi-card-label">${escapeHtml(label)}</span>`,
      basis && `<span class="kpi-card-basis">${escapeHtml(basis)}</span>`,
      spark &&
        `<span class="kpi-card-spark" data-testid="kpis-spark-${name}" data-label="${escapeHtml(spark)}"></span>`,
    ]),
  });
}

function renderActivitySection({ totals }) {
  const cards = [
    {
      name: 'workspaces',
      label: 'workspaces',
      value: totals.workspaces,
      basis: totals.workspacesBasis,
    },
    {
      name: 'agent-actions',
      label: 'agent actions · 30d',
      value: totals.agentActions,
      basis: 'line: proxy calls per day',
      spark: 'proxy calls per day',
    },
    {
      name: 'dispatches',
      label: 'prompts dispatched · 30d',
      value: totals.dispatches,
      spark: 'prompts dispatched per day',
    },
    {
      name: 'autopilot-runs',
      label: 'autopilot runs · 30d',
      value: totals.autopilotRuns,
      spark: 'autopilot runs per day',
    },
  ];

  return renderPageSection('activity', 'What the agents do', [
    `<div class="kpi-cards">
${joinHtml(cards.map(renderStatCard))}
</div>`,
    renderChartBox('proxy-phases'),
    renderChartBox('dispatch-kinds'),
  ]);
}

// --- People section ---

/** A text row for a step the chart cannot draw, or '' when it can (or is missing). */
function renderMilestoneRow(key, label, step) {
  if (!step) return '';
  if (step.state === 'no-signal') {
    return `<p class="kpi-chart-empty" data-milestone-step="${key}">${escapeHtml(`${label}: no signal, ${step.coverage ?? ''}`)}</p>`;
  }
  if (isHidden(step.count)) {
    return `<p class="kpi-chart-empty" data-milestone-step="${key}"${hiddenAttrs(step.count)}>${escapeHtml(label)}: ${leafText(step.count)}</p>`;
  }
  return '';
}

function renderModeValue(field, leaf) {
  return `<span data-field="${field}"${hiddenAttrs(leaf)}>${leafText(leaf)}</span>`;
}

function renderModeBlock(mode) {
  if (!mode) return '';
  const rungs = mode.byRung.map(({ rung, entries, notReady }) => {
    const name = escapeHtml(String(rung));
    return `<li data-mode-rung="${name}">${name}: ${renderModeValue('entries', entries)} entries · ${renderModeValue('notReady', notReady)} not ready</li>`;
  });
  return `<div class="kpi-mode" data-testid="kpis-mode">
<p class="kpi-mode-total">task entries in the window: ${renderModeValue('total', mode.total)}</p>
<ul class="kpi-mode-rungs">
${joinHtml(rungs)}
</ul>
</div>`;
}

function renderPeopleSection({ milestoneFunnel }) {
  const { steps, mode } = milestoneFunnel;
  const rows = joinHtml(
    MILESTONE_STEPS.map(([key, label]) => renderMilestoneRow(key, label, steps[key])),
  );
  return renderPageSection('people', 'How people get started', [
    renderChartBox('milestone-funnel', { rows }),
    renderModeBlock(mode),
  ]);
}

// --- Page ---

function renderGeneratedLine(generatedAt) {
  return `<p class="kpi-subtitle" data-testid="kpis-generated" data-timestamp="${escapeHtml(String(generatedAt))}">collected ${escapeHtml(formatRelativeTime(generatedAt))}</p>`;
}

function renderPrivacyLine() {
  return `<p class="kpi-privacy" data-testid="kpis-privacy">Counts below ${PUBLIC_COUNT_FLOOR} show as “${escapeHtml(HIDDEN_TEXT['below-floor'])}”. This page shows totals and counts only, and never shows names, workspace keys or content. See the <a href="/privacy">privacy policy</a>.</p>`;
}

/**
 * Render the public KPI page.
 *
 * @param {object} view Output of toPublicKpis() in kpi-stats.js.
 * @param {{ deployInfo?: object }} [options]
 * @returns {string} The full HTML document.
 */
export function renderKpisPage(view, { deployInfo } = {}) {
  const content = `<div class="kpis-content" data-hidden-text="${escapeHtml(JSON.stringify(HIDDEN_TEXT))}">
${joinHtml([
  renderGeneratedLine(view.generatedAt),
  renderOutcomeSection(view),
  renderActivitySection(view),
  renderPeopleSection(view),
  renderPrivacyLine(),
])}
</div>`;

  return renderPublicFrame({
    title: TITLE,
    subtitle: SUBTITLE,
    deployInfo,
    stylesheets: ['/style.css', '/kpis.css'],
    bodyClass: 'is-landing kpis-page',
    followSystemTheme: true,
    headExtra: '<meta name="robots" content="noindex">',
    embeddedData: { globalVar: '__KPI_DATA__', value: view },
    scripts: ['/chart.umd.min.js', '/chart-helpers.js', '/kpis.js'],
    content,
  });
}
```

I haven't run this or tested it against the project. These are the choices I made where the definition was open:

- **Canvas accessibility:** each server-rendered canvas also has `role="img"` and an `aria-label` with the box title.
- **Unknown hidden reasons:** a reason missing from the hidden-text map shows as `not shown`, so it never looks like a real count.
- **`no-signal` steps:** these always get a text row, even if the step also has a numeric count.
- **Section wrappers:** the three page sections are written as literal `<section>` elements, so their markup matches the definition exactly. `renderSection` is used only for the chart boxes.