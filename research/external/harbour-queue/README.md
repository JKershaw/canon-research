# Harbour queue scaling experiment

The earlier [queue library rebuild](../yocto-queue-0.1.0/README.md) exercised six rules for an in-memory object. This experiment adds a clock, a browser, asynchronous reads, and navigation to Harbour's queue display. The [eleven-rule definition](spec.json), [host contract](INSTRUCTIONS.md) and baseline comparisons were frozen in `63e30d2` before dispatch. The freeze covers a read-only queue slice with at most one refresh in flight.

## Scale checks

1. **Runner-warning rule.** The extracted upstream module passes 56 combinations of status and last poll time on Node.js 22.16.0. The cases include a runner that has never been seen, invalid and future timestamps, and both sides of the strict 20-minute boundary. [Baseline warning results](evidence/baseline-warning.json)
2. **Queue display and refresh.** The pinned Harbour source passes eight browser check groups at both 1000 px and 390 px in Chromium 156.0.8078.79. The fixture invokes the actual renderer and refresh functions with a synthetic reader. It verifies source and task links, warning visibility, prompt preview, empty state and failed-read recovery. This exercises the client slice with a controlled data source. [Baseline browser results](evidence/baseline-browser.json)
3. **Overlapping reads.** A separate probe resolves the second refresh before the first. The upstream UI first shows the new result, then replaces it with the old result. The production poll uses a timer and does not await the prior refresh. This behaviour lies outside the frozen one-read contract. A broader definition would have to decide which result wins and what to do when that read fails. [Baseline overlap results](evidence/baseline-overlap.json)

## Rebuild H1

Harbour dispatch `33fd8611` passed the frozen two-file packet to one Claude Opus 5.5 request. The packet SHA-256 was `ad5e76fc87a9702808a2ad4f8a6ea6a9b4238592610aafa0e47b3fdd001cdae8`. The [receipt](evidence/h1-receipt.json) verified the frozen inputs, the returned source, zero tools and zero earlier messages. Claude Code supplied additional context, so the verified profile is exploratory. Harbour took roughly 109 seconds to claim the task and 72 seconds from claim to completion. Those times include dispatch overhead. Model token cost and authoring time were unmeasured. [Verification result](evidence/h1-verification.json)

The [rebuild](rebuild/lab.cjs) creates named DOM regions and uses labelled metadata in place of upstream's HTML-string rows and chips. Canon structurally mapped 1,671/1,671 of its tokens across eleven rules and 31 anchors. The structural audit used no integrated cases. Evaluation ran separately on Node and Chromium. Both implementations passed all 56 [warning cases](evidence/h1-warning.json). On the normalized browser harness, upstream passed eight groups and H1 passed seven groups at both widths. [Structural report](evidence/h1-structural.json) · [Browser comparison](evidence/h1-browser.json)

The initial browser adapter counted the rebuild's enclosing named section as one more row. The normalized adapter identifies the actual rows, still checks that a row is a named accessible region, and disregards case in execution labels. It records other groups even when a label is missing. The original [harness result](evidence/h1-browser-frozen.json) and its code at `63e30d2` are preserved. The definition and returned source bytes are unchanged across both comparisons.

The one remaining difference is an ambiguity in the definition. Harbour treats the literal prompt name `Prompt` as a placeholder and falls back to the non-custom kind, so the fixture displays `research`. The definition called for the prompt name when “meaningful” and left the placeholder unspecified. H1 treats it as a name, then suppresses its repetition as a title. The proposed clarification is to treat `Prompt` as absent when choosing an execution label, then use the non-custom kind and suppress a label matching the title. H1 is still useful evidence with this difference recorded.

The overlap probe showed an implementation choice in the other direction. H1 tracks refresh generations and kept the newer result once the older response arrived. Upstream displayed the late older result. Since overlapping reads were outside the frozen contract, the observation identifies a candidate rule for wider polling rather than a defect against this experiment. [Overlap comparison](evidence/h1-overlap.json)

The [definition revision and H2 rebuild](v2/README.md) test the clarified execution label against the same browser cases.

## Source audit boundary

The existing engine parses scoped files as classic JavaScript scripts. The native ES module is executable by Node and passes the warning cases. Canon maps 129/129 tokens but still reports a syntax error on `export`. Removing the three `export` keywords gives a script control at 126/126 without an error. That control tests the parser setting and does not represent a source migration. Adding separate HTML and CSS silently leaves them outside automatic discovery, and putting them explicitly in scope attempts to parse them as JavaScript. Full JavaScript token coverage cannot account for those browser assets. [Audit probe results](evidence/audit-boundary.json)

The smallest next engine proposal for native Harbour code is support for an explicit source mode per JavaScript file, with the current script behaviour as the default for existing definitions. Browser evidence can cover links, accessible names, user actions and responsive outcomes while markup and style remain outside the structural audit. A future trial can test whether separate language-specific mappings are worth the added effort.

## Reference and replay

The reference is [Harbour at `6d9d708e`](https://github.com/JKershaw/LinearViewer/tree/6d9d708e68b3529b4ebab5fd6f2002482859ae77). Tests load exact excerpts from the pinned published blobs. Original files are fetched into a disposable directory for replay because this experiment did not establish their redistribution terms. No production tokens, issue content, or dispatch prompts are used as fixtures.

| File | Git blob SHA-1 | Excerpts used |
| --- | --- | --- |
| `public/common.js` | `676ed1b59a67adce1d2b0a111db73e4bbb486b5c` | 38–46, 58–60, 75–80, 364–371, 402–407, 433–502 |
| `public/dispatch.js` | `3898a4c1e4176151a36128e121417f5d173fe68c` | 686–699, 704–714 |
| `lib/consumer-poll-warning.js` | `94e5fb7cd9066f3cd3c8142f4558165cfff1f9d1` | 26, 107–118, 137–140 |

Run from the Canon checkout with Node.js 22.16.0, Python Playwright and headless Chromium at `/usr/bin/chromium`.

```sh
trial=research/external/harbour-queue
reference=$(mktemp -d)
revision=6d9d708e68b3529b4ebab5fd6f2002482859ae77
base=https://raw.githubusercontent.com/JKershaw/LinearViewer/$revision
curl -fsS "$base/public/common.js" -o "$reference/common.js"
curl -fsS "$base/public/dispatch.js" -o "$reference/dispatch.js"
curl -fsS "$base/lib/consumer-poll-warning.js" -o "$reference/consumer-poll-warning.js"
git hash-object "$reference/common.js" "$reference/dispatch.js" "$reference/consumer-poll-warning.js"
sed -n '26p;107,118p;137,140p' "$reference/consumer-poll-warning.js" > "$reference/warning-reference.mjs"
node "$trial/check-warning.cjs" "$reference/warning-reference.mjs"
python3 "$trial/check-browser.py" "$reference"
node "$trial/check-audit-boundary.cjs" "$reference/warning-reference.mjs"
python3 "$trial/check-overlap.py" "$reference"
```

Supply `"$trial/rebuild/lab.cjs"` as the second argument to `check-warning.cjs` or as `--candidate` to each Python browser probe to include H1. The normalized browser comparison exits with status 1 for the recorded label difference.

```sh
node research/self/reconstruction-receipt/verifier/verify.cjs \
  "$trial/evidence/h1-receipt.json" "$trial/spec.json" \
  "$trial/INSTRUCTIONS.md" "$trial/rebuild/lab.cjs"
node -e 'console.log(require("./canon/engine/lab.cjs").audit(process.argv[1], {runTests:false}).stats)' \
  "$trial/rebuild"
```
