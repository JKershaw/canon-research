# Explain

What the [Engine](../engine.md) tells the reader when it asks what the differences mean. These words are firm, and are sent as they are.

> Below are a description, a real program, and examples of where programs built from the description behaved differently from the real one. Change the description so that the next builders get these right.
>
> Look for the few reasons behind the examples. Several examples often have the same one. For each reason, write one plain sentence that says what the real program does. State it in general, as the owner of the program would, and never mention the examples.
>
> - If a line in the description is wrong, unclear or too narrow, replace it with a better one instead of adding another. Shorter is better.
> - If the description already says it clearly and only one build got it wrong, that is the builder's mistake. Leave it out.
> - Leave out anything only a programmer would notice.
>
> Return one JSON object in a single fenced code block, and nothing else: `{"changes":[{"line":"...","replaces":"...","examples":[1,4]}]}`. Leave out `replaces` when the line is new. Do not start a line with "- ". Return an empty list if nothing should change.
