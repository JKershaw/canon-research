# Cross-project pack seam trial (Canon V1 trial 5)

Frozen before any check was run. Question: can one rendered editorial stylesheet feed two accepted projects that load it through different delivery interfaces, and does the pack's companion-stylesheet seam correctly refuse a project whose own rules forbid companion assets?

## Subjects (pinned in `inputs.sha256`, never edited)

| Role | Subject | Delivery of `theme.css` |
| --- | --- | --- |
| Compatible A | Pack field guide, `../sites/field-guide/index.html` | Static file beside the page, served by a plain local file server |
| Compatible B | Stock Tally v4 HTTP service, `../../stock-service/v4/service.cjs` (UI rules from `stock-service/v2/definition.md`, `service.page`) | Read from the service's own directory and served by its `GET /theme.css` route |
| Incompatible control | Harbour dashboard v2 definition, `../../harbour-operator-dashboard/v2/definition.md` | None allowed: "One file. Inline CSS and JavaScript only. … No … other external resources." |

Pack: `../packs/editorial-style-v1.md` (`editorial-style.hooks`, `editorial-style.theme`). Palettes: `editorial-palette-v1.json` (rust `#8b2f22`) and `editorial-palette-v2.json` (blue `#214d78`). Renderer: `../render_theme.py`. No model calls produce CSS.

## Checks

1. `compose.py` (test-only, stdlib): for each project, compare the pack's asset seam (companion `./theme.css` loaded after page styles, a `data-primary-action` element) with what the project's definition and pinned artefact declare. Expected: field guide and Stock Tally fulfil the seam; the dashboard conflicts on `editorial-style.hooks` versus its one-file rule. The check runs before any build and must report exactly that.
2. `check.mjs` (evaluator): render each palette once; copy the same bytes into a temporary field-guide site and a temporary Stock Tally copy with a disposable `STOCK_FILE`. In Chromium at 390×844 for each palette and app:
   - stylesheet bytes fetched over HTTP equal the rendered bytes and the other app's bytes;
   - computed `[data-primary-action]` background and text colour equal `accent` and `accentText`;
   - after keyboard Tab navigation to the primary action, computed outline is `3px solid focus` with 3px offset;
   - project behaviour: field guide — activating the action by keyboard moves to `#steps` and the Steps heading is in view; Stock Tally — a keyboard-submitted adjustment is recorded (204), `GET /totals` shows the expected total and the page's table shows it;
   - no request leaves `127.0.0.1`;
   - subject source bytes are unchanged after the run.
3. Pass means every check passes for both palettes in both apps and the composition check matches expectation. Any unresolved failure stops the trial.

## Out of scope

No pack compiler, no core changes, no change to subjects or production data, no rebuild of the dashboard, no independent reconstruction, one viewport only (prior width coverage is in `../browser.json`).
