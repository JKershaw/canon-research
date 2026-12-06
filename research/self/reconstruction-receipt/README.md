# Reconstruction receipts

This experiment gives a rebuild a machine-checkable record of its input, the observed request, and the frozen software it returned. The [receipt definition](verifier/spec.json), [map](verifier/map.json), and [evidence](verifier/cases.cjs) let Canon audit the receipt verifier itself. The [observer](observe.py) runs outside the implementer on the Harbour operator's machine. The Canon engine has no dispatch or model-provider dependency.

## What the receipt checks

The observer takes a frozen ZIP containing exactly `INSTRUCTIONS.md` and `spec.json`. In filename order, it joins the two with the literal prefixes `## INSTRUCTIONS.md` and `## spec.json`, a newline after each prefix, and one separator newline between the file contents. The observer checks that exact byte string against the recorded request and verifies the fixed transport framing. It records zero tools, zero prior messages, message roles, the model and raw request and response digests. Any added prompt and message blocks are recorded by location and SHA-256. Additional transport-field names are recorded without their values. The observer freezes and hashes the source extracted from the raw response before transfer.

The [verifier](verifier/verify.cjs) checks that the recorded digests and byte count agree with the supplied files, and that the recorded request obeys the tool and history boundaries. A consistent receipt with additional context is classified as `exploratory`. A consistent capture with only the packet and fixed framing is classified as `packet-only`. A changed artifact, wrong prompt, earlier conversation or missing context evidence fails verification. Authenticity and completeness of the capture still depend on the trusted observer and the provider. A release reviewer can inspect the exact private request and response bodies against their digests.

## Real rebuild C5

The next [definition-first engine change](evidence/v6.spec.json) makes `why` accept an absolute path to a scoped file the same way as its relative path. The [v5 control](evidence/v5-path-control.json) rejects the absolute form. The [working engine after the change](evidence/working-engine-paths.json) and the [fresh C5 rebuild](evidence/C5/paths.json) both return the same result for equivalent paths, while missing and out-of-scope files and lines past the end fail. C5 also retains [11/11 earlier checks](evidence/C5/regressions.json) and passes all [512 graph cases](evidence/C5/graph.json).

Harbour dispatch `b5083ec2-5ca7-4aca-88fc-341c22103` ran the exact observer (SHA-256 `926a6f237a929b0c5b9ce98d10cc3ac714148f908c145d1329e87bf563eb7966`) with the v6 packet (SHA-256 `2f14f3ba57303a9f15d8a9058ee6c9e05a4d09389f674eeeeb9033e4bbeba4b5`). It returned the [frozen source](evidence/C5/lab.cjs) and [real receipt](evidence/C5/receipt.json) through private workspace status records. Both artifact hashes were checked at receipt. Raw captures remain private on the runner.

The [receipt verified as exploratory](evidence/C5/verification.json). The observer captured zero tools and earlier messages and the exact packet text. Claude Code also supplied an additional user block, two system-prompt blocks, and a system message. The validator rejects [three altered copies of that real evidence](evidence/C5/verification-controls.json). Canon's [audit of the verifier](evidence/verifier-audit.json) covers all 943 scoped tokens, with five evidence groups passing.

## Replay

Use Node.js 22.16.0. Run from the repository root.

```sh
record=research/self/reconstruction-receipt
node canon/engine/lab.cjs audit "$record/verifier"
node "$record/verifier/verify.cjs" "$record/evidence/C5/receipt.json" \
  "$record/evidence/v6.spec.json" research/self/definition-led-rebuild/INSTRUCTIONS.md \
  "$record/evidence/C5/lab.cjs"
python3 "$record/why-paths.py" "$record/evidence/C5/lab.cjs" node
```

This research branch extends the exploratory loop. The staged v5 candidate and its release gates are recorded in [the v0.1 candidate review](../v01-candidate/README.md).
