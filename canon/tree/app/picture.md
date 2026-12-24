# The picture

A whole project as one picture that you can fly into. It is the first thing somebody sees when they open a project.

From far away it is one calm, colourful shape, and you understand at a glance what the project is, what it is made of, and how its ideas lean on each other. As you come closer there is always more to see, smoothly and without a break, until you are reading the very words. You never lose your way, and going back out shows you the whole again. What is settled looks settled, and what is still open makes you curious. Somebody who has never heard of the project gets it in ten seconds. Somebody who knows it by heart still finds something new. People open it just to look around.

## What it shows

- Every page lies inside the page it belongs to, like circles in circles. A page's own words are in the middle, and the pages that belong to it stand around them, clockwise in the order in which it names them. One sees where to begin. A part with more to read is never smaller than one with less, and one with much more is much larger. On a phone it may be only a little larger, so that the others have room for their sentence.
- **The first look is full.** The parts lie close around the middle and fill the picture, so that there is more colour than empty paper. Each has its name, and all but the smallest have their sentence, also on a phone from 390 by 780 that is held upright. On a smaller one, or one held sideways, as many have it as there is room for, and the others have it when somebody comes closer.
- **A description of one page opens with its words**, and so does `p.go('')` there, because there is nothing to fly into. This is firm.
- **Understanding grows as somebody comes closer.** Then a whole neighbourhood opens together: each page in it has its name, without exception, and the sentence that it begins with as soon as there is room for all of them. Then each page can be seen as a sheet in miniature, with its headings and its lines, long and short. Then the words on that sheet can be read. It is the same sheet all the way, and nothing is exchanged for something else.
  - No page grows so large that it pushes aside the ones that somebody is heading for.
- **Links are roads.** From far away they show which parts lean on each other, and a wider road means more links. What belongs together lies together and needs no road.
  - When somebody goes to a page, its own roads stand out, and the names at their other ends are in sight and can be pressed, with the words that lead there.
  - Where there isn't room for all of them, as on a phone, as many are in sight as fit, none of them cut off.
  - One can see that there are more and move on to them, and the words that lead there may be left out until somebody reads the page.
- **What needs somebody can be seen from far away**, on every circle around it: a line that isn't true, an open question, and what is new. The three look different. Red means that the words and what is really there don't match, and nothing else is red. Coming closer, one reads what it is about.
- **Every line that can be checked is a small bead**, as soon as the sheets can be seen: first on the rim around the page's words, and then at the beginning of its line. True, not true, can't tell and not tried look different, and firm lines have beads of their own shape. Pressing one says what it means and what was seen. Under a line that isn't true, or that nobody could tell, that is written without pressing.
- **It can be held to the light**, for the [workbench](workbench.md). Then every circle that has been looked at is drawn once by each builder, in thin lines that shine through each other.
  - Where the builders understood the same, the lines fall together into one sharp ring. The more they differ, the further the rings lie apart, and they sway slowly.
  - As much of them is red as doesn't match what is really there. What nobody has looked at yet stays pale and without rings.
  - A circle is as loose as what is inside it, so one finds the way to a loose page from afar. Everything else about the picture stays the same, and one can fly on in it.
- It is made for a finger on a phone first, where a page is one column, read straight down. It is just as good with a mouse or a keyboard on a wide screen.
- The same pages always give the same picture on the same screen, and a small change to them moves little.

## How it looks

Like [the whole](picture/whole.jpg), [a part](picture/part.jpg) and [a page](picture/sheets.jpg), each wide and on a phone, from the one before this. It is what we want: the colours, the shapes, the calm, how much one understands at each distance, and how a page can be read. Where it differs from the words above, the words win.

- Each part has a soft, flat colour of its own. What lies deeper in it has a stronger tone of the same colour. Edges are plain, and nothing is dashed or dotted.
- Nothing is drawn across words: no road, no ring, and no edge of a circle that lies deeper. What lies deeper in a part is only a breath of its colour until somebody goes there.
- Roads run around the words, and those that go the same way run side by side. They are quiet until somebody goes to a page.
- While somebody reads, the page is one column of a comfortable width, and the names at the other ends of its roads stand beside it, or above it on a phone, with the words that lead there.
- There are no counts of pages or lines, and no word that only insiders understand.

Made with [Clear picture](../packs/clear-picture.md) and [Plain words](../packs/plain-words.md).

## How it is used

All of this is firm, because the [window](window.md) uses it, and anybody else can who has the same information.

`picture.js` is a module that loads nothing else:

`import { picture } from './picture.js'`

`const p = picture(element, project, { buttons, press, moved })`

- It fills `element`, whatever its size and shape, and changes nothing outside it. It has no bar, no menu and no text of its own beside the picture. Whoever uses it says where somebody is, and has the buttons for going back out.
- `project` is `{ name, first, pages: [{ id, title, parent, text, links, lines, questions, new }] }`. `first` is the `id` of the page about the whole.
  - `parent` is the `id` of the page that a page belongs to, and `links` are the `id`s of the others that it leads to. `text` is the page in Markdown.
  - `new` is true for a page that is new to the person looking.
  - A page can have `light`, as `{ by, loose, red }`: how many builders were asked, how far they differ, and how far they don't match what is really there, both from 0 to 1. It is about this page alone, without those inside it.
  - `red` is left out if there is nothing to compare with.
- `lines` is a list of `{ number, row, text, firm, answer, saw, new }`, one for each line that can be checked. `row` is where it begins in `text`, counted from 1. `answer` is `true`, `not_true` or `cannot_tell`, with what was seen in `saw`, and both are left out if nobody has tried the line.
- `questions` is a list of `{ text, decided }`: what the page doesn't say, so that a builder had to decide it, and what the builder chose. `decided` is left out if it is still open.
- A place is a text: the `id` of a page, an `id` with the number of a line, as `app/window.md:7`, or whatever `moved` has given. The empty text is the whole.
- `p.go(place)` flies to a place, `p.closer()` and `p.back()` one step in and out. `p.update(project)` shows new information, and what somebody is looking at stays where it is.
  - `p.colour(page)` gives the flat colour that the part of a page has, as CSS writes it, and that of sand for the whole, so that whoever uses the picture can have the same.
  - `p.show([{ page, line }])` lights up those lines, all of them in view, and dims the rest. `p.show()` ends that.
  - `p.light(true)` holds the picture to the light, and `p.light(false)` ends that.
- `moved({ place, page, reading })` is called whenever the picture has come to rest somewhere else. `page` is the `id` of the page that somebody is at, and `reading` is true when its words can be read. Going to that `place` later shows exactly the same.
- `buttons(page, line)` gives a list of words, for the buttons of a page or, with a number, of a line. Those of a page stand at the top of its sheet, and those of a line come with what was seen. When one is pressed, `press(word, page, line)` is called. Without `buttons` there are none.

Beside it lies `index.html`, which shows the example `picture.json` in this way on a whole screen, with only where somebody is, one sentence about it, and the way back. A place is the part of its address after `#`, so that the browser's Back works. The example is Canon's own description, as it was in December 2026.
