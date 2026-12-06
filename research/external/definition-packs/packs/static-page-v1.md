# Static page v1

`static-page.entry` Each project ships an `index.html` viewable on static hosting without a build service or server application. Use relative URLs for local files so the page also works under a path prefix. When a project uses the editorial style pack, the deployment includes its generated `theme.css` next to `index.html`.

`static-page.offline` All resources needed to render and use the page are served with it. Do not load third-party fonts, styles, scripts or images. Ordinary external links may open when a reader follows them.

`static-page.navigation` Use semantic HTML, ordered headings and descriptive links. Anchor navigation works with the keyboard and each local fragment has a target. Navigation and primary actions have targets at least 44 CSS pixels in each dimension. Content wraps without horizontal overflow at 320 CSS pixels.
