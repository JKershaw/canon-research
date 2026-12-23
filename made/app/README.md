# canon-app

Canon on your own computer: read and write the description of a piece of software, have an AI build it, have another one try every line, and see what isn't true yet.

```
npm install -g canon-app.tgz
mkdir lemons && cd lemons
canon
```

It opens a window in your browser and asks what you would like to make. Your answer becomes the first page, in `canon/`. The next thing to press is Build.

- It needs Node 22 or later, and [Claude Code](https://code.claude.com) or any other command that reads a message and works in the folder that it is started in.
- Building costs money, or counts towards your Claude subscription. The app says before it starts what it can cost at most, and somebody has to agree.
- An AI does on this computer what the pages say. So read them before you build something from somebody else's pages.
- Everything the window can do, `canon` can do in a terminal too. `canon --help` lists the commands, and `canon guide` explains them to an AI.
- It has been tried on Linux. Nobody has tried it on a Mac or on Windows yet.

Its licence is MIT. The picture and the workbench are parts of their own, in `ui/picture/` and `ui/workbench/`. The fonts are Vollkorn and Inter, under the SIL Open Font License.
