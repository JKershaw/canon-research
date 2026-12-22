Build the page that comes first below, website.md. The pages after it are there to help you build it.

Return one complete file in a single fenced code block. Wherever the pages leave something open, decide for yourself.

===== website.md =====

# Website

One page that explains Canon to somebody who has never heard of it and shows it working.

- A visitor who reads only the first screen can say what Canon is.
- On a computer, the introduction and the working example are both in view as soon as the page opens, down to a window of 1280 by 800. The visitor can add a line and see the website change without having scrolled. On a phone the example comes straight after the introduction.
- It has four parts, in this order: the introduction, the [example](website/example.md), [try it](website/try-it.md) and the [explorer](website/explorer.md). A visitor can jump between them from anywhere on the page.
- The wording below is firm. The builder uses it exactly, and adds only the short labels and messages that the controls need. Those follow [Plain words](packs/plain-words.md).

Made with [Static page](packs/static-page.md), [Calm page](packs/calm-page.md) and [Plain words](packs/plain-words.md).

## Wording: the introduction

Heading: Canon

> Canon is a way to make software. You describe what you want in plain English, and an AI writes the code.
>
> You save the description. When you want to change the software, you edit the description and the AI writes all the code again.
>
> There is nothing to install. You need some text files and an AI that can write code.

## Wording: after the example

Heading: Why work this way?

> A description is much shorter than the code. We described a small web server in about 520 words. An AI turned that into 478 lines of JavaScript, 480 lines of Python and 1,374 lines of Rust. All three passed the same tests.
>
> You also don't need to know how to program to read a description, spot a mistake in it or suggest a change.
>
> At its smallest, this is the same as saving a prompt. The difference comes when the description grows. You can split it into pages, reuse a page in another project, or swap the page about Python for one about Rust.

Heading: What goes wrong?

> The AI has to guess anything you leave out, and it guesses differently each time. Some of its guesses are bad. A detail you liked can also change the next time the code is written, unless you add it to the description. To find those details, we have the same description built several times and compare the results.
>
> This is an experiment. We have used it on small projects like the ones on this page, and we don't know yet how well it works on large ones. The code and all the results are on [GitHub](https://github.com/JKershaw/canon-research).

===== website/example.md =====

# Example

A demonstration that needs no explaining. A description of a bakery's website is on one side and the website it produces is on the other. The visitor adds lines to the description and watches the website change.

- The description is the [bakery](../examples/bakery.md), exactly as written there, starting with only its first sentence showing. Each press adds one more line. A visitor who does not want to choose can press "Add the next line" all the way to the end.
- Every line that is added changes something the visitor can see, and the change is picked out for a moment. The website is drawn as well as written: the buns, the dog, the puddles. The new line and the thing that changed are on screen together, every time, without the visitor scrolling. That holds from a small phone to a large monitor, and from the first line to the last.
- The visitor can swap the style between Calm page, [Fairground poster](../packs/fairground-poster.md) and [Till receipt](../packs/till-receipt.md). The style changes and the bakery stays the same. The styles go by their full names, on a phone as well.
- "Build it again" gives something different wherever the description says nothing. Firm lines come out the same every time.
- A short note names the things the description has not mentioned yet, so the AI would have to make them up.
- On a phone, the first sentence can be read before anything is pressed. Nothing covers it.
- The website never sits in a large empty box, at any point.

## Wording

Heading: An example

> This made-up bakery's website starts as one sentence. Add lines to the description and watch the website change.

Labels: "The description" and "The website".

Under the example:

> To make this quick, the demonstration uses pieces prepared in advance. The three websites below were really written by an AI.

## Three real websites

Under the example are three websites that a real AI wrote from the bakery's description, each used exactly as it came. They are shown as pictures, side by side where there is room, and each opens the website itself.

Heading: What a real AI made

> **From the first sentence only.** The description doesn't say where the bakery is. The AI put it in Bergen, Norway, and checks the real weather there to decide whether it is open.
>
> **From the whole description.** The description now mentions an OPEN sign, three things in the oven and directions by puddle, so the website has all of them.
>
> **From the whole description, in another style.** The same description, plus a few words about what an old fairground poster looks like.

These addresses are firm. The pages are `bakery/one-line.html`, `bakery/opened.html` and `bakery/poster.html`. Their pictures are `bakery/one-line.jpg`, `bakery/opened.jpg` and `bakery/poster.jpg`, each 1200 by 900.

===== website/explorer.md =====

# Explorer

Canon is described in the same way as everything else it makes. This part shows that description, which includes the pages this website was built from.

