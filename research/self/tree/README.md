# Canon as a tree of plain pages

Canon's own definition, rewritten from the top as [Markdown pages that open into each other](../../../canon/tree/canon.md): 34 pages, about 7,500 words, including 13 packs. The earlier definition of the tracing tool is unchanged and is one branch under Mechanics.

## Growing the website

[Website](../../../canon/tree/website.md) was built eight times. Between builds only the words changed. Every build is one fresh, tool-free request, and no returned page was edited. The site script fills one empty slot with the text of the pages, so the explorer always shows the current definition word for word.

| Build | What came back | What the words said next |
| --- | --- | --- |
| [1](website-1/index.html) | The builder invented a bakery that only opens when it rains | Keep the bakery, as [a page of its own](../../../canon/tree/examples/bakery.md). Add an explorer, packs and a way to try it |
| [2](website-2/index.html) | All of it worked, but parts ran together and the real bakeries were hidden behind small links | Set parts well apart. Show the real pages as pictures. Say why anybody would bother |
| [3](website-3/index.html) | On phones an opened line and its change were always on screen together. On larger screens often not. The words had only asked for phones | Every screen size, every line |
| [4a](website-4a/index.html), [4b](website-4b/index.html) | Two builds of the same words. Both pass everything. [4b](../../../docs/v9.html) went live. Somebody new to the project read it and asked: "I'm a bit lost in the horrible AI writing, what is it?" | Write the visible text in the description, in plain words, and have the builder use it exactly |
| [5](website-5/index.html) | The first screen says what Canon is, but it is half empty and the example is out of sight below | Show the example beside the introduction. List the kinds of formatting that the pages now use |
| [6a](website-6a/index.html), [6b](website-6b/index.html) | Both show the introduction and the working example together | 6a is the one in [docs](../../../docs/index.html). 6b shows every bakery line at the start, in a menu |

## Reading it cold

The description had left the wording to the builder, so an AI filled it with neat sentences that said little. The first line, "Canon is software, kept as words", never mentioned that an AI writes the code.

We gave the text of the page to four AI models with no other information and asked what it was, where they first got stuck and which sentences sounded like slogans. All four got stuck at that first line. With the new text all four explained Canon correctly, and the slogans they still quoted were mostly in the packs, which we then rewrote. AI models are a poor substitute for the person who asked. They do seem good enough to catch this kind of problem before a person has to.

## Four tools

[Build](../../../canon/tree/mechanics/tools/build.md), [Compare](../../../canon/tree/mechanics/tools/compare.md) and [Site](../../../canon/tree/mechanics/tools/site.md) replace scripts we had written by hand. Each was built twice from its page, and all six builds passed [checks](tools/check.mjs) written before they were run. The first of each is in `canon/`. Site made the current website, Build sent the requests for websites 5 and 6, and Compare gave the same 264 answers as [our own script](../../settling/errands/ask.mjs) in the [settling trial](../../settling/README.md).

[Engine](../../../canon/tree/mechanics/tools/engine.md) came later, for the [engine trial](../../engine/README.md). Its page was rewritten three times after we saw it run, and each time it was built again from the page. The last time, two builders each wrote it once, and both passed [its own checks](tools/check-engine-3.mjs) first time. One of them is in `canon/`.

## Three real bakeries

The same definition, built for real and linked from the site.

- [One sentence](bakery-one-line/index.html). The builder put the shop in Bergen and opens it by the live forecast. This page loads fonts from Google and weather from Open-Meteo. If it cannot reach the weather, it says so.
- [Every line](bakery-opened/index.html), with Calm page.
- [Every line, as a Fairground poster](bakery-poster/index.html).

## Checks

[check.cjs](check.cjs) uses the site like a visitor: opening, rebuilding, copying, following addresses, going back, and comparing all 34 pages with their source, and looking for the wording that has to be exact. [steps.cjs](steps.cjs) looks for each opened line and its change on six screen sizes. The site passes 22 of 22. It passes 13 of 13 lines at three sizes and 12 of 13 at the other three. We looked at the missing one, about the shape of a bun, and both sides are on screen. The check cannot tell them apart because the website uses the same words as the line. Build 3 fails the second check at four sizes.

```sh
node canon/site.mjs research/self/tree/website-6a/index.html docs/index.html
node research/self/tree/check.cjs docs /tmp/shot-
node research/self/tree/steps.cjs docs
```

The checks ran in Chromium only. The same author wrote the words, the checks and the choice between builds. Website, Bakery, the three tools, Dispatch API, Storage, Node, Python and Rust have been used in builds. The other branches have not.
