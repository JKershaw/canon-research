# Harbour snapshot dashboard

Build one self-contained, read-only HTML page that answers, for a saved Harbour workspace snapshot: what is waiting, what needs attention, and what finished recently.

Return only the complete HTML document, starting with `<!doctype html>`. No other text.

## Constraints

- One file. Inline CSS and JavaScript only. No packages, frameworks, fonts, images or other external resources.
- The page makes no network requests of any kind (no fetch, XHR, WebSocket, beacons, remote URLs, `<a href>` to remote sites, or form submission).
- The operator selects a local snapshot file with an `<input type="file" accept=".json,application/json">` that has the id `snapshot-file`. The file is read as text with `FileReader` or `File.text()` and parsed with `JSON.parse`.
- All values from the snapshot are inserted with `textContent` or equivalent text nodes. Never use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` or `eval` with snapshot data.
- Do not render links and do not display URLs from the snapshot.
- Do not display `instanceId`, heartbeat `fields`, or any field not named in "What to show".
- Readable and without horizontal page scrolling at 320 CSS pixels wide; also usable at desktop width. Respect `prefers-color-scheme`.
- Nothing persists: no storage, cookies or service workers.

## Input format: `harbour-dashboard-snapshot/1`

A JSON object:

```json
{
  "format": "harbour-dashboard-snapshot/1",
  "capturedAt": "2026-12-08T10:00:00Z",
  "dispatch": { "items": [ ... ], "total": 36, "truncated": false },
  "heartbeats": { "heartbeats": [ ... ] },
  "workspaceTotals": {
    "capturedAt": "2026-12-08T10:00:02Z",
    "queued": 0,
    "taken": 1,
    "blocked": 0
  }
}
```

`workspaceTotals` is optional. Snapshots without it (all earlier snapshots) stay valid and are shown in list-only mode, described below.

`dispatch` is the unmodified body of `GET /api/proxy/dispatch` and `heartbeats` is the unmodified body of `GET /api/proxy/heartbeats`, both taken at `capturedAt`. The operator builds it like this (the local proxy adds credentials):

```sh
captured=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -sf "$HARBOUR_LOCAL_BASE/api/proxy/dispatch" > dispatch.json
curl -sf "$HARBOUR_LOCAL_BASE/api/proxy/heartbeats" > heartbeats.json
for s in queued taken blocked; do
  curl -sf "$HARBOUR_LOCAL_BASE/api/proxy/dispatch?status=$s&limit=1" > "total-$s.json" || echo null > "total-$s.json"
done
wcaptured=$(date -u +%Y-%m-%dT%H:%M:%SZ)
jq -n --arg t "$captured" --arg w "$wcaptured" --slurpfile d dispatch.json --slurpfile h heartbeats.json \
  --slurpfile q total-queued.json --slurpfile k total-taken.json --slurpfile b total-blocked.json \
  'def n(x): (x[0] | if type=="object" then .total else null end) | if type=="number" and . >= 0 and . == floor then . else null end;
   {format:"harbour-dashboard-snapshot/1",capturedAt:$t,dispatch:$d[0],heartbeats:$h[0],
    workspaceTotals:{capturedAt:$w,queued:n($q),taken:n($k),blocked:n($b)}}' > snapshot.json
```

Each workspace count is the envelope `total` of `GET /api/proxy/dispatch?status=<s>&limit=1`: the number of dispatch items in the whole workspace whose `status` is exactly `<s>`, at `workspaceTotals.capturedAt`. A failed request or a missing or non-integer `total` becomes `null`.

Dispatch item fields used (any may be absent or `null` unless marked required):

| Field | Meaning |
| --- | --- |
| `id` | string, required |
| `promptName` | string title |
| `status` | string, required |
| `stepState`, `runState` | strings |
| `dispatchedAt`, `completedAt`, `stepLastActivityAt` | ISO 8601 timestamps |

Heartbeat entry fields used: `consumerKind` (string), `receivedAt` (ISO 8601), `stale` (boolean).

Ignore all other fields. Unknown extra fields are not an error.

### Invalid input

The input is invalid if: the text is not JSON; the top level is not an object; `format` is not exactly `harbour-dashboard-snapshot/1`; `capturedAt` is not a parseable timestamp; `dispatch.items` is not an array; any item is not an object or lacks a string `id` or string `status`; or `heartbeats.heartbeats` is present and not an array. A missing `heartbeats` object means no heartbeat information.

On invalid input, show a short error message in an element with id `error` (visible, non-empty) that says why, and show no counts or lists from that file. Remove any previously displayed snapshot. On valid input, `#error` is empty or hidden.

A timestamp field that is present but unparseable is not invalid input; treat it as unknown.

A bad `workspaceTotals` never makes the file invalid. If `workspaceTotals` is present but not an object, or its `capturedAt` is missing or unparseable, treat all three workspace counts as unavailable. Each of `queued`, `taken`, `blocked` is available only if it is a nonnegative integer (a JSON number with no fractional part, at least 0); anything else (absent, `null`, negative, fractional, string, boolean) makes that one count unavailable.

## Classification

All ages are measured against `capturedAt`, not the viewer's clock. Compare statuses case-insensitively. Each item falls into exactly one group, checked in this order:

