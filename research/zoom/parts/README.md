# Harbour on one page

A small working Harbour: a tree of tasks, a queue that hands them to coding agents, a worker, and a page that shows what came back. Its [definition](definition/spec.json) is one page that opens into seven parts. Each part was written by a builder who saw only that part's `canon zoom` page, and never saw the whole or anyone else's code.

![The page, showing two projects as trees with statuses and the latest messages](page.png)

## Any mixture of builders works

Two complete sets make 14 separate builders and 2^7 = 128 possible mixtures. Each mixture is assembled unedited and put through [checks](check.mjs) of real use over HTTP, across restarts and through the worker command.

| Definition | Parts rebuilt | Mixtures that pass everything |
| --- | --- | ---: |
| [The original](definition/spec.json) | all 7 | **128/128**, 29 checks |
| [A rule changed inside `tasks`](definition-2/tasks.json) | `tasks` | **128/128**, 31 checks |
| [The surface of `tasks` changed](definition-3/tasks.json) | `tasks`, `prompts`, `page`, `server` | **128/128**, 33 checks |
| Control: one builder writes all seven at once | | 2 of 2 builds, 29 checks |

Parts that did not need rebuilding were left byte for byte as they were.

## The page is the build key

Each receipt stores a hash of the page its part was built from. [plan.mjs](plan.mjs) compares it with the page today, and a part is out of date only if they differ. A change inside one part puts that part out of date. A change to its surface also puts out of date everything that relies on it, and nothing else. Nobody has to work out what a change affects.

This works because `zoom` shows a builder everything it may rely on and nothing more. It also caught a mistake before any build. `page` took tasks as input without saying it relied on `tasks`, and its page visibly lacked the shape of a task.

## Cost

| | List cost | Longest wait | Largest page |
| --- | ---: | ---: | ---: |
| Seven parts in parallel | $1.03 | under 2 minutes | 5.9 kB |
| All in one request | $0.72 | over 4 minutes | 10.3 kB |

At this size one request is cheaper and just as good, as [predicted](PLAN.md). Parts cost 40% more in total and finish in less than half the time. No builder ever needs a page larger than its own part and its neighbours' surfaces, which is what matters once a system no longer fits in one request.

## Limits

- The checks catch 55 of 84 small faults planted at random, or 65% ([sensitivity](sensitivity.json)). Passing them all is strong evidence of fit, not proof that every part is right.
- Seven parts, about 1,500 lines, one model vendor. The surfaces were written with care by someone who could see the whole.
- Both changes were small. A change that moves a boundary has not been tried.
- One old check forbade any web address on the page. It was relaxed to forbid only loading things, since the second change asks for links.

## Replay

```sh
node mix.mjs /tmp/mixes.json builds/a builds/b
LEVEL=2 node mix.mjs /tmp/mixes-2.json builds/a-2 builds/b-2
LEVEL=3 node mix.mjs /tmp/mixes-3.json builds/a-3 builds/b-3
node plan.mjs definition-3 builds/a
node sensitivity.mjs
```
