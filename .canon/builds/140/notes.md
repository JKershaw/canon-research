Start: node canon.js help
Packs: node, plain-words, claude-code, storage, background-jobs

For example `node canon.js status --in FOLDER`. `node pack.js FOLDER` makes the package that people install.

## Packs

The page about the app names Node, Plain words and Claude Code, and also Quiet tool and Phone, which are about screens and say nothing about this part. I chose Storage (the package replaces an earlier one only when it is whole) and Background jobs (work goes on without the command) myself.

## The decisions that the rest stands on

- **One table** in `options.js` holds every command with its options. The reading of what was typed, the help and the guide all come from it.
- **Only the firm ways in** are used: `find`, `service`, `node work/app.js`, `keeper`, and what Asking and doing lists. Without the app a command asks the Keeper itself. It starts the app for `canon`, for work, for `open`, and when work stands as going on although no app is there.
- **The package lies as the parts lie here**, with this part in `app/`. So `../keeper/` and the others are found in both.
- **Somebody is there** when input and output are both a terminal and there is no `--json`. Only then is anything asked.

## Left open by the pages, and decided

- `canon --json` starts the app too, opens no browser, and prints `status`, which doesn't hold the address.
- If the first page isn't clear, `canon` opens the window anyway, where it can be chosen, and names the pages. Every other command that needs the project stops there.
- For "everything the window can do" I added what the table doesn't have: `use --day DAY`, a build's number after `open PART` and `close PART`, and `budget none`. Renaming and throwing away pages has no command, because pages are changed with an editor.
- **Changing a page**: `back`, `pack --keep`, `--without`, `--update` and `use --pages` show the old and the new words first, and in a terminal they ask. Without one, having typed it counts. For all but `back`, the new words come from trying it on a copy.
- `README.md` lies here and goes to the top of the package. Its number is `VERSION` in `pack.js`.
- `decide --all` also shows what else was decided for the owner. The pages want a line with how to see them, and don't name the option.
- `decide` shows its changes beside each answer and doesn't ask again. What has happened counts as read only when it was shown in a terminal, not when an AI asked for it.
- `round` without anything goes on with one that waited for answers. If that would now be another worker than the one it began with, it says so and doesn't start, although the page says "without agreeing again".
- Without a part, `notes` shows the part that was built last and names the others.
- When there is nothing to do, that isn't a mistake: 0, and `{ "jobs": [] }`. `check` gives 1 then if something known isn't true.
- Leaving work with Ctrl+C gives 1. `wait` for a check gives 0 when the check was finished, whatever it found.
- `settings` knows `build`, `check`, `others`, `messages`, and `build.model`, `build.effort`, `build.name` and the same for `check`. `none` takes one away.
- `build` and `round` take `--new`, and also `--change` for the other way round, because a person can always choose the other one.
- After an update, every command but `wait` and `stop` ends the app from before and starts the new one, and is refused while work goes on. `decide --again` takes the options for work.
- **Answers**: in a terminal, whatever was typed before a question is taken away. Without one nobody is asked, and a `y` through a pipe agrees to nothing.
- The number of the version stands in `pack.js`, and `--version` reads it from the package or from there.
- `find`, `changes`, `projects`, `back` and `pack` give a list with `--json`, because that is the answer in Asking and doing. `help` and `guide` give `{ text }`.
- `everywhere.js` holds what is about all projects: `stop --everywhere` and `remove`. `remove` deletes only what it knows to be the app's in the person's folder, and leaves anything else that lies there. Without a terminal, no `.canon/` is deleted.
- **What is known goes along**: `pack.js` puts it into `canon/.canon/` of the package. `known.js` in Work says which files somebody else may see, and takes the paths out of them. Work that is still going on stays here. `canon.json` goes along without its commands, because the names of the parts are needed to read the rest.
- `projects` also prints what is nearby and wasn't opened yet.
- **`canon relay`** is Work's: `canon.js` sees `relay` as the first word, before anything else is read, and hands every word after it with `process.env` to the default export of `../work/relay.js`. Its code is the exit code. No project is opened and no app is started, so it is the same in every folder. `--json`, `--in` and the rest mean what the relay makes of them, not what they mean for other commands. The table has a row for it, so `help`, the guide and a mistake list it; `canon help relay` names `--pending` and `--report` and points to `canon relay --help` for the rest. If `work/relay.js` is missing, it says so, with 1.
- `stop --all` stops the work, then ends the process named in `running/`. Work makes the new secret word.
- The package has the version in `pack.js`, now 1.4.0-c5.7. The pages name none.

