# Definition-first change to why

C3, the [exploratory baseline](../C3/README.md), treats a query on a valid blank line and a query past the end of the same file as the same empty success. This makes an invalid input indistinguishable from a valid line with no mapped definition.

The [v4 definition](../../../../canon/definition/spec.json) requires `why` to report a query error and exit nonzero for an out-of-range line in a readable scoped file. It preserves success for valid blank lines, including the terminal empty line counted by fingerprinting. The `why` result still has the same three fields. The change is confined to the `why` rule.

## Frozen before rebuilding

| Input | SHA-256 |
|---|---|
| v4 definition | `e7f0d7ccde3eeda81dafae6c9c084b10e13118b46f877c945ddc8921e048e7c4` |
| Packet with the unchanged interface contract | `5b1a62a6b8a8e4b10d166528fef5dd9aa5d33475f7ce3e022b3ba3f57d3f1ea7` |
| New acceptance probe | `72a9940c96903e8cf40f81a92667dd16fc6b98455f6ad82f5c67bcdd71d80237` |

The [probe](acceptance.py) invokes the CLI on an anchored line, two valid blank lines and two nonexistent lines. The [C3 control](C3-control.json) returns success for all five queries and fails this new probe. Run it as `python3 acceptance.py /absolute/path/to/lab.cjs node` on Node.js 22.16.0 with Acorn 8.15.0 available beside the engine. The [v3 checkpoint](../README.md) remains a regression condition. Only the v4 definition and the interface contract go into the fresh reconstruction request.

## Result

Harbour dispatch `73161a11-87d2-4c73-a725-9ab74cee8fde` returned [C4's source](C4/lab.cjs) from one fresh Claude Opus 5.5 request. The request carried both frozen inputs verbatim and the known Claude Code account and environment context. Source SHA-256 was `f63d94b301cf4b7f832e49e1d7c70424984ca7a25b328af0b9e7119f6094ffac`; the evaluator verified all 16,125 bytes before execution. The runner reported 15,151 output tokens, including 6,719 thinking tokens, and approximately $0.33 at list rates.

C4 passed the [line-range probe](C4/line-acceptance.json). It still found the owner of the mapped line and gave empty successful results for both existing blank lines. It returned query errors and a nonzero exit status for both out-of-range lines. The previous C3 control gave empty success for those out-of-range lines.

C4 also passed [all 11 frozen acceptance checks](C4/acceptance.json), [all 512 graph cases](C4/graph.json), and the [supplemental why exit-status probe](C4/query-errors.json). The [historical comparison](C4/historical.json) matched 18/46 observations exactly after path normalization. All seven historical audits matched apart from equivalent semver warning wording. All seven root `where` queries matched.

## Remaining compatibility questions

The same relative scoped query returns the same result in C3 and C4. The [path probe](C4/query-paths.json) found that C4 rejects an absolute path to that same file and rejects a missing relative file, where C3 gave successful results. The definition leaves these forms open. C3 and C4 also both succeed on a `where` query with unrelated audit errors, unlike archived B. Keep these as explicit review items before choosing a working replacement.

This is one observed transfer of a changed requirement through a fresh rebuild. The independent reconstruction, semantic mapping, reciprocal audits and release review still apply.
