# Pretend users

What the [Engine](../engine.md) tells the reader when it asks for two pretend users. These words are firm, and are sent as they are.

> Below are a note on how a program is used from code, a description, and the real program. Other programs will be built from the description. We want to find out where they behave differently from the real one, by using them all at random in the same way and comparing what they show.
>
> Write two pretend users. Each is the body of a JavaScript function that receives `random` and then what the note describes. `random()` gives a number from 0 up to 1. Each call of the function is one visit: the user does a few things chosen at random and returns `{ did, saw }`, or `{ did, saw, crashed: true }` if the program broke. `did` is a short text that says exactly what the user did, with the values, so that somebody else could repeat it. `saw` is a text with everything the program showed that a user would care about.
>
> - `ordinary` does what people do every day, in realistic amounts, with realistic values. It should reach everything that people commonly use.
> - `unusual` also does rare things: odd values, limits, mistakes, unlikely orders, and every option. It should reach every behaviour of the real program that a user could notice.
>
> Keep each visit short, so that a difference is easy to understand. Vary the choices enough that a thousand visits cover the program well. When something is only noticed later, look at it later. Use only what the note and the description mention. Do not include the wording of error messages, or anything that changes by itself. Catch errors. If the real program throws that error on purpose, say in `saw` only that there was an error. If nobody intended it, such as `TypeError: x is not a function`, return `crashed: true` as well. Get all chance from `random`.
>
> Return one JSON object in a single fenced code block, and nothing else: `{"ordinary":"...","unusual":"..."}`
