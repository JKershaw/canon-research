# A whole round

One amount of money, one press, and it is built, tried and built again until it is right or the money is used. For a small thing that takes minutes, for a large one a night.

1. **Read.** If nothing was built yet, or more than one part needs building, somebody first only reads all the pages, and lists what contradicts itself, what a builder would have to guess, what can't work, and whether it is too large for one builder. That costs little and finds most of the gaps. If something there can't be left to a builder, the round stops and asks, and keeps what is left of its money. When the last of these is answered, the next step is to go on with it, with what is left of its money and without agreeing again.
2. **Build** what needs it, or everything, if somebody wants a whole new version. A part of which only a few lines have changed is [changed and not made anew](../keeper/files.md#what-needs-building-and-checking). A part can be built by several builders at once. Then each is tried, and the best one is taken.
3. **Check** the parts that were built, those that use one of them as a finished part, and the whole. If the project has [tests](../keeper/files.md) of its own, they run first, because they cost nothing.
4. **Sort** what came out wrong. What the pages say clearly is **[mended](../../process/faults.md#mended-or-built-again)** if it is a few lines, which is five at most and no more than half of the part, and otherwise **built again**, the worst first, and checked and sorted again. This goes on until nothing of that kind is left, or the next turn wouldn't fit into the money. What came out wrong again after it was mended is built again, and what came out wrong twice isn't built a third time, where changing a part counts like making it anew.
5. What is left goes onto the list of what the owner has to [decide](decide.md).

- What is in use stays in use until the round is over. Then the new parts take its place together, and the whole can be put back in one step. If the new whole is worse than the old one, it doesn't take its place by itself, and the owner chooses. Worse means that a firm line isn't true any more, that fewer lines are true, or that a test fails that didn't before.
- A round never changes a page. Whatever would need that waits for the owner.
- Without an amount, the app suggests what the last round cost and a quarter more, or twice the limits of the parts that need building if there was none. It can be changed before Start.
- A round works with the pages as they were when it began. What has been changed since is the next step afterwards.
- Before it starts, the app says what it will do, in which order, the most it can cost and the longest it can take.
  - Before it builds, it sets aside enough for checking and sorting it: what that cost last time and a quarter more, or a third of the limit if there was no last time.
  - What is left is handed out as for any [command](../command.md), so what is shown for the single steps never adds up to more than the whole. What is shown for a step is its share. It is never nothing for a step that will be done, and it can become more when others use less. Only the amount for the whole is the most that it can cost.
  - A worker can go a little over its limit, so the app allows for that too.
- When something fails for a reason that passes, such as a lost connection or a used-up limit, it says so, waits and tries again, for six hours in all. That time isn't in the longest it can take. When it doesn't pass, it leaves that part as it was and goes on with the others.
- It goes on when the window is closed, and when the command that started it has ended, as long as the computer is on. It can be stopped at any time. Then what was in use stays in use, and what is finished is kept, for somebody to put in use.
- When it is over or needs somebody, the app says so with a message from the computer, if the person has allowed that: from the window if it is open, and otherwise with `osascript` on a Mac and `notify-send` on Linux. If there is neither, it is the first thing to be seen the next time.
