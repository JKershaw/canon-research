# If we lost the code

Imagine the code for a checkout has disappeared. We still know that delivery is free on baskets of £30 or more. We can write a new checkout that follows the rule. To recover the rest of the system, we would need to know what a basket total includes, what happens when an item goes out of stock, and which records must survive a restart. The software is replaceable when we can recover those behaviours from what we kept.

Canon asks whether a reviewed definition can carry that knowledge. A definition records how the system is meant to behave and the constraints an implementation must respect. It can also carry the reasons that matter for the next change. Give each rule a stable name, connect it to the rules it depends on, and keep a map from those rules to the current source. A reviewer can then follow a decision into the implementation and trace a line of code back to the rule it serves.

## Change a rule and keep everything it still promises

Suppose free delivery moves from £30 to £50. A £40 basket now pays for delivery. A £20 basket still pays and a £60 basket still qualifies for free delivery. The old and new definitions explain the change. Running the same cases on each build shows both what moved and what held. [Try the checkout example](https://www.jkershaw.com/canon-research/#demo)

State makes this more interesting. A stock service should remember every acknowledged adjustment when it restarts. If retries later become safe, a repeated adjustment should count once even if the first acknowledgement was lost and the service restarted. A definition that carries those rules lets a builder choose how to store the data. A separate check can send requests and stop the process to see which guarantees held. [Stock service research](research/external/stock-service/README.md)

## Find what the definition leaves open

Two builders might agree on the £50 threshold and disagree about whether to round the total before applying it. A lot of behaviour starts as a choice somebody made while writing code, and becomes important only after other people rely on it. Give different builders the same frozen definition and compare their results on the same cases. For each difference, ask whether the definition left a consequential choice open, a build violated a clear rule, or the variation is acceptable. Record those counts alongside the cases exercised. Agreement is evidence about those cases. Two builders can still make the same unstated assumption.

Give a requirement its own rule when it can change independently, be checked on its own, or be reused elsewhere. Rounding and the delivery threshold can change separately. A builder can choose how to represent the basket internally as long as the outcomes hold. The same principle applies to qualities such as performance, security and ease of use. Put them in scope when the system makes a promise about them, then say how to judge it. That might mean a latency target under a stated workload, which actions an unprivileged user may take, or whether someone can complete a checkout unaided.

## Keep the map current

Design by Contract makes obligations explicit, Gherkin expresses behaviour through examples, and literate programming brings explanation and implementation together. Requirements traceability has a long history in safety-critical software, including aviation work under DO-178C. Canon asks whether the reviewed definition can survive a whole rebuild, carry its traceability into the new source and guide the next change.

The bet is that agents can draft and refresh the source map cheaply enough to keep it current as the code changes. An audit checks that the anchors point to the current source and account for the scoped tokens. A reviewer still has to judge whether those ranges implement the rules they claim to. We need to measure that review time and the mapping mistakes it catches over successive changes. [Research methodology](research/methodology.md)

## Let the definition travel

The same inventory rules have produced working Node and Python commands in a bounded trial. That is a small example of changing languages while keeping the system’s contract. Reusable definitions can also travel between projects. In the website pack trial, one palette revision reached two sites through a deterministic renderer. Once a component has a stable contract, a renderer can build that component while an agent handles the parts that still need judgment. [Portable stock tally](research/external/stock-tally/README.md) · [Definition packs](research/external/definition-packs/README.md)

Canon is itself a test case. Give its standalone definition to someone who had no part in writing it. Have them build Canon with tools that suit their environment, then use their engine on the same project definitions and mappings. Record where they had to make an assumption. Then change a rule, build again, and check that the new engine still works. Harbour, the external tool we use to dispatch work to runners, can organise those runs. [Build Canon from its definition](CANON.md)

The first question is how much a fresh builder can recover from the definition. As the systems grow, the question is how much knowledge survives repeated changes, and at what cost in build time and human review. [Research record](research/record.md) · [Definition of Done](research/done.md)
