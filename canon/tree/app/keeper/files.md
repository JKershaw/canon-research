# What it knows

What lies in a folder that the app looks after. All of this is firm, because other tools and people read it too.

| Where | What |
| --- | --- |
| `canon/` | The description, as [Pages](../../mechanics/pages.md) says. Packs are in `canon/packs/` |
| `canon/canon.json` | The few things that can't be read from the pages. It may be missing |
| `made/` | What was built and is in use, unless `canon.json` names another folder |
| `data/` | What the software that was built has saved, unless `canon.json` names another folder |
| `.canon/` | What the app remembers |

What belongs to a person and not to a project is in `~/.canon-app/`, or where `CANON_HOME` says, and only that person can read it:

- `projects.json`: the list of projects, `[{ name, place, first, branch, opened, seen }]`. `first` is the page about the whole if it isn't clear and the project is only for looking, `seen` is when somebody last pressed **Seen** there, with what they had seen, and `looked` when they last read what has happened.
- `settings.json`: `{ workers, messages }`, which goes before what a project says about workers
- `agreed.json`: which commands somebody has agreed to run, and where
- `places.json`: for each project the port of the app and those of its parts, and its budget as `{ dollars, since }`
- `running/`: one file for each project that is open, `{ place, pid, address, word, version }`, with the version that it was when it started, because an update changes the files under a running app
- `repositories/`: the copies of repositories, and `packs/`, the packs that were taken from elsewhere

`canon.json` holds, each of them optional:

- `first`: the page about the whole, such as `shop.md`. If it is missing, it is the only page that lies directly in `canon/` and has a folder of its own name, or else the only page there, or else the only one there that no other page leads to. If that isn't clear, the app asks and writes it down, or only remembers it if the project is for looking.
- `pages`: a folder inside `canon/`, if the pages lie there and not in `canon/` itself. Everything here that says `canon/` then means that folder, except for `canon.json`.
- `parts`: a list of `{ name, page, folder, needs }`, for something that is cut into [parts](../../process/large/parts.md). `folder` is inside the folder for what was built. Without `parts`, there is one, with the name and the page of the whole. A page belongs to the nearest part above it, so the page of one part can lie inside another. `needs` are the names of parts that this one is made with. If those are being built too, it waits for them.
- `meet`: the page that says how the parts meet
- `made`: the folder for what was built. It and the parts' folders are inside this folder, and neither the folder itself nor in `canon/`, `.canon/` or `.git/`. Anything else is refused.
- `data`: the folder for what the software saves. The same rules hold for it, and it isn't inside the one for what was built.
- `packs`: where copied packs came from, as `{ NAME: ADDRESS }`
- `workers`: see [Workers](../work/workers.md)
- `start`: the command that starts the whole, if it is cut into parts. It runs in the folder for what was built. For a part, and for a whole without parts, the builder names it, and it runs in the folder of that part.
- `tests`: a command that tries what was built, for a project that has tests of its own. It runs in this folder after every build and before a check.
  - `MADE` names a folder with everything that was built, the new part in its place, and `DATA_DIR` an empty one. It ends with 0 if all is well, and every line it prints that begins with `not ok` is shown beside the answers.
  - While there is one, the part that was just built is `not_true`, or the whole if it ran before a check.
  - The tests don't lie in `canon/`, so that no builder is given them, and the app never tells a builder what they found.
- `limits`: `{ dollars, minutes, at_once }`. The first two are for one part, however many goes a check of it takes.
  - Without them it is 10 dollars, 45 minutes and 3 at once.
  - For the light it is 4 dollars and 30 minutes for each go of up to 12 pages, for everybody in it together.
  - For whoever reads, sorts, explains, or takes in what somebody said, it is 2 dollars and 10 minutes. None of these is ever more than for a part.
  - The app doesn't limit a worker's memory.

When the app writes into `canon.json`, it changes only what is new. All else stays as somebody wrote it, line breaks too.

