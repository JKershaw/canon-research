# What building, mending and packs cost

These results stood on Canon's own pages until 24 December 2026. They were moved here, because somebody who builds from a page needs what follows from a trial and not the trial.

## Thirteen parts at once

The first time we built 13 parts from nothing, all of them together cost $44. Eleven were good enough to keep. Of the other two, one was built twice more and one once more, for $14. Checking every line of every page cost $15. On the page about [large software](../../canon/tree/process/large.md) this became "about three fifths of the money on building".

## Mending instead of building again

Until December 2026 we only built again. Then we mended three things. Nothing that the hidden tests had found working before was broken by it:

| | Built | Mended |
| --- | --- | --- |
| Canon's app | $13.12, 50 minutes | $4.28, 11 minutes. Of 164 hidden tests, 145 passed before and 156 after |
| The picture in it | $11.50, 41 minutes | $2.69, 20 minutes |
| A much larger project, 13 parts | about $45 | $11.67, 38 minutes, for 42 new lines |

A few small points more, given to the same mender while it still knew everything, cost about a dollar each time. Canon's app has been mended in seven goes by now, from the same session, for $12.90 together. That is as much as it cost to build, and the last go passed 161 of 164 hidden tests, with the other three known to be wrong. So seven small goes weren't too many. Nobody has tried yet whether an app that was built again from the same pages would be better.

## One builder and a team

Four of the six parts of Canon's app, from 14 pages with 354 lines, were made twice from nothing on 23 December 2026: by one builder, and by four with a part each. Both had the same pages, the same finished parts beside them and the same kind of AI. One page says how the parts meet. Three of the four worked at the same time, and the fourth began when they were done and put it together. Nobody saw the hidden tests.

| | Time | Dollars | Hidden tests | Real faults | Lines of code |
| --- | --- | --- | --- | --- | --- |
| One builder | 97 minutes | 26.10 | 199 of 238 | 11 | about 4,400 |
| Four builders | 63 minutes | 30.82 | 203 of 238 | 6 | about 9,000 |

49 different tests failed in one or both. Somebody who had built nothing went through them for $5.09, in 19 minutes, and tried each thing by hand. In 24 the test was wrong. In 8 the page could be read in two ways, and usually each app had taken one of them. In 17 the software was wrong, with 12 different faults behind them. 5 faults were in both apps, 2 of them in the finished parts that both had been given.

So a hidden test that fails says that something is worth looking at, and no more. The five places on the pages would hardly have been found with one build.

The team's app was then mended by somebody new, with its 6 faults and 26 new lines from the pages, for $10.88 in 21 minutes. It passed 231 of the corrected 238 tests then, and most of the other seven are older than the pages.

It was done once, with one kind of AI, so the difference between the two may be chance.

## What 274 tests didn't notice

The team's app was to replace the one in use. 273 of 274 hidden tests were right on it, and the last one compared with a file that had changed since. Then the app checked itself: somebody who hadn't built it went down the lines, one after the other, and looked. It said that 10 of the 31 lines about the picture weren't true. On a wide screen the parts stood in a row with much empty paper, where the page says that they lie around the middle and fill it.

The app in use doesn't have that fault. The team had been given a finished picture, copied by hand, and since then the picture had been made again. So the new version would have brought back the old one. Nobody had written a test for it, because the tests ask what something does, and the line says how it looks.

- Whoever goes down the lines with their eyes finds other things than tests do. It cost $2.06 for the 31 lines.
- What had gone wrong was a step by hand, between two builds. The app hands over finished parts by itself, but it had a fault of the same kind: it gave the next builder a part as it was when it was built, and not as it lay there after somebody had mended it. That is mended too.
- Comparing the new version with the one in use, side by side, would have shown it in a minute. That is on the page about [letting something out](../../canon/tree/process/letting-out.md) now.

**The other way round, an hour later.** The right picture was put in, and somebody fitted the window to it. Side by side, both versions looked the same. But three of the old tests failed now, and they were right: pressing a line that isn't true no longer led to the choice between the words and the software. The new picture kept that press to itself. So a finished part that is replaced makes everything that uses it uncertain, also what had been true. The app's page says now that such a part "perhaps changed".

The same check found that the app sets aside the whole limit for each piece of work, so that $36 weren't enough to check six parts that cost about two dollars each.

## Do the pages still hold it after many changes?

A larger project of 13 parts had been changed in four releases within a day, always the pages first. A reviewer then compared the two, and found twelve things that one part uses of another and that were on no page. They went onto the pages. After that two of the parts were made anew from nothing, by builders who saw only the pages, and put beside the eleven others. Beforehand we wrote down what we expected: 15 to 40 hidden checks that aren't right at first, and three to eight real faults behind them.

- **It ran at the first start.** 563 of 583 hidden checks were right.
- **15 of the 20 others were the test's fault.** They expected how the old version had solved something that no page asks for.
- **Two mistakes were in the pages, and one was a mistake of the builder.** One of the two mattered: a field for signing in could be read by an AI in the same program, because the mark that hides it stood on no page. The old version had it, and nobody had known that it was one of the things to write down.
- **It was cheap.** The large part cost $7.09 and took 28 minutes, the small one $0.48 and 2 minutes. Mending cost $1.57, and going through the 20 checks $5.20.
- **It put something right.** The old version of the small part had done something wrong since it was first built, and four releases had passed over it. The page had been right all the time.

