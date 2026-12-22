# Canon as a tree of plain pages

Canon's own definition, rewritten from the top as [Markdown pages that open into each other](../../../canon/tree/canon.md): 23 pages, about 2,300 words, including 12 packs. The earlier definition of the tracing tool is unchanged and is one branch under Mechanics.

## Growing the website

[Website](../../../canon/tree/website.md) was built five times. Between builds only the words changed. Every build is one fresh, tool-free request, and no returned page was edited. The site script fills one empty slot with the text of the pages, so the explorer always shows the current definition word for word.

| Build | What came back | What the words said next |
| --- | --- | --- |
| [1](website-1/index.html) | The builder invented a bakery that only opens when it rains | Keep the bakery, as [a page of its own](../../../canon/tree/examples/bakery.md). Add an explorer, packs and a way to try it |
| [2](website-2/index.html) | All of it worked, but parts ran together and the real bakeries were hidden behind small links | Set parts well apart. Show the real pages as pictures. Say why anybody would bother |
| [3](website-3/index.html) | On phones an opened line and its change were always on screen together. On larger screens often not. The words had only asked for phones | Every screen size, every line |
| [4a](website-4a/index.html), [4b](website-4b/index.html) | Two builds of the same words. Both pass everything | 4b is the one in [docs](../../../docs/index.html), chosen by eye |

## Three real bakeries

The same definition, built for real and linked from the site.

- [One sentence](bakery-one-line/index.html). The builder put the shop in Bergen and opens it by the live forecast. This page loads fonts from Google and weather from Open-Meteo. If it cannot reach the weather, it says so.
- [Every line](bakery-opened/index.html), with Calm page.
- [Every line, as a Fairground poster](bakery-poster/index.html).

## Checks

[check.cjs](check.cjs) uses the site like a visitor: opening, rebuilding, copying, following addresses, going back, and comparing all 23 pages with their source. [steps.cjs](steps.cjs) looks for each opened line and its change on six screen sizes. The site passes 21 of 21, and 13 of 13 lines at every size. Build 3 fails the second check at four sizes.

```sh
node canon/site.mjs research/self/tree/website-4b/index.html docs/index.html
node research/self/tree/check.cjs docs /tmp/shot-
node research/self/tree/steps.cjs docs
```

The checks ran in Chromium only. The same author wrote the words, the checks and the choice between builds. Apart from Website and Bakery, no branch of the tree has been built.
