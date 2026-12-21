```js
// lib/render-kpis.js
//
// Renders the public /kpis page ("Harbour in numbers"). Works only from the
// output of toPublicKpis(), never from a raw stats object: the page is
// unauthenticated and the whole view is embedded in it.
//
// public/kpis.js depends on the ids, classes and data- attributes here, and the
// exact markup matters, so fragments are joined without whitespace.

import { escapeHtml } from './utils/html.js';
import { renderPublicFrame } from './components/frame.js';
import { renderCard } from './components/card.js';
import { renderSection } from './components/section.js';
import { formatDayKey, formatRelativeTime } from './render.js';
import { PUBLIC_COUNT_FLOOR } from './kpi-stats.js';
import { formatUsd } from './cost-format.js';

const PAGE_TITLE = 'Harbour in numbers';
const PAGE_SUBTITLE =
  'Harbour hands tickets to AI agents. Here is how much of that work lands, what the agents do, and how new people get from signing up to a merged pull request.';

const NO_VALUE = '—';
const NUMBERS_SUMMARY = '<summary>Show the numbers</summary>';

// The headline rate links to this id. It sits on the section wrapper because
// the browser script replaces an empty canvas, which would break the link.
const OUTCOME_EVIDENCE_ID = 'kpi-outcome-evidence';

// Must equal ROLLUP_LOOKBACK_DAYS in lib/kpi-daily-rollup.js. Written here on
// purpose, so that the renderer does not depend on the rollup.
const RUNNING_TOTAL_LOOKBACK_DAYS = 7;

const HIDDEN_TEXT = {
  'below-floor': `fewer than ${PUBLIC_COUNT_FLOOR}`,
  withheld: 'not shown',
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

const FUNNEL_STEPS = [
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
    caption:
      'people who signed up in the last 30 days, and how many have reached each step so far',
  },
};

// --- values ---------------------------------------------------------------

function escapeValue(value) {
  return escapeHtml(String(value ?? ''));
}

function formatCount(value) {
  return Number.isFinite(value) ? value.toLocaleString('en-US') : '0';
}

function formatWholePercent(fraction) {
  return `${Math.round(fraction * 100)}%`;
}

function formatShare(share) {
  if (!Number.isFinite(share)) return NO_VALUE;
  if (share > 0 && Math.round(share * 100) === 0) return '<1%';
  return formatWholePercent(share);
}

function isHiddenLeaf(leaf) {
  return typeof leaf === 'object' && leaf !== null && Boolean(leaf.hidden);
}

/**
 * Splits a count leaf into escaped display text and the attributes its element
 * must carry. `attrs` has a leading space, or is empty for a visible count.
 */
function describeLeaf(leaf) {
  if (!isHiddenLeaf(leaf)) return { text: formatCount(leaf), attrs: '' };
  // An unrecognised reason still must not leak or look like a real count.
  const text = Object.hasOwn(HIDDEN_TEXT, leaf.hidden)
    ? HIDDEN_TEXT[leaf.hidden]
    : HIDDEN_TEXT.withheld;
  return {
    text: escapeHtml(text),
    attrs: ` data-testid="kpis-hidden" data-hidden="${escapeValue(leaf.hidden)}"`,
  };
}

// --- shared fragments -----------------------------------------------------

function renderNote(text) {
  return `<p class="kpi-numbers-note">${escapeHtml(text)}</p>`;
}

function renderPageSection({ name, heading, body }) {
  return (
    `<section class="kpi-section" data-testid="kpis-section-${name}">` +
    `<h2 class="kpi-section-title">${escapeHtml(heading)}</h2>` +
    `${body}</section>`
  );
}

function renderNotesFold(name, notes) {
  if (!notes?.length) return '';
  return (
    `<details class="kpi-numbers" data-testid="kpis-numbers-${name}">` +
    NUMBERS_SUMMARY +
    notes.map(renderNote).join('') +
    `<div class="kpi-numbers-wrap" data-testid="kpis-numbers-table-${name}"></div>` +
    '</details>'
  );
}

function renderCanvas(name) {
  return (
    '<div class="kpi-chart-canvas">' +
    `<canvas id="chart-${name}" data-empty-class="kpi-chart-empty"></canvas>` +
    '</div>'
  );
}

/**
 * `rows` go after the canvas wrapper, not inside it: the browser script replaces
 * an empty canvas and the rows must survive that.
 */
function renderChartBox(name, { id, main = renderCanvas(name), rows = '' } = {}) {
  const { title, caption, notes } = CHARTS[name];
  const captionHtml = caption
    ? `<span class="kpi-chart-caption">${escapeHtml(caption)}</span>`
    : '';
  return renderSection({
    boxed: true,
    className: 'kpi-chart-box',
    attrs: `data-testid="kpis-chart-${name}"${id ? ` id="${id}"` : ''}`,
    titleTag: 'h3',
    titleClass: '',
    title: `<span>${escapeHtml(title)}</span>${captionHtml}`,
    body: main + rows + renderNotesFold(name, notes),
  });
}

// --- outcome section ------------------------------------------------------

function renderHeadlineCard(outcomes) {
  const { rate, done, failed, aborted, resolved, total } = outcomes;
  const windowDays = escapeValue(outcomes.windowDays);
  const value = Number.isFinite(rate)
    ? `<a class="kpi-headline-value" href="#${OUTCOME_EVIDENCE_ID}">${formatWholePercent(rate)}</a>`
    : `<span class="kpi-headline-value">${NO_VALUE}</span>`;

  return renderCard({
    className: 'kpi-headline',
    attrs: 'data-testid="kpis-headline"',
    body:
      value +
      `<span class="kpi-headline-label">of dispatched work landed · ${windowDays}d</span>` +
      `<span class="kpi-headline-slices">done ${formatCount(done)} · failed ${formatCount(failed)} · aborted ${formatCount(aborted)}</span>` +
      `<span class="kpi-headline-coverage">${formatCount(resolved)} of ${formatCount(total)} dispatches resolved · ${windowDays}d</span>`,
  });
}

function renderCostShareGroup({ heading, shares }, values) {
  const items = shares
    .map(
      ([key, label]) =>
        `<li data-share="${key}">${escapeHtml(`${label}: ${formatShare(values?.[key])}`)}</li>`,
    )
    .join('');
  return `${renderNote(heading)}<ul class="kpi-cost-shares">${items}</ul>`;
}

function renderCostFold(cost) {
  if (!cost) return '';
  return (
    '<details class="kpi-numbers" data-testid="kpis-cost-numbers">' +
    NUMBERS_SUMMARY +
    renderNote(`Averaged over ${formatCount(cost.tasks)} finished tasks.`) +
    COST_SHARE_GROUPS.map((group) => renderCostShareGroup(group, cost.shares)).join('') +
    '</details>'
  );
}

function renderCostCard(cost, windowDays) {
  // No cost is unknown, not free, so it must never read as $0.
  const perTask = (cost ? formatUsd(cost.perTaskUsd) : null) ?? NO_VALUE;

  return renderCard({
    className: 'kpi-headline kpi-cost',
    attrs: 'data-testid="kpis-cost"',
    body:
      `<span class="kpi-headline-value" data-testid="kpis-cost-value">${escapeValue(perTask)}</span>` +
      '<span class="kpi-headline-label">Cost per finished task</span>' +
      `<span class="kpi-headline-slices">API-equivalent · last ${escapeValue(windowDays)} days</span>` +
      '<span class="kpi-headline-coverage">A task counts as finished when its agent marked it done.</span>' +
      renderCostFold(cost),
  });
}

/**
 * The browser script adds the canvas and the daily/total toggle here, and
 * unhides the caption or the empty line when the running total is selected.
 */
function renderDoneDailyMain(doneTotal) {
  let sinceLine = '';
  let totalCaption = '';
  if (doneTotal) {
    const since = escapeValue(formatDayKey(doneTotal.since));
    const through = escapeValue(formatDayKey(doneTotal.through));
    sinceLine = `<p class="kpi-done-since" data-testid="kpis-done-since">Tasks finished since ${since}: ${formatCount(doneTotal.total)}</p>`;
    totalCaption =
      '<p class="kpi-numbers-note" hidden data-testid="kpis-total-caption">' +
      `Running total of tasks finished across every workspace, through ${through}; the axis starts at ${since}. ` +
      `Approximate: a task whose last run was dispatched more than ${RUNNING_TOTAL_LOOKBACK_DAYS} days before it finished can be missed.</p>`;
  }
  return (
    sinceLine +
    '<div data-testid="kpis-toggle-done-daily"></div>' +
    totalCaption +
    '<p class="kpi-chart-empty" hidden data-testid="kpis-total-empty">○ no running total yet</p>'
  );
}

function renderOutcomeSection({ outcomes, cost, doneTotal }) {
  return renderPageSection({
    name: 'outcome',
    heading: 'Does the work land?',
    body:
      renderHeadlineCard(outcomes) +
      renderCostCard(cost, outcomes.windowDays) +
      renderChartBox('outcome-trend', { id: OUTCOME_EVIDENCE_ID }) +
      renderChartBox('outcome-weekly') +
      renderChartBox('done-daily', { main: renderDoneDailyMain(doneTotal) }),
  });
}

// --- activity section -----------------------------------------------------

function renderStatCard({ name, label, value, basis, sparkLabel }) {
  const { text, attrs } = describeLeaf(value);
  const basisHtml = basis
    ? `<span class="kpi-card-basis">${escapeValue(basis)}</span>`
    : '';
  const sparkHtml = sparkLabel
    ? `<span class="kpi-card-spark" data-testid="kpis-spark-${name}" data-label="${escapeHtml(sparkLabel)}"></span>`
    : '';
  return renderCard({
    className: 'kpi-card',
    attrs: `data-testid="kpis-card-${name}"`,
    body:
      `<span class="kpi-card-value"${attrs}>${text}</span>` +
      `<span class="kpi-card-label">${escapeHtml(label)}</span>` +
      basisHtml +
      sparkHtml,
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
      // The sparkline plots proxy calls, not the figure above it, so say so.
      basis: 'line: proxy calls per day',
      sparkLabel: 'proxy calls per day',
    },
    {
      name: 'dispatches',
      label: 'prompts dispatched · 30d',
      value: totals.dispatches,
      sparkLabel: 'prompts dispatched per day',
    },
    {
      name: 'autopilot-runs',
      label: 'autopilot runs · 30d',
      value: totals.autopilotRuns,
      sparkLabel: 'autopilot runs per day',
    },
  ];
  return renderPageSection({
    name: 'activity',
    heading: 'What the agents do',
    body:
      `<div class="kpi-cards">${cards.map(renderStatCard).join('')}</div>` +
      renderChartBox('proxy-phases') +
      renderChartBox('dispatch-kinds'),
  });
}

// --- people section -------------------------------------------------------

/** A text row for a step the chart cannot draw; empty for one it can. */
function renderFunnelRow([key, label], steps) {
  const step = steps?.[key];
  if (!step) return '';
  if (step.state === 'no-signal') {
    return `<p class="kpi-chart-empty" data-milestone-step="${key}">${label}: no signal, ${escapeValue(step.coverage)}</p>`;
  }
  if (!isHiddenLeaf(step.count)) return '';
  const { text, attrs } = describeLeaf(step.count);
  return `<p class="kpi-chart-empty"${attrs} data-milestone-step="${key}">${label}: ${text}</p>`;
}

function renderModeValue(field, leaf) {
  const { text, attrs } = describeLeaf(leaf);
  return `<span data-field="${field}"${attrs}>${text}</span>`;
}

function renderModeBlock(mode) {
  if (!mode) return '';
  const rungs = (mode.byRung ?? [])
    .map(({ rung, entries, notReady }) => {
      const name = escapeValue(rung);
      return (
        `<li data-mode-rung="${name}">${name}: ` +
        `${renderModeValue('entries', entries)} entries · ` +
        `${renderModeValue('notReady', notReady)} not ready</li>`
      );
    })
    .join('');
  return (
    '<div class="kpi-mode" data-testid="kpis-mode">' +
    `<p class="kpi-mode-total">task entries in the window: ${renderModeValue('total', mode.total)}</p>` +
    `<ul class="kpi-mode-rungs">${rungs}</ul>` +
    '</div>'
  );
}

function renderPeopleSection({ milestoneFunnel }) {
  const rows = FUNNEL_STEPS.map((step) =>
    renderFunnelRow(step, milestoneFunnel?.steps),
  ).join('');
  return renderPageSection({
    name: 'people',
    heading: 'How people get started',
    body:
      renderChartBox('milestone-funnel', { rows }) +
      renderModeBlock(milestoneFunnel?.mode),
  });
}

// --- page -----------------------------------------------------------------

function renderGeneratedLine(generatedAt) {
  return (
    `<p class="kpi-subtitle" data-testid="kpis-generated" data-timestamp="${escapeValue(generatedAt)}">` +
    `collected ${escapeValue(formatRelativeTime(generatedAt))}</p>`
  );
}

function renderPrivacyLine() {
  return (
    '<p class="kpi-privacy" data-testid="kpis-privacy">' +
    `Counts below ${PUBLIC_COUNT_FLOOR} show as “${HIDDEN_TEXT['below-floor']}”. ` +
    'This page shows totals and counts only, and never shows names, workspace keys or content. ' +
    'See the <a href="/privacy">privacy policy</a>.</p>'
  );
}

/**
 * Renders the public KPI page.
 *
 * @param {object} view Output of toPublicKpis(); never a raw stats object.
 * @param {{ deployInfo?: object }} [options]
 * @returns {string} The full HTML document.
 */
export function renderKpisPage(view, { deployInfo } = {}) {
  const content =
    `<div class="kpis-content" data-hidden-text="${escapeHtml(JSON.stringify(HIDDEN_TEXT))}">` +
    renderGeneratedLine(view.generatedAt) +
    renderOutcomeSection(view) +
    renderActivitySection(view) +
    renderPeopleSection(view) +
    renderPrivacyLine() +
    '</div>';

  return renderPublicFrame({
    title: PAGE_TITLE,
    subtitle: PAGE_SUBTITLE,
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

I haven't run this. Three choices where the definition was open:

- **Outer sections:** the three `section.kpi-section` elements are written directly rather than through `renderSection`, because I couldn't check whether that helper adds extra classes when `boxed` is false. The chart boxes do use it.
- **Unknown hidden reasons:** a reason outside the two you listed shows as `not shown`, so it can't appear as a real count.
- **Whitespace:** sibling elements are joined with nothing between them, including the chart title and its caption, so any visual gap has to come from `/kpis.css`.