# App

Canon on your own computer: read and write a description, have it built and checked, and see what isn't true yet.

- Installing it gives one command, `canon`. In a folder with a description, `canon` opens a **[window](app/window.md)** in the browser.
- The window shows the project in two ways: **[plainly](app/window/plain.md)**, as lists and text for every day, and as **[a picture](app/picture.md)** of the whole, for looking around.
- What waits for the owner is on **[one list](app/work/decide.md)**, with the changes already written. What somebody notices while they use the software, they **[say in their own words](app/work/say.md)**.
- Building, trying and building again can be ordered as **[a whole round](app/work/round.md)**, within one amount of money.
- Any page can be put on the **[workbench](app/workbench.md)** and held to the light: what would others make of these words, and is that what is really there?
- Everything the window can do, the **[command](app/command.md)** can do too, for people who like a terminal and for AIs. Only the pages themselves are changed with any editor there. Each shows at once what the other did.
- It can show **[more than one project](app/keeper/projects.md)**, also somebody else's, and what has changed in it.
- The description stays a folder of plain text files, which people can also change with anything else. The app keeps **[what it knows](app/keeper/files.md)** in files beside it. Deleting the folder `.canon/` loses the history, and with it the answers and the earlier builds. The description and what is in use stay as they are.
- **[Packs](app/keeper/packs.md)** that fit are found for a project, and shown, and stay up to date.
- The app doesn't write software or judge it. It hands that to a **[worker](app/work/workers.md)**, which is usually an AI. "Worker" is a word of these pages. People who use the app read "an AI", or the name of the one they chose.
- It follows [Process](process.md), and says to its workers what is in [What to say](process/messages.md).

## Its parts

It is cut into six [parts](process/large/parts.md), so that one of them can be made again, or made better, without touching the others.

| Part | What it does | Needs |
| --- | --- | --- |
| [Picture](app/picture.md) | Draws a project | nothing |
| [Workbench](app/workbench.md) | Shows what others make of the words | nothing |
| [Keeper](app/keeper.md) | Looks after the files | nothing |
| [Work](app/work.md) | Has things done, and is the service that the others talk to | Keeper |
| [Window](app/window.md) | What people see | Work, and shows Picture and Workbench |
| [Command](app/command.md) | What is typed, and the package with all six in it | all of them |

**[Asking and doing](app/service.md)** says how they meet. Whoever makes one that needs another gets the finished one, or makes a stand-in from that page.

## What it promises

All of this is firm.

- Nothing that costs money starts by itself. Before it starts, the app says what will be made, about the most it can cost, and what the same thing cost last time, and somebody agrees to that. A budget is such an agreement too.
- A build replaces what was there only when it is finished. What was there is kept, and getting it back is one step. So it is for a page: every version can be had back that was saved with the app, or that the app or git has seen. A build in which something was saved is never removed by the app.
- If there is anything in the folder for what was built that the app didn't put there, or that has changed since, it says what, and asks first.
- What the pages say, an AI does on this computer. So before the first build in a folder, the app says that one should have read them.
- It changes a page only when somebody presses for it or tells it to, and shows the old words and the new ones first. If the page has been changed elsewhere in the meantime, neither version is lost.
- It works without the internet and without an account, apart from whatever its worker needs, and from fetching projects and packs that somebody has named by their address. It sends nothing to anybody else.

- One app at a time does the work for a folder. A second window or command joins the first one, so nothing is built or paid for twice.
- A worker can't start workers by accident. In a worker's folder, and for any other folder from there, the app refuses whatever would start one, as [Workers](app/work/workers.md) says.

The same project opens, builds, checks and saves its work on Windows, macOS, Linux and in a browser with WebContainers. Where they differ, such as how programs are ended or how paths are written, the app says so and doesn't pretend. Until now it has been tried on Linux and in WebContainers, and a candidate on a Mac without an AI. Nobody has tried it on Windows. In a browser its window is part of another page, so it sends neither `Cross-Origin-Resource-Policy: same-origin` nor `X-Frame-Options` nor `frame-ancestors` there, which would leave it blank. A port of what was built is reached there at the window's own address with the other number between its two dashes. It needs Node 22 or later.

On a phone one sees a [copy to show](app/window/copy.md), or the app inside a browser there. The one on a computer can't be reached from a phone, and that is meant so.

Not in this version: describing software that exists already, writing tests, really building a page several times to hold it to the light, putting what was built where others can use it, more than one person at a time.

Made with [Node](packs/node.md), [Quiet tool](packs/quiet-tool.md), [Phone](packs/phone.md), [Plain words](packs/plain-words.md) and [Claude Code](packs/claude-code.md).
