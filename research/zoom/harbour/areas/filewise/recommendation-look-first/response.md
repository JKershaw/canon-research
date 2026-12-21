## Surface

This module decides whether a fresh, unsized ticket should be sent through the fixed "look-first" sequence (survey-task, then survey-place, then scoping), and which step comes next, without asking a model. It is pure: it does no I/O, reads no environment variables, and works only on the arguments it is given.

**Exports**

- `LOOK_FIRST_STEPS`: a frozen array, exactly `['survey-task', 'survey-place', 'scoping']`. It gives the sequence in order, and each name is a stage key.
- `lookFirstSteps(description: string | null | undefined) → readonly string[]`: the steps for one ticket, in order.
- `sequenceStart(runs = []) → number | null`: the epoch ms of the ticket's earliest run, or null when there is none.
- `holdingFinding(personFindings = [], runs = []) → object | null`: the person's finding that currently holds the route (the same object that was passed in), or null.
- `lookFirstOff(issue = {}, context = {}) → string | null`: a short reason why the route is off, or null when it applies.
- `lookFirstStep(issue = {}, context = {}) → { step: string, why: string } | null`: the step to send and a sentence explaining it, or null when the route stands aside and the model selector should decide.

**Input shapes**

- `issue`: `{ description, state: { type }, blockedBy: [{ state: { type } }] }`. Any of these may be missing.
- `context` (the recommendation input):
  - `allRuns`: array of runs, oldest first, so the last is the newest. It is not an array when the run read failed.
  - `asked`: the person's own words on the task; only its truthiness matters.
  - `children`: array, may be missing.
  - `sizeDecisions`: array of standing size decisions; not an array when unread.
  - `planFacts`: `{ measured: boolean, hasPlan: boolean }`, may be missing.
  - `personFindings`: array of `{ at, ... }`; not an array when unread.
- run: `{ stage, dispatchedAt?, at, outcome, pr? }`. `pr` is set only when that run reported a PR of its own.

**Imports from the project**

- `./providers/state-map.js`: `isTerminalState(type)`, true when a state type is completed or canceled. Used for the ticket's own state and its blockers' states.
- `./utils/time.js`: `toEpochMs(at)`, converts a timestamp to epoch ms, null when there is no usable time. Used for all run and finding times.
- `./recent-runs.js`: `WAITING_ON_A_PERSON`, compared with a run's `outcome`; `IMPLEMENTATION_KIND`, compared with a run's `stage`.
- `./periodicals.js`: `isPeriodicalReview(description)`, true when the description carries the Periodical review gate marker. Used to choose the step list.

## Rules

**Steps**

- A gate-marked Periodical review gets `['scoping']` alone, also frozen. Every other ticket gets `LOOK_FIRST_STEPS`.
- A step counts as attempted when any run in `allRuns` has that exact `stage`, whatever its outcome: queued, running, waiting, failed or done. No step is ever sent twice.
- The next step is the first unattempted one in the ticket's list. A later step having run does not mark earlier ones as attempted.
- When every step has been attempted, `lookFirstStep` returns null, even if scoping failed or left no size decision.

**When the route is off**

- `lookFirstOff` returns the first matching reason, checked in this order, with this exact text:
  1. `runs unknown`: `allRuns` is not an array. An empty array is known and fine.
  2. `no asked words on its task`: `asked` is falsy. The description is never a substitute.
  3. `not a leaf`: there is at least one child, whatever its state.
  4. `completed or canceled`: the ticket's state is terminal.
  5. `size decisions not measured`: `sizeDecisions` is not an array.
  6. `size decided`: `sizeDecisions` is non-empty.
  7. `plan facts not measured`: `planFacts` is missing or its `measured` is falsy.
  8. `has a plan`: `planFacts.hasPlan` is truthy.
  9. `person findings not measured`: `personFindings` is not an array.
  10. `has its own PR`: some run has stage `IMPLEMENTATION_KIND` and a truthy `pr`.
  11. `open blocker`: some `blockedBy` entry is not in a terminal state. An entry with a missing state counts as open.
  12. `newest run waiting on a person`: the last run in `allRuns` has outcome `WAITING_ON_A_PERSON`. Earlier waiting runs do not matter.
  13. `a person's comment holds it`: `holdingFinding` returns a finding.
- Missing `children` or `blockedBy` means none; it does not turn the route off.
- PR URLs in comments, descriptions or runs of other stages never count as the ticket's own PR.
- A live run does not turn the route off here. It simply counts as attempted, so the following step can be returned. Waiting for live runs is handled elsewhere.
- An open question left by a run that has ended does not turn the route off. This is intended.

**Timing and held comments**

- A run's time is its `dispatchedAt`, falling back to `at` only when `dispatchedAt` is null or undefined. Runs with no usable time are ignored in timing.
- With no timed run the sequence has not started, so no finding holds.
- Only findings strictly later than the sequence start can hold. Earlier or simultaneous ones are filing context, and findings with no usable time never hold.
- Only the latest such finding is considered, whatever the input order. It holds until some run's time is strictly later than the finding's. A run dispatched before the finding that merely ends after it does not release it.

**The `why` text**

- It is built as: `the look-first sequence: ` + lead + `no size of the move is decided` + attempted part + `, so <step> is next; code sends each step once, whatever an earlier step said.`
- The lead is empty for an ordinary ticket. For a Periodical review it is `a Periodical review lands no code, so survey-task and survey-place are skipped; `, with the trailing space.
- The attempted part lists the steps before the chosen one in the ticket's list, joined with ` and `. It is empty when there are none, ` and survey-task has been attempted` for one, and ` and survey-task and survey-place have been attempted` for two.
- Steps left out for a Periodical review are described only as skipped, never as attempted, even if a run of one is on record.