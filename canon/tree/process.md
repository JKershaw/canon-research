# Process

How to write a description and improve it.

1. Write the shortest description that says what you want. One sentence is fine.
2. Have it built, and [check](process/checking.md) the result.
3. If something is wrong or missing, start with the description and not with what was built. Find the line it belongs to and add the detail there. If there is no such line, add one.
4. Have it built again, or [mended](process/faults.md#mended-or-built-again) if only a few lines aren't true. In large software, only the parts whose pages changed, or that came out wrong, need it.

- Before something large is built, have a builder only read the description, and list what contradicts itself, what it would have to guess, and what it thinks can't work. This costs very little and finds most of the gaps. If everything rests on something that nobody has done before, they also try that one thing, for an hour at most, and leave the trial to the builder.
- When a line has a lot of detail under it, move the detail to a page of its own and link to it.
- If the builder chose something that you want to keep, add it to the description. Otherwise it may be different next time.
- If the same text turns up in two projects, make it a pack.
- Take out any text that makes no difference to the result.
- Look at what was built, and use it. It can pass every test and still be unpleasant. And try everything the software itself says it can do.
- Have an AI that has never seen it try to get [something it wants](process/checking.md#somebody-with-a-wish), with only a screen, a pointer and a keyboard.
- Somebody runs all this, a person or an AI. They write down what they did next and why, what it cost, and everything they had to do that no page told them. Each of those becomes a line on a page.
- After a small change, compare the new build with the last one. Everything that is different should have something to do with the change.

## Opens into

- [Existing software](process/existing.md): start from software you already have, instead of from an idea.
- [Unfinished software](process/unfinished.md): start again from a project that is messy or half done.
- [Checking](process/checking.md): know when it is done.
- [Faults](process/faults.md): find out what to change when something is wrong.
- [What to say](process/messages.md): messages for a builder, for somebody who checks and for somebody who writes tests.
- [Large software](process/large.md): build something that is too big for one answer.
- [Letting it out](process/letting-out.md): what to look at before and after others get it.
- [Settling](process/settling.md): have the same description built several times, to find out what it leaves out.
