# Real Harbour, one zoom level at a time

Can a definition alone replace real files in a real project? The subject is public Harbour v0.2.1 (`872b16d`) and its own tests, 28,323 of which pass here on Node.js 24.24.0 and none fail. [Plan and predictions](PLAN.md)

One fresh, tool-free request reads the source and writes a definition. It never sees the tests. Another fresh request sees only that definition and writes the code. Harbour's tests then judge the new code in place of the old. No code was edited by hand.

A test counts only if it passes on the original, passes on a minified copy (so it judges behaviour, not text) and fails when the module is gutted (so it notices the module).

## 24 modules drawn at random

Six from each of four size bands of `lib/`, 43,528 syntax tokens in all, judged by 2,785 tests.

| Builder saw | Words | Perfect modules | Tests |
| --- | ---: | ---: | ---: |
| [Surface only](surface.json) | 11,351 | 2/24 | 1,799 (65%) |
| [Surface and rules](rules.json) | 33,725 | 17/24 | 2,741 (98.4%) |
| [The same definitions, new builders](again.json) | 33,725 | 18/24 | 2,751 (98.8%) |
| [After one or two revisions of 7 definitions](final.json) | 35,342 | 24/24 | 2,785 |

The last row is not a held-back result: failing tests told the editors what to fix. Building again without changing a word moved the 7 hard modules from 1,422 to 1,432 of 1,466, and one revision moved them to 1,462. So the words did most of the work, not another try.

## Three whole areas

The same trial one level up. Each area sits behind one front door and was rebuilt as a single file. The areas were chosen for having one door and many tests, not drawn at random.

| Area | Files | Tokens | Words read whole | Words file by file | First build | Revised |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Jira | 3 | 11,977 | 4,565 | 6,285 | 237/243 | 243/243 |
| Cost reading | 3 | 4,671 | 2,596 | 3,833 | 178/178 | not needed |
| OpenRouter | 7 | 12,603 | 4,323 | 8,231 | 384/388 | 387/388 |

Test files that touch both the door and an inner file had been left out of that scoring, among them the main one for OpenRouter. The omission was an accident, found later by the whole-suite run. As no reader, builder or editor had seen those tests, they serve as [held-back evidence](areas-heldback.json): **364 of 371 on the first builds and 368 of 371 after revision**.

## Everything at once

All 24 modules and 3 areas went into Harbour together: 36 files, 68,916 tokens, 8% of the 820,336 in its server. [Whole suite](whole-everything.json): 28,223 pass and 99 fail.

| Cause | Tests |
| --- | ---: |
| The test reads source code. 20 of these also fail when the originals are merely minified | 30 |
| Exact HTML. All 148 pages and fragments are the same apart from whitespace and attribute order | 65 |
| Fields in a request body come in a different order | 2 |
| A subtask with no title leaves two spaces instead of one | 2 |

## What we learned

- **Words grow with about the square root of the code.** Across the 24 modules, words ≈ 40 × tokens^0.49 (R² 0.89). The areas sit 2 to 13% above that curve, and reading them whole took 37% fewer words than file by file.
- **Failures come mostly from the words.** Editors named 30 causes: 20 missing, 9 unclear and 1 builder slip. The editors judged this themselves, and nobody checked them.
- **Module tests miss some things that the whole suite sees.** All the exact-HTML failures come from one rebuilt module that passes its own tests.
- **An exact description of Harbour would still be long.** At the areas' rate the server needs about 300,000 words. That is an extrapolation from 8% of it. A first read and build would cost about $140 to $170 at list prices.

## How the predictions did

| Prediction | Result |
| --- | --- |
| Surface only passes about 45% | Low. 65% |
| Surface and rules pass about 90% | Low. 98.4% |
| At least a third of modules perfect first time | Right. 17 of 24 |
| About 0.4 words a token, fewer for larger modules | Half right. 0.77 overall, falling from 2.9 for the smallest to 0.43 for the largest |
| Areas reach at least 805 of 809 | Right. 808 |
| The whole suite shows no new kind of failure | Wrong. It showed the field order and the double space |

## Limits

- Server code only, with one model vendor for every reader, builder and editor. The builders may have seen Harbour, which is public.
- A finite test suite does not establish equivalence. Harbour's tests are thorough, but behaviour they miss would be missed here too.
- The definitions describe the code as it is. They do not say which behaviour anybody wanted.

The 136 requests here cost $37.68 at list prices. Each has a receipt beside its response.

## Replay

`HARBOUR` is a checkout of v0.2.1 with its dependencies installed, `WORK` a scratch directory on the same disk, `NODE24` a Node.js 24 binary and `TERSER` the path of an installed `terser`.

```sh
node judge.mjs rules && node judge.mjs revised && node judge.mjs revised-2
node areas.mjs judge && node areas.mjs judge-2 && node areas-heldback.mjs
node all.mjs whole-everything.json all final areas && node textual.mjs whole-everything.json
```

[make.mjs](make.mjs) and [areas.mjs](areas.mjs) also send the read, build and edit requests, and skip any that already have a receipt.

`read/`, `builds/`, `edit/`, `edit-2/` and `areas/` describe or replace Harbour files. Harbour is AGPL-3.0-or-later, and they are offered under the same licence.