So making a part anew from time to time tells you two things that reading doesn't: what the pages have forgotten, and what the software has never done. Both times it was the parts that we chose, and both had good pages. Nobody has made all 13 anew since.

## Changing what is there, and not making it anew

Since December 24, 2026, the app has a part changed when no more than a third of its lines are new, changed or wrong. A worker gets what is in use, with the old and the new words. Two parts have been through it so far.

| | Made anew | Changed | Not true before | Not true after |
| --- | --- | --- | --- | --- |
| A small app for notes | $3.61, 17 minutes | $2.17, 13 minutes | 1 of 16, and 7 lines had changed | 1 of 17, in a rarer case |
| Canon's own website | $2.46, 17 minutes | $1.39, 6 minutes | 2 of 60 | 1 of 60, where the page wasn't clear |

Both times all other lines were still true. So for a few lines it costs a little more than half, and it doesn't lose what was good. How a part looks after five changes in a row, nobody has seen yet. The app makes it anew then.

We had to step in three times. The app took for granted that the software does already whatever an answer writes onto a page. It couldn't change a part of which it didn't know what it was built from. And after it had been told, it forgot what had been seen before. Each is on the pages now.

## Canon goes down its own lines

On the same day the app tried every line of Canon's own description on itself, for about $29 in 71 minutes. 467 of 515 lines were true, 29 weren't, and 19 nobody could tell. 270 hidden tests had passed on the same version.

- Two of the 29 were crashes. Whoever reported something that the page says already got an error each time, and so did whoever asked for the list of decisions while a round was waiting. The tests hadn't tried these two together.
- Six showed that the page was unclear, or that two lines contradicted each other. The app asked about them, with the words that it would write, and most went onto the pages as it had written them.
- The rest were small faults, mostly about a phone or about something that fails halfway.

It took two goes and $10.14 to mend them.

Version 1.3 went through the same, for $32.70. 557 of 609 lines were true, 30 weren't, and the rest nobody could tell or hadn't tried. 303 of 303 hidden tests had passed. 13 questions were left for the owner, and the answers to them wrote the lines onto the pages.

**None of that found the worst fault.** In a browser with WebContainers, the window didn't open since version 1.2, because the app didn't hand on the secret word there. The builder had pretended the place, the hidden tests had pretended it too, and the checker had said "can't tell", which was right and which nobody followed. The owner had an older version, and we found it only because they reported something else. Since then a page says that a pretended place doesn't count when something is let out.

Version 1.4 brought a plain way of reading beside the picture. It took three goes, $14.87 and 66 minutes, and its new hidden tests about $9. Of the ten that failed at first, half were the tests' own mistake and half were real. Then all 335 passed, and we opened it in the real place, with a real project much larger than the example. A table was broken there in a wide window: its text ran off the edge, because a style that was meant for a small table of costs reached every table. No test had a table with sentences in three columns. A quarter of an hour of looking found what 335 tests had not, and that is now the last step before every release.

## Tests that are tried on the real thing first

In December 2026 something was going to be built that has to do what an existing program does. Whoever wrote the hidden tests for it was asked to try them on that program first, through a small stand-in with the same calls. 14 of the first 55 tests failed there, because they had guessed wrong about the real thing, and were mended. In the end there were 183 tests, for $4.83 in 42 minutes, and all were right on the real thing. Then the stand-in was broken in 35 places, and the tests noticed each.

Without that, about a quarter of the tests would have called something right wrong. That is close to what happened to [the two builds above](#one-builder-and-a-team), where nothing real was there to ask, and 24 of the 49 tests that failed were wrong.

The same person listed about thirty things that the pages didn't say. Somebody who has to write a test asks more exactly than somebody who reads.

Then somebody else built the first version from the pages alone, in two hours, for $31.63. 148 of the 155 tests for it were right at the first try. Two of the other seven came from one line that could be read in two ways, and one from something that the pages didn't say. In the existing program's own tests, which the builder had to try things with, 1,521 of 1,628 passed. It is the largest thing so far that somebody built in one go, and what helped most is that there was something real to ask whenever the pages were silent.

## Which packs a builder takes

We tried three descriptions of one sentence each, in December 2026. For a page about houseplants, the builder took Static page, Storage, Calm page and Plain words. For a guest book it took Node, Storage, Calm page and Plain words, and wrote down why Logins didn't fit. For a command in Rust it took only Rust.

What the Phone pack changed is in [its own folder](../phone/README.md).

## One sentence to a line, or several

On 24 December 2026 we split the longest lines of the app's pages, without changing a word: 37 lines with more than 90 words each became about 170. A line that says ten things can only be true or not true as a whole, and nobody sees which of the ten it was. In [the trial with planted faults](../faults/README.md) that didn't help the checkers to find more. It only says more exactly where.
