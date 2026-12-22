# Explorer

Canon's own definition, the one this website was made from, laid out so that people can wander through it.

- It starts at the top page, Canon. Following a link opens that page here. The visitor can always see where they are in the tree, go back up, and see the whole tree at a glance. No part of the tree is cut off or hidden behind a scroll of its own.
- **Packs** have a shelf of their own, grouped as they are on the Packs page. Each shows its name and its opening paragraph, and opens into its page.
- Every page has its own web address, starting `#/` and then its path, such as `#/packs/rust.md`, so that people can send one to a friend. The back button works. An address that leads nowhere says so and offers the top page.
- Opening a page puts the reader at the top of it.

## Firm: where the pages come from

The pages are shown word for word. They are not written into the website by its builder, because they change more often than it does.

- The HTML contains the line `<script type="application/json" id="pages">{}</script>` exactly once. When the site is published, `{}` is replaced with an object whose keys are paths, such as `canon.md` and `packs/rust.md`, and whose values are the Markdown text of each page.
- The pages use headings, paragraphs, tables, bold, inline code, links, and bullets that can be nested by two spaces. Nothing else.
- A link is relative to the page it is on. A link to another of the pages opens it in the explorer. Any other relative link goes to `https://github.com/JKershaw/canon-research/blob/main/canon/tree/` followed by the page's folder and the link. Web addresses go where they say.
- A page's title is its `#` heading, and its opening paragraph is the first paragraph under it. The groups and order of the packs come from the headings and links in `packs.md`. The shape of the tree comes from links, where a page belongs to the first page found to link to it, reading from `canon.md` outwards one level at a time.
