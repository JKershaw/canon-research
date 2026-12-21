```js
/**
 * Lets a person answer or dismiss a question an agent asked: records the
 * decision, tells the asking run once (or says why it was not told), then ends
 * the question.
 *
 * The question ends last on purpose. The decision has a fixed id and the
 * follow-up carries the question's marker, so a retry after any partial failure
 * sees what was already done and completes only what is missing.
 *
 * No I/O of its own: stores, record pipeline, enqueue, owner gate and clock are
 * all injected.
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

/** How long a question's follow-up may wait in the queue. */
export const QUESTION_RESUME_LIFE_MS = REAP_INACTIVITY_MS;

export const ANSWER_ON_TASK_REASON = "an answer sits on its question's task (LIN-4529)";

const ANSWERED_END = 'answered';

const NOT_RESUMED_NOTES = {
  stopped: 'The run was stopped, so it was not resumed. The decision stands for the next stage to read.',
  'not-followable':
    'The run cannot take a follow-up here, so it was not resumed. Dispatch the next stage to carry the decision on.',
};
const NO_SESSION_NOTE =
  'No session is left to resume. The decision stands; dispatch the next stage to carry it on.';

// Module level, so that separate createQuestionAnswers instances share one line.
const inLine = createSerialLine();

const isFilled = (value) => typeof value === 'string' && value !== '';

const hasProblems = (result) => Array.isArray(result?.problems) && result.problems.length > 0;

function problemsRefusal(problems, fallback) {
  return { status: 422, body: { error: problems[0]?.message || fallback, problems } };
}

function settledRefusal(ended) {
  const body = { error: RULING_SETTLED_REFUSAL[1], code: RULING_SETTLED_REFUSAL[2].code };
  if (ended) body.ended = ended;
  return { status: 409, body };
}

/** How a question ended, or null when that is unknown. */
function endOf(question) {
  if (!question) return null;
  const { state, by } = question;
  const reason = question.ended?.reason ?? null;
  if (questionOutcomeOf({ state, reason, by }) === 'dismissed') return 'dismissed';
  return !state || state === 'open' ? null : state;
}

/** The refusal for a record that cannot be answered or dismissed, or null. */
function openingRefusal(question) {
  if (!question) {
    return { status: 404, body: { error: 'That question is not in this workspace' } };
  }
  if (question.kind !== 'question') {
    return { status: 422, body: { error: 'That record is not a question', code: 'not-a-question' } };
  }
  return question.ended ? settledRefusal(endOf(question)) : null;
}

/** The run that asked: the `pass` of the question's version 1, or null. */
export async function askingRunOf(recordsStore, urlKey, questionId) {
  const versions = (await recordsStore.versionsOf(urlKey, [questionId])) ?? [];
  const first = versions.find((version) => version.id === questionId && version.v === 1);
  return isFilled(first?.pass) ? first.pass : null;
}

/** The id of the question a decision answers, or null. */
export function answeredQuestionOf(decision) {
  const answers = decision?.links?.answers;
  const id = Array.isArray(answers) ? answers[0] : answers;
  return isFilled(id) ? id : null;
}

/**
 * Puts a decision that has no task onto its question's task. Written as the
 * harbour, not the person: the repair is not something they decided.
 */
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
 * Whether the asking run can be told, and how. Liveness, target and force are
 * judged from the lineage's tail, but the follow-up is addressed to the run.
 */
export async function runStateOf({ dispatchStore, urlKey, runId, now = () => new Date() }) {
  const unreachable = (kind, reason, row = null) => ({
    kind,
    reason,
    runId: runId || null,
    row,
    target: null,
    followUpTo: null,
    force: false,
  });

  if (!runId) return unreachable('gone', 'no-run');
  if (await dispatchStore.isRunStopped(urlKey, runId)) return unreachable('stopped', 'stopped');

  const row = await dispatchStore.runTailOf(urlKey, runId);
  if (!row) return unreachable('gone', 'no-session');

  const view =
    typeof dispatchStore.stepViewOfId === 'function'
      ? ((await dispatchStore.stepViewOfId(urlKey, row._id)) ?? null)
      : null;
  const step = runStepOf(
    row,
    view && { storedState: view.storedState, completedAt: view.completedAt },
  );
  const disposition = resolveDisposition(step, { now: now() });
  if (disposition === 'gone') return unreachable('gone', 'no-session', row);

  const target = followUpTarget(row.target);
  if (!target) return unreachable('gone', 'not-followable', row);

  if (disposition === 'mid-turn' || disposition === 'indeterminate') {
    // Never forced: the follow-up waits for the turn in progress.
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

  /** The asking run, and which of this question's follow-ups are already on it. */
  async function askingRunFacts(urlKey, questionId) {
    const runId = await askingRunOf(recordsStore, urlKey, questionId);
    const prompts = runId ? ((await dispatchStore.followUpPromptsOf(urlKey, runId)) ?? []) : [];
    return {
      runId,
      wasTold: (action) => prompts.some((prompt) => resumesQuestion(prompt, questionId, action)),
    };
  }

  /** Writes the decision, or completes the same one from an earlier try. Returns a refusal or null. */
  async function recordDecision({ urlKey, question, questionId, decisionId, option, words, by }) {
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
      return hasProblems(placed)
        ? problemsRefusal(placed.problems, 'The answer was refused')
        : null;
    }

    const input = { links: { answers: questionId } };
    if (option !== null) input.answer = option;
    if (words !== null) input.words = words;
    if (question.in) input.in = question.in;

    const added = await writes.add({ urlKey, kind: 'decision', input, by, fixedId: decisionId });
    return hasProblems(added) ? problemsRefusal(added.problems, 'The answer was refused') : null;
  }

  /**
   * The order of work both actions share. `writeDecision` returns a refusal or
   * null; `success` is the head of the 200 body.
   */
  async function settle({
    urlKey,
    questionId,
    by,
    dispatchedBy,
    runId,
    alreadyTold,
    prompt,
    writeDecision = async () => null,
    end,
    success,
  }) {
    const run = await runStateOf({ dispatchStore, urlKey, runId, now });
    const shouldTell = !alreadyTold && (run.kind === 'resumable' || run.kind === 'held');

    if (shouldTell) {
      const refusal = await refuseResume({ target: run.target, dispatchedBy });
      if (refusal) return refusal;
    }

    const decisionRefusal = await writeDecision();
    if (decisionRefusal) return decisionRefusal;

    let resumed = alreadyTold;
    let notResumedBecause = run.reason;
    if (shouldTell) {
      const enqueued = await enqueueResume({
        urlKey,
        runId,
        followUpTo: run.followUpTo,
        prompt,
        target: run.target,
        force: run.force,
        dispatchedBy,
        // Resumable runs too: one may turn busy between the read and the enqueue.
        queueIfBusy: true,
        queueLifeMs: QUESTION_RESUME_LIFE_MS,
        resumesQuestion: questionId,
      });
      if (enqueued.status === 200) {
        resumed = true;
      } else if (enqueued.status === 409) {
        // Stopped since the run state was read.
        notResumedBecause = 'stopped';
      } else {
        // The question stays open, so the person can try again.
        return { status: enqueued.status, body: enqueued.body };
      }
    }

    const ended = await writes.end({ urlKey, id: questionId, input: end, by });
    if (hasProblems(ended)) {
      return problemsRefusal(ended.problems, 'The question could not be ended');
    }
    if (ended?.changed === false) {
      return settledRefusal(endOf(await recordsStore.current(urlKey, questionId)));
    }

    const body = { ...success, resumed };
    if (resumed) {
      if (run.kind === 'held') body.held = true;
    } else {
      body.notResumedBecause = notResumedBecause;
      body.note = NOT_RESUMED_NOTES[notResumedBecause] ?? NO_SESSION_NOTE;
    }
    return { status: 200, body };
  }

  async function answerInLine({ urlKey, questionId, option, words, by, dispatchedBy }) {
    const question = await recordsStore.current(urlKey, questionId);
    const refusal = openingRefusal(question);
    if (refusal) return refusal;

    // Kept exactly as given; only whether they count is judged here.
    const chosen = isFilled(option) ? option : null;
    const said = typeof words === 'string' && words.trim() !== '' ? words : null;
    if (chosen === null && said === null) {
      return {
        status: 400,
        body: { error: 'An answer needs the option chosen, your own words, or both' },
      };
    }

    const offered = question.fields?.options;
    if (
      chosen !== null &&
      Array.isArray(offered) &&
      offered.length > 0 &&
      !offered.includes(chosen)
    ) {
      return {
        status: 422,
        body: { error: `'${chosen}' is not one of the options offered`, works: offered },
      };
    }

    // A dismissal that told the run but failed to end the question still stands.
    const { runId, wasTold } = await askingRunFacts(urlKey, questionId);
    if (wasTold(RESUME_ACTION.DISMISSAL)) return settledRefusal('dismissed');

    const decisionId = fixedIdOf('decision', questionId, 'answer');
    return settle({
      urlKey,
      questionId,
      by,
      dispatchedBy,
      runId,
      alreadyTold: wasTold(RESUME_ACTION.ANSWER),
      prompt: questionAnsweredPrompt({
        questionId,
        asks: question.fields?.asks ?? '',
        option: chosen,
        words: said,
      }),
      writeDecision: () =>
        recordDecision({
          urlKey,
          question,
          questionId,
          decisionId,
          option: chosen,
          words: said,
          by,
        }),
      end: { state: ANSWERED_END, reason: `answered by ${decisionId}` },
      success: { answered: true, questionId, decisionId },
    });
  }

  async function dismissInLine({ urlKey, questionId, by, dispatchedBy }) {
    const question = await recordsStore.current(urlKey, questionId);
    const refusal = openingRefusal(question);
    if (refusal) return refusal;

    // An answer that was recorded but failed to end the question still stands.
    const decisionId = fixedIdOf('decision', questionId, 'answer');
    if (await recordsStore.current(urlKey, decisionId)) return settledRefusal(ANSWERED_END);

    const { runId, wasTold } = await askingRunFacts(urlKey, questionId);
    if (wasTold(RESUME_ACTION.ANSWER)) return settledRefusal(ANSWERED_END);

    return settle({
      urlKey,
      questionId,
      by,
      dispatchedBy,
      runId,
      alreadyTold: wasTold(RESUME_ACTION.DISMISSAL),
      prompt: questionDismissedPrompt({
        questionId,
        asks: question.fields?.asks ?? '',
        ifUnanswered: question.fields?.['if-unanswered'] ?? null,
      }),
      end: { state: DISMISSED_END, reason: DISMISSED_REASON },
      success: { dismissed: true, questionId },
    });
  }

  const lineKey = (urlKey, questionId) => JSON.stringify([urlKey, questionId]);

  return {
    /** Answers an open question with an option, the person's own words, or both. */
    async answer({ urlKey, questionId, option = null, words = null, by, dispatchedBy }) {
      return inLine(lineKey(urlKey, questionId), () =>
        answerInLine({ urlKey, questionId, option, words, by, dispatchedBy }),
      );
    },

    /** Dismisses an open question without answering it. */
    async dismiss({ urlKey, questionId, by, dispatchedBy }) {
      return inLine(lineKey(urlKey, questionId), () =>
        dismissInLine({ urlKey, questionId, by, dispatchedBy }),
      );
    },
  };
}
```

I haven't run this against the project or its tests.