# Rebuilding the Canon website

This experiment starts with a one-sentence website definition and uses the output to decide what the next definition needs to say. Both versions were generated as complete HTML files. The publishable folder contains the two returned files byte-for-byte.

## First build

> Canon has a website hosted as a GitHub Page.

The [frozen sentence](v1/definition.txt) was committed at `7af9139`. Harbour dispatch `cf9ae904-521e-4477-9e62-29b7f0d15167` returned a complete [first page](../../../docs/v1/index.html), with navigation, a theme switch, and an FAQ. The page guessed that Canon was a team knowledge base. It advertised features such as instant search and supplied a placeholder clone command. It rendered at 1440 and 390 pixels without a broken fragment, horizontal overflow, a script error, or a remote asset request in the browser test. The missing project identity was the gap to fix. [Receipt](v1/receipt.json) · [Browser observations](v1/browser.json)

## Second build

The [revised definition](v2/definition.txt) was committed at `15a466a`. It describes Canon as research into maintaining a software definition and regenerating the implementation. It requires links to the real evidence and an interactive comparison with the untouched first page. It leaves layout and visuals to the builder. Harbour dispatch `a7750bfa-54ce-4af6-a5f2-f165c10b02fb` returned the complete [second page](../../../docs/index.html) from the revised text.

The new page explains the rebuild loop, reports the module and Harbour experiments, and shows that v0.1’s live independent rebuild is pending. Its version controls work with the keyboard at both widths, keep their selection visible and surface a link to the first build at `/v1/`. The browser evaluator recognizes the generated checkmark in the active button’s accessible name. [Receipt](v2/receipt.json) · [Browser checks](v2/browser.json)

Both runs used `claude-opus-5-5`, a fresh tool-free request and the same system framing. The only supplied user input in each request was its frozen definition. Both receipts record additional Claude Code context, so both runs are exploratory. The time from dispatch claim to completion was about 97 seconds and 77 seconds respectively, including the observer and transfer. Authoring and model costs were unmeasured.

## Inspect, replay, or publish

- Read the two definitions and compare them with the version switcher on the second page. The archived first page contains the initial model’s guesses as experiment evidence.
- Run `python3 research/external/canon-website/check.py 1` and `python3 research/external/canon-website/check.py 2` from the checkout with Python Playwright and Chromium. The checker intercepts requests and serves only the committed HTML bytes.
- Use the `review/canon-v0.1` branch and `/docs` as the GitHub Pages source. `docs/index.html` is the current frozen build and `docs/v1/index.html` is the first. The available GitHub integration received HTTP 403 when enabling Pages, so the repository owner needs to select that source in Pages settings.

The next definition change can be as large as the project needs. Freeze the revision and its observable requirements first, rebuild the whole page in a fresh session, keep the returned source, and compare the old and new versions with the same browser entry points.
