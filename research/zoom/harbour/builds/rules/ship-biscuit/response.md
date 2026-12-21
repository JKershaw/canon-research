```js
// The deterministic model behind "The Ship's Biscuit", a newspaper-style edition
// covering a workspace's recent window, plus its rendering as grounding text for
// the editor LLM. No I/O: callers fetch everything and pass it in.

import { toEpochMs } from './utils/time.js';
import { sumWords } from './cost-format.js';
import { stepStateOfLoop } from './step-state.js';

export const WINDOWS = ['day', 'week', 'month'];
export const DEFAULT_WINDOW = 'week';
export const MAX_WINDOW = 'month';
export const OVERSIZED_WINDOWS = ['quarter', 'year', 'all'];
export const WINDOW_DAYS = { day: 1, week: 7, month: 30 };

// Suggested desks: a hint for the editor, not a constraint.
export const DESKS = ['Front Page', 'The Wire', 'Deep Dive', 'The Column', 'Weather'];

// A run slice's kind, and its id prefix.
export const RUN_SOURCE_KIND = 'run';

const MAX_SOURCES = 60;
export const MAX_LANDED = 25;
export const MAX_BACKGROUND = MAX_SOURCES - MAX_LANDED;

const MAX_BEATS = 12;
const MAX_BEARINGS = 12;
const MAX_FEATURES = 8;

const SHORT_TEXT = 200;
const IDENTIFIER_TEXT = 100;
const LONG_TEXT = 2000;

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const isObject = (value) => typeof value === 'object' && value !== null;

/** The object entries of a list; anything that is not an array is empty. */
const objectsIn = (value) => (Array.isArray(value) ? value.filter(isObject) : []);

const isNonEmptyString = (value) => typeof value === 'string' && value !== '';

const hasId = (value) => isNonEmptyString(value) || Number.isFinite(value);

const numberOrZero = (value) => (Number.isFinite(value) ? value : 0);

/** Trimmed string, or null when blank or not a string. */
const textOrNull = (value) => (typeof value === 'string' && value.trim()) || null;

/** Trim, then cut at the limit. Never leaves half a surrogate pair behind. */
function clamp(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (text.length <= limit) return text;
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
}

const toIso = (ms) => new Date(ms).toISOString();

/** A readable timestamp as a string (strings pass through), or null if missing or junk. */
function stampOrNull(value) {
  const ms = toEpochMs(value);
  if (ms === null) return null;
  return typeof value === 'string' ? value : toIso(ms);
}

/** Both ends are inclusive. */
const isWithin = (ms, sinceMs, nowMs) => ms !== null && ms >= sinceMs && ms <= nowMs;

// Code-unit order rather than localeCompare, so output never depends on locale.
const ascending = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

/** Clamp a requested window key to an allowed one. */
export function resolveWindow(requested) {
  const key = typeof requested === 'string' ? requested.trim().toLowerCase() : '';
  if (WINDOWS.includes(key)) return key;
  return OVERSIZED_WINDOWS.includes(key) ? MAX_WINDOW : DEFAULT_WINDOW;
}

/** Resolve a window key to its concrete range, ending at `now`. */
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

/** Join merges to tracker completions: one item per issue that landed in the window. */
export function landedInWindow({ merges = [], issues = [], since, now } = {}) {
  const sinceMs = toEpochMs(since);
  const nowMs = toEpochMs(now);
  if (sinceMs === null || nowMs === null) return [];

  const issueById = new Map();
  for (const issue of objectsIn(issues)) {
    if (isNonEmptyString(issue.identifier) && !issueById.has(issue.identifier)) {
      issueById.set(issue.identifier, issue);
    }
  }

  // identifier -> { prs, completedMs, time }
  const landed = new Map();
  const entryFor = (identifier) => {
    let entry = landed.get(identifier);
    if (!entry) {
      entry = { prs: [], completedMs: null, time: -Infinity };
      landed.set(identifier, entry);
    }
    return entry;
  };

  for (const merge of objectsIn(merges)) {
    if (!isNonEmptyString(merge.issueIdentifier)) continue;
    const mergedMs = toEpochMs(merge.mergedAt);
    if (!isWithin(mergedMs, sinceMs, nowMs)) continue;

    const entry = entryFor(merge.issueIdentifier);
    entry.time = Math.max(entry.time, mergedMs);
    // Merges with no URL can't be shown to be the same PR, so each one is kept.
    const url = typeof merge.prUrl === 'string' ? merge.prUrl : '';
    if (url === '' || !entry.prs.some((pr) => pr.url === url)) {
      entry.prs.push({ url, mergedMs });
    }
  }

  for (const [identifier, issue] of issueById) {
    // Literally 'completed': broader helpers also admit canceled and duplicate.
    if (issue.state?.type !== 'completed') continue;
    const completedMs = toEpochMs(issue.completedAt);
    if (!isWithin(completedMs, sinceMs, nowMs)) continue;

    const entry = entryFor(identifier);
    entry.completedMs = completedMs;
    entry.time = Math.max(entry.time, completedMs);
  }

  return [...landed]
    .map(([identifier, { prs, completedMs, time }]) => ({
      identifier,
      title: textOrNull(issueById.get(identifier)?.title),
      prs: prs
        .sort((a, b) => b.mergedMs - a.mergedMs || ascending(a.url, b.url))
        .map(({ url, mergedMs }) => ({ url, mergedAt: toIso(mergedMs) })),
      merged: prs.length > 0,
      finished: completedMs !== null,
      completedAt: completedMs === null ? null : toIso(completedMs),
      time,
    }))
    .sort((a, b) => b.time - a.time || ascending(a.identifier, b.identifier));
}

function landedOutcome({ merged, finished }) {
  if (finished && merged) return 'finished, and its PR merged';
  return finished ? 'finished' : 'its PR merged';
}

function landedSlice(item) {
  const { identifier, title, prs, merged, finished, completedAt, time } = item;
  return {
    id: `landed:${identifier}`,
    kind: 'landed',
    desk: 'Front Page',
    headline: clamp(`${title ?? identifier} — ${landedOutcome(item)}`, SHORT_TEXT),
    timestamp: toIso(time),
    weight: 5,
    snapshot: { identifier, title, prs, merged, finished, completedAt },
  };
}

// ---------------------------------------------------------------------------
// Background: runs, status entries, the roadmap report
// ---------------------------------------------------------------------------

function runOutcome(states) {
  if (states.includes('failed')) return 'ran into trouble';
  if (states.includes('waiting')) return 'is waiting on a human';
  if (states.length > 0 && states.every((state) => state === 'done')) return 'completed cleanly';
  if (states.includes('done')) return 'made progress';
  if (states.includes('working') || states.includes('parked')) return 'is still running';
  return 'was dispatched';
}

function runHeadline(seedIssue, seedTitle, outcome) {
  if (!seedIssue) return `An autopilot run ${outcome}`;
  return seedTitle ? `${seedIssue} — ${seedTitle} ${outcome}` : `${seedIssue} ${outcome}`;
}

function runSlice(run) {
  const loops = objectsIn(run.loops);
  const states = loops.map((loop) => stepStateOfLoop(loop)?.state ?? null);
  const outcome = runOutcome(states);

  const seedIssue = textOrNull(run.seedIssue) ?? textOrNull(loops[0]?.issueIdentifier);
  const seedLoop = seedIssue
    ? loops.find((loop) => textOrNull(loop.issueIdentifier) === seedIssue)
    : undefined;
  const seedTitle = textOrNull(seedLoop?.issueTitle);

  const dispatchedAt = stampOrNull(run.dispatchedAt);
  const completedAt = stampOrNull(run.completedAt);

  return {
    id: `${RUN_SOURCE_KIND}:${run.runId}`,
    kind: RUN_SOURCE_KIND,
    desk: 'The Wire',
    headline: clamp(runHeadline(seedIssue, seedTitle, outcome), SHORT_TEXT),
    timestamp: completedAt ?? dispatchedAt,
    weight: 3,
    snapshot: {
      runId: run.runId,
      seedIssue,
      seedTitle,
      tasksTouched: Array.isArray(run.tasksTouched) ? [...run.tasksTouched] : [],
      outcome,
      dispatchedAt,
      completedAt,
      runtime: run.telemetry?.runtime ?? null,
      beats: loops.slice(0, MAX_BEATS).map((loop, index) => ({
        issue: textOrNull(loop.issueIdentifier),
        title: textOrNull(loop.issueTitle),
        phase: textOrNull(loop.promptName) ?? textOrNull(loop.stage),
        state: states[index],
        summary: clamp(loop.agentSummary, LONG_TEXT),
      })),
    },
  };
}

function statusSlice(item) {
  const taskIdentifier = textOrNull(item.taskIdentifier);
  const action = textOrNull(item.action);
  const status = textOrNull(item.status);
  const timestamp = stampOrNull(item.timestamp);
  const headline =
    (taskIdentifier ? `${taskIdentifier}: ` : '') +
    (action ?? 'update') +
    (status ? ` (${status})` : '');

  return {
    id: `status:${item.id}`,
    kind: 'status',
    desk: 'Deep Dive',
    headline: clamp(headline, SHORT_TEXT),
    timestamp,
    weight: 2,
    snapshot: {
      statusId: item.id,
      taskIdentifier,
      action,
      status,
      summary: clamp(item.summary, LONG_TEXT),
      timestamp,
    },
  };
}

function roadmapSlice(report) {
  const northStar = clamp(report.northStar, SHORT_TEXT);
  const generatedAt = stampOrNull(report.generatedAt);

  return {
    id: `roadmap:${report.id}`,
    kind: 'roadmap',
    desk: 'Deep Dive',
    headline: clamp(
      northStar ? `The roadmap, measured against "${northStar}"` : 'The roadmap, re-read',
      SHORT_TEXT,
    ),
    timestamp: generatedAt,
    weight: 2,
    snapshot: {
      reportId: report.id,
      generatedAt,
      northStar,
      digest: clamp(report.narrative?.digest, LONG_TEXT),
      technical: clamp(report.narrative?.technical, LONG_TEXT),
      product: clamp(report.narrative?.product, LONG_TEXT),
      orientation: objectsIn(report.orientation)
        .filter((bearing) => bearing.archived !== true)
        .slice(0, MAX_BEARINGS)
        .map((bearing) => ({
          identifier: clamp(bearing.identifier, IDENTIFIER_TEXT),
          bearing: clamp(bearing.bearing, SHORT_TEXT),
          reason: clamp(bearing.reason, LONG_TEXT),
        })),
    },
  };
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

/** Newest first, undated last, then by id ascending. */
function sortSlices(slices) {
  return slices
    .map((slice) => ({ slice, ms: toEpochMs(slice.timestamp) }))
    .sort((a, b) => {
      if (a.ms !== b.ms) {
        if (a.ms === null) return 1;
        if (b.ms === null) return -1;
        return b.ms - a.ms;
      }
      return ascending(a.slice.id, b.slice.id);
    })
    .map(({ slice }) => slice);
}

function buildWeather(stats) {
  if (!isObject(stats) || !(numberOrZero(stats.totalCalls) > 0)) return null;
  return {
    totalCalls: stats.totalCalls,
    pricedUsd: numberOrZero(stats.pricedUsd),
    unpricedCalls: numberOrZero(stats.unpricedCalls),
    totalTokens: numberOrZero(stats.totalTokens),
    byFeature: Array.isArray(stats.byFeature) ? stats.byFeature.slice(0, MAX_FEATURES) : [],
  };
}

/** Build the edition model from data the caller has already fetched. */
export function buildEditionModel(input = {}) {
  const {
    window,
    now = Date.now(),
    workspaceName = '',
    merges = [],
    issues = [],
    sourcesUnread = [],
    runs = [],
    agentStatusItems = [],
    llmStats = null,
    roadmapReport = null,
  } = input ?? {};

  const range = windowRange(window, now);
  const sinceMs = range.since.getTime();
  const nowMs = range.now.getTime();
  const inWindow = (value) => isWithin(toEpochMs(value), sinceMs, nowMs);

  const allLanded = sortSlices(
    landedInWindow({ merges, issues, since: range.since, now: range.now }).map(landedSlice),
  );
  const landed = allLanded.slice(0, MAX_LANDED);

  const runSlices = objectsIn(runs)
    .filter((run) => hasId(run.runId) && (inWindow(run.dispatchedAt) || inWindow(run.completedAt)))
    .map(runSlice);

  const statusSlices = objectsIn(agentStatusItems)
    .filter((item) => hasId(item.id) && inWindow(item.timestamp) && textOrNull(item.summary))
    .map(statusSlice);

  // The caller passes the newest report whatever its age. Without the window
  // check, one old report would stop every edition from being quiet.
  const roadmapSlices =
    isObject(roadmapReport) && hasId(roadmapReport.id) && inWindow(roadmapReport.generatedAt)
      ? [roadmapSlice(roadmapReport)]
      : [];

  const background = sortSlices([...runSlices, ...statusSlices, ...roadmapSlices]).slice(
    0,
    MAX_BACKGROUND,
  );

  const sources = [...landed, ...background];
  const countOf = (kind) => background.filter((slice) => slice.kind === kind).length;
  const unread = Array.isArray(sourcesUnread)
    ? [...new Set(sourcesUnread.filter(isNonEmptyString))]
    : [];

  return {
    window: range.window,
    windowDays: range.days,
    since: range.since.toISOString(),
    generatedAt: range.now.toISOString(),
    workspaceName: clamp(workspaceName, SHORT_TEXT),
    // An unread source means we don't know that nothing happened.
    isQuiet: sources.length === 0 && unread.length === 0,
    counts: {
      landed: landed.length,
      runs: countOf(RUN_SOURCE_KIND),
      status: countOf('status'),
      roadmap: countOf('roadmap'),
      total: sources.length,
    },
    landedOmitted: allLanded.length - landed.length,
    sourcesUnread: unread,
    sources,
    weather: buildWeather(llmStats),
  };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function landedLines({ title, prs, completedAt }) {
  return [
    ...(title ? [`title: ${title}`] : []),
    completedAt
      ? `finished in the tracker: ${completedAt}`
      : 'not finished in the tracker within this window',
    ...prs.map((pr) => `PR merged: ${pr.url} (${pr.mergedAt})`),
  ];
}

function runLines({ tasksTouched, outcome, beats }) {
  return [
    ...(tasksTouched.length > 0 ? [`tasks touched: ${tasksTouched.join(', ')}`] : []),
    `outcome: ${outcome}`,
    ...beats
      .filter((beat) => beat.summary)
      .map((beat) =>
        ['•', beat.issue, beat.phase && `[${beat.phase}]`, beat.summary].filter(Boolean).join(' '),
      ),
  ];
}

function roadmapLines({ northStar, digest, orientation }) {
  const bearings = orientation
    .map(({ identifier, bearing, reason }) => {
      const subject = [identifier, bearing].filter(Boolean).join(' — ');
      return [subject, reason].filter(Boolean).join(': ');
    })
    .filter(Boolean);
  return [
    ...(northStar ? [`north star: ${northStar}`] : []),
    ...(digest ? [`roadmap digest: ${digest}`] : []),
    ...bearings.map((text) => `• ${text}`),
  ];
}

function detailLines({ kind, snapshot }) {
  switch (kind) {
    case 'landed':
      return landedLines(snapshot);
    case RUN_SOURCE_KIND:
      return runLines(snapshot);
    case 'status':
      return [`detail: ${snapshot.summary}`];
    case 'roadmap':
      return roadmapLines(snapshot);
    default:
      return [];
  }
}

function renderSlice(slice) {
  // Indenting after the join also covers line breaks inside prose, so a
  // multi-line summary can't be mistaken for the start of another slice.
  return [
    `- id: ${slice.id}  [${slice.kind}, suggested desk: ${slice.desk}, ${slice.timestamp ?? 'undated'}]`,
    `headline seed: ${slice.headline}`,
    ...detailLines(slice),
  ]
    .join('\n')
    .replace(/\r?\n/g, '\n  ');
}

/** Render the model as grounding text for the editor LLM. */
export function formatEditionContext(model) {
  if (!isObject(model)) return 'No workspace activity available.';

  const { counts, sources, weather } = model;
  const lines = [];
  const addSpaced = (text) => lines.push('', text);

  if (model.workspaceName) lines.push(`Workspace: ${model.workspaceName}`);
  lines.push(
    `Window: the last ${model.windowDays} day(s) (${model.window}), ${model.since} → ${model.generatedAt}.`,
  );
  const roadmapCount = counts.roadmap > 0 ? `, ${counts.roadmap} roadmap report(s)` : '';
  lines.push(
    `Activity: ${counts.landed} landed item(s) (work merged or finished in the window), ` +
      `${counts.runs} autopilot run(s), ${counts.status} status update(s) with prose${roadmapCount}.`,
  );

  if (model.sourcesUnread.includes('tracker')) {
    addSpaced(
      'WARNING: the issue tracker could not be read for this window, so landed work may be missing. ' +
        'Do not say nothing landed, and do not call this a slow news day. ' +
        'Say plainly that landed work could not be read.',
    );
  }

  if (model.isQuiet) {
    addSpaced(
      'There is NO activity in this window: no landed work and no runs. This is a genuinely slow news day.',
    );
    return lines.join('\n');
  }

  addSpaced('Source slices (reference these by their exact id in your index sourceRefs):');

  const addGroup = (heading, slices) => {
    if (slices.length === 0) return;
    addSpaced(heading);
    for (const slice of slices) addSpaced(renderSlice(slice));
  };
  addGroup(
    'LANDED IN THIS WINDOW (work merged or finished; lead with these):',
    sources.filter((slice) => slice.kind === 'landed'),
  );
  addGroup(
    'BACKGROUND (runs; context only, never the lead while landed work exists):',
    sources.filter((slice) => slice.kind !== 'landed'),
  );

  if (model.landedOmitted > 0) {
    addSpaced(
      `${model.landedOmitted} more landed item(s) in this window are not listed (the list is capped). ` +
        'Do not treat the list above as the complete set of landed work.',
    );
  }

  if (weather) {
    const cost = sumWords(
      {
        usd: weather.pricedUsd,
        priced: weather.totalCalls - weather.unpricedCalls,
        unpriced: weather.unpricedCalls,
      },
      { fine: true },
    );
    addSpaced(
      `By the numbers: ${weather.totalCalls} AI call(s), ${cost}, ${weather.totalTokens} token(s).`,
    );
  }

  return lines.join('\n');
}
```

I haven't run this. Where the definition left room, I chose the following:

- **Merges without a URL:** each one is kept as its own PR entry, because a missing URL can't show that two merges are the same PR.
- **`completedAt` on landed items:** it is `null` unless the issue counts as finished in the window. A canceled issue, or one completed earlier, never shows a completion date.
- **Run, status and roadmap timestamps:** readable strings pass through unchanged, and Dates or numbers become ISO strings. Junk becomes `null`, so a run with a junk `completedAt` falls back to `dispatchedAt`.
- **Multi-line prose:** line breaks inside summaries are indented with the rest of the slice, so they can't look like a new slice.
- **Unreadable `now`:** `windowRange` and `buildEditionModel` fall back to the current clock instead of throwing.