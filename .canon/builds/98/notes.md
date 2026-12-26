Start: node -e "import('./keeper.js').then(async m => { const k = await m.keeper({ place: '..' }); console.log(await k.ask('status')); await k.end() })"
Packs: node, storage, plain-words, reading-from-github

It is a module for the part Work, not a program of its own. The pages name Node, Storage, Plain words and Reading from GitHub. I chose none myself.

## What everything rests on

- The files are the truth. Every question looks at them again and keeps only what hasn't changed, so other programs may change them at any time.
- Several changes that belong together are written down as a plan in `.canon/tmp/` first, and then carried out. A start after a crash finishes the plan. One lock for each project keeps several programs apart.
- `made/` is a copy of `builds/N/made`. When a build is replaced, a folder in which something was saved goes back into its own build.
- Repositories are bare copies, read through `git cat-file`. A folder's own git settings can't start anything.

## Left open, and what I decided

- Without `parts`, the one part is called after the file of the first page (`shop`), because its title can change. The title and `*` are understood too.
- Packs in `canon/packs/` belong to no part, so their lines aren't among those of a part.
- A page named directly by `move ... to` an existing page goes into that page's folder. What lies in its own folder goes along. A rename counts as `fits`.
- `also_fits` is `{ page: [hash, ...] }`. `null` in it means that the page being gone fits.
- `before` is the earlier answer: `true`, `false` or `null`.
- Files that lay in `made/` when `k.begin` was called count as agreed to, because an agreement comes before the start. Later ones make `k.use` refuse with `replace`.
- What was in `made/` before the app was becomes a build too, so it can be had back.
- When nobody has sorted yet, each line that isn't true, or that nobody could tell, is a thing to decide with plain answers.
- Own words as an answer, without a change to a page, go to `said.json` as `waiting`.
- A new job begins as `running`. Say `k.job(n, { state: 'waiting' })` if it waits.
- A quote or code is in the text of its line just as it stands, with its signs. After a table it belongs to the paragraph before that, if there is one under the same heading. Such words can't be changed as a whole from the list to decide, because the table lies between. Answers to such lines from before this count no more, because their text is another one.
- A folder with loose pages and no software has the kind `empty`, and `project` lists them in `loose`. The pictures that they show are copied too. Loose pages are looked for five folders deep.
- `own` in `project` says that somebody's own software lies in the folder and the app has built nothing yet. The state is still `never_built`, but nobody is told so.
- For the whole, `before` is the last answer from before the newest build in use.
- What is known about the pages that came with the app lies in `.canon/` among them. In a copy of one's own of that, no build is in use, because what was built doesn't come with the app.
- A picture in `status` is `seen/FILE`, as Asking and doing says. In `decide` it is only the name, as in `decide.json`.
- `copy` puts the folder together beside its place and renames it. It is called like the repository, with a number if that is taken. With git it is a clone of what was fetched, with `origin` set to the address. Without git every file is fetched from GitHub, also those that the app never looks at, so it needs the internet, unless it is the project that came with the app. That one has no history, also where git is there. If the first page wouldn't be clear in the copy, it is written into its `canon.json`.
- Files in `made/` are watched as well, without `node_modules`. Where that takes long, all of them are looked at less often than every two seconds.
- What a builder or a checker gets of a finished part is what lies in `made/` today, also if somebody has put something newer there by hand. Only a build that a round names comes from its own folder.
- `near` is found again after ten seconds, and stops after 4000 folders. `folders` also has `leads`, and `projects` has `open`.
- Private files beside those of the page: `builds/N/about.json`, `made.json`, `decided.jsonl`, and `uses.json`, `packs.json`, `history/index.json`, `lock`, `tmp/`. Git gets none of them. `answers.json` also has `when`, and `said.json` has `settled`.
- Canon's own packs are noted in `canon.json` with Canon's address. They are compared with the shelf and not fetched.

