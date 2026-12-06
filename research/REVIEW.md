# Review Canon

Canon asks whether a software definition can carry enough knowledge to replace the implementation and guide the next change. A definition records intended behaviour. A separate map connects each rule to the source that implements it. An audit checks those links and runs the evidence attached to the rules.

## Start with one example

The [website rebuild](external/canon-website/README.md) starts with one sentence and builds an entire website twice. The first build guessed what Canon was. The second uses the improved definition and lets visitors compare both results.

The queue is the shortest complete example. Read its six rules, look at the two implementations, then compare them against the same stateful evaluator. Both passed all 15,625 operation sequences. They also converged on very similar code. The run leaves open how much the definition taught the model about an already public library. [Definition](external/yocto-queue-0.1.0/reference/spec.json) · [Experiment and replay](external/yocto-queue-0.1.0/README.md)

For a larger example, look at what happened when the Harbour slice’s definition used the word “meaningful” for an execution label. The first reconstruction hid a label that Harbour showed. Making the placeholder rule explicit led to a fresh rebuild passing all eight browser check groups at both tested widths. A separate probe showed that the reconstructions behaved differently when refreshes overlapped, an interaction outside that definition. [Harbour queue rebuild](external/harbour-queue/v2/README.md)

## What we know so far

| Question | Result | Read next |
| --- | --- | --- |
| Can a description survive repeated reconstruction? | One round-trip chain retained some rules, lost others and introduced a new claim. | [Round-trip experiment](self/roundtrip-c1/README.md) |
| Can Canon develop through its own definition? | The v8 engine and a fresh rebuild passed 7 module checks, 11 earlier checks and 512 small graph cases. The first attempt exposed missing syntax validation and legacy path handling. | [Native-module experiment](self/module-scope/README.md) |
| Can we check what the implementer saw? | The receipt verifier distinguishes exploratory runs from a packet-only capture. The direct admission gate passed its controls. The live packet-only run is deferred. | [Admission gate](self/packet-only-gate/README.md) |
| How do we know the comparison itself works? | The archives retain earlier implementations, failed experiments, checksums, replay notes and the small-graph oracle. | [Historical evaluator](self/generational-pilot/README.md) · [Initial lab](baseline.md) |

## Inspect or run the engine

The [v8 definition](../canon/definition/spec.json), [source map](../canon/engine/map.json) and [engine](../canon/engine/lab.cjs) form the current working set. From a checkout with Node.js 22.16.0, run these commands to audit the engine and see where it implements its scope rule.

```sh
node canon/engine/lab.cjs audit canon/engine
node canon/engine/lab.cjs where canon/engine scope
```

The self-audit covers all 4,842 scoped tokens and passes nine linked evidence groups. Token coverage measures the completeness of the map. The evidence and semantic review carry the separate claims about behaviour. [Self-audit report](self/module-scope/evidence/v8-self.json)

## Open for review

- Are the [definition](../canon/definition/spec.json) and [map](../canon/engine/map.json) a good description of the engine we want to retain?
- Which observed differences should the definition settle? The Harbour overlap case is one small example. [Overlap comparison](external/harbour-queue/v2/evidence/h2-overlap.json)
- Can the trusted runner produce a live packet-only capture once inference access is available? The broad compatibility and semantic map review, reciprocal audits between conforming implementations, candidate promotion, and a post-promotion change are still on the [v0.1 checklist](v0.1.md#release-gate).

Raw provider captures and authenticated operator logs stay private. The repository carries the frozen source, reviewable receipts, evaluator inputs and recorded results used in the public review.
