Start: index.html
Packs: clear-picture, plain-words

# Notes

`picture.js` is the module, `index.html` shows `picture.json` with it. `picture.json` is an unchanged copy of `app/picture.json`. There is no build step and nothing else is loaded.

`index.html` needs a web server, however simple (`npx http-server` in this folder), because browsers don't load a module or the example from a file. Opened as a file, it says so.

## Packs

- Clear picture and Plain words, both named by the page. I chose no others. Static page would nearly fit `index.html`, but its first line (works when somebody opens the file) can't be true together with the firm module and `picture.json`.

## What the pages left open, and what I decided

- **Sizes.** "To read" is the number of letters on a page and on everything inside it. No page is smaller than one with less, anywhere in the picture. The disc in the middle of a page isn't sized by that alone: it also has room for the name and the sentence.
- **The shape.** Only the whole takes the shape of the screen. Everything inside it is round. More than 16 pages in one page stand in several rings, still clockwise from the top.
- **Where one begins** is a small hand in the middle disc that points to the first page, which is at the top or near it.
- **Places.** `app.md` is a page with others around it, seen whole. A page with nothing inside it opens at its words. `app.md~words` are the words of such a larger page, and `canon.md` (the first page) those of the whole. `~words~12+34` is further down, counted from a row of the text, and `~at~x,y,size` a free view. A place that doesn't exist leads to its page, or else to the whole.
- `moved` isn't called at the start, because nothing has moved. The exception is a project with one page: it opens with its words, and `moved` says so.
- `closer()` goes back to where somebody has just come out of, and otherwise to the words in the middle.
- **The sheet** in miniature is folded into columns. Coming closer, these slide under each other into one column, and only the sheet in the middle of the view opens. While reading, the text moves and the picture around it stays.
- **Names at the other ends** stand beside the page, or above and below it on a tall screen. They cover both directions; "It says" means that the other page leads here.
- **Wheel and keys.** The wheel comes closer and goes back, and over a sheet that is being read it moves the text. Pressing beside the sheet or Escape goes out. Arrows go from circle to circle, Enter closer.
- **Beads.** True is full with a tick, not true is a red cross, can't tell is half full, not tried is empty. Firm lines are square. Open questions are read under the first paragraph, and what a builder decided at the end of the sheet.
- It is light or dark as the computer is, as the window's page says.
- Colours come from the name of a part, so adding a part rarely changes the others. The start value of that was picked so that Canon's own parts get the colours of the example pictures.

## In the pages

- **Two lines that don't quite fit together:** a whole neighbourhood opens with name *and* sentence of each page, and words are never made smaller. On a phone there isn't room for eight sentences in one circle. There, all names that fit come first, and the sentences a little closer. I kept the words large.
- "A page's own words are in the middle": beside something much larger (Tools in Mechanics) the middle disc stands to one side, or everything else would become tiny.
- The page doesn't say whether going to a page with others inside it shows that neighbourhood or its words. A line about that would help the window's builder.
- The page doesn't say what `moved` does at the start.
- The example has no answers and nothing new, so I tried those with invented ones.

## Not true, or only partly

- "Each page in it has its name and the sentence": not on a phone at first (see above), and on a wide screen not for a small page beside large ones, such as Packs in the app. Very small circles may have no name until one comes closer.
- "Roads never cross words": true for Canon's pages. With about ten parts or more at the top, some roads pass behind other circles. They are drawn underneath, so no words are crossed, but the road can't be followed there.
- "With the words that lead there": on a short phone screen (580 high) a page with others inside it shows only the names of up to six other ends. The words come when its text is read.
- In a window as small as 320 by 300, the names at the other ends aren't shown around a page with others inside it, only while reading.

## What doesn't work yet

- Words on a sheet can't be selected or searched with the browser, because they are drawn. Screen readers get them as text.
- There is no way to take the picture out of its element again; removing the element leaves two small listeners behind.

## How it was tried

Chromium only, at 320×300, 390×664 to 390×844, 768 to 1440 wide, and a phone on its side; light and dark; mouse, wheel, touch and keyboard; with Canon's 51 pages, 1 page, 152 pages, and a page with 100 pages in it. Not tried: Safari, Firefox, a real phone, a real screen reader. A frame took 1 to 5 ms of work in flight. Adding one line to any page moved nothing by more than 1 % of the picture.

My scripts and screenshots for this are in `/work/tries`. Nothing here needs them.
