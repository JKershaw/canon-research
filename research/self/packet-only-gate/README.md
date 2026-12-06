# Packet-only reconstruction admission

Canon now defines and audits the rules for admitting a reconstruction to evaluation. The [admission definition](verifier/spec.json) was frozen before its [verifier](verifier/gate.cjs) was written. The verifier checks the exact frozen definition and interface text, the single-user request and fixed framing, the complete response from the requested model, and the exact source bytes returned. It emits a result with the artifact hashes and exits nonzero when evidence fails. It reads the submitted source as bytes. Behavioural checks remain an evaluator step.

The [Harbour operator probe](evidence/harbour-bare-probe.json) found that Claude Code 2.1.336 supports `--bare`, which skips the existing subscription login and requires an API key or configured helper. The local request capture showed two additional system blocks, an empty system message, and five unexpected top-level fields. The attempt stopped at authentication before any model output. The capture records the locally assembled request.

The [direct runner](run-anthropic.cjs) makes one stateless call to the official Anthropic Messages endpoint. It constructs only the verified request fields, saves the raw request and response in a private directory, and freezes the returned source before emitting its admission result. It uses an authorized `ANTHROPIC_API_KEY` supplied to the trusted runner process. The verifier and Canon engine need no model credentials. Both the runner and its capture stay outside the implementer context.

## What has been checked

- Canon mapped **699/699** tokens in the verifier and passed **6/6** linked evidence groups. The controls cover altered prompt and framing, earlier messages, tools, additional fields, duplicated keys, incomplete responses and changed source. [Canon audit](evidence/gate-audit.json)
- **4/4** simulated transport checks passed. They cover an exact captured exchange with private file permissions, authentication refusal, a truncated response, and missing credentials. The simulated exchange is a test of the adapter and verifier. [Transport evidence](evidence/simulated-transport.json)
- The existing C7 metadata-only receipt fails this intake check in place of a raw capture. Its previous verified exploratory classification still applies. [C7 admission control](evidence/c7-intake-control.json)

An unauthenticated `HEAD` confirmed reachability of the official endpoint with HTTP 405. The live call was deferred, and the formal v0.1 independence gate remains open.

## Replay

Use Node.js 22.16.0 from the Canon checkout.

```sh
gate=research/self/packet-only-gate
node canon/engine/lab.cjs audit "$gate/verifier"
node --require ./research/self/v01-candidate/file-stdout.cjs "$gate/check-runner.cjs"
```

For a live run, use the v8 [definition](../../../canon/definition/spec.json) and [contract](../module-scope/INSTRUCTIONS.md) frozen at `7f2ee25` in a trusted environment. Supply the credential through the runner's approved secret binding. This process sends only those two files with the fixed framing, and the approved model request can incur inference charges. Keep raw captures with the operator.

```sh
node "$gate/run-anthropic.cjs" canon/definition/spec.json \
  research/self/module-scope/INSTRUCTIONS.md APPROVED_MODEL_ID

# Use the private capture directory reported by the runner.
node "$gate/verifier/gate.cjs" canon/definition/spec.json \
  research/self/module-scope/INSTRUCTIONS.md \
  "$capture/request.json" "$capture/response.json" "$capture/lab.cjs"
```

The result establishes what was in the supplied capture. Its strength depends on a trusted observer capturing the exchange it actually made. A synthetic capture can pass the byte checks, so an admission result alone cannot attest to a real provider call or a model's training exposure. After a qualifying live capture, the evaluator can replay the [frozen Canon acceptance checks](../module-scope/README.md) on the exact source identified by the report. Promotion still requires the other [v0.1 criteria](../../v0.1.md#release-gate).
