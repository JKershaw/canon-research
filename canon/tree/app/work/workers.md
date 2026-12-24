# Workers

Who builds and who checks. The app knows only this page about them, so that another kind can be added without changing anything else.

- Work goes out as a folder and a message, and comes back as the same folder and an answer. A worker never sees the project itself. The folder is a new one somewhere else on the computer, and it is told not to look outside it. The app doesn't promise that it can't. [Large software](../../process/large.md) says what is better.
- To build, the folder holds all the pages and packs in `canon/`, the whole shelf of [packs](../keeper/packs.md) in `shelf/`, with one list of them all in `shelf/packs.md`, an empty folder `made/` for the part, a copy of each finished part that its pages lead to in `parts/NAME/`, any finished code that comes with a pack, and `lines.json` with the lines of the part, `[{ number, page, line, seen, open }]`, the last two empty.
  - When the builder says that it is finished, the app looks whether every line has something in one of them, and whether what was made starts. If not, the builder goes on in the same folder, twice at most, with what is left of its limits. If what was made still doesn't start then, it is kept but not put in use. What was in use before stays, and the app says so and offers the new one.
  - With Claude Code that is the same one, and otherwise the command is started again.
  - What a builder says it saw is kept with the build, but it isn't an answer.
- To check, it holds the pages in `canon/`, a copy of everything that is in use in `made/`, or, in a round, of what the round would put in its place, without the builders' notes, and an empty folder `tries/` for whatever the checker makes. Its message ends with the lines to try, each starting with its number and a full stop, as `12. The text`.
  - The checker is asked to write each answer down as soon as it has it, as one line of the file `tries/answers.jsonl`: `{ "line": 12, "answer": true, "saw": "…" }`, with `null` for "can't tell". So a check that is cut off keeps what it has found.
  - A line that isn't in the file counts as not tried. Nobody is given more than 60 lines, and a part with more is checked in several goes.
  - Whoever looks for what the last one missed gets [another message](../../process/messages.md#to-somebody-who-checks-after-somebody-else), with everything that isn't true or was accepted as it is, and the lines that were called true. Only a line that they find not true gets a new answer. The others keep theirs, with `twice: true` beside the answer in `answers.json`.
  - When something can be seen, the checker leaves a picture of it in `tries/` and names it in its answer as `picture`.
- For the light, the reader's folder holds the pages in `canon/`, what is in use in `made/` if these pages are about something that was built, and an empty folder `tries/`. Each of the others gets the pages in `canon/` and the questions, without how it is now and without knowing what the reader thinks. Then the reader gets all the answers.
  - Up to 12 pages go together, and more are done in several goes.
  - If one of the others fails, the round goes on with the rest, as long as there are two.
- The messages are the ones in [What to say](../../process/messages.md), with everything filled in. Whoever looks at a build can read what was said.
- A builder is asked to say in the first line of `made/NOTES.md` how to start what it made, as `Start: COMMAND`.
  - If it is a web page that needs no server, that line is `Start: index.html`.
  - A command for a terminal has the line as well, with an example of how to use it.
  - The second line names the packs that it used, as `Packs: node, storage`. The app knows by itself which of them the pages name.
  - What it had to decide, and somebody would notice, it writes into `made/decided.jsonl`, one in each line: `{ "page": "app/window.md", "line": "the text, or null", "asked": "…", "decided": "…" }`.
  - The app takes that file out of what was built.
- In every worker's folder lies a file `.canon-worker`, and the environment has `CANON_WORKER=1`. With either of them, the app starts no worker. The only exception is a command given with `--worker` that is a file in that same folder, so that whoever builds or tries this app can use a pretend one.
- Somebody who reads before anything is built, who [sorts](decide.md), who takes in what somebody [said](say.md), or who explains, gets the pages, the answers, the notes and what was decided, and changes none of them.

## Settings

`workers` in `canon.json` holds `build` and `check`, each `{ kind, command, name, model, effort }`, all of them optional. `kind` is `claude` or `command`. If it is missing, it is `command` if there is one, and otherwise `claude`. Whoever reads, sorts, explains, or takes in what somebody said is the one that checks. What somebody chooses in the window is kept for them, and goes before what `canon.json` says. The command finds `model` in the environment, as `CANON_MODEL`, and how much to think as `CANON_EFFORT`, if that was chosen. For the light, the reader is the one that checks. `workers.others` is a list of two to six of the same form, for those who are asked. Without it there are four. With Claude Code they are its two smallest models, each of them once with little thinking and once with more. With any other command they are all the same. Without any setting, the app looks for Claude Code on the computer and uses that. If there is none, it says what to install, or that any other command will do.

## The kind `command`

All of this is firm.

- The command runs in a shell, in the folder of the work, with the message as its input. It finds the limits in the environment, as `CANON_DOLLARS` and `CANON_MINUTES`.
- It prints its answer. If the last line is a JSON object, the answer is its `result` or `text`, and the cost in dollars is its `total_cost_usd` or `cost`. Otherwise everything it printed is the answer, and the cost isn't known. The app then says "not known" and never guesses. Before it starts, the app says that this worker is told what it may cost, and that whether it keeps to that is up to the worker. The app itself can only end it when the time is up.
- It counts as finished when it ends, or when such a last line has come and ten seconds have passed, because some programs never end.
- When the time is up, or somebody presses Stop, it is asked to end, and forced after five seconds. Whatever it started is ended too, also after it has finished well, such as a server that it forgot.
- It failed if its last line has `is_error`, if it ended by itself with anything but 0, or if a builder left nothing in the folder for the part except notes. A checker that has answered no line has failed as well. If a worker says why, the app shows that.

## Adding a kind

A kind is one file that can start work, stop it, and tell how it is going. It gets the folder, the message and the limits, and gives back the answer, the cost and how it ended. The next one we expect hands the work to a service on another computer, such as one with the [Dispatch API](../../packs/dispatch-api.md), and gets the folder back when it is done. So nothing outside that file may count on the worker being here, or on it finishing while the app is open. Work somewhere else goes on when the app is closed, and is fetched at the next start.
