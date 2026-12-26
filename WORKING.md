# Working on Canon now

For whoever makes the next change. It was true on 26 December 2026, with Canon app 1.4.0-c5.7. If something here is wrong, mend it in the same commit as your change.

## What is current, and what is history

| Where | What |
| --- | --- |
| [`canon/tree/`](canon/tree/canon.md) | The pages, 61 of them. They are the source. [`canon/canon.json`](canon/canon.json) says which page is which part |
| [`made/`](made/) | What was built from them: `keeper`, `work`, `window`, `picture`, `workbench`, `app` (the command) and `website`. Don't mend it by hand. Each part's `NOTES.md` is from its builder |
| `.canon/` | Canon's own record of what was built, tried and decided. Its big files aren't in git |
| `docs/` | The public site. `docs/canon-app.tgz` is what people install, `docs/demo/` the demo. **A push to `main` publishes it** |
| [`products/`](products/README.md) | Descriptions of Harbour and Harbour OS that Canon can assess, each a project of its own, and [how they connect](products/connections.md). They aren't parts of Canon |
| [`canon/proposals/`](canon/proposals/) | What was proposed, word for word, and which pages carry it |
| `research/`, `lab/`, `archives/`, `CANON.md`, `VISION.md`, the rest of `canon/` | The research. `CANON.md` describes an earlier engine and not the app. Keep it as it is |

How to say things to a builder or a checker is on [What to say](canon/tree/process/messages.md). [Checking](canon/tree/process/checking.md), [Faults](canon/tree/process/faults.md) and [Letting it out](canon/tree/process/letting-out.md) say how the work goes.

## Package it and open it

You need Node 22 or later. This writes only to a new folder:

```bash
T=$(mktemp -d) && node made/app/pack.js $T/pkg docs/demo && (cd $T/pkg && npm pack --silent --pack-destination ..) && npm install --prefix $T/inst $T/canon-app-*.tgz && export PATH=$T/inst/node_modules/.bin:$PATH CANON_HOME=$T/home && canon --version && cmp $T/canon-app-*.tgz docs/canon-app.tgz && echo "the same as the public one"
```

`docs/demo` goes into the package as `example/`, the dated copy of Canon on itself that the window offers as "See how Canon stood on itself". `CANON_HOME` keeps it apart from a Canon that you use yourself. In the same terminal, `canon` opens the window for the folder that you are in. `CANON_NO_BROWSER=1` only prints the address. `canon stop --all` ends it.

## Change something

1. **Work in a copy:** `git clone . ../canon-copy && cd ../canon-copy`.
2. **Change the page,** in the window or with an editor. `canon changes` shows the old and the new words.
3. **Have it built:** `canon build PART --max DOLLARS`. It says first what it can cost, and asks. Without a terminal it can't ask, and needs `--yes`. In a fresh checkout it also wants `--replace`, because it can't know there that the files are its own.
4. **Have it checked** by somebody who didn't build it: `canon check PART --max DOLLARS`, then `canon status` and `canon decide`.
5. **Go back** if it is worse: `canon use PART` puts the build before in its place, and `canon back PAGE DAY` the words of that day.
6. **Bring it over:** commit the pages, `made/` and `.canon/` together in the copy. Then, in the first folder, `git pull ../canon-copy BRANCH`.

Building and checking are done by an AI and cost money. `--worker COMMAND --trust` takes a stand-in instead, which costs nothing. [Workers](canon/tree/app/work/workers.md) says what it gets and has to give back. If a line isn't true, or the worker can't tell, `canon check` ends with 1.

Two things about going back:

- What earlier builds made isn't in git. From a fresh checkout, take the files from a commit: `git checkout COMMIT -- made/FOLDER` (the part `command` lies in `made/app/`). 1.3 is `6feee93`, and `git show 6feee93:docs/canon-app.tgz` is its package.
- A fault, found on 24 December 2026 and not mended: if somebody has replaced the files of a part by hand, `canon use PART NUMBER` with the build that Canon still thinks is there says "is in use now" and changes nothing. All parts but the website are in that state, because of how 1.4.0 was put in place. Use git there.

## What was tried, and what wasn't

There are three kinds of checks, and none stands for another:

