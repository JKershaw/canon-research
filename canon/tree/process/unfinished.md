# Unfinished software

How to start again from a project that is messy or half done, when what it does today is not what you want.

[Existing software](existing.md) describes what the old one does. Here you describe what it should be, and the old one is only evidence. None of its code has to survive.

1. **Collect the lessons.** Have an AI read everything ever written about the project: documents, notes, and comments in the code. It lists what a careful builder would not know or would get wrong. How the old code was organised is not a lesson. Each one says how sure it is: measured, seen in use, decided, or an opinion.
2. **Measure what you depend on.** Beliefs about other people's software go out of date, and old workarounds are built on them. Ask that software directly, with small tests that you keep and can run again.
3. **Say what the words mean.** Find the places where parts of the old project disagreed about what something is, or where a fact is kept. When the same kind of fix keeps coming back, this is usually why. Settle these first, on a page of their own.
4. **Write from the top down.** One sentence, then one page, then about ten parts. Each level describes the whole thing. Go deeper only where it matters.
5. **Give every lesson a home.** It goes into a page or a pack, or it is dropped with a reason. Keep the list, so that nothing gets lost quietly.
6. **Build a small version of the whole.** One page says what each version can do, which parts it leaves out, and how you will know it works. Every version still has to do what the ones before it did.
7. **Write the tests first.** They come from the pages, before anything is built, and the builders don't see them.
8. **Use it, and write down what was missing.** Look at the packs and the way of working too, not only at the project. Whatever the builders had to find out for themselves belongs in a pack. Then build again.
9. **Know when to stop.** List what the old one was useful for, and mark what the new one can do once a test has shown it.

- Writing never waits for building. If something can't be built yet, its page stays, something simpler stands in for it, and the rest carries on.
- Keep the old project's tests away from whoever writes the pages. They make a good check at the end.
- Write down what each page costs to build. One that is always expensive needs a pack that carries finished code. One that even the best builder gets wrong needs splitting, or more detail.
