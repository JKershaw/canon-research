# Definition-led rebuilding checkpoint

The purpose is to see whether another implementation can satisfy the same stated behaviour well enough to use it for a further definition-first change. The original 97-line lab and the [exploratory C1 result](C1/README.md) are historical controls. A separate [round-trip experiment](../roundtrip-c1/README.md) studied how descriptions change as code and definitions are reconstructed in turn.

## Frozen before reconstruction

The [frozen v3 definition](v3.spec.json) resolves the contract choices exposed by C1. Uncovered scoped tokens and failed evidence cause audit errors. Anchors under unknown IDs cannot count toward accepted anchors, ownership or coverage. Recursive discovery includes hidden directories and `node_modules`, with the root `cases.cjs` exception. A direct owner also belongs in the dependent list because its closure is reflexive. Complete cyclic closure and public API availability before CLI evidence execution carry forward from v2.

| Item | SHA-256 |
|---|---|
| Proposed v3 definition | `2f263871c28dbf937852107abfe705c7deb87bc022e4733d1158db2ef7376c4a` |
| Unchanged interface and dependency instructions | `5fad44269462403b77186588443883d2f6ab86c4a7e85e94279eec4b249e70a4` |
| Acceptance checks | `8e1c9422632dca602118454ee3457457061329653480b6d0215742e37019278b` |

The implementer receives the definition and interface contract alone as user input. The current Claude Code path adds platform and account context, so a result from it is exploratory. The evaluator, code history and earlier candidates stay outside the implementer request.

## Criteria

With Node.js 22.16.0 and Acorn 8.15.0, run the [11 acceptance checks](acceptance.py), the frozen three-node graph oracle and the historical fixtures. Check the behaviour callers rely on, including report fields, accepted and rejected audits, coverage, pinning, queries and evidence that imports the running CLI. Compare valid historical reports by closure membership and warning meaning. Exact diagnostic wording is outside this checkpoint. Keep unexplained behaviour differences open for review.

The [control reports](controls.json) were generated before dispatch. Archived B passes 11/11. Exploratory C1 passes 6/11. B and the graph oracle are preserved in [evaluator import PR #7](https://github.com/JKershaw/canon-research/pull/7) at `be19f52902df394a029041422c09a7e513334538`.

Run the new checks from this directory with `python3 acceptance.py /absolute/path/to/lab.cjs node`. Each check uses a disposable, synthetic three-node subject and a 15-second CLI timeout. The candidate needs the pinned parser at `vendor/acorn.cjs` beside its engine file. Record failures against the exact frozen candidate before deciding whether to clarify a rule or retry with the same definition. Once a candidate satisfies the checkpoint, use it as the baseline for a small definition-first behaviour change. The wider v0.1 release criteria continue to apply.

## Results

[C2](C2/README.md) passed the frozen suite and exposed a query exit-status failure. [C3](C3/README.md) passed the same suite and the supplemental query probe from the unchanged packet. C3 is the baseline for the next exploratory change.

The [definition-first line validation experiment](why-line-change/README.md) records the next frozen requirement, the baseline counterexample and C4's results.