- **Canon's own,** line by line, by an AI. The answers are in `.canon/answers.json`, and `canon status` shows them.
- **The hidden tests of the app,** 335, by somebody who saw only the pages. They aren't in this repository, because no builder may see them. Ask the owner. (The "311 of 335" in the [README](README.md) is about another program, and the same number by chance.)
- **The tests in `research/`.** They belong to their experiments and say nothing about the app. `made/app/test/` in the git history was replaced by the hidden tests.

As it stands:

- **1.4.0-c5.5 is committed and published** (25 December 2026). It adds `canon relay`, the owner's relay to Harbour, as [Workers](canon/tree/app/work/workers.md#the-owners-relay) says. It is for whoever chooses Harbour, on their own computer, through their own signed-in Harbour client, and nothing else changes without it. It does one pass and ends: it brings back what has finished before it sends anything new, names each attempt once and looks it up before sending, so a restart or a lost reply never sends twice, brings back only evidence, once, writes `late.json` instead of using a result that came after the app had decided, and `--pending` and `--report` say what waits and what needs the owner. The manifest of a Harbour job now names its `kind`. Canon built it on a copy of itself, builds 71 to 79, with hosted Harbour builders, and a fresh checker tried the relay's lines (the record of those jobs stays with the owner, because it names folders of that computer). Its tests: `cd made/work && node --test test/*.test.js`, with a pretend Harbour client and no network.
- **1.4.0-c5.7** (26 December 2026, round two of the proposal of 25 December): every project opens on **Review**, the one snapshot that the window, `canon review --json` and `canon review --page` share, with the same id ([Review](canon/tree/app/keeper/review.md)). Each line keeps every observation with who, where from, which revision, when and on what basis, says which are superseded and which disagree, and a decision carries what the sorter recommends and why. `canon compare` puts two versions side by side without replacing either. The package carries `docs/demo`, a dated copy of Canon on itself, and [Products](canon/tree/products.md) says what Canon, Harbour and Harbour OS each own, with the descriptions of the other two in `products/`. The pages came first; Canon built it on a copy of itself (builds 83 to 98) with hosted Harbour builders through `canon relay`, and fresh checkers who saw only the pages and the candidate tried the new lines (jobs 87, 88, 92, 100, 101, 104). After the first review, builds 106 to 131 mended what those checks had left (keeper 170, 180, 181, 184, 186, window 68) and what fresh checks found on the way, and checks 108 to 136 tried them again. The independent review of 6cb3d3a found five more faults of Review and Compare; builds 139, 140 and 144 mended them (Compare pairs an edited line with its own old words, says which lines weren't tried on what is built and names them, links each count of what isn't known; the sorter's reason is its own sentence, also when nothing is recommended). The last checks found keeper 36 of 37 lines of Review true (build 144), command 21 of 21 (build 140), and window 18 of 20 with 2 that nobody could tell and none that isn't so (build 119, before keeper was rebuilt, so its answers are stale now). Its own record of those jobs leaves out the Harbour job, dispatch and spool, which name things of the owner's computer.
  Not yet so, or not known, as the last checks found: when a check finds a line not so after the owner had accepted it, Review's basis doesn't say that the owner had accepted it, and the owner's acceptance shows the checker's words as what was seen (keeper 174; after the owner's yes, and for a check that can't tell, it is right). Its two mends of this round were used. In window 79 (Compare in the window) and 107 (that the home folder is written as `~`) the last checker couldn't tell; both were found true by the check before. Small things: on the compare page a line reads "was not tried, is works", Compare lists how a proposed side behaves although it isn't built, and one sentence of Review shows a time as the computer writes it. Opening the address of a second project's window can show the first project's. Pictures weren't tried. `canon compare` matches a line's state and observations by its page and words, so two lines of one page with the same words become one: at this revision it counts 461 lines that weren't tried where `canon review` counts 462, leaving out work:11, whose words are the same as work:18's (both "All of this is firm."); it should match them by `ref`. Keeper's [Review](canon/tree/app/keeper/review.md) lists what `compare` answers without `unknownLines`, which it describes further down and gives. The owner chose on 26 December 2026 to leave these, keeper 174, the small things and window 79 and 107 for a later round.
  About the copy of Canon on itself in `docs/demo` (66f21ee, 26 December 2026): its snapshot c17ea537fcd7, of 752 lines, says 98 work, 2 fail (Canon:21, and keeper:174 above), none conflict, 462 weren't tried and 190 are stale, most of them the window's, because keeper was rebuilt after the window was last checked; its Compare with 3113122 says 85 added, 0 removed, 9 edited and 1082 unchanged. 627 lines have evidence whose revision wasn't recorded, because the app that wrote it was 1.4.0-c5.6 or older, which didn't record it; 1.4.0-c5.7 does, and Review never makes one up. None of its 10 decisions has a recommendation, because the sorts of both rounds were stopped before they were sent, to keep within what the owner allowed; that the sorter recommends, and why, was tried by the checkers with a pretend sorter. Its snapshot id is of the copy as written, where folders of the workers are shortened to `…`, so `canon review` of 66f21ee gives another, ebe1d1a1c6a5, with the same totals, which is the one its Compare names. It has none of the pictures of older answers, because Canon keeps them outside git.
- **1.4.0-c5.6** (25 December 2026, the owner's decision): a job that the owner stopped is reported as stopped, with when, and never as lost or collected too late. Canon built it (builds 82 and 83), and a fresh check found the stale-or-other line true now. Not yet so, as that check found: a run of `canon relay` that writes `late.json` for a job that was lost because it was collected too late ends with 0, though the owner has to ask for the work again. And the app's limit for a job counts the time it waits in Harbour's queue: a review with 10 minutes that waited 12 there was cut off before it began, and the relay rightly used none of it.
  From the check of 1.4.0-c5.5 (21 lines, 18 true): an answer that leaves out both `manifest_sha256` and `files` is refused with a message that names only the first; that is from 1.4.0-c5.4. Line 68 of Workers nobody could tell from a worker's folder. Nobody has tried `canon relay` on Windows or Linux.
- **1.4.0-c5.4** (25 December 2026) It is 1.4.0 with the Harbour way of working (`kind: "harbour"`, [Workers](canon/tree/app/work/workers.md)): a job is linked to one Harbour dispatch, which can be refused; what comes back for another dispatch isn't used; `canon stop JOB` stops one job; a late `stop.confirmed` counts; a sort keeps everything past ten. Canon built it on a copy of itself, builds 49 to 70, with stand-in workers. An independent check ran 23 cases with no change from the version before, and four of its five promises held. Not yet so: a `stop.confirmed` that names another dispatch is taken as confirmed, a late one written while the app was closed isn't seen after it opens again, and an answer that comes together with its `dispatch.json` is taken in before there is a chance to refuse the link. 1.4.0 is `aa3725a`, and `git show aa3725a:docs/canon-app.tgz` is its package.
- `docs/canon-app.tgz` can be made again from this commit, the same to the byte, and the public address gives that file.
- **Canon's record is older than the app.** 1.4.0 was built outside Canon and put in place by hand. The record ends with 1.3. Of the 636 lines that belong to a part or to the whole it says that 545 are true, one was accepted, 28 aren't true, 12 nobody could tell and 50 weren't tried. (The window counts all 1,052 lines on all pages.) It also says that four parts have changed since they were built, and three perhaps. 1.4.0's builder says that 26 of the 28 are mended. Canon hasn't had that looked at, so nobody should call them true. `canon adopt` would only make the message go away.
- **Two decisions are open,** 43 and 46 in `canon decide`.
- **The site has the words of 1.3** on three pages: `app/service.md`, `app/window.md` and `app/window/plain.md`. `node canon/site.mjs made/website/index.html docs/index.html` would bring them up to date.
- **The three bakeries** in `docs/bakery/` differ from those in `made/website/bakery/`, on purpose. `docs/` has the ones that count, as the page about the [example](canon/tree/website/example.md) says.
- **`made/app/NOTES.md` says version 0.1.0.** The number is `VERSION` in `made/app/pack.js`.
- **`app/picture.json`,** the example for the picture, has the words of three pages as they were before 1.4.
- **Nobody has tried** the app on Windows, on a Mac, in Safari or Firefox. Its owner has used it on a phone.

## Ask the owner first

About money for an AI's work, a push to `main`, a new version, anything that is sent to other projects, and the two open decisions. The package says MIT, but this repository has no licence file, and that is the owner's to decide as well.
