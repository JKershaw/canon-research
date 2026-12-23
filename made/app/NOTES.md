Start: node bin/canon.js
Packs: node, plain-words, claude-code, clear-picture, storage, background-jobs

## Packs

The pages name Node, Plain words and Claude Code (and Clear picture for the picture and the workbench). I chose Storage, for every file the app writes, and from Background jobs only that work survives a restart. "Tries again a few times" isn't followed, because nothing that costs money may start by itself.

## What I decided

- **A line of a list** is each point at any depth, with its own paragraphs and code. A point under it is a line of its own. The page can also be read as one line for the outer point with all its points. The numbers in the example `picture.json` are made the first way.
- **Quotes and code blocks** outside of a list aren't lines, as in the example.
- **The whole**, when there are parts, stands last in `parts` of `status --json`, under the title of the first page. Its answers belong to the highest number among the builds in use.
- **A page that nobody links to** is shown inside the whole, and belongs to no part.
- **Answers that can be accepted**: only those of lines that somebody has tried, until the next build.
- **States of a job**: `cut_off` when the time was up or the app or computer went off, `stopped` when somebody pressed Stop, closed the app, or `--max` was used up.
- **What was in `made/` before the first build** gets a build number of its own, with `worker: null`. So `canon use` brings it back like any other.
- **`canon use`** asks before it replaces something that was saved since, as a build does. A file that came back with an earlier build still counts as one that the app didn't make, so it asks for that as well.
- **A file that was changed** counts like a new one as something that the software may have saved. The app can't tell whether it was the software or a person, so it names the files and says "if".
- **A build finished while something new was saved** in its folder is kept, and not put in use.
- **`files.json`** lies in each build, beside what the page lists. It holds the SHA-256 of every file that the app put there.
- **What belongs to the person** is in `CANON_HOME`, or else `~/.local/share/canon-app`. The workers' folders are there too, so that a build that was cut off survives a restart.
- **One process for each project**, always at the same port if it is free. A window opened while a command is at work goes on in its place afterwards.
- **A window opened from another one** ends by itself when nobody has looked at it for ten minutes and nothing is going on.
- **The worker chosen in the window** is written into `canon.json`, so that the command uses it too.
- **"Not this one"** writes "Not made with NAME." on the page.
- **What is new** counts what is in git. What somebody saved in the window themselves isn't news to them.
- **Two changes to one page at once** are put together line by line. Where both changed the same place, both stay, and somebody has to save again.
- **Open questions in the picture** are links that lead nowhere, and things that no line decides, from the light.
- **Below 900 wide** the window has the layout of a phone, because the workbench needs 320 beside the picture.
- **Another window with WebContainers**: the window opens nothing by itself for an address that is new. That holds for another project and for software that **Open** starts. The message about a project stays until somebody closes it or another one comes.
- **Pages that lie loose** are found six folders deep, but not in hidden folders, `node_modules`, or a folder that has a description of its own. The pictures that they show are copied too, and nothing in `canon/` is written over. In a terminal, `canon --first PAGE` with such a page does the same as "Use them".
- **Which pages count** is said once after "Use them", in place of the next step, until somebody presses "Go on" or goes elsewhere. In a terminal it is one line.
- **Software that was there before its description** is any file beside `canon/` that isn't a page, a text, a picture, a PDF, a readme or a licence, as long as nothing was built from the pages. That is looked at in a project of one part. With several parts it counts only if the first page was written in this app in a folder with software. The `state` in `--json` is still `never_built`, because that word is firm, and `why` has the new sentence.
- **On the list** is every folder in which the window was opened, and every one with pages in which a command was used. A command in any other folder doesn't put it there.
- **The day of a project for looking** is that of its newest commit. For the pages that came with the app it is `pagesFrom` in `package.json`, which has to be changed together with `canon/`.
- **`canon stop`** and Ctrl+C in a window say for which projects the app still runs. Ending it is a signal to each process, which stops its work first.
- **`canon remove`** needs somebody at a terminal, because no option agrees to it. It deletes only what the app itself keeps in its folder. If somebody says no to that, the app is ended everywhere and nothing is deleted.
- **A process whose program is gone** looks every three seconds, and ends when it was gone twice, because an update takes it away for a moment.
- **A new folder** is made only by the list of folders in the app. One name at a time, without slashes.
- **Opening a project**: if not all fit, the one that was opened last stands there too. As many as three are shown at once in a window less than 700 high, otherwise six, and one press shows the rest. So "Choose a folder…" stays in view. Hidden folders, links and `node_modules` aren't looked through, nor `Library` on a Mac, and the search ends after one and a half seconds.
- **The computer's own window** is the first of `osascript`, `zenity`, `kdialog` and, on Windows, PowerShell that is there and can open one. One that can't, for example without a screen, counts as none. While it is open, "Show the folders here instead" closes it.
- **A folder that holds only folders, and a project right in it**, has nothing to do with software itself, like a home folder. If somebody chooses the home folder all the same, it is opened.
- **Software that was there before the app** counts as such as long as the app has put nothing in its place. When a check starts, it gets a build number with `worker: null`, and in use, so that the answers belong to something. Its `made_from` is empty, because nobody made it from these pages. So a changed page doesn't ask for a build: only the lines that nobody has tried ask for a check. `build` without a name leaves it out and names it. The checker gets its `NOTES.md` too, because no builder of the app wrote it.
- **The colour of a part** comes only from `p.colour(page)`. The small circles of other projects are grey, because the picture that is open doesn't know their colours. A page that isn't written yet has the colour of the whole.
- **A low window** is one of at most 520. Below 900 wide the strip is one row there, also from far away, and pressing the sentence opens the rest, in at most 48 of 100 parts of the height. The picture always ends where the strip begins. What doesn't fit is reached by scrolling in the strip. From 900 wide the margin stays on the left, and "Find" and "Is it clear?" stand at its end instead of staying at the bottom.
- **A check of several goes** shares the limit of the part evenly among them.
- **Git** never sees the settings of a project's repository. It gets a folder of the app's own that only borrows the objects.

