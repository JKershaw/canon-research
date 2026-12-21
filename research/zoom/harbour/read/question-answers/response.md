## Surface

This module lets a person answer or dismiss a question that an agent asked. It records the decision, tells the asking run once (or says why it was not told), and then ends the question. It is an ES module that does no I/O of its own: the stores, record pipeline, enqueue, owner gate and clock are all injected. Route-facing results are HTTP-shaped `{status, body}`.

### Exports

- **`QUESTION_RESUME_LIFE_MS`**: number equal to `REAP_INACTIVITY_MS` (the 7-day record window). It is how long a question's follow-up may wait in the queue.
- **`ANSWER_ON_TASK_REASON`**: the string `an answer sits on its question's task (LIN-4529)`.
- **`async askingRunOf(recordsStore, urlKey, questionId)`** → `string|null`. Returns the `pass` of the question's version 1, or null.
- **`answeredQuestionOf(decision)`** → `string|null`. Returns the question id in `decision.links.answers` (a string, or the first item of a list). Null for anything missing, empty or not a string.
- **`async placeAnswerOnTask({ recordsStore, writes, urlKey, decision })`** → `{repaired: boolean, skipped?, taskId?, problems?}`. Puts a decision that has no task onto its question's task. Also used by a one-off backfill script.
- **`async runStateOf({ dispatchStore, urlKey, runId, now })`** → `{kind, reason, runId, row, target, followUpTo, force}`. `now` is a function returning a Date. `kind` is `gone`, `stopped`, `held` or `resumable`.
- **`createQuestionAnswers({ recordsStore, writes, dispatchStore, enqueueResume, refuseResume, now })`** → `{ answer, dismiss }`. `refuseResume` defaults to an async function returning null, and `now` defaults to the current date.
  - **`answer({ urlKey, questionId, option = null, words = null, by, dispatchedBy })`** → `Promise<{status, body}>`. Answers an open question.
  - **`dismiss({ urlKey, questionId, by, dispatchedBy })`** → `Promise<{status, body}>`. Dismisses an open question.

Success bodies (status 200):

- Answer: `{answered: true, questionId, decisionId, resumed, held?, notResumedBecause?, note?}`
- Dismiss: `{dismissed: true, questionId, resumed, held?, notResumedBecause?, note?}`

### Injected dependencies

- `recordsStore.current(urlKey, id)` → the current record version or null. Fields read: `id`, `kind`, `in`, `state`, `ended` (`{reason}` or null), `by`, `links`, `fields`. Question fields are `asks`, `options` and `if-unanswered`; decision fields are `answer` and `words`.
- `recordsStore.versionsOf(urlKey, [ids])` → a list of versions with `id`, `v` and `pass`.
- `writes.add({urlKey, kind, input, by, fixedId})`, `writes.revise({urlKey, id, input, by})` and `writes.end({urlKey, id, input, by})`. Each may return `problems` (a list of objects with `message`). `end` returns `changed: false` when the record had already ended.
- `dispatchStore.isRunStopped(urlKey, runId)` → boolean.
- `dispatchStore.runTailOf(urlKey, runId)` → the latest row of the run's lineage (`_id`, `target`, …) or null.
- `dispatchStore.followUpPromptsOf(urlKey, runId)` → a list of prompt strings on the run's lineage.
- `dispatchStore.stepViewOfId(urlKey, rowId)` → `{storedState, completedAt, stepState}` or null. This method is optional; the module must work when the store lacks it.
- `enqueueResume({urlKey, runId, followUpTo, prompt, target, force, dispatchedBy, queueIfBusy, queueLifeMs, resumesQuestion})` → `{status, body}`.
- `refuseResume({target, dispatchedBy})` → `{status, body}` when the owner gate refuses, otherwise null.

### Imports

