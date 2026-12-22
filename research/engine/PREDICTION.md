# Prediction, written before the engine ran

**Idea (the project owner's).** An engine burns tokens at a chosen rate. It keeps changing its mix of builders: the model, the effort, and a few words put ahead of everything else. The differences between what they make show what the description leaves out. Pointed at an existing project, it writes the matching description and describes what still differs.

**The trial.** The [engine](../../canon/tree/mechanics/tools/engine.md) gets $5, the one-sentence [work queue](queue/description.md), and a finished queue standing in for an existing project. The stand-in was built in an [earlier trial](../zoom/queue/README.md) from a description of 33 decisions in 343 words. The engine never sees that description. Of those 33, builders get 25 right with no rules at all, so 8 need words. Four of the 8 are ones that every builder gets wrong in the same way, and nobody asked about hiding credentials in the [last trial](../settling/README.md).

There are eight builders (four models, each at low and high effort) and nine starts: nothing, four short roles, a random number, a Wikipedia title, a verse and a picture made of characters. We asked Wikipedia for a random title and were turned away by a rate limit, so the title was picked by hand.

**What I expect**

1. The engine finds at least 7 of the 8 within the budget, including the credentials, because the real program is there to compare with.
2. Twenty fresh builds of the finished description, by the four models, get at least 31 of the 33 decisions right.
3. It writes more than it needs to: more words than the 106 that were enough when we chose the 8 by hand, but fewer than 343.
4. The cheapest model wins on points for each dollar at both efforts. Effort matters less than the model.
5. The roles find more than the number, the title, the verse and the picture, which find about as much as no start at all.
6. It settles before the money runs out.

The 33 decisions are used only at the end, to measure. If the engine finds fewer than 5 of the 8, or if its description does no better than the 8 rules chosen by hand while costing many times more, that will be reported as the result.