`canon.json` can come from somebody else, and its `workers`, `start` and `tests` can hold a command. So before the app runs a command from there for the first time, it shows it and asks, and remembers the answer outside this folder. For any other command it asks again.

## What the software saves

A new build takes the place of the one before, with everything in its folder. So there is another place, which the app never touches.

- When it starts something, it names that folder in `DATA_DIR`: `data/`, or `data/NAME/` for a part. How to use it is in the pack [Storage](../../packs/storage.md), and in what form things are saved is for the project's own page to say.
- When the app makes `data/`, it puts a `.gitignore` in it that keeps everything there out of git, because it can be private. That is the only thing that it ever writes there.
- If the software has saved something among its own files instead, the next build won't have it. The app says so before it builds again, and offers to copy the pack. If that happens while a build is going on, the new one is kept but not put in use, until somebody has decided.

## Lines

A line that can be checked is one point of a list, one row of a table except its heading, or one paragraph. A point under another one is a line of its own, and the upper one's text goes without it. The text of a row is its cells with `: ` between them. A quote or a block of code belongs to the paragraph or the point before it, and is a line of its own if there is none before it under the same heading. A page's title, headings and lines that only name packs aren't lines. 

A line is firm if it says "This is firm", or ends with "Firm." If it says "All of this is firm", so is every line after it, up to the next heading of the same or a higher level. Under the title, that is the whole page. Nothing else makes a line firm.

The app numbers the lines from 1 through the pages of a part: its own page first, then those that belong to it, in the order in which they are named, each followed by its own. Pages that belong to no part are numbered from 1 each. The same number is shown everywhere. The text of a line is as it stands in the file, with its Markdown, without the sign of the list, and with its rows joined by one space. In files, `line` is always this text. In what is asked and done, `line` is the number, and `text` stands beside it.

An answer belongs to the exact text of its line, on its page. When the text changes, the answer no longer counts, and when it is changed back, it counts again. When a part is built again, its old answers don't count any more, but the app still shows what they were, and which lines were true before and aren't now. What the owner decided stays, as [Yours to decide](../work/decide.md) says. When an earlier build is put back, its answers count again.

The whole has lines too, those of the first page and of `meet`, and is checked like a part. If there are `parts`, it is called `*` wherever the name of a part is asked for or given, and people read the project's name. It has no build of its own. Without `parts` there is one part and nothing beside it.

## What needs building and checking

