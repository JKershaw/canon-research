# Round 2 — reconstruction as a specification test

## Reproduce

Requires Node.js 22 (tested on v22.16.0). No external dependencies or network required. Run from the extracted directory:

```sh
node lab.cjs audit examples/05-css
node lab.cjs audit examples/06-semver
node lab.cjs audit examples/07-css-recreated
sha256sum -c reconstruction/css/frozen.sha256
HOLDOUT=1 node reconstruction/css/compare.cjs v1 v2 v3
node reconstruction/css/depth.cjs
node build-explorer.cjs
```

`explorer.html` is the offline graph browser for all seven mappings. It shows audit evidence, not live tests. The browser JS was syntax-checked but not exercised in a live browser. Original package JS files are byte-identical to local installed dependencies; licenses and original package metadata are included. The CSS example covers all runtime JS (not declarations, upstream tests or documentation). Semver covers 47 runtime library JS files, excluding the CLI, docs, package metadata and upstream tests. See `upstream-source-manifest.json` for SHA-256 hashes. Historical package versions are experimental subjects, not dependency recommendations.

## CSS reconstruction

The same assistant saw the upstream source, wrote the initial specification and authored all three reconstruction revisions. This is not a blinded independent reconstruction, nor an LLM benchmark. The reconstruction uses recursive descent rather than an explicit stack. No model runtime is part of the deterministic engine. `reconstruction/css/specs/` retains each spec version; `v1.cjs`, `v2.cjs`, `v3.cjs` retain each implementation. Revision 3 is also mapped separately in example 07 against the byte-identical final specification from example 05. Line ranges are coarse for dense reconstructed code; overlap is not semantic proof. The 42.4% token reduction is not a claim about readability or performance.

Development corpus: exhaustive strings of length 0–4 over 11 characters plus 10,000 seeded draws composed from mixed CSS fragments, deduplicated. Holdout: 10,000 different-seed draws of the same fragment generator, deduplicated and stripped of all development inputs. Revisions and comparator were hashed before running holdout. The input generator was visible to the author; this is a held-back input set, not an independently chosen population. Each parser input compares trees (including positions), serialization, preorder/postorder, pruning and custom callback order. Mismatch counts are per input, not per field. The separate numeric-unit suite has 3,012 cases, with repeated inputs possible; all three revisions match all of them. Results include representative counterexamples and counts by differing field; those counts can overlap.

| Revision | Development differences / 24,762 | Holdout differences / 8,334 |
|---|---:|---:|
| v1 | 19,035 | 7,275 |
| v2 | 1,703 | 786 |
| v3 | 0 | 0 |

The changes describe general behaviours, not case-specific memorization: reverse callback visitation, terminal escape offsets, overlapping comment delimiter, synthetic closing delimiter effect on parent offsets, root-state whitespace before slash, unclosed URL trailing whitespace. These were observed behaviours of this version, not a recommendation to preserve every upstream quirk. Some initial prose was incomplete or incorrect, and some mismatches were implementation errors. The experiment changes both prose and implementation, and cannot isolate the effect of prose alone. The final spec does not fully describe every input type, callback mutation, error, resource bound or environment. The limited evidence suite cannot establish full equivalence.

### Stress counterexample

After the main corpus, a separate parse-only stress test uses 100, 1,000, 2,000, 5,000 and 10,000 nested parentheses. The upstream parser returns the expected depth at all five; the recursive reconstruction reaches 2,000 but throws a RangeError at 5,000 and 10,000 in the tested runtime. The threshold may vary by runtime and stack settings. This does not test the upstream walker/stringifier at these depths. Keep this as an unresolved counterexample, rather than treating zero mismatches on the ordinary corpus as equivalence. A future specification can define the supported depth and resource constraints, then reconstruction should be re-tested.

## Semver scaling

The original 97-line audit engine is unchanged. The new 81-node specification contains 77 anchors across 47 files, covering 11,590 of 11,590 source tokens. It is a first-pass source-derived map; many small helpers have one whole-file anchor, and large functions have broad behavioural clauses. Semantic dependency edges represent conceptual decomposition and reuse, not every import or call. Direct anchors form a mostly disjoint partition (zero shared tokens), unlike the CSS map. Do not treat that as evidence of zero shared behaviour. Eight authored smoke test groups pass, with three leaf evidence warnings (exports, constants, debug); the suite does not individually assert every linked definition. No full semver recreation or independently verified specification was attempted. Further decomposition and a reconstruction of a bounded version or range subsystem are natural next experiments.

## Suggested methodology

Maintain a canonical spec, version-specific mapping, implementation and evidence. Compare observations under a stable, documented input population. Cluster differences by general cause; decide whether to clarify intended behaviour, fix reconstruction, or explicitly reject an accidental upstream quirk. Retain previous revisions and counterexamples. Run the entire regression suite, then a new independent corpus and resource/stress tests. For real independent reconstruction, isolate the author from source, tests with expected results and mapping; supply only the frozen specification and interface/environment contract. Keep source and oracle in a separate evaluator. Track specification size and change cost, human review, implementation size, mismatches by observation class, and resource constraints. Mapping coverage alone is not behavioural progress.
