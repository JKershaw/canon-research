# v0.1 release candidate

The candidate engine is available under `canon/engine` in the staged v5 checkout at `296a268`. Use that checkout to reproduce the v5 evidence. Its basis is the [frozen exploratory C4 rebuild](../definition-led-rebuild/why-line-change/README.md). The engine carries a corrected provenance comment and one four-line guard enforcing the [frozen v5 definition](v5.spec.json). The historical C4 code and the [v4 definition](../definition-led-rebuild/why-line-change/v4.spec.json) remain intact.

## Why v5 requires an executable anchor

The [control](comment-anchor-control.json) puts one anchor over code and another over a comment. All five tokens are mapped, yet the definition linked only to the comment has no implementing token. C4 accepted that definition. Archived B rejected it. The v5 definition was committed first at `3167fdf`, making at least one complete token an explicit condition of acceptance. The staged engine adds that guard and a self-audit check that exercises the same failure.

## Candidate checks

| Check | Result |
|---|---|
| [Direct CLI self-audit](evidence/self-audit.json) | 14 definitions, 24 anchors, 4,681 of 4,681 scoped tokens, 8/8 evidence groups, no diagnostics |
| [Reciprocal audit](evidence/compare.json) | Candidate and archived B each audit both declared subjects with full coverage and 8/8 or 7/7 linked groups for the respective subject |
| [Reconstruction acceptance](evidence/acceptance.json) and [three-node graph oracle](evidence/graph.json) | 11/11 and 512/512 |
| [Definition-first line change](evidence/line-acceptance.json) | Valid blank lines pass. Lines past the file end report a query error and fail |
| [Supplemental query check](evidence/query-errors.json) | `why` returns audit errors and a nonzero exit status |
| [Historical comparison](evidence/historical.json) | All seven historical audit reports agree apart from equivalent semver warning wording. All seven valid root queries match. 18/46 expanded observations match exactly after path normalization |
| [Representative timing](evidence/compare.json) | 18.6 ms for archived v2 B, 17.2 ms for v5 candidate on the 11,590-token semver audit with evidence disabled, after three warmups, nine samples per engine |

The [candidate map](../../../canon/engine/map.json) links individual implementation ranges to the 14-node definition. Paths and traversal helpers belong to scope and closure, anchor validation and token accounting have separate ranges, and the exit status is mapped to the CLI. The [why trace](evidence/why-line-348.json) points from the out-of-range check to its rule. The [where trace](evidence/where-why.json) locates that rule's range. Repinning reproduced the map byte for byte. This is a reviewed draft map for structural and semantic inspection.

Archived B is a v2 engine with its own v2 self-description. It can audit the candidate and be audited by it. It predates the v4 query requirement, so the reciprocal audit is evidence about the mappings and the linked tests on each described subject. A second conforming v5 implementation remains a release gate.

## Compatibility and release review

- The independent v5 rebuild still needs a fresh tool-free run with only the exact two files below. The earlier C4 run remains exploratory because Claude Code added account and environment context.
- Review differences for absolute and missing-file `why` queries, `where` on a subject with other audit errors, duplicate scope entries, partially overlapping anchors, and whether malformed input produces a structured report or throws. Resolve what the contract promises before promoting an engine. Diagnostic wording and incidental paths are outside the agreed comparison criteria.
- Review the semantic map and the compatibility decisions, accept a second conforming implementation, then promote the chosen engine. Repeat a small definition-first change using the accepted engine. Tag only after reviewing the [release gates](../../v0.1.md).
- [Evaluator import PR #7](https://github.com/JKershaw/canon-research/pull/7) remains the reviewable import of the historical B and graph evidence.

## Frozen handoff

| Item | SHA-256 |
|---|---|
| Candidate source | `07cc09637b5961fe72603cc020c42490faa7b5228ccad4e536c71801056b647d` |
| v5 definition | `971aa94d1a6e3ee026bf00a5b2ade10bb1597724bab866f4ae485a8af90eecbe` |
| Unchanged [interface and dependency contract](../definition-led-rebuild/INSTRUCTIONS.md) | `5fad44269462403b77186588443883d2f6ab86c4a7e85e94279eec4b249e70a4` |
| Reconstruction ZIP containing only `spec.json` and `INSTRUCTIONS.md` | `bf15655bc405bb1ea16e70895efbfcb8bd45948afcbbe63bcc4d61514afcdfaf` |

## Replay

Use Node.js 22.16.0, the checkout's vendored Acorn 8.15.0, and a disposable evaluated copy of PR #7 at `be19f52902df394a029041422c09a7e513334538`. Set `CANON_EVALUATOR_TREE` to that directory. Then run from this repository root.

```sh
engine="$PWD/canon/engine/lab.cjs"
candidate_record="$PWD/research/self/v01-candidate"
tests="$PWD/research/self/definition-led-rebuild"
pilot="$CANON_EVALUATOR_TREE/research/self/generational-pilot"

node "$engine" audit canon/engine
python3 "$tests/acceptance.py" "$engine" node
python3 "$tests/why-line-change/acceptance.py" "$engine" node
python3 "$tests/query-errors.py" "$engine" node
node "$pilot/gate/graph-gate.cjs" "$engine"

# Use the capture adapter for archived nested CLI evidence in this Cloud sandbox.
export NODE_OPTIONS="--require=$candidate_record/file-stdout.cjs"
node "$candidate_record/compare.cjs" "$CANON_EVALUATOR_TREE"
node "$pilot/experiment/compare-normalized.cjs" "$CANON_EVALUATOR_TREE/lab" "$engine"
```
