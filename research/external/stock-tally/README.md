# Stock tally

A portable inventory-log CLI for the [cross-project roadmap](../../roadmap.md). The application definition is shared by Node and Python. The Node arm consumes the [draft Node app pack](../definition-packs/packs/node-app-draft.md) and a concrete runtime contract. The Python arm uses its own runtime contract. Both use standard libraries. The Node package metadata and its smoke test belong to the evaluation setup and the builder returns only the CLI source.

## Results

| Definition | Node | Python | Observed change |
| --- | --- | --- | --- |
| [v1](v1/definition.md), frozen at `4bd1a90` | 64/64 | 64/64 | The two builds agreed on all declared console observations. [Evaluation](v1/evaluation.json) |
| [v2](v2/definition.md), frozen at `c5dd1de` | 72/72 | 72/72 | Both rebuilt commands add opt-in CSV, preserve existing JSON results and error behaviour, and reject oversized open input before EOF. [Evaluation](v2/evaluation.json) |

The [open-input probe](v1/open-limit.json) gave v1 65,537 bytes and kept stdin open. Python reported the size error before EOF. Node waited for EOF and then reported the same error. The original definition specified the byte limit and diagnostic and left the timing open. The revision made rejection before EOF part of the contract. The v2 evaluator also checks that exactly 65,536 bytes still require EOF.

| Build | Harbour dispatch | Captured completion tokens | Receipt |
| --- | --- | ---: | --- |
| v1 Node | `a0d71150-fe5b-445b-93ca-4ca61bbfeceb` | 2,047 | [Receipt](v1/node/receipt.json) |
| v1 Python | `97f5b935-783a-4718-a9d6-e34e23a26a62` | 1,653 | [Receipt](v1/python/receipt.json) |
| v2 Node | `a4c5f5b3-9861-4fef-8636-62aeddd2b2ac` | 2,816 | [Receipt](v2/node/receipt.json) |
| v2 Python | `c37e486d-cd8e-4628-bf8c-8bc1d8f5a16a` | 2,028 | [Receipt](v2/python/receipt.json) |

Each runtime received the same application definition, its own runtime contract and, for Node, the Node app pack. The requests used `claude-opus-5-5` with tools disabled and no previous messages. They carried four additional Claude Code context blocks per receipt and count as exploratory. Only the inner response tokens were measured.

The application rules transferred without runtime-specific overrides. Node used Promise and stream APIs and Python used synchronous file-descriptor reads. The Node pack's dependency and normal entry-point rules were exercised with the same separately maintained package files for both revisions. One smoke runner attempt captured empty output from Node's `spawnSync` pipe descriptors in this environment, including with a trivial stdin reader. The smoke test uses ordinary file descriptors, and piped input was exercised separately through the CLI and `npm start`. We measured observable agreement under Linux, with no source maps, full behavioural equivalence or independent rebuild claim for this trial.

## Replay

From this directory, run with Node 24 and Python 3.12 on Linux. The evaluator uses seed `13246502`, a 3-second process bound for each finite input, and a 750 ms observation interval after delivering all bytes to the open-input probe.

```sh
sha256sum -c v1/inputs.sha256
sha256sum -c v2/inputs.sha256
python3 check.py v1
python3 check.py v1 --probe-open-limit
python3 check.py v2

trial=$(mktemp -d)
cp runtimes/node/package.json runtimes/node/smoke.test.cjs v2/node/stock-tally.cjs "$trial/"
(cd "$trial" && npm --silent test && printf '%s\n' '["a","1"]' | npm --silent start -- --format=csv)
```