1. **Blocked:** `status`, `stepState` or `runState` equals `blocked`.
2. **Completed:** `status` is `done`, `completed` or `closed`.
3. **Waiting:** `status` is `pending` or `queued`.
4. **Active:** `status` is `taken`, `working` or `running`.
5. **Other:** anything else. Show the count and the status values.

Completed items are **recent** if `completedAt` is known and no more than 24 hours before `capturedAt`; **older** if known and more than 24 hours before; and **completion time unknown** if `completedAt` is missing or unparseable.

Active items have **last activity** from `stepLastActivityAt`. An active item is **quiet** if its last activity is known and more than 15 minutes before `capturedAt`. It has **activity unknown** if `stepLastActivityAt` is missing or unparseable. Unknown activity is never shown as quiet, and quiet is never shown as blocked.

**Latest heartbeat** is the entry with the newest parseable `receivedAt`. Show its `consumerKind`, its age at capture, and "stale" if `stale` is true. If there are no entries with a parseable time, say "No heartbeat recorded".

**Partial list:** if `dispatch.total` is a number greater than `dispatch.items.length`, or `dispatch.truncated` is true, show a visible warning that the counts cover only the supplied N items of M (or "of an unknown total" when `total` is absent). Otherwise show no warning.

## Workspace totals and coverage

There are two different kinds of numbers. Never mix them or label one as the other.

- **Listed counts** (the summary counts above) cover only the items in `dispatch.items`: a page of recent items, possibly not the whole workspace.
- **Workspace counts** come only from `workspaceTotals`: whole-workspace counts of items whose `status` is exactly `queued`, `taken` or `blocked` at `workspaceTotals.capturedAt`. They are not regrouped: workspace `queued` does not include `pending`, and workspace `blocked` counts `status` only, not `stepState` or `runState`.

**Coverage** is one of:

- `workspace`: all three workspace counts are available.
- `partial-totals`: some but not all are available.
- `list-only`: none is available (including `workspaceTotals` absent or invalid).

**Unlisted work:** for each of `queued` and `blocked` whose workspace count is available, compare it with the number of listed items whose `status` (case-insensitive) is exactly that value. If the workspace count is greater, there are unlisted items of that status: show a warning such as "2 queued in workspace, 0 listed" for each such status.

**All-clear rule:** the page may state that nothing is queued or blocked only for the workspace, and only when both workspace `queued` and workspace `blocked` are available and equal 0; that statement names the totals capture time and says it covers `status` only. In every other case the page must not say or imply that nothing is waiting or blocked in the workspace. In particular, when coverage is not `workspace` and the list is partial (as defined above), show a visible note that queued or blocked work outside the listed items may exist and is not counted. Empty listed groups still say "None", but that refers only to the listed items.

## What to show

In this order, after a valid file is chosen:

1. **Snapshot age:** `capturedAt` and how long ago that was relative to the viewer's current clock (e.g. "captured 2026-12-08 10:00 UTC, 5 min ago"). If `capturedAt` is in the future, say so.
2. **Listed counts**, clearly labelled as covering only the listed items, each an integer in an element with the given `data-metric` attribute:
   `waiting`, `active`, `quiet`, `activity-unknown`, `blocked`, `recent-completed` (last 24 h), `older-completed`, `completion-unknown`, `other`, `listed` (items supplied), `total` (the envelope total, or empty if absent).
3. The partial-list warning, in an element with id `partial-warning`, present only when it applies.
4. **Workspace totals**, in an element with id `workspace-totals` that has a `data-coverage` attribute equal to the coverage value. Its heading or text makes clear these are whole-workspace status counts, distinct from the listed counts, and shows `workspaceTotals.capturedAt` when parseable. Inside it, three elements with `data-metric` `ws-queued`, `ws-taken` and `ws-blocked` contain either the integer or exactly the word `unavailable`. In `list-only` coverage, say that only the listed items are counted.
5. The unlisted-work warning, in an element with id `unlisted-warning`, present (visible, non-empty) only when it applies.
6. The all-clear statement, in an element with id `all-clear`, present (visible, non-empty) only when the all-clear rule allows it. The no-coverage note required by the all-clear rule goes in an element with id `coverage-note`, present only when it applies.
7. **Needs attention:** blocked items first, then quiet items, then activity-unknown items. Each row shows the title (`promptName`, or `id` if no title), the reason (Blocked / Quiet for N min / Activity unknown) and, if known, the last-activity age.
8. **Waiting:** title and how long since `dispatchedAt` (or "dispatch time unknown").
9. **Active:** title and last-activity age.
10. **Recently completed (24 h):** title and completion age, newest first.
11. **Latest heartbeat**, in an element with id `heartbeat`.

Every list row is an element with a `data-item-id` attribute equal to the item `id` and a `data-group` attribute with one of `blocked`, `quiet`, `activity-unknown`, `waiting`, `active`, `recent-completed`. Quiet and activity-unknown items appear once in Needs attention and also once in Active (with `data-group="active"`). Empty lists say "None".

Ages are human readable ("45 s", "12 min", "3 h 5 min", "2 d"). Before a file is chosen, explain briefly what to load and that nothing leaves the browser.
