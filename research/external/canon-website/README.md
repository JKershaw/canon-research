# Rebuilding the Canon website

This experiment starts with a one-sentence website definition and uses the output to decide what the next definition needs to say. Each version is a complete generated HTML file. GitHub Pages serves the returned files byte-for-byte.

## First build

> Canon has a website hosted as a GitHub Page.

The [frozen sentence](v1/definition.txt) was committed at `7af9139`. Harbour dispatch `cf9ae904-521e-4477-9e62-29b7f0d15167` returned a complete [first page](../../../docs/v1/index.html), with navigation, a theme switch, and an FAQ. The page guessed that Canon was a team knowledge base. It advertised features such as instant search and supplied a placeholder clone command. It rendered at 1440 and 390 pixels without a broken fragment, horizontal overflow, a script error, or a remote asset request in the browser test. The missing project identity was the gap to fix. [Receipt](v1/receipt.json) · [Browser observations](v1/browser.json)

## Second build

The [revised definition](v2/definition.txt) was committed at `15a466a`. It describes Canon as research into maintaining a software definition and regenerating the implementation. It requires links to the real evidence and an interactive comparison with the untouched first page. It leaves layout and visuals to the builder. Harbour dispatch `a7750bfa-54ce-4af6-a5f2-f165c10b02fb` returned the complete [second page](../../../docs/v2.html) from the revised text.

The new page explains the rebuild loop, reports the module and Harbour experiments, and shows that v0.1’s live independent rebuild is pending. Its version controls work with the keyboard at both widths, keep their selection visible and surface a link to the first build at `/v1/`. The browser evaluator recognizes the generated checkmark in the active button’s accessible name. [Receipt](v2/receipt.json) · [Browser checks](v2/browser.json)

## Third build

Three reviews of the second build looked at how newcomers read it, how it worked on small screens and with a keyboard, and how well a reader could follow the research evidence. They converged on a concrete problem. The interesting example was below the method and results, and both main actions sent readers away from it. The narrow navigation also wrapped, and readers had to follow a report to see how a definition mapped to a real result.

The [third definition](v3/definition.txt) was frozen at `dc2556f`. It puts a real example in the first screen, makes the version comparison the primary action, and adds a trace from one changed rule to code and checks. Harbour dispatch `bd8ee6ea-47b1-478f-88c5-bb19d2458db1` returned the complete [third page](../../../docs/v3.html). The comparison is side by side on desktop and stacked in reading order on mobile. The keyboard checks confirm stable control names, selection and focus. The page passed at 1440, 390 and 320 pixels. The two earlier builds also passed when exercised at their archive routes. [Receipt](v3/receipt.json) · [Browser checks](v3/browser.json)

## Adding milestones

The [fourth definition](v4/definition.txt) replaced the homepage comparison with criteria drawn from [Canon v0.1](../../v0.1.md) and the [Definition of Done](../../done.md). Harbour dispatch `27b61cc5-6c1f-4fa8-9d3d-b8e0bccc13cb` returned the [first milestones build](../../../docs/v4.html). It passed the browser checks. Visual review showed that the added method cards put the first concrete milestone below the first screen, losing the direct opening from the third version. [Receipt](v4/receipt.json) · [Browser checks](v4/browser.json)

The [fifth definition](v5/definition.txt), frozen at `6aab046`, puts the current evidence and next milestone in the first viewport and brings the roadmap directly after the opening. Harbour dispatch `68f62360-2377-4525-b832-fb6c63f6a4d4` returned a [candidate](v5/index.html) that passed at 1440 and 390 pixels. At 320 pixels, the extra word in the header and the two navigation links made the document 352 pixels wide. [Version 5 receipt](v5/receipt.json) · [Narrow-screen counterexample](v5/browser.json)

The [sixth definition](v6/definition.txt), frozen at `b8f8fe1`, reduces the wordmark to “Canon” and requires the header to fit on one row at the narrowest tested width. Harbour dispatch `91ea137c-f14d-4f3e-91b3-3a2e5c21a946` returned the complete [milestone homepage](../../../docs/v6.html). It passed at 1440, 390 and 320 pixels. The opening preview fits in the first viewport at the specified desktop and phone sizes, and the roadmap distinguishes current evidence, the v0.1 release criteria and what remains to be shown on larger software. Version 5 remains in the research record. [Receipt](v6/receipt.json) · [Browser checks](v6/browser.json)

## Showing what a definition change does

The [seventh definition](v7/definition.txt), frozen at `0fb8377`, adds a checkout illustration. Harbour dispatch `ae944ffa-41e0-4792-81b7-6830fef21f9d` returned the [first interactive build](../../../docs/v7.html). It passed the original interaction, keyboard, announcement and no-script checks. In Chromium at 390 by 844 CSS pixels, jumping to the example and switching to £50 put the changed £40 row at 887–931 pixels from the top of the viewport. The introductory step cards kept the control and changed outcome from appearing together. [Receipt](v7/receipt.json) · [Browser checks](v7/browser.json)

The [eighth definition](v8/definition.txt), frozen at `3116a1d`, puts the choices and results first and requires them to fit together on a typical phone. Harbour dispatch `ce7439bc-7bb0-48ae-b39c-d175bf3fb15d` returned the complete [eighth homepage](../../../docs/v8.html). Chromium exercised the £30 and £50 thresholds with £20, £40 and £60 baskets at 1440, 390 and 320 pixels. Only the £40 result changes. The controls and all three results are visible together at 390 by 844 pixels for both thresholds. The checks also cover keyboard focus, the live announcement and the static fallback at 320 pixels. The browser example illustrates a definition change by running a small rule locally. [Receipt](v8/receipt.json) · [Browser checks](v8/browser.json)

Each run used `claude-opus-5-5`, a fresh tool-free request and the same system framing. The supplied user message was the corresponding frozen definition. All receipts record additional Claude Code context, so the runs are exploratory. Authoring and model costs were unmeasured.

## Inspect, replay, or publish

- Use the archived comparison to inspect the first two definitions and their associated pages. The first page includes the model’s initial guesses as experiment evidence. [Website rebuild history](https://www.jkershaw.com/canon-research/v3.html)
- Run `python3 research/external/canon-website/check.py VERSION` from the checkout with Python Playwright and Chromium. `VERSION` is an integer from 1 to 8. The checker intercepts requests and serves only the committed HTML bytes. Version 5 reproduces the recorded narrow-screen failure.
- GitHub Pages serves `main` from `/docs`. `docs/index.html` is the current build, now made from [Canon's own tree](../../self/tree/README.md). Earlier builds live at `docs/v1/index.html`, `docs/v2.html`, `docs/v3.html`, `docs/v4.html`, `docs/v6.html`, `docs/v7.html` and `docs/v8.html`.

The next definition change can be as large as the project needs. Freeze the revision and its observable requirements first, rebuild the whole page in a fresh session, keep the returned source, and compare the old and new versions with the same browser entry points.

A follow-on experiment used this homepage and a second site to test reusable static-page and editorial-style rules. [Definition pack trial](../definition-packs/README.md)
