# Specification graph lab

A local, dependency-free-to-run JavaScript prototype (Node.js 18+). The Acorn parser is vendored with its license. No API key, server, or LLM required. `explorer.html` is a standalone snapshot for exploring the four baseline mappings, with no network access required.

## Run

```sh
node lab.cjs audit examples/01-clamp
node lab.cjs audit examples/04-braces
node lab.cjs where examples/03-ms rounding
node lab.cjs why examples/03-ms index.cjs 116
node experiments.cjs
node real-rewrite.cjs
node build-explorer.cjs
```

`audit` returns nonzero on structural errors or test failures; warnings do not fail it. `where` traverses a definition and its transitive dependencies; `why` finds direct and transitive parent definitions for a code line. `pin` fingerprints the current code spans; it deliberately does NOT verify whether the references are correct. Do not use pin to silently approve arbitrary edits. Only run trusted examples: test files are executable JavaScript, not sandboxed. Do not execute brace expansion with zero steps or enormous ranges.

## Model

`spec.json`: a root and a list of `{id, rule, requires}`. `requires` forms a directed acyclic graph; child definitions can have multiple parents. A parent can have its own residual mapping or be implemented entirely by children. Recursion in the *implementation* is fine; the spec DAG expresses decomposition, not the call graph. The engine checks normalized exact duplicate wording, not semantic equivalence.

`map.json`: scoped source files and a map from definition IDs to arrays of `{file, lines:[first,last], sha256}`. Line intervals are inclusive and pinned to exact source text. Multiple nodes may overlap, and one node may span many files. The file-scope list is cross-checked by discovering all JS/CJS/MJS files beneath the example directory, except the test file. This intentionally small prototype handles CommonJS/script syntax and local text files, not a whole language/toolchain. Moving/reformatting a range may invalidate the fingerprint; update the ranges and re-pin after review. Granularity is whole lines, not individual AST nodes or byte ranges. The Acorn token inventory counts non-comment, non-whitespace syntax including punctuation; it does not count runtime dependencies outside the stated scope.

`cases.cjs`: lists `[specIDs, description, executable assertion]`. This is evidence linked to a claim, not a proof of it or of the source mapping. Coverage is union of directly mapped token sets. Shared tokens are those with more than one direct definition. The engine rejects a node with no reachable code mapping, unknown references, cycles, disconnected definitions, stale ranges and uncovered tokens. It warns when a leaf has no directly linked passing test group. Evidence execution is not part of the deterministic graph computation.

## Baselines

| Example | Definitions | Tokens mapped / total | Shared tokens | Passing test groups |
|---|---:|---:|---:|---:|
| clamp | 6 | 66/66 | 0 | 6/6 |
| basket | 6 | 167/167 | 77 | 5/5 |
| ms | 12 | 586/586 | 207 | 5/5 |
| brace-expansion and balanced-match | 17 | 1564/1564 | 154 | 8/8 |

The clamp and basket examples are original fixtures. The npm examples are source-derived specifications, not independently supplied requirements. The three real files were copied without source edits from the locally installed Node.js 22.16.0 npm dependency tree. Only their placement/extension changed. Package versions and SHA-256:

- `ms` 2.1.3 (`vercel/ms`), `examples/03-ms/index.cjs`: `e5f0b6a946a9b2b356a28557728410717df54ea2f599edb619f9839df6b7b0e9`
- `brace-expansion` 2.0.1 (`juliangruber/brace-expansion`), `examples/04-braces/index.cjs`: `aa3a15caea7179dd8852728050d5c5cc8e1cffa0e8d58034790b28e02473f18f`
- `balanced-match` 1.0.2 (`juliangruber/balanced-match`), `examples/04-braces/node_modules/balanced-match/index.js`: `06e4d0037715251cb3be2b2db063662f555b3538d9e30a9c517a54374d941cbc`

All are MIT-licensed; license texts are included. The historical versions are experimental material, not package recommendations. No independent upstream documentation or test suite was consulted. All test groups here are authored for the experiment. The brace-expansion code uses random escape sentinels; the map and audit inventory are deterministic, but that implementation is not literally free of randomness. The brace sequence zero-step behaviour is noted from code, not exercised (nontermination risk).

## Controls

`experiments.cjs` copies the clamp example into a fresh temp directory for each trial and cleans up. It verifies successful rewriting, detection of unmapped code, stale hashes, broken behaviour after re-pinning, missing links, unlisted files and a dependency cycle. It intentionally demonstrates the false positive of swapping the two valid references for the lower and upper bound rules: structure and tests remain green. This is a major limitation. A separate signed-zero control also shows that the clamp rewrite changes `clamp(-0, +0, 1)` from `-0` to `+0`, despite passing every original test. It is not fully behaviour-equivalent if signed zero matters. The real-library rewrite is separate.

`real-rewrite.cjs` copies ms into a temp directory, consolidates the formatting implementation and adjusts only the map. It checks byte-identical specifications, runs the same test groups and compares 40,366 numeric formatting outputs against the original using boundary values and a seeded sequence. All match; tokens fall 586 to 536. It writes the replacement formatting section to `ms-rewrite.patch.txt` (not a unified diff); the original fixture is unchanged. This is finite differential evidence only, not proof of equivalence.

## What remains unresolved

- Complete mapping is not complete behavioural specification. False associations can pass every current check. The LLM can author/review the mapping, but this is a judgment task, not a deterministic guarantee.
- Semantic duplicate detection and contradictions need a more formal language or review. No LLM API or model benchmarking is included.
- Line spans are intentionally naive; consider independently resolved syntax anchors, token ranges and a diff-aware migration tool. Keep this metadata distinct from the canonical definitions.
- Source-derived descriptions can canonise accidental behaviour. Separate intended requirements, observed behaviour and implementation obligations before using this for production.
- Scope is deliberately small: tests, parser, external runtime, transitive dependencies beyond the bundled matcher, build config and generated code are not treated as implementation. No claims about full coverage of those systems.
- Next experiment: independently derive a spec for a bounded subsystem from public contract/tests, map it with a separate reviewer, then refactor it and independently review both map and behaviour. Try a larger real repository after establishing that workflow, rather than inventing more schema fields.

## Round 2

See [ROUND-2.md](ROUND-2.md) for the CSS reconstruction, semver mapping, full reproduction instructions and known counterexamples. The explorer now contains seven mappings.
