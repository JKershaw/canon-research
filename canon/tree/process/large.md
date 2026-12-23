# Large software

How to build something that is too big for one answer from an AI.

[Build](../mechanics/tools/build.md) gives a page to an AI and gets one file back. For anything larger, the builder needs a place to work.

1. **Give the builder a folder of its own**, with the pages in it, and let it run commands there and try what it makes. It sees nothing else: not the tests, not another build, and not the code of an older version. If it needs a folder for temporary files, that is its own as well. It can't change anything else on the computer, because sooner or later one of its tests will try to. It has a limit on its time, its money and its memory, and it knows what they are. Otherwise it takes its own limit for a fault in the software, and spends an hour looking for it.
2. **Tell it how to read the pages.** Everything they say counts. Where they are silent, it chooses what a careful maker would choose. It doesn't change the pages. Nobody can answer questions, so it decides and carries on.
3. **Ask for notes.** As it works, the builder writes down what the pages left it to decide, what was wrong or missing in them, and what doesn't work yet. Not only at the end, because a build can be cut off, and then its files are all there is. These notes are worth as much as the software. Nearly every line in them is a line for a page or a pack.
4. **Try what it made.** Use tests that were written from the pages before the build. Run them where the software will be used. A part can pass everything where it was made and still fail there. Try it on something slow as well, and with as much in it as somebody would have after a month. A download that works with one file can fail with ten thousand. When one fails, find out first whether the test is wrong, which is often the case. Then look at the software, because passing tests doesn't make something pleasant. Then have an AI use it that has never seen it, and ask where it was confused.
5. **Improve the pages and build again.** This time the builder gets the software as it is, the pages as they are now, and a list of what changed in the pages. It changes only that. A smaller and cheaper builder can often do this, even when a larger one made the first version. The smallest one is enough for a change of a few lines.

- One builder can make a small version of the whole. Splitting comes later, when the first version shows where the parts are.
- Parts that know nothing about each other can be built at the same time, or ahead of the version that needs them. A page says exactly what one hands over to the other, and calls it firm. Two builders never change the same files at once.
- When you report a fault, show one line that goes wrong, and ask for the cause and for every other place that has it. Otherwise only that line is mended.
- For everything the pages say must never happen, somebody tries to make it happen another way. If an AI may not press "Allow" with one command, a test tries it with the others.
- Keep some cases back until the end. The ones you have been improving against soon all pass, and say little. We polished the instructions for a small AI until it got 15 of 15 requests right. On 15 new ones it got 8.
- Let the real thing use it once, whatever it is made for: a real phone, a real customer's file, the AI program that people have. Each has limits of its own that nobody thought of. One gave up after a minute, on a question that a person needed longer to answer.
- When a fault comes and goes, first compare the place where it was seen with another one. The place is often the cause, and then it shows what will happen to somebody whose computer is like that.
- When the software replaces something that is already in use, a page says what the old one leaves behind, and a test starts from there.

The first time we worked this way, two builders of different sizes each made a first version of about 4,000 lines in 45 minutes, for $9 and $5. Both passed all the tests that had been written beforehand. Bringing one of them in line with the improved pages took 16 minutes and cost $2. Later, a fault that needed two new lines in the pages was fixed by the smallest builder for 4 cents. A part with one exact page of its own was made by the smallest builder in 11 minutes, for 54 cents.
