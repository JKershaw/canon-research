Start: node app.js ..
Packs: node, claude-code, plain-words, background-jobs, storage, building-agent

# Notes on Work

`app.js` is the app for one project, `work.js` gives `service` and `find`. It needs the Keeper beside it in `../keeper/`, no packages, and Node 22.

## Packs

The pages of the app name Node, Plain words and Claude Code. I chose Background jobs, Storage and Building agent myself.

## What everything else rests on

- Work decides and starts, and the Keeper writes. Work holds what is going on in memory, and in `work/` in the person's folder just enough to clean up after a power cut.
- Everything that a worker or a build starts carries a mark in its environment, by which all of it is found and ended, also what left its group.
- A worker is one file in `kinds/`: `start`, `end`, and `rejoin` if it can go on while the app is closed.
- What a worker writes down is read with care. What doesn't fit is left out.

- **Work writes nothing into a project.** Messages, answers and `data/` are given to the Keeper.
- **`jobs.js`** starts, watches and ends jobs. What each kind of work does is in `building.js`, `checking.js`, `sorting.js`, `reading.js`, `light.js` and `round.js`, which share one object `t`.
- **Starts come one after the other** (`start` in `offers.js`), so that looking and beginning can't overlap. The same offer again within ten seconds gets what the first one got.

- **Money** is divided in `money.js`, for offers and for rounds. What a piece doesn't use goes to those that haven't begun yet, by their lines.
- **`known.js`** is the one place that says what may be shown to others. `share` and the package both use it.

## Left open by the pages, and decided

- **Dividing money**: if not all pieces fit, the one that needs the most is left out first, so that the most others are done. What it cost last time is counted by line for a check. What is still there after that makes all pieces larger in the same measure. The page names no least amount for the other kinds: 15 cents for a page in the light, and a third of the limit for reading, saying and explaining. Going through the answers gets 15 % of the whole, at most a third of its limit, if nobody ever did it.

- **Changing** is a job of the kind `build` with `from`, the number of the build that is changed. That is so for a page that has changed and for mending in a round. Work from an earlier version has `mends` there, which is read as `from`. The Keeper's `since(part)` says what is different and which way it suggests, and `waysOf` in `offers.js` lays on it what somebody has chosen: `new` and `change` in an offer, each `true` or a list of parts. Each piece of building in the answer has `why`, `last`, `from` if it is a change, and `other`, the other way with what it may cost.
- **Work somewhere else**: a kind with `rejoin` isn't stopped when the app ends. It stays written down, and the next start fetches it. That goes for building and checking outside a round. Only a pretend kind was tried.
- **Another version**: `VERSION` is the number and a hash over the app's own files, both as they were when the program started. In `running/` they are `version` and `code`. An app is always asked under the version that stands there, because it turns away any other, and would then look as if it had ended. It also stands in every answer as `X-Canon-Version`, and in every request of the window and the commands. `current` in `work.js` ends an app of another version, or refuses with `busy` while it has work going on. Only `wait` and `stop` may still reach it. After an update, a window from before is turned away. Any other program may leave the version out.
- **Pictures of checkers** never go into the package. A copy to show has those of lines that aren't true or that nobody could tell, and of what is to decide, whatever `.gitignore` says.
- **Work somewhere else** (a kind with `rejoin`) goes on for building, checking and reading, also in a round. The round itself ends with the app. What was built for it is fetched, kept and offered, and not put in use.
- **What a part needs** is waited for also if other work builds it (`buildersOf`).
- **What doesn't start** after the builder was sent back twice is `asleep`: kept and not put in use.
- **`missed`** goes through the lines that are called true, with those that aren't, or were accepted, as what is known. If nothing new is found, nobody sorts, so that costs nothing.
- **The steps of a round** are shown as the round hands the money out: what is set aside for trying and sorting, and the rest for building. If building costs less, a check can get more than was shown for it, but never more than its own limit and what is left.
- **`sort`** takes the checks that were begun last, one after the other, and replaces what an earlier sorting had put on the list.
- **In a round**, changing a part for new words counts like making it anew, and mending what came out wrong doesn't. Parts that use one that was built are tried again as a whole, also if only the other one was named, and they count when the new whole is compared with the old one.
- **At the end of a round**, what isn't true and isn't on the list goes onto it, each line by itself, the firm ones first.
- What was said and never got through is taken up again when the same words are said, and isn't there twice.
- In a round, what came out wrong is mended by the rule on its page, which is five lines at most. What has changed on the pages goes by the third. The five times in a row count for both.
- If nobody has changed a part yet, a third of making it counts as what it cost last time (`changeCosts`).
- **Each answer has its own words.** Whatever a sorter calls an answer, one with words is a `change`, except `keep`. One whose words can't be put on the page is left out. Words that stand beside the answers go to the first that changes the page.
- **Software that was there before** can be checked. When that starts, it is adopted, as `canon adopt` does.
- `choose` also takes `at`, where it begins. `visit` adds `open: true` if the project was open already.

