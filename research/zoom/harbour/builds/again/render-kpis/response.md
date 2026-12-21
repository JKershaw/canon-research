```js
/**
 * Renders the public /kpis page ("Harbour in numbers").
 *
 * Works only from the output of toPublicKpis(), never from a raw stats object:
 * the page is unauthenticated, and small counts are already hidden in that view.
 *
 * The browser script /kpis.js depends on the ids, data- attributes and classes
 * in this markup, so change them together.
 */

import { escapeHtml } from './utils/html.js';
import { renderPublicFrame } from './components/frame.js';
import { renderCard } from './components/card.js';
import { renderSection } from './components/section.js';
import { formatDayKey, formatRelativeTime } from './render.js';
import { PUBLIC_COUNT_FLOOR } from './kpi-stats.js';
import { formatUsd } from './cost-format.js';

const NO_VALUE = '—';

const OUTCOME_EVIDENCE_ID = 'kpi-outcome-evidence';

/** Reader-facing text per hidden reason. Also handed to /kpis.js. */
const HIDDEN_TEXT = {
  'below-floor': `fewer than ${PUBLIC_COUNT_FLOOR}`,
  withheld: 'not shown',
};

/**
 * Must equal ROLLUP_LOOKBACK_DAYS in lib/kpi-daily-rollup.js. Copied rather
 * than imported to keep that dependency out of the page renderer;
 * tests/unit/render-kpis.test.js checks that the two agree.
 */
const DONE_TOTAL_LOOKBACK_DAYS = 7;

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

// --- Values ---------------------------------------------------------------

function esc(value) {
  return escapeHtml(String(value ?? ''));
}

function formatCount(value) {
  return Number.isFinite(value) ? value.toLocaleString('en-US') : '0';
}

function isHidden(leaf) {
  return leaf !== null && typeof leaf === 'object' && 'hidden' in leaf;
}

/** Display text for a count leaf, escaped. */
function countText(leaf) {
  if (!isHidden(leaf)) return formatCount(leaf);
  // An unrecognised reason still means "hidden", so never fall back to a number.
  return esc(HIDDEN_TEXT[leaf.hidden] ?? HIDDEN_TEXT.withheld);
}

/** Attributes for the element holding a count leaf, with a leading space, or ''. */
function hiddenAttrs(leaf) {
  return isHidden(leaf) ? ` data-testid="kpis-hidden" data-hidden="${esc(leaf.hidden)}"` : '';
}

function formatPercent(fraction) {
  return `${Math.round(fraction * 100)}%`;
}

function formatShare(share) {
  if (!Number.isFinite(share)) return NO_VALUE;
  if (share > 0 && Math.round(share * 100) === 0) return '<1%';
  return formatPercent(share);
}

// --- Shared pieces --------------------------------------------------------

function renderNote(text) {
  return `<p class="kpi-numbers-note">${esc(text)}</p>`;
}

function renderNumbersFold(testId, body) {
  return `<details class="kpi-numbers" data-testid="${testId}">
<summary>Show the numbers</summary>
${body}
</details>`;
}

function renderPageSection(name, heading, parts) {
  return `<section class="kpi-section" data-testid="kpis-section-${name}">
