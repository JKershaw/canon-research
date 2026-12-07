# Stock service v2

This exploratory rebuild composes the [v1 service](../definition.md), the [retry and UI rules](definition.md), existing inventory rules, the Node app pack and the editorial style pack. The [frozen inputs](inputs.sha256) identify the exact revisions. The operator rendered the stylesheet from the existing palette using the shared deterministic renderer. Harbour dispatch `0e73a9ce-5d48-441f-b7af-8bdb1811a4c3` returned the service in one tool-free Claude Opus request. The receipt records 11,704 output tokens and four additional harness context blocks. [Receipt](receipt.json)

The new service opened a state file written by the accepted v1 service. It kept original totals, accepted concurrent repeats of one adjustment as a single change, and preserved that guarantee after forced process restarts. The browser exercised submission, retry and conflict at 320 CSS pixels using the generated theme. The original four service scenarios also passed against the new source on Node v24.22.3. The evaluation covers a one-way upgrade and process restarts. [New scenarios](evaluation.json) · [v1 regression report](v1-regression.json)

To try it locally with a new inventory, run from this directory with Node 24. Open the printed port on `127.0.0.1`. Use an adjustment ID again to retry the same submission. Use a fresh ID to add a new adjustment.

```sh
trial=$(mktemp -d)
PORT=0 STOCK_FILE="$trial/stock.json" npm --silent start
```

To replay the combined browser and API check, run `npm --silent test` with Python Playwright and Chromium installed at `/usr/bin/chromium`.
