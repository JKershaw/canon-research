```js
// lib/render-kpis.js
//
// Renders the public /kpis page ("Harbour in numbers").
//
// Input is always the public view from toPublicKpis(), never raw stats: the
// whole view is embedded in an unauthenticated page, so anything in it is
// published. Every figure is also rendered as text here, which keeps the page
// readable without JavaScript; /kpis.js only adds the charts.

import { escapeHtml } from './utils/html.js';
import { renderPublicFrame } from './components/frame.js';
import { renderCard } from './components/card.js';
import { renderSection } from './components/section.js';
import { formatDayKey, formatRelativeTime } from './render.js';
import { PUBLIC_COUNT_FLOOR } from './kpi-stats.js';
import { formatUsd } from './cost-format.js';

const PAGE_TITLE = 'Harbour in numbers';
const NO_VALUE = '—';

const FUNNEL_STEPS = [
  { key: 'login', label: 'Logged in' },
  { key: 'connected', label: 'Connected' },
  { key: 'firstGo', label: 'Gave a first go' },
  { key: 'prOpened', label: 'Pull request opened' },
  { key: 'mergeClicked', label: 'Merge clicked' },
];

const COST_SHARES = [
  { key: 'attributableLineageShare', label: 'Task lineages with attributable usage' },
  { key: 'captureRateShare', label: 'Usage capture rate' },
  { key: 'pricedLineageShare', label: 'Task lineages with a price' },
  { key: 'closeOutLineageShare', label: 'Task lineages with close-out usage' },
  { key: 'evidenceLinkedShare', label: 'Usage linked by evidence' },
  { key: 'opencodeSummedShare', label: 'Usage summed from OpenCode' },
  { key: 'unknownHarnessShare', label: 'Usage from an unknown harness' },
];

// --- Formatting -------------------------------------------------------------

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

const text = (value) => escapeHtml(String(value ?? ''));

const formatNumber = (value) => (isNumber(value) ? value.toLocaleString('en-US') : NO_VALUE);

/** 0–1 fraction to a percentage that never rounds up to 100% or down to 0%. */
function formatShare(value) {
  if (!isNumber(value)) return NO_VALUE;
  const percent = value * 100;
  if (percent > 0 && percent < 0.1) return '<0.1%';
  if (percent < 100 && percent > 99.9) return '>99.9%';
  return `${percent.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
}

/** Renders a count leaf: a number, or the reason there isn't one. */
function renderCount(leaf) {
  if (isNumber(leaf)) {
    return `<span class="kpi-count" data-count="${leaf}">${formatNumber(leaf)}</span>`;
  }
  if (leaf?.hidden === 'below-floor') {
    return `<span class="kpi-count kpi-count-hidden" data-hidden="below-floor">fewer than ${text(PUBLIC_COUNT_FLOOR)}</span>`;
  }
  if (leaf?.hidden === 'withheld') {
    return '<span class="kpi-count kpi-count-hidden" data-hidden="withheld">withheld</span>';
  }
  return `<span class="kpi-count kpi-count-missing">${NO_VALUE}</span>`;
}

function renderTimestamp(timestamp) {
  if (timestamp === null || timestamp === undefined) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return `<time datetime="${date.toISOString()}">${text(formatRelativeTime(timestamp))}</time>`;
}

// --- Building blocks --------------------------------------------------------

/** `valueHtml` and `noteHtml` are HTML; `label` is plain text. */
function renderStat({ id, label, valueHtml, noteHtml = '' }) {
  return renderCard({
    className: 'kpi-card',
    attrs: ` data-kpi="${text(id)}"`,
    body: `
      <p class="kpi-label">${text(label)}</p>
      <p class="kpi-value">${valueHtml}</p>
      ${noteHtml ? `<p class="kpi-note">${noteHtml}</p>` : ''}`,
  });
}

function renderKpiSection({ id, title, body }) {
  return renderSection({
    boxed: false,
    className: 'kpi-section',
    attrs: ` id="${id}"`,
    titleTag: 'h2',
    titleClass: 'kpi-section-title',
    title: text(title),
    body,
  });
}

const renderGrid = (cards) => `<div class="kpi-grid">${cards.join('')}</div>`;

const renderEmpty = (message) => `<p class="kpi-empty">${text(message)}</p>`;

/** `rows` is a list of [plain-text label, value HTML]. */
function renderFacts(rows) {
  const items = rows
    .map(([label, valueHtml]) => `<div class="kpi-fact"><dt>${text(label)}</dt><dd>${valueHtml}</dd></div>`)
    .join('');
  return `<dl class="kpi-facts">${items}</dl>`;
}

const renderChart = (id, label) => `
  <div class="kpi-chart">
    <canvas id="${id}" role="img" aria-label="${text(label)}"></canvas>
  </div>`;

// --- Sections ---------------------------------------------------------------

