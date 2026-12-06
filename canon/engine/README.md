# Canon v0.1 candidate engine

Run this candidate from the checkout with Node.js 22.16.0. The engine uses the checkout's vendored Acorn 8.15.0.

```sh
node canon/engine/lab.cjs audit canon/engine
node canon/engine/lab.cjs why canon/engine lab.cjs 348
node canon/engine/lab.cjs where canon/engine why
```

The first command audits the candidate's own source and runs its linked evidence. The second identifies the definition responsible for the guard against queries past the end of a file. The third finds the implementation ranges for that definition.

For another subject directory, replace `canon/engine` with that directory. `pin DIR` updates the subject's fingerprints after an intentional source change. Audit evidence executes code from `cases.cjs`, so use trusted fixtures.

The [definition](../definition/spec.json) is the proposed v5 canon. The [map](map.json) links it to this engine revision. The [candidate record](../../research/self/v01-candidate/README.md) has the results, reconstruction input hashes, and remaining release gates. The [historical lab](../../lab/README.md) remains available for comparison.