- `./records/refs.js`: `fixedIdOf(kind, questionId, 'answer')` derives the decision's fixed id. It is called with kind `'decision'`.
- `./dispatch-targets.js`: `followUpTarget(row.target)` gives the target a follow-up goes to, falsy when it cannot take one.
- `./run-liveness.js`:
  - `runStepOf(row, view)` builds a step. `view` is `{storedState, completedAt}` from the step view, or null.
  - `resolveDisposition(step, { now: Date })` returns a disposition. The values that matter here are `'gone'`, `'mid-turn'` and `'indeterminate'`; any other means resumable.
  - `REAP_INACTIVITY_MS` is the record window.
- `./prompts/question-resume.js`:
  - `questionAnsweredPrompt({questionId, asks, option, words})` and `questionDismissedPrompt({questionId, asks, ifUnanswered})` compose the prompts.
  - `resumesQuestion(prompt, questionId, action)` tests whether a prompt carries this question's marker for that action.
  - `RESUME_ACTION.ANSWER` and `RESUME_ACTION.DISMISSAL` are the actions.
- `./ruling-settled.js`: `RULING_SETTLED_REFUSAL`, an array whose `[1]` is the message and `[2].code` the code (`ruling-settled`).
- `./records/serial-line.js`: `createSerialLine()` returns `(key, asyncFn) => Promise`, which runs functions sharing a key one at a time.
- `./records/question-facts.js`: `DISMISSED_END` (`dismissed`), `DISMISSED_REASON` (`dismissed`), and `questionOutcomeOf({state, reason, by})`, which returns `'dismissed'` for a person's dismissal, including old ones stored as `withdrawn`.
- `./follow-up-dispatch.js`: `followUpForLoop({loopId, stepState})` → `{followUpTo, force}`.
- `./records/writes.js`: `HARBOUR_WRITER`, the `by` for the task repair.

## Rules

**Construction and serialising**

- `createQuestionAnswers` throws `createQuestionAnswers requires recordsStore, writes, dispatchStore, enqueueResume and refuseResume` if any of the first three is missing or either of the last two is not a function.
- Answers and dismissals of the same question in the same workspace run strictly one at a time across the whole process, even between separate `createQuestionAnswers` instances.

**Run state**

- Checks go in this order, and the first match wins:
  1. No run id: `gone`, reason `no-run`.
  2. Stopped: `stopped`, reason `stopped`.
  3. No tail row: `gone`, reason `no-session`.
  4. Disposition `gone`: `gone`, reason `no-session`.
  5. No follow-up target: `gone`, reason `not-followable`.
  6. Disposition `mid-turn` or `indeterminate`: `held`, with the disposition as reason.
  7. Anything else: `resumable`, reason null.
- For `gone` and `stopped`, `target` and `followUpTo` are null and `force` is false. `row` is the tail row whenever one was read, otherwise null.
- Liveness, target and force are judged from the lineage tail, but the follow-up is addressed to the run id itself, never to the tail row's id.
- A held follow-up has `followUpTo` equal to the run id and `force` false, whatever the step view says.
- For a resumable run, `followUpTo` and `force` come from `followUpForLoop`, given the run id as `loopId` and the view's `stepState` (null without a view).

**Opening checks, shared by answer and dismiss**

- Question not found: 404, `{error: 'That question is not in this workspace'}`.
- Record of another kind: 422, `{error: 'That record is not a question', code: 'not-a-question'}`.
- Question already ended (its `ended` is set): the settled refusal.
- The settled refusal is always 409 with `{error: RULING_SETTLED_REFUSAL[1], code: RULING_SETTLED_REFUSAL[2].code, ended?}`. `ended` says how the question ended and is left out when unknown.
- `ended` is the question's stored state, except that whatever `questionOutcomeOf` reads as dismissed is reported as `dismissed`, even if stored as `withdrawn`. A missing or `open` state counts as unknown.

**Answer validation, after the opening checks and in this order**

- An option counts only if it is a non-empty string. Words count only if they are a string with some non-whitespace. Both are stored and sent exactly as given, untrimmed.
- With neither: 400, `{error: 'An answer needs the option chosen, your own words, or both'}`.
- If the question offers options and the given one is not among them: 422, `{error: "'<option>' is not one of the options offered", works: <offered options>}`. If the question offers no options, any option is accepted.
- If a dismissal follow-up for this question is already on the run, refuse as settled with `ended: 'dismissed'` and write nothing, even though the question is still open.

