# What is near Canon

Most ideas in Canon aren't new. These are the nearest others that we know of. We read the first three on 24 December 2026. The rest is from memory, and nobody has tried them side by side with Canon.

| Near it | What is the same | What it does that Canon doesn't | What Canon does that it doesn't, as far as we saw |
| --- | --- | --- | --- |
| [StrongDM's Software Factory](https://factory.strongdm.ai/), February 2026 | Its rules are that code "must not be written by humans" and "must not be reviewed by humans". Descriptions drive the agents, and the scenarios that test the result are "often stored outside the codebase", away from the builders | It measures a share: "of all the observed trajectories through all the scenarios, what fraction of them likely satisfy the user?" Canon gives one answer to each line | A page that its owner can read, with an answer beside every line |
| [CodeSpeak](https://codespeak.dev/) | "Write programs in structured human language." Its first generation was built around files with descriptions | It takes what is wanted out of what people have said to their agents. It [gave up its description files](https://codespeak.dev/blog/spindle-20260713) in July 2026, because "people don't want to write specs" | It throws the software away and makes it again from the pages. Somebody tries each line by using what was built |
| [ClarifyGPT](https://arxiv.org/abs/2310.10996), 2023 | Have the same thing written several times, compare, and ask about the differences. In Canon this is called [settling](../canon/tree/process/settling.md) | It was measured on public benchmarks, and in one with ten people it raised the share of right answers from 70.96% to 80.80% | It works on a whole program over many rounds, and not on one task at a time |
| Spec Kit, Kiro, Tessl | A description first, then a plan, then code | They are part of tools that people use already | The same as for CodeSpeak |
| Gherkin, FitNesse | Lines that people can read are also the checks | They run again for nothing, and give the same answer each time | No code is needed to connect a line with the software, and a line may be about how something looks |
| N-version programming, and the [experiment by Knight and Leveson](https://doi.org/10.1109/TSE.1986.6312924) of 1986 | Several builds from one description | It showed long ago that separate builders make the same mistakes | Nothing. We [found the same](settling/README.md) with AIs |

**What may be new** is the page as the list of what to check. Somebody who didn't build the thing tries each line, and the answer belongs to these exact words and lapses when they change. So is the way [from a fault back to a page](../canon/tree/process/faults.md).

**CodeSpeak's reason is a warning for Canon.** Nearly all of Canon's pages were written by an AI for one owner, who said what they wanted in a chat. That is close to what CodeSpeak does now. The difference is that the pages are kept, and the software is checked against them.
