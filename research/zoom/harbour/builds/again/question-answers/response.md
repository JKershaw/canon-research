```js
// lib/question-answers.js
//
// Lets a person answer or dismiss a question an agent asked: record the
// decision, tell the asking run once (or say why it was not told), then end the
// question. No I/O of its own; every store and gate is injected.
//
// The question ends LAST. Each earlier step can be recognised as already done
// (the decision by its fixed id, the follow-up by the marker in its prompt), so
// a retry after a partial failure completes what is missing and doubles nothing.

import { fixedIdOf } from './records/refs.js';
import { followUpTarget } from './dispatch-targets.js';
import { runStepOf, resolveDisposition, REAP_INACTIVITY_MS } from './run-liveness.js';
import {
  questionAnsweredPrompt,
  questionDismissedPrompt,
  resumesQuestion,
  RESUME_ACTION,
} from './prompts/question-resume.js';
import { RULING_SETTLED_REFUSAL } from './ruling-settled.js';
import { createSerialLine } from './records/serial-line.js';
import { DISMISSED_END, DISMISSED_REASON, questionOutcomeOf } from './records/question-facts.js';
import { followUpForLoop } from './follow-up-dispatch.js';
import { HARBOUR_WRITER } from './records/writes.js';

/** How long a question's follow-up may wait in the queue: the record window. */
export const QUESTION_RESUME_LIFE_MS = REAP_INACTIVITY_MS;

/** The reason given when an answer is moved onto its question's task. */
export const ANSWER_ON_TASK_REASON = "an answer sits on its question's task (LIN-4529)";

const NOTES = {
  stopped: 'The run was stopped, so it was not resumed. The decision stands for the next stage to read.',
  'not-followable':
    'The run cannot take a follow-up here, so it was not resumed. Dispatch the next stage to carry the decision on.',
};
const NO_SESSION_NOTE =
  'No session is left to resume. The decision stands; dispatch the next stage to carry it on.';

// Module-level, so separate createQuestionAnswers instances share one line.
const inLine = createSerialLine();

const lineKeyOf = (urlKey, questionId) => JSON.stringify([urlKey, questionId]);

const hasProblems = (result) => Array.isArray(result?.problems) && result.problems.length > 0;

const problemsRefusal = (problems, fallback) => ({
  status: 422,
  body: { error: problems[0]?.message || fallback, problems },
});

function settledRefusal(ended = null) {
  const body = { error: RULING_SETTLED_REFUSAL[1], code: RULING_SETTLED_REFUSAL[2].code };
  if (ended) body.ended = ended;
  return { status: 409, body };
}

/** How a question ended, or null when that is unknown. */
function endOf(question) {
  if (!question) return null;
  const { state, by } = question;
  if (questionOutcomeOf({ state, reason: question.ended?.reason, by }) === 'dismissed') {
    return 'dismissed';
  }
  return state && state !== 'open' ? state : null;
}

/** The run that asked the question: the `pass` of its version 1, or null. */
export async function askingRunOf(recordsStore, urlKey, questionId) {
  const versions = await recordsStore.versionsOf(urlKey, [questionId]);
  const first = (versions ?? []).find((version) => version.id === questionId && version.v === 1);
  return first?.pass || null;
}

/** The id of the question a decision answers, or null. */
export function answeredQuestionOf(decision) {
  const answers = decision?.links?.answers;
  const id = Array.isArray(answers) ? answers[0] : answers;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** Puts a decision that has no task onto its question's task. */
export async function placeAnswerOnTask({ recordsStore, writes, urlKey, decision }) {
  if (decision?.kind !== 'decision') return { repaired: false, skipped: 'not-a-decision' };
  if (decision.in) return { repaired: false, skipped: 'has-task' };

  const questionId = answeredQuestionOf(decision);
  if (!questionId) return { repaired: false, skipped: 'answers-nothing' };

  const question = await recordsStore.current(urlKey, questionId);
  const taskId = question?.in;
  if (!taskId) return { repaired: false, skipped: 'question-has-no-task' };

  const revised = await writes.revise({
    urlKey,
    id: decision.id,
    input: { in: taskId, reason: ANSWER_ON_TASK_REASON },
    by: HARBOUR_WRITER,
  });
  if (hasProblems(revised)) return { repaired: false, problems: revised.problems };
  return { repaired: true, taskId };
}

/**
 * Whether the asking run can be told anything. Liveness, target and force are
 * judged from the tail of the run's lineage, but the follow-up is addressed to
 * the run id itself.
 */
export async function runStateOf({ dispatchStore, urlKey, runId, now = () => new Date() }) {
  const untold = (kind, reason, row = null) => ({
    kind,
    reason,
    runId: runId || null,
    row,
    target: null,
    followUpTo: null,
    force: false,
  });

  if (!runId) return untold('gone', 'no-run');
  if (await dispatchStore.isRunStopped(urlKey, runId)) return untold('stopped', 'stopped');

  const row = await dispatchStore.runTailOf(urlKey, runId);
  if (!row) return untold('gone', 'no-session');

  const view =
    typeof dispatchStore.stepViewOfId === 'function'
      ? ((await dispatchStore.stepViewOfId(urlKey, row._id)) ?? null)
      : null;
  const step = runStepOf(
    row,
    view && { storedState: view.storedState, completedAt: view.completedAt },
  );
  const disposition = resolveDisposition(step, { now: now() });
  if (disposition === 'gone') return untold('gone', 'no-session', row);

  const target = followUpTarget(row.target);
  if (!target) return untold('gone', 'not-followable', row);

  if (disposition === 'mid-turn' || disposition === 'indeterminate') {
    // It waits its turn in the queue, so it never forces its way in.
    return { kind: 'held', reason: disposition, runId, row, target, followUpTo: runId, force: false };
  }

  const { followUpTo, force } = followUpForLoop({
    loopId: runId,
    stepState: view?.stepState ?? null,
  });
  return { kind: 'resumable', reason: null, runId, row, target, followUpTo, force };
}

export function createQuestionAnswers({
  recordsStore,
  writes,
  dispatchStore,
  enqueueResume,
  refuseResume = async () => null,
  now = () => new Date(),
} = {}) {
  if (
    !recordsStore ||
    !writes ||
    !dispatchStore ||
    typeof enqueueResume !== 'function' ||
    typeof refuseResume !== 'function'
  ) {
    throw new Error(
      'createQuestionAnswers requires recordsStore, writes, dispatchStore, enqueueResume and refuseResume',
    );
  }

  /** Reads the question and makes the shared checks: `{question}` or `{refusal}`. */
  async function openQuestion(urlKey, questionId) {
    const question = await recordsStore.current(urlKey, questionId);
    if (!question) {
      return {
        refusal: { status: 404, body: { error: 'That question is not in this workspace' } },
      };
    }
    if (question.kind !== 'question') {
      return {
        refusal: {
          status: 422,
          body: { error: 'That record is not a question', code: 'not-a-question' },
        },
      };
    }
    if (question.ended) return { refusal: settledRefusal(endOf(question)) };
    return { question };
  }

  /** Whether the run already carries this question's follow-up for the action. */
  async function followUpMade({ urlKey, runId, questionId, action }) {
    if (!runId) return false;
    const prompts = await dispatchStore.followUpPromptsOf(urlKey, runId);
    return (prompts ?? []).some((prompt) => resumesQuestion(prompt, questionId, action));
  }

  /** Writes the decision, or completes the one already there. Returns a refusal or null. */
  async function writeDecision({ urlKey, question, questionId, decisionId, option, words, by }) {
    const existing = await recordsStore.current(urlKey, decisionId);
    if (existing) {
      const same =
        (existing.fields?.answer ?? null) === option && (existing.fields?.words ?? null) === words;
      if (!same) {
        return {
          status: 409,
          body: {
            error: 'This question already has a different answer',
            code: 'decision-exists',
            decisionId,
          },
        };
      }
      const placed = await placeAnswerOnTask({ recordsStore, writes, urlKey, decision: existing });
      return hasProblems(placed) ? problemsRefusal(placed.problems, 'The answer was refused') : null;
    }

    const input = { links: { answers: questionId } };
    if (option !== null) input.answer = option;
    if (words !== null) input.words = words;
    if (question.in) input.in = question.in;

    const added = await writes.add({ urlKey, kind: 'decision', input, by, fixedId: decisionId });
    return hasProblems(added) ? problemsRefusal(added.problems, 'The answer was refused') : null;
  }

  /**
   * The order of work both actions share: run state, already made?, owner gate,
   * decision (when `record` is given), follow-up, end.
   */
  async function settle({
    urlKey,
    questionId,
    runId,
    action,
    prompt,
    record = null,
    end,
    by,
    dispatchedBy,
    success,
  }) {
    const run = await runStateOf({ dispatchStore, urlKey, runId, now });
    const alreadyMade = await followUpMade({ urlKey, runId, questionId, action });
    const toTell = !alreadyMade && (run.kind === 'resumable' || run.kind === 'held');

    if (toTell) {
      const refusal = await refuseResume({ target: run.target, dispatchedBy });
      if (refusal) return refusal;
    }

    if (record) {
      const refusal = await record();
      if (refusal) return refusal;
    }

    let resumed = alreadyMade;
    let notResumedBecause = alreadyMade ? null : run.reason;
    if (toTell) {
      const enqueued = await enqueueResume({
        urlKey,
        runId,
        followUpTo: run.followUpTo,
        prompt,
        target: run.target,
        force: run.force,
        dispatchedBy,
        // Even a resumable run can turn busy before this lands.
        queueIfBusy: true,
        queueLifeMs: QUESTION_RESUME_LIFE_MS,
        resumesQuestion: questionId,
      });
      if (enqueued.status === 200) {
        resumed = true;
      } else if (enqueued.status === 409) {
        // The run was stopped after its state was read.
        notResumedBecause = 'stopped';
      } else {
        return { status: enqueued.status, body: enqueued.body };
      }
    }

    const ended = await writes.end({ urlKey, id: questionId, input: end, by });
    if (hasProblems(ended)) {
      return problemsRefusal(ended.problems, 'The question could not be ended');
    }
    if (ended?.changed === false) {
      // Something else ended it first; name the end it actually got.
      return settledRefusal(endOf(await recordsStore.current(urlKey, questionId)));
    }

    const body = { ...success, resumed };
    if (resumed) {
      if (run.kind === 'held') body.held = true;
    } else {
      body.notResumedBecause = notResumedBecause;
      body.note = NOTES[notResumedBecause] ?? NO_SESSION_NOTE;
    }
    return { status: 200, body };
  }

  async function answerInLine({ urlKey, questionId, option, words, by, dispatchedBy }) {
    const { question, refusal } = await openQuestion(urlKey, questionId);
    if (refusal) return refusal;

    const chosen = typeof option === 'string' && option !== '' ? option : null;
    const said = typeof words === 'string' && words.trim() !== '' ? words : null;
    if (chosen === null && said === null) {
      return {
        status: 400,
        body: { error: 'An answer needs the option chosen, your own words, or both' },
      };
    }

    const offered = Array.isArray(question.fields?.options) ? question.fields.options : [];
    if (chosen !== null && offered.length > 0 && !offered.includes(chosen)) {
      return {
        status: 422,
        body: { error: `'${chosen}' is not one of the options offered`, works: offered },
      };
    }

    // A dismissal that told the run but failed to end the question still stands.
    const runId = await askingRunOf(recordsStore, urlKey, questionId);
    if (await followUpMade({ urlKey, runId, questionId, action: RESUME_ACTION.DISMISSAL })) {
      return settledRefusal('dismissed');
    }

    const decisionId = fixedIdOf('decision', questionId, 'answer');
    return settle({
      urlKey,
      questionId,
      runId,
      action: RESUME_ACTION.ANSWER,
      prompt: questionAnsweredPrompt({
        questionId,
        asks: question.fields?.asks ?? '',
        option: chosen,
        words: said,
      }),
      record: () =>
        writeDecision({
          urlKey,
          question,
          questionId,
          decisionId,
          option: chosen,
          words: said,
          by,
        }),
      end: { state: 'answered', reason: `answered by ${decisionId}` },
      by,
      dispatchedBy,
      success: { answered: true, questionId, decisionId },
    });
  }

  async function dismissInLine({ urlKey, questionId, by, dispatchedBy }) {
    const { question, refusal } = await openQuestion(urlKey, questionId);
    if (refusal) return refusal;

    // An answer that got part of the way still stands; only a retry of it may finish.
    const decisionId = fixedIdOf('decision', questionId, 'answer');
    if (await recordsStore.current(urlKey, decisionId)) return settledRefusal('answered');

    const runId = await askingRunOf(recordsStore, urlKey, questionId);
    if (await followUpMade({ urlKey, runId, questionId, action: RESUME_ACTION.ANSWER })) {
      return settledRefusal('answered');
    }

    return settle({
      urlKey,
      questionId,
      runId,
      action: RESUME_ACTION.DISMISSAL,
      prompt: questionDismissedPrompt({
        questionId,
        asks: question.fields?.asks ?? '',
        ifUnanswered: question.fields?.['if-unanswered'] ?? null,
      }),
      end: { state: DISMISSED_END, reason: DISMISSED_REASON },
      by,
      dispatchedBy,
      success: { dismissed: true, questionId },
    });
  }

  return {
    /** Answers an open question with an option, the person's own words, or both. */
    async answer({ urlKey, questionId, option = null, words = null, by, dispatchedBy }) {
      return inLine(lineKeyOf(urlKey, questionId), () =>
        answerInLine({ urlKey, questionId, option, words, by, dispatchedBy }),
      );
    },

    /** Dismisses an open question without answering it. */
    async dismiss({ urlKey, questionId, by, dispatchedBy }) {
      return inLine(lineKeyOf(urlKey, questionId), () =>
        dismissInLine({ urlKey, questionId, by, dispatchedBy }),
      );
    },
  };
}
```

I haven't run this or checked it against the project's other files. Where the definition left something open, I chose the following:

- **Conflicting answer and the owner gate:** the `decision-exists` check is part of the decision step, so it comes after the owner gate. If both would refuse, the caller sees the gate's refusal.
- **`held` on a retry:** if the follow-up was already made and the run currently reads as `held`, the body includes `held: true` alongside `resumed: true`.
- **Options that don't count:** an option that isn't a non-empty string is treated as absent. The answer still goes through if it has valid words.