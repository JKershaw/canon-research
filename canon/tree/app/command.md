# Command

The same app in a terminal. All of this is firm, except for the wording.

| Command | What it does |
| --- | --- |
| `canon` | Starts the app for this folder if it isn't running, opens its window, prints the address and ends. Before the address it says that the window opens by itself, and that otherwise this address goes into a browser. If one is open already, another one opens in front with the same project, because not every browser lets a program bring an open tab forward. Both show the same, and either can be closed. Under the address it says: "If you are an AI, or want to stay in the terminal: `canon guide`". Without a terminal it opens no browser |
| `canon help` | These commands. So do `--help`, and a mistake. `canon --version` prints the number of this version |
| `canon new "SENTENCE"` | Makes a description out of one sentence. It starts no worker. `--pages` takes over the pages that lie loose in this folder instead |
| `canon round [PART...]` | Has [a whole round](work/round.md) done. `--max DOLLARS` is what all of it may cost. `--everything` builds what needs no building as well, and `--builders NUMBER` has each part made by so many |
| `canon read` | Has somebody only read the pages, and list what contradicts itself, what would have to be guessed and what can't work |
| `canon decide [NUMBER ANSWER]` | What is [the owner's to decide](work/decide.md), or an answer to one of these. With `--all` also what was decided for the owner beyond the first three, and with `--old` also those that are settled. Without `--all` it says how many more were decided for the owner and that `--all` shows them, and so does the list of what is to decide that `check`, `read` and `say` print. What still has answers to choose and didn't fit isn't counted there: a sentence of its own says how many more wait for the owner, and `--all` shows them too. `--again` has the list made once more from what the last check found, for example when that failed |
| `canon say "TEXT"` | Takes what somebody has noticed, [in their own words](work/say.md). `--picture FILE` adds a picture |
| `canon status` | The next step, the parts, how each stands, what isn't true, what is being done now, with the dispatch that each Harbour job is linked to, and the cost. Lines that a check would try again, because a neighbour is another one now, are counted as such and not as true |
| `canon review` | [What works, what fails, what nobody tried and what waits](command/review.md), on one screen, from one snapshot. `--json` gives the snapshot to an AI, and `--page FILE` writes it as one page to look at |
| `canon compare [FROM] [TO]` | [Two versions side by side](command/review.md#comparing): the agreed description, the proposed one, a revision or a saved snapshot, without replacing either. `--json` and `--page FILE` as for `review` |
| `canon build [PART...]` | Builds these parts. One of which only a few lines have changed is [changed](keeper/files.md#what-needs-building-and-checking), `--new` makes it from nothing, and `--change` has one changed that would be made from nothing. It says beforehand which of the two it does, and why. Without a name, those that need it. `--model NAME` chooses the model and `--worker COMMAND` another worker, for this and for everything else that has work done. Before it asks, it says for each builder what goes out to it, as [Workers](work/workers.md) says, and what is missing. `--inputs` prints that file by file, every file that the builder gets, also `canon/canon.json`, `lines.json`, `shelf/packs.md` and what comes with the pages and the packs, and starts nothing |
| `canon check [PART...]` | Has the lines of these parts tried that have no answer yet. `--again` tries all of them, and `--lines 12,15` only these, by somebody new. `--missed` has somebody [look for what the last one missed](work/workers.md). Without a name, those that need it. `--inputs` prints what goes out to each checker, file by file, also `canon/canon.json` and what comes with the pages, and starts nothing |
| `canon light [PAGE...]` | Asks others what they would make of these pages, for the [workbench](workbench.md), and prints what is loose and what doesn't match. Without a name, those that nobody has looked at yet or that have changed since. `--show` only prints what is known |
| `canon notes [PART]` | What the builder wrote down |
| `canon open [PART]` | Starts what was made, and prints its address if it has one |
| `canon close [PART]` | Ends it again |
| `canon use PART [NUMBER]` | Puts an earlier build in its place: the one before, or the one with this number, also one that was cut off. `--pages` puts back the pages that it was made from as well. `--round NUMBER` does it for all builds of a round together, and with `--before` for everything that was in use before it |
| `canon back PAGE [WHEN]` | The versions of a page that were saved, or puts back the last one of a day, or the one of a day and time |
| `canon find WORDS` | The lines that have these words |
| `canon pages` | The tree of all pages, each with how it stands |
| `canon accept PART LINE "WHY"` | Accepts a line as it is. `LINE` is the number that `status` and `check` show. It prints the line that it accepted |
| `canon answer PART LINE yes\|no\|mend ["WHAT WAS SEEN"]` | One's own answer to a line: it is so, it isn't, or it isn't and the software is wrong |
| `canon pack [NAME]` | Shows a [pack](keeper/packs.md): what it says, what it leads to and what uses it. Without a name, lists all of them. `--keep PART` puts it on that part's page and a copy into `canon/packs/`. `--without PART` says on that page that it isn't wanted. `--from ADDRESS` gets it from another project. `--update` takes over what has changed where it came from |
| `canon wait [NUMBER]` | Waits for the work that is going on, or for the job with this number, and says how it ended. For a Harbour job it says which dispatch it is linked to, as soon as it is, and whether Stop was confirmed. With `--minutes` it waits no longer than that, and gives 3 if it isn't finished |
| `canon stop [NUMBER]` | Stops the work that is going on, or with a number only that job, in the same way as Stop in the window, also for Harbour. A job that isn't going on is named, with how it ended. `--all` ends the app for this project as well, and `--everywhere` for every project. When the app is ended for one and still runs for others, it says for which. For work somewhere else, such as Harbour, it says that Stop was asked for and not that it stopped, until that has been confirmed |
| `canon link [NUMBER]` | Which Harbour dispatch each job that is going on is linked to, or this job. `--refuse` refuses this job's link, as [Workers](work/workers.md) says, while nothing that came back has been taken in |
| `canon relay` | The owner's relay to Harbour, as [Workers](work/workers.md#the-owners-relay) says. It does one pass and ends. `--pending` lists what is waiting, and `--report` how each job went. It needs no project and is the same in every folder |
| `canon remove` | Takes the app off this computer. It ends it for every project, says what it has kept for itself, where, and how much room that takes, and deletes it once somebody has agreed. It names the projects that have a `.canon/` in their folder, and deletes those only if somebody says so for each. Descriptions and what was built stay. Last it prints the command that takes away the program itself. `--yes` agrees to deleting what the app has kept for itself, and never to a `.canon/` |
| `canon budget [DOLLARS]` | What may still be spent on this project. From then on, everything that is started counts, and what doesn't fit any more is refused |
| `canon adopt [PART...]` | Says that what is there already was built from the pages as they are now, so that it can be checked, changed and compared. If the files are the same as those that were tried last, the answers of then still count for all lines that haven't changed. If the parts aren't known yet, it suggests them from the pages and folders, and asks |
| `canon copy [NAME]` | [Makes my own copy](keeper/projects.md) of a project that is only for looking, and prints where it is |
| `canon projects` | The list of [projects](keeper/projects.md), and how each stands. `--forget NAME` takes one off |
| `canon changes [PART]` | What has changed in the description, the newest first. `--since DAY` goes back to a day, and `--seen` takes the marks away |
| `canon explain` | Has a worker explain what this is and what has been going on |
| `canon share FOLDER` | Writes a [copy to show](window/copy.md). `--compare FROM` chooses what its comparison starts from, such as the revision of the release before |
| `canon settings [NAME VALUE]` | What this person has chosen: the workers, and messages from the computer |
| `canon guide [PAGE]` | Prints how to work with Canon, for an AI that has never heard of it. With a page, such as `process/large`, prints that page of Canon |

- A folder is what the command is run in. `--in FOLDER` names another, or the address of a repository to look at, with `--branch NAME` for another branch than the usual one.
- Every command does what it does through [Asking and doing](service.md): with the app if it is running for this project, and otherwise by itself, or by starting the app if there is work to be done. A command that waits for work tells what really came of it.
- If it isn't clear which page is about the whole, `canon` opens the window all the same, where it can be chosen. It and every other command that needs to know it name the pages to choose from, and the others end there. `stop` and `budget` don't need it, and work all the same. `--first PAGE` chooses one and writes it down.
- Whatever has work done says what it will do and the most it can cost, and asks. This is so for `round`, `read`, `build`, `check`, `say`, `light` and `explain`, and for `decide --again`.
  - `--yes` agrees to the cost beforehand, and to nothing else.
  - `--trust` agrees to run a command from this folder, which is the one in `canon.json` or, for `open`, the one that the builder named.
  - `--replace` agrees to replacing files that the app didn't put there. In a terminal, only what is typed after the question stands there is an answer to it.
  - Without a terminal, also with `echo y |` in front, whatever wasn't agreed to beforehand is refused, and it says which of these is missing, and the most it can cost.
  - A person decides about money, so the guide tells an AI to ask for one amount, set it with `budget`, and work within it.
  - A budget is an agreement: what fits into it needs no `--yes`.
  - Without a terminal it can only be made smaller than what is left of it, and a new or larger one needs `--yes`, because otherwise an AI could renew its own.
- `--max DOLLARS` is the most that everything started by this command may cost together.
  - If the limits of all pieces of work come to more than that, it is divided among them, so that as many as possible are done. Each gets what the same work cost last time and a quarter more.
  - One that was never done gets a share by the number of its lines. If there is more, all of them get more, up to their limits.
  - What one doesn't use goes to those that come after it.
  - A piece is left out only if it would get less than ten cents for each line to build or five to check, and then it says which, and how much would be enough for all.
  - If a worker doesn't tell its cost, the whole limit counts. `--minutes` is for each part.
- `--json` prints one JSON object and nothing else, also for `canon` by itself, which gives `status`. It is the answer that has the command's name in [Asking and doing](service.md). For `notes` that is `job`. Whatever has work done gives `{ jobs: [job] }` when it is finished, `round` also `round`, `read`, `say` and `check` also `decide`, as that is then, and `light` also `pages: [{ page, by, loose, red }]` and `things`. A mistake is `{ error }`, as it is there.
- Whatever has work done stays until that is finished and says how it goes. Ctrl+C asks whether to stop the work or leave it going. If the command is ended in any other way, the work goes on. With `--no-wait` it starts the work, prints its number and ends.
- The exit code is 0 when it was done, 1 when it wasn't, and 2 when the command wasn't understood. `check` gives 1 when something isn't true. `status` gives 0. `wait` gives 3 when the time was up first.
- A message about something that went wrong says what to do next.

What `guide` prints is short enough to be read at once: what Canon is, the steps of [Process](../process.md), these commands, and that faults go onto the pages and not into the code. It also says that a person decides about money and about what nobody could tell.

## The package

This part also makes the package that people install. `node pack.js FOLDER` puts it together from the parts that lie beside this one, and stops if one is missing. It is run whenever a part has changed. All of this is firm.

- `package.json` has the name `canon-app`, the licence MIT of "The Canon authors" from 2026, no dependencies, and the command `canon`, which is this part.
- The folders `keeper/`, `work/`, `window/`, `picture/` and `workbench/` are the other parts, copied in unchanged. No part holds a copy of another before that. `canon/` holds Canon's own pages with the shelf of packs, and what is known about them from `.canon/`, as far as a git repository gets it.
- `node pack.js FOLDER EXAMPLE` also puts the [copy to show](window/copy.md) in the folder `EXAMPLE` into the package as `example/`, unchanged. Canon's own package is made with `docs/demo`, Canon on itself, so that whoever installs it can look at a dated example that needs no network. Without `EXAMPLE` there is no `example/`, and nothing else changes. (S1, O5)
- With WebContainers, `canon` stays until it is ended, as [Work](work.md) says. If there is a `PORT` in the environment, it listens there. It opens its window there as everywhere, by handing the whole address to `xdg-open`, also when it wasn't started from a terminal. Whoever shows the window there sees that something listens on a port, but learns the secret word only in this way, and without it the window isn't let in.
