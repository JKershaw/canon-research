# Keeper

The part of the app that looks after the files. It knows what lies in a project, and changes it. It starts no AI, has no window, and asks nobody anything.

- [What it knows](keeper/files.md) says what lies where, and in what form.
- [Projects](keeper/projects.md) are one's own folders, and any others to look at.
- [Packs](keeper/packs.md) are found, copied and kept up to date.
- [Review](keeper/review.md) is how a project stands, as one snapshot for everybody, with why each answer counts, and how two versions of it compare.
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
- `k.goes({ kind, part, from, builds })` says what `k.folder` would put together now for a `build` or `check` of this part, and makes nothing. `from` is the build that is changed, if one is. It answers `{ pages, packs, folders, lines, missing, also }`. `pages` and `packs` are names. `also` are the paths of every other file that goes out, as the worker finds them: `canon/canon.json` if there is one, the pictures, fonts and other files that lie among the pages, and for a build `lines.json`, `shelf/packs.md` and the files that come with each pack in `shelf/NAME/`. `folders` are `{ at, from, files, left, notes, tests }`: `made/` and each copy in `parts/NAME/` for a build, and `made/NAME/` for each part in a check. `from` is `null` for an empty one, the number of a build, or `"here"` for what lies in the project. `files` are the paths that go along, `left` those that are left out, and `notes` and `tests` those of `files` that are a builder's notes or decisions, or tests. `lines` is how many lines go along. `missing` is `{ page, to }` for a link to a page or pack that isn't there, and `{ part }` for a neighbour that isn't built.
- `k.keep(number, folder)` takes over what a builder left in that folder. `k.use([numbers])` puts these builds in use, all of them together.
- `k.tried(number, answers)` writes down what a checker found, `k.lit(round)` a round of the [light](workbench.md), `k.sorted({ decide, other, mend })` what is to be decided, the lines at which something else was seen than before, and those that the sorter says only the software is wrong about, as `{ part, page, line, number }`, which are then marked `mend`, `k.said(list)` what somebody said, `k.round(round)` how a round stands, and `k.places(changes)` the ports.
- `k.agreed(what)` says whether somebody has agreed to running this command here before, and `k.agree(what)` remembers it.
