# Building agent

How to have an AI build software by itself, for an hour or for a night, with nobody there to answer its questions.

- **One writes, and others read.** Several that write at the same time have to agree about everything that lies between them, and often don't. Reading, trying and judging can be done by as many as one likes.
- **Before it starts, somebody only reads** the description and lists what contradicts itself, what would have to be guessed and what can't work. It is the cheapest step of all.
- **The list comes first.** The builder begins by copying everything that has to be true into a file, each point with "not yet". It never changes or removes a point. It only puts down that it has seen it work, and what it did to see that. As JSON it is less likely to be rewritten than as text.
- **First a thin version of the whole that runs**, then one group of points after the other. After each group it uses the software as a person would, looks whether the earlier points still hold, and saves its work, so that it can go back.
- **It writes down the few decisions that everything else rests on.** If one of them turns out wrong, it changes that and what was built on it, and doesn't build around it.
- **"I'm finished" isn't the end.** These programs often stop too early. Whatever started it looks whether every point has an answer and whether the software starts. If not, it sends it back with the points that are open, two or three times at most.
- **Then somebody new tries it**, who doesn't get the builder's notes and can't change anything, and **somebody new mends** what they found, once. An AI judges its own work more kindly than somebody else's.
- **Say what should come out, and not how to work.** Long instructions, and reminders to be careful and to check everything twice, make newer AIs slower and not better. Something that answers with right or wrong does help, such as a test or a real browser.
- Two sentences are worth it all the same: nothing that the description doesn't ask for, and nothing left half made or pretended.
- It may correct a test that the description shows to be wrong, and says so. It never makes one easier to pass.
- **It knows its limits** in time and money, as the most it may use. It isn't shown a clock, because it hurries then.
- Begin with a middle amount of thinking. More of it cost several times as much and was often no better.
- What matters is in files and not in its memory. So a new one can take over when the first has run out of room, or doesn't get any further.

## When several are better

- The work is more than one can do in about three hours, or its parts have little to do with each other.
- A different kind of work is wanted at the same time, such as writing the tests.
- Then one page says exactly how the parts meet, what others need is finished first, and one of them puts it all together and tries the whole.
- Several can also each make the whole, and the best is kept. For small things that is cheap. For whole programs nobody has shown yet that it is worth it.

## How well this is known

Read or measured in December 2026. The AIs change every few months, so look again.

- [Fifty web apps](https://www.vals.ai/research/multi-agent-vibe-code-bench), each built once by one agent and once by a team, in October 2026: teams cost 1.8 to 5.1 times as much. In one of four comparisons they were clearly better, by 7 points of 100. In the others the difference could have been chance, although most of the teams had first written down how the parts meet.
- [Whole programs from a description](https://arxiv.org/abs/2611.33893), in November 2026: a team was 1 to 5 points of 100 better, for 2.6 to 3.8 times the money. For the same money, one agent was as good or better. Most of the gain came from a few hard programs, where it was 13 to 19 points. One agent that had stopped by itself after an hour went from 82 to 91 points when it was made to go on. The same thing done twice differed by about 7 points, so one try says little.
- One company that builds with agents wrote in 2025 that one shouldn't use several, and in [April 2026](https://cognition.com/blog/multi-agents-working) that it works as long as only one of them writes.
- The list that begins with "not yet" is from [Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents), and so is the separate judge, from [work that ran for four hours](https://www.anthropic.com/engineering/harness-design-long-running-apps). Both are their experience, and not a comparison.
- Our own, in December 2026: four of the six parts of Canon's app, from 14 pages with 354 lines, were made once by one builder and once by four with a part each. A page said how the parts meet, three worked at the same time, and the fourth put it together. One took 97 minutes and $26, and passed 199 of 238 hidden tests. Four took 63 minutes and $31, and passed 203. So the four were quicker, for a fifth more money, and as good. It was done once.
- Our own: 13 parts of one program, each made by a builder of its own from the same pages, passed 311 of 335 hidden tests at the first try, and only 2 of the 24 that failed were real faults. A smaller program was made by one builder in 27 minutes. A reader found 35 faults in its next description in six minutes, for less than two dollars.
