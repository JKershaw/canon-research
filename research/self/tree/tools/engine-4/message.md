Build the page that comes first below, mechanics/tools/engine.md. The pages after it are there to help you build it.

Return one complete file in a single fenced code block. Wherever the pages leave something open, decide for yourself.

===== mechanics/tools/engine.md =====

# Engine

Writes the description of an existing project, and spends a budget on finding out what the description still leaves out. It does the [Settling](../../process/settling.md) steps by itself.

`node canon/engine.mjs FOLDER`

An AI is used to describe, to build and to explain. Finding the differences takes thousands of random tries and no AI, so it costs nothing. All of this page is firm, except how the report looks.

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

===== mechanics/tools/engine/describe.md =====

# Describe

What the [Engine](../engine.md) tells the reader when it asks for the first description. These words are firm, and are sent as they are.

> Below are the start of a description and an existing program. Finish the description, so that a builder who reads only the description would make a program that behaves the same way. Keep it as short as that allows.
>
> Write only what somebody using the program would notice. Leave out anything a good builder would do anyway. Leave out anything only a programmer would notice, such as names inside the code or the wording of messages.
>
> Return the list that goes under the heading "## Rules", one plain sentence on each line starting with "- ", in a single fenced code block, and nothing else.

===== mechanics/tools/engine/explain.md =====

# Explain

What the [Engine](../engine.md) tells the reader when it asks what the differences mean. These words are firm, and are sent as they are.

> Below are a description, a real program, and examples of where programs built from the description behaved differently from the real one. Change the description so that the next builders get these right.
>
> Look for the few reasons behind the examples. Several examples often have the same one. For each reason, write one plain sentence that says what the real program does. State it in general, as the owner of the program would, and never mention the examples.
>
> - If a line in the description is wrong, unclear or too narrow, replace it with a better one instead of adding another. Shorter is better.
> - If the description already says it clearly and only one build got it wrong, that is the builder's mistake. Leave it out.
> - If the real program does something that its owner would probably call a mistake, write it as a change of its own with `"accident": true`. The owner will decide. Do not mix it into a line about something intended.
> - Leave out anything only a programmer would notice, and anything that has already been offered to the owner.
>
> Return one JSON object in a single fenced code block, and nothing else: `{"changes":[{"line":"...","replaces":"...","examples":[1,4],"accident":true}]}`. Leave out `replaces` when the line is new, and `accident` when it is not one. Do not start a line with "- ". Return an empty list if nothing should change.

===== mechanics/tools/engine/users.md =====

# Pretend users

What the [Engine](../engine.md) tells the reader when it asks for two pretend users. These words are firm, and are sent as they are.

> Below are a note on how a program is used from code, a description, and the real program. Other programs will be built from the description. We want to find out where they behave differently from the real one, by using them all at random in the same way and comparing what they show.
>
> Write two pretend users. Each is the body of a JavaScript function that receives `random` and then what the note describes. `random()` gives a number from 0 up to 1. Each call of the function is one visit: the user does a few things chosen at random and returns `{ did, saw }`, or `{ did, saw, crashed: true }` if the program broke. `did` is a short text that says exactly what the user did, with the values, so that somebody else could repeat it. `saw` is a text with everything the program showed that a user would care about.
>
> - `ordinary` does what people do every day, in realistic amounts, with realistic values. It should reach everything that people commonly use.
> - `unusual` also does rare things: odd values, limits, mistakes, unlikely orders, and every option. It should reach every behaviour of the real program that a user could notice.
>
> Keep each visit short, so that a difference is easy to understand. Vary the choices enough that a thousand visits cover the program well. When something is only noticed later, look at it later. Use only what the note and the description mention. Do not include the wording of error messages, or anything that changes by itself. Catch errors. If the real program throws that error on purpose, say in `saw` only that there was an error. If nobody intended it, such as `TypeError: x is not a function`, return `crashed: true` as well. Get all chance from `random`.
>
> Return one JSON object in a single fenced code block, and nothing else: `{"ordinary":"...","unusual":"..."}`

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

1. **Build.** Give the same description to about five builders who cannot see each other's work. Use different AI models if you can. Cheap ones find most of what is missing.
2. **Ask.** Give the description and the results to another AI, the reader. It writes questions for the owner, who is the person deciding what the software should do. There are two kinds of question.
   - *Where do the results differ?* "Some versions drop work that nobody picks up for a day, and some keep it for ever. Which did you want?"
   - *What did every builder assume?* "Every version lets you cancel work that somebody has already started. Is that what you want?"
3. **Answer.** If the owner has a preference, add a line to the description. If the results are already right, add nothing. If the owner does not mind, say in the description that this is left open on purpose, so that nobody asks again.
4. **Build again.** Ask the old questions of the new results, as well as new ones. A new line can change something that used to be right, and it can change it in every build at once, so compare with the last round too.
5. **Repeat** until the only differences left are ones the owner does not mind. We call the description settled. A few results can agree by luck, so before you believe it, have about ten more built by a cheap model and compare those too.

- A good question is about something a person would notice when using the software, and never about code. The reader proves that each question is real by running the results.
- After any change to the description, do this again. The new questions should be about the change. If something unrelated is different, find out how the two are connected.
- An answer can cause a new problem, which is another reason to go round again.
- Results that agree can still be wrong, because AI models tend to make the same assumptions. Nobody will ask about something only the owner knows, so the owner has to look too.
- If the new lines are about things nobody would notice, stop.
- To find out whether a line matters, take it out and build again. If nothing changes, leave it out.

===== process/existing.md =====

# Existing software

How to get a description out of software that already exists, so that you can change it by changing words, or have it written in another language.

1. **Ask once.** Show an AI the software and ask for the shortest description that would lead a builder to make the same thing. For something small, this gets most of the way.
2. **Build from it.** The builder sees the description and never the software.
3. **Use both, side by side.** Do the same things with the old one and the new one, and note where they behave differently. If the software can be used from code, have an AI write a pretend user that does things at random. Then thousands of tries cost nothing. The [Engine](../mechanics/tools/engine.md) does this by itself.
4. **Sort the differences.** The owner decides what each one is.
   - *A choice.* "Work that nobody picks up for a day is dropped." Add a line to the description.
   - *An accident.* "It crashes if you type this." Leave it out, and keep a list of what you found. A line that copies an accident can also spoil a good line next to it.
   - *It doesn't matter.* Add nothing.
5. **Repeat** until everyday use shows no differences that matter.

- If the software has tests, run them on the new builds too. They know about things that random use can miss.
- Decide how much detail you want before you start. Matching everyday use takes little. Every odd corner after that costs more and makes the description longer.
- Matching on everything you tried does not prove that two programs are the same.
- Take large software one part at a time.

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
