# Harbour queue overlap extension: retry

This retry resumes the [blocked trial 3](../README.md). It captures one compatibility rule for overlapping queue refreshes in [Harbour at `6d9d708e`](https://github.com/JKershaw/LinearViewer/tree/6d9d708e68b3529b4ebab5fd6f2002482859ae77). The rule extends the published [v2 definition](https://github.com/JKershaw/canon-research/tree/afade9199e6d723864e2a0033452f8e83716c3f4/research/external/harbour-queue/v2) at Canon `afade91`. The rule records observed behaviour and does not decide what the product should do. Choosing to protect the newer result, as H1 did, is left to a later product decision.

## Reference

The evaluator used temporary excerpts of the three pinned files. They had their original line numbers, and unneeded lines were blank. The excerpt ZIP had SHA-256 `c958dc97aa36f813d96531b8007700a3a474ba83a10a642f6c41504ad26d6c9c`, which matched the supplied digest. The excerpts were unpacked into a disposable evaluator directory outside this checkout. They were not committed or published, and the builder never saw them. The licence and scope are the same as in the [earlier experiment](https://github.com/JKershaw/canon-research/tree/afade9199e6d723864e2a0033452f8e83716c3f4/research/external/harbour-queue#reference-and-replay). Whole-blob hashes come from the operator's second unauthenticated fetch, as recorded in the [blocked trial](../README.md#reference-recovery). Blanking lines changes the excerpts' own hashes, so this run could not recompute those whole-blob hashes. `warning-reference.mjs` was derived with `sed -n '26p;107,118p;137,140p'`. Every slice the three probes needed was present.

## Verification before freezing

The existing `check-overlap.py` probe was run against upstream before the freeze. It reproduced the [earlier baseline](https://github.com/JKershaw/canon-research/blob/afade9199e6d723864e2a0033452f8e83716c3f4/research/external/harbour-queue/evidence/baseline-overlap.json): the newer result appears first, then the late older result replaces it. [Pre-freeze overlap result](evidence/baseline-overlap.json)

## Frozen inputs

The [extension](spec-extension.json) adds one node, `refresh-overlap`, which refines `refresh`. The [contract](INSTRUCTIONS.md) is the v2 contract with one change: the host may now call refresh while earlier reads are outstanding. [`base-spec.json`](base-spec.json) is a byte copy of the published v2 definition. These files were committed locally in `3e2a3752` before the builder call. That commit was not pushed and exists only in the disposable checkout. The exported patch carries the same bytes.

| File | SHA-256 |
| --- | --- |
| `spec-extension.json` | `101e5d6b4658c4dde9fff0a5db34b76f8a5ea9452f3554e1497ac97c3b77e958` |
| `INSTRUCTIONS.md` | `f74e726995eb8517bfba2c022b59ad43471d5a6abed7303121166c6b13d19e55` |
| `base-spec.json` | `aa8389a6bbb69006c01b5f753e15c3a12d14156f198ad4b3b8f7f06e3fc8cb19` |
| [Builder packet](evidence/builder-packet.md) | `31b2b502850a40a8965655971a974b26f295ca04822f2d943aae061a0a4c91e2` |

## Builder

The builder was a single Claude Opus 5.5 request. It ran in an empty directory with no tools and no earlier messages:

```
claude -p --model claude-opus-5-5 --tools "" --no-session-persistence --output-format json < packet.md
```

The run used Claude Code 2.1.336 and took one turn. It lasted 84 s and produced 11,423 output tokens, with a reported cost of $0.27. Claude Code adds its own system context, so the run's profile is exploratory and does not count as independent reconstruction. The response contained one source block, which was saved unchanged as [`rebuild/lab.cjs`](rebuild/lab.cjs) (SHA-256 `4a09cd84…`). The source was not edited after it was returned. [Full response](evidence/builder-response.md) · [Receipt](evidence/receipt.json)

## Results

The older comparisons used the unchanged v2-era probes at `afade91`:

| Check | Upstream | Candidate |
| --- | ---: | ---: |
| Warning cases | 56/56 | 56/56 |
| Browser groups at 1000 px | 8/8 | 8/8 |
| Browser groups at 390 px | 8/8 | 8/8 |

The new check used the overlap probe with deterministic mocked reads, resolving the second read before the first:

| Observation | Upstream | Candidate |
| --- | --- | --- |
| Newer result shown first | yes | yes |
| Late older result replaces newer | yes | yes |
| Final view shows newer | no | no |

[Warning](evidence/warning.json) · [Browser](evidence/browser.json) · [Overlap](evidence/overlap.json)

## Deviations and limitations

- **Launcher path:** the probes hard-code `/usr/bin/chromium`. In temporary evaluator copies only, the launcher path was changed to Playwright's cached Chromium build 1228, version 149.0.7827.55, not 156. No other probe lines changed.
- **Runtime versions:** Node was v25.9.0, not 22.16.0. Python Playwright 1.65.3 was installed in a disposable virtual environment.
- **Overlapping failures:** the overlap probe covers only two successful reads. The extension also applies rejected reads in settlement order, but that path was inferred from the upstream refresh function and was not observed in a browser.
- **Probe coverage:** the probe tests one schedule with two reads, so it cannot show equivalence. Structural audit and the receipt verifier were not run because of the time budget.
- **Live API:** no live API calls or writes were made.
