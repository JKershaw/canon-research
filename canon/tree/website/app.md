# The app on the website

Shows what the [Canon app](../app.md) looks like, and says how to get it.

- **Demo** opens the folder `demo/` next to this page. That is the app itself, as [a copy to show](../app/window/copy.md), with Canon's own description open in it as it was on the day the website was published.
- The command that installs the app and the one that starts it can each be copied with one press. The one that removes it is only there to read.

## Wording

Heading: The Canon app

> The app opens a description in your browser. You read and change it there, have an AI build it and somebody else check it, and see which lines are true. It runs on your own computer, and the work is done by Claude Code.
>
> In the demo you can look at Canon's own description in the app. You can't change or build anything there.

Button: Demo

> To install it, you need [Node](https://nodejs.org) 22 or later and [Claude Code](https://code.claude.com). Type this in a terminal:

```
npm install -g https://www.jkershaw.com/canon-research/canon-app.tgz
```

> Then type `canon`. In your home folder it asks which project to open. In an empty folder it asks what you would like to make. To take it off your computer again, type `canon remove`.
>
> Building costs money, or counts towards your Claude subscription. The app says what it will cost at most, and asks before it starts. It has been tried on Linux. Nobody has tried it on a Mac or on Windows yet.