- **Changed or made anew** is decided in `since.js`. Lines that are gone count too, and lines that aren't true and don't wait for the owner. If only the first page, `meet` or a used part is another one, the part is changed. If nothing is different, it is made anew. The old words come from `builds/N/pages/`, the versions, or git.
- **Used parts** are in `parts.js`: one hash for each. Lines count with what they were tried with. Those that were tried with another one are `stale` in the status, and `check` tries them again. The whole doesn't become "perhaps changed", because its answers count until their line changes. A build of an earlier version doesn't say what it used, and nothing is claimed about it.
- **`decide.js`** reads `changes` beside the answers as the words of the first that changes the page. Only `keep` says that the software does it already. `decide` answers with `needs`: `check`, `build` or `null`.
- **`canon.json`** is only changed through `json.js`, which leaves everything else in it as it stands.
- **`adopt`** keeps the answers of the last build that was tried and had the same files. In a clone, where no build is kept, the hash of the part in the check's `made_from` tells it.
- `since` also says what is different about the packs, with old and new words if they are still kept.
- **Pictures** in `seen/`: of several answers to one line about one build, the last one keeps its picture, as long as that build is kept, so that one that is put back has its own. All other answers lose the name of theirs, and the file goes. A picture that somebody has added to their own words always stays. Nobody hears of a picture that isn't here, as in a clone.
- **`.gitignore`** is only written over if it is word for word what an earlier version wrote.
- **`pages/` of a job** share their files on the disk with the job before, if they are the same. Only `canon.json` is always written anew.
- **An answer whose words are there already** (`saysAlready`) is taken and gives `already: true`. If the old words are others now, it is refused once as `changed`, and the thing to decide is written anew for the row that is most like them (`broughtUp`), or as a new line. So the same answer works the next time, in the window and in the terminal.
- **`also_fits`** only gets the page as it is if it fitted before the answer. Otherwise the answer is `needs: build` with `besides: true`, because something else on the page has changed.
- **`changed`** at a line in `status`: it is another one than when its part was built. It comes from `since`, only for parts that have changed.
- **`round`** on the list to decide: a round whose result is worse. Its answer `use` puts the builds of that round in use. It goes from the list if somebody does that in another way.
- **`with`** in `about.json` of a check: the builds that were in use when it began. Its answers belong to those, whatever comes into use meanwhile.
- **`must: false`** at something that a reader found: the round doesn't wait for it.
- **`reason`** at something to decide: what the owner had accepted a line for. A sorter doesn't take such a thing off the list.
- **`made`, `data` and the folders of parts** are looked at with their links followed (`inside`).
- **`said.json`**: `about` holds every line that was added or changed, `since` when it was decided. `saidFile` settles it in the one place where answers are written, once each of them was tried after `since`, with what is in use, and is true.
- **What builders decided**: three are on the list (`openThings`), the others are `more` in `ask('decide')`. What a sorter left out of its list gets `aside` and stands there too.
- **`missed`** at a check: only `answer: false` becomes a new answer. A line that held gets `twice: true` at the answer that it has.
- **Question marks** in the picture are the open things to decide, each on the first page that it is about. Lines that aren't true have their own sign.
- A sorter puts what a builder asked in other words. If several of them fit one page, only the one that is most alike counts as answered.
- `started` is `null` while a job waits.
- **The project's own tests**: what the last run found stays until a later run went well. After a check it is about the whole, or about the only part. `status` has all of it in `tests` of that part.
- **After fetching has failed**, the app fetches again by itself after an hour, and otherwise only when somebody presses.
- **Without git**, `changes` has the last ten, and with `since` all from then on. What GitHub doesn't answer any more is named, with `later`, which says when it goes on.
- When nobody went through what was found, the next step is `sort`, until there was another check.
- **What the owner has said** about a line holds on after a new build, with `carried: "untried"`, and the next check tries the line all the same. After that it is `"unsorted"` until a sorter has compared what was seen then and now.
- **What people have said**: each thing has the number of what is to be decided in `thing`, so that two remarks about one line don't get mixed up. `status` has `again: true` for a part that only has to be built.
- A program that has ended and that nobody has cleared away doesn't count as running (`lives`).
- Whoever changes a build adds to what its builder decided.

## Missing or unclear in the pages

- Nobody is said to write `answer.md`. `k.job(number, { answer })` does, and `message` and `notes` work the same way.
- `message.md` is the Keeper's, but the form in which sorters and readers of the light answer is left to the app. So Work has to add it, and can give its own text as `k.begin({ message })`. `text` holds what somebody said.
- `use` has no field for agreeing to `replace`. It takes `agreed: ['replace']`, like the others. If the window or the command doesn't send that, a build that was held back can't be put in use from there.
- Work can't learn from the page which files are in the way before a build. `status` therefore names them in `files` of a part.
- Nothing says how Work gets a picture of a repository whose files aren't on the disk, or who makes `data/`. `k.file('seen/x.png')` and `k.data(part)` do. Work's maker can't know of them.
- `lines` in `status` is said to hold both `number` and `line`. Both are the number, and `text` is the text.
- `next.to` can't say "fetch", so that step is a sentence without a button.
- "Nothing else" in `.canon/` goes into git, so its `.gitignore` doesn't either. The app writes it again.
- `picture.json` still counts some "Made with" lines, and leaves quotes and code out of the lines. I follow the page.

