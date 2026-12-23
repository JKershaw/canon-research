# Notes on the picture

What is here: `picture.js` (the module), `index.html` (shows the example), `picture.json` (copied unchanged), `inter.woff2` with `inter-licence.txt`. The page has to come from a web server, for example `npx serve`. Opened as a file, it says so.

## Packs

- Named by the page: Clear picture, Plain words.
- Chosen by me: Phone and Static page, for `index.html` and for everything a finger does. From Quiet tool only the font Inter, which the drawings show too. The font belongs to `index.html`. `picture.js` takes the letters of the element it is put in.

## What the pages left open, and what I decided

- **Going to a page that has others inside** shows its circle with all of them. Pressing the middle opens its words. A page with none inside opens with its words. `closer()` goes circle, sheet in miniature, words. At the whole it goes to the first page.
- **Places** that `moved` can give besides an `id` and `id:7`: `id@words`, `id@sheet`, `id@open` (its open question), `id@4.250000` (how far somebody has read) and `id@x,y,size` (moved by hand). An unknown place is the whole.
- **How loose a circle is**: as the loosest page inside it, and as red as the reddest, so that the way can be followed. An average would hide one loose page among twenty.
- **Sizes** are compared among the pages that lie in the same circle, not across the whole project. If a circle is made larger so that its sentence fits, the ones with more to read grow too.
- **New** is a blue star and not a yellow one as in the window's drawing, because yellow means lit up.
- **Firm lines** have a bead with corners. Can't tell is half filled, not tried is empty.
- **The signs of one circle** that needs somebody lead to the place itself. They stand again at the top of the sheet.
- **While reading**, the wheel and one finger move the sheet. The wheel upwards at its beginning leads back out. Two fingers make it larger.
- After a movement by hand, the picture goes on to the nearest view that can be read, if one is near.
- Dark follows the computer, or `color-scheme` of the element.
- Decided questions stand at the end of the sheet, without a sign from afar.
- With letters twice as large, the words of a page are twice as large and the names in the picture one and a half times.

## What was wrong, missing or impossible in the pages

- "Never smaller, and much larger" and "the sentence as soon as there is room for all of them" pull against each other. I let sizes win: small circles grow for their sentence only while one with five times as much to read still has about half as much area again.
- The drawings show edges and roads across words, and much empty paper. The words on the page won.
- The page doesn't say what `go` with an `id` shows for a page with others inside, or how a link that leads nowhere should tell the window. Such a link is underlined in grey and can't be pressed.
- The example has no answers and nothing new, so I tried those with invented ones.

## Lines that aren't quite true

- **"All but the smallest have their sentence, on a phone too"** holds at 390 by 844 and 412 wide. It doesn't on smaller ones: at 360 by 740 one more is without, at 375 by 667 and on a phone held sideways two more, at 320 by 568 three more. Smaller letters would be the only way.
- **Sentences in a neighbourhood** come at once on a wide screen for most, but not for App (11 pages) and Packs (17), and on a phone only after coming closer.
- **"With the words that lead there"**: on a phone, eight roads leave one short line for each. With nine to about twelve only the names are there, and with more they move sideways, so not all are in sight at once.
- **44 by 44 for whatever can be pressed**: beads on the rim lie closer together. The nearest one is taken, and arrows lead to the next. In very short lines a bead's place is less high.
- Names can lie on the edge of their own circle where it is small. The edge is left out behind them.

## What I tried

In Chromium only: 320 by 568 to 1920 by 1080, light and dark, touch, mouse and keyboard, less movement, letters twice as large, inside a longer page, one page, two pages, none, and 339 pages. Every bead of the 57 pages stands at its line. No names lie on each other in any circle of the example at 14 sizes. The parts cover 50 to 58 % of the whole picture, and 43 % on a phone held sideways. Of 19 small changes, none moved anything by more than 5 points. About 300 random presses, movements, updates and changes of size caused no error.

## What doesn't work yet

- Nobody has tried it on a real phone, in Safari or Firefox, or with a screen reader.
- With 28 pages with long names in one circle, names overlap on a phone.
- On a computer slowed down four times and without a graphics chip, movements stutter (7 to 15 pictures a second). My own part of that is about 8 ms for each picture.
- Pictures inside a page are shown as their description. Markdown that is rarer than lists, tables, quotations and code isn't understood.
- While words change their lines in flight, they pass over each other for a moment.
