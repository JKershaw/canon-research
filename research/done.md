# Canon — Definition of Done

Agreed 5 December 2026.

Canon is investigating whether knowledge of a software system can persist independently of its implementation. There are two distinct completion criteria: one for a canon of an individual system, and one for the research programme.

## 1. Completion of an individual canon

Declare the system, version, scope, operating environment and acceptable behaviour before evaluating completion.

| Criterion | Acceptance condition |
|---|---|
| Specification coverage | Every behavioural definition is implemented, directly or through its constituent definitions. |
| Implementation coverage | Every in-scope piece of implementation is accounted for by the specification. |
| Referential integrity | All references resolve and are current for the declared implementation revision. |
| Canonicality | Each concept is defined once; shared concepts are referenced rather than repeated. |
| Semantic accuracy | The referenced code actually satisfies the definitions it is mapped to. |
| Behavioural agreement | Reconstructed software satisfies the specification across the agreed evaluation domain, including relevant failures, effects and constraints. |
| Independence | A fresh agent can recreate an acceptable implementation from the canon and declared interface/environment contract without access to the original implementation. |

The first three are structural checks; they do not establish semantic correctness. Exact duplicate detection is not evidence of semantic canonicality. Finite behavioural tests do not prove equivalence. Record the evidence, scope, remaining uncertainty and any intentional deviations.

**A specification is operationally complete when the original implementation is no longer necessary to recreate an acceptable implementation of the system.**

This is a scoped, evidence-based judgement, not a claim that all conceivable behaviour has been exhaustively proven. Subsequent discoveries or requirement changes may reopen the canon.

## 2. Completion of Canon as a research programme

Demonstrate five capabilities:

1. **Capture:** take existing software and produce a complete, traversable specification and implementation mapping.
2. **Reconstruct:** give only the specification and agreed interface/environment contract to a fresh agent and produce an acceptably equivalent implementation.
3. **Converge:** repeatedly refine the specification using discovered differences and demonstrate improved independent reconstruction accuracy across generations.
4. **Evolve:** change requirements, update the specification and implementation, and preserve unaffected behaviour without accumulating duplicated knowledge.
5. **Scale:** demonstrate these properties on substantial, interconnected, stateful software and measure the cost and effort required.

## 3. Agreed research milestones

| Measure | Target |
|---|---|
| Codebase size | At least 100,000 source syntax tokens. |
| Structural coverage | 100% of the declared scope. |
| Reconstruction | Multiple independent agents produce acceptable implementations. |
| Behavioural differences | Zero unexplained differences within a substantial, agreed evaluation domain. |
| Complexity | Successful experiments involving state, persistence, concurrency and external interfaces. |
| Evolution | Multiple rounds of genuine feature changes and bug fixes. |
| Economics | Measured comparison against conventional agent-led development. |
| Reproducibility | Independent researchers can repeat the experiments. |

Use the [research methodology](methodology.md) to define concrete experimental scopes, controls, metrics and acceptance domains before evaluating results. Measure size separately from behavioural complexity. Report negative results, unresolved differences and resource limits rather than narrowing scope retrospectively to claim success.

The targets describe a successful demonstration of Canon. Research may also reach a valid conclusion by establishing where the hypothesis fails or ceases to be practical. Economic superiority is not a prerequisite to completing the research; discovering where the method is uneconomical is a useful finding.

## 4. The ultimate experiment: continued development

Start with an existing application. Extract its canon and mapping. Preserve its original implementation as research evidence, but remove reconstruction agents' access to it. Recreate the application from the canon, evaluate it against the agreed contract, and then continue developing the reconstructed application.

Add features, fix bugs, change requirements and replace components. Retain evidence and keep the canon authoritative. Reconstruct again after the system has evolved.

The demonstration succeeds if the application can continue to evolve successfully while its knowledge remains in the canon rather than depending on preservation of a particular implementation.

## 5. The deliverable

A validated method of developing and maintaining software, with reproducible evidence of its capabilities and limitations. There is no requirement to build a platform, a bespoke language, an agent framework or a dedicated UI. Keep the deterministic machinery minimal until an experiment demonstrates a need for change.

**Canon is done when the implementation of a software system can become disposable without losing the knowledge of what that system is.**
