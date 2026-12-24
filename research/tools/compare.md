# Compare

Asks several builds the same questions and shows where they differ. It is for step 2 of [Settling](../../canon/tree/process/settling.md).

`node canon/compare.mjs QUESTIONS RUNNER BUILD...`

All of this is firm, except how the printed page looks.

- `QUESTIONS` is a text file holding one JSON object, `{"questions":[{"kind","ask","probe"}]}`. There may be other text around it, because it usually comes straight from an AI. `kind` is `differ` when the builds should disagree and `assume` when they should all agree. `probe` is the body of an async JavaScript function that returns a short string saying what a build does.
- `RUNNER` is a JavaScript module that knows how to run this project. Its `open(build)` returns, or promises, `{ args, close }`. The names in `args` are the names the probe can use. `close()` may be missing.
- `BUILD` is anything the runner understands, usually a folder.
- Every question is asked of every build, with a newly opened build each time, and always closed afterwards. Up to eight run at once. A probe that fails, or takes longer than ten seconds, has the answer `failed: ` and the reason.
- It prints a page for the owner. The questions the builds disagree on most come first. Each shows the question, then each answer with how many builds gave it. A question is marked when the builds did not behave as its `kind` says, or when a probe failed.
- The last line is `Two builds differ on N% of questions.` N has one decimal place. It is the chance that two different builds, picked at random, give different answers, averaged over the questions.
- With `JSON=path` in the environment it also writes `{ percent, questions: [{ kind, ask, holds, answers }] }` there, in the original order. `answers` maps each build to its answer. `holds` is false for a marked question.
- Builds may be code nobody has read, so a build that crashes must not take the comparison down with it.
