# Engine

Spends a budget on finding out what a description leaves out, and stops when there is little left to find. It does the [Settling](../../process/settling.md) steps by itself.

`node canon/engine.mjs FOLDER`

It works best with an existing project to learn from. Then the project answers the questions, and the engine writes the description that would lead a builder to make it. All of this page is firm, except how the report looks.

## The folder

- `description.md` is the description. The engine adds lines to it.
- `reader.md` is what to tell the reader.
- `engine.json` holds these settings. Paths in it start from the folder.
  - `budget`, in dollars, and `batch`, how many builds to make in each turn
  - `ask`, which tells a builder what to return, and `file`, the name for the file it writes, such as `queue.mjs`
  - `builders`, a list of `{ name, command }`
  - `starts`, a list of `{ name, text }`. A start is a few words that go ahead of everything else a builder is told, to nudge it into thinking differently. It can be empty.
  - `reader`, one `{ name, command }`
  - `runner`, a module as [Compare](compare.md) describes. A build is given to it as the full path of a folder with `file` in it.
  - `real`, the folder of an existing project. It can be missing.

A command runs in a shell, in a new empty folder, with the message as its input. It prints one JSON object, `{ "text", "cost" }`, with the cost in dollars. A command that fails or prints anything else is a build that does not work.

## One turn

1. **Build.** Choose a builder and a start for each build in the batch, and run them all at once. A builder is told the start, then `ask`, then the description, and nothing else. It never sees the real project, the questions or another build.
2. **Read.** Send the reader `reader.md`, the description, the real project's `file` if there is one, and up to four working builds from this turn, from different builders where possible. The answer contains one JSON object, `{"questions":[{"ask","probe","line"}]}`. `line` is a sentence that would settle the question in the description. The new questions join the ones from earlier turns.
3. **Run.** Put every question, old and new, to every build of this turn with Compare, and to the real project twice. Throw a question away for good if its probe fails on the real project or gives two different answers there.
4. **Decide.** A question is a gap when any working build answers it differently from the real project. Add the `line` of each gap to the end of the list under `## Rules` in the description, which is made if it is missing. A question whose line is already there is reported as said but not followed, and is not added again.
5. **Report.** Then start the next turn, unless one of the reasons to stop applies.

Without a real project, a question is a gap when two working builds differ. The engine then stops after one turn, because only the owner can answer. The report lists the questions.

## Choosing

- For each question, every answer except the commonest is worth one point, shared equally between the builds that gave it. A build that does not work gets no points. Between two equally common answers, the one that comes first in the alphabet counts as the commonest.
- A builder's score is its points for each dollar it has cost so far. A start's score is its points for each build. Both count every turn.
- Anything that has never been tried comes first, in the order of the settings. After that, the highest score wins. Each time something is chosen, its score counts for half as much for the rest of that turn, so that a turn is always a mixture.

## Stopping

- It stops when two turns in a row have no gaps that needed a new line. The description has settled.
- It never starts a turn that it expects to go over the budget, judging by what its builders and reader have cost so far.
- It also gives the chance of surprise: across all the questions, the number of answers given by exactly one working build of this turn, divided by the number of working builds. That is about how many new answers the next build would bring.

## What it leaves behind

- `turns/1`, `turns/2` and so on. Each has `description.md` as it was at the start of the turn, `reader-message.md`, `reader-answer.md`, and a folder for each build with `message.md`, `answer.md` and the longest code block of the answer as `file`.
- `questions.json`, a list of `{ id, turn, ask, probe, line, real, answers }`. `answers` maps each build, such as `2/5` for the fifth build of turn 2, to its answer.
- `log.json`: `{ spent, stopped, turns: [{ turn, spent, builds: [{ id, builder, start, cost, works, points }], gaps, added, surprise }] }`. `spent` in a turn is the total so far. `gaps` and `added` are counts. `stopped` is `settled`, `budget` or `owner`.
- `report.md`, for the owner: what was added and why, what every build already got right without being told, what is said but not followed, how the chance of surprise and the cost changed, and the scores of the builders and starts.

Running it again carries on after the last finished turn. Builds are code that nobody has read, so one that crashes or never ends must not stop the engine.