## Wrong, missing or impossible in the pages

- **"If one is open already, that one is shown"**: a program can't bring a tab forward that is open already. The same address is opened again, and it belongs to the same app.
- **The secret word stands in the address that is opened**, so other people on the same computer can see it in the list of processes for a moment. A file that leads there would avoid it, but the page says that the address is what is opened.
- An offer doesn't say which command or which files need an agreement. Only the refusal of `start` does, so the command asks for that first.
- "Nothing needs building" and the like come as `bad_input`, as real mistakes do. I recognise them by their first words. If Work says them differently, they become mistakes with 1.
- After a check, nothing says that sorting follows as a job of its own. The command waits for it for about three seconds.
- With WebContainers `--no-wait` can't end, because the app would end with it. It prints the number and stays.
- `*` for the whole is replaced by a shell. The project's name does the same and is what is shown.

## Not true, or not tried

- A tab that is open already isn't brought forward (line 35).
- With WebContainers `canon` hands the address to `xdg-open`, also without a terminal, but not with `--json`.
- WebContainers was only pretended, by setting `process.versions.webcontainer`. Mac and Windows weren't tried.
- No real repository could be fetched, because the internet is closed here. Canon's own address was tried and showed the pages that came with the app. `--branch` was only seen to be refused.
- Work was done by a pretend worker, and by a pretend `claude`. **By mistake one test started the real Claude Code for 41 seconds**, limited to $7.35, before it was stopped. What it cost isn't known.
- If the app was killed by force and the computer never clears away dead processes, as in this container, Work takes the dead app for a living one, and `wait` waits on. Where they are cleared away, it was seen to say "cut off".
- I didn't wait to see an app end by itself after ten idle minutes. That is Work's.
- Nobody but me has used it, and no AI that has never heard of Canon has tried the guide.
- Before it asks, build and check print what goes out to each worker, from the offer's `goes`. `--inputs` prints it file by file and starts nothing. With a Work that gives no `goes`, nothing more is printed.
- `canon stop` says "Stop was asked for" for work somewhere else that hasn't confirmed it, from `asked` in the answer of `stop`.
- A check in several goes says once what goes out to them, and `check --inputs` ends after it.

## c5

- VERSION 1.4.0-c5.1 (local marker) after work build 58 (Harbour return path). Nothing else changed in this part; tried --version, help and pack.js with the new work beside it.

## 1.4.0-c5.2 (change build, by hand through the relay)

- `moreDecided(n)` is the one sentence about builders' choices that aren't on the list, below `canon decide` and below the list that check, read and say print.
- `canon status` counts the Keeper's `stale` lines as "to be tried again", and not as true or not tried. A Keeper without `stale` counts 0.
- `goesRows` names `goes.also` file by file, and in one "Also:" row otherwise.
- VERSION is 1.4.0-c5.2.

## c5.3 (job 67)
- **What waits and what was decided** (`commands.js`): `moreWaiting` says how many things that still have answers to choose didn't fit (the keeper's `waits`); `moreDecided` only counts `more`. `below()` puts both under every list to decide. `--all` shows "Also yours to decide:" before "Decided for you:". An answer by number finds those too. A keeper before c5.3 has no `waits`, and then it is as before.
- VERSION is 1.4.0-c5.3 (`pack.js`).

## 1.4.0-c5.4 (change build)

