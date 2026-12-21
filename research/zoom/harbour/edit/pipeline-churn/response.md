## Surface

A pure, network-free analysis of one ticket's dispatches. It labels each dispatch with the cause that produced it (stage path or a kind of extra), attributes wakes, measures time, and rolls the results up across tickets. `scripts/pipeline-churn.mjs` does all the fetching. This module reads and writes nothing outside its arguments and does not mutate them.

**Input: ticket**
- `identifier`: string.
- `rows`: array of dispatch rows. Fields used:
  - `id`, `kind`, `status`, `dispatchedAt`, `completedAt`, `closedAt`
  - `followUpTo`: id of another row
  - `feedback`: array of `{timestamp, message}`
  - `promptHead`: optional, first line of the prompt. The script happens to fill it only for `custom` rows, but it is honoured on any row that has it.
- `questions`: optional array of `{id, asks, options, runId, raisedAt, resolvedAt, outcome}`. `resolvedAt` is null while the question is open.
- `verdicts`: optional, either `{measured: true, taskId, verdicts: [...]}` or `{measured: false, reason}`. Absent means not read.

**Exports**
- `WAKE_MATCH_MS` = 60000.
- `ABORTED_EARLY_MS` = 120000.
- `FIRST_PASS_KINDS`: Set of `research`, `design`, `spike`, `scoping`, `context`, `triage`, `bug`, `look-into`, `survey-task`, `survey-place`.
- `CAUSES`: object of cause key → `{label, defaultReading}`; the full table is under Rules.
- `taskHead(row)` → string. The first line of the row's task prompt, or `''`.
- `ownSegment(row)` → `{startMs, endMs, wallMs, marker, text}`. The row's own turn, from dispatch to its first wake marker. The first four may be null; `text` is the marker entry's message or `''`.
- `markerEntries(row)` → `[{t, marker, text}]`. Every wake marker at or after dispatch, oldest first.
- `workerSpanMs(row)` → number or null. Dispatch to the end of the lineage, including parked time.
- `longestStallMs(row, untilMs = Infinity)` → number. Longest reported tool stall inside the window, 0 if none.
- `classifyTicket(ticket)` → `{identifier, total, entries, rulings, personWaitMs}`.
  - `entries`: one per row, in dispatch order: `{id, kind, status, dispatchedAt, cause, note, ownerId, wallMs, stalledMs, afterFirstImplementation}`. `note` and `ownerId` default to null.
  - `rulings`: one per question, in input order: `{decisionId, question, outcome, raisedAt, resolvedAt, waitMs, raisedByKind, raisedByStage, openAtRaise}`. The times are ISO strings or null; `openAtRaise` is an array of decision ids.
- `summarizeChurn(tickets = [])` takes `classifyTicket` results → `{tickets, dispatches, extraOverStagePath, byCause, rulings, personWaitMs}`.
  - `tickets` and `dispatches` are counts.
  - `byCause`: array of `{cause, label, defaultReading, dispatches, wakes, wallMs, stalledMs, tickets}`, where `tickets` maps identifier → number of dispatches.
  - `rulings`: all tickets' ruling rows, flattened, each with `identifier` added.
- `__internal` = `{rulingEvents, POST_DEPLOY_TEXT, MERGE_HELD_TEXT}`, for tests.
  - `rulingEvents(questions)` → `[{decisionId, question, labels, loopId, raisedMs, resolvedMs, outcome}]`, from `id`, `asks`, `options`, `runId`, `raisedAt`, `resolvedAt`, `outcome`. Missing values become null, except `question` → `''` and `labels` → `[]`. `labels` keeps only non-empty string options. Missing `questions` gives `[]`.
  - The other two are regular expressions, given under Rules.

