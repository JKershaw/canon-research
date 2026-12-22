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

---

# Added while the first run was in its second turn

By now the first turn had found all 8 decisions for $1.25. The owner has also raised the total budget to $50 if it is needed. That makes two harder questions affordable.

**Is the engine worth it?** The cheap alternative is to [show an AI the program and ask it to finish the description](describe.txt), once, with no builds and no questions. The engine's reader is the same model at the same effort. We do this three times for each project.

**Does it work on something people wrote?** The queue was made by an AI from a description. The second project is [minimist](arguments/real/parse.mjs), a small command-line parser from npm with an MIT licence and many unusual choices. Its [own 61 tests](arguments/tests) are the judge. The engine and the builders never see them, and the [starting description](arguments/description.md) gives only the names of the options. The models have probably read minimist in training, so what matters is the change from the start and not the final score. It gets $8.

How they are compared: for each description, eight new builds, two by each of the four models with no start. The queue is judged on the 33 decisions and minimist on the 61 tests.

I expect:

7. The engine's descriptions beat the single request on both projects, but by less than 10 percentage points. The single request is a strong and very cheap rival.
8. Minimist's builds pass about 70% of the tests at the start and more than 90% at the end.
9. Minimist does not settle within $8, because it has more odd corners than the queue.

---

# Added after the first engine's results, before the second was written

The first engine is a poor way to start. On the queue it found all 8 decisions in one turn, and so did a single request that cost about 7 cents: all six of its builds got all 33 decisions right. On minimist the [random comparison](arguments/random.mjs), which was written after seeing that both judges were close to full marks, shows the single request far ahead. Its builds differ from the real program on 0.0% of everyday commands and 9.9% of odd ones. After one turn the engine's differ on 15.8% and 32.6%, for almost 30 times the money. Most of that went on trying the expensive builders once each. The queue did not settle either: each turn found about ten more gaps, nearly all of them ever finer points about which text counts as a credential.

The second version changes four things.

- **Ask once first.** It begins with the single request, and spends the rest of its money on what that missed.
- **Find differences without an AI.** The reader writes two pretend users once, an ordinary one and an unusual one. After that, thousands of random uses of each build are compared with the real program for nothing. The AI sees only short examples of the differences and explains them.
- **Choose how much detail matters.** A difference that only the unusual user meets can be offered to the owner instead of added.
- **Start with the cheapest builders,** and try at most one new builder in each turn.

I expect, on minimist, judged by the 61 tests and by our own random comparison, neither of which the engine sees:

10. The second engine gets below 5% on odd commands and stays under 0.5% on everyday ones, for less than $3. The single request gets 9.9%.
11. It uses fewer words than the first engine needed, because it can sharpen a line instead of only adding.
12. On the queue it settles at the ordinary level within three turns and $2.
13. Checking a small change to a settled description costs less than 5 cents: one cheap build, and a random comparison that shows only what the change was meant to do.

If the second engine does not beat the single request on odd commands, then for a project of this size the engine is not worth building, and we will say so.

---

# Added after the first write-up, before the third engine was written

We put what we learned into Canon's own pages. Most of the changes are advice for people. One changes what the engine does: a crash of the real project is now listed for the owner instead of copied, and the reader can mark other behaviour as a likely accident, which the engine then offers and does not add. We run it once on minimist from the same start, with the same settings and at most $4.

14. Six fresh builds of its description pass at least 60 of minimist's 61 tests on average. The second engine's passed 58.7, and 60.0 after an owner took the accidents out by hand.
15. On our random commands, under 1% of the odd ones differ where minimist does not crash. None of the rules tells a builder to crash.
16. Its list of crashes includes all three kinds that we found before.
17. It still does not pass its ten-build proof within $4.

This is the program that taught us the lesson, so a good result shows that the change does what it says. It does not show that it helps with other programs.