## Not true, or not tried

- Not tried in WebContainers, on a Mac, or with the real api.github.com, which is closed here. The way without git was tried with a pretend GitHub. It gives only the newest version of a page, not older ones.
- A pack from another repository is looked at for something newer at most once an hour, when somebody asks for the packs.
- A password in an address is used while the project is open and never kept. The next time git has to be signed in.
- Parts whose folders lie inside each other are refused.
- `k.goes({ kind, part, from, builds })` says what `k.folder` would put together for a build or a check, by the same helpers, and makes nothing. It was compared with real folders in a made-up project. A change build (`from`) was not tried in that comparison.

## 1.4.0-c5.2 (change build, by hand through the relay)

- `k.sorted({ mend })`: lines that the sorter says only the software is wrong about get `mend: true, sorted: N` on the check's answer that counts. A person's own answer, an accepted one, or one that isn't `false` is left alone. So a mend line no longer "waits" behind a builder's choice about the same line, and `since` and `status.again` see it.
- `status`: `stale` lines (tried with a neighbour that is another one now) are in none of `true`, `not_true`, `cannot_tell`, `accepted`, and have their own count `stale`.
- `decide`: `more` also holds the builders' choices that were among the first three but didn't fit among the ten.
- `goes`: `also` names every other file of the folder: `.canon-worker`, `canon/canon.json`, the non-page files among the pages, and for a build `lines.json`, `shelf/packs.md` and the files of each pack.
- (build 64) `stale` counts only lines that have an answer or were accepted. A line that nobody has tried stays "not tried", also when a neighbour is another one now.

## c5.3 (job 65)
- **Next step and mends** (`next.js`): while a part has a line that isn't true with `mend` beside it, the next step is to build it again, before "PART is built. Open it." That is the same rule as `again` in `status`, here only for mends.
- **`decide`** (`keeper.js`): `more` holds only what a builder decided by itself and nobody put to the owner (`kind: decided` without `job`). What is open, has answers to choose and didn't fit on the list (a sorter's choice beyond the three, or anything beyond the ten) is in `waits`. Whoever shows the list says these apart from `more`.

## Review and compare (this round)

- `review.js` is new. `k.ask('review')` and `k.ask('compare', { from, to })` read the files and git, and write nothing. Tried on a throwaway git project in `tries/` (outside `made/`): the project's files hash the same before and after both, and a second `review` gives the same `id`.
- Every line of a part or of the whole is in one of the six lists. The list is the one `status` counts (stale wins, accepted counts as works), except when answers about the build in use that aren't superseded disagree. Then the line is `conflicting`, with `last` the list `status` puts it in.
- `superseded` is `false` or `{ by }`, where `by` is the source that superseded it (`check 5`). `by` beside it stays who gave the answer. Observations also carry `dirty`.
- Answers written by a check (`k.tried`), by `answer`/`accept` and by `decide` now get `revision` and `dirty` from git at that moment. Older answers keep `null`.
- A sorter's `other` used to delete the owner's carried "yes" from `answers.json`. It now stays, marked `dropped: SORT`, and no longer counts (filtered out in `answered`, `tried`, `adopt` and `said`). `review` shows it as superseded by `sort N`. This was the one place where a new answer replaced an old one.
- `decide.json` keeps the sorter's `recommended` (a letter that is one of the answers, otherwise null), `because` (its reason) and `continues`. `reason` was already taken there for the owner's acceptance reason, so the sorter's reason is stored as `because` and comes out of `review` as `reason`. `k.sorted` takes `recommended`, `reason` (or `because`/`why`) and `continues` with each thing.
- The sorter message in `messages.js` now asks for the recommended answer, why, and what can go on without one, and says that "nothing on the page" changes and the software only has to be mended or built again.
- `app` in the snapshot is `CANON_VERSION`, or `VERSION` in `app/pack.js` beside the keeper's folder. Here neither exists, so it is `null`.
- `dirty` counts changes git sees in the project's folder, untracked files too, so `.canon/answers.json` written after the last commit makes it dirty.
- `gaps`: the whole comes first, then the parts in the order of `canon.json`, and line numbers within each.
- `spend.reported` is 0 when nobody has reported a cost. `limit` is the budget in dollars, or `"none"`.
- `compare`: a revision is anything `git rev-parse` turns into a commit. A name starting with `-` is refused. Without git, `agreed` is an empty side that says so, and a revision is refused as `not_found`. A snapshot side only has the lines of part pages, and says so in `unknowns`. `built` is false when some part was never built or has changed since it was built. For a snapshot side it is false when no line was tried. Lines are matched by page and words. `behaviour` and `evidence` cover unchanged and edited lines. Each item there and in `disagreements` has `says` in words.
- `share` with `compare` is Work's (`parts/work/share.js`) and wasn't changed here.
- Not tried: `stale` lines in `review` (they need two parts with neighbours), a Harbour job's `dispatch`, and `review`/`compare` through a command or a window. The keeper's own opening of a project still writes `.canon/.gitignore` and `history/` as before. `review` itself writes nothing.
- Once I ran the Start command in `made/` without setting `HOME`/`CANON_HOME` to a folder of my own, so the keeper may have created or touched `~/.canon-app` (the folder is a worker's, so it isn't put on the project list). I didn't look there. It also wrote `.canon/` into the job folder, which I removed.