**Imports**
- `./dispatch-terminal.js`: `wakeMarkerOf(feedbackEntry)` returns the entry's wake marker name (`done`, `failed`, `aborted`, `blocked`, `pending`) or a falsy value. It takes the whole entry, not the message, and ignores child agents' markers. Use it for all marker detection.
- `./utils/time.js`: `toEpochMs(value)` returns epoch milliseconds or null. Use it for every timestamp.
- `./prompts/blind-read-words.js`: `BLIND_READ_KIND`, the kind string of a blind-read dispatch.
- `./records/verdict-facts.js`:
  - `VERDICT_JUDGEMENTS`, of which `.review` and `.planReview` are used.
  - `verdictCoverageAt(dispatchedAt)` → `{covered, reason}`, whether verdict records cover work of that date.
  - `verdictsInWindow(verdicts, {judgement, from, to})` → matching verdicts, each with `id`, `outcome`, `at`. `from` and `to` are raw `dispatchedAt` values; `to` may be null.

## Rules

**Cause table (verbatim)**

| key | label | defaultReading |
|---|---|---|
| `stage-path` | stage path (autopilot, first implementation, its leftover step, review, a blind read per change, close-out) | needed |
| `first-pass-stage` | first research / design / plan / plan-review | needed |
| `plan-rejected` | plan sent back by plan-review (re-plan + re-review) | judge per finding |
| `review-changes` | review asked for changes (fix round + re-review) | judge per finding |
| `fixes-outside-close-out` | fix round after an Approve (close-out owns those fixes) | avoidable |
| `ci-red` | CI red on the PR | needed |
| `ci-wake-worker` | CI-finished wake to a worker parked on its own PR | needed |
| `ci-wake-orchestrator` | CI-finished wake to an autopilot parked on a child | avoidable |
| `ruling-resume` | resume after a ruling was answered | judge per ruling |
| `close-out-held` | close-out held, then re-dispatched | judge per hold |
| `stall-recovery` | worker went quiet: probe, abort or re-dispatch | avoidable |
| `aborted-before-work` | dispatch aborted before doing work (misroute or duplicate) | avoidable |
| `concurrent-duplicate` | a second live session of the same stage | avoidable |
| `audit` | retrospective audit | orchestrator choice |
| `operator-follow-up` | other custom dispatch (operator note or probe) | judge per row |
| `repeat-stage` | a stage repeated with no verdict asking for it | judge per row |
| `unattributed-wake` | wake no row explains | unknown |
| `not-measured` | verdict not read from records (before the cutover, or no verdict record in the window) | unknown |

**Row measurements**
- `taskHead` returns `promptHead` whenever it is a non-empty string, whatever the row's kind and even if the row has no kind, dispatch time or feedback.
- Otherwise `taskHead` uses the first feedback entry, in given order, that is at or after dispatch and whose message has this shape, and returns its `<head>`. If there is none it returns `''`.
  - The message starts with `[started]`. Any other text may follow on that same line.
  - The very next line starts with `Task: <name> — "<head>"`, with an em dash between spaces and straight double quotes. Any text may follow the closing quote, on that line or on later lines.
  - `<name>` ends at the first ` — "` on the line. `<head>` runs from there to the last `"` on the line, so it may itself contain quotes.
- When the dispatch time is known, feedback without a timestamp is ignored by `taskHead` and `ownSegment`. `markerEntries` always ignores it.
- `ownSegment` sorts feedback by time and ends at the first wake marker at or after dispatch, even a `pending` or `blocked` one.
- With no marker, only a row with status `aborted` gets an end: `completedAt`, else `closedAt`, with marker `aborted` and empty text. Any other unmarked row has null end, wall time and marker, because `completedAt` on wake and custom rows is the lineage's end.
- `workerSpanMs` ends at `completedAt`, else `closedAt`, else the latest feedback timestamp. It is never negative, and is null if either end is unknown.
- `longestStallMs` reads messages starting `[stalled?] no tool activity for ` followed by a duration such as `1h 2m 3s`, each part optional. It counts a heartbeat only if it falls between dispatch and `untilMs` inclusive and its stretch began at or after dispatch.
- An entry's `wallMs` is `workerSpanMs` for a worker with no `followUpTo`, and the own segment's `wallMs` for everything else.
- An entry's `stalledMs` is measured up to the own segment's end, or to dispatch plus the entry's `wallMs` (0 if null) when there is no end.

**General classification**
- Kinds `autopilot`, `wake` and `custom` are orchestration. Every other kind is a worker.
- Rows are processed in `dispatchedAt` order, with a missing time sorting as 0. Workers are classified first, then customs, then autopilots, then wakes.
- Row ids in notes are cut to their first 8 characters (written `<id8>` below).

