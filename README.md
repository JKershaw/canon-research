# Canon

Canon is a way to make software. You describe what you want in plain English, and an AI writes the code. You save the description. When you want to change the software, you edit the description, and the AI changes the code or writes it again.

For example, this is a complete description:

> A website for a bakery that only opens when it rains.

An AI made [this website](https://www.jkershaw.com/canon-research/bakery/one-line.html) from it. After we added thirteen more lines, an AI made [this one](https://www.jkershaw.com/canon-research/bakery/opened.html).

## Try it

- **Look around** in [the demo](https://www.jkershaw.com/canon-research/demo/). It shows Canon's own project: the description, what was built from it, and which lines aren't true yet.
- **On your computer:** you need [Node](https://nodejs.org) 22 or later, and [Claude Code](https://code.claude.com) for whatever an AI does.

  ```bash
  npm install -g https://www.jkershaw.com/canon-research/canon-app.tgz
  ```

  ```bash
  canon
  ```

- **Without anything:** write a sentence, send it to an AI that can write code, and add a line for anything that comes out wrong.
- **To read how it works,** start at [canon.md](canon/tree/canon.md). The [website](https://www.jkershaw.com/canon-research/) and the app were made from these pages. What was made is in [`made/`](made/).

## What works so far

This is an experiment by one person and AIs of one family. It is a few weeks old.

- **Small things come out right.** Websites, small servers and command-line programs were built from a page or less, often in one go.
- **One large thing has worked.** A program with thirteen parts was built from about 25,000 words by thirteen builders who never met. The parts ran together the first time, and 311 of 335 hidden checks were right. Building it cost about $45.
- **Going down the page finds what tests miss.** Somebody who didn't build it tries each line, and says that it is true, that it isn't, or that they can't tell. In that program this found 35 faults. The hidden tests had found two of them.
- **So does somebody with a wish.** AIs that had never seen a program, with only a screen and something that they wanted from it, found [what its owner complained about](research/strangers/README.md), and more.

## What we don't know

- **Whether it beats simply asking an AI** and then asking for changes. Nobody has compared the two yet. [One small trial](research/engine/README.md) comes near. Asking an AI once, for 14 cents, was as good in everyday use as an engine of ours for $2.69, a little better on the program's own tests, and worse where somebody types odd things.
- **Whether the pages still hold a program** that has been changed many times. They fall behind, and we are finding out how far.
- **Whether it works for others.** Nearly all pages so far were written by an AI, for one owner.
- **How far a checker's answers can be trusted.** The one who builds, the one who checks and the one who writes the tests are AIs of one family, and share what they overlook.

## What is near it

Others make software from descriptions too, and some do parts of it better. [StrongDM's Software Factory](https://factory.strongdm.ai/), [CodeSpeak](https://codespeak.dev/) and [ClarifyGPT](https://arxiv.org/abs/2310.10996) are the nearest that we know of. [What is the same and what isn't](research/near.md).

## The research

- [The record](research/record.md) lists every trial, with what it shows and what it leaves open.
- [If we lost the code](VISION.md) is the idea behind it.
- [How we work](research/methodology.md), and [what an AI should know before it helps](AGENTS.md).
- [The first generation](research/first-generation.md): tracing code back to rules, with the original experiments in [`lab/`](lab/) and [`archives/`](archives/).
