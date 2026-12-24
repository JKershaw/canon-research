# Large software

How to build something that is too big for one answer from an AI.

[Build](../mechanics/tools/build.md) gives a page to an AI and gets one file back. Anything larger is cut into parts, and each part is built from nothing by a builder that has a place to work. When something is wrong, the pages are improved first, and that part is [built again or mended](faults.md#mended-or-built-again).

1. **Cut it into [parts](large/parts.md)**, and write down how they meet.
2. **Give each builder a folder of its own**, with the pages, the shelf of packs and the finished parts it needs, each as it is in use today, and let it run commands there and try what it makes. It sees nothing else: not the tests, not another build, and not the code of an older version. If it needs a folder for temporary files, that is its own as well. It can't change anything else on the computer, because sooner or later one of its tests will try to. It has a limit on its time, its money and its memory, and it knows what they are. The [app](../app/work/workers.md) limits time and money, and only tells it to stay in its folder. Otherwise it takes its own limit for a fault in the software, and spends an hour looking for it.
3. **Tell every builder the same.** [What to say](messages.md) has the message. Only the name of the part and the limits differ from one builder to the next. Anything more that you want to tell one of them belongs on a page.
4. **Ask for notes.** As it works, the builder writes down what the pages left it to decide, what was wrong or missing in them, and what doesn't work yet. Not only at the end, because a build can be cut off, and then its files are all there is. These notes are worth as much as the software. Nearly every line in them is a line for a page or a pack.
5. **Don't believe the first "finished".** The builder has a list of all lines, and writes beside each what it saw. A program looks whether one is missing, and sends the builder back. The pack [Building agent](../packs/building-agent.md) says more about this, and when several builders are better than one.
6. **Put the parts together and [check](checking.md) the whole.** Do it where the software will be used. A part can pass everything where it was made and still fail there. Try it on something slow as well, and with as much in it as somebody would have after a month. A download that works with one file can fail with ten thousand. Then have an AI that has never seen it try to get [something it wants](checking.md#somebody-with-a-wish).
7. **Sort out the [faults](faults.md)**, change the pages, and have those parts built again or mended. Not every fault has to be dealt with at once. Losing somebody's work, or something that must never happen, can't wait. A small one can go on a list of what is known to be wrong, and its line on the page brings it right the next time. Then check the parts around them too, although nobody has touched those. In one of ours a button stopped working because the part next to it had been built again.

- One builder can make a small version of the whole first. It shows where the parts are.
- Mended software drifts away from its pages when somebody changes the software and leaves the pages as they are. What the pages leave out then stays hidden. So the page always comes first, and now and then a part is built from nothing, to see whether the pages still say everything.
- For everything the pages say must never happen, somebody tries to make it happen another way. If an AI may not press "Allow" with one command, a test tries it with the others.
- Keep some cases back until the end. The ones you have been improving against soon all pass, and say little. We polished the instructions for a small AI until it got 15 of 15 requests right. On 15 new ones it got 8.
- Let the real thing use it once, whatever it is made for: a real phone, a real customer's file, the AI program that people have. Each has limits of its own that nobody thought of. One gave up after a minute, on a question that a person needed longer to answer.
- When the software replaces something that is already in use, a page says what the old one leaves behind, and a test starts from there.

Plan to spend about three fifths of the money on building, and the rest on checking and building again. When it runs out, hand over the best whole you have, with a list of what isn't true.
