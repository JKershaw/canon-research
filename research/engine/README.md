# A tiny engine

**The idea** is the project owner's. An engine burns tokens at a rate you choose. It keeps trying a changing mix of builders: different models, efforts, and a few words put ahead of everything else. Where their results differ from an existing project, it finds out why and describes it. You decide what goes into the description. Over time, plain code does more of the work and the AI only deals with the gaps.

**What we did.** We described the engine on [a Canon page](../../canon/tree/mechanics/tools/engine.md), had it built from that page, and pointed it at two existing programs. One is a small work queue from an [earlier trial](../zoom/queue/README.md). The other is [minimist](https://www.npmjs.com/package/minimist), a small npm package written by people that reads command-line options. We wrote down [what we expected](PREDICTION.md) before each step.

## What happened

The first engine asked an AI 15 questions at a time and added every answer. It worked, but it was slow and expensive. Asking an AI once to finish the description did nearly as well for a few cents.

The second engine starts with that single request. Then it finds what is left by using each build at random, thousands of times, side by side with the real program. That needs no AI and costs nothing. The AI only sees short examples of the differences, and explains them.

**Minimist.** Six fresh builds of each description, by three AI models, compared with the real one:

| Description | Cost to write | Words | Differs on everyday commands | Differs on odd commands | Passes minimist's 61 tests |
|---|---|---|---|---|---|
| Where we started | | 115 | 19.6% | 47.7% | 53.0 |
| Asked once (three tries) | $0.14 each | about 810 | 0.0% | 6.7% to 10.0% | 60.0 to 60.3 |
| First engine | $7.48 | 2,030 | 0.0% | 0.01% | 58.7 |
| Second engine | $2.69 | 1,401 | 0.0% | 0.00% | 58.7 |
| Second engine, after an owner's edit | the same | 1,278 | 0.0% | 4.8%, nearly all where minimist crashes | 60.0 |
| Third engine, which [leaves crashes to the owner](#putting-it-back-into-canon) | $2.47 | 942 | 0.0% | 5.6%, of which 4.7% is where minimist crashes | 60.3 |

**The queue.** All of these get all 33 of our decisions right, so we needed finer judges. One is the second engine's pretend users, which favour the second engine. The other is the first engine's 72 questions, which favour the first.

| Description | Cost to write | Words | Odd uses that differ | First engine's questions that differ |
|---|---|---|---|---|
| Asked once | $0.07 each | about 630 | 6.4% to 10.1% | 16.7% to 19.0% |
| First engine | $4.57 | 1,467 | 1.2% to 1.4%, and one build that used numbers as ids | 0.2% |
| Second engine | $2.10 | 838 | 0.0% to 1.8% | 9.3% |

**Has it settled?** For the queue, yes. After ten more builds to prove it, and one more round of sharpening, the second engine called it settled at $2.63. All ten builds in the last proof matched the real queue on every ordinary use. On odd uses the worst differed on 0.5%.

For minimist, no. The engine stopped at $2.69 under its old rule. The ten builds of the proof, by the cheapest builder at low effort, then differed on 0% to 4.7% of ordinary uses and 1.7% to 9.7% of odd ones, judged by its own pretend users. Our random comparison was kinder to the same ten builds: 0.00% of everyday commands and 0.55% of odd ones. We stopped it at $3.17, because the rules it was adding had become very obscure. The table above describes the $2.69 version.

## What we learned

**Ask once first.** One request with the real program in view gets most of the way. An engine is only worth running for what that misses. For ordinary use of a program this small, it missed nothing.

**Random use finds the gaps for free.** The AI writes two pretend users once, one ordinary and one unusual. After that, 2,000 tries on each build cost no tokens. How often a difference turns up also says how much it matters. Explaining a turn's differences cost about 16 cents, against 33 cents for a turn of questions.

**It copies accidents as faithfully as choices.** It found [three ways to crash minimist](NOTE-minimist.md) and wrote them down as rules. One of those rules then got in the way of a deliberate protection: the cheapest builders stopped with an error on an input that minimist handles quietly, and failed its tests for it. We took the accidents out by removing two lines and trimming two others. Five of the six new builds then differ from minimist only where minimist itself crashes. This is why an owner should approve the rules.

**One judge is not enough.** The second engine's builds matched minimist on all 8,000 of our random commands and still failed some of its own tests. If a project has tests, use them as well.

**A few builds can agree by luck.** The second engine first stopped after three builds of the queue that matched perfectly. Then we made eight more, and seven of them used numbers where the real queue uses text. The engine now makes ten more cheap builds before it stops. That proof failed the first time on both programs.

**Small changes are cheap once a description has settled.** We changed one line of the queue's description in three different ways and built each twice with the cheapest builder, at about 1.2 cents a build. On ordinary use, every difference involved the thing we had changed, and both builds agreed on how many there were. The unchanged control did not differ at all.

| Change | Ordinary uses that now differ | Of those, nothing to do with the change |
|---|---|---|
| None | 0.0%, 0.0% | |
| Work expires after 48 hours, not 24 | 3.9%, 3.9% | 0 |
| Newest work first | 35.7%, 35.7% | 0 |
| Work already taken can be cancelled | 0.9%, 0.9% | 0 |

On odd uses, up to 18 of the 1,000 tries differed for no obvious reason. That is also true of the unchanged control, so it is the builder's slips and not the change.

**Cheap builders find most of it.** In the first engine, the cheapest model found 5 to 10 times as much for each dollar as the others. One build by the dearest cost $2.19 and found little. Once a rule is written, how well the cheapest model follows it depends on the rule. When the first engine asked its old questions again, that model got 6 of 948 wrong on the queue, and 123 of 1,006 on minimist, whose rules are much fiddlier.

**We cannot say much about starting words.** Roles such as "you are on call" did well in some runs, and so did a poem and no words at all. Each start was used only a few times and with different builders, so the results are mixed up with the builders'.

## Putting it back into Canon

Canon's own pages had nothing to say about software that already exists, so we wrote [a page about it](../../canon/tree/process/existing.md). [Settling](../../canon/tree/process/settling.md) now asks for ten more cheap builds before you believe a result, and says when to stop. [Process](../../canon/tree/process.md) says how to check a small change.

One change needed testing. The [engine's page](../../canon/tree/mechanics/tools/engine.md) now says that a crash is listed for the owner and never copied, and that anything else that looks like a mistake is offered and not added. Two builders each wrote the engine again from the page, and both passed [every check](../self/tree/tools/check-engine-3.mjs) first time. We ran one of them on minimist from the same start.

- Its builds passed 60.3 of the 61 tests, against 58.7 before. That is about the same as when we took the accidents out by hand. All six leave the protected names alone.
- On the odd commands where minimist does not crash, they differ on 0.9%. In the examples we looked at, minimist itself was inconsistent, such as giving `n` one value and its other name `name` two.
- Its [list of crashes](third/arguments/crashes.json) has all three kinds we knew about and some new combinations. It also [offered nine likely accidents](third/arguments/report.md), such as an option that is set twice when it is listed as its own alias. An owner can say yes or no to each.
- **What it does not do yet:** know when to stop. An accident it has offered still counts as a difference, so the odd uses stayed between 19% and 34% by its own count and it kept paying to look at them again. We stopped it at $2.47. It needs a way to set aside what it has already offered.

## How the predictions did

| | Prediction | Result |
|---|---|---|
| 1 | Finds 7 of the 8 decisions that need words | Right: all 8, in the first turn |
| 2 | Fresh builds get 31 of 33 decisions | Right: 33 of 33, from 6 builds and not the 20 we planned |
| 3 | Uses fewer than 343 words of rules | Wrong: about 1,290 |
| 4 | The cheapest model wins | Right |
| 5 | Roles beat numbers, titles, poems and pictures | Cannot tell |
| 6 | Settles within the budget | Wrong for the first engine, on both programs |
| 7 | Beats asking once, by under 10 points | Mixed: level on the queue's decisions, behind on minimist's tests, and ahead on odd uses |
| 8 | Minimist goes from about 70% of tests to over 90% | Half right: it started at 87% |
| 9 | Minimist does not settle for $8 | Right for the first engine |
| 10 | Second engine under 5% on odd commands for under $3 | Right: 0.00% for $2.69, from six builds at high effort |
| 11 | Uses fewer words than the first engine | Right |
| 12 | The queue settles at the ordinary level within $2 | Right, but by luck. The proof that held came at $2.39 |
| 13 | A small change costs under 5 cents | Right: about 1.2 cents a build |
| 14 | The third engine's builds pass at least 60 tests | Right: 60.3 |
| 15 | They differ on under 1% of odd commands where minimist does not crash, and no rule asks for a crash | Right: 0.9% |
| 16 | It lists all three kinds of crash | Right |
| 17 | It does not pass its proof within $4 | It had not settled when we stopped it at $2.47 |

## Limits

- These are two small programs that run in memory. Nothing here had a screen, stored data, or parts that talk to each other.
- The builders are four models from one company, and the reader is one of them. They have probably read minimist's code in training, so the change from the start matters more than the final score.
- Matching on thousands of random uses does not prove two programs are the same.
- The author of this trial wrote our random comparison and made the owner's edit, after seeing the results.
- We planned to use all four models for the fresh builds, but left out the dearest because it was slow and costly.
- We wanted a random Wikipedia title as one of the starts. Wikipedia turned us away, so the title was picked by hand.
- The third engine was tested on the program that taught us the lesson. We do not know yet that it helps with others.
- The engine was built four times. All four are [kept with what they were told](../self/tree/tools). The third of those is the second engine with its proof added. A [test bench](../self/tree/tools/check-engine-3.mjs) with pretend AIs checks its sums, its budget and what each builder may see. The bench had mistakes of its own, which we corrected.

## Costs

We recorded about $40: $20 for the engines' five runs, $19 for the fresh builds used to judge them, and under $1 for the single requests and the small changes. Building the engine from its page and the builds we stopped early were not recorded. We guess they add about $10.

## Run it again

The engine writes to the folder it is given, so copy a project folder first and put its `start.md` in place of `description.md`. `A` to `D` are the names of four models. `ai.sh` runs one of them, and any command that prints `{"text","cost"}` can replace it.

```bash
A=... B=... C=... D=... node canon/engine.mjs research/engine/second/queue
```

| File | What it does |
|---|---|
| [`third/`](third) | The third engine's run on minimist. [`show.mjs`](show.mjs) prints a short account of any run |
| [`second/`](second) | The second engine's two runs. `ordinary`, `unusual` and `before-proof` are copies taken on the way, and `owner` is the version with the accidents taken out |
| [`queue/`](queue), [`arguments/`](arguments) | The first engine's two runs, the single requests and the fresh builds |
| [`changes/`](changes) | The small changes. `first-try` is the set that showed the queue had not settled |
| [`arguments/random.mjs`](arguments/random.mjs), [`arguments/tests.mjs`](arguments/tests.mjs) | Our random comparison, and minimist's own tests |
| [`tries.mjs`](tries.mjs), [`reask.mjs`](reask.mjs), [`queue/decisions.mjs`](queue/decisions.mjs) | The three judges of the queue |
| [`signals.mjs`](signals.mjs), [`cost.mjs`](cost.mjs) | What each builder and start found, and what everything cost |
