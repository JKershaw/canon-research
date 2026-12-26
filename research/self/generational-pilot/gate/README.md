# Canon v0.1 — evaluator handover (5 December 2026)

**This package is for the evaluator, not the independent implementer.** It contains reference implementations, historical evidence and tests. Do not give it to the fresh reconstruction session.

Repository: https://github.com/JKershaw/canon-research
The definition and release gate are committed on main in commit 8508dad1d3336cf2aa2bb36348e2d7674538fa02 (`canon/definition/spec.json`, `research/v0.1.md`). The definition is the frozen v2 candidate, not yet accepted. The original lab remains untouched. The pilot and gate evidence are not yet imported.

## Independent reconstruction (separate session)

Give a fresh isolated session only `canon-independent-input.zip`, with memory/personalization and repository access disabled, no previous context. Do not mention this repository or provide this evaluator bundle. Ask it to read INSTRUCTIONS.md and return lab.cjs plus assumptions, model and cost metadata if available. Freeze that response before accessing evaluation results. Record isolation limitations; do not call a reconstruction independent if these constraints cannot be met. Public training exposure cannot be excluded, but no reference may be supplied or retrieved during reconstruction.

## Evaluate and preserve

Once the independent implementation is returned, use a separate evaluator session with this package and repository access. Read AGENTS.md and research/v0.1.md. Verify `frozen.sha256`, and unpack `canon-generational-pilot.zip` in a disposable directory (restore symlinks as documented in its README). Use the repository's historical lab as the fixture source. The independent candidate needs Acorn 8.15.0 at `./vendor/acorn.cjs` per the frozen contract. Freeze returned source and its provenance. Run only trusted specimens and review candidate code before executing. Keep all results, including failures.

- Replay the pilot's exact and normalized comparisons and mutual audits. Preserve raw output, and separate intentional deviations from actual defects. Review the candidate's behavior against the definition, not only the reference. Exact diagnostic order on invalid graphs is not normative.
- Run `node graph-gate.cjs /absolute/path/to/candidate/lab.cjs` from this package. The gate tests all 512 directed 3-node graphs against a mathematical reachability oracle. It requires complete known closure, correct accept/reject outcome, expected coverage and evidence-disabled behavior. It deliberately does not test arbitrary graph sizes or exact error strings. The prior A/B results are included. It was authored after viewing both engines, but frozen before receiving the independent candidate.
- Review remaining gaps and build separately frozen additional validation only where needed. Inspect mappings semantically, test direct self-CLI, measure representative performance, record explicit acceptance of the two proposed changes (cyclic closure and API-before-CLI). The reference A is not fully conformant to v2. The desired demonstration is at least two conformant implementations, not merely matching A.
- If the independent attempt fails, classify differences, improve the definition where missing, and provide only the new frozen definition/contract to another isolated implementer. Do not inflate the core. Do not silently change the definition to match a candidate.
- Import the untouched generational-pilot ZIP and evidence to a clearly labelled research experiment directory (e.g. `research/self/generational-pilot/`), preserving symlinks, source/licences, checksums, and failed attempts. Keep original lab files unmodified. Verify remote state. Do not tag v0.1 before all gates in `research/v0.1.md` are met, including promotion and a subsequent small definition-led improvement. If you cannot meet them, report the precise blockers and retain evidence.

## Local replay

Node 22.16.0. All eight frozen pilot hashes matched; replay yielded 44/46 normalized comparisons, 7/7 historical audit reports, all four mutual audits with 7/7 linked tests and complete token coverage, and expected direct self-CLI failure A/pass B. The new graph gate yields A 200/512, B 512/512; original failures are incomplete closure on invalid graphs. All valid rooted acyclic three-node graphs pass both. Neither candidate code nor the definition was changed for this gate. No independent author, performance study, promotion, or post-promotion change has occurred yet. The graph gate is external experimental test code, not a new core feature.
