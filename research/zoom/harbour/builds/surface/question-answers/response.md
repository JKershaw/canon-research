I couldn't run this or check it against the project, so it is untested. The assumptions to verify are listed after the code.

```js
/**
 * A person answers or dismisses a question an agent asked.
 *
 * Both paths run in the same order: read everything, refuse if need be, record
 * the decision, tell the asking run, end the question. The question ends last,
 * so a request that dies part way leaves it open. Repeating the request then
 * finishes the job: the decision has a fixed id, and a run that already carries
 * this question's marker is not told again.
 *
 * No I/O of its own: stores, writes, enqueue, owner gate and clock are injected.
 */

import { fixedIdOf } from './records/refs.js';
import { followUpTarget } from './dispatch-targets.js';
import { REAP_INACTIVITY_MS, resolveDisposition, runStepOf } from './run-liveness.js';
import {
  RESUME_ACTION,
  questionAnsweredPrompt,
  questionDismissedPrompt,
  resumesQuestion,
} from './prompts/question-resume.js';
import { RULING_SETTLED_REFUSAL } from './ruling-settled.js';
import { createSerialLine } from './records/serial-line.js';
import { DISMISSED_END, DISMISSED_REASON, questionOutcomeOf } from './records/question-facts.js';
import { followUpForLoop } from './follow-up-dispatch.js';
import { HARBOUR_WRITER } from './records/writes.js';

/** How long a question's follow-up may wait in the queue: the record window. */
export const QUESTION_RESUME_LIFE_MS = REAP_INACTIVITY_MS;

export const ANSWER_ON_TASK_REASON = "an answer sits on its question's task (LIN-4529)";

const ANSWERED_END = 'answered';
const ANSWERED_REASON = 'answered';

const systemNow = () => new Date();

const textOrNull = (value) => {
  if (typeof value !== 'string') return null;
  return value.trim() || null;
};

/** A ref held as a string or as a list: the (first) id, or null. */
const firstRef = (value) => textOrNull(Array.isArray(value) ? value[0] : value);

const problemsOf = (result) => (Array.isArray(result?.problems) ? result.problems : []);

const problemText = (problems) =>
  problems.map((problem) => problem?.message).filter(Boolean).join('; ') || 'no reason was given';

const refusal = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

/** Refusals about a settled question share one code, whatever the wording. */
const settled = (message = RULING_SETTLED_REFUSAL[1]) =>
  refusal(409, message, { code: RULING_SETTLED_REFUSAL[2].code });

/** The run that asked: the pass that wrote version 1 of the question. */
export async function askingRunOf(recordsStore, urlKey, questionId) {
  const versions = (await recordsStore.versionsOf(urlKey, [questionId])) ?? [];
  const first = versions.find((version) => version.id === questionId && version.v === 1);
  return textOrNull(first?.pass);
}

/** The question a decision answers, or null. */
export function answeredQuestionOf(decision) {
  return firstRef(decision?.links?.answers);
}

/**
 * Put a decision that has no task onto its question's task. Safe to repeat: a
 * decision that already has a task is left alone.
 */
export async function placeAnswerOnTask({ recordsStore, writes, urlKey, decision }) {
  if (!decision) return { repaired: false, skipped: 'no decision' };
  if (firstRef(decision.in)) return { repaired: false, skipped: 'already on a task' };

  const questionId = answeredQuestionOf(decision);
  if (!questionId) return { repaired: false, skipped: 'answers no question' };

  const question = await recordsStore.current(urlKey, questionId);
  if (question?.kind !== 'question') return { repaired: false, skipped: 'question not found' };

  const taskId = firstRef(question.in);
  if (!taskId) return { repaired: false, skipped: 'question has no task' };

  const result = await writes.revise({
    urlKey,
    id: decision.id,
    input: { in: taskId, reason: ANSWER_ON_TASK_REASON },
    by: HARBOUR_WRITER,
  });
  const problems = problemsOf(result);
  return problems.length > 0
    ? { repaired: false, taskId, problems }
    : { repaired: true, taskId };
}

/**
 * Whether the asking run can be told something, and how.
 *
 *   gone       nothing left to resume
 *   stopped    a person stopped it, so it stays stopped
 *   held       it is, or may be, mid-turn: a follow-up waits in the queue
 *   resumable  it can take a follow-up now
 */
export async function runStateOf({ dispatchStore, urlKey, runId, now = systemNow }) {
  const state = (kind, reason, rest = {}) => ({
    kind,
    reason,
    runId: runId ?? null,
    row: null,
    target: null,
    followUpTo: null,
    force: false,
    ...rest,
  });

  if (!runId) return state('gone', 'no run is recorded as having asked this question');
  if (await dispatchStore.isRunStopped(urlKey, runId)) {
    return state('stopped', 'the run that asked was stopped');
  }

  const row = await dispatchStore.runTailOf(urlKey, runId);
  if (!row) return state('gone', 'the run that asked is no longer on record');

  const target = followUpTarget(row.target);
  if (!target) {
    return state('gone', 'the run that asked is on a target that cannot take a follow-up', { row });
  }

  // Optional on the store. Called as a method so that it keeps its `this`.
  const stepView =
    typeof dispatchStore.stepViewOfId === 'function'
      ? await dispatchStore.stepViewOfId(urlKey, row._id)
      : null;
  const view = stepView
    ? { storedState: stepView.storedState, completedAt: stepView.completedAt }
    : null;
  const disposition = resolveDisposition(runStepOf(row, view), { now: now() });

  if (disposition === 'gone') {
    return state('gone', 'the run that asked is gone', { row, target });
  }

  const { followUpTo, force } = followUpForLoop({
    loopId: String(row._id),
    stepState: stepView?.stepState ?? null,
  });
  const reach = { row, target, followUpTo, force };

  if (disposition === 'mid-turn') {
    return state('held', 'the run that asked is in the middle of a turn', reach);
  }
  if (disposition === 'indeterminate') {
    return state('held', 'the run that asked may still be in the middle of a turn', reach);
  }
  return state('resumable', null, reach);
}

const canBeTold = (run) => run.kind === 'held' || run.kind === 'resumable';

/** The options a question offers, as a list of strings. */
function optionsOf(question) {
  const options = question.fields?.options;
  const list = Array.isArray(options) ? options : [options];
  return list.map(textOrNull).filter(Boolean);
}

/**
 * Decision fields for an answer. `answer` is always set: the chosen option, or
 * the person's words when they chose none. `words` holds words added to an option.
 */
function answerFieldsOf({ option, words }) {
  if (!option) return { answer: words };
  return words ? { answer: option, words } : { answer: option };
}

function isSameAnswer(decision, fields) {
  const recorded = answerFieldsOf({
    option: textOrNull(decision.fields?.answer),
    words: textOrNull(decision.fields?.words),
  });
  return recorded.answer === fields.answer && (recorded.words ?? null) === (fields.words ?? null);
}

const wasDismissed = (question) =>
  questionOutcomeOf({
    state: question.state,
    reason: question.ended?.reason,
    by: question.by,
  }) === 'dismissed';

/** The part of a success body that says what the asking run was told. */
function tellingBody({ resumed, held, notResumedBecause }, notes) {
  const note = notes.filter(Boolean).join(' ');
  return {
    resumed,
    ...(held ? { held: true } : {}),
    ...(notResumedBecause ? { notResumedBecause } : {}),
    ...(note ? { note } : {}),
  };
}

export function createQuestionAnswers({
  recordsStore,
  writes,
  dispatchStore,
  enqueueResume,
  refuseResume = async () => null,
  now = systemNow,
}) {
  const inLine = createSerialLine();
  const lineKey = (urlKey, questionId) => JSON.stringify([urlKey, questionId]);

  async function questionOf(urlKey, questionId) {
    const record = await recordsStore.current(urlKey, questionId);
    return record?.kind === 'question' ? record : null;
  }

  async function promptsTo(urlKey, runId) {
    return runId ? ((await dispatchStore.followUpPromptsOf(urlKey, runId)) ?? []) : [];
  }

  const carries = (prompts, questionId, action) =>
    prompts.some((prompt) => resumesQuestion(prompt, questionId, action));

  /** What an earlier, finished request told the run, for a repeat of it. */
  async function earlierTelling(urlKey, questionId, action) {
    const runId = await askingRunOf(recordsStore, urlKey, questionId);
    return carries(await promptsTo(urlKey, runId), questionId, action)
      ? { resumed: true }
      : {
          resumed: false,
          notResumedBecause: 'the run that asked was not told when the question was settled',
        };
  }

  /** Read the asking run before anything is written. */
  async function readRun(urlKey, questionId) {
    const runId = await askingRunOf(recordsStore, urlKey, questionId);
    const run = await runStateOf({ dispatchStore, urlKey, runId, now });
    return { run, prompts: await promptsTo(urlKey, runId) };
  }

  /** The owner gate only matters when a follow-up would actually be sent. */
  async function gateRefusal({ run, told, dispatchedBy }) {
    if (told || !canBeTold(run)) return null;
    return (await refuseResume({ target: run.target, dispatchedBy })) ?? null;
  }

  /**
   * Tell the asking run, at most once. A failure is reported, not thrown: the
   * person's decision stands whether or not the run hears of it.
   */
  async function tell({ urlKey, questionId, run, told, prompt, dispatchedBy }) {
    if (told) return { resumed: true, note: 'The run that asked had already been told.' };
    if (!canBeTold(run)) return { resumed: false, notResumedBecause: run.reason };

    let result;
    try {
      result = await enqueueResume({
        urlKey,
        runId: run.runId,
        followUpTo: run.followUpTo,
        prompt,
        target: run.target,
        force: run.force,
        dispatchedBy,
        // Always allowed to queue: a resumable run may turn busy before this lands.
        queueIfBusy: true,
        queueLifeMs: QUESTION_RESUME_LIFE_MS,
        resumesQuestion: questionId,
      });
    } catch (error) {
      return {
        resumed: false,
        notResumedBecause: `the follow-up could not be sent: ${error?.message ?? error}`,
      };
    }

    if (!(result?.status >= 200 && result.status < 300)) {
      const why = textOrNull(result?.body?.error) ?? textOrNull(result?.body?.message);
      return {
        resumed: false,
        notResumedBecause: why ?? 'the follow-up was refused without a reason',
      };
    }
    return { resumed: true, held: run.kind === 'held' };
  }

  /** Record the decision. Returns a refusal, or null once it is on record. */
  async function recordAnswer({ urlKey, question, decisionId, fields, by }) {
    const taskId = firstRef(question.in);
    const result = await writes.add({
      urlKey,
      kind: 'decision',
      input: { ...(taskId ? { in: taskId } : {}), links: { answers: question.id }, fields },
      by,
      fixedId: decisionId,
    });

    // The id is fixed, so another process may have written it first. What is
    // stored decides, not what this call meant to store.
    const stored = await recordsStore.current(urlKey, decisionId);
    if (stored) return isSameAnswer(stored, fields) ? null : settled();

    const problems = problemsOf(result);
    if (problems.length === 0) return null;
    return refusal(422, `The answer could not be recorded: ${problemText(problems)}`, { problems });
  }

  async function answerInLine({ urlKey, questionId, option, words, by, dispatchedBy }) {
    const question = await questionOf(urlKey, questionId);
    if (!question) return refusal(404, 'There is no such question.');

    const decisionId = fixedIdOf('decision', questionId, 'answer');
    const fields = answerFieldsOf({ option, words });
    const existing = await recordsStore.current(urlKey, decisionId);

    if (question.ended) {
      const isRepeat =
        existing && !existing.ended && !wasDismissed(question) && isSameAnswer(existing, fields);
      if (!isRepeat) return settled();
      const telling = await earlierTelling(urlKey, questionId, RESUME_ACTION.ANSWER);
      return {
        status: 200,
        body: {
          answered: true,
          questionId,
          decisionId,
          ...tellingBody(telling, ['This answer was already recorded.']),
        },
      };
    }

    if (option && !optionsOf(question).includes(option)) {
      return refusal(400, 'That is not one of the options this question offers.');
    }
    if (existing?.ended) {
      return settled('The recorded answer to this question has since ended. Dismiss the question instead.');
    }
    if (existing && !isSameAnswer(existing, fields)) {
      return settled(
        'A different answer to this question is already recorded. Send that answer again to finish it.',
      );
    }

    const { run, prompts } = await readRun(urlKey, questionId);
    if (carries(prompts, questionId, RESUME_ACTION.DISMISSAL)) {
      return settled(
        'The run that asked has already been told this question was dismissed. Dismiss it again to finish.',
      );
    }
    const told = carries(prompts, questionId, RESUME_ACTION.ANSWER);
    const refused = await gateRefusal({ run, told, dispatchedBy });
    if (refused) return refused;

    const notes = [];
    if (existing) {
      const placed = await placeAnswerOnTask({ recordsStore, writes, urlKey, decision: existing });
      if (placed.problems) {
        notes.push(`The answer could not be put on its task: ${problemText(placed.problems)}.`);
      }
    } else {
      const notRecorded = await recordAnswer({ urlKey, question, decisionId, fields, by });
      if (notRecorded) return notRecorded;
    }

    const telling = await tell({
      urlKey,
      questionId,
      run,
      told,
      prompt: questionAnsweredPrompt({ questionId, asks: question.fields?.asks, option, words }),
      dispatchedBy,
    });
    notes.push(telling.note);

    const ending = await writes.end({
      urlKey,
      id: questionId,
      input: { state: ANSWERED_END, reason: ANSWERED_REASON },
      by,
    });
    const problems = problemsOf(ending);
    if (problems.length > 0) {
      notes.push(`The answer is recorded, but the question could not be closed: ${problemText(problems)}.`);
    } else if (ending?.changed === false) {
      notes.push('The question had already been closed by the time this answer was recorded.');
    }

    return {
      status: 200,
      body: { answered: true, questionId, decisionId, ...tellingBody(telling, notes) },
    };
  }

  async function dismissInLine({ urlKey, questionId, by, dispatchedBy }) {
    const question = await questionOf(urlKey, questionId);
    if (!question) return refusal(404, 'There is no such question.');

    if (question.ended) {
      if (!wasDismissed(question)) return settled();
      const telling = await earlierTelling(urlKey, questionId, RESUME_ACTION.DISMISSAL);
      return {
        status: 200,
        body: {
          dismissed: true,
          questionId,
          ...tellingBody(telling, ['This question was already dismissed.']),
        },
      };
    }

    // An open question with a live answer is an answer that did not finish.
    const decision = await recordsStore.current(
      urlKey,
      fixedIdOf('decision', questionId, 'answer'),
    );
    if (decision && !decision.ended) {
      return settled('An answer to this question is already recorded. Send that answer again to finish it.');
    }

    const { run, prompts } = await readRun(urlKey, questionId);
    const told = carries(prompts, questionId, RESUME_ACTION.DISMISSAL);
    const refused = await gateRefusal({ run, told, dispatchedBy });
    if (refused) return refused;

    const telling = await tell({
      urlKey,
      questionId,
      run,
      told,
      prompt: questionDismissedPrompt({
        questionId,
        asks: question.fields?.asks,
        ifUnanswered: question.fields?.['if-unanswered'],
      }),
      dispatchedBy,
    });

    const ending = await writes.end({
      urlKey,
      id: questionId,
      input: { state: DISMISSED_END, reason: DISMISSED_REASON },
      by,
    });

    // Ending the question is the only record of a dismissal, so unlike an
    // answer it has not happened unless the end is stored.
    const problems = problemsOf(ending);
    if (problems.length > 0) {
      return refusal(422, `The question could not be dismissed: ${problemText(problems)}`, {
        problems,
        ...tellingBody(telling, [telling.note]),
      });
    }
    if (ending?.changed === false) {
      const latest = await questionOf(urlKey, questionId);
      if (!latest || !wasDismissed(latest)) return settled();
    }

    return {
      status: 200,
      body: { dismissed: true, questionId, ...tellingBody(telling, [telling.note]) },
    };
  }

  /** Answer an open question with one of its options, the person's words, or both. */
  async function answer({ urlKey, questionId, option = null, words = null, by, dispatchedBy }) {
    if (option != null && typeof option !== 'string') {
      return refusal(400, 'The option must be text.');
    }
    if (words != null && typeof words !== 'string') {
      return refusal(400, 'The words must be text.');
    }
    const chosen = textOrNull(option);
    const said = textOrNull(words);
    if (!chosen && !said) return refusal(400, 'Choose an option or write an answer.');

    return inLine(lineKey(urlKey, questionId), () =>
      answerInLine({ urlKey, questionId, option: chosen, words: said, by, dispatchedBy }),
    );
  }

  /** Dismiss an open question without answering it. */
  async function dismiss({ urlKey, questionId, by, dispatchedBy }) {
    return inLine(lineKey(urlKey, questionId), () =>
      dismissInLine({ urlKey, questionId, by, dispatchedBy }),
    );
  }

  return { answer, dismiss };
}
```

**Check these against the project**

- **Write inputs:** I mirrored the record shape.
  - `add` gets `{in, links: {answers}, fields: {answer, words}}`.
  - `revise` gets `{in, reason}`.
  - `end` gets `{state, reason}`, with `answered` for both on an answered question.
- **`resumesQuestion` in `enqueueResume`:** I pass the question id.
- **`followUpForLoop`:** `loopId` is the tail row's `_id` as a string.
- **Options:** `options` is treated as a list of strings, and a chosen option must match one of them.

**Choices I made where the definition was open**

- **Held runs:** these return `resumed: true, held: true`, meaning the follow-up was accepted and is waiting in the queue.
- **Owner gate:** it is checked before any write, so a refusal leaves nothing recorded. It is skipped when no follow-up would be sent.
- **Failed follow-up:** the question still ends, and `notResumedBecause` gives the reason. Repeating the request afterwards does not try to tell the run again.
- **Repeats:** sending the same answer or dismissal again returns 200. A conflicting one gets a 409 with the `ruling-settled` code.
- **Free-text answers:** with no option chosen, the person's words are stored in `answer`. `words` is only used for text added to an option.