function renderOutcomes(outcomes) {
  const title = 'Task outcomes';
  if (!outcomes) {
    return renderKpiSection({ id: 'kpi-outcomes', title, body: renderEmpty('No outcomes to report yet.') });
  }

  const { rate, done, failed, aborted, resolved, total, windowDays } = outcomes;
  const period = isNumber(windowDays)
    ? `the last ${formatNumber(windowDays)} ${windowDays === 1 ? 'day' : 'days'}`
    : 'the reporting window';
  const hasRate = isNumber(rate);

  const headline = renderStat({
    id: 'success-rate',
    label: 'Success rate',
    valueHtml: hasRate ? text(formatShare(rate)) : 'Not enough data',
    noteHtml: hasRate
      ? `Based on ${formatNumber(resolved)} resolved ${resolved === 1 ? 'task' : 'tasks'} in ${period}.`
      : `There is no rate to show for ${period}.`,
  });

  const facts = renderFacts([
    ['Done', formatNumber(done)],
    ['Failed', formatNumber(failed)],
    ['Aborted', formatNumber(aborted)],
    ['Resolved', formatNumber(resolved)],
    ['All tasks', formatNumber(total)],
  ]);

  const hasChartData = [done, failed, aborted].some((value) => isNumber(value) && value > 0);
  const chart = hasChartData
    ? renderChart(
        'kpi-outcomes-chart',
        `Task outcomes in ${period}: ${formatNumber(done)} done, ${formatNumber(failed)} failed, ${formatNumber(aborted)} aborted.`,
      )
    : '';

  return renderKpiSection({
    id: 'kpi-outcomes',
    title,
    body: `${renderGrid([headline])}${facts}${chart}`,
  });
}

function renderTotals(totals, doneTotal) {
  const cards = [];

  if (doneTotal) {
    const since = doneTotal.since ? text(formatDayKey(doneTotal.since)) : '';
    const through = doneTotal.through ? text(formatDayKey(doneTotal.through)) : '';
    const range = [since && `from ${since}`, through && `through ${through}`].filter(Boolean).join(' ');
    cards.push(renderStat({
      id: 'done-total',
      label: 'Tasks done',
      valueHtml: renderCount(doneTotal.total),
      noteHtml: range ? `Counted ${range}.` : '',
    }));
  }

  if (totals) {
    cards.push(
      renderStat({
        id: 'workspaces',
        label: 'Workspaces',
        valueHtml: renderCount(totals.workspaces),
        noteHtml: text(totals.workspacesBasis),
      }),
      renderStat({ id: 'agent-actions', label: 'Agent actions', valueHtml: renderCount(totals.agentActions) }),
      renderStat({ id: 'dispatches', label: 'Dispatches', valueHtml: renderCount(totals.dispatches) }),
      renderStat({ id: 'autopilot-runs', label: 'Autopilot runs', valueHtml: renderCount(totals.autopilotRuns) }),
    );
  }

  return renderKpiSection({
    id: 'kpi-totals',
    title: 'Activity',
    body: cards.length ? renderGrid(cards) : renderEmpty('No activity totals to report yet.'),
  });
}

function renderCost(cost) {
  const title = 'Cost per task';
  if (!cost) {
    return renderKpiSection({ id: 'kpi-cost', title, body: renderEmpty('No cost figure is available yet.') });
  }

  const perTask = formatUsd(cost.perTaskUsd);
  const headline = renderStat({
    id: 'cost-per-task',
    label: 'Cost per task',
    valueHtml: perTask ? text(perTask) : 'Not available',
    noteHtml: isNumber(cost.tasks)
      ? `Based on ${formatNumber(cost.tasks)} ${cost.tasks === 1 ? 'task' : 'tasks'}.`
      : '',
  });

  const shareRows = COST_SHARES
    .filter(({ key }) => isNumber(cost.shares?.[key]))
    .map(({ key, label }) => [label, text(formatShare(cost.shares[key]))]);

  const coverage = shareRows.length
    ? `
      <h3 class="kpi-subtitle">What the figure covers</h3>
      <p class="kpi-note">Not all usage can be measured or priced. These shares show how complete the data behind the cost figure is.</p>
      ${renderFacts(shareRows)}`
    : '';

  return renderKpiSection({ id: 'kpi-cost', title, body: `${renderGrid([headline])}${coverage}` });
}

function renderFunnelStep({ key, label }, step) {
  let state = 'missing';
  let valueHtml = '<span class="kpi-count kpi-count-missing">Not reported</span>';
  let noteHtml = '';

  if (step?.state === 'no-signal') {
    // No signal means "not measured", so it must never read as a zero.
    state = 'no-signal';
    valueHtml = '<span class="kpi-count kpi-count-missing">No signal</span>';
    noteHtml = text(step.coverage);
  } else if (step) {
    state = step.state ?? 'unknown';
    valueHtml = renderCount(step.count);
  }

  return `
    <li class="kpi-funnel-step" data-step="${key}" data-state="${text(state)}">
      <span class="kpi-funnel-label">${text(label)}</span>
      <span class="kpi-funnel-value">${valueHtml}</span>
      ${noteHtml ? `<span class="kpi-note">${noteHtml}</span>` : ''}
    </li>`;
}

