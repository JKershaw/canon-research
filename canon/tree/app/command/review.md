# Review

`canon review` says, on one screen, what works today, what was asked for, where the two differ and what is waiting for the owner. An AI gets the very same thing as JSON, and anybody a page of it that needs nothing else. All three are the `review` of [Asking and doing](../service.md), the snapshot that [Review](../keeper/review.md) describes, so that they can be compared number for number. `canon compare` puts two versions side by side in the same way. All of this is firm, except for the wording. A reference in brackets, such as (S1), names the requirement of the proposal of 25 December 2026 that a line serves.

## The snapshot

- `canon review --json` prints the answer of `review` and nothing else. (S4)
- The window, `canon review --json` and `canon review --page` that are taken of the same state of a project have the same `snapshot.id`, and each shows it. (S4)

## The page

- `canon review --page FILE` writes the same snapshot as one HTML file that needs nothing else: no network, no other file and no running app. It can be sent, opened from a disk or put on a web server. (S1, O5)
- The JSON object is in the file as well, unchanged, in `<script type="application/json" id="canon-review">`, so that an AI reading the file gets the same numbers as a person looking at it. (S4)
- The top of the page names the project, the revision (its first 12 characters, with "not committed changes" if `dirty`), the first 12 characters of the snapshot's `id`, when it was taken and by which version of Canon. Then, in this order: how many lines work, fail, conflict, nobody could tell, weren't tried and are stale; the gaps; the decisions; the work going on; what was spent, and what is unknown. (S1)
- Every number on the page is a link to the list of the lines behind it, also the number of lines whose evidence has no revision, under what isn't known, and every gap to its line. Each line shows its words, its state as a word, and its observations, each with its answer, who, where it came from, the revision, when, why it counts and what was seen, with "not recorded" for what isn't known and "superseded" where it is. A line without any says that it wasn't tried and that there is no evidence. (S1, U2)
- A decision shows its question, its answers, the recommended one, or that there is no recommendation, and the sorter's reason in either case, as its own sentence in the sorter's words, such as "Recommended: b. The sorter's reason: The bell is too loud.", with one full stop at its end, then what can go on without an answer and the lines it is about as links. The terminal says the same. (S3)
- States are written as words, such as "fails", "conflicting" or "not tried", and never only shown by colour. (S2)
- From a phone of 360 pixels to a large monitor, nothing is cut off and the page doesn't scroll sideways. (S1)
- The list that somebody opened is in the address after `#`, such as `#fails`. Opening the page again with that address opens the same list. (O5)
- The page says that it is only a snapshot: it shows no work as going on that wasn't going on when it was taken, and says that it doesn't change by itself. (O5)

## Comparing

- `canon compare [FROM] [TO]` prints the answer of `compare` for these two sides: `agreed`, `proposed`, a git revision, or a FILE that `canon review --json` wrote. Without them it compares `agreed` with `proposed`. (S2, D2)
- It prints first what each side is, with its revision and its snapshot, and says of a side that isn't built that it is a proposal without a build. Then how many lines were added, removed, edited and are unchanged, the lines whose behaviour or evidence is different, the disagreements, and what is unknown. (S2, E2)
- `--json` prints the object and nothing else, and `--page FILE` writes it as one HTML file in the same way as the review's page, with the object in `<script type="application/json" id="canon-compare">`, every count a link to its lines, also each number of lines under what isn't known, and each change said in words. Where nothing is unknown, the page and the terminal say so, and never show an empty heading. (S2, S4)

## In the terminal

- `canon review` without `--json` or `--page` prints the same as the top of the page, as text, with the `ref` of each gap, and ends with 0. (S1)
- `canon review` and `canon compare` change nothing in the project and start no work. They need no running app and no network, and write nothing but the file that `--page` names, also in a project that was never opened before. (U1)
