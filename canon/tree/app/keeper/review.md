# Review

How a project stands, as one snapshot that the window, the command, a page on its own and any AI get alike, so that they can be compared number for number, and how two versions of a project compare. All of this is firm, except for the wording. A reference in brackets, such as (S1), names the requirement of the proposal of 25 December 2026 that a line serves.

## The snapshot

- `review` is asked as in [Asking and doing](../service.md), and changes nothing in the project, also when it is asked for the first time. (U1, S4)
- It answers one object: `{ snapshot, project, versions, totals, works, fails, unclear, untried, stale, conflicting, gaps, decisions, working, spend, unknown }`. (S1, S4)
- `snapshot` is `{ id, taken, revision, dirty, app }`. `revision` is the full git commit that the project's folder is at, or `null` if it isn't in git. `dirty` is true if there are changes that aren't committed, and `null` without git. `app` is the version of Canon, as `canon --version` prints it, and `taken` the time. (S4, D3)
- `id` is the SHA-256 of the object written as JSON with `snapshot.id` and `snapshot.taken` left out. So the same state of a project has the same `id` whenever and wherever it is taken, and two answers with the same `id` say the same. (S4)
- `project` is `{ name, first }`. It holds no folder, no user name and nothing else about this computer. (O3)
- `versions` is `{ working, proposed }`. `working` is the revision of the last commit. `proposed` lists the pages that have changed since that commit, also those that were removed or renamed, as `[{ page }]`, and is empty when there are none. (D2)
- Every line of a page that belongs to a part or to the whole is in exactly one of `works`, `fails`, `unclear`, `untried`, `stale` and `conflicting`. `works` are the true ones and those that were accepted, `fails` those that aren't true, `unclear` those that nobody could tell, `untried` those that nobody has tried, `stale` those that would be tried again because something changed, and `conflicting` those whose evidence disagrees, as below. (U2)
- `totals` is `{ lines, works, fails, unclear, untried, stale, conflicting }`, the number in each list, and `lines` is their sum. For each part, `lines` is the same as in `canon status` at the same moment, and so is each count but for the lines in `conflicting`. Each of those has `last`, the list that its last answer alone would have put it in, so that the two can be compared. (S4)
- Each line is `{ ref, part, number, page, text, firm, answer, by, when, saw, revision, observations }`. `ref` is `PART:NUMBER`, as `canon answer` takes it, with the project's name for the whole. `answer`, `by`, `when`, `saw` and `revision` are those of the last observation. A line in `untried` has them as `null`, because nothing counts for what is in use. Its `observations` still hold any earlier ones, each superseded, and `why` says either that nobody has ever tried it and there is no evidence, or that only an earlier build was tried and when. A stale line's `why` says what changed. (U2, U3)
- `gaps` are the most consequential differences, at most five, as `ref`s: firm lines that aren't true first, then other lines that aren't true, then conflicting lines, then those that nobody could tell, then stale firm lines that were last seen failing, then other stale firm lines, each in the order of the parts in `canon.json`. (S1, U4)
- `working` are the jobs that are going on, each `{ number, kind, part, started, dispatch }`, with `dispatch` `null` if it isn't a Harbour job. (S1)
- `spend` is `{ reported, left, limit }`. `reported` is what the workers said it cost, in dollars, `left` what may still be spent according to `canon budget`, and `limit` is `"none"` if no budget is set. Neither is an amount charged to anyone. (B5)
- `unknown` lists, in plain words, what the snapshot can't know: always the Harbour or subscription allowance that is left, for each part whose workers didn't tell their cost that part, and how many lines have evidence whose revision wasn't recorded. (B5, U2)

## Why an answer counts

