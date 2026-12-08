# wpautop round 2: guard-only `autop.empty`

This round revises one rule. Round 1 found that all 134 of its divergences came from `autop.empty`. The child had read "Strip … if nothing remains" as a rewrite, but upstream only tests the trimmed text. In round 2 the rule says the trim is computed only for the emptiness test. A non-empty input goes to the next stage as the exact original string, with leading and trailing whitespace kept. Nothing else changed ([diff](definition/spec.diff), [freeze note](FREEZE.md)). This is **packet-only exploratory** evidence, as in round 1.

## Method

- **Frozen** at `987e21b` before the request: the round-2 `spec.json`, the unchanged interface and framing, the diff and the hashes ([inputs.sha256](inputs.sha256)).
- **Request:** one fresh Claude Opus 5.5 request through Claude Code 2.1.336 print mode, with the same flags, one-line system prompt and user-text composition as round 1, from an empty mktemp cwd that was still empty afterwards.
- **What the child saw:** framing + interface + round-2 spec only. It never saw round-1 code, the diagnostic copy, tests, corpus or results.
- **Cost:** 64 s, 7,950 output tokens (4,762 of them thinking), $0.208 at list price.
- **Candidate:** [candidate/autop.mjs](candidate/autop.mjs), extracted verbatim and **not repaired**. Hashes are in the [receipt](candidate/receipt.json).
- **Evaluation:** the unchanged round-1 [evaluator](../evaluate.mjs) against the same 1712 recorded PHP 8.4.23 outputs, on Node 25.9.0 / macOS.

## Results

| Group | Round 1 | Round 2 |
|---|---:|---:|
| Fixed seed cases | 110/112 | 112/112 |
| Held-out prose | 356/400 | 400/400 |
| Held-out blocks | 364/400 | 400/400 |
| Held-out pre/raw/comments/multi-line tags | 400/400 | 400/400 |
| Held-out edge | 348/400 | 400/400 |
| **All** | **1578/1712** | **1712/1712** |

**Paired comparison, same cases** ([paired.json](evidence/paired.json), [script](evidence/paired.mjs)):

| | Cases |
|---|---:|
| Agreed in both rounds | 1578 |
| Gained (round-1 miss, now agrees) | 134 |
| Regressed (round-1 agreement, now differs) | 0 |
| Still missing | 0 |

All 134 round-1 misses now agree, including the 4 where a trailing `\n` sits inside an unterminated `<` element. No new mismatches appeared, so none needs classifying. The child's empty stage tests a trimmed copy and continues with `text`. It is a fresh implementation of all 18 rules, not a patch, so the other 17 rules were also re-derived and held on this corpus.

## Caveats

- **Regression evidence only.** The corpus is the one that exposed the gap, and the rule was revised with its divergences in view. Agreement here shows that the revised wording transferred to a fresh build. It is not evidence on unseen inputs, and it does not show equivalence.
- **One sample from one model.** The model recognised the domain more openly than in round 1: its assumptions say a step "follows WordPress's wpautop behaviour". Recall cannot be excluded.
- **The new wording states the fix directly.** This shows that a guard-vs-rewrite clarification is enough. It does not test whether a vaguer revision would have worked.
- The same isolation limits as round 1 apply: the raw API body was not captured, and the outer researcher wrote the definition and fixtures.
- No Canon map or audit was made for this candidate (no extra build).

## Replay

From the trial directory (one level up):

```sh
shasum -a 256 -c inputs.sha256                               # round-1 frozen inputs
(cd round-2 && shasum -a 256 -c inputs.sha256)               # round-2 frozen inputs
node evaluate.mjs round-2/candidate/autop.mjs                # 1712/1712, exits 0
node round-2/evidence/paired.mjs                             # matches round-2/evidence/paired.json
```

To reproduce the request, compose `user.txt` from the round-2 files as described in the receipt (SHA-256 `c20f001b…5ede8`). Then run the receipt's command from an empty directory.