## Mend of "Why an answer counts" (lines 166, 176, 177)

- **Cause.** `observe()` in `review.js` only marked an observation superseded when a *later observation* on a later build existed, so after `build --new` nothing was superseded until a check on the new build was written; and an owner's answer with `build: null` never counted as "earlier" than a numbered build. The conflict test separately kept only answers about the build in use, so an owner's `build: null` yes was neither superseded nor counted (tool:2 went to `unclear` beside an unsuperseded yes). Both came from the same gap: superseding didn't look at which build is in use.
- **Change (only `review.js`).** For a part, an observation about a build older than the one in use, or with no build at all once a build is in use, is superseded. `by` is the first later observation on a later build if there is one, else `build N` (the build in use). Superseding still also happens through a later observation on a later build, and for the whole through a later revision, as before. Lines in `untried` now have `answer`, `by`, `when`, `saw`, `revision` all `null`, keep their earlier observations (each superseded), and `why` says either "Nobody has ever tried it, so there is no evidence." or "Only an earlier build was tried (build B), last on WHEN, and build N is in use now…" / "It was only answered before it was built, last on WHEN…". The conflict rule itself was right and is unchanged: two unsuperseded, non-acceptance answers about the build in use, one yes and one no/unclear, make the line `conflicting`, owner's or check's alike.
- **Same cause elsewhere.** `observe()` is used only by `review` (and `compare`, which takes its lines from the snapshot), so `compare`'s `evidence`/`disagreements` follow along. `answered()` in `model.js` already counts only answers about the build in use, so `status` was never affected.
- **Tried** with `tries/run.mjs` (outside `made/`), each case a new git project, with HOME, CANON_HOME, CANON_HARBOUR_SPOOL and TMPDIR under `tries/tmp/` and HARBOUR_LOCAL_* removed. There is no `canon` command in this folder, so the script calls the keeper as the command would: `do('answer')` for `canon answer`, `begin/keep/job/use` with a pretend worker folder for `canon build tool --new`, `begin/tried/job` with a pretend checker for a `--worker FILE --trust` check. Outputs are in `tries/out-*.txt`.
  - *superseded* (176): owner yes on tool:2 before any build → build 1 → check 2 yes on all → rebuild (build 3): all five lines `untried`, check 2 `[superseded by build 3]`, the owner's yes `[superseded by check 2]`. Then check 4 can't tell tool:2 → `unclear` (not conflicting), check 2 `[superseded by check 4]`.
  - *untried* (166): owner no on tool:3 before any build, build 1, check 2 (tool:1 yes, tool:2 no), rebuild: every line `untried` with all five fields null; tool:1/2 "Only an earlier build was tried (build 1), last on …, and build 3 is in use now"; tool:3 "It was only answered before it was built, last on …"; tool:4/5 "Nobody has ever tried it, so there is no evidence."
  - *conflicting* (177): one build; check 2 can't tell tool:1 and the owner answers yes → `conflicting (last works)`; check 2 yes and check 3 no on tool:2 → `conflicting (last fails)`. `status` counts match (works 3, fails 1). After a rebuild and check 5 yes, all of those are superseded by check 5 and both lines are `works`.
  - *carried* (not firm): the owner's yes from build 1 is carried over the rebuild as `status` does: `works`, shown superseded by build 2. A check on build 2 that can't tell gives the line `conflicting (last works)` beside the carried owner's yes on build 2.
  - Two `review`s in a row give the same `id`, and `git status` of the project is the same before and after. The Start command, run from a throwaway copy of `made/` inside a test project, gives status, `review` and `compare` without errors.
