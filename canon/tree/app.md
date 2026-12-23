# App

Canon on your own computer: read and write a description, have it built and checked, and see what isn't true yet.

- Installing it gives one command, `canon`. In a folder with a description, `canon` opens a **[window](app/window.md)** in the browser.
- Everything the window can do, the **[command](app/command.md)** can do too, for people who like a terminal and for AIs. Both do it the same way, and each shows at once what the other did.
- The description stays a folder of plain text files, which people can also change with anything else. The app keeps **[what it knows](app/files.md)** in files beside it. Deleting the folder `.canon/` loses the history, and with it the answers and the earlier builds. The description and what is in use stay as they are.
- The app doesn't write software or judge it. It hands that to a **[worker](app/workers.md)**, which is usually an AI.
- It follows [Process](process.md), and says to its workers what is in [What to say](process/messages.md).

## What it promises

All of this is firm.

- Nothing that costs money starts by itself. Before it starts, the app says what will be made, about the most it can cost, and what the same thing cost last time, and somebody agrees to that.
- A build replaces what was there only when it is finished. What was there is kept with everything in it, also what the software itself has saved there since. Getting it back is one step.
- If there is anything in that folder that the app didn't put there, or that has changed since, it says what, and asks first.
- It changes a page only when somebody presses for it or tells it to. If the page has been changed elsewhere in the meantime, neither version is lost.
- It works without the internet and without an account, apart from whatever its worker needs. It sends nothing to anybody else.

- One app at a time does the work for a folder. A second window or command joins the first one, so nothing is built or paid for twice.
- A worker can't start workers. In a worker's folder, the app refuses to build or check.

It works on Linux and Mac, and inside a browser with WebContainers. Nobody has tried it on Windows. In a browser its window is part of another page, so it doesn't send `Cross-Origin-Resource-Policy: same-origin`, which would leave it blank there. The package is called `canon-app`, and needs Node 22 or later. It names no licence until its owner has chosen one.

Not in the first version: describing software that exists already, writing and running tests, several builds of the same page side by side, renaming and deleting pages, more than one person at a time.

Made with [Node](packs/node.md), [Plain words](packs/plain-words.md) and [Claude Code](packs/claude-code.md).