- **Files**: `~/.canon-app/work/` holds the word, a log and what is going on, for each project. `running/` holds only what is open.
- **The word** is made anew when the app is told to `stop` everything and gets SIGTERM within 15 seconds after that, because the pages don't say how `stop --all` ends the app. A SIGTERM alone keeps the word.
- **Ports** are chosen between 21000 and 30999 and given to the Keeper as `places({ app, parts: { NAME: PORT } })`. If the Keeper doesn't give them back, the same ones come out again.
- **`last`** in an offer is `{ dollars, minutes }`, or `null`.
- **`visit`** waits up to 90 seconds. **`share`** answers `{ folder, files, says }` and keeps a list of what it wrote in `.canon-copy.json`.
- **Time up** is `cut_off`. What was made or found by then is kept.
- A build that was sent back twice and still has open lines or doesn't start counts as done, with that in `why`, and is put in use. The pages name only other reasons for a failure.
- **What needs building** without a name: never built, changed, `mend`, and lines that aren't true and don't wait for the owner on the list.
- **A round** has at most three turns in the time that it names. 5% of the money isn't handed out. Without an answer from the sorter, every line that isn't true is built again. If a second build is worse than the first, the first is kept. It tries again after 30 seconds, then after longer, up to 30 minutes.
- If nobody was named for checking and there is no Claude Code, whoever builds checks.
- After a light, at most three sentences go onto the list to decide.
- What somebody said and a page says already is marked as not true with `mend`, and isn't on the list to decide, because nothing has to be decided.

## Wrong, missing or impossible in the pages

- **The forms of what the Keeper is given** aren't on the pages. I give: `tried` `[{ line and number, page, text, answer, saw, picture }]` with the full path of the picture; `sorted` things without a number, and `other` as `[{ part, page, line, text, number }]` with the text in `line`; `said` the whole list, with a new picture as `data:`; `lit` a round with full paths of pictures; `agreed` and `agree` the command. This is the likeliest place for a fault when the real Keeper is put beside it.
- **A picture in `offer`** goes through `GET`, and Chromium takes no address over 2 MB. Pictures over about 1.5 MB have to be made smaller by the window.
- **"Everything needs a secret word"** can't hold for the window's own files, because the browser doesn't send what is behind `#`. They hold nothing secret.
- **`--no-session-persistence`** in the pack Claude Code makes it impossible to go on with the same one, so it is left out.
- **`share`** has no way to say something before it writes. The window and the command have to say that one should have read everything.
- Nothing tells the window which parts are open just now.

## Not true or not tried

