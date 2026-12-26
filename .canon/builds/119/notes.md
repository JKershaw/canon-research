Start: index.html
Packs: quiet-tool, phone, plain-words, node

# Notes

Plain files without a build step. `window.js` is the state, the margin and the ways to go. `plain.js` is the plain view. `views.js` holds every surface, `open.js` starting with nothing and opening another project, `edit.js` the writing, `light.js` the workbench, `api.js` asking and doing, `help.js` small things and what is different. It only runs behind the app's server, which puts `picture/` and `workbench/` beside it, or as a copy beside `project.json`.

## Packs

Quiet tool is named by my page. Phone, Plain words and Node are named by the page about the app. I chose none myself. The two fonts in `fonts/` are copies from Quiet tool, with their licences.

## The decisions that the rest stands on

- **One place at a time.** Where somebody is, which surface is open and whether the light is on are one entry in the browser's history. So Back works everywhere. The place stands in the address as `?at=`, because `#` belongs to the secret word.
- **Two views, one state.** `S.view` is `plain` or `picture`, and part of each entry in the history. Both use the same place (`S.at`), step, answers and surfaces. In the plain view a surface takes the place of the page (`inPlace`), and only an offer opens over it. The picture is there from the beginning, also while it isn't seen, because the colours are its to say. The window uses only what the page about the picture names, so another one can be put in its place. That is why `markdown.js` reads the pages for the plain view.
- **Which view was last** is kept by the browser, and by the app with `do looks`, because the browser forgets it when the address gets another number.
- **Nothing moves in the plain view.** Before it is drawn anew, it remembers which line is at the top and puts it back there. Where somebody was reading is kept with each entry in the history (`y`). While somebody types, it isn't drawn anew.
- **Styles for one place** name that place: `.costs` is the table of an offer, `.tablebox` a table on a page, `div.choice` a choice in the margin, `.how.choice` the two ways of building. A bare `table` or `td` reaches the pages too.
- **A table on a page** is as wide as the column. Long addresses get places where they may break (`breaks`), so that only words decide how narrow a column can be. What belongs to an open row keeps the width of the column, also when the table moves sideways.
- **What is finished late** leaves people where they are. Whoever begins something that takes a moment asks `stillHere()` first, and goes on to a place only if it still says so. `drawPlain` and `chrome` do nothing while the picture is shown.
- **One line is changed in place** by replacing its rows in the text of the page. If somebody else changed another line meanwhile, it is written again onto the newest text. If it was the same line, the whole page opens with both.
- **The Keeper says the next step**, and the window shows its sentence and its button. In a copy, or where the button isn't possible, the window works one out from the lines.
- **Everything shown comes from the last answers.** When `news` names something it is asked for again. A surface in which somebody is typing isn't drawn anew.
- **What somebody writes is kept twice**: in the browser at once and as a `draft` 0.6 seconds later. So nothing is lost if the app ends.
- **Text goes in as text.** The page also has a rule (CSP) that lets only its own scripts run.

## What the pages left open, and what I decided

- What is agreed to is always shown first. `cost` is agreed to by the button with the amount on it, `trust` and `replace` in a question of their own.
- Saving shows what is different under the text. If a line that isn't true was changed, it asks what the new words say, and Save waits for that.
- If somebody else changed the page too, both are saved together where they touch different lines. Otherwise one chooses.
- "The software is wrong" writes `mend` for the line and opens the offer to build. Not going on with the offer leaves the `mend`.
- The sign of a page in the tree is the first state, in the order of What it knows, among the page and all below it.
- Another project opens in the same tab, what was built opens in a new one.
- On a phone held sideways the strip is always one row.
- Rename or move, and throwing a page away, are in the editor. "This isn't so" is a button of each line.
- For a project that is only for looking, the window asks for the newest every five minutes while it can be seen.

