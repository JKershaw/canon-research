# Canon v0.1 evaluator evidence

Imported from the 5 December 2026 evaluator handover. This directory contains previous implementations, maps, expected observations and held-back evaluator material. Give the independent implementer only the separate frozen definition and interface contract.

- [`experiment/`](experiment/) contains the historical pilot and its first attempt, revised candidate, subject mappings, original outputs, failures, Acorn distribution and license. The four vendor symlinks retain their original targets.
- [`gate/`](gate/) contains the untouched [generational pilot ZIP](gate/canon-generational-pilot.zip), the [evaluator handover](gate/README.md), the exhaustive graph script and its original results.
- The supplied `canon-v01-evaluator.zip` had SHA-256 `2c023e2d2847909543c02411a6d5d5a2ad941f85d533ee4ae4511d7194546fda`. The extracted gate and pilot passed all 7 and 8 entries in their respective manifests. The separate implementer packet's `spec.json` was byte-identical to the repository's [frozen candidate definition](../../../canon/definition/spec.json).
- The archived generation A, v2 definition, Acorn distribution, license and version marker were byte-identical to their counterparts in Canon at `8508dad1d3336cf2aa2bb36348e2d7674538fa02`. Both baseline ZIPs and all 115 files in the archived second-round lab matched the [baseline manifest](../../baseline.md).

## Import replay

The replay ran on Linux x86-64 with Node.js 22.16.0, V8 `12.4.254.21-node.26` and a 60-second timeout for each script. All seven historical audits agreed. The initial attempt matched 37/46 comparisons, the revised candidate matched 43/46 raw and 44/46 normalized. The comparison names, outcomes and difference fields reproduced. The mutual audit and both graph reports reproduced byte for byte. All four mutual audits passed 7/7 linked test groups and covered all scoped tokens. Direct CLI self-audit exited 1 with 1/7 groups passing for A and exited 0 with 7/7 passing for B. A met the graph gate in 200/512 cases and B in 512/512. [Pilot replay results](experiment/evidence/) · [Graph A](gate/graph-A.json) · [Graph B](gate/graph-B.json)

An initial sandboxed replay produced empty output from Node's child-process pipes and reported `spawnSync … EPERM`. This made the initial comparison count misleading and stopped the mutual audit. A direct CLI invocation produced valid JSON. The replay above used a process configuration that allowed the subprocess pipes and ran the same historical scripts, fixtures and runtime.

Run the replay from this directory on a POSIX system with Node.js 22.16.0, `timeout` and `sha256sum`. The graph A exit status of 1 is the recorded failure. Raw comparison reports contain temporary paths.

```sh
set -eu
repo=$(git rev-parse --show-toplevel)
replay=$(mktemp -d)
cp -a experiment gate "$replay/"
cp -a "$repo/lab" "$replay/baseline-lab"
mkdir "$replay/tmp"
export TMPDIR="$replay/tmp"

(
  cd "$replay/experiment"
  sha256sum -c frozen.sha256
  timeout 60s node compare.cjs "$replay/baseline-lab" implementations/attempt-001/lab.cjs > "$replay/initial.json"
  timeout 60s node compare.cjs "$replay/baseline-lab" > "$replay/revised-raw.json"
  timeout 60s node compare-normalized.cjs "$replay/baseline-lab" > "$replay/revised-normalized.json"
  timeout 60s node cross.cjs "$replay/baseline-lab" > "$replay/cross.json"
)

(
  cd "$replay/gate"
  sha256sum -c frozen.sha256
  status=0
  timeout 60s node graph-gate.cjs "$replay/experiment/implementations/generation-001.cjs" > "$replay/graph-A.json" || status=$?
  test "$status" -eq 1
  timeout 60s node graph-gate.cjs "$replay/experiment/implementations/generation-002/lab.cjs" > "$replay/graph-B.json"
  cmp replay-cross.json "$replay/cross.json"
  cmp graph-A.json "$replay/graph-A.json"
  cmp graph-B.json "$replay/graph-B.json"
)
```