<h2 class="kpi-section-title">${esc(heading)}</h2>
${parts.filter(Boolean).join('\n')}
</section>`;
}

function renderCanvas(name) {
  return `<div class="kpi-chart-canvas"><canvas id="chart-${name}" data-empty-class="kpi-chart-empty"></canvas></div>`;
}

function renderChartNotes(name, notes) {
  if (!notes?.length) return '';
  return renderNumbersFold(
    `kpis-numbers-${name}`,
    [
      ...notes.map(renderNote),
      `<div class="kpi-numbers-wrap" data-testid="kpis-numbers-table-${name}"></div>`,
    ].join('\n'),
  );
}

/**
 * One boxed chart. `rows` stay outside the canvas wrapper because /kpis.js
 * replaces an empty canvas, and the rows must survive that. The same goes for
 * `id`, which lands on the section wrapper so links to it keep working.
 */
function renderChartBox(name, { id, chart = renderCanvas(name), rows = '' } = {}) {
  const { title, caption, notes } = CHARTS[name];
  const captionHtml = caption ? `<span class="kpi-chart-caption">${esc(caption)}</span>` : '';
  const idAttr = id ? `id="${id}" ` : '';

  return renderSection({
    boxed: true,
    className: 'kpi-chart-box',
    attrs: `${idAttr}data-testid="kpis-chart-${name}"`,
    titleTag: 'h3',
    titleClass: '',
    title: `<span>${esc(title)}</span>${captionHtml}`,
    body: [chart, rows, renderChartNotes(name, notes)].filter(Boolean).join('\n'),
  });
}

// --- Outcome section ------------------------------------------------------

function renderHeadlineCard(outcomes) {
  const { rate, done, failed, aborted, resolved, total, windowDays } = outcomes;
  const value = Number.isFinite(rate)
    ? `<a class="kpi-headline-value" href="#${OUTCOME_EVIDENCE_ID}">${formatPercent(rate)}</a>`
    : `<span class="kpi-headline-value">${NO_VALUE}</span>`;

  return renderCard({
    className: 'kpi-headline',
    attrs: 'data-testid="kpis-headline"',
    body: [
      value,
      `<span class="kpi-headline-label">of dispatched work landed · ${esc(windowDays)}d</span>`,
      `<span class="kpi-headline-slices">done ${formatCount(done)} · failed ${formatCount(failed)} · aborted ${formatCount(aborted)}</span>`,
      `<span class="kpi-headline-coverage">${formatCount(resolved)} of ${formatCount(total)} dispatches resolved · ${esc(windowDays)}d</span>`,
    ].join('\n'),
  });
}

function renderCostShareGroup({ heading, shares }, values) {
  const items = shares.map(
    ([key, label]) => `<li data-share="${key}">${esc(label)}: ${esc(formatShare(values?.[key]))}</li>`,
  );
  return `${renderNote(heading)}
<ul class="kpi-cost-shares">
${items.join('\n')}
</ul>`;
}

function renderCostFold(cost) {
  return renderNumbersFold(
    'kpis-cost-numbers',
    [
      renderNote(`Averaged over ${formatCount(cost.tasks)} finished tasks.`),
      ...COST_SHARE_GROUPS.map((group) => renderCostShareGroup(group, cost.shares)),
    ].join('\n'),
  );
}

function renderCostCard(cost, windowDays) {
  // Without a cost there is nothing to format: show a dash, never $0.
  const value = (cost ? formatUsd(cost.perTaskUsd) : null) ?? NO_VALUE;

  return renderCard({
    className: 'kpi-headline kpi-cost',
    attrs: 'data-testid="kpis-cost"',
    body: [
      `<span class="kpi-headline-value" data-testid="kpis-cost-value">${esc(value)}</span>`,
      '<span class="kpi-headline-label">Cost per finished task</span>',
      `<span class="kpi-headline-slices">API-equivalent · last ${esc(windowDays)} days</span>`,
      '<span class="kpi-headline-coverage">A task counts as finished when its agent marked it done.</span>',
      cost ? renderCostFold(cost) : '',
    ]
      .filter(Boolean)
      .join('\n'),
  });
}

/** /kpis.js builds this box's charts itself, so there is no canvas to render. */
function renderDoneDailyBody(doneTotal) {
  const parts = [];
  const since = doneTotal ? esc(formatDayKey(doneTotal.since)) : '';

  if (doneTotal) {
    parts.push(
      `<p class="kpi-done-since" data-testid="kpis-done-since">Tasks finished since ${since}: ${formatCount(doneTotal.total)}.</p>`,
    );
  }
  parts.push('<div data-testid="kpis-toggle-done-daily"></div>');
  if (doneTotal) {
    const through = esc(formatDayKey(doneTotal.through));
    parts.push(
      `<p class="kpi-numbers-note" data-testid="kpis-total-caption" hidden>Running total of tasks finished across every workspace, through ${through}; the axis starts at ${since}. Approximate: a task whose last run was dispatched more than ${DONE_TOTAL_LOOKBACK_DAYS} days before it finished can be missed.</p>`,
    );
  }
  parts.push(
    '<p class="kpi-chart-empty" data-testid="kpis-total-empty" hidden>○ no running total yet</p>',
  );

  return parts.join('\n');
}

function renderOutcomeSection({ outcomes, cost, doneTotal }) {
  return renderPageSection('outcome', 'Does the work land?', [
    renderHeadlineCard(outcomes),
    renderCostCard(cost, outcomes.windowDays),
    renderChartBox('outcome-trend', { id: OUTCOME_EVIDENCE_ID }),
    renderChartBox('outcome-weekly'),
    renderChartBox('done-daily', { chart: renderDoneDailyBody(doneTotal) }),
  ]);
}

// --- Activity section -----------------------------------------------------

function renderStatCard({ name, label, value, basis, spark }) {
  return renderCard({
    className: 'kpi-card',
    attrs: `data-testid="kpis-card-${name}"`,
    body: [
      `<span class="kpi-card-value"${hiddenAttrs(value)}>${countText(value)}</span>`,
      `<span class="kpi-card-label">${esc(label)}</span>`,
      basis ? `<span class="kpi-card-basis">${esc(basis)}</span>` : '',
      spark
        ? `<span class="kpi-card-spark" data-testid="kpis-spark-${name}" data-label="${esc(spark)}"></span>`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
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
${cards.map(renderStatCard).join('\n')}
</div>`,
    renderChartBox('proxy-phases'),
    renderChartBox('dispatch-kinds'),
  ]);
}

