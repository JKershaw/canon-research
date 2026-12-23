# Keeper

The part of the app that looks after the files. It knows what lies in a project, and changes it. It starts no AI, has no window, and asks nobody anything.

- [What it knows](keeper/files.md) says what lies where, and in what form.
- [Projects](keeper/projects.md) are one's own folders, and any others to look at.
- [Packs](keeper/packs.md) are found, copied and kept up to date.
- Only the Keeper writes into `.canon/`, into the pages, and into the folder for what was built.
- Whatever it writes appears complete or not at all, also when the computer goes off in the middle.
- It notices when somebody changes a file with another program, and says so to whoever listens.

## How it is used

All of this is firm.

`import { keeper } from './keeper.js'`

`const k = await keeper({ place, branch, home, shelf })`

- `place` is a folder or an address, and `branch` can be left out. `home` is where the things for each person are, and `shelf` the folder with Canon's own pages, whose `packs/` is the shelf that comes with the app.
- `k.ask`, `k.do` and `k.news` are as in [Asking and doing](service.md), for everything there that is the Keeper's.
- `k.end()` stops watching the files.

Only [Work](work.md) uses these:

- `k.begin({ kind, part, pages, lines, worker, model, dollars, minutes, round })` gives a new number, makes its folder with `job.json`, `message.md` and `pages/`, and answers `{ number, folder }`. `k.job(number, changes)` changes what is in `job.json`.
- `k.folder(number, { builds })` puts together the folder that a worker gets, as [Workers](work/workers.md) says, and answers its path. `builds` are numbers that stand in for what is in use, as in a round. `k.whole(builds)` gives a new folder with everything that was built and these in place, for the project's tests.
- `k.keep(number, folder)` takes over what a builder left in that folder. `k.use([numbers])` puts these builds in use, all of them together.
- `k.tried(number, answers)` writes down what a checker found, `k.lit(round)` a round of the [light](workbench.md), `k.sorted({ decide, other })` what is to be decided, and the lines at which something else was seen than before, `k.said(list)` what somebody said, `k.round(round)` how a round stands, and `k.places(changes)` the ports.
- `k.agreed(what)` says whether somebody has agreed to running this command here before, and `k.agree(what)` remembers it.
