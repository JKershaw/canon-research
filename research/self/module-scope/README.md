# Native ECMAScript modules in Canon

The [Harbour queue trial](../../external/harbour-queue/README.md#source-audit-boundary) found a native ES module whose scoped tokens were all accounted for even though Canon rejected it as a script. The v7 definition added an optional `sourceTypes` object keyed by normalized scoped path. Each value chooses `script` or `module`. Omitted declarations preserve classic-script behavior. The parser and tokenizer use the same per-file mode. The definition and interface were frozen in `11ae245` and the module checks in `adf27ff` before the working implementation changed.

The [working engine](../../../canon/engine/lab.cjs) passed all seven module checks, including the upstream Harbour excerpt with its `export` statements intact. Its seven [historical audit reports](evidence/v7-historical.json) are exactly equal to the v6 reports on the same fixtures. It passed [11 acceptance checks](evidence/v7-regressions.json), all [512 graph cases](evidence/v7-graph.json), and [nine linked self-audit groups](evidence/v7-self.json), with 4,842/4,842 scoped tokens mapped. [Module checks](evidence/v7-modules.json) · [v6 control](evidence/v6-control.json)

## First rebuild and clarification

Harbour dispatch `f65c143a-5f64-423e-a413-91e21d756b31` ran one tool-free Claude Opus 5.5 request using the [frozen v7 definition](v7.spec.json) and [v7 contract](v7.INSTRUCTIONS.md). The input ZIP SHA-256 was `4b310fdcc1a781f9520545f51607ea6f8cabea798174a2c0c662f296cad7427e`. The [receipt](C6/receipt.json) verifies the exact packet and source in an exploratory run. Claude Code added context beyond the packet and fixed framing.

C6 passed the earlier 11 acceptance checks and 512 graph cases, but rejected `./lib/worker.js` in all seven module checks. The evaluator reran the same cases with the normalized spelling `lib/worker.js` to locate the underlying differences. C6 passed five of seven, including the upstream module, but it accepted `export` in a script and `with` in a module because it only tokenized the input. [C6 module results](C6/modules.json) · [Normalized-path control](C6/normalized-modules.json)

The [v8 definition](../../../canon/definition/spec.json) explicitly requires complete-program parsing as well as tokenization, and describes the existing normalization of paths in scope and anchors. The key in `sourceTypes` is still the normalized path. This wording was frozen in `7f2ee25` before sending another reconstruction. The working engine already does both operations, so this definition refinement required no further engine edit.

## Replay

Use Node.js 22.16.0 and the pinned `warning-reference.mjs` from the [Harbour reference instructions](../../external/harbour-queue/README.md#reference-and-replay).

```sh
trial=research/self/module-scope
node "$trial/check.cjs" canon/engine/lab.cjs "$reference/warning-reference.mjs"
node "$trial/check.cjs" "$trial/C6/lab.cjs" "$reference/warning-reference.mjs" --normalized-scope
node "$trial/check.cjs" "$trial/C6/lab.cjs" "$reference/warning-reference.mjs"
node research/self/reconstruction-receipt/verifier/verify.cjs \
  "$trial/C6/receipt.json" "$trial/v7.spec.json" \
  "$trial/v7.INSTRUCTIONS.md" "$trial/C6/lab.cjs"
```

The two C6 check commands exit with status 1 for the recorded compatibility and syntax differences.
