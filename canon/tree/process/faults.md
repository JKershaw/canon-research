# Faults

What to do when something that was built is wrong.

First find out why it came out wrong, and change what caused that. Only then is the software made to follow. A fault that is only mended in the software comes back with the next build.

| What you find | What to change |
| --- | --- |
| The page says it clearly, and the build doesn't do it | Nothing on the page. If the next builder misses it too, the line isn't clear, or it is on a page where nobody looks for it |
| The page doesn't say it, or another page says something else | The page |
| It was built as the page says, and that turns out to be a bad idea | The page |
| Each part is right by itself, and together they are wrong | The page that says how the [parts](large/parts.md) meet |
| Any project of this kind would have run into it | A pack |
| The language, the browser or a service can't do it | The pack says that it can't, and the page says what happens then |
| The software is right, and the test or whoever checked it is wrong | The test |

- Find out first whether the test, or whoever checked, is wrong. They often are.
- Write down the rule and not the one case, or only that case will come out right. Say what somebody sees or gets, and leave the way to do it to the builder.
- If a line turns out to make no difference, take it out again. Otherwise the description slowly turns into the code.
- When a fault comes and goes, compare the place where it was seen with another one. The place is often the cause, and then it shows what will happen to somebody whose computer is like that.

## Mended or built again

When the pages are right, there are two ways to get software that follows them.

- **Mended.** Somebody who didn't build it gets the pages, the software and the list of what isn't true, in plain sentences that say what was done and what was seen. They never get the tests, or they mend for the test and not for the page. They find the cause of each, look for other places with the same cause, change that and nothing else, and see that what lies around it still works. The message for it is [here](messages.md#to-somebody-who-mends).
- **Built again** from nothing, as the first time.

Mending is for a few lines in software that is good otherwise. Build it again when much of its page has changed, when a line came out wrong again after it was mended, or when the notes say that one of the decisions everything rests on was wrong. Build it again now and then as well, even if nothing is wrong, because that is the only way to see whether the pages still say everything.

Until December 2026 we only built again. Then we mended three things. Nothing that the hidden tests had found working before was broken by it:

| | Built | Mended |
| --- | --- | --- |
| Canon's app | $13.12, 50 minutes | $4.28, 11 minutes. Of 164 hidden tests, 145 passed before and 156 after |
| The picture in it | $11.50, 41 minutes | $2.69, 20 minutes |
| A much larger project, 13 parts | about $45 | $11.67, 38 minutes, for 42 new lines |

A few small points more, given to the same mender while it still knew everything, cost about a dollar each time. Nobody knows yet how often one can mend before building it again would have been better.
