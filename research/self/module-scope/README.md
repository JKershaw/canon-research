# Native ECMAScript modules in Canon

The [Harbour queue trial](../../external/harbour-queue/README.md#source-audit-boundary) found a native ES module whose scoped tokens were all accounted for even though Canon rejected it as a script. The v7 definition added an optional `sourceTypes` object keyed by normalized scoped path. Each value chooses `script` or `module`. Omitted declarations preserve classic-script behavior. The parser and tokenizer use the same per-file mode. The definition and interface were frozen in `11ae245` and the module checks in `adf27ff` before the working implementation changed.

The [working engine](../../../canon/engine/lab.cjs) passed all seven module checks, including the upstream Harbour excerpt with its `export` statements intact. Its seven [historical audit reports](evidence/v7-historical.json) are exactly equal to the v6 reports on the same fixtures. It passed [11 acceptance checks](evidence/v7-regressions.json), all [512 graph cases](evidence/v7-graph.json), and [nine linked self-audit groups](evidence/v7-self.json), with 4,842/4,842 scoped tokens mapped. [Module checks](evidence/v7-modules.json) · [v6 control](evidence/v6-control.json)

## First rebuild and clarification

Harbour dispatch `f65c143a-5f64-423e-a413-91e21d756b31` ran one tool-free Claude Opus 5.5 request using the [frozen v7 definition](v7.spec.json) and [v7 contract](v7.INSTRUCTIONS.md). The input ZIP SHA-256 was `4b310fdcc1a781f9520545f51607ea6f8cabea798174a2c0c662f296cad7427e`. The [receipt](C6/receipt.json) verifies the exact packet and source in an exploratory run. Claude Code added context beyond the packet and fixed framing.

C6 passed the earlier 11 acceptance checks and 512 graph cases, but rejected `./lib/worker.js` in all seven module checks. The evaluator reran the same cases with the normalized spelling `lib/worker.js` to locate the underlying differences. C6 passed five of seven, including the upstream module, but it accepted `export` in a script and `with` in a module because it only tokenized the input. [C6 module results](C6/modules.json) · [Normalized-path control](C6/normalized-modules.json)

The [v8 definition](../../../canon/definition/spec.json) explicitly requires complete-program parsing as well as tokenization, and describes the existing normalization of paths in scope and anchors. The key in `sourceTypes` is still the normalized path. This wording was frozen in `7f2ee25` before sending another reconstruction. The working engine already does both operations, so this definition refinement required no further engine edit.

## Second rebuild

Harbour dispatch `bdda18ac-3693-41af-8652-743688ae28e2` sent the v8 packet in one Claude Opus 5.5 request. The input ZIP SHA-256 was `ad514865be8e8b26a0ae31b996941b4da68174a1d0cb2b57ce63b61731302d53`. The run spent about 7 seconds in the queue and 120 seconds from claim to completion. The [receipt](C7/receipt.json) binds the returned code and exact packet. It verified as exploratory because the request carried additional CLI context. [C7 source](C7/lab.cjs) · [Verification](C7/verification.json)

C7 passed all [seven module checks](C7/modules.json) with the legacy path alias and all [seven normalized-path controls](C7/normalized-modules.json). It passed the [11 earlier acceptance checks](C7/regressions.json), [512 graph cases](C7/graph.json), and the supplemental checks for [line bounds](C7/lines.json), [queries](C7/query-errors.json), and [absolute versus relative file paths](C7/paths.json). The [seven historical reports](C7/historical.json) agree on closure membership, token coverage and evidence. Six reports reorder some closure entries, and the semver report words three equivalent warnings differently. The [C7 audit of the working engine](C7/working-engine-audit.json) also passed all nine linked groups with 4,842/4,842 scoped tokens mapped.

The change is usable in the working engine branch. The formal v0.1 checks still include packet-only independence, candidate review and promotion. The related [Harbour label rebuild](../../external/harbour-queue/v2/README.md) passed all eight browser groups at both widths.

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
node "$trial/check.cjs" "$trial/C7/lab.cjs" "$reference/warning-reference.mjs"
node "$trial/C7/lab.cjs" audit canon/engine
```

The two C6 check commands exit with status 1 for the recorded compatibility and syntax differences.