**Workers: checks that come before the per-stage rules, first match wins**
1. Status `aborted` with own-segment wall time (null counts as 0) of at most `ABORTED_EARLY_MS`: `aborted-before-work`, note `<kind> aborted after <N>s`, rounded to whole seconds.
2. Kind `leftover`: always `stage-path`, note `leftover step`, even though it follows up into another worker.
3. Blind read: `stage-path` the first time, `repeat-stage` if one was already seen. The note is `blind read` either way.
4. `followUpTo` names a worker row on this ticket: `stall-recovery`, note `follow-up into <kind> <id8>`.
5. A strictly earlier row of the same kind is still live: `concurrent-duplicate`, note `<kind> <id8> still live`, naming the earliest such row. Live means its own segment has no end or ends after this dispatch, its status is not `aborted`, and its own-segment marker is not `blocked`.

- An `aborted-before-work` row does not count as its stage having been seen. Every other worker row does.
- Rows caught by checks 1, 4 or 5 never become the "previous" implementation, review, plan-review or close-out used below, do not count as an implementation since the last review, and do not reset the blind-read flag.

**Workers: per stage**
- `implementation`, in this order:
  - First seen: `stage-path`.
  - Previous implementation has status `aborted`: `stall-recovery`, note `previous implementation <id8> aborted`.
  - There is a previous review and no implementation since it: use that review's verdict. Changes asked → `review-changes`; `approve` → `fixes-outside-close-out`; not measured → `not-measured`; any other outcome → `repeat-stage`. The note is the verdict note.
  - Otherwise `repeat-stage` with no note.
- `review`: first seen is `stage-path`. Later ones use the previous review's verdict: not measured → `not-measured`, changes asked → `review-changes`, anything else including approve → `repeat-stage`. Note `re-review; <verdict note>`.
- `close-out`, in this order:
  - First seen: `stage-path`.
  - Previous close-out has status `aborted`: `stall-recovery`, note `previous close-out <id8> aborted`.
  - The previous close-out's latest marker at or before this dispatch is `blocked`: `close-out-held`. The note is `held on a post-deploy check` if that marker's text matches the post-deploy pattern and not the merge-held pattern, otherwise `held before the merge`.
  - Otherwise `repeat-stage` with no note.
- Post-deploy pattern: `/post-deploy|after the deploy|on production|production check|production access|live check|in production/i`
- Merge-held pattern: `/\b(?:did not|didn't|not yet|haven't) merge|merge is held|held the merge|hold the merge|is (?:still )?(?:open and )?unmerged/i`
- `plan`: first seen is `first-pass-stage`. Later ones use the previous plan-review's verdict: not measured → `not-measured`, changes asked → `plan-rejected`, otherwise `repeat-stage`. The note is the verdict note.
- `plan-review`: same outcomes as `plan`, judged on the previous plan-review, with note `re-review; <verdict note>`.
- `retrospective-audit`: always `audit`. It also resets the blind-read flag, so the next blind read is `stage-path` again.
- A kind in `FIRST_PASS_KINDS`: `first-pass-stage` the first time, then `repeat-stage`.
- Any other kind is `repeat-stage` even on its first appearance, with the kind as the note.

**Verdicts**
- Verdicts come only from the records, never from feedback or comment text.
- "Changes asked" means outcome `request-changes` or `needs-discussion`.
- The window runs from the prior row's dispatch to the current row's dispatch. The latest verdict by `at` in it wins.
- A verdict is not measured for the first of these reasons that applies:
  - No prior row: `no earlier row of that stage to judge`.
  - `ticket.verdicts` absent or not measured: its own `reason`, else `the verdict records were not read`.
  - The prior row's dispatch is not covered: the reason from `verdictCoverageAt`.
  - Nothing in the window: `no <judgement> verdict record written in its window`, using the `VERDICT_JUDGEMENTS` value.
- The verdict note is `<review|plan-review> <id8>: <outcome>`, naming the prior row, or `<review|plan-review> <id8>: not measured (<reason>)`. The leading `<stage> <id8>: ` is dropped when there is no prior row.

