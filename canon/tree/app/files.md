# What it knows

What lies in a folder that the app looks after. All of this is firm, because other tools and people read it too.

| Where | What |
| --- | --- |
| `canon/` | The description, as [Pages](../mechanics/pages.md) says. Packs are in `canon/packs/` |
| `canon/canon.json` | The few things that can't be read from the pages. It may be missing |
| `made/` | What was built and is in use, unless `canon.json` names another folder |
| `data/` | What the software that was built has saved, unless `canon.json` names another folder |
| `.canon/` | What the app remembers |

The list of projects, the copies of repositories, when somebody last looked, and what was agreed to are kept for each person, outside all projects.

`canon.json` holds, each of them optional:

- `first`: the page about the whole, such as `shop.md`. If it is missing, it is the only page that lies directly in `canon/` and has a folder of its own name, or else the only page there. If that isn't clear, the app asks and writes it down, or only remembers it if the project is for looking.
- `pages`: a folder inside `canon/`, if the pages lie there and not in `canon/` itself. Everything here that says `canon/` then means that folder, except for `canon.json`.
- `parts`: a list of `{ name, page, folder }`, for something that is cut into [parts](../process/large/parts.md). `folder` is inside the folder for what was built. Without `parts`, there is one, with the name and the page of the whole. A page belongs to the nearest part above it, so the page of one part can lie inside another.
- `meet`: the page that says how the parts meet
- `made`: the folder for what was built. It and the parts' folders are inside this folder, and neither the folder itself nor in `canon/`, `.canon/` or `.git/`. Anything else is refused.
- `data`: the folder for what the software saves. The same rules hold for it, and it isn't inside the one for what was built.
- `packs`: where copied packs came from, as `{ NAME: ADDRESS }`
- `workers`: see [Workers](workers.md)
- `start`: the command that starts the whole, if it is cut into parts. For a part, and for a whole without parts, the builder names it.
- `tests`: a command that tries what was built, for a project that has tests of its own. It runs in this folder after every build, and finds what to try in the folder that `MADE` names. It ends with 0 if all is well, and every line it prints that begins with `not ok` is shown beside the answers. The tests don't lie in `canon/`, so that no builder is given them, and the app never tells a builder what they found.
- `limits`: `{ dollars, minutes, at_once }`. The first two are for one part, however many goes a check of it takes. Without them it is 10 dollars, 45 minutes and 3 at once. For the light it is 4 dollars and 30 minutes for each go of up to 12 pages, for everybody in it together, and never more than for a part. The app doesn't limit a worker's memory.

`canon.json` can come from somebody else, and its `workers`, `start` and `tests` can hold a command. So before the app runs a command from there for the first time, it shows it and asks, and remembers the answer outside this folder. For any other command it asks again.

## What the software saves

A new build takes the place of the one before, with everything in its folder. So there is another place, which the app never touches.

- When it starts something, it names that folder in `DATA_DIR`: `data/`, or `data/NAME/` for a part. How to use it is in the pack [Storage](../packs/storage.md), and in what form things are saved is for the project's own page to say.
- If the software has saved something among its own files instead, the next build won't have it. The app says so before it builds again, and offers to copy the pack.

## Lines

A line that can be checked is one point of a list, with everything under it, one row of a table except its heading, or one paragraph, except for a page's title and lines that only name packs. The app numbers them for whoever checks: from 1, through the pages of a part, in the order they are read. The same number is shown everywhere. An answer belongs to the exact text of its line, on its page. When the text changes, the answer no longer counts, and when it is changed back, it counts again. When a part is built again, its old answers don't count any more, but the app still shows what they were, and which lines were true before and aren't now. What the owner decided stays: a line that was accepted, or that a person said is right, is so again as soon as the new answer is the same as the old one. When an earlier build is put back, its answers count again.

The whole has lines too, those of the first page and of `meet`, and is checked like a part.

## What needs building and checking

- A part needs building when it never was, or when one of its pages or a pack that it was made with has changed since, whether a page names it or the builder chose it. It also does when a line isn't true and somebody has said that the software is wrong and not the words.
- When a line was only changed to say what the software does already, it needs checking and not building. The app asks which of the two it is, if somebody changes a line that isn't true.
- When the first page or `meet` has changed, the app says so at every part, and a person decides which ones to build again. `build` without a name leaves those out and names them.
- A part needs checking when it was built and some line of its pages has no answer that counts.
- When a part has been built again, the app suggests checking the parts beside it, because something in them may have stopped working.

The state of a part is the first of these that fits: `never_built`, `changed`, `perhaps_changed` if only the first page or `meet` did or nobody can tell, `not_true`, `not_checked`, `to_look_at` if somebody couldn't tell, and `done`. If nobody knows what was built, as in a project of somebody else's without `.canon/`, it is `unknown`. A line that was accepted counts as true for this.

