# The picture

A whole project as one picture that you can fly into. It is the first thing somebody sees when they open a project.

From far away it is one calm, colourful shape, and you understand at a glance what the project is, what it is made of, and how its ideas lean on each other. As you come closer there is always more to see, smoothly and without a break, until you are reading the very words. You never lose your way, and going back out shows you the whole again. What is settled looks settled, and what is still open makes you curious. Somebody who has never heard of the project gets it in ten seconds. Somebody who knows it by heart still finds something new.

It is so clear and so good to use that people open it just to look around.

- Every page lies inside the page it belongs to, like circles in circles, and every line has its place in its page. How pages lean on each other is part of the same picture, and not a view of its own.
- **Understanding grows as somebody comes closer.** First there are the names of the parts. Then a whole neighbourhood opens together: each page in it has its name and the sentence that it begins with. Then the shape of each page can be seen, as a sheet in miniature, with its headings and its lines, long and short. Then the words on that sheet can be read. It is the same sheet all the way, and nothing is exchanged for something else.
- At every distance there is about the same amount to take in. So somebody can understand a whole area by looking at its sentences, without going into any page. No page grows so large that it pushes aside the ones that somebody is heading for. Coming closer ends where the words are comfortable to read.
- It is made for a finger on a phone first, and is just as good with a mouse or a keyboard on a wide screen.
- The same pages always give the same picture, and a small change to them moves little.

## How it looks

Like [the whole](picture/whole.jpg) and [one part](picture/part.jpg), which are from an earlier one. What counts in these two is the colours, the shapes and the calm. How much can be read in them, and what stands beside the picture, is better in the words above.

- Each part has a soft, flat colour of its own. What lies deeper in it has a stronger tone of the same colour. Edges are plain, and nothing is dashed or dotted.
- A page's own words are in the middle of its circle, and the pages that belong to it stand around them, like houses around a square.
- Links are like roads. They run around the words and never across them, and those that go the same way run side by side. They are quiet until somebody goes to a page, and then its own stand out.
- Every line of a page is a small bead on the rim around its words. As somebody comes closer, each bead slides to the beginning of its line.
- A line that nobody has tried looks plain. True, not true, can't tell and firm each have a sign of their own. An open question can be seen from far away, and makes somebody want to go there.
- The picture has most of the screen, also on a phone. What stands beside it is where somebody is and one sentence about it. There are no counts of pages or lines in the first view.

Made with [Clear picture](../packs/clear-picture.md) and [Plain words](../packs/plain-words.md).

## What it is made from

All of this is firm.

It is one file, `index.html`, that loads nothing else. Its information is in `<script type="application/json" id="picture">`, and whoever uses the picture puts it there, with every `<` in it written as `\u003c`. `picture.json` beside this page is an example: Canon's own description, as it was in December 2026.

`{ name, first, pages: [{ id, title, parent, text, links, lines, questions }] }`

- `first` is the `id` of the page about the whole. `parent` is the `id` of the page that a page belongs to, and `links` are the `id`s of the others that it leads to.
- `text` is the page in Markdown.
- `lines` is a list of `{ number, row, text, firm, answer, saw }`, one for each line that can be checked. `row` is where it begins in `text`, counted from 1. `firm` is true if it has to come out exactly as written. `answer` is `true`, `not_true` or `cannot_tell`, with what was seen in `saw`, and both are left out if nobody has tried the line.
- `questions` is a list of `{ text, decided }`: what the page doesn't say, so that a builder had to decide it, and what the builder chose. `decided` is left out if nobody has.
