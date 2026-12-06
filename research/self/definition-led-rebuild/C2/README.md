# Exploratory C2

Harbour dispatch `e9335ae1-6a2a-476c-9fb1-c25b220e2a55` returned this implementation on 6 December 2026. It used one fresh tool-free Claude Opus 5.5 request with the frozen inputs verbatim. Claude Code added account and environment context. The runner reported 13,799 output tokens, including 5,352 thinking tokens, and approximately $0.30 at list rates.

- Frozen packet SHA-256 `41ac6c95d68171e77d91dd0eb8b967702d5a2aed86301e06e4d86ca705696e42`.
- Source SHA-256 `5a93ad003b65e269aef6366afc0bf7f1f4d4c3164cf971d61920694f439b1dfc`. The evaluator verified the exact 16,355 bytes before testing.
- Node.js 22.16.0 and Acorn 8.15.0. The historical comparator used the same regular-file child-output capture that was verified against archived B during the C1 replay.

C2 passed all [11 frozen acceptance checks](acceptance.json), all [512 three-node graph cases](graph.json), and all seven historical root `where` queries. Each historical audit report agrees with the baseline after accounting for closure order and the wording of the same semver warnings. The [full historical comparison](historical.json) matched 13 of 46 exactly after normalizing exception paths. Invalid-input differences include diagnostic wording, acceptance of zero-token anchors, and what status or report a failed read or parse produces.

The [supplemental query probe](query-errors.json) builds an otherwise-valid historical clamp subject with one extra unmapped line. C2's `audit` exits 1. Its `why` prints the same audit error but exits 0. This conflicts with the frozen CLI rule to report errors with nonzero status. `where` also exits 0, while archived B exits 1. The `where` result is an array with no error field, so the policy for unrelated audit errors should be reviewed separately from the explicit `why` failure.

Keep the source frozen and retry from the same input without reporting these results to the implementer. The focused acceptance result alone does not establish interchangeability.
