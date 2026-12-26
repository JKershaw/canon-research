# Asking and doing

How the parts of the [app](../app.md) meet: one list of everything that can be known about a project or done with it. The window, the commands and any other program use the same one. All of this is firm.

Whoever wants something has an object with three functions. [Keeper](keeper.md) gives one for everything that needs no AI, and [Work](work.md) gives one for all of it.

- `ask(name, input)` gives a promise of an answer, and changes nothing.
- `do(name, input)` changes something, and gives a promise of what came of it.
- `news(f)` calls `f` with a list of the names whose answers have changed, such as `["project", "status"]`, at most four times a second. It gives back a function that ends this.

`input` is an object, and can be left out if nothing in it is needed. In the lists below, what stands in brackets can be left out. Times are ISO texts, and a `place` is a folder or the address of a repository.

## Over the network

A project that is open has an address of its own on this computer. `GET /ask/NAME?input=JSON` and `POST /do/NAME`, with the input as JSON, answer with JSON. `POST /ask/NAME` with the input as JSON does the same as the `GET`, for an input that is too long for an address, such as one with a picture. `GET /news` stays open and sends lines that begin with `data: `, each with such a list. All of them need the secret word of [Work](work.md) in the header `X-Canon`. A picture in an answer is `light/FILE` or `seen/FILE`. The window asks for it under that name, with the word as `?word=`. One that is given to `offer` is a `data:` address, and is kept in `seen/`. It arrives as large as somebody gave it, or 1280 wide if it was wider.

## When it can't be done

The promise is refused with `{ code, message, next }`, and over the network the answer is that object as `{ error }`, with 400. `message` is for a person, and `next` says what to do now. `code` is one of these:

- `cost`, `trust`, `replace`: somebody has to agree first, to the money, to running a command that came with the project, or to replacing files that the app didn't put there. The object also holds `dollars`, `command` or `files`.
- `changed`: somebody else has changed it in the meantime. `text` holds how it is now.
- `budget`: it doesn't fit into what may be spent
- `looking`: this project is only for looking
- `worker`: this is a worker's folder
- `not_found`, `bad_input`, `busy`, and `failed` for everything else

## What can be asked

