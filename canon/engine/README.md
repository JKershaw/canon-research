# Canon working engine

Run this candidate from the checkout with Node.js 22.16.0. The engine uses the checkout's vendored Acorn 8.15.0.

```sh
node canon/engine/lab.cjs audit canon/engine
node canon/engine/lab.cjs why canon/engine lab.cjs 361
node canon/engine/lab.cjs where canon/engine why
```

The first command audits the candidate's own source and runs its linked evidence. The second identifies the definition responsible for the guard against queries past the end of a file. The third finds the implementation ranges for that definition.

For another subject directory, replace `canon/engine` with that directory. `pin DIR` updates the subject's fingerprints after an intentional source change. Audit evidence executes code from `cases.cjs`, so use trusted fixtures.

For native ES modules, set `"sourceTypes": {"lib/index.js": "module"}` in the subject's `map.json`. Use the normalized scoped path with forward slashes. Each file defaults to `script` and can explicitly declare `script` or `module`, independently of its extension and package metadata. Invalid declarations appear as audit errors. Pinning preserves the declarations.

This research checkout uses the [v8 definition](../definition/spec.json), including per-file source types and equal treatment of relative and absolute paths to the same scoped file. The [map](map.json) links it to this engine revision. The [module-scope experiment](../../research/self/module-scope/README.md) records the change and the rebuilds. The staged v5 release candidate is documented separately. The [historical lab](../../lab/README.md) remains available for comparison.
