# Work

The part of the app that has things done. It gives work to an AI, watches over it, and brings back what came of it. It is also the service that the window and the commands talk to.

- [Workers](work/workers.md) build, check, read and sort.
- [A whole round](work/round.md) is all of that until it is right, for one amount.
- What the owner has to [decide](work/decide.md) comes out of it, and what somebody [says in their own words](work/say.md) goes in.
- It writes nothing into a project itself. It has the [Keeper](keeper.md) do that.

## The app is one process for each project

- The first command that needs it starts it, and everybody after that joins it. So nothing is built or paid for twice.
- It runs in the background, and goes on when the window is closed or when the command that started it has ended. It ends by itself ten minutes after the last window was closed, the last work was finished, and the last thing that somebody opened was closed or has ended.
- With WebContainers it doesn't run in the background, because there nobody would find it again. Whoever builds this can't try it there, so somebody else has to. The command that started it stays, and ending that ends the app.
- If it is ended during work, it stops the workers on this computer first. When the computer goes off, the next start finds what was going on, ends whatever is left of it here, and says that it was cut off.
- It has the same address at every start. If something else is using it, it takes another one and says so.

## Safe

All of this is firm.

- Only this computer can reach it. It listens on `127.0.0.1` and refuses requests whose `Host` isn't `localhost` or `127.0.0.1`. With WebContainers, the address that the browser shows is allowed as well.
- Everything needs a secret word, because other websites in the same browser, and other people on the same computer, can send requests to it too.
  - The word is made once for each project, so that a window that is still open goes on working when the app is started again, and `canon stop --all` makes a new one. It stands behind the `#` in the address that is opened, so that it is sent to nobody, and in a file that only this person can read. This doesn't keep out a program that runs as the same person.
- What was built never runs on the app's own address, because it could press the app's buttons there. Each part has a port of its own, named in `PORT` in its environment. It stays the same at every start and with every build, because the browser keeps what a page has saved under its address.
  - If something else is using it, the app says so and takes no other one. If what was built is only a web page, the app serves it there.
  - An earlier build that is opened beside it has another port, and a copy of the data.

## How it is used

All of this is firm.

`node work/app.js PLACE [BRANCH]` is the app for one project. It finds its Keeper beside it, in `../keeper/`, writes its file in `running/`, and ends by itself as described above. If two are started at once, the second one sees that file and ends. A command, and `visit`, start it in the background, and wait until `find` finds it. If the one that is running is another version, as after an update, it is ended and the new one takes its place. While it has work going on, it stays until that is finished, and whoever asks for something is told so and what to do, and nothing is done halfway between the two.

`import { service, find } from './work.js'`

- `const s = await service({ keeper, place, home, shelf, window, port })` gives `s.ask`, `s.do` and `s.news` for everything in [Asking and doing](service.md). `keeper` is the Keeper's object for this project. With `window`, a list of folders, it also listens, and serves their files to a browser, the first one at `/` and each of the others at `/NAME/`. Then `s.address` is its address with the word. `s.end()` ends it.
- `node work/app.js` serves the folders `window/`, `picture/` and `workbench/` that lie beside it, and `example/` at `/example/` if the package has one. That folder is a [copy to show](window/copy.md) and holds only what is public, so it needs no secret word, and nothing there can ask or do anything. (S1, O1)
- `await find({ place, home })` gives the same three functions for a service that is running already, over the network, with `address`, or `null` if there is none.

Work can be done by a worker on this computer or, relayed by hand, by Harbour, as [Workers](work/workers.md) says. Either way the round, the checks, the line accounting and the conditions for putting a build in use are the same, also for a build that is fetched after the app was started again.