- WebContainers (line 65) and Mac were not tried. The first was only pretended.
- No real Claude Code and no other real AI was used, only pretend ones. Its options are those of the pack.
- The real Keeper, window and command are beside it now, and were tried together, with a pretend worker and a pretend `zenity`. `osascript`, `kdialog` and PowerShell were not tried.
- Each build and check in an offer has `goes`, from the Keeper's `k.goes`. If the Keeper can't say it, the offer goes on without it.
- Stopping work somewhere else keeps what its kind says: the job's why, and `asked` in the answer of `stop` until that has been confirmed.
- What was built is started with the neighbours that went to its builder beside it, so a part that is made with others (such as this one with ../keeper/) passes the start check.

## c5 (CANON-6/7, Harbour return path)

- `kinds/harbour.js`: one link to the dispatch (`dispatch.json`, read at each poll, fixed once, kept in `handle.dispatch_id` and in the job record as `harbour`). `verify()` runs before anything is brought back: job, dispatch, manifest hash, every file named with its hash, nothing extra, lines.json equal to what went out. A refused return has `refused: true`, is not kept, and what was in use stays. `tell()` writes `outcome.json` when the app has decided; `brought.json` replaces `applied.json`.
- `jobs.js`: records the link, tells the driver from `guarded()` after the job is decided, and `stop()` waits for `recover()` so that a Stop right after a start reaches a fetched Harbour job.
- `building.js`: a build with a line that still has nothing is kept, not in use (live and fetched alike). Failing project tests are reported, and still don't block use: no page says that they should.
- Tried only at module level inside the worker folder (8 cases). The full restart path was not run here.

## 1.4.0-c5.2 (change build, by hand through the relay)

- After a check, the sorter's `again` lines go to the Keeper as `mend` in `sorted`, so they need building without anybody's own answer. A round holds its sort (`hold`) and builds them itself, as before.

## c5.3 (job 66)
- **Stop after Harbour's answer** (`jobs.js` halt, `kinds/harbour.js` request): once the answer is in, the watch is no longer a run of the job, so Stop goes to the spool directly: `stop.requested`, and "asked" until `stop.confirmed`. `job.harbourGoing` tells whether the watch still runs; then the watch's own stop does it.
- **Stopped while started or tried** (`building.js`): `make` and `fetched` end as `stopped` when a stop came during the start check or the tests, and `job.tests` is `null`; `tests()` gives `null` for tests that a stop ended. So nothing stopped is put in use, and no test "ended with null".
- **Rejoin** (`jobs.js`): keeps `why` and `asked` of a stopped result, as `send` does, so a stop after a restart isn't "Somebody stopped it" while Harbour hasn't confirmed.

## 1.4.0-c5.4 (change build)

- Harbour link: the job record's `harbour` is `{ job, dispatch_id, spool, refused, stop }` (jobs.js `harbourOf`). `refuse` (service, Work's) unlinks a wrong first link while nothing has been taken in (no brought.json), writes `link.refused` into the spool, and the refused ID is never linked again (kinds/harbour.js `refuse`, `link`). Another ID after the link is refused as before.
- Late `stop.confirmed`: jobs.js `lateConfirmed()` looks every 3 s while the app runs; it updates the record (`why`, `harbour.stop: confirmed`, `confirmed`) and writes outcome.json again (`retell`).
- Sorter: nothing after the tenth thing is dropped; the Keeper keeps the rest in `waits`.
- Forms come back in `tries/result.json` (then `result.json`, then the answer). `tries/` is made for sort, read, say and explain as well.
- The builder's own try: try/harbour-test.mjs in the worker folder (not brought back).

## c6 (the owner's relay)

