Build the page that comes first below. The pages after it are the ones it opens, the pages above it, and the packs it is made with. Return one complete HTML file in a single fenced code block.

---

`website.md`

# Website

One page that lets somebody who has never heard of Canon understand it in a minute and enjoy it.

- It opens with what Canon is, in a sentence or two, and goes straight into the example.
- It says why anybody would bother. Words are easier to read, change and share than code, and the same words can be made again in a different style or a different language.
- [Example](website/example.md): a bakery that only opens when it rains, which the visitor opens line by line and rebuilds.
- [Try it](website/try-it.md): how to do the same with your own sentence.
- [Explorer](website/explorer.md): Canon's own definition and its packs, to wander through.
- The three parts are easy to jump between from anywhere on the page.
- It sounds like a person with a slightly strange, rather nice idea. It is not selling anything.
- It says plainly that Canon is an experiment, and links to the project at https://github.com/JKershaw/canon-research.

Made with [Static page](packs/static-page.md) and [Calm page](packs/calm-page.md).

---

`website/example.md`

# Example

Shows the idea instead of explaining it. On one side are words that start as a single sentence and open into a tree. On the other is what a builder made from them.

- The words are the [bakery](../examples/bakery.md), exactly as written there, starting with only its first sentence showing. Each press opens one more line. A visitor who does not want to choose can press "Open the next line" all the way to the end.
- Every line that opens changes something the visitor can see being built, and the change is picked out for a moment. What is built is drawn as well as written: the buns, the dog, the puddles. The line that opened and the thing that changed are on screen together, every time, without the visitor scrolling. That holds from a small phone to a large monitor, and from the first line to the last.
- The visitor can swap the look between Calm page, [Fairground poster](../packs/fairground-poster.md) and [Till receipt](../packs/till-receipt.md). The look changes and the bakery stays the same. The looks go by their full names, on a phone as well.
- "Build it again" gives something different wherever the words are silent. Firm lines come out the same every time.
- A short note says what the builder had to make up at this depth.
- On a phone, the first sentence can be read before anything is pressed. Nothing covers it.
- What is built never sits in a large empty box, at any depth.
- The builder in the example is a pretend one, working from answers written in advance, and the page says so.

## What a real builder made

Under the example are three pages made from the same words by a real AI builder, each used exactly as it came. They are the best proof on the page, so they are shown as pictures, side by side where there is room, and each opens the page itself.

- **From the first sentence alone.** The builder put the shop in Bergen, Norway, and opens it by the real forecast there. Nobody asked for that.
- **From every line.** The sign, the buns, the puddles and the duck are all there, because now the words say so.
- **From every line, with Fairground poster.** The same bakery, shouting.

These addresses are firm. The pages are `bakery/one-line.html`, `bakery/opened.html` and `bakery/poster.html`. Their pictures are `bakery/one-line.jpg`, `bakery/opened.jpg` and `bakery/poster.jpg`, each 1200 by 900.

---

`website/try-it.md`

# Try it

Three small steps: write one sentence about something you want, give it to an AI you already use, and open the line that came out wrong.

- The visitor can type their own sentence, and gets a short message to copy and paste to an AI assistant. The message contains their sentence, says that whatever it leaves out is the builder's choice, and asks for a working page in one file.
- The box starts with an example sentence, so there is something to copy straight away.

---

`website/explorer.md`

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

---

`examples/bakery.md`

# Bakery

A website for a bakery that only opens when it rains.

- It says whether the bakery is open.
  - In the rain, the sign says exactly OPEN. Firm.
    - The baker's dog reads the sign. It is the only word he knows.
  - It treats the rain as good news.
- It shows what is in the oven.
  - Puddle buns.
    - Round, with a dip in the middle for the jam.
  - Thunder loaf.
    - You can hear the crust from the street.
  - Drizzle cake, obviously.
- It tells you how to get there.
  - By puddle, never by map.
    - The last puddle is shaped like a duck.

---

`canon.md`

# Canon

Software, kept as words. Say what a thing is, and a builder can make it.

- **Any depth is complete.** "A website" is a definition. So is a deep tree of pages.
- **It grows by opening.** Any line can open into a page of its own. Open the ones you care about and leave the rest closed.
- **Silence is a choice.** Whatever the words leave out, the builder decides.
- **Some parts are firm and some are fluid.** A firm part must come out exactly as written, usually because something else depends on it. The rest may be different every time.
- **You change the words, not the code.** The code can always be made again.

## Opens into

- [Website](website.md): shows a newcomer what Canon is.
- [Readme](readme.md): gets somebody from curious to building.
- [Mechanics](mechanics.md): how the pages work.
- [Process](process.md): how a definition grows.
- [Packs](packs.md): definitions that many projects share.
- [Bakery](examples/bakery.md): a small example, for a bakery that only opens when it rains.

---

`packs.md`

# Packs

A pack is a page that many projects share. It gives something you want again a name, so the next project can say it in a few words.

- A pack can be one sentence or a deep tree.
- It can be firm, like an API that other software calls, or fluid, like a mood.
- A project swaps one pack for another without changing its own words.
- A well-known name works as a pack that somebody else already wrote. "Like WordPress" says a great deal.

## Flavours: what it is made of

- [Node](packs/node.md): JavaScript, with as little added as possible.
- [Rust](packs/rust.md): one careful, fast program.
- [Python](packs/python.md): readable before clever.

## Looks: how it feels

- [Calm page](packs/calm-page.md): quiet, warm and easy to read.
- [Fairground poster](packs/fairground-poster.md): everything is an announcement.
- [Till receipt](packs/till-receipt.md): itemised.

## Behaviours: what it does

- [Static page](packs/static-page.md): works from a folder.
- [Blog](packs/blog.md): write, publish and be read.
- [Storage](packs/storage.md): keeps what it has said yes to.
- [Logins](packs/logins.md): knows who is who.
- [Background jobs](packs/background-jobs.md): carries on after you have gone.
- [Dispatch API](packs/dispatch-api.md): hands work to AI agents and hears back. Firm.

---

`packs/static-page.md`

# Static page

A page that works when somebody opens the file. Everything it needs travels with it, and it loads nothing from anywhere else.

- It works on a phone, with a keyboard, and in light and dark.

---

`packs/calm-page.md`

# Calm page

A quiet page that is a pleasure to read. Warm background, strong contrast, generous space, one accent colour, and nothing moving unless the reader moves it.

- Each part of the page is set well apart from the next, so it is plain where one ends and another begins.

---

`packs/fairground-poster.md`

# Fairground poster

Enormous letters, bright inks and borders. Everything is an announcement.

---

`packs/till-receipt.md`

# Till receipt

A narrow strip of paper with dashed lines, plain type and everything itemised.

---