- **Who does the work** is asked of the offer and not worked out here, because `canon.json` can name a command that the window never sees.
- **A description of one page** counts as the whole and as a page, so it can go on the workbench.
- **Make my own copy** stands at the whole and at every page of a project that is only for looking, and in the project's menu. The copy opens at the same page.
- **Places** in the picture are what it gives: an `id`, `id:7`, or `id@` and more. The window reads them only until the picture has arrived and says itself where somebody is.
- **What to do about a line** stands in the margin alone, as soon as its sign is pressed. The buttons below what was seen are those that don't answer it: Edit and On the bench. "This isn't so" isn't offered at a line that is known not to be true.
- **Changed or made anew** is a choice for each part in what is shown before Start, only where both are possible. What each may cost stands there, and the sentence below says why.
- **After an update**, a window that was open loads itself again if it knows its version. One that meets an app from before the update says so and does nothing until that is gone.
- **An empty folder** is drawn like the picture. A folder with software keeps the card, because there is more to say.
- **After an answer** that writes onto a page, the window says whether the software only has to be checked or has to be built.
- **What is tried** can be chosen for a check that has been done: what nobody has tried yet, all of it again, or what was missed.
- **Messages** have room of their own: `room()` measures them and the strip, and `--notes` and `--under` make the picture and an open surface smaller by that much. They lie above the strip on a phone. The same text is there once, and one about the connection goes when the app is back.
- **Whether the app has answered** is told by its headers (`ours` in `api.js`). Anything else counts as no answer: a question is asked again until 5 seconds are over (`away`), and something to be done isn't sent twice, because it may have been done.
- **A window that isn't let in** asks every 30 seconds. It gets the word by being loaded again or by `hashchange`.
- **What it can cost** stands beside Build and Check, from an offer that is asked for once and not started.
- **What "Is it clear?" and "On the bench" are for** is said in one sentence above the buttons on a wide screen, until somebody has used one of them in this browser. On a phone there is no room for it.
- **Keys** go to the picture when nothing else has them, so Escape and the arrows work without pressing in it first.
- **Opening**: what is nearby and what was opened before are one list at the start, with three in sight, and two lists under the project's name.
- Whether this is WebContainers is seen from `stays` in the status. Addresses are put into the form that is used there (`reach` in `help.js`).
- If a project can't be fetched, that stands folded up below the sentence that says what it is.

## Wrong, missing or impossible in the pages


- **A picture with Say it.** `offer` is asked with GET, so the picture would stand in an address, and a Node server refuses more than about 16 KB there. The window sends it as large as the app takes it, and smaller each time it is refused. With the usual limit it becomes about 280 to 400 points wide, which is hard to read. `offer` should be possible with POST.
- `packs` doesn't say what is different in a newer pack. The window can only say that there is a newer one, and take it over.
- `status` doesn't say which build a part has in use or had before. The window finds it in `jobs`, which holds only the last hundred.
- Nothing says whether a draft of a page that doesn't exist yet comes back in `project`. The browser's own copy covers that, but only in the same browser.
- `open` for something without an address: the window tells people to type `canon open PART`, and shows the builder's `Start:` line.
- `canon share` itself is made by Work, and so is what a copy holds and leaves out.

## Not true, or only partly

- For a pack with a newer version, what is different isn't shown.

## Not tried

- WebContainers were only pretended, by a status that says so.
- Only Chromium, with a pretended phone. No real phone and keyboard, no Safari or Firefox, no screen reader, and not in WebContainers.
- Whether somebody who has never heard of Canon finds their way.

## 1.4.0-c5.4 (change build)

- Harbour jobs show their link and how Stop stands (views.js `harbourLine`, used by the job view, the list of work, plain.js and window.js). "Not this dispatch" (job view, while it goes on and is linked) asks, then `act('refuse', { number })`; Work refuses it once something was taken in, and the window shows that message.
- The old not-true findings in the message were left as they were (out of scope of this change).

## Review (round of 25 December 2026, S1–S4, O1, O5, U1–U4, B5, D2, E2)

`review.js` is the fourth place of the plain view. It is `S.show === 'review'`, drawn into `#plain` like Pages, so Back, the history and `?at=` work as before, and Overview stays `?at=` empty with nothing shown.

