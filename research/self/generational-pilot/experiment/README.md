# Canon generational pilot — 5 December 2026

This is a local, same-author exploratory experiment. Original code was visible to the implementer; no claim of independent reconstruction. Both engines remain separate. The frozen historical 97-line engine has not changed and is not replaced on main. Generation B is a candidate, not an accepted release.

## Design and results

- `definition/v1.json`: byte-identical frozen 14-node self-description from the prior self pilot. `definition/v2.json`: revised shared definition, with explicit `where` declaration order, complete reachability for cyclic invalid graphs, and API availability before CLI dispatch. The latter two are proposed changes of intended behaviour, not claims that A satisfies v2.
- `implementations/generation-001.cjs`: unchanged original engine. `implementations/attempt-001/lab.cjs`: initial same-author reconstruction; `implementations/generation-002/lab.cjs`: candidate after correcting order. The candidate traverses independently per origin rather than memoising partially visited closures; performance at scale has not been measured. Both use baseline Acorn; retain license. `subjects/A` and `subjects/B` use the same v2 specification, per-implementation mappings and trusted tests; symlinks to vendor keep Acorn outside recursive code discovery.
- `compare.cjs`: exact deep comparisons of structured results, not byte comparisons; CLI JSON parsed and runtime stack traces normalized. 46 observations: 7 historical programmatic audits, 7 root where queries, 28 modified clamp fixtures, one pin-byte comparison, why, audit and unknown command. Same-process tests may reuse cached fixture modules; existing evidence is synchronous and trusted; no process isolation is claimed. `compare-normalized.cjs` additionally removes the environment-specific Require stack from programmatic exceptions. Evidence reports contain temporary paths and therefore are not byte reproducible.
- Initial: 37/46 exact observations. Revised: 43/46 raw; 44/46 after removing Require stack paths. Six differences were root where query ordering, fixed by clarification. Two remaining cases are invalid cyclic graphs: A sometimes caches a partial closure, B retains all reachable known nodes; both reject cycles. B may report additional cycle diagnostics on disconnected components. `evidence/cycle-checks.json` records checks of the candidate's reachability on these cases. Missing evidence throws in both; raw error differs in module path. Exact versus semantic agreement are separate; do not claim 46/46 equivalence.
- `cross.cjs`: A and B each audit both A and B subject copies. For each subject, the report from the two auditors is deep-equal. All four audits map 100% of the scoped tokens and pass all seven linked test groups. A: 2265 tokens, 20 anchors. B: 2178 tokens, 19 anchors. These are first-pass semantic mappings, not proofs. Direct self CLI: A exits 1 (1/7), B exits 0 (7/7) because it exports before CLI dispatch. The prior CLI cycle is removed in B.
- No withheld/random corpus, stress benchmarks, independent review or independent reconstruction in this pilot. No promotion to production. The v2 definition remains underspecified, especially precise diagnostics, validation of malformed data and resource limits. Do not treat this pack as the whole research baseline.

## Reproduction

Extract the experiment directory alongside a `spec-graph-lab-v2` checkout (or use the existing repository's `lab/` directory as the explicit argument). POSIX shell, Node 22.16.0. Restore vendor symlinks if ZIP extractor materialises them as text: `implementations/generation-002/vendor` and `implementations/attempt-001/vendor` -> `../vendor`; `subjects/A/vendor` and `subjects/B/vendor` -> `../../implementations/vendor`. No dependency install required.

```
node compare.cjs /path/to/lab implementations/attempt-001/lab.cjs
node compare.cjs /path/to/lab
node compare-normalized.cjs /path/to/lab
node cross.cjs /path/to/lab
sha256sum -c frozen.sha256
```

Run only trusted lab specimens; cases.cjs executes arbitrary code by design. Run in disposable copies. Historical evidence is retained in `pilot/`; its README describes its original layout, not this pack's paths.

## Next gate

Give a fresh implementer ONLY the separate blind-input packet, not this experiment, not a repo link, not original source or tests. Freeze returned source before any comparison. Use the same harness plus separately designed, frozen validation inputs, review spec ambiguities, record all differences and revise only with justified intent. Repeat with a fresh implementer. Keep A as reference until an independent candidate passes the agreed acceptance gate. Decide proposed semantic changes explicitly. Adopt an accepted generation only after independent evidence and review.
