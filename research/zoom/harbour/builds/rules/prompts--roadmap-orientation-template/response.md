```js
/**
 * Roadmap orientation prompt.
 *
 * Builds the prompt that asks a model to give each not-yet-started roadmap task
 * a compass bearing against a fixed north star, and parses the line-based reply.
 *
 * Pure functions only: no imports, no I/O, no environment access.
 */

/** Shared bearing vocabulary, clockwise from north. */
export const ORIENTATION_BEARINGS = Object.freeze(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);

/** Safety limit on the number of candidates sent in one call. */
export const ORIENTATION_CANDIDATE_CAP = 200;

/** Model token for an off-compass task (an archive candidate). Not a bearing. */
const OFF_COMPASS_TOKEN = 'OFF';

const UNASSIGNED_PROJECT = 'Unassigned';
const NO_CANDIDATES_LINE = '  (no not-yet-started candidate tasks)';

const SYSTEM_MESSAGE = `You are a critical evaluator assigning each candidate task a COMPASS BEARING against a fixed north star. You are not a cheerleader. Your lens is normative judgment: how directly does each task, as it stands, serve the stated intent?

OUTPUT FORMAT — read this exactly. Emit ONE LINE PER CANDIDATE, nothing else. Each line is three fields separated by a vertical bar:

  IDENTIFIER | BEARING | reason

  IDENTIFIER — the task identifier verbatim (e.g. LIN-123). Never alter it.
  BEARING    — one token from this set ONLY: ${ORIENTATION_BEARINGS.join(', ')}, OFF.
               N points straight at the north star (directly serves the stated intent);
               alignment weakens as you rotate away, and S points directly away (works against it).
               Use OFF for an OFF-COMPASS task: one that neither serves the north star nor
               counts as necessary maintenance (an archive candidate).
  reason     — one short sentence grounding the bearing in a specific north-star phrase and this task.

Example line:
  LIN-123 | NE | Advances the "self-serve onboarding" goal but adds optional config first.

This is NOT JSON. Do not output JSON, arrays, objects, braces, brackets, quotes-as-syntax, code fences, markdown, bullets, numbering, or any header. Do not write full-word bearings (write N, not NORTH). Output the lines and nothing else.

RULES:
- Use ONLY the candidate tasks and the north star provided. Do not invent tasks, dates, or intent. Score every candidate exactly once, one line each.
- The north star is FIXED. Adjudicate how each task aligns to it; never describe how the north star might be revised, reinterpreted, softened, or stretched to make the work look better aligned. Bearings are adjudication items, never suggested north-star edits.
- Cite specifics in each reason: name what the task does and the specific north-star phrase it serves or diverges from. Vague reasons are not reasons.
- DELIVERY, NOT PROJECTIONS: reasons describe alignment as it stands right now. Do not use ETA, deadline, velocity, or projection language ("will ship", "on track for", "by Q3"). No forecasting.
- Keep every reason to one sentence. Output one line per candidate and nothing else.`;

/**
 * The single candidate filter, shared by the serializer and the count so the two
 * can only ever differ by the cap. Terminal issues were already removed upstream.
 */
function selectCandidates(roadmapModel) {
  const queue = roadmapModel?.executionQueue;
  if (!Array.isArray(queue)) return [];
  return queue.filter((issue) => issue && issue.stateType !== 'started');
}

/**
 * List the not-yet-started candidates in queue order, capped.
 *
 * @param {{ executionQueue?: Array<object> }} roadmapModel
 * @param {{ cap?: number }} [options] - `cap` overrides the default; zero or negative disables it.
 * @returns {Array<{ identifier: string, title: string, project: string }>}
 */
export function serializeOrientationCandidates(roadmapModel, options = {}) {
  const cap = options?.cap ?? ORIENTATION_CANDIDATE_CAP;
  const candidates = selectCandidates(roadmapModel);
  const kept = cap > 0 ? candidates.slice(0, cap) : candidates;

  return kept.map((issue) => ({
    identifier: issue.identifier || '',
    title: issue.title || '',
    project: issue.projectName || UNASSIGNED_PROJECT,
  }));
}

/**
 * Count the not-yet-started candidates before any cap, so callers can detect
 * dropped ones by comparing with the serialized list length.
 *
 * @param {{ executionQueue?: Array<object> }} roadmapModel
 * @returns {number}
 */
export function countOrientationCandidates(roadmapModel) {
  return selectCandidates(roadmapModel).length;
}

function formatCandidateBlock(candidates) {
  if (candidates.length === 0) return NO_CANDIDATES_LINE;
  return candidates
    .map(({ identifier, title, project }) => `  ${identifier} — ${title} [${project}]`)
    .join('\n');
}

/**
 * Build the chat messages. The north star is inserted verbatim.
 *
 * @param {{ executionQueue?: Array<object> }} roadmapModel
 * @param {string} northStar
 * @returns {[{ role: 'system', content: string }, { role: 'user', content: string }]}
 */
export function buildRoadmapOrientationMessages(roadmapModel, northStar) {
  const candidateBlock = formatCandidateBlock(serializeOrientationCandidates(roadmapModel));

  const userMessage = `Here is the north star:

${northStar}

Here are the not-yet-started candidate tasks to adjudicate (in-progress work is excluded — it already sits on the ship):

${candidateBlock}

Output the bearing lines now — one per candidate, IDENTIFIER | BEARING | reason, and nothing else.`;

  return [
    { role: 'system', content: SYSTEM_MESSAGE },
    { role: 'user', content: userMessage },
  ];
}

/**
 * The same messages as one string, system first. Kept for backward
 * compatibility and testing.
 *
 * @param {{ executionQueue?: Array<object> }} roadmapModel
 * @param {string} northStar
 * @returns {string}
 */
export function buildRoadmapOrientationPrompt(roadmapModel, northStar) {
  return buildRoadmapOrientationMessages(roadmapModel, northStar)
    .map((message) => message.content)
    .join('\n\n');
}

/** Parse one line into a record, or return null if it is not a record line. */
function parseOrientationLine(line) {
  const firstPipe = line.indexOf('|');
  if (firstPipe === -1) return null;

  const identifier = line.slice(0, firstPipe).trim();
  if (!identifier) return null;

  // Only the first two pipes separate fields; later ones belong to the reason.
  const rest = line.slice(firstPipe + 1);
  const secondPipe = rest.indexOf('|');
  const rawBearing = secondPipe === -1 ? rest : rest.slice(0, secondPipe);
  const reason = secondPipe === -1 ? '' : rest.slice(secondPipe + 1).trim();

  const token = rawBearing.trim().toUpperCase();
  const archived = token === OFF_COMPASS_TOKEN;

  return { identifier, bearing: archived ? '' : token, reason, archived };
}

/**
 * Parse raw model output into records, in line order.
 *
 * Deliberately strict about format and silent about vocabulary: bearings are not
 * validated here (the generate route does that), and other formats are not
 * repaired, so format drift yields nothing usable and the route can show a notice.
 *
 * @param {unknown} text
 * @returns {Array<{ identifier: string, bearing: string, reason: string, archived: boolean }>}
 */
export function parseOrientationLines(text) {
  if (text === null || text === undefined) return [];

  return String(text)
    .split(/\r?\n/)
    .map(parseOrientationLine)
    .filter((record) => record !== null);
}
```

I haven't run this. Two choices the definition left open:

- **Frozen vocabulary:** `ORIENTATION_BEARINGS` is frozen because the route and ship view share it. Any existing code that mutates it, such as an in-place `sort()` or `reverse()`, will now throw.
- **Titles are not altered:** a title containing a newline would span more than one line in the prompt.