**Custom rows, first match wins, using `taskHead`**
1. The head matches `/^CI finished on (\S+) \(head \w+\): (\w+)/`. State `failing` → `ci-red`; otherwise `ci-wake-worker` if `followUpTo` is a worker on this ticket, else `ci-wake-orchestrator`. Note `CI <state> on <ref>`.
2. The row is an abort carrier: it has status `aborted`, and so does a worker that was dispatched no later than 60 s after it and whose own-segment end is within 60 s of this row's (this row's dispatch stands in if it has no end). The cause is `aborted-before-work` if that worker's is, else `stall-recovery`. Note `abort of <kind> <id8>`, with `ownerId` set to the worker's id. The earliest such worker is used.
3. The row matches a ruling (see below): `ruling-resume`, note is the decision id. The exception is when `followUpTo` is a worker and a different row of that kind was dispatched earlier and its own segment has not ended by this dispatch. That gives `concurrent-duplicate`, note `<decisionId> resumed <kind> <target id8> while <other id8> was live`.
4. `followUpTo` is a worker on this ticket: `stall-recovery`, note `follow-up into <kind> <id8>`, plus `: ` and the first 60 characters of the head if there is one.
5. Otherwise `operator-follow-up`, noting the first 80 characters of the head, or null.

- A ruling is matched by trying these in order across all questions:
  - One answered near this dispatch whose asking run is the row's `followUpTo`. If the asking run is a wake on this ticket, that wake's `followUpTo` is compared instead.
  - One with an option label that is a prefix of the head, or has the head as its prefix, after dropping a trailing `…` from the head. The head must be non-empty, and there is deliberately no time limit.
  - Any answered near this dispatch.
- "Answered near" means the dispatch is from 5 s before to 60 s after `resolvedAt`, inclusive.

**Autopilots and wakes**
- The first autopilot row is `stage-path`, whatever its status. Every later one is `repeat-stage`, note `second autopilot`.
- A wake belongs to the worker or custom row with an end closest to the wake's dispatch, before or after, within `WAKE_MATCH_MS` inclusive. On a tie the later-dispatched row wins.
- A worker's candidate ends are all of its `markerEntries`, so an aborted worker with no marker owns no wake. A custom's only candidate is its own-segment end.
- A matched wake takes its owner's cause, note `wake after <kind> <id8>`, with `ownerId` set. If the owner is `stage-path` but has status `aborted`, the wake is `stall-recovery`.
- An unmatched wake is `unattributed-wake`.

**Ticket results**
- `afterFirstImplementation` is true only for rows dispatched strictly after the first implementation whose status is not `aborted`. It is false for all rows if there is none.
- `raisedByKind` is the kind of the row whose id is the question's `runId`, else null. `raisedByStage` is the same, except that `wake` and `autopilot` both become `autopilot`.
- `openAtRaise` lists the other questions raised strictly earlier and still unresolved when this one was raised.
- `waitMs` is null while a question is open.
- `personWaitMs` is the union of the resolved questions' open intervals, so overlaps count once and open questions add nothing.

**Summary**
- `extraOverStagePath` is all dispatches minus those with cause `stage-path`. First-pass stages therefore count as extra, and wakes attributed to `stage-path` do not.
- `byCause` includes only causes that occurred, sorted by `dispatches` descending. `dispatches` includes wakes, and `wakes` counts them separately.
- Null or negative `wallMs` adds 0 to the total.
- A cause missing from the table uses its key as the label and `unknown` as the reading.
- The summary's `personWaitMs` is a plain sum across tickets, with no overlap removal between them.

## Causes

- unclear: `taskHead` returned `''` for a row with a `promptHead`. The rule said to return it, but the input list said it was "filled for `custom` rows only", which could be read as a reason to ignore it on a row of another kind or with no kind. This is the likeliest reading; the failure output does not show the rebuilt code.
- unclear: the CI-finished rows and the characterization's custom rows all fell through to `stall-recovery` or `operator-follow-up` with no head in the note, so `taskHead` came back empty there too. The likeliest reason is the `[started]` / `Task:` shape: the definition did not say that text may follow `[started]` on its line or follow the closing quote, so a stricter match was a fair reading. The output does not show whether those rows carried their head in feedback or in `promptHead`; if in `promptHead`, they share the first cause.