- `canon stop [NUMBER]`: only that job, through the service's `stop`; a job that isn't going on is named with how it ended.
- `canon link [NUMBER] [--refuse]`: shows the Harbour link of jobs going on, or of one job; `--refuse` calls the service's `refuse`.
- show.js `harbourText` is used by status, `wait` (follow, endedAs) and link.
- VERSION 1.4.0-c5.4.

## 1.4.0-c5.6

- VERSION 1.4.0-c5.6 (`pack.js`). Nothing else changed in this part. With the new parts beside it (this part as `app/`), `--version` printed 1.4.0-c5.6 and `help` printed the full command list. Run from `made/` alone, both stop at once: `project.js` imports `../work/work.js`, which lies only beside the package.

## canon review (built on 1.4.0-c5.5; its own snapshot was replaced in 1.4.0-c5.7, see the end as a candidate that its builder called c5.6; brought onto the shipped c5.6 for 1.4.0-c5.7)

- **`canon review`** is in `review.js`: `snapshot()` makes the one object from `status`, `decide` and `jobs` through Asking and doing, and `text()` and `page()` only show it. `--json` prints it, `--page FILE` writes one HTML file with the object in `<script type="application/json" id="canon-review">`, and both together do both from the same snapshot.
- It starts no app and ends none: `Project` takes `still`, which uses a running app as it is and otherwise only a Keeper of its own. Git is only asked (`rev-parse`, `status --porcelain` with `GIT_OPTIONAL_LOCKS=0`). The only file it touches is the app's own `projects.json` in its home, which the Keeper writes whenever a project is opened; nothing in the project changes.
- The lists follow the rule `canon status` counts by, and were compared part by part with `status --json` at the same moment. `id` is SHA-256 of `JSON.stringify` of the whole object with `snapshot.id` left out.
- `canon relay` was already there (c5.5) and works with the new Work: `--pending` and `--report` with an empty spool of my own.
- Tried: answers, an acceptance, a budget, a changed page, no git, a missing folder for `--page`, a mistyped command, the package from `pack.js` with the new parts. Not tried: a check or build by a worker (so no stale line, no decision and no job going on in a snapshot), a running app, and the page in a real browser at 360 pixels and with `#fails` (there is no browser here; it is written so, with wrapping, no fixed widths and `<details>` opened from the address).

## Mend of review.md lines 68, 80 and 86

- **Line 68**: `proposed` came only from the pages that are there now, so a removed page was never in it. `snapshot()` now reads git's deleted rows and the old path of a rename too (`-z` puts it in the next field). A removed page is listed by the name it had; a renamed one under both names. Only `.md` files below `canon/` count.
- **Line 80**: the total ("N lines in all") links to `#lines`, a section around the five lists, and that address opens them all. The counts in the list headings link to their lists, and a line's ref and its number link to the line. A click on a link to what the address names already opens it again. Revision, times, the version and money stay text: no lines are behind them.
- **Line 86**: the Keeper writes `.canon/history`, `.canon/tmp` and `projects.json` whenever it opens a project (`keeper.js` `open()`: `notice()` and `list()`), and has no way to open without that. `readonly.js` makes the disk read-only for the review's process: every write through `fs` is refused with `EROFS` except the `--page` file, and git gets `GIT_OPTIONAL_LOCKS=0`. The Keeper catches those refusals and goes on. Without a home of the app yet, its Keeper gets an empty one in the temporary folder, which is taken away at the end. If `.canon/tmp` holds what work left in the middle, the Keeper must clear it first, so review refuses and names `canon status`.
- Tried with a HOME and CANON_HOME of my own: a fresh clone that was never opened, with and without a CANON_HOME, a project opened before with a changed page, `--page`, `--json --page` together (the same object), no git, a missing folder for `--page`, and a removed, `git rm`ed, renamed, moved, new and committed page. Nothing was written but the page.
- Not tried: a real browser, a running app, and an address of a repository. The Keeper fetches an address when it opens it, so review of an address still uses the network, and git writes its fetch into the app's home, because a program that is started isn't held back by `readonly.js`.

## Second mend of review.md line 68 (the pages folder)

