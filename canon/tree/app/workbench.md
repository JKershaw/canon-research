# Workbench

What you have lies on a bench, and over it, in light, lies what others would make of your words.

Several builders get only the words. What they make of them is laid over what is really there, sheet upon sheet. Where they all understood the same, the sheets fall together into one sharp picture. Where they didn't, it is loose and sways. You say one sentence, and that place comes to rest. When everything is still, it turns round: what is red now may be wrong in the software, and not in the words. Somebody who has never heard of Canon looks at it for ten seconds and understands what a description does, and what it leaves out.

It isn't only for screens. Whatever one can ask about a project can lie on it:

- what one **sees**
- what **happens** when somebody does something
- what it **says**
- what it **keeps**, and in what form
- what it **promises**, such as what must never happen
- what it **means**: an idea or a rule, also where there is no software at all

## From far away, and close up

- **[The picture](picture.md) is the bench from far away.** Held to the light, it shows at a glance which parts of a project are clear, and where the words are loose.
- **Close up, a page opens into its things**, a few for each page, the loosest first.
  - What one sees lies where it is on the screen, cut out, each builder's sign upon the original's sign.
  - Where the builders have only said what they would make, their words lie there. What happens goes step by step, together as far as the builders agree, and then apart.
  - For all else, their answers lie on each other: what they have in common is there once and sharp, and where they part one sees each way.
- **What all agree on stays small and quiet.** One looks at what is loose or red. A page where everything is still can be seen to be so without reading it.

## What one can rely on

- **Nothing is there for decoration.** A thing sways as much as the builders differ about it, and only between versions that a builder really gave. Red is where they and the original don't match, and what only the original has is blue.
- **Every line is a pin.** Touch one, and the things that it holds light up. Touch a thing, and its lines do. A thing that no line holds says so, also when all the builders did the same with it: that isn't agreement about the words. It is something that nobody has said.
- **The versions come into one's hand like cards**, with the original among them, each with the sentence that would lead to it. Choosing one, or saying something of one's own, puts the sentence on the page.
- **The rounds are a wave** that gets flatter. A finger can slide along it, back to the first and forward to today, and the sheets move with it.
- **When a thing is still and red, it asks who is right.** Either the words need to say it, or the software needs to be built again. The bench can't know.
- Sheets can be pulled off, one or all, to see only the original, and laid on again. Whoever shakes them feels what is loose.

It is made for a finger first. On a phone nothing has sides, so the sheets lie on the original like tracing paper. Words beside it are few, and there are no scores. For somebody who hasn't touched it yet, it once shows by itself how it comes to rest.

## How it looks

Like [ink on a light table](workbench/ink.jpg) and [sheets under one's hands](workbench/hands.jpg), which are from two sketches with invented data. Where they differ from the words here, the words win.

- The original is printed in blue and each builder's sheet in red, in transparent ink.
  - If there is no original, because nothing is built yet or it is about an idea, there is nothing to compare with, and the sheets are grey. So where they agree it turns dark and sharp by itself, and no difference has to be painted in.
  - Blue that stays alone is something only the original has. Several reds beside each other are the builders not agreeing.
  - A single strong red is all of them agreeing on something else.
- What has come to rest, and is as it really is, gets its own colours back. So a page that is quite clear looks just like the original.
- The same ink writes the words of things that one can't see.
- It is light and quiet around it, or dark if the window is, where the sheets glow instead. Nothing flickers, and somebody whose computer asks for less movement gets still sheets.

Made with [Clear picture](../packs/clear-picture.md) and [Plain words](../packs/plain-words.md).

## How the sheets are made

One reader and about four others, who can't see each other's work. What each is told is in [What to say](../process/messages.md).

1. The reader chooses the things and asks one exact question about each. If there is software, it finds out how it really is.
2. The others get only the pages and the questions. Each answers as the one who is going to build it, and says which lines it followed or that it chose for itself.
3. The reader puts answers that mean the same together, and writes the sentence that would lead to each.

This takes a few minutes and costs 15 to 30 cents for a page, so it can be done for every page. The other way is to have them really build it, and then compare what they made. That costs more, brings drawings of what each made, and also shows what was understood and still came out wrong. Both come in the same form, and [Settling](../process/settling.md) says how to go on from there.

## How it is used

All of this is firm, because the [window](window.md) uses it.

`bench.js` is a module that loads nothing else:

`import { bench } from './bench.js'`

`const b = bench(element, view, { touched, chosen })`

- It fills `element`, whatever its size and shape, from 320 points wide, and changes nothing outside it.
- `view` is `{ name, lines, rounds }`. `lines` is a list of `{ number, text }`, the lines of the page. `rounds` are the rounds about this page, the oldest first, as they are in `light.json` of [What it knows](keeper/files.md), with two differences: `lines` of a thing holds numbers and not texts, and `picture` is an address that the browser can load.
- `b.update(view)` shows new information, and what somebody is looking at stays where it is.
- `b.show({ thing })` brings the thing with that `id` into view and opens it. `b.show({ line })` lights up what the line with that number holds. `b.show()` ends both.
- `touched({ thing, lines })` is called when somebody touches a thing, with the numbers of its lines, and with `null` and an empty list when they let go of it. When they touch a line, `thing` is `null` and `lines` holds its number.
- `chosen({ thing, group, sentence })` is called when somebody has decided that a sentence should be on the page. `group` is `null` if it is one of their own. `chosen({ thing, mend: true })` is called when they say that the words are right and the software isn't. Without `chosen`, nothing can be decided, only looked at.

Beside it lies `index.html`, which shows the examples in [examples.json](workbench/examples.json) on a whole screen, with a way from one to the other. That file and the folder `examples/` with its pictures are copied beside it unchanged. It is `{ examples: [{ about, view }] }`, where `about` is one sentence about it. They are real: builders made or said all of it, in December 2026.
