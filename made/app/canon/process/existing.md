# Existing software

How to get a description out of software that already exists, so that you can change it by changing words, or have it written in another language.

1. **Ask once.** Show an AI the software and ask for the shortest description that would lead a builder to make the same thing. For something small, this gets most of the way.
2. **Build from it.** The builder sees the description and never the software.
3. **Use both, side by side.** Do the same things with the old one and the new one, and note where they behave differently. If the software can be used from code, have an AI write a pretend user that does things at random. Then thousands of tries cost nothing. The [Engine](../mechanics/tools/engine.md) does this by itself.
4. **Sort the differences.** The owner decides what each one is.
   - *A choice.* "Work that nobody picks up for a day is dropped." Add a line to the description.
   - *An accident.* "It crashes if you type this." Leave it out, and keep a list of what you found. A line that copies an accident can also spoil a good line next to it.
   - *It doesn't matter.* Add nothing.
5. **Repeat** until everyday use shows no differences that matter.

- If the software has tests, run them on the new builds too. They know about things that random use can miss.
- Decide how much detail you want before you start. Matching everyday use takes little. Every odd corner after that costs more and makes the description longer.
- Matching on everything you tried does not prove that two programs are the same.
- Take large software one part at a time.
