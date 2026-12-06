# A queue rebuilt through Harbour

This trial applies the existing Canon engine and reconstruction receipt to a small stateful open-source library. The question was whether a fresh build could reproduce a defined public behaviour across sequences of operations. It used Node.js 22.16.0 and required no Canon engine changes.

## Frozen reference and inputs

The reference is `yocto-queue` 0.1.0, an MIT-licensed npm release from Git revision `af91c37f51aecf607ca2261b907b9d86b6a69e77`. The [runtime source](reference/index.js), [package metadata](reference/package.json), [upstream README](reference/UPSTREAM.md) and [license](reference/LICENSE) come from the published tarball. Its npm integrity value is `sha512-rVksvsnNCdJ/ohGc6xgPwyN8eheCxsiLM8mxuE/t/mOVqJewPuO1miLpTHQiRgTKCLexL4MeAFVagts7HmNZ2Q==`. The runtime file has SHA-256 `03423d2c5abaa4c0c64eac47cc67f29cb7c7ed716393aad5b10ccfd27e947949`.

Six rules describe constructor state, enqueue, dequeue, clear, size and iteration. The definition, version-specific map and evaluation were authored against the reference and frozen in `5791f64` before dispatch. The reconstruction ZIP contained only the generic [definition](reference/spec.json) and [interface contract](INSTRUCTIONS.md). Its SHA-256 is `a21fd5b04766a65baa0119d73cba2c3ddde928491d2b6e0ce472cf145204d5e0`. The defined domain includes iteration while the queue is unchanged. It leaves the representation and the return values of enqueue and clear to the implementer.

## Run and observations

Harbour dispatch `97498c90-264e-4741-954f-8902fbd28604` used the existing trusted outer process and requested a single tool-free Claude Code call with `claude-opus-5-5`. The [frozen source](rebuild/index.js) came back byte-for-byte through the status channel before evaluation. The [receipt](evidence/q1-receipt.json) and [verification](evidence/q1-verification.json) record the exact packet text, zero tools, zero earlier messages, and additional CLI context. The verified profile is exploratory. The private raw capture remains with the operator. Harbour took about 42 seconds from claim to completion, including the outer session and transfer. Model tokens, cost and manual mapping time were unmeasured.

| Audit | Upstream | Rebuild Q1 |
| --- | ---: | ---: |
| Mapped scoped tokens | 209/209 | 231/231 |
| Passing linked evidence groups | 5/5 | 5/5 |
| Sequences matching the array oracle | 15,625/15,625 | 15,625/15,625 |

The [stateful oracle](sequence-check.cjs) enumerates all six-operation sequences over enqueue A, enqueue B, enqueue `undefined`, dequeue and clear. After each step it compares return values in scope, size and FIFO iteration, for 93,750 observations of queue state per implementation. Separate [linked cases](reference/cases.cjs) include object identity and instance independence. Source review confirms that dequeue in both versions does a fixed number of pointer and counter operations regardless of queue length. The finite sequence corpus does not establish performance or arbitrary-length behaviour.

Both builds use the same linked-list structure and very similar method bodies. The rebuild uses private fields, returns `undefined` explicitly when empty, and releases its tail pointer when the last element is removed. These are implementation differences within the defined domain. The experiment cannot distinguish ordinary convergence on a common implementation from familiarity with public source code. It therefore demonstrates the evaluation workflow and agreement in the observed domain. An intentionally different representation would be a stronger follow-up for replaceability.

The [explorer](explorer.html) displays the executed Canon audits. Switch between builds to see how the same rules map to each implementation, then select a source line to trace it back to its rules. The separate [sequence report](evidence/q1-sequences.json) records the stateful oracle results.

## Replay

Run these commands from the repository root with Node.js 22.16.0.

```sh
trial=research/external/yocto-queue-0.1.0
node canon/engine/lab.cjs audit "$trial/reference"
node canon/engine/lab.cjs audit "$trial/rebuild"
(cd "$trial" && node sequence-check.cjs reference/index.js rebuild/index.js)
node research/self/reconstruction-receipt/verifier/verify.cjs \
  "$trial/evidence/q1-receipt.json" "$trial/reference/spec.json" \
  "$trial/INSTRUCTIONS.md" "$trial/rebuild/index.js"
```
