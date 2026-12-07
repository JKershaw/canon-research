# Rebuilding a concurrency limiter

This trial captures the public runtime behaviour of p-limit 6.2.0 on Node 24. It covers FIFO admission, live limit changes, promise settlement, counters, pending-work discard, independent wrappers and preservation of submission context. The scope includes two explicit microtask checkpoints for an idle submission. It leaves type declarations, reflection, browser behaviour, performance and other exact scheduling interleavings open.

The [definition and runtime contract](definition/) were frozen at `4e59e07`. They use nine named rules with explicit dependency links. The reference files were taken from npm tarballs whose SHA-512 values matched the registry. The original MIT licenses, Git revisions and file hashes are recorded with the source. The p-limit module is the mapped scope. Its pinned yocto-queue 1.1.1 dependency is separate reference support. [Provenance](reference/provenance.json)

The [source map](reference/map.json) uses 19 fingerprinted anchors. Canon's reviewed engine at `afade9199e6d723864e2a0033452f8e83716c3f4` accounted for 431 of 431 tokens in the scoped ES module with no errors. That checks structural coverage. The separate observations are needed to check what the reconstructed module actually does. [Structural audit](reference/audit.json)

## Result

Harbour dispatch `fb09ed66-5361-46b7-8408-a5ee37ad2ff0` returned a dependency-free candidate that matched all 11 reference scenarios. The receipt verifies the two supplied inputs, one captured tool-free Claude Opus request, and the exact returned source hash. The response used 3,008 output tokens. The harness supplied four additional context blocks. [Candidate](candidate/limit.mjs) · [Receipt](candidate/receipt.json) · [Comparison](candidate/evaluation.json)

The candidate uses a local queue and explicitly binds the submission context. It also closely resembles the public upstream scheduler in structure and naming. This trial establishes agreement on the scoped observations. It cannot distinguish reconstruction from the supplied definition from recall of familiar upstream code. Mapping coverage was measured for the upstream module only.

## Replay

From this directory, using Node 24 on Linux, run the upstream scenarios alone or compare them with the returned candidate. The evaluator stages the two pinned reference packages in a temporary directory and needs no network access. Each scenario has a 1.5-second settling bound. The scenario suite and initial observations were frozen at `c624488`.

```sh
sha256sum -c definition/inputs.sha256
timeout 25s node check.mjs --reference-only
timeout 25s node check.mjs
```

The source map can be replayed with Canon's reviewed engine. Set `canon_engine` to the absolute path to that revision's `canon/engine/lab.cjs` and run these commands from this directory.

```sh
stage=$(mktemp -d)
mkdir -p "$stage/reference/p-limit"
cp definition/spec.json "$stage/"
cp reference/map.json "$stage/"
cp reference/p-limit/index.js "$stage/reference/p-limit/"
node -e 'const {audit}=require(process.argv[1]); const r=audit(process.argv[2], {runTests:false}); console.log(r.stats,r.errors,r.warnings); process.exitCode=Number(r.errors.length>0)' "$canon_engine" "$stage"
```
