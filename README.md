# Canon

Canon is a way to make software. You describe what you want in plain English, and an AI writes the code. You save the description. When you want to change the software, you edit the description and the AI writes all the code again.

For example, this is a complete description:

> A website for a bakery that only opens when it rains.

An AI made [this website](https://www.jkershaw.com/canon-research/bakery/one-line.html) from it. After we added thirteen more lines, an AI made [this one](https://www.jkershaw.com/canon-research/bakery/opened.html).

- **To see it working,** go to [the website](https://www.jkershaw.com/canon-research/).
- **To try it,** write a sentence, send it to an AI that can write code, and add a line for anything that comes out wrong. There is nothing to install.
- **To read Canon's own description,** start at [canon.md](canon/tree/canon.md). The website and the [four small tools](canon/tree/mechanics/tools.md) were made from it.

This is an experiment. It works for small websites, small servers and command-line tools. We don't know yet how well it works for large projects. The rest of this page is about the research.

## The research

- Read the idea and see what it would mean to replace an implementation. [If we lost the code](VISION.md)
- Give a builder one file with the rules, interfaces and a worked example for the Canon engine. [Standalone Canon definition](CANON.md)
- Follow the experiments, counterexamples and instructions for a fresh build or evaluation. [Research record](research/record.md)

## Latest: an engine that describes existing software

We pointed a small engine at two existing programs. It asks an AI to describe the program, builds from that description, and uses each build at random next to the real one to see what the description missed. For a small npm package, six new builds matched the original on all 8,000 random commands, for $2.69. It also found three ways to crash the original. Asking an AI just once had already got most of the way for 14 cents, so the engine is for what that misses. [Read the trial](research/engine/README.md)

## Before that: finding out what a description leaves out

We had the same description built many times and compared the results. Where they differ, the description left something out. After one round of answering an AI's questions about the differences, two builds of a small work queue went from differing on 32% of questions to 3%. Two builds of a small web server went from 26% to 6%, and to 2% after a second round. Using a mix of AI models did not reveal the assumptions that all of them share. [Read the trial](research/settling/README.md)

## Earlier: definitions that zoom

A Canon rule can now open into a definition of its own, so a large system reads as one page at every level and each part can be built from its own page. In trials, [five rules and the name WordPress](research/zoom/wordpress/README.md) matched real WordPress on all 146 main questions. [Thirty-six real Harbour files](research/zoom/harbour/README.md) were replaced by code built only from definitions, and Harbour's full test suite found two small behavioural differences. An exact definition of a whole project that size would still be very long, so [the next work](research/roadmap.md#where-scaling-stands) is finding what can go unsaid.

## Research question

Can a recursively structured specification capture a system's behaviour sufficiently well that fresh agents can reconstruct its implementation, and can measurable differences between reconstructions and a reference system guide successive improvements?

This is a hypothesis, not a claim of established equivalence or superior economics.

## Minimal model

- **Canon:** unique behavioural definitions, stable IDs and dependency edges. Shared definitions are referenced rather than repeated.
- **Mapping:** version-specific many-to-many links between definitions and fingerprinted source ranges.
- **Implementation:** replaceable code.
- **Evidence:** executable observations, counterexamples and comparison results.

Structural coverage is mechanically checkable. Semantic correctness of links, completeness of behaviour and intent require separate evidence and review.

## Research loop

Freeze a reference system and its scope. Describe its behaviour. Reconstruct an implementation. Compare observable results. Classify differences as missing or ambiguous specification, implementation error, intentional deviation, or uncertainty. Revise the smallest relevant definition or implementation, preserve the previous versions, and retest. Test on unused inputs and stress conditions. Eventually use independent, isolated reconstruction authors to establish whether knowledge really resides in the canon.

## Baseline findings (4 December 2026)

The initial lab uses a 97-line JavaScript audit engine (excluding a vendored parser). It mapped seven implementation snapshots across six experimental subjects.

| Subject | Source tokens | Definitions | Structural coverage |
|---|---:|---:|---:|
| Clamp | 66 | 6 | 100% |
| Basket | 167 | 6 | 100% |
| ms | 586 | 12 | 100% |
| Brace expansion + balanced-match | 1,564 | 17 | 100% |
| CSS value parser | 2,765 | 22 | 100% |
| Semver runtime library | 11,590 | 81 | 100% |
| CSS reconstruction | 1,592 | 22 | 100% |

CSS parser development differences fell from 19,035/24,762 to 1,703/24,762 to 0/24,762. A disjoint held-back input corpus showed 7,275/8,334, 786/8,334 and 0/8,334 differences respectively. The same author had seen the original source and revised both spec and code: this is not an independent reconstruction. The reconstructed parser was 42.4% smaller by syntax-token count, but fails at 5,000 and 10,000 nesting levels where the original succeeds. Incorrect but structurally valid map links can also pass every audit. These are important negative results.

Semver (47 runtime files) has a first-pass map and eight passing smoke-test groups, not a full recreation.

## Repository state

The verified baseline contains both historical ZIPs in [`archives/`](archives/) and the complete second-round tree in [`lab/`](lab/). Both rounds' reports and explorers were reproduced byte for byte on Node.js 22.16.0, including the documented counterexamples. The [baseline manifest](research/baseline.md) records the archive hashes, upstream provenance and commands for rerunning the experiments in disposable copies.

- [Second-round experimental record](lab/ROUND-2.md)
- [Research methodology and principles](research/methodology.md)
- [Definition of Done and research acceptance criteria](research/done.md)
- [v0.1 definition-led release gate](research/v0.1.md)
- [Scaling research roadmap](research/roadmap.md)
- [Agent guidance](AGENTS.md)

Keep the core small until a concrete experiment demonstrates the need for a change. Canon is a research programme, not a new orchestration platform.
