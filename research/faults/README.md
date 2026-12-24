# How much does a checker find?

On Canon's pages somebody who didn't build a thing goes down its description, tries every line, and says whether it is true. Until 24 December 2026 nobody had tested the checkers themselves. A reviewer pointed that out. So we had faults planted.

## How it was done

The thing was a small notes app with a page of 17 lines, which had been in use for a day. An AI got the app and its page and planted eight faults, each on another line: two plain ones, three that show when one tries all that a line says, and three that need two things to happen together or shortly after each other. It tried each in a browser before and after. Later another one planted eight others in a second copy.

Then checkers who knew nothing of it went down the lines. They had the app, the pages and the message that Canon's app sends. Nobody told them that anything was wrong. They were all the same kind of AI, and so were the planters.

## What they found

| Checker | First eight | Second eight | Cost |
| --- | --- | --- | --- |
| Canon's usual message | 6, and a second one 6 | 6 | $1.04, $0.99, $1.20 |
| The same, with every sentence as a line of its own | 5, and a second one 5 | | $1.12, $1.24 |
| The usual message, and a paragraph about looking for the moment when a line stops being true | 6 | 7 | $1.47, $1.22 |

- **What one sees by doing what the line says, they found every time.** They also said exactly how it was, such as "gone after 10.0 seconds, not 20".
- **No false alarm.** Whenever one of these seven said "not true", there was a planted fault.
- **They miss the same ones.** All five that had the first eight missed the same two. In one, the word "Saved" appeared when one went to another note while the first couldn't be saved. In the other, something else took lines out of the file twice shortly after each other. A second checker of the same kind is therefore worth little.
- **One sentence to a line didn't help.** They tried more lines, and each one less. It says more exactly where a fault is, and no more than that.

## A second one with another task

An eighth checker got the list of the six that were known, and was asked only for what the others had missed: two things at once, the same thing twice, one note while another is still being saved, going back, slow and missing servers. It cost $1.67 and took 12 minutes.

It didn't find the two that were still missing. It found three others, and nobody had planted those. They were in the app from the start, and it had been in use with them:

- Something that was just written was lost if another program changed the file right after the page was loaded again.
- "Put it back" could bring back a line that was there already.
- Two offers to put lines back, pressed in the wrong order, mixed up the order of the lines.

Somebody else confirmed each of them and mended them for $1.61. Its hidden tests and two checks of all its lines had passed over them.

## What went onto the pages

- [Checking](../../canon/tree/process/checking.md) says now what one go finds and what it doesn't, and that where something must never be lost, a second one gets what is known and looks for the rest.
- The [message](../../canon/tree/process/messages.md) to a checker has two sentences more, about trying right beside a limit and at a bad moment. In a longer form they found one fault more in two goes, for about a fifth more money. That may be chance.

## What this doesn't show

One small app, 16 planted faults, eight checkers, all of one family of AIs. An AI may plant what an AI can imagine, and miss what neither can. The usual faults of real software aren't half easy and half hard. Planting cost $2.40 and checking $9.95.