- It starts at the top page, Canon. Following a link opens that page here. The visitor can always see where they are in the tree, go back up, and see the whole tree at a glance. No part of the tree is cut off or hidden behind a scroll of its own.
- **Packs** have a shelf of their own, grouped as they are on the Packs page. Each shows its name and its opening paragraph, and opens into its page.
- Every page has its own web address, starting `#/` and then its path, such as `#/packs/rust.md`, so that people can send one to a friend. The back button works. An address that leads nowhere says so and offers the top page.
- Opening a page puts the reader at the top of it.

## Wording

Heading: Canon's own description

> We wrote a description of Canon too, and an AI built this website from it. A bigger description like this one is a set of pages that link to each other. You can read all of them here.

Heading above the shelf of packs: Packs

> A pack is a page that many projects can reuse. Some describe a programming language, some describe a style, and some describe a feature such as signing in.

## Firm: where the pages come from

The pages are shown word for word. They are not written into the website by its builder, because they change more often than it does.

- The HTML contains the line `<script type="application/json" id="pages">{}</script>` exactly once. When the site is published, `{}` is replaced with an object whose keys are paths, such as `canon.md` and `packs/rust.md`, and whose values are the Markdown text of each page.
- The pages use headings, paragraphs, tables, bold, italics, inline code, links, quotes, and bulleted and numbered lists. Lists can be nested, by two spaces under a bullet and three under a number. A quote can hold paragraphs and lists. Nothing else.
- A link is relative to the page it is on. A link to another of the pages opens it in the explorer. Any other relative link goes to `https://github.com/JKershaw/canon-research/blob/main/canon/tree/` followed by the page's folder and the link. Web addresses go where they say.
- A page's title is its `#` heading, and its opening paragraph is the first paragraph under it. The groups and order of the packs come from the headings and links in `packs.md`. The shape of the tree comes from links, where a page belongs to the first page found to link to it, reading from `canon.md` outwards one level at a time.

===== website/try-it.md =====

# Try it

Lets a visitor do the same with an idea of their own, using an AI they already have.

- The visitor types a sentence and gets a message to copy. The message updates as they type.
- The box starts with the example sentence, so there is something to copy straight away.

## Wording

Heading: Try it yourself

> You need an AI assistant that can write code, such as Claude or ChatGPT.
>
> 1. **Describe something small.** One sentence is enough.
> 2. **Copy this message and send it to the AI.**
> 3. **Look at what it made.** If something isn't what you wanted, add a line to your description that says what you did want. Then send the whole message again in a new chat.

The example sentence:

> A web page that tells me which of my houseplants needs watering today.

The message:

> Please build this:
>
> [the visitor's description]
>
> If I haven't mentioned something, decide for yourself. Give me one HTML file that I can open in a browser.

===== canon.md =====

# Canon

A way to make software by describing it in plain English and having an AI write the code.

- You write a description. It can be one sentence, or a folder of pages that link to each other.
- You give it to a builder, which is usually an AI. The builder writes the software.
- You try the result. If something is wrong or missing, you add to the description and have the software built again. Nobody edits the code by hand.
- Whatever the description leaves out is up to the builder. If you care about a detail, write it down.
- Some details have to come out exactly as written, such as an API that other programs call. We call those details firm.

## Opens into

- [Website](website.md): the page that introduces Canon.
- [Readme](readme.md): the introduction for people who find the project on GitHub.
- [Mechanics](mechanics.md): how the pages work, and the tools.
- [Process](process.md): how to write a description and improve it.
- [Packs](packs.md): descriptions that many projects can reuse.
- [Bakery](examples/bakery.md): a small example.

===== packs/static-page.md =====

# Static page

A page that works when somebody opens the file. Everything it needs travels with it, and it loads nothing from anywhere else.

- It works on a phone, with a keyboard, and in light and dark.

===== packs/calm-page.md =====

# Calm page

A quiet page that is a pleasure to read. Warm background, strong contrast, generous space, one accent colour, and nothing moving unless the reader moves it.

- Each part of the page is set well apart from the next, so it is plain where one ends and another begins.

===== packs/plain-words.md =====

# Plain words

Writing that sounds like somebody explaining a thing to a friend who has never heard of it.

- Say what it is first, in words the reader already knows. If an AI does the work, say "an AI".
- Every sentence tells the reader something. Leave out any sentence that is only there to sound good.
- Prefer an example or a number to a claim.
- Say what does not work, and what nobody knows yet.
- No slogans, no riddles, no "it's not this, it's that", and no lists of three for the rhythm. Things do not have feelings or opinions.
- Use the same word for the same thing all the way through.

===== examples/bakery.md =====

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

===== packs/fairground-poster.md =====

# Fairground poster

Looks like an old printed poster for a fair: enormous letters, bright inks and thick borders.

===== packs/till-receipt.md =====

# Till receipt

Looks like a receipt from a shop: a narrow strip of paper with plain type, dashed lines and one thing on each row.
