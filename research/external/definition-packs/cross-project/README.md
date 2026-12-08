# One stylesheet, two delivery interfaces (Canon V1 trial 5)

The [trial definition](definition.md) was frozen before any check ran. The pinned subjects are listed in [`inputs.sha256`](inputs.sha256). Two accepted projects already implement the [editorial style pack](../packs/editorial-style-v1.md) seam: the [pack field guide](../sites/field-guide/index.html) (a static file beside the page) and the [Stock Tally v4 service](../../stock-service/v4/service.cjs) (its own `GET /theme.css` route reading the file beside `service.cjs`). The accepted [Harbour dashboard v2 definition](../../harbour-operator-dashboard/v2/definition.md) is the incompatible control.

## Results

**Composition seam ([`compose.py`](compose.py), run before any build).** [Result](compose-result.json). The field guide and Stock Tally fulfil the seam: each loads `./theme.css` after its page styles, marks a `data-primary-action` element and has a delivery path for a companion file. The dashboard conflicts. `editorial-style.hooks` requires a companion stylesheet, but the dashboard rule says "One file. Inline CSS and JavaScript only. … No … other external resources." Its accepted page also has no theme link and no primary-action hook. Resolving this conflict needs a decision in a source definition, such as an inline-delivery revision of the pack or a dashboard exception. A composer that overrides either rule silently would hide it. This trial does not attempt that resolution.

**Shared bytes, two apps ([`check.cjs`](check.cjs)).** [Result](result.json): **37/37** checks passed. `render_theme.py` produced the palette v1 stylesheet `52acb43f…21ec` and the palette v2 stylesheet `0d326d9a…5253`. Both hashes equal the values recorded in [`../browser.json`](../browser.json), and generating them made zero model calls. Temporary copies of both apps received the same bytes for each palette. Both apps served those bytes over HTTP as `text/css`. In Chromium 143.0.7499.4 at 390×844:

- In both apps, `[data-primary-action]` had a computed background equal to the palette accent and white text.
- Keyboard Tab focus on that action gave a `3px solid` outline in the focus colour with a 3px offset.
- In the field guide, pressing Enter on the action moved to `#steps` with the Steps heading near the top, and the section listed three actions.
- In Stock Tally, an adjustment submitted from the keyboard returned 204 and the status showed "Recorded". A further `POST /adjustments` followed by `GET /totals` gave `[["AB12",5]]`, and the reloaded page table showed the same total.
- No request left `127.0.0.1`, and the source bytes of both subjects were unchanged.

## Deviations and failed runs

- [Run 1](result-run1-evaluator-timing.json) passed 33/35. It measured the Steps position immediately after the hash changed and missed the guide's `scroll-behavior: smooth`. [Run 2](result-run2-smooth-scroll.json) waited up to 3 s and still saw `scrollY` 0. The hash was correct, but headless Chromium did not move the smooth scroll forward. Run 3 sets `reducedMotion: 'reduce'`, which makes the guide's own media rule switch to instant scrolling. The accepted pack check verified only the hash and section content. The "in view" assertion is a stricter addition, so the default-motion scroll position remains unobserved in this environment.
- Runtime: Node v25.9.0 rather than the Node 24 stated in the Stock Tally runtime contract, plus Python 3.13.5 and playwright-core 1.57.0 installed in a scratch directory with no global install. The run used one viewport only. Width coverage at 1440, 390 and 320 comes from the earlier trial.
- The same operator wrote the definition, the composition check and the evaluator, having seen both apps. This was not an independent evaluation.

## What this establishes

One deterministic stylesheet artefact, unchanged byte for byte, satisfied the pack's action and focus contract in two projects with different runtimes and delivery mechanisms: a static file and a Node service route. Neither project's HTML or source changed, and the projects' own behaviour passed the bounded checks: the guide's step jump and the stock write and total. The pack seam is an asset interface, a companion `./theme.css`, and not just a set of style rules. A project whose definition forbids companion assets is therefore incompatible with editorial-style v1 as written, and a small check over pinned definitions detects this before any build. The evidence does not show compatibility for other projects, other palettes, interface changes, colour contrast, other browsers or widths in this run, or that the dashboard conflict has a good resolution.

## Replay

From this directory with Python 3, Node and a cached Playwright Chromium:

```sh
shasum -a 256 -c inputs.sha256
python3 -I compose.py
pw=$(mktemp -d) && (cd "$pw" && npm init -y >/dev/null && npm i playwright-core@1.57.0)
NODE_PATH="$pw/node_modules" node check.cjs > result.json
```