- **Where it opens.** A first load without a place in the address (`?at=`) and without a history entry opens every described project, and a copy, on Review in the plain view, whatever was used last. A reload or Back keeps where somebody was, also the picture. The view that was used last is still remembered (`do looks`, the browser), it only no longer decides where a fresh window begins.
- **What it reads.** `ask('review')` once, and again when `news` names `project`, `status`, `decide`, `job` or `changes` (through `stale()`), only while Review is shown. In a copy it reads `ask.review` and `ask.compare` out of `project.json` (`api.js`). Nothing in it acts.
- **Totals** are buttons with `aria-expanded`; each opens its lines right below it. Which are open, and the chosen comparison, are kept in `localStorage` under `canon-review PLACE`, so they stay after the window was closed and opened again (O5).
- **Open the line** finds the line on its page by its words, and by its number if the words aren't found, and goes there with `goTo`, where Edit, the answer, Build and Check are as before.
- **A decision** opens `Yours to decide` at its number. In a copy the button says "Look at it", because there is no answer there.
- **Compare** offers agreed, proposed and the revisions that `changes` gives with an `id`. It asks only when somebody presses Compare, and again on opening if a comparison was open before. In a copy there is no choice: it shows the one comparison of `project.json`.
- **In a copy** `status.working` is emptied (`api.js`), so nothing is shown as going on anywhere in the window; Review says how many jobs were going on when it was made. A line on a page that isn't true or that nobody could tell says when it was seen and on which revision, from the snapshot, or that this wasn't recorded (`seenWhen`).
- **The example** (window.md, S1): `exampleButton()` in `open.js` looks for `/example/project.json` on the same address. If it is there, the empty folder, the start in an unrelated folder and the list of projects have **See how Canon stood on itself**, with the day of the copy and the revision of its snapshot, right after the row of "Canon itself" where that is listed (`besideCanon`). It opens `/example/` in the same tab.

### What this round could not do in the window alone

- Keeper (`parts/keeper`) doesn't know `review` or `compare` yet: it refuses them with "Nobody knows what "review" is". The window then says that on Review, with the app's own next step, and a button to the overview. Everything else works as before.
- Work's `share` (`parts/work/share.js`) doesn't put `review` and `compare` into `project.json` yet, and the app doesn't serve `/example/`. So Review in a copy and the example button were only tried with a `project.json` to which I added a snapshot and a comparison shaped as `keeper/review.md` says.

### Tried (Chrome headless, driven over DevTools from `../tries/drive.mjs`; HOME, CANON_HOME and CANON_HARBOUR_SPOOL in `../tries`, HARBOUR_LOCAL_* removed)

- Live app (`parts/work/app.js` on a git copy of `canon/`): opens on Review (`history.state.show === 'review'`), Review shows the Keeper's refusal; the places read Review, Overview, Say it; Overview and back; switched to the picture, then a new load opened Review in the plain view again.
- Copy made with `do share`, plus the fixture: opens on Review with "This is how the project stood when the copy was made: …, revision 3f9a1c2b7d4e, snapshot ab12cd34ef56"; the totals in words; Fails and Not tried open with every observation, "not recorded" and "superseded"; untried lines say there is no evidence; Open the line went to `?at=canon.md:2`; no Build, Check, Stop or Edit anywhere; the two totals were still open after going to a page and back, and after a new load; Compare showed both sides, "Proposed, not built yet …", the counts, Was/Is, behaviour, evidence, disagreements and unknowns; the example button read "See how Canon stood on itself / As it was today, revision 3f9a1c2b7d4e …".
- At 390 × 844 as a phone: one column, `scrollWidth` 390 of 390, no element beyond the right edge with a list open; places Review, Overview, Pages.

### Not tried

- Review with a real snapshot from the app, and decisions answered from there (nothing gives them yet). Safari, Firefox, a real phone and a screen reader.

## Review mended (26 December 2026, line 75 of plain.md, Compare, line 107 of copy.md)

- **Line 75.** The Keeper's `why` of an untried line already says that nobody tried it, and `line()` in `review.js` added its own sentence too, so every untried line said it twice. Now the `why` stands once, and the window's sentence only where there are no observations and the `why` doesn't say it. A superseded observation reads "superseded by build 5" when the Keeper gives `superseded: { by }` (before, the `by` of that object was dropped).
- **Compare.** `built` can be `true`, `"partly"` or `false`. `"partly"` is truthy, so it was shown as "Yes". Now Built says "Yes, every part", "Partly: only some parts" or "No", the Keeper's `label` is always shown, and `parts` is listed with "built from these pages" or not.
- **Same cause elsewhere (line 107).** In a copy Work keeps only `harbour.stop` of a Harbour job, and `harbourLine` in `views.js` then said "Harbour, not linked to a dispatch yet", which is false there. In a copy it now says "done by Harbour". Leaving out job, dispatch and spool is Work's (`share.js`).
- **Tried**: headless Chrome over its debugging port, both as a copy (a `project.json` made from the Keeper of `parts/` with added superseded observations, a partly built side and a Harbour job, served by a small static server) and behind `node app.js` of `parts/work` with `parts/keeper` on a copy of `canon/`, with HOME, CANON_HOME and CANON_HARBOUR_SPOOL in `tries/tmp/` and without the HARBOUR_LOCAL variables. Review, a total opened and closed, Compare, Open the line, and Back all worked. Every program was ended by the PID it was started with.
- **Not tried**: the Keeper of `parts/` doesn't give `"partly"` or `parts` yet, so those were only tried with a made-up answer. No other browser, phone or screen reader. There are no tests in `made/` or `parts/` to run.

