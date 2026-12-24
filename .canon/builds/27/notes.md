Start: index.html
Packs: static-page, calm-page, plain-words

# Notes

`index.html` is the whole page, with `bakery/` beside it. Packs used: Static page, Calm page and Plain words, all named by the page. I chose none myself.

## Needed before it is published

- **`demo/` isn't here.** It is the app itself, as `canon share` writes it, so both Demo buttons lead nowhere until it is put beside this page. I put no stand-in there, because `canon share` replaces only what it wrote itself.
- **The slot for the pages is empty**, as the Explorer page asks. Opened like this, the explorer says that the pages are put in when the site is published. I tried it with all the pages filled in, 57 the last time.
- **The three bakery websites are mine, not the original ones.** The pages call them websites that an AI wrote, "used exactly as it came", but didn't include them. I am an AI and wrote them from the bakery's description, but I had read the captions first. So I put the first one in Bergen because the caption says so, not as a free guess, and I corrected small faults afterwards. If the originals exist, put them at the same addresses. Otherwise the wording "each used exactly as it came" and "The AI put it in Bergen" is weaker than it sounds.

## What I decided

- On a computer the introduction is on the left and the example on the right, from 1180 pixels wide. Below that they follow each other.
- "Add the next line" goes through the lines in order. "Choose a line" offers the others. A line under another is offered only once the one above it is there. "Start again" goes back to the first sentence.
- When the description or the made-up website is taller than the window allows, its panel scrolls by itself to the new line and the change. On a phone the page may move too, right after the press.
- "Build it again" steps through prepared names, colours, shops, texts, prices and orders. The OPEN sign is always drawn the same.
- The example shows invented prices, and the note says that they are a guess.
- The first bakery website asks MET Norway for the weather, so it is the one page that needs the internet. If it can't get it, it says so. Its picture shows the real weather when it was taken: dry, so closed.
- The explorer has the whole tree above the open page. The path to the page, "Go up", "Whole tree" and "Packs" stay in sight. An address with only `#/` opens the top page.
- A page belongs to the page whose folder it is in, the nearest one if there are several, and otherwise to the first page that links to it. The pages under another stand in the order in which it names them. Those in its folder that it doesn't name come after them.
- Pages that nothing links to would be listed under the tree, with the pages in their folders under them. There are none now.
- The style switch is never narrower than its three names. From 641 to 929 pixels wide, and from 1180 to 1279, "Build it again" and "Start again" are in a row below it. Between 1180 and 1279 the website's panel is 52 pixels lower for that, so everything stays in the first view.
- The button that copies `canon` stands under its paragraph and says what it copies. `canon remove` has none, as the app's page asks.

## What in the pages is wrong or doesn't fit

- Explorer lists what the pages use and says "nothing else", but `website/app.md` has a fenced code block. The explorer shows those as well.
- "Only its first sentence showing" and choosing a line don't quite fit together, so the choices stay hidden until asked for.

## Not true, or not tried

- "Demo opens the folder `demo/`": the link is right, the folder is missing.
- "Used exactly as it came": see above.
- On a small phone held sideways (568 by 320), the website's panel is only 150 pixels high. Some things that a line changes are higher than that, so their edge is cut off when the line is added, and with the poster style up to 44 in 100 of it. At the 13 other sizes tried, the line and the change are both in view.
- Tried only in Chromium on Linux, from 320 by 568 to 2560 by 1440, in light and dark. Not tried on a real phone, in Safari or Firefox, or with a screen reader.
