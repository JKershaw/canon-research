# Harbour queue definition revision 2

The [H1 result](../README.md) exposed an ambiguity in the execution label. Upstream treats the exact prompt name `Prompt` as a placeholder for this label. H1 kept the name and then suppressed it because it matched the title, so the visible kind `research` disappeared. The [revised definition](spec.json) explicitly applies the placeholder fallback, excludes the generic kind `custom`, and suppresses a label that duplicates the displayed title. The definition was committed in `11ae245` before dispatch. The interface is the [same read-only contract](../INSTRUCTIONS.md).

Harbour dispatch `5fbe452b-d627-4c49-b063-cdb358800da7` returned H2 from one Claude Opus 5.5 request. The two-file ZIP has SHA-256 `0c1141b533f7f5d11582ac1d25593d03530d6930949e9e23982011b66f7e293e`. The receipt confirms the exact packet and frozen source, with zero tools and prior messages. Claude Code added context, giving the run an exploratory profile. The dispatch waited about 19 seconds and was active for about 80 seconds. Model token usage and cost were unmeasured. [Receipt](evidence/h2-receipt.json) · [Verification](evidence/h2-verification.json)

| Check | H1 | H2 |
| --- | ---: | ---: |
| Warning cases | 56/56 | 56/56 |
| Browser groups at 1000 px | 7/8 | 8/8 |
| Browser groups at 390 px | 7/8 | 8/8 |
| Structurally mapped tokens | 1,671/1,671 | 1,831/1,831 |

H2 displayed `research` in the placeholder case using the existing normalized browser harness. The warning test and the browser fixture are the same ones used for H1. Compare the [H1 browser result](../evidence/h1-browser.json) and [H2 browser result](evidence/h2-browser.json). [H2 warning results](evidence/h2-warning.json) · [H2 structural report](evidence/h2-structural.json)

The diagnostic overlap probe recorded another difference. H1 remembered the latest request and protected the newer view. H2 allowed the later-arriving older result to replace the view, matching upstream under that schedule. The frozen one-read scope allows either implementation. Preserving the preferable H1 behaviour in a future polling slice requires an explicit rule and evidence about overlap and failed reads. [H1 overlap](../evidence/h1-overlap.json) · [H2 overlap](evidence/h2-overlap.json)

Use the [reference and replay instructions](../README.md#reference-and-replay) and supply `research/external/harbour-queue/v2/rebuild/lab.cjs` as the candidate path to the warning and browser checks. The H2 browser comparison exits successfully.
