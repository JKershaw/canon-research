# Settling

Have the same description built several times and compare the results. Where they differ, the description left something out.

1. **Build.** Give the same description to about five builders who cannot see each other's work. Use different AI models if you can. Cheap ones find most of what is missing.
2. **Ask.** Give the description and the results to another AI, the reader. It writes questions for the owner, who is the person deciding what the software should do. There are two kinds of question.
   - *Where do the results differ?* "Some versions drop work that nobody picks up for a day, and some keep it for ever. Which did you want?"
   - *What did every builder assume?* "Every version lets you cancel work that somebody has already started. Is that what you want?"
3. **Answer.** If the owner has a preference, add a line to the description. If the results are already right, add nothing. If the owner does not mind, say in the description that this is left open on purpose, so that nobody asks again.
4. **Build again.** Ask the old questions of the new results, as well as new ones. A new line can change something that used to be right, and it can change it in every build at once, so compare with the last round too.
5. **Repeat** until the only differences left are ones the owner does not mind. A few results can agree by luck, so then have about ten more built by a cheap model and compare those too. If they agree as well, we call the description settled.

- Builders who get only a few words make much the same of them, even when the words allow a great deal. We had 24 websites made from the one sentence "A website for a bakery that only opens when it rains", and all were cream or yellow pages with a drawing of a shop front. So agreement among builders says little about what nobody has written.
- It can be done more cheaply first: the builders only say what they would make. That finds nearly everything that the words leave open. It doesn't find what a builder has understood and still makes badly, so build when asking finds nothing more. The [workbench](../app/workbench.md) shows both.
- A good question is about something a person would notice when using the software, and never about code. The reader proves that each question is real by running the results.
- After any change to the description, do this again. The new questions should be about the change. If something unrelated is different, find out how the two are connected.
- An answer can cause a new problem, which is another reason to go round again.
- Results that agree can still be wrong, because AI models tend to make the same assumptions. Nobody will ask about something only the owner knows, so the owner has to look too.
- If the new lines are about things nobody would notice, stop.
- To find out whether a line matters, take it out and build again. If nothing changes, leave it out.
