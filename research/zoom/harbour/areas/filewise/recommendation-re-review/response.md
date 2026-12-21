## Surface

This module decides whether a ticket must go back to code review because an open change it is landing has moved since the approving review judged it. It is one entry in the project's list of code-decided routes (`CODE_ROUTES` in `lib/code-routes.js`), which imports it and settles which route wins.

**Export: `reReviewStep(issue, context = {})`**

- `issue`: the ticket. Only `issue.state.type` (a string) is read. The issue, its state or the type may be missing.
- `context`: only `context.trail` is read. It is the ticket's records trail object, in the shape `lib/task-standing.js` produces with `trailOfStanding`, or null/absent when no trail was read. This module passes it on without looking inside it.
- Returns `null` when the route stands aside, otherwise an object with exactly three fields:
  - `step`: `'review'`
  - `codeRoute`: `'re-review'`
  - `why`: a string explaining the reason (exact text under Rules)
- It is synchronous and answers whether the ticket is sent to review again, and why.

**Imports**

- `closeOutDecision` from `./run-closeout-state.js`. Called with one object: `{ trail, ticketState, openFindings }`. Two fields of its result are used: `routesReview` (whether re-review is owed) and `movedPrs` (an array of printable PR references that moved since approval).
- `findingsNotRead` from `./close-out-findings.js`. Called with one string, the reason findings were not read. Its return value is passed as `openFindings`.

**Outside effects:** none. It reads no files, environment variables, comments or PRs, and makes no requests or writes. The PR heads in the trail are refreshed before the trail reaches this module.

## Rules

- If the trail is missing or null, return `null` without asking for a close-out decision.
- Pass `ticketState` as the issue's state type, or `null` when it is unavailable.
- Always pass `openFindings` as the result of `findingsNotRead` called with exactly `the re-review route reads no findings`. Do not read or fetch findings; this is intended, because open findings matter to enforcement and not to this advice.
- The close-out decision's `routesReview` is the only authority. Return `null` when it is falsy and the review step when it is truthy. Do not add checks here for approval, merged PRs, or finished tickets: the decision already covers them, including its exception for a Done ticket whose landing is an audit's notes PR.
- `why` is exactly this text, on one line, with `{PRS}` replaced by the `movedPrs` entries in the order given, joined with a comma and a space: `the latest code review approved this landing, but {PRS} moved since it judged the head: a push the review never saw (close-out's own commits included). Close-out merges only at the head the reviewer approved, so code sends review to judge the new head first.`
- The `why` text starts with a lowercase letter, uses straight apostrophes, and keeps the same wording whether one PR moved or several.
- In `CODE_ROUTES`, this route sits ahead of the blind read route, so that a blind read is never sent for a head nobody has reviewed. The ordering is held there, not in this module.
- The file carries the licence header `SPDX-License-Identifier: AGPL-3.0-or-later` as its first line, in a comment.