# Harbour queue overlap extension: blocked

Canon V1 trial 3 aimed to capture one compatibility rule for overlapping queue refreshes. In the earlier [Harbour queue research](https://github.com/JKershaw/canon-research/tree/afade9199e6d723864e2a0033452f8e83716c3f4/research/external/harbour-queue), the browser displays the response that arrives last, even when it belongs to the older request. The plan was to verify this again with the existing `check-overlap.py` probe, freeze a small definition extension, run one fresh tool-free builder call and compare the result with upstream.

## Blocker

The reference is [Harbour at `6d9d708e`](https://github.com/JKershaw/LinearViewer/tree/6d9d708e68b3529b4ebab5fd6f2002482859ae77). On 2026-12-08 it could not be sourced within the public boundary that the earlier experiment established.

- Unauthenticated `raw.githubusercontent.com` requests for `public/common.js`, `public/dispatch.js` and `lib/consumer-poll-warning.js` at the pinned revision returned HTTP 404.
- `https://github.com/JKershaw/LinearViewer` and the public REST endpoint for the repository also returned HTTP 404.

The earlier experiment replayed exact excerpts of public blobs and did not establish redistribution terms. Fetching the files with personal credentials would move outside that public scope, so no upstream source was retrieved or used.

## Consequences

- The probe did not re-verify the upstream overlap behaviour. The only evidence is the earlier [baseline-overlap.json](https://github.com/JKershaw/canon-research/blob/afade9199e6d723864e2a0033452f8e83716c3f4/research/external/harbour-queue/evidence/baseline-overlap.json) at Canon `afade91`.
- No definition extension or runtime contract was frozen, and no builder call was made. No candidate exists.
- No warning, browser or overlap checks were run, for either the older suites or the new check.

## Environment notes

These notes apply to the next attempt. The host had Node.js v25.9.0 rather than the recorded 22.16.0. It had no `/usr/bin/chromium`, but Playwright's Chromium build 1228 was cached. Python Playwright 1.65.3 was installed in a disposable virtual environment and was not installed globally. The existing probes hard-code `/usr/bin/chromium`, so running them here would need a launcher shim.

## Resuming

The trial can resume once the pinned blobs can be fetched publicly again, or once the owner states the licence and scope for credentialed replay. Use these blob hashes, which are unchanged from the earlier experiment: `common.js` `676ed1b5…`, `dispatch.js` `3898a4c1…` and `consumer-poll-warning.js` `94e5fb7c…`.

Harbour dispatch `8c10a114-668d-40dc-ac7d-20a30ec96820` returned the [operator report](handoff.json).

## Reference recovery

A separate unauthenticated fetch from the cloud evaluator returned all three original files. Each file's Git blob hash matched the earlier record. The runner's HTTP 404 did not reproduce on this access path. The retry will use only the byte-verified excerpts needed by the evaluator, passed temporarily to the outer Harbour operator. The builder's input remains the frozen definition and contract.

The retry recovered the upstream comparison. [Completed compatibility capture](retry/README.md)