- **`relay.js`** is `canon relay`: `export default async function relay(argv, env)` gives the exit code, and `node relay.js ARGS` runs it. Only Node's own modules; it reaches Harbour through the owner's client (`HARBOUR_LOCAL_SOCKET` or `HARBOUR_LOCAL_BASE`, `/api/proxy/…`, every POST with `X-Harbour-Intent: write`). Nothing in the app imports or starts it.
- One pass: per job (lock `relay.lock`), first Stop (work/STOP, cancel, `stop.confirmed`) and bringing back (or `late.json`), then sending, nearest limit first. Before a send it writes `clientid.json`, then looks up the receipt; only a 404 sends. Files it writes in a job's folder: `clientid[-rN].json`, `request[-rN].json`, `receipt[-rN].json`, `dispatch.json`, `work[-rN]/`, `left-out.json`, `late.json`, `stop.confirmed`, `relay.trouble.json`, `result/…` with `answer.json` last.
- **Manifest `kind`**: `jobs.js` passes the job's kind to the worker kind as `task`; `kinds/harbour.js` writes it as `kind`. Other kinds ignore it. The refusal without a spool now names `canon relay`.
- **Tests**: `node --test test/*.test.js` in this folder, with no settings. 19 pass: 15 for the relay against a pretend Harbour client, 4 for the kind's own checks. `RELAY_TEST_TMP` still chooses the temporary folder.
- Not tried: a real Harbour client, a cloud workspace, `--wait` over real minutes, `canon relay` through the command part (it has no `relay` command; `parts/command` wasn't changed), and the app sending a Harbour job end to end from the command (a worker's folder refuses any worker but a pretend command). A build with the command part and a pretend command worker ran from beginning to end.

## c6.1 (the job's name at Harbour, and tests on a Mac with a long TMPDIR)

- **`jobName`** (workers.md line 75): the body of `POST dispatch` (and `request[-rN].json`) names the job as `jobName: "Canon ROLE xxxxxxxx"`. Harbour's API has no field `name`, so before this the hosted job had no name. New test: a sent check job and a `--no-send` build both have `jobName` and no `name`. It failed before the change.
- **The pretend Harbour's socket**: a unix socket path may be at most 103 bytes on a Mac, so the tests used to fail with `listen EINVAL` when TMPDIR was long. Now the socket goes in the temp folder when the path is short enough, else in `/tmp`, else the pretend Harbour listens on 127.0.0.1 and the relay gets `HARBOUR_LOCAL_BASE=http://127.0.0.1:PORT` with no socket. One test always goes over a unix socket in a short folder. With the socket forced off, the other 14 relay tests pass over 127.0.0.1.

## c6.2 (Host for the owner's Harbour client)

- **Host** (workers.md line 72): `client()` in `relay.js` sends `Host` = the host of `HARBOUR_LOCAL_BASE` (with its port, if any) on every call, also over `HARBOUR_LOCAL_SOCKET`. Over a unix socket Node used to send `Host: localhost`, and the owner's real client answered 403 to every call, so nothing could be sent.
- **The pretend Harbour** answers 403 (`HOST_MISMATCH`) to a Host other than its own base's host. Over a socket the tests' base is `http://harbour-runner.invalid`; over 127.0.0.1 it is `http://127.0.0.1:PORT`. New test: over a socket with base `http://harbour-runner.invalid:8443` a job is sent, finished and brought back with that Host on every call, and Host `localhost` gets 403. It failed before the change. Tests: 20 pass (16 relay, 4 kind).
- Not tried: the real Harbour client.

## c7 (--report shows what the relay refused)

- **Refusals are kept** (workers.md line 84): whenever a run refuses to bring back, send or cancel — a receipt or dispatch that names another dispatch, a dispatch Harbour doesn't know, a `result/` that isn't empty, a refused grant, a receipt naming no dispatch or a refused one, a client that can't say, a cancel Harbour didn't take — `relay.js` writes `relay.trouble.json` in the job's folder: `{ at, step: 'bring back' | 'send' | 'stop', cause, clientId, dispatch_id, why, missing }`. It is removed when that step later succeeds (brought back or `late.json`, sent or linked by receipt, `stop.confirmed`), and a bring-back trouble from a dispatch that couldn't be checked also when Harbour later answers properly for it.
- **`--report`** shows that `why` as `failure:` (with step and time) and `missing` under `needs you:`, while the trouble is about the job's current link (or about sending, when nothing is linked). A job whose bring-back was refused no longer says `run the relay, to bring it back`. Repeated needs are shown once. Before, `failure: none` and `needs you: run the relay, to bring it back` stood there for a job the relay refused on every run.
- **Tests**: 22 pass (18 relay, 4 kind). Two new: the receipt and dispatch case for `--report`, and a refused cancel and a client that can't say. Both failed before the change.

