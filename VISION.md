# If we lost the code

Imagine the code for a checkout has disappeared. We still know that delivery is free on baskets of £30 or more. We can write a new checkout that follows the rule. To recover the rest of the system, we would need to know what a basket total includes, what happens when an item goes out of stock, and which records must survive a restart. The software is replaceable when we can recover those behaviours from what we kept.

Canon asks whether a reviewed definition can carry that knowledge. A definition records how the system is meant to behave and the constraints an implementation must respect. It can also carry the reasons that matter for the next change. Give each rule a stable name, connect it to the rules it depends on, and keep a map from those rules to the current source. A reviewer can then follow a decision into the implementation and trace a line of code back to the rule it serves.

## Change a rule and keep everything it still promises

Suppose free delivery moves from £30 to £50. A £40 basket now pays for delivery. A £20 basket still pays and a £60 basket still qualifies for free delivery. The old and new definitions explain the change. Running the same cases on each build shows both what moved and what held. [Try the checkout example](https://www.jkershaw.com/canon-research/#demo)

State makes this more interesting. A stock service should remember every acknowledged adjustment when it restarts. If retries later become safe, a repeated adjustment should count once even if the first acknowledgement was lost and the service restarted. A definition that carries those rules lets a builder choose how to store the data. A separate check can send requests and stop the process to see which guarantees held. [Stock service research](research/external/stock-service/README.md)

## Let the definition travel

The same inventory rules have produced working Node and Python commands in a bounded trial. That is a small example of changing languages while keeping the system’s contract. Reusable definitions can also travel between projects. In the website pack trial, one palette revision reached two sites through a deterministic renderer. Once a component has a stable contract, a renderer can build that component while an agent handles the parts that still need judgment. [Portable stock tally](research/external/stock-tally/README.md) · [Definition packs](research/external/definition-packs/README.md)

Canon is itself a test case. The proposed handoff is a single readable file. Give it to a builder, have them produce a working Canon with tools that suit their environment, and use that Canon on the same project definitions and mappings. Then change a rule, build again, and check that the new engine still works. Harbour can organise those runs. The definition can travel to a builder who uses a different workflow. [Build Canon from its definition](CANON.md)

An audit can tell us whether every scoped token is mapped and whether the links still refer to the right revision. A person still has to judge whether a link captures the rule’s meaning. Separate behavioural checks tell us what the rebuilt software did on the cases exercised. At larger scale, the question is how much of that knowledge we can preserve through repeated changes, and at what cost in build time and human review. [Research record](research/record.md) · [Definition of Done](research/done.md)