| Name | Input | Answer |
| --- | --- | --- |
| `project` | | What [the picture](picture.md) is given, `{ name, first, pages }`, with these as well: `place`, `looking`, `as_of`, `kind`, and for each page `state`, `part`, and `draft` if there is text that isn't saved. `kind` is `described`, `unclear` if nobody has said which page is the first, and then `choose` lists them, `empty`, `software` if there is some and no description, or `elsewhere` for a folder such as one's home |
| `status` | `{ [page] }` | With `page`, `next` is about that page and what is in it. `{ first, next, parts: [{ name, page, state, why, lines, true, not_true, cannot_tell, accepted, stale, cost, built, back }], working: [job], decide, cost, left }`. The states are in [What it knows](keeper/files.md). `lines` is a list of `{ number, page, line, answer, saw, picture, accepted }`, where `answer` is left out if nobody has tried the line. `answer` is `true`, `false` or `null`. Each also has `text`, `firm`, `by`, `when` and `mend`, and `before`, what was known before the last build, if it was something else. The four after it are counts, and an accepted line counts only as accepted. `stale` counts the lines that were tried with a neighbour that is another one now. A check tries them again, so they are in none of the four, and nothing calls them true until then. `decide` is how many things wait for the owner, `left` is what may still be spent, if there is a budget, and `stays` is true if the app goes on when the window is closed. `built` is when the part in use was built, and `back` when the one before was, if it is still there |
| `bench` | `{ page }` | What the [workbench](workbench.md) is given |
| `decide` | `{ [old] }` | `{ happened, list, more, waits }`: the sentences about what has happened, the list of [what is the owner's to decide](work/decide.md), as in `decide.json`, `more`, what builders decided for the owner that isn't on the list, also when it didn't fit among the ten, and `waits`, what is open and still has answers to choose but isn't on the list, because it didn't fit. A thing that a sorter or somebody else put to the owner is in `waits` and never in `more`; only what a builder decided by itself and nobody put to the owner is in `more` |
| `said` | | As in `said.json` |
| `settings` | | `{ workers, messages, found }`, where `found` is the version of Claude Code on this computer, or `null` |
| `jobs` | | The last hundred, the newest first, as in `job.json` |
| `job` | `{ number }` | `{ job, message, answer, notes, files: [{ name, size, when }] }` |
| `rounds` | | As in `rounds.json` |
| `versions` | `{ page }` | `[{ when, by, text }]`, where `by` is `app`, `git` or `elsewhere` |
| `changes` | `{ [since], [part] }` | `[{ id, when, what, made, pages: [{ page, lines: [{ was, is }] }] }]`. `id` is `null` for what isn't in git yet, and `made` is true if what was built changed as well |
| `packs` | `{ [name] }` | `[{ name, title, about, from, used_by, chosen, newer, made_with, text }]`. `chosen` is true if a builder chose it and no page names it. `newer` is true if it has changed where it came from, and then `different` holds the lines that would change here, as `[{ was, is }]`. `made_with` are the packs that it leads to |
| `projects` | | `[{ name, place, looking, when, how }]` |
| `folders` | `{ [at] }` | `{ at, up, folders: [{ name, has }], near: [{ name, at, changed }] }`, for finding a folder. `has` is true if there is a description in it, and `near` holds the projects that the app found by itself |
| `find` | `{ words }` | `[{ page, line, text }]` |
| `explained` | | `{ when, text }`, or `null` |
| `review` | | One snapshot of how the project stands, as [Review](keeper/review.md) says: the revision, every line in one list with why its answers count, the gaps, what waits for the owner, the work going on and the spend |
| `compare` | `{ [from], [to] }` | Two versions side by side, as [Review](keeper/review.md#two-versions-side-by-side) says, without replacing either |
| `offer` | `{ kind, … }` | What would be done, and the most it could cost. See below |

`next` is the next step, `{ text, button, to }`. While a part is to be mended, because an answer or the sorter says `mend` and it hasn't been built since, the next step is to build it, even if it was built and nobody has opened it yet: it never says that such a part is built and to open it. `to` is `{ go: PLACE }` for a place in the picture, `{ show: NAME }` for one of the names above, `{ open: PART }`, `{ offer: { … } }`, or `null`.

## What can be done

| Name | Input | What it does |
| --- | --- | --- |
| `save` | `{ page, text, [was], [fits] }` | Saves a page, also a new one. `was` is the SHA-256 of the text that somebody began with, and if the page has another one now, it is refused as `changed`. `fits` is true if the line was only changed to say what the software does already |
| `draft` | `{ page, text }` | Keeps text that isn't saved. `null` throws it away |
| `move`, `remove` | `{ page, [to], [try] }` | Renames a page or moves it into another one, or throws it away. Answers `{ changed }`, the pages whose links it changed. With `try` it only says so. The first page, and one that `canon.json` names for a part, can't be thrown away: that is refused as `bad_input`, and it says why |
| `back` | `{ page, when }` | Puts back a version of a page |
| `use` | `{ [part], [number], [round], [before], [day], [pages] }` | Puts an earlier build in use: the one that was in use before, or the one with this number. With `round`, all builds of that round together, and with `before` everything that was in use before it. With `day`, everything that was in use at the end of that day. With `pages`, the pages that it was made from as well |
| `answer` | `{ part, line, [text], … }` | If the line with this number has another text now, it is refused as `changed`. `accept: WHY` accepts the line with this number, `is: true` or `false`, with `[saw]`, is somebody's own answer, and `mend: true`, also with `[saw]`, says that the line isn't so because the software is wrong. `mend: true` can come alone or together with `is: false`, and means the same both times |
| `decide` | `{ number, answer, [changes] }` | Answers one of the things to decide |
| `pack` | `{ name, [parts], [keep], [from], [update] }` | `keep: true` puts it on the pages of these parts and copies it here, and `false` puts it there as not wanted. `from` is the place to get it from |
| `new` | `{ sentence }` or `{ pages: true }` | Makes the first page, or takes over the pages that lie loose in this folder |
| `choose` | | Opens the computer's own window for choosing a folder, and answers `{ place }`, or `null` if somebody changed their mind. Where there is none, it is refused as `not_found` |
| `folder` | `{ at, name }` | Makes a new folder there, and answers `{ place }` |
| `copy` | `{ [name] }` | Makes a copy of one's own from a project that is for looking, and answers `{ place }` |
| `first` | `{ page }` | Says which page is about the whole |
| `adopt` | `{ [parts] }` | Says that what is there was built from the pages as they are now. Checking software that was there before its description says the same. `parts` are as in `canon.json`, and are written there. Without `parts`, it answers with a suggestion and changes nothing |
| `seen` | | Takes the marks of what is new away |
| `looked` | | Somebody has read what has happened. The next time it begins from here |
| `looks` | `{ view }` | Remembers whether this project was seen last as `plain` or as `picture` |
| `budget` | `{ dollars, [agreed] }` | What may be spent from now on. `null` ends it. More than is left of the last one is refused as `cost`, unless `agreed` holds that |
| `fetch` | | Gets the newest, if the project is for looking |
| `forget` | `{ place }` | Takes a project off the list |
| `settings` | `{ workers, messages }` | Which worker this person uses, and whether they want messages from the computer |
| `visit` | `{ place, [branch] }` | Opens another project, and answers `{ address }` |
| `start` | `{ offer, agreed }` | Does what was offered. `agreed` is a list with `cost`, `trust` or `replace`, whichever the offer asks for. Answers `{ jobs, round }` with their numbers |
| `refuse` | `{ number }` | Refuses the link of this Harbour job, as [Workers](work/workers.md) says. Answers `{ number, refused }`, or is refused when nothing is linked or something has been taken in |
| `stop` | `{ [number] }` | Stops this job, or all. Answers `{ stopped, asked }`: `asked` are those of them that go on somewhere else and were only asked to stop, because nobody has confirmed it yet |
| `open`, `close` | `{ part, [number], [agreed] }` | Starts what was made, or ends it. `open` answers `{ port, address, printed }`. `address` is `null` if it has none |
| `share` | `{ folder, [agreed], [compare] }` | Writes a [copy to show](window/copy.md). `compare` is the side that the copy's comparison starts from, as in `compare`, and is `agreed` without it |

What is in `offer`, `start`, `stop`, `refuse`, `open`, `close`, `share`, `visit` and `choose` is Work's. All else is Keeper's.

## An offer

Nothing that costs money starts without one. `kind` is `round`, `read`, `build`, `check`, `say`, `light`, `explain` or `sort`, which goes once more through what came of the last check and makes the list to decide, without trying any line again, and with it go, as far as they fit: `parts`, `pages`, `text`, `picture`, `lines`, `again`, `missed`, `everything`, `new` and `change`, which choose for these parts whether they are made anew or changed, `builders`, `worker`, `model`, `effort`, `dollars`, `minutes`. `round` is the number of one that waits, to go on with it.

The answer is `{ offer, jobs: [{ kind, part, worker, model, dollars, minutes, goes }], dollars, minutes, last, needs, says }`. `goes` is there for a build or a check, and is what goes out to that worker, as the Keeper's `k.goes` gives it. `offer` is its name, for `start`. `dollars` and `minutes` are the most for everything together, and `last` is what the same work took the time before. `needs` is a list of `cost`, `trust` and `replace`, and `says` holds sentences that somebody should have read first. An offer holds for an hour, or until the pages change.