## A stop by the owner is not lateness (workers.md line 81)

- **Cause**: `tend()` in `relay.js` wrote `late.json` with `again` and "lost because it was collected too late" whenever Harbour's finish time was before the app's limit, also when the owner had stopped the job. `--report` then said to ask for the work again.
- **Now**: `stoppedByOwner(s)` decides by what the app wrote. With `outcome.json`, its `state` decides: `stopped` is the owner's Stop (`cut_off` is time, or the app ended). Before `outcome.json`, a `stop.requested` written before the app's limit is the owner's; the app's own one at its limit (`kinds/harbour.js`) is always written after it. For a stopped job `late.json` has `again: false`, `stopped: true`, `stopped_at` (from `stop.requested`, else `outcome.json`), and says that it was stopped, when, and that nothing has to be asked for again; the relay prints `JOB: stopped. …`, and `--report` shows `late: no, it was stopped: …` and `needs you: nothing, it was stopped`, also for a `late.json` written by an older relay. A job whose time was up keeps "collected too late" when the worker finished before the limit.
- **Tests**: 24 pass, 0 fail. Two new relay tests: an owner stop (with and without `outcome.json`), which failed before, and a time-up stop that still says "collected too late".
- Not done here: workers.md line 65 (an answer missing both `manifest_sha256` and `files` is refused only for the manifest). The owner limited this job to line 81.

## c8 (a copy holds review and compare; /example/)

- **Cause**: `share.js` was written before `review` and `compare` existed, so `project.json` had neither, `share` took no `compare`, and a copy still showed jobs that were running as going on and kept a Harbour job's `harbour` record (job, dispatch, spool, refused dispatches). `app.js` served only `window/`, `picture/` and `workbench/`. The same cause (share lists its answers by hand) was looked for elsewhere: `status.working` was already emptied; nothing else in the app writes a copy.
- **`share`** (`share.js`): `ask.review` is the Keeper's `review` with `working: []`, and its `snapshot.id` is made again, the Keeper's way, from what the copy holds after the paths are taken out. `ask.compare` is `compare({ from: input.compare ?? 'agreed', to: 'proposed' })`, so it starts from the side `share` was given and ends at the project as it is. A side that doesn't exist refuses `share` with the Keeper's refusal, and nothing is written. Jobs that are `running` or `waiting` are left out of `jobs` and `job`. A Harbour job keeps `worker` and `harbour: { stop }`; its job, dispatch, refused dispatches and spool are also taken out of every other text of the copy (`cleaner` in `known.js` got `hide`), written as `…`.
- **`/example/`** (`app.js`, `work.js`, `server.js`): `example/` beside `work/`, if it has an `index.html`, goes to `service({ …, example })` and from there to `server`, which serves it at `/example/` (and sends `/example` there) without the word. It is not one of `window`, so `share` never copies it. Its answers carry a Content-Security-Policy that lets them load and connect only to `/example/` on the same address, so nothing there can ask or do anything, also with a word in the same browser.
- **Tried**: the package laid out in `../tries/pkg` (this folder as `work/`, `parts/keeper`, `parts/window`, `parts/workbench`), a small project in git with one line not committed, `node app.js ../../proj` with HOME, CANON_HOME and CANON_HARBOUR_SPOOL in `../tries/tmp` and the Harbour variables removed, each start's PID kept and only that PID ended. `share` with no `compare` (from `agreed`), `HEAD` (a revision), a snapshot from `review` (a snapshot), and `nope` (refused, nothing written). The copy's review id equalled the Keeper's live id. A round (read, build, check, sort) and two checks with a pretend command worker; `share` while a check ran left it out and had no work going on; `saw` with the worker's folder became `…`. A copy put in `example/` was served at `/example/` without the word, byte for byte, `..` gave 404, `/ask` without the word 403. A Harbour job was tried with a stand-in service only (`test/share.test.js`): no dispatch, job, spool or refused dispatch is left in `project.json`.
- **Tests**: `node --test test/*.test.js`, 26 pass: the 24 before, and two new in `test/share.test.js`.
- **Not tried**: a real browser at `/example/` (whether the copy's window runs under that policy, and that a page there really can't reach `/ask`); a real Harbour job in a copy; `canon share --compare` through the command part, which doesn't pass `compare` yet (`parts/command/commands.js` line 806, not this part's); the window's wording for a Harbour job without its dispatch ('Harbour, not linked to a dispatch yet'), which is the window's. The worker folders of the pretend jobs went into the system's temporary folder, because TMPDIR wasn't set to one in here, and the very first test run had RELAY_TEST_TMP=/tmp; the app removes its own worker folders, and I didn't look outside this folder to check.

