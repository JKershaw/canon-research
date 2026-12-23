Start: node bin/canon.js
Packs: node, plain-words, claude-code, storage

Storage is the only pack I chose myself. The pages name the others. There are no dependencies.
Started in this folder it shows the list of projects, because this is the app's own folder. To use it, run it in another folder, or with `--in FOLDER`.
A copy of the pages comes with the app in `pages/`. The guide, the messages to workers, Canon's packs and Canon in the list are read from there.

## How it was tried

- `npm test` has 15 tests (about 6 seconds). All pass. They use a stand-in for the AI, `test/worker.mjs`.
- The window was used in Chrome through Playwright: wide and 360 px, light and dark, with real presses, and looked at. The copy to show was served by a plain web server. Installing from `npm pack` works. A public GitHub repository, Canon's own, was fetched and followed.
- **No real AI was started.** This was built in a worker's folder, and a worker can't start workers. The Claude Code command was tried with a fake `claude` that recorded what it was given, and its options were compared with `claude --help`. The first real build is still to be done.
- The app refuses to build where `CANON_WORKER` is set or a `.canon-worker` lies in the folder or above it. Whoever checks this from inside a worker's folder needs a folder elsewhere and that variable unset, as the tests do.
- I made my trial folders in the computer's temporary folder for that reason, and removed them.

## Decided, because the pages leave it open

- What is kept for a person is in `~/.canon-app` (`CANON_HOME` names another place). `CANON_NO_BROWSER=1` keeps the browser shut.
- `page` in job.json is three marks: of the part's own pages, of the first page with `meet`, and of the packs. So it can be told which of them changed. "Made with" lines don't count in it, but which packs they name does. So Keep on a pack that was used doesn't ask for a new build, and "Not this one" does.
- "Not this one" writes the line `Made without NAME.` on the page.
- Only a line that does nothing but name packs ("Made with …") names them for a builder. A pack that is linked within another sentence isn't binding.
- A checked quote counts each paragraph and point in it. Code blocks aren't lines.
- A line that nobody has tried can't be accepted, because `answers.json` holds only lines that were tried. An acceptance ends with the next build, like the answer it belongs to.
- When a build is finished but something was saved in the folder meanwhile that nobody agreed to replace, it is kept and not put in use. `canon use` does it.
- What was in `made/` and isn't known to the app gets a build number of its own when it is replaced, so it can come back.
- A check in several goes divides its limit evenly between them, so that it holds even when the worker doesn't tell its cost.
- The app adds a few files of its own in `.canon/`: `files.json` and `tried.json` with a build, `packs.json` (how copied packs were when they came), and `kept/` (the other version when two people changed a page). `swap.json` and `next/` are there only while a build is put in place. None goes into git.
- A command or model typed in the window is remembered for the person, not in `canon.json`. It ends when `workers` in `canon.json` changes. Those given to a command count once.
- `explain` uses the worker named for `build`.
- When the app writes a second page directly in `canon/`, it writes `first` into `canon.json`, or it would no longer be clear.
- `canon open` stays until Ctrl+C, unless a window is open for the folder. Then that one runs it.
- `canon share` says that one should have read everything, and writes without asking.

## Wrong, missing or unclear in the pages

- `job.json` and `answers.json` have one number for the build that was tried, but the whole of several parts has several. I use the highest, and `tried.json` for the exact ones. In a fresh git clone, without that file, an answer about the whole can count although another part was put back.
- With several parts, it isn't said how a page counts that belongs to no part. It is shown, builders get it, and it has no sign. Changing it doesn't ask for a new build.
- The pages don't say what happens to a check whose worker ends well without a single answer. It counts as failed.

## Not true, or not known

- "A worker can't start workers" holds for the command and the folder. A worker that sets out to get round it, by clearing its environment and working elsewhere, or by reading the secret word as the same person, isn't stopped.
- Nobody has tried it on a Mac, on Windows or in WebContainers. There is code for Mac and WebContainers, untested. In WebContainers, whatever a worker leaves running may not all be found.
- A private repository, `git@` addresses, and fetching again after five minutes weren't tried.
- While work goes on, its cost isn't shown, because the kind `command` tells it only at the end.
- The whole tree fits up to about three columns (some 100 pages on a laptop). With more it scrolls.
- Changes lists the latest 100. `--since` lists up to 1,000.
