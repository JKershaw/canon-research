## Surface

This module decides which dispatch rows make up the cost of one lineage (one step's run of dispatches), and which issue that lineage counts under. Every cost reader takes its answer from here, so a model call's cost lands under at most one issue. It is an ES module with two named exports and no default export.

**`byDispatchOrder(a, b)` → `number`**
- Takes two rows, reading only `dispatchedAt` from each.
- Returns `-1`, `0` or `1`, for use as an `Array#sort` comparator.
- It is the single definition of the order in which a lineage's dispatches sort. Other readers that list dispatches reuse it.

**`groupLineageMembership(rows)` → `Map<string, Lineage>`**
- Takes an array of dispatch rows, formatted or raw. This module itself reads `dispatchedAt`, `kind` and `issueIdentifier`; the imported step rule reads whatever else it needs.
- Groups the member rows by step and returns a Map keyed by anchor. Each value is an object with exactly these fields:
  - `anchor: string`: the step key, same as the Map key.
  - `members: Array<Object>`: the original row objects, not copies, in dispatch order.
  - `issueIdentifier: string | null`: the issue the lineage counts under.
  - `start: number | null`: the earliest member's dispatch time in epoch milliseconds.

**Outside effects:** none. It reads and writes no files, collections, environment variables or requests.

**Imports from the project** (these are the only two):
- `./utils/time.js`: `toEpochMs(value)` converts a row's `dispatchedAt` to epoch milliseconds, giving null or undefined when there is no usable time.
- `./step-state.js`:
  - `isMember(row)` returns whether the row counts as a member: its `status` is `'taken'` and it is not a Home-Stop abort row (`abort`).
  - `stepKeyOf(row)` returns the key of the step the row belongs to, or `null` if it has none. The key is the stored step id; for a wake, its target's step; otherwise the row's own id.

## Rules

- Membership and step key come only from `isMember` and `stepKeyOf`. Do not restate or adjust either rule here, not even with a simple "step id, else row id" fallback, because that disagrees with the shared rule on some wakes and older rows.
- `./step-state.js` must not import from this module.
- Earlier `dispatchedAt` sorts first, and a row with no dispatch time sorts last.
- Two rows with the same time, or both without a time, compare as `0` and so keep their input order.
- Null or undefined entries in `rows` are skipped silently.
- A member row whose step key is `null` is dropped silently.
- A lineage with no members does not appear in the result. Queued, cancelled, expired and abort rows therefore never create an entry.
- `issueIdentifier` comes from the first member in dispatch order that has a non-empty `issueIdentifier` and whose `kind` is not `'wake'`. It is `null` if there is none.
- A wake row never supplies the issue, even when it is the earliest member or the only one carrying an identifier. It still counts as a member and can still set `start`.
- Members of one lineage may carry different issue identifiers. All of them still count under the one chosen issue, and the rows are not split or altered.
- `start` is `null` only when no member has a dispatch time.
- Rows are not deduplicated: a row passed twice appears twice in `members`. Passing each row once is the caller's responsibility.
- Rows are grouped by step key regardless of the batch they came from, so callers may pass several batches joined into one flat list.
- The input array and its rows are never mutated or reordered.
- The Map iterates lineages in the order their first member appears in the input, not by start time.