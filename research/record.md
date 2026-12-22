# Canon research record

This is the index of the evidence behind Canon. Each experiment keeps its own frozen inputs, returned implementations, results and replay instructions. Start with the [essay](../VISION.md) for the idea or the [standalone engine definition](../CANON.md) for a build handoff.

## Recorded experiments

| Trial | What we observed | What the result leaves open |
| --- | --- | --- |
| [Historical lab](baseline.md) | Both rounds reproduced. All declared tokens were mapped in the seven second-round snapshots. The final CSS reconstruction agreed on the development and held-back cases. Swapped semantic anchors still passed structural audit, and deep nesting exceeded the reconstruction’s limit. | Semantic accuracy and agreement outside the tested inputs. |
| [Canon’s own engine](https://github.com/JKershaw/canon-research/blob/afade9199e6d723864e2a0033452f8e83716c3f4/research/self/module-scope/README.md) | C6 accepted module syntax in script mode because it counted tokens without parsing the entire program. The revised v8 definition made parsing and path handling explicit. C7 passed all seven module checks, 11 earlier acceptance checks and 512 three-node graph cases. | The fresh run carried additional harness context. Independent reconstruction, reciprocal audits between accepted builds and promotion are release work. |
| [Canon website](external/canon-website/README.md) | A one-sentence brief produced a site that guessed Canon was a knowledge base. Later definition revisions yielded complete rebuilds with a roadmap and a working checkout example. A narrow-screen failure was preserved and corrected through the definition. | How well the method carries over to longer-lived applications. |
| [Reusable definition packs](external/definition-packs/README.md) | Two sites shared static-page and editorial rules. Switching one palette regenerated their shared stylesheet with zero additional model calls. Their HTML remained byte-for-byte identical. | How conflict handling and pack interface changes behave across projects. |
| [Stock tally CLI](external/stock-tally/README.md) | Node and Python used the same application rules and passed 64 checks each. After a spec revision added CSV and specified rejection timing for oversized open input, both passed 72 checks each. | Portability beyond the declared CLI and Linux cases. |
| [Upstream concurrency limiter](external/limited-promises/README.md) | Canon accounted for 431 of 431 scoped upstream tokens. A dependency-free rebuild matched 11 scenarios testing FIFO order, live limits, rejected work and async context. | The candidate closely resembles the public scheduler. The trial leaves open how much came from the definition versus model familiarity. |
| [Persistent stock service](external/stock-service/README.md) | All four scenarios passed. Invalid inputs left stored totals intact, and all six acknowledged concurrent updates were recovered after a forced process restart. | Retry safety and the behaviour of an evolved implementation after replacement. |
| [Generation 9: links that follow the code](self/v9-follow/README.md) | Replaying a public Harbour release, 305 of 412 links broke. The new engine followed 291 to the same code and left 14 for review. The previous one attached 240 to different code. | Whether each link means what it claims still needs a reader. |
| [Generation 10: rules that open](self/v10-zoom/README.md) | A rule can open into a definition of its own, and any part prints as one page. Two separate fresh builds pass all 37 checks, two of which we had to correct after the builds. | Use by people who did not write the definition. |
| [A queue from one sentence](zoom/queue/README.md) | Five builders met 137 of 165 decisions with no rules, and 165 of 165 with 8 rules. On half the missed decisions all five agreed and were wrong. | Which silences are safe has to be found by building. |
| [WordPress from the top down](zoom/wordpress/README.md) | A page that names WordPress and corrects five habits, 137 extra words, matched real WordPress on every main question and on 223 of 225 unseen answers. | Private systems have no shared name to lean on. |
| [Harbour on one page](zoom/parts/README.md) | Seven parts from separate builders worked in all 128 mixtures, and again after two changes that rebuilt one and four parts. | The checks caught 55 of 84 planted faults. |
| [Real Harbour](zoom/harbour/README.md) | Definitions alone replaced 24 random modules with 98.4% of their tests passing first time. With three larger areas added, 36 files ran together, and the whole suite found two small behavioural differences. | It is 8% of the server, and an exact definition of the rest would be very long. |
| [What a description leaves out](settling/README.md) | Two builds of one queue went from differing on 32% of questions to 3%, and two builds of one server from 26% to 2%, by answering an AI reader's questions. | A mix of AI models did not reveal the assumptions they share, and nobody asked about hiding passwords. Two small programs, one model vendor, and the author stood in for the owner. |

For an audit result, read structural coverage and behavioural evidence separately. A green audit can establish that the anchors are current and account for the scoped tokens. An evaluator establishes how that implementation behaved on the exercised cases. The research record preserves differences so they can guide the next definition revision.

## Hand the definition to another builder

The [standalone handoff](../CANON.md) puts the current rules, now generation 10, with the subject file formats, command contract and a worked example in one Markdown file. It is printed from [the definition](../canon/definition/) by [canon/render.sh](../canon/render.sh). [Generation 10](self/v10-zoom/README.md) was built twice from such a document by fresh, isolated builders.

The first version, described below, used the v8 rules. It drew on the [v8 graph](https://github.com/JKershaw/canon-research/blob/afade9199e6d723864e2a0033452f8e83716c3f4/canon/definition/spec.json) and the [frozen interface contract](https://github.com/JKershaw/canon-research/blob/afade9199e6d723864e2a0033452f8e83716c3f4/research/self/module-scope/INSTRUCTIONS.md). The earlier experiments used those two files. A build using the Markdown handoff is a new trial and should record the exact Markdown revision supplied.

The handoff’s 14 IDs and dependency lists were compared with the v8 graph. The worked example was extracted from the Markdown and replayed with the reviewed engine on Node.js 24.22.3. The expected pin, audit and query results held, including the stale anchor after editing and the behavioural failure after refreshing the fingerprint.

For a first trial, send the standalone file and a short instruction to build Canon and run its sample. Ask for runnable source, the invocation, dependency versions, implementation assumptions, questions raised by the definition and the sample outcome. The file allows implementation choices suited to the builder’s environment. A command-line port is a useful compatibility scope. Full compatibility also covers the existing CommonJS interface.

For a definition-sufficiency trial, give the builder the frozen handoff in a fresh context. Keep the reference, other candidates, maps and held-back cases with a separate evaluator. Record tools available to the builder and the limits of the observation. Harbour can coordinate these stages and return the result with links. Preserve the candidate even if it fails. [Research methodology](methodology.md)

## Next checkpoints

- **Describe Harbour from the top.** Write one page, open it into areas, and at each level keep only the sentences that change what gets built. Compare its length and results with the exact definitions in the [Harbour trial](zoom/harbour/README.md).
- **Compare builds from the standalone file.** Run the same subjects against each candidate. Keep answers to builder questions with the experiment until the candidates are frozen. Use discrepancies to improve the next revision of the handoff.
- **Evolve the stock service.** Add an adjustment ID to its definition, then check that a retry counts once across a restart while existing inventory rules still hold. Keep build and evaluation separate.
- **Complete v0.1.** The packet-only admission gate has passed its controls, and a live qualifying rebuild is pending. The formal release also requires conforming implementations, reciprocal audits, promotion and a verified follow-on change. [Packet-only evidence](https://github.com/JKershaw/canon-research/blob/afade9199e6d723864e2a0033452f8e83716c3f4/research/self/packet-only-gate/README.md) · [Release gate](https://github.com/JKershaw/canon-research/blob/review/canon-v0.1/research/v0.1.md#release-gate)

The [roadmap](roadmap.md) defines the sequence of larger trials. The [Definition of Done](done.md) sets the agreed research targets.
