# Engine

Writes the description of an existing project, and spends a budget on finding out what the description still leaves out. It does the [Settling](../../canon/tree/process/settling.md) steps by itself.

`node canon/engine.mjs FOLDER`

An AI is used to describe, to build and to explain. Finding the differences takes thousands of random tries and no AI, so it costs nothing. All of this is firm, except how the report looks.

## The folder

- `description.md` is the description so far. It can be one sentence.
- `use.md` says how a program is used from code: what a test receives, and what to avoid because it changes by itself, such as random ids.
- `engine.json` holds these settings. Paths in it start from the folder.
  - `budget`, in dollars, and `batch`, how many builds to make in each turn
  - `detail`, which is `ordinary` or `unusual`, and `close`, a percentage. Together they say when the description is good enough.
  - `ask`, which tells a builder what to return, and `file`, the name for the file it writes, such as `queue.mjs`
  - `builders`, a list of `{ name, command }` with the cheapest first
  - `starts`, a list of `{ name, text }`. A start is a few words that go ahead of everything else a builder is told, to nudge it into thinking differently. It can be empty.
  - `reader`, one `{ name, command }`
  - `runner`, a module as [Compare](compare.md) describes. It is given the full path of a folder with `file` in it, and what it returns as `args` is what a test receives.
  - `real`, the folder of the existing project, with `file` in it

A command runs in a shell, in a new empty folder, with the message as its input. It prints one JSON object, `{ "text", "cost" }`, with the cost in dollars. A command that fails or prints anything else gave no answer. A build with no answer, no code or code that cannot be opened does not work.

## What the reader is told

The words are on three pages: [Describe](engine/describe.md), [Pretend users](engine/users.md) and [Explain](engine/explain.md). The engine reads them each time it runs, from `tree/mechanics/tools/engine/` next to `engine.mjs`. It sends the quoted lines, which start with `>`, without that mark. So changing those words changes the engine without building it again. Everything else the reader is given comes after them, each part under a heading that says what it is.

## Getting ready

This happens once. The reader is asked for two things, at the same time.

1. **The first description.** It is given the Describe words, the description so far and the real project's `file`. The lines it returns go under `## Rules` in the description.
2. **Two pretend users.** It is given the Pretend users words, `use.md`, the description so far and the real project's `file`. It returns two function bodies, `ordinary` and `unusual`. Each receives `random`, which gives a number from 0 up to 1, and then the runner's `args`. Each returns `{ did, saw, crashed }`. The first two are short strings: what the user did, and everything the program showed. `crashed` is true if the program broke in a way that nobody intended, and can be missing.

If the pretend users do not work on the real project, the reader is asked once more, with the error. If they still do not work, the engine stops and says so.

## One turn

1. **Build.** Choose a builder and a start for each build, and run them all at once. A builder is told the start, then `ask`, then the description, and nothing else.
2. **Compare.** Each pretend user makes 1,000 tries with every build and with the real project. The number of the try decides the random numbers, so they are the same for all of them and in every turn. Every try starts from a fresh `open` of the runner. Leave out a try if the real project shows two different things when it is done twice, or if it crashed. A crash is an accident to tell the owner about, and nothing to copy. A build differs on a try when `did`, `saw` or `crashed` is not the same as with the real project. Something that crashes, or has not ended after two seconds, counts as a difference and must not stop the engine. Once that has happened five times to a build, count the rest of its tries as differences without making them.
3. **Stop?** See below.
4. **Explain.** Choose up to 24 examples: tries on which a build differs, taking the builds in turn and the shortest `did` first, and never two with the same `did`. Ordinary ones come first while there are any, and take up to 16 of the places. The reader is given the Explain words, the description, the real project's `file`, the lines already offered to the owner and the examples. Each example has a number, says which user it came from, what was done, what the real project showed, and what each different answer was with how many builds gave it. The answer is a list of changes. Each has a `line`, and sometimes `replaces`, which is an exact copy of a line to be replaced, `examples`, the numbers of the examples it explains, and sometimes `accident`, which is true if the real project's behaviour looks like a mistake.
5. **Decide.** Some changes are offered to the owner in the report, and are not made: every change marked `accident`, and, if `detail` is `ordinary`, every change that explains only unusual examples. The same line is never offered twice. Make all the others. A new line goes to the end of the list under `## Rules`. If the line to be replaced is not there, add the new one instead. A line that is already there is not added again.

## Choosing

- The first turn uses the first builders in the list. A proof, described below, uses only the first builder. In every other turn, one place in each turn goes to the next builder that has never been tried, and the others go to the highest scores.
- Starts are used in order until each has been tried. After that, the highest score wins.
- For each try, every answer except the commonest is worth one point, shared equally between the builds that gave it. A build that does not work gets no points. Between two equally common answers, the one that comes first in the alphabet counts as the commonest.
- A builder's score is its points for each dollar it has cost so far. A start's score is its points for each build. Each time something is chosen, its score counts for half as much for the rest of that turn, so that a turn is always a mixture.

## Stopping

- `settled`: the builds are close enough, and ten more agree. Close enough means that at least two builds in the turn work, and every build that works differs on no more than `close` percent of the tries. If `detail` is `ordinary`, only the ordinary user counts. If it is `unusual`, both users have to be that close. A few builds can agree by luck, so when a turn is close enough the next turn is a proof: ten builds by the first builder in the list, which is the cheapest, using the starts in order. If the proof is close enough as well, stop. If not, it is a turn like any other, and its differences are explained.
- `stuck`: two turns in a row led to no change in the description.
- `budget`: it never starts a turn that it expects to go over the budget, judging by what its builders and reader have cost so far. A builder that has never been tried is expected to cost five times the dearest build so far. If only that builder would make the turn too dear, use the highest score in its place.

## What it leaves behind

- `ready/`, with `describe-message.md`, `describe-answer.md`, `users-message.md`, `users-answer.md` and `users.json`, which holds `{ ordinary, unusual }`. If the reader was asked twice, the second pair of files has `-2` in the name.
- `turns/1`, `turns/2` and so on. Each has `description.md` as it was when the turn started, `reader-message.md` and `reader-answer.md` if there were any, and folders `1`, `2` and so on, one for each build, with `message.md`, `answer.md` and the longest code block of the answer as `file`.
- `log.json`: `{ ready, spent, stopped, turns: [{ turn, proof, spent, builds: [{ id, builder, start, cost, works, points, ordinary, unusual }], examples, changed, offered }] }`. `ready` is what getting ready cost. `spent` in a turn is the total so far. `ordinary` and `unusual` are the percentages of tries on which that build differs. `proof` is true or false. `examples` is a count. `changed` and `offered` are lists of the changes.
- `crashes.json`: a list of `{ user, did }`, the twenty shortest different tries on which the real project crashed. It is written again in every turn.
- `report.md`, for the owner: what crashes the real project, how many tries do that, what looks like an accident, how close the builds are to the real project and how that changed, what was added and which examples showed it, what is offered, what it cost, and the scores of the builders and starts.

Running it again carries on after the last finished turn, and does not get ready again. If it had stopped, it looks at the reasons to stop again with the settings as they are now.
