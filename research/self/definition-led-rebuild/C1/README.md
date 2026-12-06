# Exploratory Canon reconstruction C1

Harbour dispatch `393e27da-de6e-4fdb-bbf4-8be1a12cc58b` completed on 6 December 2026. Claude Code used one `claude-opus-5-5` request with no tools or prior messages. Its capture confirmed both frozen inputs verbatim and showed additional Claude Code account and environment context. C1 is exploratory. Request and response captures remain privately on the operator host.

- Frozen packet SHA-256 `08759b398326f895a712b89dae9cd77349dd47fd9e9d28d40aee01341a962b2a`
- Definition SHA-256 `496770db19bbdeb0069b4e3695aeabbcaa06dd55f908ef99d3c9c673b8c58f86`
- Interface instructions SHA-256 `5fad44269462403b77186588443883d2f6ab86c4a7e85e94279eec4b249e70a4`
- [Frozen source](lab.cjs) SHA-256 `b3239e942f80854666e047ba22d60f0414e2d880e3dcfd5a9faf08aa3fd059de`. The runner extracted the contents of the sole source fence as returned, then sent those exact 15,127 bytes through Harbour. The receiving evaluator verified their hash before execution.
- The runner reported 2 input tokens, 2,847 cache-creation tokens, 12,773 output tokens including 4,957 thinking tokens, and about $0.278 at list price.

## Results

C1 passed all 512 cases in the independent three-node graph oracle. A focused CLI audit also confirmed that evidence could import the running engine and access both public functions. The candidate's own source was outside the focused fixture's scope, so this is an export check rather than a self-mapping audit. [Graph report](evaluation/graph.json)

The archived comparator matched 12 of 46 observations against generation A, both raw and after exception-path normalization. One of seven historical audit reports was identical. In the other six, closure membership was identical and only closure order changed. Semver also changed the wording of the same three warnings. All seven root `where` queries matched. [Raw comparison](evaluation/comparison-raw.json) · [Normalized comparison](evaluation/comparison-normalized.json)

Focused CLI checks showed that C1 exits successfully when scoped tokens lack a mapping or linked evidence fails. It also overlooks unlisted JavaScript under dot directories and `node_modules`. Archived generation B rejected all four fixtures. [Focused results](evaluation/focused.json)

## Definition review

The recursive discovery rule already names the root `cases.cjs` exception. C1's extra directory exclusions should be treated as an implementation defect under that rule. The coverage and evidence rules describe what to count and record but leave the audit failure conditions implicit. Consider stating when each must add an audit error and cause a nonzero CLI exit. The comment-only and multiline anchor cases also expose two choices to settle: whether an anchor needs at least one complete token, and whether a token that straddles the range invalidates an entire anchor. C1 excludes direct owners from `why`'s dependent list. The current reflexive-closure wording and the historical result include them.

## Replay

Node.js 22.16.0 and Acorn 8.15.0 were used. The evaluator and historical fixtures come from Canon PR #7 at `be19f52902df394a029041422c09a7e513334538`. In this sandbox, the [capture adapter](evaluation/file-stdout.cjs) redirected Node's child stdout and stderr into regular files. Passing it through `NODE_OPTIONS` covered nested CLI tests. The archived B control reproduced its 44/46 normalized outcomes and its byte-identical mutual-audit report with this adapter.

From this directory, set `CANON_EVALUATOR_TREE` to a disposable checkout of the pinned commit and run:

```sh
candidate="$PWD/lab.cjs"
pilot="$CANON_EVALUATOR_TREE/research/self/generational-pilot"
export NODE_OPTIONS="--require=$PWD/evaluation/file-stdout.cjs"
timeout 75s node "$pilot/experiment/compare.cjs" "$CANON_EVALUATOR_TREE/lab" "$candidate"
timeout 75s node "$pilot/experiment/compare-normalized.cjs" "$CANON_EVALUATOR_TREE/lab" "$candidate"
timeout 75s node "$pilot/gate/graph-gate.cjs" "$candidate"
```

The focused checks copied the historical clamp fixture for each case and ran both candidate CLIs with Node. The self-import case replaced `cases.cjs` with one test that imports the running engine and checks both exports. The failed-evidence case replaced it with a throwing test. The remaining cases appended a scoped line without updating the map, or added one unlisted JavaScript file to a dot directory or `node_modules`. Independent reconstruction, a C1 semantic map and reciprocal audits, promotion, and a subsequent definition-first change remain release work.