- **Cause**: `snapshot()` took `canon/` as the folder of the pages. With `"pages": "tree"` in `canon.json` the pages lie in `canon/tree/` and their ids are relative to it, so a changed page was never matched and a removed one got the id `tree/…`.
- **Change**: `pagesFolder()` in `review.js` reads `canon/canon.json` (only reads it, so line 86 stays true) and follows the Keeper's rule in `model.js`: `pages` normalised, inside `canon/`, `.` meaning `canon/` itself. Removed pages under a folder starting with `.` are left out, as the Keeper leaves them out.
- Tried with a HOME, CANON_HOME and CANON_HARBOUR_SPOOL of my own, on a git copy of Canon's pages with `"pages": "tree"` and on one without: unchanged, `git rm`, an edit, a `git mv`, a new page, a page beside `tree/` and a hidden one. `--page` and the text still work, and nothing was written but the page.
- The same cause elsewhere: `canon back` takes away a leading `canon/` from the name it is given, not `canon/tree/`. A page named by its id works; one named with its whole path in such a project doesn't. Left as it is, because it is about another line.

## 1.4.0-c5.7: review and compare from the Keeper, share --compare, pack.js EXAMPLE

- **Cause**: `review.md` was rewritten. `canon review` made a snapshot of its own (`snapshot()` in `review.js`, from `status`, `decide` and `jobs`), with five lists and an `id` over everything but itself. The Keeper's `review` (parts/keeper/review.js) now is the snapshot: six lists with `conflicting`, observations for every line, decisions with `reason`, `continues` and `about`, and an `id` without `taken`. So the window (which asks the app's `review`) and the command had different objects and different ids, and conflicts, observations and the reasons of decisions were never shown. `compare`, `share --compare` and `pack.js FOLDER EXAMPLE` didn't exist.
- **Change**: `review.js` makes no snapshot any more. `canon review` asks `review` through Asking and doing (the running app, or a Keeper of its own) and prints, pages and gives as JSON that one object unchanged; `text()` and `page()` only show it. The page: id's first 12 characters at the top, counts in the order work, fail, conflict, nobody could tell, not tried, stale, each linked to its list; each line with its state as a word, why, and its observations (answer, who, where from, revision, when, why it counts, what was seen, "not recorded", "superseded by …"); decisions with recommendation and reason, what can go on, and the lines as links.
- **`canon compare [FROM] [TO]`** (new, `options.js`, `commands.js`, `review.js`): asks `compare`, prints the sides, counts, the first 12 changed lines, what behaves and is known differently, disagreements and what isn't known. `--json` prints the object, `--page FILE` writes it in `<script type="application/json" id="canon-compare">` with counts linked to their lists. A FROM or TO that is a file is read: a JSON of `canon review --json`, or a page of `--page` (its embedded snapshot). It runs as `review` does, read only (`still` in `canon.js`, `readonly.js`).
- **`canon share FOLDER --compare FROM`** passes `compare` to Work's `share`, with a file read the same way.
- **`node pack.js FOLDER EXAMPLE`** copies EXAMPLE into the package as `example/`, byte for byte. It stops if EXAMPLE isn't a folder with `project.json` and `index.html`, or lies inside the package or the other way round. Without EXAMPLE nothing else changes.
- VERSION 1.4.0-c5.7 (`pack.js`). The Keeper reads it from `../app/pack.js` for `snapshot.app`.
- **The same cause elsewhere**: nothing else in this part made its own snapshot; `share` already took Work's. The mends of the old lines 68, 80 and 86 above (removed pages, the pages folder) are now the Keeper's (`proposedOf`).
- **Tried**, with HOME, CANON_HOME and CANON_HARBOUR_SPOOL in a folder of my own and the Harbour variables removed, from parts/ with made/ as app/, and from the package that pack.js made: answers, an acceptance, a conflict (two owner answers at one revision), two decisions written into decide.json, a commit, an added line; review text, `--json`, `--page`, both together; the app's `ask/review` (what the window asks) with the app running (started by me, PID 11102, ended by that PID): the same `snapshot.id` everywhere. compare without sides, with two revisions, a saved JSON, a page file, a missing revision, a bad file and too many words; `--page`. share with and without `--compare`, with a file and a wrong revision. pack.js with a copy, without, with a missing folder, a non-copy and three words. Project files, git status and the app's home were the same before and after review and compare; a project never opened with no CANON_HOME got nothing written.
- **Not tried**: a real browser (360 pixels, `#fails`, the script), a stale line and work going on in a snapshot (they need a worker), and an address of a repository, which the Keeper fetches over the network.
- No test files were found in made/ or parts/ to run.


