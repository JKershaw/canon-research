```js
/**
 * The deterministic model behind "The Ship's Biscuit", a newspaper-style
 * edition covering a workspace's recent time window, plus its rendering as
 * grounding text for the editor LLM.
 *
 * No I/O: callers fetch all data and pass it in. The only ambient read is the
 * clock, as the default for `now`.
 */

import { toEpochMs } from './utils/time.js';
import { sumWords } from './cost-format.js';
import { stepStateOfLoop } from './step-state.js';

export const WINDOWS = ['day', 'week', 'month'];
export const DEFAULT_WINDOW = 'week';
export const MAX_WINDOW = 'month';
export const OVERSIZED_WINDOWS = ['quarter', 'year', 'all'];
export const WINDOW_DAYS = { day: 1, week: 7, month: 30 };

/** Suggested desks; a hint for the editor, not a constraint. */
export const DESKS = ['Front Page', 'The Wire', 'Deep Dive', 'The Column', 'Weather'];

/** A run slice's kind, and the prefix of its id. */
export const RUN_SOURCE_KIND = 'run';

/** Landed and background slices are capped separately, 60 in total. */
export const MAX_LANDED = 25;
export const MAX_BACKGROUND = 60 - MAX_LANDED;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BEATS = 12;
const MAX_BEARINGS = 12;
const MAX_FEATURES = 8;

const SHORT_TEXT = 200;
const IDENTIFIER_TEXT = 100;
const LONG_TEXT = 2000;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const asArray = (value) => (Array.isArray(value) ? value : []);

/** The object entries of a list; anything else in it is unusable. */
const asObjects = (value) => asArray(value).filter(isObject);

const isNonEmptyString = (value) => typeof value === 'string' && value !== '';

const hasId = (value) => value !== undefined && value !== null && value !== '';

const finiteOrZero = (value) => (Number.isFinite(value) ? value : 0);

const toIso = (ms) => new Date(ms).toISOString();

const clampText = (value, limit) =>
  typeof value === 'string' ? value.trim().slice(0, limit) : '';

/** Trimmed text, or null when blank or not a string. */
const textOrNull = (value) =>
  typeof value === 'string' ? value.trim() || null : null;

/** Code-unit order, so sorting never depends on the host locale. */
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Inclusive at both ends; missing or junk timestamps are never inside. */
function isWithin(value, sinceMs, nowMs) {
  const ms = toEpochMs(value);
  return ms !== null && ms >= sinceMs && ms <= nowMs;
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

/** Clamps a requested window key to an allowed one. */
export function resolveWindow(requested) {
  if (typeof requested !== 'string') return DEFAULT_WINDOW;
  const key = requested.trim().toLowerCase();
  if (WINDOWS.includes(key)) return key;
  return OVERSIZED_WINDOWS.includes(key) ? MAX_WINDOW : DEFAULT_WINDOW;
}

/** Resolves a window key to a concrete range ending at `now`. */
export function windowRange(window, now = Date.now()) {
  const key = resolveWindow(window);
  const days = WINDOW_DAYS[key];
  const nowMs = toEpochMs(now) ?? Date.now();
  return {
    window: key,
    since: new Date(nowMs - days * DAY_MS),
    now: new Date(nowMs),
    days,
  };
}

// ---------------------------------------------------------------------------
// Landed work
// ---------------------------------------------------------------------------

/**
 * Joins merges to tracker completions, giving one item per issue that was
 * merged or finished inside the window.
 */
export function landedInWindow({ merges = [], issues = [], since, now } = {}) {
  const sinceMs = toEpochMs(since);
  const nowMs = toEpochMs(now);
  if (sinceMs === null || nowMs === null) return [];

  const issuesById = new Map();
  for (const issue of asObjects(issues)) {
    if (isNonEmptyString(issue.identifier) && !issuesById.has(issue.identifier)) {
      issuesById.set(issue.identifier, issue);
    }
  }

  // identifier -> { prs: Map<url, mergedMs>, completedMs, time }
  const landed = new Map();
  const entryFor = (identifier) => {
    let entry = landed.get(identifier);
    if (!entry) {
      entry = { prs: new Map(), completedMs: null, time: -Infinity };
      landed.set(identifier, entry);
    }
    return entry;
  };

  for (const merge of asObjects(merges)) {
    if (!isNonEmptyString(merge.issueIdentifier)) continue;
    if (!isWithin(merge.mergedAt, sinceMs, nowMs)) continue;
    const mergedMs = toEpochMs(merge.mergedAt);
    const url = typeof merge.prUrl === 'string' ? merge.prUrl : '';
    const entry = entryFor(merge.issueIdentifier);
    if (!entry.prs.has(url)) entry.prs.set(url, mergedMs);
    // A repeat of a known PR still counts towards the item's time.
    entry.time = Math.max(entry.time, mergedMs);
  }

  for (const [identifier, issue] of issuesById) {
    // Literally 'completed': broader helpers also admit canceled and duplicate.
    if (issue.state?.type !== 'completed') continue;
    if (!isWithin(issue.completedAt, sinceMs, nowMs)) continue;
    const entry = entryFor(identifier);
    entry.completedMs = toEpochMs(issue.completedAt);
    entry.time = Math.max(entry.time, entry.completedMs);
  }

  return [...landed]
    .map(([identifier, { prs, completedMs, time }]) => ({
      identifier,
      title: textOrNull(issuesById.get(identifier)?.title),
      prs: [...prs]
        .sort(([urlA, msA], [urlB, msB]) => msB - msA || compareText(urlA, urlB))
        .map(([url, ms]) => ({ url, mergedAt: toIso(ms) })),
      merged: prs.size > 0,
      finished: completedMs !== null,
      completedAt: completedMs === null ? null : toIso(completedMs),
      time,
    }))
    .sort((a, b) => b.time - a.time || compareText(a.identifier, b.identifier));
}

// ---------------------------------------------------------------------------
// Slices
// ---------------------------------------------------------------------------

function landedOutcome({ finished, merged }) {
  if (finished && merged) return 'finished, and its PR merged';
  return finished ? 'finished' : 'its PR merged';
}

function landedSlice(item) {
  const { identifier, title, prs, merged, finished, completedAt, time } = item;
  return {
    id: `landed:${identifier}`,
    kind: 'landed',
    desk: 'Front Page',
    headline: clampText(`${title ?? identifier} — ${landedOutcome(item)}`, SHORT_TEXT),
    timestamp: toIso(time),
    weight: 5,
    snapshot: { identifier, title, prs, merged, finished, completedAt },
  };
}

function runOutcome(states) {
  if (states.includes('failed')) return 'ran into trouble';
  if (states.includes('waiting')) return 'is waiting on a human';
  if (states.length > 0 && states.every((state) => state === 'done')) {
    return 'completed cleanly';
  }
  if (states.includes('done')) return 'made progress';
  if (states.includes('working') || states.includes('parked')) return 'is still running';
  return 'was dispatched';
}

function runHeadline(seedIssue, seedTitle, outcome) {
  if (!seedIssue) return `An autopilot run ${outcome}`;
  return seedTitle
    ? `${seedIssue} — ${seedTitle} ${outcome}`
    : `${seedIssue} ${outcome}`;
}

function runSlice(run) {
  const loops = asObjects(run.loops);
  const states = loops.map((loop) => stepStateOfLoop(loop)?.state ?? null);
  const outcome = runOutcome(states);

  const seedIssue = run.seedIssue || loops[0]?.issueIdentifier || null;
  const seedLoop = seedIssue
    ? loops.find((loop) => loop.issueIdentifier === seedIssue)
    : undefined;
  const seedTitle = textOrNull(seedLoop?.issueTitle);

  return {
    id: `${RUN_SOURCE_KIND}:${run.runId}`,
    kind: RUN_SOURCE_KIND,
    desk: 'The Wire',
    headline: clampText(runHeadline(seedIssue, seedTitle, outcome), SHORT_TEXT),
    timestamp: run.completedAt || run.dispatchedAt || null,
    weight: 3,
    snapshot: {
      runId: run.runId,
      seedIssue,
      seedTitle,
      tasksTouched: [...asArray(run.tasksTouched)],
      outcome,
      dispatchedAt: run.dispatchedAt ?? null,
      completedAt: run.completedAt ?? null,
      runtime: run.telemetry?.runtime ?? null,
      beats: loops.slice(0, MAX_BEATS).map((loop, index) => ({
        issue: loop.issueIdentifier ?? null,
        title: textOrNull(loop.issueTitle),
        phase: loop.promptName || loop.stage || null,
        state: states[index],
        summary: clampText(loop.agentSummary, LONG_TEXT),
      })),
    },
  };
}

function statusSlice(entry, summary) {
  const task = entry.taskIdentifier ? `${entry.taskIdentifier}: ` : '';
  const status = entry.status ? ` (${entry.status})` : '';
  return {
    id: `status:${entry.id}`,
    kind: 'status',
    desk: 'Deep Dive',
    headline: clampText(`${task}${entry.action || 'update'}${status}`, SHORT_TEXT),
    timestamp: entry.timestamp ?? null,
    weight: 2,
    snapshot: {
      statusId: entry.id,
      taskIdentifier: entry.taskIdentifier ?? null,
      action: entry.action ?? null,
      status: entry.status ?? null,
      summary,
      timestamp: entry.timestamp ?? null,
    },
  };
}

function roadmapSlice(report) {
  const northStar = clampText(report.northStar, SHORT_TEXT);
  return {
    id: `roadmap:${report.id}`,
    kind: 'roadmap',
    desk: 'Deep Dive',
    headline: clampText(
      northStar
        ? `The roadmap, measured against "${northStar}"`
        : 'The roadmap, re-read',
      SHORT_TEXT,
    ),
    timestamp: report.generatedAt,
    weight: 2,
    snapshot: {
      reportId: report.id,
      generatedAt: report.generatedAt,
      northStar,
      digest: clampText(report.narrative?.digest, LONG_TEXT),
      technical: clampText(report.narrative?.technical, LONG_TEXT),
      product: clampText(report.narrative?.product, LONG_TEXT),
      orientation: asObjects(report.orientation)
        .filter((bearing) => bearing.archived !== true)
        .slice(0, MAX_BEARINGS)
        .map((bearing) => ({
          identifier: clampText(bearing.identifier, IDENTIFIER_TEXT),
          bearing: clampText(bearing.bearing, SHORT_TEXT),
          reason: clampText(bearing.reason, LONG_TEXT),
        })),
    },
  };
}

/** Newest first, then by id; undated and junk timestamps sort as epoch 0. */
function sortSlices(slices) {
  const timeOf = (slice) => toEpochMs(slice.timestamp) ?? 0;
  return slices.sort((a, b) => timeOf(b) - timeOf(a) || compareText(a.id, b.id));
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

function buildWeather(stats) {
  if (!isObject(stats) || !(finiteOrZero(stats.totalCalls) > 0)) return null;
  return {
    totalCalls: stats.totalCalls,
    pricedUsd: finiteOrZero(stats.pricedUsd),
    unpricedCalls: finiteOrZero(stats.unpricedCalls),
    totalTokens: finiteOrZero(stats.totalTokens),
    byFeature: asArray(stats.byFeature).slice(0, MAX_FEATURES),
  };
}

/** Builds the edition model from already-fetched data. */
export function buildEditionModel(input = {}) {
  const {
    window,
    now,
    workspaceName,
    merges,
    issues,
    sourcesUnread,
    runs,
    agentStatusItems,
    llmStats,
    roadmapReport,
  } = input ?? {};

  const range = windowRange(window, now);
  const sinceMs = range.since.getTime();
  const nowMs = range.now.getTime();
  const inWindow = (value) => isWithin(value, sinceMs, nowMs);

  const allLanded = sortSlices(
    landedInWindow({ merges, issues, since: sinceMs, now: nowMs }).map(landedSlice),
  );

  const allBackground = [];
  for (const run of asObjects(runs)) {
    if (!hasId(run.runId)) continue;
    if (inWindow(run.dispatchedAt) || inWindow(run.completedAt)) {
      allBackground.push(runSlice(run));
    }
  }
  for (const entry of asObjects(agentStatusItems)) {
    if (!hasId(entry.id) || !inWindow(entry.timestamp)) continue;
    const summary = clampText(entry.summary, LONG_TEXT);
    if (summary) allBackground.push(statusSlice(entry, summary));
  }
  // The newest report may be arbitrarily old. Without the window check, one old
  // report would stop every edition from being quiet.
  if (
    isObject(roadmapReport) &&
    hasId(roadmapReport.id) &&
    inWindow(roadmapReport.generatedAt)
  ) {
    allBackground.push(roadmapSlice(roadmapReport));
  }

  // Separate caps: spare room in one group is never given to the other.
  const landed = allLanded.slice(0, MAX_LANDED);
  const background = sortSlices(allBackground).slice(0, MAX_BACKGROUND);
  const sources = [...landed, ...background];
  const countKind = (kind) => sources.filter((slice) => slice.kind === kind).length;

  const unread = [...new Set(asArray(sourcesUnread).filter(isNonEmptyString))];

  return {
    window: range.window,
    windowDays: range.days,
    since: range.since.toISOString(),
    generatedAt: range.now.toISOString(),
    workspaceName: clampText(workspaceName, SHORT_TEXT),
    isQuiet: sources.length === 0 && unread.length === 0,
    counts: {
      landed: landed.length,
      runs: countKind(RUN_SOURCE_KIND),
      status: countKind('status'),
      roadmap: countKind('roadmap'),
      total: sources.length,
    },
    landedOmitted: allLanded.length - landed.length,
    sourcesUnread: unread,
    sources,
    weather: buildWeather(llmStats),
  };
}

// ---------------------------------------------------------------------------
// Rendered text
// ---------------------------------------------------------------------------

/** Prints a timestamp without depending on the host time zone. */
function timestampText(value) {
  if (value instanceof Date || typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'undated' : date.toISOString();
  }
  return value ? String(value) : 'undated';
}

function landedDetails(snapshot) {
  const lines = [];
  if (snapshot.title) lines.push(`title: ${snapshot.title}`);
  lines.push(
    snapshot.finished
      ? `finished in the tracker: ${timestampText(snapshot.completedAt)}`
      : 'not finished in the tracker within this window',
  );
  for (const pr of asObjects(snapshot.prs)) {
    lines.push(`PR merged: ${pr.url ?? ''} (${timestampText(pr.mergedAt)})`);
  }
  return lines;
}

function runDetails(snapshot) {
  const lines = [];
  const tasks = asArray(snapshot.tasksTouched);
  if (tasks.length > 0) lines.push(`tasks touched: ${tasks.join(', ')}`);
  if (snapshot.outcome) lines.push(`outcome: ${snapshot.outcome}`);
  for (const beat of asObjects(snapshot.beats)) {
    if (!beat.summary) continue;
    const phase = beat.phase ? `[${beat.phase}]` : '';
    lines.push(['•', beat.issue, phase, beat.summary].filter(Boolean).join(' '));
  }
  return lines;
}

function statusDetails(snapshot) {
  return snapshot.summary ? [`detail: ${snapshot.summary}`] : [];
}

function roadmapDetails(snapshot) {
  const lines = [];
  if (snapshot.northStar) lines.push(`north star: ${snapshot.northStar}`);
  if (snapshot.digest) lines.push(`roadmap digest: ${snapshot.digest}`);
  for (const { identifier, bearing, reason } of asObjects(snapshot.orientation)) {
    const subject = [identifier, bearing].filter(Boolean).join(' — ');
    const text = [subject, reason].filter(Boolean).join(': ');
    if (text) lines.push(`• ${text}`);
  }
  return lines;
}

function sliceDetails(slice) {
  const snapshot = isObject(slice.snapshot) ? slice.snapshot : {};
  switch (slice.kind) {
    case 'landed':
      return landedDetails(snapshot);
    case RUN_SOURCE_KIND:
      return runDetails(snapshot);
    case 'status':
      return statusDetails(snapshot);
    case 'roadmap':
      return roadmapDetails(snapshot);
    default:
      return [];
  }
}

function sliceLines(slice) {
  const { id, kind, desk, headline, timestamp } = slice;
  return [
    `- id: ${id}  [${kind}, suggested desk: ${desk ?? ''}, ${timestampText(timestamp)}]`,
    `headline seed: ${headline ?? ''}`,
    ...sliceDetails(slice),
  ]
    // Multi-line prose stays indented too, so it cannot pass for a new slice.
    .join('\n')
    .split(/\r\n|\r|\n/)
    .map((line, index) => (index === 0 ? line : `  ${line}`));
}

/** Renders a (possibly partial) model as grounding text for the editor LLM. */
export function formatEditionContext(model) {
  if (!isObject(model)) return 'No workspace activity available.';

  const lines = [];
  const counts = isObject(model.counts) ? model.counts : {};
  const windowKey = model.window ?? DEFAULT_WINDOW;
  const windowDays = model.windowDays ?? WINDOW_DAYS[resolveWindow(windowKey)];

  if (model.workspaceName) lines.push(`Workspace: ${model.workspaceName}`);
  lines.push(
    `Window: the last ${windowDays} day(s) (${windowKey}), ` +
      `${timestampText(model.since)} → ${timestampText(model.generatedAt)}.`,
  );
  const roadmapCount = finiteOrZero(counts.roadmap);
  lines.push(
    `Activity: ${finiteOrZero(counts.landed)} landed item(s) (work merged or finished in the window), ` +
      `${finiteOrZero(counts.runs)} autopilot run(s), ` +
      `${finiteOrZero(counts.status)} status update(s) with prose` +
      `${roadmapCount > 0 ? `, ${roadmapCount} roadmap report(s)` : ''}.`,
  );

  if (asArray(model.sourcesUnread).includes('tracker')) {
    lines.push(
      '',
      'WARNING: the issue tracker could not be read for this window, so landed work may be missing. ' +
        'Do not say nothing landed, and do not call this a slow news day. ' +
        'Say plainly that landed work could not be read.',
    );
  }

  if (model.isQuiet) {
    lines.push(
      '',
      'There is NO activity in this window: no landed work and no runs. This is a genuinely slow news day.',
    );
    return lines.join('\n');
  }

  lines.push(
    '',
    'Source slices (reference these by their exact id in your index sourceRefs):',
  );

  const sources = asObjects(model.sources);
  const groups = [
    [
      'LANDED IN THIS WINDOW (work merged or finished; lead with these):',
      sources.filter((slice) => slice.kind === 'landed'),
    ],
    [
      'BACKGROUND (runs; context only, never the lead while landed work exists):',
      sources.filter((slice) => slice.kind !== 'landed'),
    ],
  ];
  for (const [heading, slices] of groups) {
    if (slices.length === 0) continue;
    lines.push('', heading);
    for (const slice of slices) lines.push('', ...sliceLines(slice));
  }

  const landedOmitted = finiteOrZero(model.landedOmitted);
  if (landedOmitted > 0) {
    lines.push(
      '',
      `${landedOmitted} more landed item(s) in this window are not listed (the list is capped). ` +
        'Do not treat the list above as the complete set of landed work.',
    );
  }

  if (isObject(model.weather)) {
    const totalCalls = finiteOrZero(model.weather.totalCalls);
    const unpriced = finiteOrZero(model.weather.unpricedCalls);
    const cost = sumWords(
      {
        usd: finiteOrZero(model.weather.pricedUsd),
        priced: totalCalls - unpriced,
        unpriced,
      },
      { fine: true },
    );
    lines.push(
      '',
      `By the numbers: ${totalCalls} AI call(s), ${cost}, ` +
        `${finiteOrZero(model.weather.totalTokens)} token(s).`,
    );
  }

  return lines.join('\n');
}
```

I haven't run this. Where the definition left something open, I chose the following:

- **Unparseable `now`:** `windowRange` and `buildEditionModel` fall back to the current clock instead of throwing.
- **PRs without a URL:** several URL-less merges on one issue collapse into a single `url: ''` entry, following the dedupe-by-URL rule.
- **`completedAt` on landed items:** it is `null` unless the issue counts as finished in the window. A canceled issue or an earlier completion date never shows up there.
- **Multi-line prose:** continuation lines inside a slice are also indented two spaces, so a summary can't be mistaken for a new slice.
- **Timestamps:** run, status and roadmap slices keep the value they were given. Dates and epoch numbers are printed as ISO in the rendered text, so the output doesn't depend on the host time zone.