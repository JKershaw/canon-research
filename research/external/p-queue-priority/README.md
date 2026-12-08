# Rebuilding a priority queue

This trial captures the observable behaviour of the priority queue in p-queue 8.1.0 (MIT, © Sindre Sorhus). It runs Canon on a real project. It covers only the published compiled ES modules `package/dist/priority-queue.js` and `package/dist/lower-bound.js`. The scheduler in `index.js`, the type declarations and the other dist files are outside its scope. They were read only to establish the caller contract, through `queueClass`, `setPriority` and `sizeBy`. This is finite exploratory evidence. It does not show packet-only independence or replace the whole package.

## Provenance

The tarball came from the npm registry, and its SHA-512 and SHA-1 matched `dist.integrity` and `dist.shasum`. The two scoped files are preserved verbatim with the original `license` and `package.json`. The source hashes and git head are in [provenance.json](provenance.json).

## Definition

The [definition](definition/spec.json) has ten rules with stable IDs. Root `pq` depends on `pq.create`, `pq.enqueue`, `pq.order` (which requires `pq.insert`), `pq.dequeue`, `pq.size`, `pq.filter`, `pq.reprioritise` (which requires `pq.order`) and `pq.missing`. The [interface](definition/interface.md) limits accepted inputs to finite-number priorities, string ids and plain-object options.

These verified quirks are **preserved**:

- Equal priorities are released in FIFO order.
- `setPriority` to the *same* priority moves the entry behind its equal-priority peers.
- With duplicate ids, only the first entry in release order is reprioritised.
- A missing id throws a `ReferenceError` with an exact message and leaves the queue unchanged.
- `filter({})` matches nothing, even for entries that took the default priority 0.
- `filter` returns a copy, and `-0` matches `0`.

These verified quirks are **excluded** from the accepted domain:

- With equal `Infinity` priorities, `Infinity - Infinity` is `NaN` inside the lower-bound comparator. A new entry then lands *before* existing equal-priority entries (`c,a,b,z`).
- An explicit `priority: undefined` is spread over the default 0.
- `setPriority(undefined, …)` matches id-less entries.

## Canon structure

The engine is the rebuilt `research/self/standalone-handoff/candidate/lab.cjs` (SHA-256 `a17c9855…1bc7`). Acorn is pinned to 8.15.0, and the registry integrity was verified. Evidence tests were off (`runTests:false`), because the behaviour is exercised by the external evaluator.

| Map | Anchors | Tokens covered | Errors / warnings |
| --- | --- | --- | --- |
| [upstream](maps/upstream.map.json) | 14 | 374/374 | 0 / 0 |
| [candidate](maps/candidate.map.json) | 13 | 376/376 | 0 / 0 |

`where` and `why` show which rule owns each line, for example lower-bound.js line 9. A `why` on that line returns `pq.insert` directly, with `pq.order`, `pq.reprioritise` and `pq` as dependents ([upstream](maps/upstream.where-why.txt), [candidate](maps/candidate.where-why.txt)). Three negative controls ran on copies of the candidate stage, and Canon rejected each one:

- Dropping the `pq.missing` link: no anchor for `pq.missing`, and lines 29–33 are uncovered (351/376).
- Editing line 59 from `<` to `<=`: stale fingerprint for `pq.insert`, and lines 53–66 are uncovered.
- Adding the upstream files without declaring them: two undeclared-file errors.

## Build and evaluation

The definition, interface, maps and [evaluator](check.mjs) were frozen at `a7686ce` before the child request. One tool-free Claude Opus 5.5 request ran in an empty temporary cwd. It received only the [framing](candidate/framing.txt), the interface and spec.json. The request took 11 s and produced 1,250 output tokens at a list cost of $0.043. The [candidate](candidate/queue.mjs) was extracted verbatim and needs no dependencies. The [receipt](candidate/receipt.json) records the hashes. The raw API body was not captured. The required error text contains the phrase "promise function", which hints at the upstream domain.

The evaluator compares step-by-step observation traces: return values, thrown error class and message, `filter` output, `size` after each operation, a final drain, and an untouched second instance. It also runs side checks: the run is never called, and identity is preserved. [Results](results.json):

| Set | Agree |
| --- | --- |
| Accepted fixed cases (README examples and quirks) | 11/11 |
| Dev sequences, seeds 1–300 (40 ops each) | 300/300 |
| Held-back sequences, seeds 9001–9300 (wider magnitudes, `-0`, fractions, 90 ops) | 300/300 |
| Side checks | pass |

Mutant checks:

- The reference agrees with itself on all 611 cases.
- 8 of 8 non-equivalent upstream mutants are killed.
- One mutant is **equivalent** and was expected to survive: changing the fast path from `>=` to `>`, because lower-bound also appends after equal priorities.
- A `<=` mutant of the candidate fails 606 of 611 cases.

**No counterexample was found within the accepted domain.** Outside it, an [exploratory probe](probe-out-of-domain.mjs) found 2 divergences, recorded in [out-of-domain.json](out-of-domain.json). On equal `Infinity` priorities the candidate is FIFO (`a,b,c,z`) where upstream gives `c,a,b,z`. They also differ on explicit `priority: undefined`. Both inputs were excluded before the build.

## Limits

- The trial used one sample from one model of the same vendor. The model may recall p-queue, since the error message names the domain.
- The fixtures were chosen by the outer operator. The held-back set is a different generator profile, not an independent corpus.
- The evaluation ran on Node 25.9.0 on macOS, not on Node 24.
- Integration with `index.js`, the scheduling of a full queue, and TypeScript types were not exercised.

## Replay

From this directory, with Node 24 or later:

```sh
shasum -a 256 -c inputs.sha256
node check.mjs --reference-only        # self-agreement + mutant kills
node check.mjs candidate/queue.mjs     # differential; exits 0 on full agreement
node probe-out-of-domain.mjs           # exploratory, out of accepted domain
```

To replay the Canon audit, install the engine first: `cp ../../self/standalone-handoff/candidate/{lab.cjs,package.json} "$eng" && (cd "$eng" && npm install --ignore-scripts)`. Then stage `definition/spec.json` and `maps/upstream.map.json` (as `map.json`) beside `upstream/dist/*.js`. Run `node -e 'const r=require(process.argv[1]).audit(process.argv[2],{runTests:false});console.log(r.stats,r.errors)' "$eng/lab.cjs" "$stage"`. Do the same for the candidate with `candidate/queue.mjs`.

A separate Linux replay on Node 24.22.3 matched all 611 accepted cases, reproduced the reference-only controls, and found the same two divergences in the four out-of-domain probes. [Node 24 results](results-node24.json) · [Boundary probes](out-of-domain-node24.json)
