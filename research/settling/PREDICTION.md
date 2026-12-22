# Prediction, written before any build

**Idea (the project owner's).** Build the same words again and again. Where the builds differ, the words are silent, so the differences show where to say more. A change is a disturbance, and the definition has settled when the differences have died down. Use an array of builders that differ a little, and let a reader turn the differences into questions about what was meant.

**What we already know.** Five builds of the [one-sentence work queue](../zoom/queue/round-1.md) by one builder disagreed on 4 of 33 decisions. On another 4 they all agreed and were not what we meant: `late-message`, `mask-secrets`, `cancel-taken`, `one-live`. Repeating one builder cannot show those.

## 1. Does a mixed array show what a repeated builder hides?

The words, the framing and the 33 frozen probes are unchanged. All builds are new.

- **Repeated:** builder A, five times.
- **Mixed models:** builders A, B, C and D, five times each.
- **Mixed stances:** each builder once with each of [four extra sentences](queue/stances.txt) about who it is. The sentences are meant to suit any project. They were written by somebody who knows the hidden four, which is a weakness.

An array of any mix is compared at the same size, five builds, by going through every possible draw from the pool.

I expect the repeated builder to show at most 1 of the hidden 4, and a mixed array of five to show at least 2 on average. `mask-secrets` is the likeliest to stay hidden. I also expect a mixed array to disturb some decisions that were settled and right. Those are not mistakes: they are places where the words lean on one builder's habits. If the mixed array shows no more of the hidden 4 than the repeated one, the idea fails here.

## 2. Can a reader find the differences without our probes?

A fresh reader gets the words and the builds, and nothing else. It returns questions in plain language, each with a small script that shows the builds answering differently. We run every script on every build, so a question only counts if the builds really differ. Then we compare with the 33 decisions, which the reader never saw.

I expect it to find most of the decisions on which the builds in front of it differ, and some we never declared.

## 3. Does it settle?

Answer the questions, add the answers as lines, and build again with the same array. I expect the differences to fall by more than half in one round, and at least one line to disturb something that had been still.

---

# After part 1, before part 2

**Part 1 failed.** [36 builds](queue/one-sentence.json), four builders, five stances. On `mask-secrets`, `cancel-taken` and `one-live` all 36 agree with each other and not with us. On `late-message` one build differs. A mixed array of five shows 0.25 of the hidden 4 on average, no better than a repeated one. It does disturb more of the decisions that had looked settled (2.9 against 1).

So differences alone cannot show what every builder takes for granted, however varied the builders are. That changes what the reader is for. It now has two jobs:

1. **Where the builds differ:** turn the difference into a question.
2. **Where they all agree but the words never said so:** ask about the ones the owner might well have meant otherwise.

The second is a guess about a person, so the builds cannot confirm it. The script can only show that all the builds do what the reader says. Three readers, builders A, B and D, get the same five builds: the first plain build of each builder, and A's first stance build. Each may ask up to 12 questions of each kind. The [instruction](queue/reader.txt) names no topic.

I expect each reader to raise at least 2 of the hidden 4, and all three together to raise at least 3. If they raise fewer than 2 together, there is no evidence here that anything but the owner can find them.

---

# After part 2, before part 3

All 68 questions held: every script did on the five builds what its reader said. Reader A and reader D reached late messages and duplicate tasks directly. All three reached cancelling taken work, but asked the neighbouring question. **Nobody asked about masking credentials.**

[Seven lines](queue/settled-1.md) come from [answering reader A](queue/ANSWERS.md). Twenty new builds follow: every builder, once plain and once with each stance. They are compared with the same twenty places in part 1, on the 33 decisions and on the questions from B and D that nobody used to write the lines. A fresh reader then looks for what is still unsettled.

Then one disturbance: a worker can hand an item back. Twenty more builds. I expect the old decisions to stay still except near the change, and the new questions to be about handing back.