function renderMode(mode) {
  if (!mode) return '';

  const rungs = Array.isArray(mode.byRung) ? mode.byRung : [];
  const rows = rungs
    .map(({ rung, entries, notReady }) => `
      <tr data-rung="${text(rung)}">
        <th scope="row">${text(rung)}</th>
        <td>${renderCount(entries)}</td>
        <td>${renderCount(notReady)}</td>
      </tr>`)
    .join('');

  const table = rows
    ? `
      <div class="kpi-table-wrap">
        <table class="kpi-table" id="kpi-mode-table">
          <thead>
            <tr><th scope="col">Rung</th><th scope="col">Entries</th><th scope="col">Not ready</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`
    : '';

  return `
    <div class="kpi-mode" id="kpi-mode">
      <h3 class="kpi-subtitle">Mode entries by rung</h3>
      <p class="kpi-note">Total entries: ${renderCount(mode.total)}</p>
      ${table}
    </div>`;
}

function renderFunnel(funnel) {
  const steps = funnel?.steps ?? {};
  const items = FUNNEL_STEPS.map((definition) => renderFunnelStep(definition, steps[definition.key])).join('');
  const hasChartData = FUNNEL_STEPS.some(({ key }) => {
    const step = steps[key];
    return step?.state !== 'no-signal' && isNumber(step?.count);
  });
  const chart = hasChartData
    ? renderChart('kpi-funnel-chart', 'Milestone counts, from login to merge. The same figures are in the list above.')
    : '';

  return renderKpiSection({
    id: 'kpi-funnel',
    title: 'From login to merge',
    body: `<ol class="kpi-funnel">${items}</ol>${chart}${renderMode(funnel?.mode)}`,
  });
}

function renderNotes(generatedAt) {
  const updated = renderTimestamp(generatedAt);
  return renderKpiSection({
    id: 'kpi-notes',
    title: 'About these numbers',
    body: `
      <p>Small counts are shown as “fewer than ${text(PUBLIC_COUNT_FLOOR)}” to protect privacy. A count marked “withheld” is left out because publishing it could reveal a small one.</p>
      <p>Read more in the <a href="/privacy">privacy policy</a>.</p>
      ${updated ? `<p class="kpi-note" id="kpi-generated-at">Generated ${updated}.</p>` : ''}`,
  });
}

// --- Page -------------------------------------------------------------------

/**
 * Renders the public KPI page.
 *
 * @param {object} view Output of toPublicKpis(). Never pass raw stats: the
 *   view is embedded in the page as-is.
 * @param {{ deployInfo?: object }} [options]
 * @returns {string} Full HTML document.
 */
export function renderKpisPage(view, { deployInfo } = {}) {
  const content = `
    <div class="kpis" id="kpis">
      ${renderOutcomes(view.outcomes)}
      ${renderTotals(view.totals, view.doneTotal)}
      ${renderCost(view.cost)}
      ${renderFunnel(view.milestoneFunnel)}
      ${renderNotes(view.generatedAt)}
    </div>`;

  return renderPublicFrame({
    title: PAGE_TITLE,
    subtitle: 'How much work goes through Harbour, how it turns out and what it costs.',
    deployInfo,
    stylesheets: ['/style.css', '/kpis.css'],
    bodyClass: 'kpis-page',
    followSystemTheme: true,
    headExtra: '<meta name="robots" content="noindex">',
    embeddedData: { globalVar: '__KPI_DATA__', value: view },
    scripts: ['/chart.umd.min.js', '/chart-helpers.js', '/kpis.js'],
    content,
  });
}
```

I haven't run this. Check these points before merging:

- **Browser hooks are my guesses.** The definition refers to ids, `data-` attributes and classes "listed below", but that list wasn't included. Compare my names with `/kpis.js` and `/kpis.css`, especially the canvas ids `kpi-outcomes-chart` and `kpi-funnel-chart`. If they don't match, the charts will be blank or unstyled, though every figure still appears as text. If you send me the list, I'll align the names.
- **Frame arguments:** I assumed `stylesheets` and `scripts` take arrays of URL strings, and that `renderPublicFrame` safely escapes `embeddedData` for use inside a script tag.
- **Wording:** I inferred the labels for the cost shares, funnel steps and "mode" table from their field names. I also inferred the public explanation of "withheld": that publishing the count could reveal a small one. Someone who knows the metrics should confirm these.