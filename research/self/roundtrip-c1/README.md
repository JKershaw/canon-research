# Canon definition round trips

One exploratory run started from the frozen C1 source. It recovered D1, used D1 to generate I2, recovered D2 from I2, used D2 to generate I3, and recovered D3 from I3. Each stage had a fresh Claude Opus 5.5 request with one user message containing just its immediate input. The Claude Code wrapper added its usual system and account context. All requests had zero tools. The original Canon definition and the evaluator stayed outside the chain. We read the recovered definitions without executing or testing any generated engine.

## What the descriptions say

| Question | [D1](D1.md) | [D2](D2.md) | [D3](D3.md) |
|---|---|---|---|
| Does uncovered code make an audit fail? | Explicitly says uncovered tokens produce no error or warning. | Counts uncovered tokens and lists their lines. The explicit statement about failure is gone. | Counts uncovered tokens and lists their lines. The failure condition is still implicit. |
| Does a failed test make an audit fail? | Explicitly separates failed evidence from audit errors. | Repeats that a failed test does not affect the exit code. | Describes a failed evidence record and an exit code tied to audit errors. The explicit guarantee about failed tests is gone. |
| Which directories are skipped? | Hidden directories and `node_modules`. | Same exclusions. | Same exclusions. |
| Does evidence get both exports while the CLI is still running? | Explicitly guarantees the exports are available before CLI execution. | Names both exports. The timing guarantee is absent. | Names both exports. The timing guarantee is still absent. |
| Can a link under an unknown definition ID affect coverage? | Describes it as an error and describes coverage using accepted anchors. No claim that an unknown owner counts. | Same error. No claim that an unknown owner counts. | Explicitly says valid anchors under an unknown ID still claim tokens and count toward coverage. |
| What is in a dependency closure? | The definition itself and all reachable known definitions, in declaration order. Cycle reporting is separate. | Same rule. | Same rule. |

The short original definition requires known node IDs for anchors, early API availability during CLI evidence execution, and recursive discovery with a root `cases.cjs` exception. It is the reference for intent, outside this chain. The round trips preserved several C1 choices, weakened some promises, and added a new claim. The new coverage claim is a change in the *description*. This run cannot tell whether the change entered during the rebuild or the recapture. [Frozen Canon definition](https://github.com/JKershaw/canon-research/blob/8508dad1d3336cf2aa2bb36348e2d7674538fa02/canon/definition/spec.json)

The descriptions were 2,933, 3,833, and 3,177 words. The middle description got longer while dropping the explicit early-exports promise. This is evidence that detailed recovered descriptions can drift. It is one chain using the same model and prompts, so it cannot establish a stable result across repeats.

## Provenance

Harbour dispatch `0adc7750-c253-4c41-862a-c518689cf8dc` completed 6 December 2026 in about nine minutes. The hashes below link each stage to its exact predecessor. The per-stage JSON records preserve input hashes, output hashes, model, message roles, tool counts, and usage. Raw model captures remain privately on the operator's host.

| Artifact | Input artifact | Bytes | SHA-256 |
|---|---|---:|---|
| D1.md | I1.cjs | 17,676 | `cf10c453200b11188e1f29db722b7c22cbb1d065ac8465dc246d166d33f475ee` |
| I2.cjs | D1.md | 17,173 | `29daca9aba87d930d9c7d230288d51e11a661290f9a3046074b946ff761c3054` |
| D2.md | I2.cjs | 23,228 | `d2393df4f9d5efcb168549f974758c92fd020c31ba56e2f44b5f4b98c6ae7f70` |
| I3.cjs | D2.md | 17,187 | `c262425a93c988f04a113535fe1208b6c2366cf07ab2ba63b8bfab73591650ec` |
| D3.md | I3.cjs | 19,333 | `b40e09e6fa8489b82a70550ca2dd5487412b5893a6e4e2819fb143d0a25580b9` |

Reported model price at list rates was approximately $1.48 for the five calls.
