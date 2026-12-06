# Stock tally

A portable inventory-log CLI for the [cross-project roadmap](../../roadmap.md). The application definition is shared by Node and Python. The Node arm consumes the [draft Node app pack](../definition-packs/packs/node-app-draft.md) and a concrete runtime contract. The Python arm uses its own runtime contract. Both use standard libraries. The Node package metadata and its smoke test belong to the evaluation setup and the builder returns only the CLI source.

The first round checks grouping, numeric totals, deterministic order and predictable rejection through the real command line. Once the baseline is evaluated, a feature revision will add CSV as an opt-in output mode while preserving the JSON command and its errors. Evaluate both runtimes with the same frozen definition and separately written cases. Pass the definition, runtime contract and relevant pack to the builder. Keep the evaluator, previous candidates and expected outputs outside the request.