- Every answer that was ever given to a line with these words is kept, the old ones too, and a new answer never replaces an old one in the record. (U2, U3)
- Each line's `observations` are all of them, the oldest first, each `{ answer, by, source, revision, when, basis, saw, superseded }`. `answer` is `yes`, `no`, `unclear` or `accepted`. (U2)
- `source` says where it came from, such as `check 78`, `build 71` or `owner`. `basis` says in words why it counts, such as "tried by a checker who didn't build it", "the builder's own try", "the owner's own answer" or "accepted by the owner: WHY". (U2, B2)
- When an answer is written, by a check, by a build's own try, or with `canon answer` or `canon accept`, the commit that the project's folder is at is written with it as `revision`, and whether it had changes not committed as `dirty`. Without git both are `null`. (U2, D3)
- What a record doesn't hold stays `null` and is shown as "not recorded". Nothing is guessed: an answer from an earlier version of the app has no revision, and keeps none. (U2)
- An observation is `superseded` when a later one was made on a later build of the same part, or, for the whole, on a later revision. It stays in the list, marked so, with `by` what superseded it. An answer that names no build, like the owner's before anything was built, isn't superseded by a new build alone, only by a later observation on a later build; until then it counts for the build in use, as `canon status` counts it, and it is never shown as superseded while it counts. A line whose only answers about the build in use agree is in the list of that answer, and the superseded ones don't make it conflicting. (U3)
- Two observations that aren't superseded and that disagree, one that it works and one that it doesn't or that nobody could tell, make the line `conflicting`, whichever of them came last. Being newer doesn't make an answer win. An acceptance is a decision and not an observation that disagrees. (U2)
- All of this is in `.canon/answers.json`, so closing the app and opening the project again gives the same observations, states and `id`. A record from an earlier version is read as it is. (U2)

## Decisions

- `decisions` are what is the owner's to decide, as `canon decide` lists it, each `{ number, question, options, recommended, reason, continues, about }`. `options` are `{ letter, text }`. (S3)
- `recommended` is the letter of the answer that the sorter recommends, `reason` its reason in its own words, and `continues` what can go on without an answer. Each is `null` when there is none. Nothing is made up for them. (S3, U4)
- The sorter is asked for these three with each thing it puts to the owner, as [What to say](../../process/messages.md) says, and `decide.json` keeps them beside the thing. A thing that has none, also one from before, still shows its question and answers. (S3)
- `about` are the `ref`s of the lines that it is about, as far as they are known. (S3)

## Two versions side by side

- `compare` is asked with `{ from, to }`, and changes nothing. Each side is `agreed`, the pages as they are in the last commit, `proposed`, the pages as they are in the folder now, a git revision of the project, or a snapshot that `review` gave, as an object. Without them `from` is `agreed` and `to` is `proposed`. (S2, D2)
- For `agreed` and a revision, the states and observations of a side are those in `.canon/` of that commit, and for `proposed` those in the folder now. A side that is a snapshot brings its own. (S2, E2)
- It answers `{ from, to, counts, pages, behaviour, evidence, disagreements, unknowns }`. Neither side is replaced, written or put in use by it. (D2, E3)
- `from` and `to` each say what they are: `{ kind, revision, dirty, snapshot, built, parts, label }`. `snapshot` is the `id` of the snapshot that belongs to that side, or `null`. `built` is `true` when, for every part, a build that that side's `.canon/` records was made from that side's pages as they are there, `"partly"` when that is so for some parts, and `false` when for none. That `.canon/` is the commit's for `agreed` and a revision, the folder's for `proposed`, and for a snapshot what it says. `parts` lists each part with whether it was built from them. The `label` says it in words: for `proposed` that isn't built, "Proposed, not built yet, so nothing can be known about how it behaves."; for any other side that isn't built, "Not built from these pages, as far as its record shows, so how it behaves can't be known from it."; and when it is partly built, which parts were built from these pages, as far as its record shows. (S2, D2)
- `pages` holds, for each page on either side, `{ page, change, lines }`, where `change` is `added`, `removed`, `edited` or `unchanged`, and each line is `{ change, was, is, ref }`, with the same four. A line that stands where another one stood, between the same neighbours, is `edited`, with both words. `counts` gives the number of lines of each of the four. (S2)
- `behaviour` lists the lines whose state is another one on the two sides, such as works on one and fails on the other, each `{ ref, was, is }`. (E2)
- `evidence` lists the lines that have observations on one side that the other doesn't have, each `{ ref, added, removed }`. (E2)
- `disagreements` are the lines that are conflicting on either side. `unknowns` say in words what can't be compared: a side that isn't built, lines that nobody tried on one side or both, and evidence without a revision. (U2, E2)
- Colour is never the only sign of a difference: each says in words what it is. (S2)
