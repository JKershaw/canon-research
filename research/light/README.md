# Held to the light

Can one see how clear a description is? We laid what several builders made of the same words over what is really there. This was the trial behind the [workbench](../../canon/tree/app/workbench.md), on 23 December 2026.

## A small website, built eight times over

The original is the Bakery example of Canon's website, a page with 17 things that a person would notice, such as the sign, the dog and what dry weather changes. Four builders who never saw it made it from one sentence. An AI reader compared the four with the original, thing by thing, and added at most three lines to the description. Then four fresh builders started again. We did this eight times.

![The original, and what four builders made in rounds 0, 2, 4 and 7](bakery/rounds.jpg)

| Round | Words | Builders disagree | Not like the original | Things that no line is about |
| --- | --- | --- | --- | --- |
| 0 | 13 | 34% | 97% | 17 |
| 1 | 123 | 26% | 79% | 7 |
| 2 | 292 | 15% | 46% | 3 |
| 3 | 410 | 16% | 35% | 2 |
| 4 | 502 | 16% | 19% | 1 |
| 5 | 628 | 19% | 26% | 1 |
| 6 | 701 | 16% | 16% | 0 |
| 7 | 765 | 13% | 15% | 0 |

"Disagree" is the share of builders who aren't in the largest group. It is the average over the 17 things, and so is the next column. All of it cost $4.25, of which the smallest builder's pages were less than a cent each.

- **Not being like the original fell much faster than the disagreement.** In round 0 the builders already agreed on two thirds of the things, and nearly all of that agreement was wrong.
- **It isn't smooth.** Round 5 was worse than round 4: three new lines moved things that had been right. In round 7 all four pages have too much empty space, because a line says that there is a lot of it.
- **The page got long.** 765 words describe a page that has 224. Most of the later lines are about looks that hardly anybody would miss, so by our own rule we should have stopped after round 4.

## One sentence, built 24 times

One cheap builder made the website 24 times from the first sentence alone, each time fresh, for $0.46 in all. [They are nearly the same page](bakery/one-sentence.jpg): cream or yellow, with a drawing of a shop front, most with a striped awning. The sentence allows a great deal, and none of that shows. So agreement among builders says little about what nobody has written.

## Pages without building anything

For 16 of Canon's own pages, a reader wrote 102 questions with short, exact answers, about what one sees, what happens, what is kept, what is promised and what an idea means. Four others got only the pages and said what they would make. The reader then put the same answers together. That took about ten minutes and $3.04.

| Pages | Questions | Disagree | Not like what is there |
| --- | --- | --- | --- |
| 5 about the website | 29 | 6% | 11% |
| 11 about ideas and the process | 73 | 6% | nothing to compare with |

It found places in pages that people had read many times: whether finished code may ever be edited by hand, when a description counts as settled, and what a builder finds in its folder. We have changed four of those lines.

## Is saying the same as making?

We asked four others the 17 questions about the bakery's pages of rounds 1, 3 and 7, and compared their answers with the websites that had really been built from the same pages. That cost $0.82.

| Page of round | Words | Unlike the original, said | Unlike the original, made | Disagree, said | Disagree, made |
| --- | --- | --- | --- | --- | --- |
| 1 | 123 | 76% | 79% | 28% | 26% |
| 3 | 410 | 25% | 35% | 9% | 16% |
| 7 | 765 | 0% | 15% | 0% | 13% |

**While words are missing, asking shows nearly the same as building.** In round 1, 14 of the 17 things that were made unlike the original were also said to be unlike it.

**In between, asking missed more than half.** In round 3 ten things were made unlike the original, and only four of them were said to be. Some were slips in the making. But in others the answers were vaguer than the thing, and the reader let that pass. All four said that "the other sentences change" in dry weather, and nobody said a word about the oven, which then didn't change in any of the four websites.

**Once the words are there, asking shows nothing any more, and building still does.** On the last page all four said the right thing about all 17 things, and six of them came out differently in at least one website: a dog put together from loose pieces, a blue that is too pale. The two smallest builders made nine of these ten slips. Another line would hardly mend a badly drawn dog. A better builder does, or a drawing that is kept.

So one can ask first, because it is cheap, and build only when asking finds nothing more.

We tried to make asking find more. The four were to name everything that somebody would notice, and an answer that left something out no longer counted as the same. That cost another $1.03. A thing counts here when at least two of four differ from the original.

| How they were asked | Found, of 23 real differences | False alarms |
| --- | --- | --- |
| In short, as before | 16 | 3 |
| Naming everything | 20 | 15 |

Four more were found, for twelve more false alarms, and each of those tempts somebody to write a line that nobody needs. We went back to asking in short.

## What this doesn't show

- An AI reader decided which things count and which answers mean the same. Nobody has checked it against a person, and it did so once.
- Four builders of one family of models, one small page, and an original that was itself built from a description.
- Said and made were compared on one website only, by different readers, and a question can give a hint that somebody who only builds doesn't get.
- The lines were written by somebody who saw the original. Here that is the point, but it says nothing about a description of something new.

`bakery/` holds each round's page, what the reader found and what was said (`said.json` and `said-fuller.json`), and `pages/` the questions and all answers.