- **Not tried:** a real `canon` command, window or Work app; a Harbour job; an older build put back in use (observations about the newer, unused build then stay unsuperseded and don't count; see `decided.jsonl`); stale lines.
- **Mistake on my part:** once I ran a one-off `node -e` with the keeper against a test project *without* setting HOME/CANON_HOME, so the keeper may have created or changed `~/.canon-app` (for example adding `tries/tmp/p-superseded` to its project list). I didn't look there. I also listed the names in the folder above my job folder once by mistake (no files read).

## Round of 25 December 2026: when a side of `compare` is built (review.md, line 186)

- **Cause.** `built` in `compare` was taken from the overview's part states (`never_built`/`changed`), not from what the line says. A commit is read "for looking", and in that mode a part with no recorded build is `unknown`, not `never_built`, so a commit with nothing built in its `.canon/` was called built. The state-based test also depends on things the line doesn't name (tests, neighbours, own software), and these are what can make a built commit read as not built.
- **Change.** `review.js` only: `builtFrom(m)` now says a side is built when its own `.canon/` records, for every part, a build (in use, once in use, or done) whose `made_from` matches that side's pages as they are there (`changedSince` with nothing in `own`, `shared` or `packs`, and something to tell from). For `agreed` and a revision that is the commit's `.canon/`, for `proposed` the folder's. Everything else in `review.js` is as it was, and so is the snapshot side (`built` if any line was tried).
- **Tried** (in `tries/`, with HOME, CANON_HOME, CANON_HARBOUR_SPOOL and TMPDIR inside the job folder, and without HARBOUR_LOCAL_*): `tries/viawork.mjs` makes a git project, commits the pages, builds through `parts/work` with a pretend command worker, commits `.canon/`, tags `v1`, then asks `compare agreed proposed`, `compare v1 proposed`, `compare FIRST v1` and, after editing a page, `compare`. Agreed and v1 are built with their own labels. The first commit (nothing built) is now not built, where the old code said built. The edited proposed side isn't built. `tries/repro.mjs` does the same with the keeper's own `begin`/`folder`/`keep`/`use`.
- **Couldn't try.** I could not make the old code call a built agreed side "Built: No" with a one-part project, so I didn't see the exact case the checker reported. The new test follows the line and doesn't depend on the overview's states. I didn't try the window or the command showing it, because neither is in this folder. There are no tests in `made/` or `parts/` to run.
- **Left open, decided.** "A build that the side's `.canon/` records" counts a build that is or was in use, or that finished (`done`), even if it isn't in use now. With several parts, every part needs one. A build from an earlier version without `made_from` counts only where its `pages/` are there to compare (the folder), never in a commit. A side that doesn't exist (no git, nothing committed) keeps its own label saying so, not the "Proposed, not built yet" one. A snapshot side stays as it was, because a snapshot doesn't record its builds.

## Round of 26 December 2026: `built`, `parts` and `label` of a side of `compare` (review.md, line 186, second mend)

- **Cause.** `builtFrom(m)` gave one yes or no for all parts together (`every`), so a side with one part built from its pages and one not was simply `false`. `fromModel` and the snapshot side then gave every unbuilt side the label "Proposed, not built yet…", also `agreed`, a revision and a snapshot. There was no `parts`.
- **Change (only `review.js`).** `builtFrom(m)` now gives `[{ part, built }]` for each part, by the same test as before (a build in use, once in use, or done, whose `made_from` matches that side's pages). A new `builtAbout(kind, parts, label)` makes `built` (`true` for every part, `"partly"` for some, `false` for none, and `false` with no parts), `parts`, and `label`: the side's own label when built; that label followed by "Partly built: A was built from these pages, as far as its record shows, and B was not, so how it behaves can't be known from it." when partly; "Proposed, not built yet, so nothing can be known about how it behaves." only for `proposed`; "Not built from these pages, as far as its record shows, so how it behaves can't be known from it." for `agreed`, a revision or a snapshot. The two sides that don't exist (no git, nothing committed) keep their own labels and have `parts: []`. `unknowns` also names the parts that weren't built on a side that is partly built (before, "partly" being truthy, it would have said nothing).
- **Snapshot side.** A snapshot doesn't record builds, so "what it says" is its lines: a part counts as built from its pages when one of its lines is in `works`, `fails`, `unclear` or `conflicting` (not `untried` or `stale`). The whole (lines whose `part` is the project's name) isn't a part.
- **Tried** (`tries/two.mjs`, run by `tries/run.sh` with HOME, CANON_HOME, CANON_HARBOUR_SPOOL and TMPDIR in `tries/tmp`, HARBOUR_LOCAL_* removed, no global git config): a git project with parts alpha and beta; pages committed (REV0); both built with the keeper's `begin`/`folder`/`keep`/`use` and committed as `v1`; both pages changed, only alpha built again and checked, committed. `compare agreed proposed`: both `"partly"`, parts alpha true / beta false, labels name alpha as built and beta as not. `compare v1 proposed`: v1 `true` with its own label, proposed `"partly"`. `compare REV0 v1`: REV0 `false` with "Not built from these pages…". A snapshot from `review` against v1: `"partly"`. After an uncommitted edit of alpha: proposed `false` with "Proposed, not built yet…". The old `review.js` on the same project gave `false` and "Proposed, not built yet…" for every one of these unbuilt or partly built sides, also for REV0 and the snapshot. Outputs are in `tries/new.out` and `tries/old.out`. The Start command, from a throwaway copy of `made/` inside the try project, gives status and `compare` without errors.
- **Couldn't try.** The window and the command showing `parts` or `"partly"`: neither is in this folder. A window that tests `built` for truth would take `"partly"` as built. There are no tests in `made/` or `parts/` to run. `parts/work/share.js` passes `compare` on as it is and doesn't read `built`.

## Round of 26 December 2026: an answer that names no build (review.md, line 176, second mend)

- **Cause.** The first mend made `observe()` in `review.js` treat an answer with `build: null` as "earlier" than any build in use, and let any later observation on any build supersede it. So the owner's yes from before anything was built was shown `[superseded by build 1]`, then `[superseded by build 3]`, while `canon status` (`answered()` in `model.js`) still counted it for the build in use. That is the over-broad rule that the owner withdrew.
- **Change (only `observe()` in `review.js`, and passing it the line's `firm`).** Observations that name a build, and everything about the whole, are superseded as before: by a later observation on a later build (or, for the whole, a later revision), or by the build in use if theirs is older. An answer that names no build is never superseded by a build alone. It is superseded only by a later observation on a build, and only while it doesn't count. "Counts" is worked out as `answered()` does it: an answer about the build in use, or, when nothing is answered about the build in use and the line isn't firm, the owner's last yes or acceptance. What a sorter dropped is still `sort N`.
- **Same cause elsewhere.** `observe()` is only used by `review`. `compare` takes its lines from it, so `evidence` and `disagreements` follow. The conflict test only looks at answers about the build in use, so it is unchanged. `status` was right all along.
- **Tried** (`tries/run.mjs`, HOME, CANON_HOME, CANON_HARBOUR_SPOOL and TMPDIR in `tries/tmp`, HARBOUR_LOCAL_* removed, no global git config). The script calls the keeper as the command would: `do('answer')`, `begin/keep/job/use` with a pretend worker, and `begin/tried/job` with a pretend checker. It uses a fresh git project with part P (4 lines), runs `answer P 1 yes` before any build, then build 1 and check 2 (yes on P:2 and P:3), then a new build (build 3), then review. P:1 is in `works`, with `owner:yes` not superseded. P:2 and P:3 are `untried`, with `check 2:yes [superseded by build 3]`. Totals are lines 4, works 1, untried 3, and status says lines 4, true 1. Output is in `tries/new.out`. With the old `observe()` the same run showed `owner:yes [superseded by build 1]` and then `[superseded by build 3]` (`tries/old.out`).
  - A variant (`tries/edge.mjs`, `tries/edge.out`) has check 2 also say yes on P:1. After build 1 the owner's yes is `[superseded by check 2]`, because check 2 counts. After build 3 the owner's yes counts again, as status carries it (`carried: untried`), so it isn't superseded, and check 2 is `[superseded by build 3]`.
  - The Start command, from a throwaway copy of `made/` inside the try project (removed afterwards), gives status, `review` (the same `id` twice) and `compare` without errors.
- **Not tried:** a real `canon` command, window or Work app (none are in this folder), and an answer with no build on a firm line after a build. There are no tests in `made/` or `parts/` to run.
