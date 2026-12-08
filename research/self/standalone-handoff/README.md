# Standalone handoff self-rebuild

This exploratory trial asks whether `CANON.md` alone is enough for a fresh builder to produce a working Canon v8 engine. It is not the formal packet-only release gate. It used one candidate, made no patches and ran no second build.

## Build

The checkout was pinned at `a5a84a6`. One tool-free Claude Opus 5.5 request ran in an empty temporary directory. Its input was a neutral two-sentence framing ([framing.txt](framing.txt)) followed by `CANON.md` (SHA-256 `d6eb0718…7d31d77f17`). The child had no MCP servers, settings, memory or repository context.

The request took 178 s and produced 21,975 output tokens, 10,686 of them thinking, at a list cost of $0.48. The builder returned a single Node.js CommonJS file, [candidate/lab.cjs](candidate/lab.cjs), whose only dependency is `acorn` 8.15.0. The file provides the CLI plus `{audit, pin, why, where}` exports. The builder said it had not run the code.

Both candidate files were extracted verbatim from [candidate/response.md](candidate/response.md). [Receipt](receipt.json) records the input, request, response and source hashes, along with the builder's stated assumptions.

## Evaluation

[compare.cjs](compare.cjs) runs the candidate and the reviewed v8 engine at `afade91` side by side. Each engine gets its own disposable copy of every fixture and runs through both its CLI and its CommonJS exports.

Diagnostics are compared by count and by the IDs and paths they name, not by wording. All other fields are compared exactly. Closure order is ignored, as the definition allows.

The comparison covers:

- **Worked example from `CANON.md`:**
  - pin output and the pinned `map.json` bytes
  - audit (expected 2 nodes, 1 anchor, 6/6 tokens, 1/1 tests)
  - `where stock` and `why stock.cjs 1`
  - CommonJS `audit` with default and disabled evidence
  - the edit to 5 (stale anchor), then repin (evidence fails, structure passes)
  - evidence that imports the engine during its own audit
- **`research/external/limited-promises`**, assembled as its README describes, with `cases.cjs = []`:
  - scope, node IDs, closure membership, accepted fingerprints and ownership
  - stats, per-file coverage and the leaf warnings
  - `where` for every ID and for an unknown ID
  - `why` for lines 0 through 106 (the file has 105 lines)
  - an absolute/relative `why` pair, and `why` with the directory omitted
- **Negative controls** on copies of limited-promises:
  - a stale anchor after a whitespace edit
  - an undeclared rename of the scoped file
  - `why` past EOF
  - removing `sourceTypes`, so the ES module is parsed in script mode
- **Cross-audit:** the reference engine's own mapped subject (`canon/engine` at `afade91`), including its 9 linked evidence cases, which run the reference engine under the candidate's audit.
- **Invalid invocations.**

Result: **53/53 checks agree** ([results.json](results.json)). Both engines report:

| Subject | Tokens covered | Errors | Evidence |
| --- | --- | --- | --- |
| limited-promises | 431/431 | 0 | 8 leaf warnings |
| `canon/engine` cross-audit | 4842/4842, 205 shared | 0 | 9/9 tests pass |

No counterexample was found. The evaluator was itself checked twice. Comparing the reference engine with itself agrees on 53/53. A one-line mutant of the candidate whose `why` dependents only include direct matches fails 4 checks.

## Limits

- One sample from one model, so the evidence is finite and says nothing about full equivalence.
- The fixtures were chosen by the outer operator and there was no held-back corpus.
- Same-vendor model and client.
- The builder may recall public Canon sources, so this trial cannot separate reconstruction from recall.
- The evaluation ran on Node 25.9.0 on macOS; the reference README names Node 22.16.0.
- Lone-CR and U+2028 line-numbering cases, symlinks, malformed specs and malformed maps were not exercised.
- The request went through the Claude Code print mode with a custom one-line system prompt; the raw API request body was not captured.

## Replay

Run this from a checkout of this branch. `REF_CHECKOUT` must hold `canon/` and `lab/` from `afade9199e6d723864e2a0033452f8e83716c3f4`.

```sh
cand=$(mktemp -d); cp research/self/standalone-handoff/candidate/{lab.cjs,package.json} "$cand"
(cd "$cand" && npm install --ignore-scripts)        # acorn 8.15.0, local only
node research/self/standalone-handoff/compare.cjs "$REF_CHECKOUT/canon/engine/lab.cjs" "$cand/lab.cjs" . out.json
```

A separate replay in the cloud checkout passed 53/53 on Linux with Node v24.22.3 and the same Acorn 8.15.0 bytes. The sandboxed child processes produced empty output on the first attempt. The exact replay passed with the child-process permissions it requires. [Node 24 replay](results-node24.json)
