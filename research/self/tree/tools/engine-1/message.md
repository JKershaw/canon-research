Build the page that comes first below, mechanics/tools/engine.md. The pages after it are there to help you build it.

Return one complete file in a single fenced code block. Wherever the pages leave something open, decide for yourself.

===== mechanics/tools/engine.md =====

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

===== mechanics/tools.md =====

# Tools

Small commands that save some copying and pasting. You can use Canon without them.

- [Build](tools/build.md): give a page to an AI and save what it writes.
- [Compare](tools/compare.md): ask several builds the same questions and show where they differ.
- [Engine](tools/engine.md): build, compare and improve a description by itself, within a budget.
- [Site](tools/site.md): put Canon's pages into Canon's website.

An AI wrote each one from its page here. When a page changes, the command is written again. They live in `canon/`, next to the `tree` folder that holds the pages.

Made with [Node](../packs/node.md).

===== mechanics.md =====

# Mechanics

A Canon description is a folder of text files that link to each other. There is nothing to install.

- [Pages](mechanics/pages.md): what goes in a page, and how pages link together.
- [Tools](mechanics/tools.md): small commands that save some copying and pasting.
- [Tracing](../definition/spec.json): an older, optional tool that records which code came from which part of a description. It is useful when the code has to be kept for a long time or changed by hand.

===== canon.md =====

# Canon

A way to make software by describing it in plain English and having an AI write the code.

- You write a description. It can be one sentence, or a folder of pages that link to each other.
- You give it to a builder, which is usually an AI. The builder writes the software.
- You try the result. If something is wrong or missing, you add to the description and have the software built again. Nobody edits the code by hand.
- Whatever the description leaves out is up to the builder. If you care about a detail, write it down.
- Some details have to come out exactly as written, such as an API that other programs call. We call those details firm.

## Opens into

- [Website](website.md): the page that introduces Canon.
- [Readme](readme.md): the introduction for people who find the project on GitHub.
- [Mechanics](mechanics.md): how the pages work, and the tools.
- [Process](process.md): how to write a description and improve it.
- [Packs](packs.md): descriptions that many projects can reuse.
- [Bakery](examples/bakery.md): a small example.

===== packs/node.md =====

# Node

JavaScript on a current version of Node.js.

- It uses what is built in before reaching for a library.
- It starts with one command.

===== process/settling.md =====

# Settling

Have the same description built several times and compare the results. Where they differ, the description left something out.

1. **Build.** Give the same description to about five builders who cannot see each other's work. Use different AI models if you can.
2. **Ask.** Give the description and the results to another AI, the reader. It writes questions for the owner, who is the person deciding what the software should do. There are two kinds of question.
   - *Where do the results differ?* "Some versions drop work that nobody picks up for a day, and some keep it for ever. Which did you want?"
   - *What did every builder assume?* "Every version lets you cancel work that somebody has already started. Is that what you want?"
3. **Answer.** If the owner has a preference, add a line to the description. If the results are already right, add nothing. If the owner does not mind, say in the description that this is left open on purpose, so that nobody asks again.
4. **Build again.** Ask the old questions of the new results, as well as new ones. A new line can change something that used to be right, and it can change it in every build at once, so compare with the last round too.
5. **Repeat** until the only differences left are ones the owner does not mind. We call the description settled.

- A good question is about something a person would notice when using the software, and never about code. The reader proves that each question is real by running the results.
- After any change to the description, do this again. The new questions should be about the change. If something unrelated is different, find out how the two are connected.
- An answer can cause a new problem, which is another reason to go round again.
- Results that agree can still be wrong, because AI models tend to make the same assumptions. Nobody will ask about something only the owner knows, so the owner has to look too.
- To find out whether a line matters, take it out and build again. If nothing changes, leave it out.

===== mechanics/tools/compare.md =====

# Compare

Asks several builds the same questions and shows where they differ. It is for step 2 of [Settling](../../process/settling.md).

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
