# Research roadmap

Proposed sequence, subject to evidence and review. Avoid building unnecessary infrastructure. The [Definition of Done](done.md) records the agreed research acceptance criteria.

1. **Baseline preservation.** Both original archives and the extracted second-round lab are in the repository. Archive hashes, both rounds' audits, comparisons and known failures were verified. See the [baseline manifest](baseline.md) for results and replay commands.
2. **Larger structural mapping.** Extend to approximately 25k, 50k and 100k source-token scopes where practical. Use existing licensed code and document selection, coupling, mapping granularity, time and review burden. Do not optimise the engine until a bottleneck is measured.
3. **Independent reconstruction.** Start with a bounded Semver subsystem and the CSS parser. Freeze spec, scope and evaluator; use isolated agents and repeated trials per revision. Compare documentation-only and spec arms, with matched budgets. Preserve all attempts.
4. **Complexity beyond size.** Use stateful caches, event emitters, asynchronous queues and persistent systems. Compare sequences and observable side effects, not just single-function outputs.
5. **Application slices.** Progress to HTTP API, persistence and cross-module invariants, then complete bounded applications. Use public or expressly authorised code only.
6. **Evolution.** Introduce changes to intended behaviour, track spec and mapping maintenance, review burden and regression accuracy. Compare alternative implementations and ordinary agent-led maintenance.
7. **Economics and synthesis.** Compare total costs, human time, accuracy, transfer across agents, and maintenance effort. Record failure regimes as well as successes.

## Open problems from round two

- CSS reconstruction stack exhaustion at deep nesting; define the intended resource/depth contract before attempting another rewrite.
- Structurally valid but semantically swapped anchors evade audit.
- Signed-zero clamp counterexample.
- Semver mapping is broad; three leaf evidence warnings remain.
- Independent author isolation and matched-budget control arms have not yet been demonstrated.
