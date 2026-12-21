# Research roadmap

Follow the results. Advance a project when its current scope is understood, and pause to investigate gaps that could invalidate the next comparison. The [Definition of Done](done.md) records the research acceptance criteria.

## Sequence of experiments

| Stage | Subject and change | Evidence to collect |
| --- | --- | --- |
| 1. Make the loop visible | Give the Canon homepage a small interactive example of changing a rule and checking both changed and preserved behaviour. Rebuild the page from its revised definition. | Exercise both rule versions with the same inputs, alongside the live site's existing content and keyboard checks. The [two-site pack trial](external/definition-packs/README.md) already provides a small example of a shared change applied deterministically. |
| 2. Move beyond a website | The [stock tally trial](external/stock-tally/README.md) used the draft Node pack for a small structured-input command and reused the same definition in Python. Its second revision adds CSV and specifies when oversized streams are rejected. | Both runtimes passed both revisions' checks under Linux. Run the Node pack on another project to test which packaging rules transfer. |
| 3. Capture an existing project | Pick a bounded slice of an open-source project with a compatible license, a stable public interface and usable reference cases. Compare a small library or CLI with an existing UI slice such as the Harbour queue. | Preserve the upstream revision and license, map the captured rules, then run separate success and failure comparisons. Keep the baseline and holdout cases outside the builder's input. Where independent execution is available, compare reconstruction from Canon with ordinary documentation or tests under matched budgets. |
| 4. Evolve a stateful application | Move from a small HTTP API to durable state and concurrent operations. Introduce a feature and a bug fix in separate rounds. Try replacing an implementation after the system has evolved. | Check restarts, retries, ordering, concurrent changes and failure responses, as well as normal flows. Keep the same declared behaviour checks across replacements. Record which knowledge the definition needed and which choices either implementation could make. |
| 5. Scale and compare | Move through roughly 25k and 50k source syntax tokens towards the agreed 100k target. Grow coupling and state as well as code size. | Record scoped structural coverage and semantic spot checks, agreement on the declared behaviours, model calls and tokens, rebuild time, review effort and observable cost. Use multiple builders and a conventional agent-led baseline. Preserve timeouts, rejected candidates and counterexamples. |

Continue the [Canon v0.1 release work](v0.1.md) alongside these trials. The reviewed engine candidate has exploratory evidence. Its independent rebuild, promotion and verified post-promotion change remain release work. The [baseline manifest](baseline.md) records both reproduced historical rounds, their scopes and replay commands.

## Where scaling stands

The [zoom trials](record.md) worked on stages 3 and 5 from two directions. Reading real code upwards gives exact definitions that rebuild it well, and their length grows with about the square root of the code. Starting from one page downwards gives very short definitions, because builders already supply most ordinary behaviour. The open question is how far the two can meet:

1. **Find the sentences that matter.** Take the exact definition of a Harbour area, remove rules in groups, rebuild, and see which removals change a behaviour anybody wants. Judge with held-back tests.
2. **Open Harbour from one page.** Write its top page and two levels below it, and reuse the areas already described.
3. **Let shared packs carry repeated rules.** The exact definitions repeat page markup, error and logging rules that belong in a pack.
4. **Compare builders.** Every zoom trial used one model vendor. Repeat a small one with another.

## Work from the definition

For an intended behaviour change, edit and review the relevant definition or pack first. Freeze its inputs, rebuild through Harbour or a deterministic tool, then run the separate checks for new and preserved behaviour. Accept a candidate against the definition and the declared evidence. If a rebuild diverges, classify the mismatch before revising anything. Clarify ambiguous intent in the definition. Correct a builder, renderer or evaluator when its existing contract already settles the matter. Keep each round's inputs and results so the next round starts with evidence.

## Review generality after each stage

- Keep product and stack assumptions in the project definition, its interface contract or a reusable pack. Before adding a core capability, reproduce the same need in a second different context or identify a concrete gap in Canon's own stated contract.
- Try a materially different project or runtime before treating a result as general. Inspect which rules transferred, which needed project-specific overrides and which only made sense for the first project. Track shared rules that are actually used and changes that propagate without duplicate edits.
- Compare both what changed and what had to stay stable. Review link semantics and held-back behaviour as well as coverage. Escalate size or complexity after the results support a meaningful next experiment. Publish enough evidence to see where the workflow gets harder.

## Open problems from round two

- CSS reconstruction stack exhaustion at deep nesting; define the intended resource/depth contract before attempting another rewrite.
- Structurally valid but semantically swapped anchors evade audit.
- Signed-zero clamp counterexample.
- Semver mapping is broad; three leaf evidence warnings remain.
- Independent author isolation and matched-budget control arms have not yet been demonstrated.
