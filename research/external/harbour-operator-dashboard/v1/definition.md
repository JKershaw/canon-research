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
  "heartbeats": { "heartbeats": [ ... ] }
}
```

`dispatch` is the unmodified body of `GET /api/proxy/dispatch` and `heartbeats` is the unmodified body of `GET /api/proxy/heartbeats`, both taken at `capturedAt`. The operator builds it like this (the local proxy adds credentials):

```sh
captured=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -sf "$HARBOUR_LOCAL_BASE/api/proxy/dispatch" > dispatch.json
curl -sf "$HARBOUR_LOCAL_BASE/api/proxy/heartbeats" > heartbeats.json
jq -n --arg t "$captured" --slurpfile d dispatch.json --slurpfile h heartbeats.json \
  '{format:"harbour-dashboard-snapshot/1",capturedAt:$t,dispatch:$d[0],heartbeats:$h[0]}' > snapshot.json
```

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

## What to show

In this order, after a valid file is chosen:

1. **Snapshot age:** `capturedAt` and how long ago that was relative to the viewer's current clock (e.g. "captured 2026-12-08 10:00 UTC, 5 min ago"). If `capturedAt` is in the future, say so.
2. **Summary counts**, each an integer in an element with the given `data-metric` attribute:
   `waiting`, `active`, `quiet`, `activity-unknown`, `blocked`, `recent-completed` (last 24 h), `older-completed`, `completion-unknown`, `other`, `listed` (items supplied), `total` (the envelope total, or empty if absent).
3. The partial-list warning, in an element with id `partial-warning`, present only when it applies.
4. **Needs attention:** blocked items first, then quiet items, then activity-unknown items. Each row shows the title (`promptName`, or `id` if no title), the reason (Blocked / Quiet for N min / Activity unknown) and, if known, the last-activity age.
5. **Waiting:** title and how long since `dispatchedAt` (or "dispatch time unknown").
6. **Active:** title and last-activity age.
7. **Recently completed (24 h):** title and completion age, newest first.
8. **Latest heartbeat**, in an element with id `heartbeat`.

Every list row is an element with a `data-item-id` attribute equal to the item `id` and a `data-group` attribute with one of `blocked`, `quiet`, `activity-unknown`, `waiting`, `active`, `recent-completed`. Quiet and activity-unknown items appear once in Needs attention and also once in Active (with `data-group="active"`). Empty lists say "None".

Ages are human readable ("45 s", "12 min", "3 h 5 min", "2 d"). Before a file is chosen, explain briefly what to load and that nothing leaves the browser.