## Overview mended (26 December 2026, line 68 of plain.md)

- **Cause.** `howPart` in `views.js` said only how many lines of a part aren't true ("3 of 4 lines aren't true"), and `howMany` in `plain.js` did the same for all lines. The Overview began with a hidden "Overview" heading, so its first visible words were the sentence.
- **Changed.** `tally` in `help.js` says how many are true first, then in words how many aren't and about how many nobody could tell: "1 of 4 lines are true, 3 aren't". `howPart` uses it whenever a line isn't true or couldn't be told (a part with one line still says "Its line isn't true"), and `howMany` uses it with "of all". "N lines, and nobody has tried one yet" is unchanged. The Overview's heading is now the project's name, visible, with ", overview" for screen readers only. Since `howPart` is also used by the project's menu and the part surface, those say the same now.
- **Tried**: headless Chrome over its debugging port at 1280 and 390 wide, behind `node app.js` of `parts/work` on a git copy of `canon/` (HOME, CANON_HOME and CANON_HARBOUR_SPOOL in `tries/`, without the HARBOUR_LOCAL variables): the Overview begins "Canon", then "Nothing is built yet.", and says "1175 lines, and nobody has tried one yet." Then as a copy (`project.json` made from the app's `project` and `status`, with lines marked true, not true and couldn't tell) served by a small static server: rows read "1 of 4 lines are true, 3 aren't", "1 of 3 lines are true, 1 isn't, nobody could tell about 1", "All 3 lines are true", "Its line isn't true"; the summary "7 of all 1175 lines are true, 5 aren't, nobody could tell about 1." No sideways scrolling at either width. Review, a part's page, Back and the part surface still worked. Every program was ended by its PID.
- **Not tried**: real tried lines from a build (only made-up answers), another browser, a screen reader.

## Example and decisions mended (26 December 2026, line 46 of window.md, line 77 of plain.md)

- **Line 46, cause.** `opening()` in `open.js` always put the example below the whole list, after "Show N more", so it followed "Canon itself" only when that row happened to be the last one. **Changed:** `besideCanon` puts it into the list right after the row whose place is Canon's own (`CANON`), on the start and in Projects (the list of opened projects, which was the same cause). It isn't one of the three in sight: when Canon itself is in sight, one more row is. When Canon itself is behind "Show N more", the example comes with it. Where Canon itself isn't listed, the example stands after the list as before. The empty folder (`anotherProject`) was already right and is untouched.
- **Line 77, cause.** `decision()` in `review.js` dropped the sorter's reason when nothing was recommended, and read a missing `continues` always as "not said". **Changed:** with no recommendation and a reason it says "Nothing is recommended. The sorter’s reason: …"; with a reason and no `continues`, "Nothing can go on without an answer."; with all three `null`, as before, "Nothing is recommended." and "It isn’t said what can go on without an answer." No other place shows the sorter's fields.
- **Tried**: headless Chrome over its debugging port at 1280 and 390 wide, behind `node app.js` of a copy of `parts/` with this window beside it and a stand-in `example/` (an `index.html` and a `project.json` with a day and a revision), HOME and CANON_HOME in `tmp/`. Start in the home folder with Canon itself first and five other projects: Canon itself, See how Canon stood on itself, apples, pears, "Show 3 more", and the other three after pressing it; with two folders nearby: tea, lemons, Canon itself, the example. Projects with Canon itself last: the example right after it. Pressing the example opened `/example/`, pressing a project opened it. Review of a project with five pretend-sorted decisions in `.canon/decide.json` showed each combination as above; "Answer it in Yours to decide" still opened it. No sideways scrolling. Every program was ended by its PID.
- **Not tried**: a real example made by `canon share` and a real sorter's decisions (both were made up), another browser, a real phone, a screen reader.
