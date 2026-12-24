Start: node -e "import('./keeper.js').then(async m => { const k = await m.keeper({ place: '..' }); console.log(await k.ask('status')); await k.end() })"
Packs: node, storage, plain-words, reading-from-github

It is a module for the part Work, not a program of its own. The pages name Node, Storage, Plain words and Reading from GitHub. I chose none myself.

## What everything rests on

- The files are the truth. Every question looks at them again and keeps only what hasn't changed, so other programs may change them at any time.
- Several changes that belong together are written down as a plan in `.canon/tmp/` first, and then carried out. A start after a crash finishes the plan. One lock for each project keeps several programs apart.
- `made/` is a copy of `builds/N/made`. When a build is replaced, a folder in which something was saved goes back into its own build.
- Repositories are bare copies, read through `git cat-file`. A folder's own git settings can't start anything.

## Left open, and what I decided

- Without `parts`, the one part is called after the file of the first page (`shop`), because its title can change. The title and `*` are understood too.
- Packs in `canon/packs/` belong to no part, so their lines aren't among those of a part.
- A page named directly by `move ... to` an existing page goes into that page's folder. What lies in its own folder goes along. A rename counts as `fits`.
- `also_fits` is `{ page: [hash, ...] }`. `null` in it means that the page being gone fits.
- `before` is the earlier answer: `true`, `false` or `null`.
- Files that lay in `made/` when `k.begin` was called count as agreed to, because an agreement comes before the start. Later ones make `k.use` refuse with `replace`.
- What was in `made/` before the app was becomes a build too, so it can be had back.
- When nobody has sorted yet, each line that isn't true, or that nobody could tell, is a thing to decide with plain answers.
- Own words as an answer, without a change to a page, go to `said.json` as `waiting`.
- A new job begins as `running`. Say `k.job(n, { state: 'waiting' })` if it waits.
- A quote or code is in the text of its line just as it stands, with its signs. After a table it belongs to the paragraph before that, if there is one under the same heading. Such words can't be changed as a whole from the list to decide, because the table lies between. Answers to such lines from before this count no more, because their text is another one.
- A folder with loose pages and no software has the kind `empty`, and `project` lists them in `loose`. The pictures that they show are copied too. Loose pages are looked for five folders deep.
- `own` in `project` says that somebody's own software lies in the folder and the app has built nothing yet. The state is still `never_built`, but nobody is told so.
- For the whole, `before` is the last answer from before the newest build in use.
- What is known about the pages that came with the app lies in `.canon/` among them. In a copy of one's own of that, no build is in use, because what was built doesn't come with the app.
- A picture in `status` is `seen/FILE`, as Asking and doing says. In `decide` it is only the name, as in `decide.json`.
- `copy` puts the folder together beside its place and renames it. It is called like the repository, with a number if that is taken. With git it is a clone of what was fetched, with `origin` set to the address. Without git every file is fetched from GitHub, also those that the app never looks at, so it needs the internet, unless it is the project that came with the app. That one has no history, also where git is there. If the first page wouldn't be clear in the copy, it is written into its `canon.json`.
- Files in `made/` are watched as well, without `node_modules`. Where that takes long, all of them are looked at less often than every two seconds.
- What a builder or a checker gets of a finished part is what lies in `made/` today, also if somebody has put something newer there by hand. Only a build that a round names comes from its own folder.
- `near` is found again after ten seconds, and stops after 4000 folders. `folders` also has `leads`, and `projects` has `open`.
- Private files beside those of the page: `builds/N/about.json`, `made.json`, `decided.jsonl`, and `uses.json`, `packs.json`, `history/index.json`, `lock`, `tmp/`. Git gets none of them. `answers.json` also has `when`, and `said.json` has `settled`.
- Canon's own packs are noted in `canon.json` with Canon's address. They are compared with the shelf and not fetched.

## Missing or unclear in the pages

- Nobody is said to write `answer.md`. `k.job(number, { answer })` does, and `message` and `notes` work the same way.
- `message.md` is the Keeper's, but the form in which sorters and readers of the light answer is left to the app. So Work has to add it, and can give its own text as `k.begin({ message })`. `text` holds what somebody said.
- `use` has no field for agreeing to `replace`. It takes `agreed: ['replace']`, like the others. If the window or the command doesn't send that, a build that was held back can't be put in use from there.
- Work can't learn from the page which files are in the way before a build. `status` therefore names them in `files` of a part.
- Nothing says how Work gets a picture of a repository whose files aren't on the disk, or who makes `data/`. `k.file('seen/x.png')` and `k.data(part)` do. Work's maker can't know of them.
- `lines` in `status` is said to hold both `number` and `line`. Both are the number, and `text` is the text.
- `next.to` can't say "fetch", so that step is a sentence without a button.
- "Nothing else" in `.canon/` goes into git, so its `.gitignore` doesn't either. The app writes it again.
- `picture.json` still counts some "Made with" lines, and leaves quotes and code out of the lines. I follow the page.

## Not true, or not tried

- Not tried in WebContainers, on a Mac, or with the real api.github.com, which is closed here. The way without git was tried with a pretend GitHub. It gives only the newest version of a page, not older ones.
- A pack from another repository is looked at for something newer at most once an hour, when somebody asks for the packs.
- A password in an address is used while the project is open and never kept. The next time git has to be signed in.
- Parts whose folders lie inside each other are refused.