**Dismiss validation, after the opening checks**

- If the question's answer decision already exists, or an answer follow-up is already on the run, refuse as settled with `ended: 'answered'` and write nothing.

**Order of work, shared by both**

- The order is: read the run state, check whether this action's follow-up was already made, pass the owner gate, write the decision (answer only), enqueue the follow-up, end the question. The question ends last, so that a retry after any partial failure completes what is missing without doubling anything.
- The "already made" check is per action: an answer's follow-up does not count as a dismissal's, or the reverse. Without a run id, none was made.
- The owner gate is consulted only when the run is `resumable` or `held` and no follow-up was made yet. Its refusal is returned unchanged, before anything is written.
- If the follow-up was already made, do not enqueue another. Finish the end and report `resumed: true`, whatever state the run is now in.
- `stopped` and `gone` runs get no follow-up, but the decision and the question's end are still written and the result is 200.

**The decision**

- Its id is `fixedIdOf('decision', questionId, 'answer')`. Its input has `links: {answers: questionId}`, `answer` only when an option was given, `words` only when words were given, and `in` set to the question's task only when it has one. It is written by the person (`by`).
- If a decision with that id exists with a different option or words (absent counts as null), return 409, `{error: 'This question already has a different answer', code: 'decision-exists', decisionId}`. A difference in task is never a conflict.
- If the same decision exists, do not write it again; run `placeAnswerOnTask` on it and carry on. A skipped repair is not an error.
- Problems from the write or the repair return 422, `{error: <first problem's message, or 'The answer was refused'>, problems}`.

**`placeAnswerOnTask`**

- It writes nothing and returns `repaired: false` with a `skipped` value, checked in this order: `not-a-decision` (also for a missing decision), `has-task`, `answers-nothing`, `question-has-no-task` (also when the question is not found).
- Otherwise it revises the decision with `{in: <question's task>, reason: ANSWER_ON_TASK_REASON}`, by `HARBOUR_WRITER` and not the person.
- It returns `{repaired: true, taskId}`, or `{repaired: false, problems}` if the revision is refused.

**The follow-up**

- Every follow-up, resumable as well as held, carries `queueIfBusy: true`, `queueLifeMs: QUESTION_RESUME_LIFE_MS` and `resumesQuestion: questionId`.
- In the prompts, a missing `asks` becomes an empty string, and a missing option, words or `if-unanswered` becomes null.
- Only status 200 from the enqueue counts as resumed.
- Status 409 from the enqueue means the run was stopped in the meantime. It is not an error: carry on, end the question and report not resumed with reason `stopped`.
- Any other enqueue status is returned as it is (`status` and `body`), leaving the question open and any decision in place for a retry.

**The end**

- An answer ends the question with `{state: 'answered', reason: 'answered by <decisionId>'}`. A dismissal ends it with `{state: DISMISSED_END, reason: DISMISSED_REASON}`. Both are by the person.
- Problems return 422, `{error: <first problem's message, or 'The question could not be ended'>, problems}`.
- If the end reports `changed: false`, re-read the question and return the settled refusal naming the end it actually got.

**The success body**

- `held: true` appears only when `resumed` is true and the run state read in this call was `held`. It is otherwise omitted, never false.
- `notResumedBecause` and `note` appear only when the run was not resumed. `notResumedBecause` is `no-run`, `no-session`, `not-followable` or `stopped`.
- The notes are the same for answers and dismissals, although they speak of a decision:
  - `stopped`: `The run was stopped, so it was not resumed. The decision stands for the next stage to read.`
  - `not-followable`: `The run cannot take a follow-up here, so it was not resumed. Dispatch the next stage to carry the decision on.`
  - Any other reason: `No session is left to resume. The decision stands; dispatch the next stage to carry it on.`
- The enqueued item's id is not included in the body.