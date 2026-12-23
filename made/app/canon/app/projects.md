# Projects

More than one description in the same window: one's own to work on, and any other to look at and follow.

- **The list.** The name of the project at the top opens the list of all that were opened before. Each says how it stands in a few words, and when it last changed. Every project is on it from the moment it is first opened, whether that was in the window or with a command, and those that are open now are marked. Taking one off the list deletes nothing. Canon itself is there from the start, from `https://github.com/JKershaw/canon-research`. Until it has been fetched once, the pages that came with the app are shown.
- **Open** has three ways, in this order, and typing is the last of them.
  1. **What is nearby.** Folders with a description that the app finds by itself, two levels down from where it was started and in the home folder, each a button with its name, its place and when it last changed. Then those opened before. One press opens one.
  2. **Choose a folder…** opens the computer's own window for that, with `osascript` on a Mac, `zenity` or `kdialog` on Linux and PowerShell on Windows. Where there is none, as in a browser or over a network, the same button shows the folders here instead: where one is as a path whose parts can be pressed, the folders in it, those with a description marked and first, one press to go into one, **New folder**, and **Open this one**, which stays in sight however long the list is. A folder that leads to one with a description says so.
  3. **Type it**: a path, or the address of a git repository, such as `https://github.com/NAME/PROJECT` or only `NAME/PROJECT`. If there is a folder of that name here, the folder is meant.
- **What was opened by its address is for looking.** Nothing in it can be changed, built or checked, and nothing of its own is started. The first sentence says what this is, where it is from and of which day, and that it is for looking. That nobody knows here what was built comes later, if at all. It says so, and how to get a folder of one's own to work in. The newest is fetched every time it is opened, also by a command, then every five minutes while it is in view, and with a button. It shows the branch that the repository shows first, and others can be chosen.
- If a project of somebody else's has no `.canon/`, the app says that it isn't known what was built and what is true. It doesn't say "never built".
- Several projects can be open at once, each with an address of its own in the browser. Stopping or closing one leaves the others alone. With WebContainers, whatever shows the window gives every new address a window of its own. There the window in which somebody chose the project stays as it is, and says that the project opens in another one. If the project is open already, it goes there itself.

## What has changed

For following a project, and for coming back to one's own after a week. It comes from the history that git keeps. Without git there is none, and the app says that.

- **Changes** lists them, the newest first: when, what somebody wrote about it, and which pages. Opening one shows the lines that came, went or are different, with the words that changed. It is about the description. Of what was built, it says only that it changed. What isn't in git yet is at the top.
- **Since last time.** Pages and lines that are new are marked in the picture. The app says how many there are and goes from one to the next. Only **Seen** takes the marks away. When a project is opened for the first time, nothing is new.
- **Explain** has a worker read the pages and the latest changes, and say in at most ten sentences what this is, what has been going on, and which page to read first. It costs money, so it asks like a build does. For a project that is for looking, the worker is Claude Code or the person's own command, and never one that the project names. What it said is kept, and shown with its date.

## A copy to show

`canon share FOLDER` writes the project into a folder of plain files, for looking at in a browser. All of this is firm.

- Any web host can serve it, however simple and at whatever address, without a program running there. It is the same window, with the picture, the pages, the answers, what is in the [light](workbench.md) with its pictures, the changes, the notes, the cost and the last explanation.
- What can't be done there isn't shown. One line, on every page of the copy, says that this is a copy to look at, from which day, and where to get Canon.
- For somebody who hasn't seen a copy before, the next step is **Show me how it works**: three stops in the picture, with a sentence at each. They are a line that somebody wrote, what was seen when somebody else tried it, and a loose page on the workbench, or, if nothing has been held to the light, something that a page leaves open. It never starts by itself, and ends when somebody goes elsewhere.
- Everything about the project is in the file `project.json` in that folder. Running the command again renews it.
- It leaves out the workers' commands, the messages to them, the paths on this computer, and who made a change. Of what somebody wrote about a change it takes only the first line. Those lines, the pages and the notes stay word for word, so the app says before it writes that one should have read them.
- It replaces only what it wrote there itself.

## Safe

All of this is firm.

- Repositories are fetched with the `git` on this computer, which is signed in as the person is. So private ones work. The app never asks for a password or a token, and `git` can't ask either. If it can't get a repository, the app says what `git` said and what to do, and doesn't try again until somebody presses. No password that is in an address is shown or kept.
- Only `https://` and `git@` addresses are taken. A page or another website can't make the app fetch anything.
- Nothing from a repository is run or can start anything. Its files aren't put on the disk as files, links that lead out of it aren't followed, and other repositories inside it are left alone. In a folder that came from somebody else, `git` is used so that the settings there can't start programs either.
- In a browser with WebContainers there is no such `git`. There the app takes folders only, and says why.
