Start: node app.js PLACE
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

- **Mending** is a job of the kind `build` with `mends`, the number of the build that is mended. What a few lines are stands on the page, so a part with a single line is always built again. If nobody has mended a part yet, a third of building it counts as what it cost last time.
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