## In `.canon/`

- `builds/NUMBER/`: one for each time a part was built or checked. A number is never used twice. In it are `job.json`, `message.md`, `answer.md`, `pages/` as they were, `notes.md`, and `made/`, which holds what was made. The last five that were finished of each part keep their `made/`. So does the one in use, and any in which there is something that the app didn't put there.
- `job.json`: `{ number, kind, part, worker, model, started, ended, state, why, cost, dollars, minutes, in_use, made_from, packs }`. `kind` is `read`, `build`, `check`, `sort`, `say`, `light` or `explain`. The jobs of a [round](round.md) have the same `round`, a number. `state` is `waiting`, `running`, `done`, `failed`, `stopped` or `cut_off`, and `why` says more in one sentence. Times are ISO texts, `cost` is `null` if it isn't known, and `dollars` and `minutes` are the limits. `in_use` is true for the build that is in use, and `made_from` is an object that holds, for each page of the part, the first page, `meet` and each pack it was made with, the SHA-256 of the file's bytes in hex, such as `{ "app/window.md": "9f2c…" }`. So somebody who has only this file can tell what has changed since. In a job without it, from an earlier version of the app, `pages/` is compared instead. If that is missing too, the part is `perhaps_changed`. `packs` is a list of `{ name, chosen }`, where `chosen` is true if no page named it. For `light`, `part` is `null`, `pages` is the list of pages, and `cost` is that of everybody together.
- `answers.json`: an object with a list for every part, `{ page, line, answer, saw, picture, by, build, check, accepted }`. `line` is the text of the line, `answer` is `true`, `false`, or `null` for "can't tell". A line that nobody has tried isn't in the list. `build` and `check` are the numbers of the build that was tried and of the check, and `accepted` is the reason, if the owner gave one. `picture` is the name of a file in `seen/`, if whoever tried it took one. `by` is `person` if somebody has answered it themselves. Of two answers to one line, the last one counts, and both are kept.
- `decided.json`: what builders had to decide, an object with a list for every part, `{ page, line, asked, decided, answer }`. `line` is the text of the line that it is about, or `null`. `answer` is `keep`, or what the owner wants instead. It is left out while nobody has said.
- `said.json`: what somebody [said in their own words](say.md), a list of `{ when, text, picture, state, about }`. `state` is `waiting`, `to_decide`, `to_build` or `settled`, and `about` holds the page and the text of the line that came of it.
- `history/`: every version of a page that was saved with the app, or that the app found changed, as `DAY-TIME/` and the page's path. A git repository doesn't get it.
- `light/`: what others made of the words, in `light.json`, with the pictures that belong to it. See below.
- `running.json`: the app that is at work here, `{ pid, address }`.
- `.gitignore`: written by the app, so that a git repository gets `answers.json`, `decided.json`, `light/`, `seen/`, every `job.json` and the notes, and nothing else from here. Somebody who only looks at a project then sees how true it is and what it cost.

A build that was cut off is kept, but not put in use by itself. Work goes on when the window is closed, or the command that started it has ended, and the app ends by itself when nobody needs it any more. If somebody ends the app during work, it stops the workers on this computer first. When the computer goes off, the next start finds what was going on, ends whatever is left of it on this computer, and says that it was cut off.

## In the light

`light.json` is what the [workbench](workbench.md) shows: `{ rounds: [{ number, when, how, by, cost, pages, things }] }`, the oldest first. Every time that somebody looked is a round of its own.

- `how` is `asked` if the builders only said what they would make, and `made` if they made it. `by` is how many there were. `pages` holds the SHA-256 of each page that this round is about, as in `made_from`. A page has changed since somebody looked if the last round about it has another one.
- A thing is `{ id, page, kind, name, ask, now, lines, sheets, groups }`. `kind` is `sees`, `happens`, `says`, `keeps`, `promises` or `means`. `name` has a few words, and `ask` is the question. When a page is looked at again, a thing that is still there keeps its `id`.
- `now` is how it really is, `{ text, picture, place }`, or `null` if there is nothing yet or nobody could tell. `picture` is the name of a file in this folder with a transparent background, and `place` is `[left, top, width, height]` on a page that is 1000 wide. Both can be missing. For `happens`, each line of `text` is a step.
- `lines` are the texts of the lines on that page that decide it. It is empty if nobody has written about it.
- `sheets` holds one for each builder, always in the same order: `{ text, picture, place, group, own }`. `text` is `null` if the builder has nothing of the kind, and `own` is true if it says that it chose for itself.
- `groups` is a list of `{ group, sentence }`: the sentence that would lead there. Sheets with the same `group` mean the same to somebody who uses it. `0` is always how it is now.

A thing is as **loose** as the share of its builders who aren't in the largest group, and as **red** as the share who aren't in group 0. If `now` is `null`, it has no red. A page has the average of its things.
