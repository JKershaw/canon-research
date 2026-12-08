# Persistent stock service

The [service definition](definition.md) reuses the stock tally record and totals rules. The [frozen inputs](inputs.sha256) include those unchanged rules, the Node app pack and the [runtime contract](runtime.md). Harbour dispatch `8ceb1c18-2761-4f55-9e39-1d37fa31c484` returned the exact `service.cjs` bytes in one tool-free Claude request. The harness added context, so this was an exploratory build. [Receipt](receipt.json)

On Node 24.22.3, the separate check passed all four scenarios. It verified inventory grouping and totals across forced process stops, rejected invalid requests without changing durable state, and recovered all six acknowledged concurrent updates after another restart. This is a local process-restart test. Each valid submission still counts separately. [Results](evaluation.json)

Run `npm --silent test` from this directory with Node 24 and Python 3. The check uses a temporary state file and a loopback port assigned by the operating system.

The next generation adds retry-safe adjustments and a browser UI over the existing inventory. [Stock service v2](v2/README.md)

The first operator handoff built a stock-code filter and exposed a v2-to-v3 storage contract gap. [Stock service v3 trial](v3/README.md)

The next trial uses a reusable pack for durable state and a portable handoff. [Stock service v4 definition and checks](v4/README.md)