// --- People section -------------------------------------------------------

/** A text row for a step the chart cannot draw; '' when it can, or when the step is missing. */
function renderMilestoneRow(key, label, step) {
  if (!step) return '';
  if (step.state === 'no-signal') {
    return `<p class="kpi-chart-empty" data-milestone-step="${key}">${esc(label)}: no signal, ${esc(step.coverage)}</p>`;
  }
  if (isHidden(step.count)) {
    return `<p class="kpi-chart-empty" data-milestone-step="${key}"${hiddenAttrs(step.count)}>${esc(label)}: ${countText(step.count)}</p>`;
  }
  return '';
}

function renderModeValue(field, leaf) {
  return `<span data-field="${field}"${hiddenAttrs(leaf)}>${countText(leaf)}</span>`;
}

function renderMode(mode) {
  if (!mode) return '';
  const rungs = (mode.byRung ?? []).map(
    ({ rung, entries, notReady }) =>
      `<li data-mode-rung="${esc(rung)}">${esc(rung)}: ${renderModeValue('entries', entries)} entries · ${renderModeValue('notReady', notReady)} not ready</li>`,
  );

  return `<div class="kpi-mode" data-testid="kpis-mode">
<p class="kpi-mode-total">task entries in the window: ${renderModeValue('total', mode.total)}</p>
<ul class="kpi-mode-rungs">
${rungs.join('\n')}
</ul>
</div>`;
}

function renderPeopleSection({ milestoneFunnel }) {
  const steps = milestoneFunnel?.steps ?? {};
  const rows = MILESTONE_STEPS.map(([key, label]) => renderMilestoneRow(key, label, steps[key]))
    .filter(Boolean)
    .join('\n');

  return renderPageSection('people', 'How people get started', [
    renderChartBox('milestone-funnel', { rows }),
    renderMode(milestoneFunnel?.mode),
  ]);
}

// --- Page -----------------------------------------------------------------

function renderGeneratedLine(generatedAt) {
  return `<p class="kpi-subtitle" data-testid="kpis-generated" data-timestamp="${esc(generatedAt)}">collected ${esc(formatRelativeTime(generatedAt))}</p>`;
}

function renderPrivacyLine() {
  return `<p class="kpi-privacy" data-testid="kpis-privacy">Counts below ${PUBLIC_COUNT_FLOOR} show as “${HIDDEN_TEXT['below-floor']}”. This page shows totals and counts only, and never shows names, workspace keys or content. See the <a href="/privacy">privacy policy</a>.</p>`;
}

/**
 * @param {object} view Output of toPublicKpis() in lib/kpi-stats.js.
 * @param {{ deployInfo?: object }} [options] deployInfo is passed to the frame.
 * @returns {string} The full HTML document.
 */
export function renderKpisPage(view, { deployInfo } = {}) {
  const content = `<div class="kpis-content" data-hidden-text="${esc(JSON.stringify(HIDDEN_TEXT))}">
${[
  renderGeneratedLine(view.generatedAt),
  renderOutcomeSection(view),
  renderActivitySection(view),
  renderPeopleSection(view),
  renderPrivacyLine(),
].join('\n')}
</div>`;

  return renderPublicFrame({
    title: 'Harbour in numbers',
    subtitle:
      'Harbour hands tickets to AI agents. Here is how much of that work lands, what the agents do, and how new people get from signing up to a merged pull request.',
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

I haven't run this or its tests. It relies on two assumptions about the project helpers:

- **Quotes:** `escapeHtml` must escape double quotes, because the hidden-text JSON sits in a double-quoted attribute.
- **Attribute spacing:** `renderCard` and `renderSection` must put their own space before `attrs`, because I pass the string without a leading one.

If a hidden count ever arrives with an unrecognised reason, it shows as `not shown` rather than as a number.