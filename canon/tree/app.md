# App

Canon on your own computer: read and write a description, have it built and checked, and see what isn't true yet.

- Installing it gives one command, `canon`. In a folder with a description, `canon` opens a **[window](app/window.md)** in the browser.
- The window opens on **[the picture](app/picture.md)** of the whole project. That is a part of its own, finished before the app is built. The app's package holds it unchanged, in `ui/picture/`, so that a newer one can be put in its place without building the app again.
- What waits for the owner is on **[one list](app/decide.md)**, with the changes already written. What somebody notices while they use the software, they **[say in their own words](app/say.md)**.
- Building, trying and building again can be ordered as **[a whole round](app/round.md)**, within one amount of money.
- Any page can be put on the **[workbench](app/workbench.md)** and held to the light: what would others make of these words, and is that what is really there? That is a part of its own too, in `ui/workbench/`.
- Everything the window can do, the **[command](app/command.md)** can do too, for people who like a terminal and for AIs. Only the pages themselves are changed with any editor there. Both do it the same way, and each shows at once what the other did.
- It can show **[more than one project](app/projects.md)**, also somebody else's, and what has changed in it.
- The description stays a folder of plain text files, which people can also change with anything else. The app keeps **[what it knows](app/files.md)** in files beside it. Deleting the folder `.canon/` loses the history, and with it the answers and the earlier builds. The description and what is in use stay as they are.
- **[Packs](app/packs.md)** that fit are found for a project, and shown, and stay up to date.
- The app doesn't write software or judge it. It hands that to a **[worker](app/workers.md)**, which is usually an AI. "Worker" is a word of these pages. People who use the app read "an AI", or the name of the one they chose.
- It follows [Process](process.md), and says to its workers what is in [What to say](process/messages.md).

## What it promises

All of this is firm.

- Nothing that costs money starts by itself. Before it starts, the app says what will be made, about the most it can cost, and what the same thing cost last time, and somebody agrees to that.
- A build replaces what was there only when it is finished. What was there is kept, and getting it back is one step. So it is for a page: every version that was saved can be had back. A build in which something was saved is never removed by the app.
- If there is anything in that folder that the app didn't put there, or that has changed since, it says what, and asks first.
- What the pages say, an AI does on this computer. So before the first build in a folder, the app says that one should have read them.
- It changes a page only when somebody presses for it or tells it to, and shows the old words and the new ones first. If the page has been changed elsewhere in the meantime, neither version is lost.
- It works without the internet and without an account, apart from whatever its worker needs, and from fetching projects and packs that somebody has named by their address. It sends nothing to anybody else.

- One app at a time does the work for a folder. A second window or command joins the first one, so nothing is built or paid for twice.
- A worker can't start workers. In a worker's folder, and for any other folder from there, the app refuses whatever would start one.

It is made for Linux and Mac, and for a browser with WebContainers. Until now it has been tried on Linux and in WebContainers, and nobody has tried it on a Mac or on Windows. In a browser its window is part of another page, so it doesn't send `Cross-Origin-Resource-Policy: same-origin`, which would leave it blank there. The package is called `canon-app`, and needs Node 22 or later. Its licence is MIT, and the package has the text of it.

Not in this version: describing software that exists already, writing tests, really building a page several times to hold it to the light, putting what was built where others can use it, more than one person at a time.

Made with [Node](packs/node.md), [Quiet tool](packs/quiet-tool.md), [Phone](packs/phone.md), [Plain words](packs/plain-words.md) and [Claude Code](packs/claude-code.md).