- A part needs building when it never was, or when one of its pages or a pack that it was made with has changed since, whether a page names it or the builder chose it. A pack that was only taken from the shelf, and is in no page yet, is an exception: when a new version of the app brings another one, the app says so and leaves the part as it is.
- **Changed or made anew.** When what is new, changed, gone or marked with `mend` since the build in use is no more than a third of the lines that the part has now, building it means that a worker gets what is in use, with the old words and the new ones of these lines, and [changes it](../../process/faults.md#mended-or-built-again). Otherwise it is made from nothing. So it is when a pack has changed, when the old words can't be had any more, or when it was changed that way five times in a row, because only making it anew shows whether the pages still say everything.
  - If nothing has changed and somebody wants it built all the same, it is made from nothing too.
  - A person can always choose the other way, and sees what each may cost.
  - What was changed becomes a build of its own like any other, and can be put back.
- When a line was only changed to say what the software does already, it needs checking and not building. The app asks which of the two it is, if somebody changes a line that isn't true. If it is this, the page as it is then goes into `also_fits` of the build. That is so only if nothing else on the page has changed since it was built. Otherwise the part still needs building, whichever was answered last. A page has changed since if its hash is neither there nor in `made_from`.
- An answer that says `mend` makes its part need building, until the next build. So does a line that a check found not true when the sorter says that its page is clear and only the software is wrong: the app writes `mend` beside that answer of the check, with the number of the sort, so that nobody has to type an answer of their own. Nothing is built until the owner agrees to the build, and an answer of their own to the line still counts instead. While such a mend is due, the next step is to build that part, and not that it is built and to open it.
- When the first page or `meet` has changed, the app says so at every part, and a person decides which ones to build again. `build` without a name leaves those out and names them.
- A part needs checking when it was built and some line of its pages has no answer that counts.
- A line whose answer was found with a neighbour that is another one now is `stale`: it is tried again, and is counted only as that. A line that nobody has tried is not tried, and not `stale`.
- When a part has been built again, the app suggests checking the parts beside it, because something in them may have stopped working.

The state of a part is the first of these that fits: `never_built`, `changed`, `perhaps_changed` if only the first page or `meet` did, if a finished part that it uses is another one now than when it was built or last checked, or if nobody can tell, `not_true`, `not_checked`, `to_look_at` if somebody couldn't tell, and `done`. If nobody knows what was built, as in a project of somebody else's without `.canon/`, it is `unknown`. A line that was accepted counts as true for this.

## In `.canon/`

- `builds/NUMBER/`: one for each time a part was built or checked. A number is never used twice.
  - In it are `job.json`, `message.md`, `answer.md`, `pages/` as they were, `notes.md`, `lines.json`, and `made/`, which holds what was made.
  - The one in use keeps its `made/`, and so do the last five of each part that were in use before it, and any in which there is something that the app didn't put there.
  - One that was finished and not taken keeps it until the part is built again.
  - If it is gone, the app offers the pages of that day alone, and says why.
- `job.json`: `{ number, kind, part, worker, model, started, ended, state, why, cost, dollars, minutes, in_use, was_in_use, opened, from, made_from, also_fits, packs, tests }`.
  - `worker` is the name of the worker and never its command, which can hold a key. `was_in_use` is when it last was, and `opened` when somebody first opened it.
  - `kind` is `read`, `build`, `check`, `sort`, `say`, `light` or `explain`. The jobs of a [round](../work/round.md) have the same `round`, a number.
  - `state` is `waiting`, `running`, `done`, `failed`, `stopped` or `cut_off`, and `why` says more in one sentence.
  - Times are ISO texts, `cost` is `null` if it isn't known, and `dollars` and `minutes` are the limits.
  - `from` is the number of the build that this one was changed from, and is left out if it was made from nothing.
  - `in_use` is true for the build that is in use, and `made_from` is an object that holds, for each page of the part, the first page, `meet` and each pack it was made with, the SHA-256 of the file's bytes in hex, such as `{ "app/window.md": "9f2c…" }`. Each finished part that went along is in it too, as `parts/NAME` with one hash over the names and the bytes of its files.
  - A check has one of its own, for what it was tried with. So somebody who has only this file can tell what has changed since.
  - In a job without it, from an earlier version of the app, `pages/` is compared instead. If that is missing too, the part is `perhaps_changed`.
  - `packs` is a list of `{ name, chosen }`, where `chosen` is true if no page named it. `tests` is `{ passed, not_ok: [text] }`, if the project has any.
  - For `light`, `part` is `null`, `pages` is the list of pages, and `cost` is that of everybody together.
- `answers.json`: an object with a list for every part, `{ page, line, answer, saw, picture, by, build, check, accepted, mend, sorted }`.
  - `line` is the text of the line, `answer` is `true`, `false`, or `null` for "can't tell". A line that nobody has tried isn't in the list.
  - `build` and `check` are the numbers of the build that was tried and of the check.
  - For the whole, `build` is `null`, because it has no build of its own, and its answers count until their line changes.
  - `accepted` is the reason, if the owner gave one. `picture` is the name of a file in `seen/`, if whoever tried it took one.
  - `by` is `person` if somebody has answered it themselves, and `mend` is true if they have said that the software is wrong and not the words. `mend` is true as well, and `sorted` is the number of the sort, when a sorter said so of what a check found.
  - Of two answers to one line, the last one counts, and both are kept.
- `decided.json`: what builders had to decide, an object with a list for every part, `{ page, line, asked, decided, answer }`. `line` is the text of the line that it is about, or `null`. `answer` is `keep`, or what the owner wants instead. It is left out while nobody has said.
- `said.json`: what somebody [said in their own words](../work/say.md), a list of `{ when, text, picture, state, about }`. `state` is `waiting`, `to_decide`, `to_build` or `settled`, and `about` holds the page and the text of the line that came of it.
- `decide.json`: what the [owner has to decide](../work/decide.md), a list of `{ number, kind, about, text, seen, picture, answers, state, answer, job }`.
  - `kind` is `not_true`, `cannot_tell`, `decided`, `contradiction`, `light`, `packs`, `said` or `round`, for a round whose result is worse than what is in use. `about` is `[{ page, line }]`.
  - `answers` is a list of `{ letter, text, does, changes }`, where `changes` is `[{ page, old, new }]`, what this answer writes onto the pages, and `does` is one of these: `right`, if the person says that the line is true, `keep`, which writes onto the page what the software does already, `change`, which writes there what it doesn't do yet, `build`, which says that the software is wrong, `use`, which puts the builds of that round in use, `accept` or `nothing`.
  - After `keep` the part needs checking, and after `change` and `build` it needs building. None of them starts any work. `state` is `open`, `later`, `dropped` or `settled`. Each keeps its number, and none is used twice.
- `rounds.json`: a list of `{ round, parts, dollars, spent, builders, started, ended, state, why }`, with the states of a job, and `asking` when it waits for the owner
- `drafts/`: text that isn't saved yet, under the page's path
- `seen/`: the pictures that checkers took. They are asked for JPEG, no wider than 1280, and only where a picture shows what words can't. One that no answer and nothing to decide refers to any more is deleted. They stay on this computer, because there would soon be more of them than of everything else.
- `history/`: every version of a page that was saved with the app, or that the app found changed, as `DAY-TIME/` and the page's path. A git repository doesn't get it.
- `light/`: what others made of the words, in `light.json`, with the pictures that belong to it. See below.
- `.gitignore`: written by the app, so that a git repository gets `answers.json`, `decided.json`, `decide.json`, `rounds.json`, `light/`, every `job.json` and the notes, and nothing else from here. Somebody who only looks at a project then sees how true it is and what it cost.

A build that was cut off is kept, but not put in use by itself.

## In the light

`light.json` is what the [workbench](../workbench.md) shows: `{ rounds: [{ number, when, how, by, cost, pages, things }] }`, the oldest first. Every time that somebody looked is a round of its own.

- `how` is `asked` if the builders only said what they would make, and `made` if they made it. `by` is how many there were. `pages` holds the SHA-256 of each page that this round is about, as in `made_from`. A page has changed since somebody looked if the last round about it has another one.
- A thing is `{ id, page, kind, name, ask, now, lines, sheets, groups }`. `kind` is `sees`, `happens`, `says`, `keeps`, `promises` or `means`. `name` has a few words, and `ask` is the question. When a page is looked at again, a thing that is still there keeps its `id`.
- `now` is how it really is, `{ text, picture, place }`, or `null` if there is nothing yet or nobody could tell. `picture` is the name of a file in this folder with a transparent background, and `place` is `[left, top, width, height]` on a page that is 1000 wide. Both can be missing. For `happens`, each line of `text` is a step.
- `lines` are the texts of the lines on that page that decide it. It is empty if nobody has written about it.
- `sheets` holds one for each builder, always in the same order: `{ text, picture, place, group, own }`. `text` is `null` if the builder has nothing of the kind, and `own` is true if it says that it chose for itself.
- `groups` is a list of `{ group, sentence }`: the sentence that would lead there. Sheets with the same `group` mean the same to somebody who uses it. `0` is always how it is now.

A thing is as **loose** as the share of its builders who aren't in the largest group, and as **red** as the share who aren't in group 0. If `now` is `null`, it has no red. A page has the average of its things.