## The sorter's recommendation (decide.md line 131, "Who makes it")

- **Cause**: the sort message in `messages.js` had left out the sentence of "To somebody who sorts" that asks which answer it recommends, why, and what can go on without an answer, and its result forms had no place for them. `findings.js` `thing()` builds each thing field by field, so even a sorter that wrote them had them dropped. The Keeper part already reads `recommended`, `reason` and `continues` in `sorted`, so nothing reached `decide.json`.
- **Same cause elsewhere**: the same message and `thing()` serve what somebody said in their own words (`reading.js`, `took`), which is mended with it. The reader's message (`read`) and the app's own things (a light, a worse round, lines the app puts on the list itself) ask nobody for a recommendation, so they carry `recommended`, `reason` and `continues` as null (from the reader only if it writes them), and the Keeper gives null to what has none.
- **Now**: the sort message has the sentence word for word, both forms (check and said) have `"recommended": "a", "reason": "…", "continues": "…"`, and a sentence says that `recommended` is the letter of one of its `answers` (`a` the first) or `null`, `reason` why in a sentence, `continues` what can go on without one. `thing()` keeps them: the letter is mapped to the answer as it is kept (answers can be left out or one put in front), and is `null` if that answer was left out, or if it names none; nothing else is put in its place. `reason` and `continues` are the sorter's own words, trimmed, or `null`.
- **Tried**: `node --test test/*.test.js`, 27 pass (26 before and the new `test/sorting.test.js`, which failed on the old code). From beginning to end in `../tries/pkg` (this folder as `work/`, the real Keeper, window, workbench and command from `parts/`), a small project in git, HOME/CANON_HOME/CANON_HARBOUR_SPOOL in `../tries/tmp`, Harbour variables removed, a pretend command worker: `canon build`, `canon check` (with its sort), `canon decide`, `canon review`. `decide.json` had `recommended: "b"` and `continues` for the thing that had them, and null for the others; `canon review` showed the recommended answer, the reason and what can go on, and "There is no recommendation." The app the command started (PID 84247) was ended by that PID.
- **Not true with the Keeper as it is**: the Keeper part writes the reason into `decide.json` as `because`, not `reason` (`parts/keeper/work.js` `sorterSays`; `reason` there already holds the owner's reason for accepting a line), and drops a reason when nothing is recommended. Its review turns it back into `reason`. That is the Keeper's to change, so line 131 has this in `open`.
- **Not tried**: a real sorter (Claude Code), the window's view of a recommendation in a browser, and `canon decide` in a terminal, which shows no recommendation (that is the command part's; `canon review` does show it).
