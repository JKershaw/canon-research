# Exploratory C3

Harbour dispatch `2c612f2d-2001-4fa6-b019-6fc91a327a1d` returned one fresh implementation from the exact same v3 packet as C2. The identifier for this dispatch is recorded alongside the frozen result in Harbour. The runner used a fresh tool-free Claude Opus 5.5 request, with the two inputs verbatim and the known Claude Code account and environment context. It reported 12,447 output tokens, including 4,271 thinking tokens, and approximately $0.27 at list rates.

- Frozen packet SHA-256 `41ac6c95d68171e77d91dd0eb8b967702d5a2aed86301e06e4d86ca705696e42`.
- Source SHA-256 `4c224e0bc98233277db62beda6171eb921f05d0d8f1041783297e3dd275e46fa`. The evaluator verified 15,789 exact bytes before execution.
- Node.js 22.16.0 and Acorn 8.15.0.

C3 passed all [11 frozen checks](acceptance.json), all [512 cases in the graph oracle](graph.json) and the [supplemental query probe](query-errors.json). It emits the audit error and exits 1 for the previously missed `why` case. The [historical comparator](historical.json) matched 13/46 exactly after path normalization. All seven historical audit reports agreed after accounting for closure order and equivalent semver warning wording. All seven root `where` results matched exactly.

C3 still exits 0 when `where` finds a known ID in a subject with unrelated audit errors. Archived B exits 1. The intended status for a query whose array output has no audit-error field remains a review item. Other historical invalid-input differences include anchor edge cases and diagnostics. C3 is the experimental baseline for a small definition-first change. The independent reconstruction, semantic mapping and reciprocal audits, wider behavioural review, and promotion gates remain open.