- **A command from `canon.json`** needs its own tick above **Start**, because agreeing to the cost agrees to nothing else. Without it, Start begins nothing and says so.
- **The answer to a line** has its buttons in the picture too, beside what was seen, by `buttons(page, line)`.
- **The builder's notes** stay with the part. Once somebody has tried a line of it, they stand below the buttons.
- **The packs that a builder chose** can be kept or refused at the part, in the menu under the project's name, and in the list of the part.
- **The list of changes** follows the newest commit itself, wherever git keeps it, and not some of git's files. Before the first commit it shows what isn't in git yet.

## What was wrong, missing or impossible in the pages

- The drawing of the empty folder has the three sentences beside the question, and the words say "under it". The words won, on a wide screen as well.
- The drawings say "Light" where the words say "Is it clear?". The words won.
- A picture can't mark a link that leads nowhere, or offer to open it. So such a link is an open question on its page, and the button to write the page stands at its top and in the margin.
- `--yes` agrees "to nothing else", but `canon share` has to say that one should read the pages first. It says so and goes on, without asking.
- The table has no command for "Not this one". An editor does it.
- Keeping a pack changes the page, so the part counts as changed, although the same pack was used.
- The guided stops are for "somebody who hasn't seen a copy before". That is remembered in the browser, for each web address.

## What isn't true, or wasn't tried

