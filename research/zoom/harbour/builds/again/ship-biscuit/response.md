```js
// lib/ship-biscuit.js
//
// The deterministic model behind "The Ship's Biscuit", a newspaper-style
// edition covering a workspace's recent time window, plus its rendering as
// grounding text for the editor LLM.
//
// No I/O: callers fetch everything and pass it in. The only ambient read is
// the clock, as the default for `now`.

import { toEpochMs } from './utils/time.js';
import { sumWords } from './cost-format.js';
import { stepStateOfLoop } from './step-state.js';

export const WINDOWS = ['day', 'week', 'month'];
export const DEFAULT_WINDOW = 'week';
export const MAX_WINDOW = 'month';
export const OVERSIZED_WINDOWS = ['quarter', 'year', 'all'];
export const WINDOW_DAYS = { day: 1, week: 7, month: 30 };

// Suggested desks: a hint to the editor, not a constraint.
export const DESKS = ['Front Page', 'The Wire', 'Deep Dive', 'The Column', 'Weather'];

// A run slice's kind and its id prefix.
export const RUN_SOURCE_KIND = 'run';

const MAX_SOURCES = 60;
export const MAX_LANDED = 25;
export const MAX_BACKGROUND = MAX_SOURCES - MAX_LANDED;

const LANDED_KIND = 'landed';
const STATUS_KIND = 'status';
const ROADMAP_KIND = 'roadmap';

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

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const asArray = (value) => (Array.isArray(value) ? value : []);

const objectsIn = (value) => asArray(value).filter(isObject);

const orNull = (value) => (value === undefined || value === '' ? null : value);

const hasId = (value) => value !== undefined && value !== null && value !== '';

const numberOrZero = (value) => (Number.isFinite(value) ? value : 0);

const isNonEmptyString = (value) => typeof value === 'string' && value !== '';

const toIso = (ms) => new Date(ms).toISOString();

function clampText(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function trimmedOrNull(value) {
  return typeof value === 'string' ? value.trim() || null : null;
}

// Code-unit order rather than localeCompare, so output never depends on locale.
function compareText(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Epoch ms of a timestamp inside the inclusive range, else null. */
function msInRange(value, sinceMs, nowMs) {
  const ms = toEpochMs(value);
  return ms !== null && ms >= sinceMs && ms <= nowMs ? ms : null;
}

/** A timestamp for the model: strings as given, others as ISO, junk as null. */
function stamp(value) {
  const ms = toEpochMs(value);
  if (ms === null) return null;
  return typeof value === 'string' ? value : toIso(ms);
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

/** Clamp a requested window key to an allowed one. */
export function resolveWindow(requested) {
  if (typeof requested !== 'string') return DEFAULT_WINDOW;
  const key = requested.trim().toLowerCase();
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

/** Join merges to tracker completions in the window, one item per issue. */
export function landedInWindow({ merges = [], issues = [], since, now } = {}) {
  const sinceMs = toEpochMs(since);
  const nowMs = toEpochMs(now);
  if (sinceMs === null || nowMs === null) return [];

  const issuesById = new Map();
  for (const issue of objectsIn(issues)) {
    if (isNonEmptyString(issue.identifier) && !issuesById.has(issue.identifier)) {
      issuesById.set(issue.identifier, issue);
    }
  }

  const entries = new Map();
  const entryFor = (identifier) => {
    let entry = entries.get(identifier);
    if (!entry) {
      entry = { prs: [], seenUrls: new Set(), completedMs: null, time: -Infinity };
      entries.set(identifier, entry);
    }
    return entry;
  };

  for (const merge of objectsIn(merges)) {
    if (!isNonEmptyString(merge.issueIdentifier)) continue;
    const ms = msInRange(merge.mergedAt, sinceMs, nowMs);
    if (ms === null) continue;

    const entry = entryFor(merge.issueIdentifier);
    // A repeated PR is not listed twice, but still counts towards recency.
    entry.time = Math.max(entry.time, ms);

    const url = typeof merge.prUrl === 'string' ? merge.prUrl : '';
    // Merges without a URL cannot be told apart, so none is called a repeat.
    if (url !== '') {
      if (entry.seenUrls.has(url)) continue;
      entry.seenUrls.add(url);
    }
    entry.prs.push({ url, ms });
  }

  for (const [identifier, issue] of issuesById) {
    // Literally 'completed': broader helpers admit canceled and duplicate.
    if (issue.state?.type !== 'completed') continue;
    const ms = msInRange(issue.completedAt, sinceMs, nowMs);
    if (ms === null) continue;

    const entry = entryFor(identifier);
    entry.completedMs = ms;
    entry.time = Math.max(entry.time, ms);
  }

  return [...entries]
    .map(([identifier, { prs, completedMs, time }]) => ({
      identifier,
      title: trimmedOrNull(issuesById.get(identifier)?.title),
      prs: prs
        .sort((a, b) => b.ms - a.ms || compareText(a.url, b.url))
        .map(({ url, ms }) => ({ url, mergedAt: toIso(ms) })),
      merged: prs.length > 0,
      finished: completedMs !== null,
      completedAt: completedMs === null ? null : toIso(completedMs),
      time,
    }))
    .sort((a, b) => b.time - a.time || compareText(a.identifier, b.identifier));
}

// ---------------------------------------------------------------------------
// Slices
// ---------------------------------------------------------------------------

function landedOutcome({ merged, finished }) {
  if (finished && merged) return 'finished, and its PR merged';
  return finished ? 'finished' : 'its PR merged';
}

function landedSlice(item) {
  const { identifier, title, prs, merged, finished, completedAt, time } = item;
  return {
    id: `${LANDED_KIND}:${identifier}`,
    kind: LANDED_KIND,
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
  const loops = objectsIn(run.loops);
  const states = loops.map((loop) => stepStateOfLoop(loop)?.state ?? null);
  const outcome = runOutcome(states);

  const seedIssue = run.seedIssue || loops[0]?.issueIdentifier || null;
  const seedLoop = seedIssue
    ? loops.find((loop) => loop.issueIdentifier === seedIssue)
    : undefined;
  const seedTitle = trimmedOrNull(seedLoop?.issueTitle);

  const dispatchedAt = stamp(run.dispatchedAt);
  const completedAt = stamp(run.completedAt);

  return {
    id: `${RUN_SOURCE_KIND}:${run.runId}`,
    kind: RUN_SOURCE_KIND,
    desk: 'The Wire',
    headline: clampText(runHeadline(seedIssue, seedTitle, outcome), SHORT_TEXT),
    timestamp: completedAt ?? dispatchedAt,
    weight: 3,
    snapshot: {
      runId: run.runId,
      seedIssue,
      seedTitle,
      tasksTouched: [...asArray(run.tasksTouched)],
      outcome,
      dispatchedAt,
      completedAt,
      runtime: orNull(run.telemetry?.runtime),
      beats: loops.slice(0, MAX_BEATS).map((loop, index) => ({
        issue: orNull(loop.issueIdentifier),
        title: trimmedOrNull(loop.issueTitle),
        phase: loop.promptName || loop.stage || null,
        state: states[index],
        summary: clampText(loop.agentSummary, LONG_TEXT),
      })),
    },
  };
}

function statusSlice(item) {
  const task = orNull(item.taskIdentifier);
  const action = orNull(item.action);
  const status = orNull(item.status);
  const timestamp = stamp(item.timestamp);
  const headline =
    (task ? `${task}: ` : '') + (action || 'update') + (status ? ` (${status})` : '');

  return {
    id: `${STATUS_KIND}:${item.id}`,
    kind: STATUS_KIND,
    desk: 'Deep Dive',
    headline: clampText(headline, SHORT_TEXT),
    timestamp,
    weight: 2,
    snapshot: {
      statusId: item.id,
      taskIdentifier: task,
      action,
      status,
      summary: clampText(item.summary, LONG_TEXT),
      timestamp,
    },
  };
}

function roadmapSlice(report) {
  const northStar = clampText(report.northStar, SHORT_TEXT);
  const generatedAt = stamp(report.generatedAt);
  const headline = northStar
    ? `The roadmap, measured against "${northStar}"`
    : 'The roadmap, re-read';

  return {
    id: `${ROADMAP_KIND}:${report.id}`,
    kind: ROADMAP_KIND,
    desk: 'Deep Dive',
    headline: clampText(headline, SHORT_TEXT),
    timestamp: generatedAt,
    weight: 2,
    snapshot: {
      reportId: report.id,
      generatedAt,
      northStar,
      digest: clampText(report.narrative?.digest, LONG_TEXT),
      technical: clampText(report.narrative?.technical, LONG_TEXT),
      product: clampText(report.narrative?.product, LONG_TEXT),
      orientation: objectsIn(report.orientation)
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

/** Newest first, then id ascending; undated slices go last. */
function sortSlices(slices) {
  return slices
    .map((slice) => ({ slice, ms: toEpochMs(slice.timestamp) ?? -Number.MAX_VALUE }))
    .sort((a, b) => b.ms - a.ms || compareText(a.slice.id, b.slice.id))
    .map(({ slice }) => slice);
}

function buildWeather(llmStats) {
  const totalCalls = numberOrZero(llmStats?.totalCalls);
  if (totalCalls <= 0) return null;
  return {
    totalCalls,
    pricedUsd: numberOrZero(llmStats.pricedUsd),
    unpricedCalls: numberOrZero(llmStats.unpricedCalls),
    totalTokens: numberOrZero(llmStats.totalTokens),
    byFeature: asArray(llmStats.byFeature).slice(0, MAX_FEATURES),
  };
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

/** Build the edition model from already-fetched workspace data. */
export function buildEditionModel(input = {}) {
  const {
    window: requestedWindow,
    now: requestedNow,
    workspaceName,
    merges,
    issues,
    sourcesUnread: unread,
    runs,
    agentStatusItems,
    llmStats,
    roadmapReport,
  } = input ?? {};

  const { window, since, now, days } = windowRange(requestedWindow, requestedNow);
  const sinceMs = since.getTime();
  const nowMs = now.getTime();
  const inWindow = (value) => msInRange(value, sinceMs, nowMs) !== null;

  const allLanded = sortSlices(
    landedInWindow({ merges, issues, since, now }).map(landedSlice),
  );
  const landed = allLanded.slice(0, MAX_LANDED);

  const runSlices = objectsIn(runs)
    .filter(
      (run) => hasId(run.runId) && (inWindow(run.dispatchedAt) || inWindow(run.completedAt)),
    )
    .map(runSlice);

  const statusSlices = objectsIn(agentStatusItems)
    .filter(
      (item) =>
        hasId(item.id) && inWindow(item.timestamp) && clampText(item.summary, LONG_TEXT) !== '',
    )
    .map(statusSlice);

  // The caller passes the newest saved report whatever its age. Without this
  // check, one old report would stop every edition from being quiet.
  const roadmapSlices =
    isObject(roadmapReport) && hasId(roadmapReport.id) && inWindow(roadmapReport.generatedAt)
      ? [roadmapSlice(roadmapReport)]
      : [];

  const background = sortSlices([...runSlices, ...statusSlices, ...roadmapSlices]).slice(
    0,
    MAX_BACKGROUND,
  );

  // Each group has its own cap, so background can never crowd out landed work.
  const sources = [...landed, ...background];
  const countOf = (kind) => sources.filter((slice) => slice.kind === kind).length;
  const sourcesUnread = [...new Set(asArray(unread).filter(isNonEmptyString))];

  return {
    window,
    windowDays: days,
    since: since.toISOString(),
    generatedAt: now.toISOString(),
    workspaceName: clampText(workspaceName, SHORT_TEXT),
    // An unread source means we don't know the window was quiet.
    isQuiet: sources.length === 0 && sourcesUnread.length === 0,
    counts: {
      landed: landed.length,
      runs: countOf(RUN_SOURCE_KIND),
      status: countOf(STATUS_KIND),
      roadmap: countOf(ROADMAP_KIND),
      total: sources.length,
    },
    landedOmitted: allLanded.length - landed.length,
    sourcesUnread,
    sources,
    weather: buildWeather(llmStats),
  };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function landedDetails(snapshot) {
  const lines = [];
  if (snapshot.title) lines.push(`title: ${snapshot.title}`);
  lines.push(
    snapshot.finished
      ? `finished in the tracker: ${snapshot.completedAt}`
      : 'not finished in the tracker within this window',
  );
  for (const pr of asArray(snapshot.prs)) {
    lines.push(`PR merged: ${pr.url} (${pr.mergedAt})`);
  }
  return lines;
}

function runDetails(snapshot) {
  const lines = [];
  const tasks = asArray(snapshot.tasksTouched);
  if (tasks.length > 0) lines.push(`tasks touched: ${tasks.join(', ')}`);
  lines.push(`outcome: ${snapshot.outcome}`);
  for (const beat of asArray(snapshot.beats)) {
    if (!beat.summary) continue;
    const phase = beat.phase ? `[${beat.phase}]` : '';
    lines.push(['•', beat.issue, phase, beat.summary].filter(Boolean).join(' '));
  }
  return lines;
}

function roadmapDetails(snapshot) {
  const lines = [];
  if (snapshot.northStar) lines.push(`north star: ${snapshot.northStar}`);
  if (snapshot.digest) lines.push(`roadmap digest: ${snapshot.digest}`);
  for (const { identifier, bearing, reason } of asArray(snapshot.orientation)) {
    const subject = [identifier, bearing].filter(Boolean).join(' — ');
    const text = [subject, reason].filter(Boolean).join(': ');
    if (text) lines.push(`• ${text}`);
  }
  return lines;
}

function sliceDetails({ kind, snapshot }) {
  const data = snapshot ?? {};
  switch (kind) {
    case LANDED_KIND:
      return landedDetails(data);
    case RUN_SOURCE_KIND:
      return runDetails(data);
    case STATUS_KIND:
      return [`detail: ${data.summary}`];
    case ROADMAP_KIND:
      return roadmapDetails(data);
    default:
      return [];
  }
}

function renderSlice(slice) {
  const { id, kind, desk, timestamp, headline } = slice;
  // Split after joining, so multi-line prose stays indented inside its slice.
  const body = [`headline seed: ${headline}`, ...sliceDetails(slice)]
    .join('\n')
    .split(/\r?\n/)
    .map((line) => `  ${line}`);
  return [
    `- id: ${id}  [${kind}, suggested desk: ${desk}, ${timestamp || 'undated'}]`,
    ...body,
  ];
}

function weatherLine({ totalCalls, pricedUsd, unpricedCalls, totalTokens }) {
  const cost = sumWords(
    { usd: pricedUsd, priced: totalCalls - unpricedCalls, unpriced: unpricedCalls },
    { fine: true },
  );
  return `By the numbers: ${totalCalls} AI call(s), ${cost}, ${totalTokens} token(s).`;
}

/** Render the model as grounding text for the editor LLM. */
export function formatEditionContext(model) {
  if (!isObject(model)) return 'No workspace activity available.';

  const counts = model.counts ?? {};
  const landedCount = counts.landed ?? 0;
  const runCount = counts.runs ?? 0;
  const statusCount = counts.status ?? 0;
  const roadmapPart = counts.roadmap > 0 ? `, ${counts.roadmap} roadmap report(s)` : '';

  const lines = [];
  if (model.workspaceName) lines.push(`Workspace: ${model.workspaceName}`);
  lines.push(
    `Window: the last ${model.windowDays} day(s) (${model.window}), ${model.since} → ${model.generatedAt}.`,
    `Activity: ${landedCount} landed item(s) (work merged or finished in the window), ` +
      `${runCount} autopilot run(s), ${statusCount} status update(s) with prose${roadmapPart}.`,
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

  const sources = objectsIn(model.sources);
  const groups = [
    {
      heading: 'LANDED IN THIS WINDOW (work merged or finished; lead with these):',
      slices: sources.filter((slice) => slice.kind === LANDED_KIND),
    },
    {
      heading:
        'BACKGROUND (runs; context only, never the lead while landed work exists):',
      slices: sources.filter((slice) => slice.kind !== LANDED_KIND),
    },
  ];
  for (const { heading, slices } of groups) {
    if (slices.length === 0) continue;
    lines.push('', heading);
    for (const slice of slices) lines.push('', ...renderSlice(slice));
  }

  if (model.landedOmitted > 0) {
    lines.push(
      '',
      `${model.landedOmitted} more landed item(s) in this window are not listed (the list is capped). ` +
        'Do not treat the list above as the complete set of landed work.',
    );
  }

  if (model.weather) lines.push('', weatherLine(model.weather));

  return lines.join('\n');
}
```

I haven't run this or tested it against the project. These are the choices I made where the definition was open:

- **PRs without a URL:** each one is kept, because two merges with no URL can't be shown to be the same PR.
- **Timestamps in run, status and roadmap slices:** strings pass through as given, Dates and numbers become ISO strings, and unparseable values become `null`. A run with a junk `completedAt` therefore falls back to `dispatchedAt`.
- **Multi-line prose:** continuation lines are indented too, so a summary containing newlines can't look like a new slice.
- **Sorting:** text ties use plain code-unit order, not locale order, so output is the same on every machine.
- **Invalid `now`:** `windowRange` and `buildEditionModel` fall back to the current clock. `landedInWindow` returns `[]`, as specified.