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

The [third definition](v3/definition.txt) was frozen at `dc2556f`. It puts a real example in the first screen, makes the version comparison the primary action, and adds a trace from one changed rule to code and checks. Harbour dispatch `bd8ee6ea-47b1-478f-88c5-bb19d2458db1` returned the complete [third page](../../../docs/index.html). The comparison is side by side on desktop and stacked in reading order on mobile. The keyboard checks confirm stable control names, selection and focus. The page passed at 1440, 390 and 320 pixels. The two earlier builds also passed when exercised at their archive routes. [Receipt](v3/receipt.json) · [Browser checks](v3/browser.json)

Each run used `claude-opus-5-5`, a fresh tool-free request and the same system framing. The supplied user message was the corresponding frozen definition. All receipts record additional Claude Code context, so the runs are exploratory. Time from dispatch claim to completion was about 97, 77 and 141 seconds, including the observer and transfer. Authoring and model costs were unmeasured.

## Inspect, replay, or publish

- Use the live comparison to inspect the first two definitions and their archived pages. The first page includes the model’s initial guesses as experiment evidence. [Canon website](https://www.jkershaw.com/canon-research/)
- Run `python3 research/external/canon-website/check.py 1`, `python3 research/external/canon-website/check.py 2` and `python3 research/external/canon-website/check.py 3` from the checkout with Python Playwright and Chromium. The checker intercepts requests and serves only the committed HTML bytes.
- GitHub Pages serves `main` from `/docs`. `docs/index.html` is the current frozen build. Earlier builds live at `docs/v1/index.html` and `docs/v2.html`.

The next definition change can be as large as the project needs. Freeze the revision and its observable requirements first, rebuild the whole page in a fresh session, keep the returned source, and compare the old and new versions with the same browser entry points.
