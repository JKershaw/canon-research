# Pages

A page is a Markdown file with a title, an opening paragraph, and as many more lines as it needs, including none.

- The **opening paragraph** is all that other pages rely on. The other lines give the details.
- A line **opens into** another page when it links to it. A page belongs to the page whose folder it is in, as `website/example.md` belongs to `website.md`. One that is in no such folder belongs to the first page that links to it, reading from the top page downwards. Other links only point somewhere. The line should make sense to somebody who never follows the link.
- "Made with" names the packs a page uses, and "Made without" those that it doesn't want. Each is a line of its own. "Made only with" on the first page says that no others are to be used. When a page and a pack disagree, the page wins.
- To build a page, give a builder that page and everything it opens, the pages above it, and the packs it is made with. If it is a part of something larger, also give it the page about how the parts meet. When a builder can read files by itself, give it all the pages and say which one is its own. For anything else it mentions, the opening paragraph is enough.
- Where looks matter, a page can link to a picture of them, because words alone don't bring the same look back. The page says what counts in the picture and what doesn't.
- A line says one thing that somebody can try, or a few that belong together. If half of it could be true and the other half not, it is two lines.
- A page says so when something in it is firm. Then it is exact enough for two builders who never talk to each other: what one version writes, the next one can read.
- A short line can hold more lines under it. It becomes a page when it gets crowded.