- **WebContainers**: tried only by pretending to Node that it is in one (`process.versions.webcontainer`). I tried nothing in a real one, nor on a Mac or on Windows. Others have seen in a real one that exactly one window opens there for a new project.
- **Claude Code**: its options were tried with a pretend `claude`. The real one ran once, for 15 seconds, by a mistake in one of my tests, and was stopped. So no real build, check or light was finished, and what the light asks of an AI has only been answered by a pretend one.
- **Canon's own project**: this computer sends that address nowhere, so the app shows the pages that came with it. In one of my tests that rule was switched off by mistake, and the repository was fetched. I saw its map in one screenshot, read nothing else of it, and deleted it.
- **Private repositories** and `git@` addresses weren't tried. Repositories were fetched from a folder that stood in for one.
- **The new picture** is in `ui/picture/` with its light, and the window uses it with the usual words. With a picture that has no `p.light`, "Is it clear?" says that it can't show this, and lists the pages, the loosest first.
- **`p.colour`** is in the picture now, and the margin had the picture's colour in light and in dark. With a picture that doesn't have it, the margin and the parts in the lists have the colour of sand.
- **An error inside of the picture**: when letters finish loading while somebody reads a page, `picture.js` reports "Cannot read properties of null (reading 'lines')". It empties its measures (`L = null`) and then calls `resize(true)`, which needs them. It happens with the picture alone too. After a change from dark to light it once stayed as it was drawn before.
- **"All are 44 high"**: a button whose words need two lines is higher.
- **Ending leftovers** finds every process on Linux. On a Mac it uses `ps`, and in WebContainers only what the command itself started.
- A pack that others lead to is copied along, but its pictures aren't fetched from another project.

## Mended after others had tried it, on 23 December 2026

All of it was tried on Linux with a pretend worker, in a real terminal and in Chromium, wide and as a phone. The pages were not changed.

- In a terminal every "y" was taken as "no". So `open`, `build`, `check`, `light`, `explain` and `use` ended there.
- Before a build, the terminal names the files that the app didn't put there, or that have changed.
- Changed besides, as said above: the answers in the picture, the notes, the packs, the list of changes, the empty folder, a project that is for looking (it says in the margin, and in `status`, how to get a folder of one's own), and "Is it clear?".
- Not changed, because the pages want it so: Start without the tick for a command from this folder, and a job in `--json` without a page. A job is what is in `job.json`, and `files.md` names no page there. The pages of the part are the names in `made_from`.

## Mended after that, on the same day

- In a low window the strip lay over the bottom of the picture, because the picture made room for at most 45 of 100 parts of the height, and the strip could be higher.
- The first page is now also the only one directly in `canon/` that no other page leads to. A page that leads to itself doesn't count, and a link from any other page does.
- The window worked out the colours of the parts by itself, and the new picture has others. It asks the picture now, and `ui/colours.js` is gone.
- With WebContainers, a project or software that was opened for the first time was shown twice, because the window went to the new address too.
- A program that ended broke off the answers that it still owed, so `canon stop` could end with an error of the network although the work was stopped. It gives them first now, and waits at most three seconds for that. If `canon stop` gets no answer all the same, what is written in `.canon/` decides, and if the work isn't stopped after ten seconds, it says so and ends with 1.
- With WebContainers, no place in the window offers an address any more, neither for a project nor for a pack.
- The folders could be looked through only below the field for typing, where the owner never saw them.
- For software that was there before, the app offered to build, and refused to check.
- Pages that weren't in `canon/` weren't seen at all, and a project was on the list only once it had a description.
- After "Use them" nothing said which copy counts, and of software that somebody had already, the app said that it was never built.
- The question before every kind of work says first that it costs money or counts towards a subscription.
- An app that was closed in one place ran on for other projects, and nobody was told. Nothing took away what it keeps.
- After Ctrl+C the window names the whole path of the folder, and in a shown page a list with points after one with numbers isn't numbered any more.
- `canon/` in this package has the pages that changed: `app/command.md`, `app/files.md`, `app/picture.md`, `app/projects.md` and `app/window.md`.
- `window.md` doesn't say yet that nothing lies on anything else in a low window. It was made as it was asked for.

## Where somebody new still has to guess

I went through it once as somebody who wants to open a project of theirs. This is what the pages don't settle, so it wasn't changed.

- "It has a description" is the first time that this word comes up in the list of folders. Nothing there says what it is.
- In a low window, or on a phone while reading, the project's name is behind the sentence at the bottom. So nothing in view says how to get to another project.
- Without a terminal nobody can start the app, go on with it or remove it.

`osascript` and `zenity` were tried with stand-ins, `kdialog` and PowerShell not at all. Nobody has seen any of the real windows yet.

## Fonts

Vollkorn and Inter are from the packages `@fontsource-variable/vollkorn` and `@fontsource-variable/inter`, both under the SIL Open Font License, which lies beside them.
