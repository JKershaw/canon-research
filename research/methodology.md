# Methodology

## Hypotheses

H1: A small deterministic graph and mapping engine can scale across systems without becoming an application framework.
H2: Specification refinement informed by differential tests transfers knowledge to fresh implementers, improving agreement.
H3: Canonical shared definitions reduce duplicated knowledge and change propagation costs.
H4: Canon-led maintenance can become economically competitive with ordinary agent-led development.

All remain provisional. The current lab supplies preliminary structural and same-author reconstruction evidence only.

## Experiment protocol

1. Freeze upstream revision, license, scoped source inventory, interface, environment, and intended versus observed behaviour.
2. Derive a specification with stable IDs and conceptual dependencies. Keep mapping separate. Record exact duplicate detection versus semantic review.
3. Audit scope, reachable mappings, anchors, stale fingerprints, cycles and code token coverage. Review sampled and adversarial semantic links independently.
4. Freeze the specification and implement a reconstruction. For the independent arm use fresh isolated sessions; no oracle source, previous reconstruction, mapping or evaluator artefacts.
5. Compare results against the oracle using a fixed development corpus and separate held-back corpus. Count mismatches per input and observation class; include errors, effects, ordering, state sequences and resource constraints as applicable.
6. Classify discrepancies as specification omissions or ambiguity, implementation defects, allowed variation or intentional deviations, evaluator defects, or unresolved differences. Count each class against the declared set of observations. Record the general rule that settles a consequential gap. Revise and retain history.
7. Repeat with fresh reconstruction authors, and compare against baseline arms given ordinary documentation and/or tests with matched budgets. Do not reuse exposed holdouts as independent validation.
8. Record source/spec sizes, mapping counts and overlap, machine runtime, agent/model/version and costs, accuracy and stress failures. Track time spent generating maps and human time spent reviewing them separately. Record meaningful mapping errors found in a reviewed sample. Preserve scripts, seeds, outputs and counterexamples.

## Principles

No duplicated canonical definitions by intent; paraphrase duplication is a review problem, not solved by exact matching. Specification dependencies express conceptual composition, not necessarily the runtime call graph. Code can satisfy several rules and one rule can span several code fragments. Explicitly distinguish desired behaviour from accidental reference behaviour. A coverage score is not a proof. Prioritise simple machinery and falsifiable experiments; do not conflate lines, syntax tokens and model tokens.

## Scale and cost

Measure size, coupling, state, concurrency, environment and change independently. Report timeouts and censored outcomes, not just successes. Use repeated trials to distinguish specification improvement from model sampling variance. Compare same-interface, same-budget arms with predefined metrics. Make no general economic claim from a single library or agent.
