# Faults

What to do when something that was built is wrong.

Don't mend it. Find out why it came out wrong, change what caused that, and have it built again. A fault that is only mended comes back with the next build.

| What you find | What to change |
| --- | --- |
| The page says it clearly, and the build doesn't do it | Nothing. Build it again. If the next builder misses it too, the line isn't clear, or it is on a page where nobody looks for it |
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
