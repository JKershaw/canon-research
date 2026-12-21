## Surface

This module builds the prompt that asks a model to give each not-yet-started roadmap task a compass bearing against a fixed north star, and it parses the model's line-based reply. It is an ES module made of pure functions. It imports nothing and touches no files, environment variables, collections or network.

**Input shape: `roadmapModel`.** Only `roadmapModel.executionQueue` is read. It is an array of issues, already in priority order and already stripped of terminal issues by whoever built it. The fields used on each issue are `identifier`, `title`, `projectName` and `stateType`.

**Exports**

- `ORIENTATION_BEARINGS`: the array `['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']`, in that order. It is the shared bearing vocabulary, also used by the generate route for validation and by the ship view for angles.
- `ORIENTATION_CANDIDATE_CAP`: the number `200`. It is the safety limit on candidates in one call.
- `serializeOrientationCandidates(roadmapModel, options = {})` returns `Array<{ identifier: string, title: string, project: string }>`. It lists the not-yet-started candidates, capped. `options.cap` (number) overrides the default cap.
- `countOrientationCandidates(roadmapModel)` returns a number. It counts the not-yet-started candidates before any cap, so callers can detect dropped ones.
- `buildRoadmapOrientationMessages(roadmapModel, northStar)` returns `[{ role: 'system', content: string }, { role: 'user', content: string }]`. It builds the chat messages; `northStar` is a string.
- `buildRoadmapOrientationPrompt(roadmapModel, northStar)` returns a string. It is the same two message contents, system first, joined by one blank line (`\n\n`). It is kept for backward compatibility and testing.
- `parseOrientationLines(text)` returns `Array<{ identifier: string, bearing: string, reason: string, archived: boolean }>`. It parses raw model output into records in line order.

## Rules

**Candidates**

- Exclude issues whose `stateType` is exactly `'started'`, and skip null or otherwise falsy entries. Keep everything else, including issues with no `stateType`; do not re-filter completed, canceled or duplicate issues.
- Preserve queue order. The cap keeps the first entries and drops the tail.
- A missing model or missing queue gives an empty list and a count of 0.
- A missing or empty `identifier` or `title` becomes an empty string, and the issue is still included. A missing or empty `projectName` becomes `Unassigned`.
- A null or undefined `cap` means the default of 200. A zero or negative `cap` disables the limit.
- The count and the serialized list must always apply the same filter, so they differ only by the cap.
- The module does not report dropped candidates itself; the caller does that by comparing the count with the list length.

**Messages**

- The message builder always uses the default cap.
- The north star is inserted verbatim, with no trimming, escaping or fallback text.
- Each candidate is one line, in list order: two spaces, the identifier, space, em dash, space, the title, space, then the project in square brackets. For example: `  LIN-123 — Add signup form [Onboarding]`.
- With no candidates, the candidate block is this single line, including its two leading spaces: `  (no not-yet-started candidate tasks)`.
- The system message is exactly the following, with no leading or trailing newline. The bearing list in it is the vocabulary joined with a comma and space.

```
You are a critical evaluator assigning each candidate task a COMPASS BEARING against a fixed north star. You are not a cheerleader. Your lens is normative judgment: how directly does each task, as it stands, serve the stated intent?

OUTPUT FORMAT — read this exactly. Emit ONE LINE PER CANDIDATE, nothing else. Each line is three fields separated by a vertical bar:

  IDENTIFIER | BEARING | reason

  IDENTIFIER — the task identifier verbatim (e.g. LIN-123). Never alter it.
  BEARING    — one token from this set ONLY: N, NE, E, SE, S, SW, W, NW, OFF.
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
- Keep every reason to one sentence. Output one line per candidate and nothing else.
```

- The user message is exactly the following, with no leading or trailing newline. `{NORTH STAR}` and `{CANDIDATE LINES}` mark where the north star and the candidate block go.

```
Here is the north star:

{NORTH STAR}

Here are the not-yet-started candidate tasks to adjudicate (in-progress work is excluded — it already sits on the ship):

{CANDIDATE LINES}

Output the bearing lines now — one per candidate, IDENTIFIER | BEARING | reason, and nothing else.
```

**Parsing**

- Null or undefined input gives an empty array. Any other non-string is converted to a string first.
- Each line is handled independently. Blank lines, lines with no `|`, and lines with nothing before the first `|` are skipped silently. Parsing never throws because of a bad line.
- Only the first two pipes on a line separate fields. Any later pipes are part of the reason and are kept.
- All three fields are trimmed. The bearing is upper-cased; the identifier and reason keep their case.
- A line with only one pipe is still returned: everything after the pipe is the bearing, and the reason is an empty string.
- A bearing of `OFF`, in any case, gives `archived: true` and `bearing: ''`, with the reason kept. Every other line gives `archived: false`.
- The parser does not check bearings against the vocabulary. Unknown, full-word or empty bearings are returned as they are (upper-cased), because the generate route validates them.
- Do not add tolerance for other formats: no JSON parsing, no mapping of `NORTH` to `N`, and no stripping of bullets, numbering, code fences or table-style leading pipes. Format drift is meant to yield nothing usable downstream so that the route can show a notice.
- Do not remove duplicate identifiers or check identifiers against the candidate list.