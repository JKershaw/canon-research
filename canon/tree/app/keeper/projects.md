# Projects

More than one description in the same window: one's own to work on, and any other to look at and follow.

- **The list.** The name of the project at the top opens the list of all that were opened before. Each says how it stands in a few words, and when it last changed.
  - Every project is on it from the moment it is first opened, whether that was in the window or with a command, and those that are open now are marked.
  - Taking one off the list deletes nothing. Canon itself is there from the start, from `https://github.com/JKershaw/canon-research`, and is fetched when somebody opens it. Until it has been fetched once, the pages that came with the app are shown.
  - With them comes what others found when they tried this app line by line, because a newcomer wants to see lines that are true and some that aren't yet.
- **Open** has three ways, in this order, and typing is the last of them.
  1. **What is nearby.** Folders with a description that the app finds by itself, two levels down from where it was started and in the home folder, each a button with its name, its place and when it last changed. Then those opened before. One press opens one.
  2. **Choose a folder…** opens the computer's own window for that, with `osascript` on a Mac, `zenity` or `kdialog` on Linux and PowerShell on Windows. Where there is none, as in a browser or over a network, the same button shows the folders here instead: where one is as a path whose parts can be pressed, the folders in it, those with a description marked and first, one press to go into one, **New folder**, and **Open this one**, which stays in sight however long the list is. A folder that leads to one with a description says so.
  3. **Type it**: a path, or the address of a git repository, such as `https://github.com/NAME/PROJECT` or only `NAME/PROJECT`. If there is a folder of that name here, the folder is meant.
- **What was opened by its address is for looking.** Nothing in it can be changed, built or checked, and nothing of its own is started.
  - The first sentence says what this is, where it is from and of which day, and that it is for looking. That nobody knows here what was built comes later, if at all. It says so, and offers **Make my own copy**. That puts everything as it is now into a new folder in the home folder, and opens it there for reading and writing. It works without git.
  - If git is there, the copy keeps the history and knows where it came from.
  - The newest is fetched every time it is opened, also by a command, then every five minutes while it is in view, and with a button. When that has failed, the five minutes stop, and it is fetched again only when somebody presses the button. It shows the branch that the repository shows first, and others can be chosen.
- If a project of somebody else's has no `.canon/`, the app says that it isn't known what was built and what is true. It doesn't say "never built".
- Several projects can be open at once, each with an address of its own in the browser. Stopping or closing one leaves the others alone. With WebContainers, whatever shows the window gives every new address a window of its own. There the window in which somebody chose the project stays as it is, and says that the project opens in another one. If the project is open already, it goes there itself.

## What has changed

For following a project, and for coming back to one's own after a week. It comes from the history that git keeps, or, without git, from what the app has saved itself.

- **Changes** lists them, the newest first: when, what somebody wrote about it, and which pages. Opening one shows the lines that came, went or are different, with the words that changed. It is about the description. Of what was built, it says only that it changed. What isn't in git yet is at the top.
- **Since last time.** Pages and lines that are new are marked in the picture. The app says how many there are and goes from one to the next. Only **Seen** takes the marks away. When a project is opened for the first time, nothing is new. What somebody has changed themselves isn't new to them, whether they did it in the app or it has their name in git.
- **Explain** has a worker read the pages, the answers and the latest changes, and say in at most ten sentences what this is, what has been going on, and which page to read first. It costs money, so it asks like a build does.
  - For a project that is for looking, the worker is Claude Code, which may only read and search there, or the person's own command, and never one that the project names.
  - With a command of their own, the app says first that somebody else's words go to it, and that they could ask it to do something.
  - What it said is kept, and shown with its date.

## Safe

All of this is firm.

- Repositories are fetched with the `git` on this computer, which is signed in as the person is. So private ones work. The app never asks for a password or a token, and `git` can't ask either. If it can't get a repository, the app says what `git` said and what to do, and doesn't try again until somebody presses or an hour has gone by. No password that is in an address is shown or kept.
- Only `https://` and `git@` addresses are taken. A page or another website can't make the app fetch anything.
- Nothing from a repository is run or can start anything. Its files aren't put on the disk as files, links that lead out of it aren't followed, and other repositories inside it are left alone. In a folder that came from somebody else, `git` is used so that the settings there can't start programs either.
- Where there is no `git`, or one that can't do this, as in a browser with WebContainers, projects on GitHub are fetched as the pack [Reading from GitHub](../../packs/reading-from-github.md) says, with their last ten changes, and more when somebody asks for them.
  - What was fetched for a change is kept, because it never changes, and after that the app only asks whether there is a newer one.
  - When GitHub has had enough for this hour, it shows what it has and says when it goes on. For projects from elsewhere it says that a folder works.
