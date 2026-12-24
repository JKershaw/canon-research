# What was still done by hand

24 December 2026. Canon is only worth something if the pages and the app do the work, and not a clever AI that stands beside them and helps out. So here is what the AI that led this work did itself in two days, for the Canon app (versions 1.0 to 1.3) and for a much larger program of thirteen parts (five releases). It isn't measured in dollars, and that is a gap: nobody has counted what this AI cost.

| By hand | How often | Does the app do it? |
| --- | --- | --- |
| Finding the words for a page after somebody had said what they wanted | For nearly every remark | Yes, `canon say`. In [a trial with seven wishes](chat/README.md) it wrote every change to the pages, and the owner only chose answers. We didn't use it for our own work, out of habit |
| Taking findings to whoever mends, and the mended part back into the whole | At every release | Yes, for projects that it keeps. The larger program isn't one of them yet |
| Sending somebody with a wish, and writing the wishes | Nine times | **No.** It found more that mattered to the owner than anything else did |
| Hidden tests: having them written, running them, and finding out whether the test or the software is wrong | At every release. In one case 22 of 24 failed tests were wrong themselves, in another 15 of 20, and in a third 10 of 21 | No |
| Looking at the old and the new version side by side | At every release | No. It keeps both, but doesn't show them together |
| Telling somebody that a line needs a second look, by somebody else | Once | Since 1.3, `canon check --missed` |
| Finding the other pages that a change makes wrong | Twice in two days, both times after the release. One page said that something works now, another still said that it doesn't, and the software showed the old words to its users | No. It could: whoever changes a line is shown the lines elsewhere that speak of the same thing |
| Letting it out, and trying it again where people use it | At every release | No, and it shouldn't. Each project does that in its own way |
| Trying a release with somebody's real project before letting it out | Once so far, with 1.4. It found a broken table that 335 hidden tests hadn't, because all of them use small examples | No. It could ask for it, and remember whether it was done |
| Finding out what a service outside allows, and writing it on a page | Once, and wrong at first. A page said that the service refuses something, from an error message and a search. The service's own page said something else, and it was read only after the owner had met the error a second time | No. A page can't tell what was read at its source from what somebody concluded. It could name the source and the day |
| Writing down what it cost and what came of it | Every time | In part. It knows what each piece of work cost |
| Mending the app when it stood in its own way | Five times | It was at fault each time, and each is on the pages now |

## What follows

- **A stranger with a wish belongs in the app.** Somebody writes three wishes, or takes those that the app suggests from the pages, and gets back who got what and where they had to guess. That would be the next thing to build.
- **We should use our own app for our own work.** The larger program ought to be kept by it, before somebody new builds it from nothing.
- **A change has to look around.** A page that was right becomes wrong because of a change on another one, and nobody who works on the change reads it. Checking every line against every other is dear. Looking only for what speaks of the same thing isn't.
- **Hidden tests cost more than they look.** About half of what they report is their own fault, and somebody has to find out which half. They still caught real faults at each release, so we go on. But for a small project the lines and a stranger may be enough.
