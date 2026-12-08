# Durable state handoff trial

The [v4 definition](definition.md) uses the [durable-state pack](../../definition-packs/packs/durable-state-v1.md) through a single named state rule. The pack defines the shared handshake. Stock Tally supplies its logical state, the operator commands and a [compatibility description](adoption.md) of the actual v2 file and the earlier v1 file. The handoff snapshot carries totals and retry keys while leaving the live storage implementation open.

Harbour dispatch `6000b7b7-68df-4b9f-a912-46f919783fa6` returned the exact service bytes in one captured, tool-free Claude Opus 5.5 request. The harness supplied four additional context blocks. The receipt records 21,024 output tokens. The [builder packet](inputs.sha256) pins the definition and pack inputs. The [receipt](receipt.json) identifies exactly what was sent and received.

The [state check](evaluation.txt) passed on Node 24.22.3. The candidate loaded data written by v2 and preserved totals, filtering and retry decisions across restarts. Its export was read-only. Importing the portable snapshot into a fresh file gave the same observations after a restart. Unsupported or malformed state was refused and its bytes remained intact. The prior [v1](v1-regression.json), [v2](v2-regression.json) and [v3 filter](v3-regression.json) suites passed on the same candidate. The v3 report retains the original suite's labels. This checks a one-way upgrade and restart on a local filesystem.

Run from this directory with Node 24 and Python 3. The v2 and v3 regression commands additionally use Python Playwright and Chromium.

```sh
python3 check.py --fixture-only
python3 check.py
python3 replay-regression.py v1
python3 replay-regression.py v2
python3 replay-regression.py v3
```
