# Round 2 freeze

Round 2 changes exactly one rule, `autop.empty`. The trim is now computed only for the emptiness test, and a non-empty input passes to the next stage as the exact original string, keeping its leading and trailing whitespace. Every other rule, the conventions, the interface and the framing are byte-identical to round 1. The diff is [definition/spec.diff](definition/spec.diff).

The change was written by the outer researcher from the round-1 classification, before any round-2 request. Round 1's candidate, evaluator, corpus, oracle outputs and results are unchanged; `../inputs.sha256` still verifies.

Hashes are in [inputs.sha256](inputs.sha256) (paths relative to this directory, plus the shared evaluator and oracle outputs one level up).