## Mend of review.md line 72 (the number of lines whose evidence has no revision)

- **Cause**: under "Not known" the page printed each row of the Keeper's `unknown` as plain text, so "N lines have evidence whose revision wasn't recorded." was the only number on the page without a link, and the page had no list of those lines.
- **Change** (only `page()` and `lineHtml()` in `review.js`): that row's "N lines" / "One line" is a link to `#unrecorded`, a `<details id="unrecorded">` after "The lines behind the numbers" that holds the lines with an observation whose `revision` is null, counted as the Keeper counts them, each shown as in the other lists (state as a word, observations, "not recorded"). Its lines get ids `unrecorded-line-…`, so no id is there twice. It is outside `#lines`, so "N lines in all" doesn't show those lines twice. Without such lines the row isn't there and the list says "None.". The text of `canon review`, the JSON and the compare page are unchanged.
- **The same cause elsewhere**: the compare page's "Not known" also says "N lines have evidence without a revision" without a link. Its line (80) asks only for every count of changes to link, so it was left.
- **Tried**: a project with two answers before `git init` and one after, and one with all answers in git, `review --page` and `--json`; the embedded JSON equals `--json`; headless Chrome at 1280 and 390 wide: the link opens the list and puts `#unrecorded` in the address, opening it again after closing it works, opening the page with `#unrecorded` opens it, nothing scrolls sideways, and without such lines there is no link and the list says "None.". The project's files were the same after review and compare.

## Mend of review.md lines 73 and 80 (the sorter's reason; what isn't known on the compare page)

- **Line 73, cause**: `text()` and `page()` printed the reason only as `, because …` inside "Recommended: b", so a reason without a recommendation was lost, and the sorter's own sentence gave "because The bell is too loud..". **Change**: `recommends()` and `reasonOf()` in `review.js`: "Recommended: b." or "There is no recommendation.", then "The sorter's reason: <its words>" whenever there is one, its trailing full stops replaced by one. "without a reason given" is gone. The same cause is nowhere else in this part.
- **Line 80, cause**: `compareText()` always printed "Not known:", and `comparePage()` wrote the rows as plain text, an empty list when there were none. **Change**: the terminal says "Not known: nothing." and the page "Nothing."; the Keeper's `unknownLines` (beside `unknowns`, row for row) makes each row's "N lines" / "One line" a link to `#unknown-N`, a `<details>` after the list with the row's words as title and each line as `unknown-N-M`. A row whose words hold no such number gets its count in brackets as the link. The lines show their refs only: a ref belongs to one side, and the compare object has the words of a line only by the ref of the side it goes to, so words looked up there could be another line's.
- **The same cause elsewhere**: `canon review` also prints "Not known:" and the page an empty list if the Keeper ever gives no unknowns; it always gives at least the allowance row, and line 80 is about compare, so it was left.
- **Tried**, with HOME and CANON_HOME in a folder of my own, from parts/ with made/ as app/: `canon new`, two decisions in `decide.json` (one recommended with a reason ending in a full stop, one with no recommendation and a reason ending in two), a commit and an edited line; review text and `--page`, compare text, `--json` and `--page`; the empty cases by calling the functions. Headless Chrome at 1280 and 390 wide (390 in an iframe, as the window can't be that narrow): the sentences as above, the links open their lists, `#unknown-4` in the address opens it, nothing scrolls sideways. The JSON embedded in the compare page equals `--json`. Not tried: a real snapshot with no unknowns, and a person clicking in a visible browser.
