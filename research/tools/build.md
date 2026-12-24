# Build

Gives a page to an AI, together with the other pages it needs, and saves what the AI writes.

`node canon/build.mjs FOLDER FILE PAGE [ALSO...]`

For example, `node canon/build.mjs out index.html website examples/bakery`. Pages are named by their path in `canon/tree`, without `.md`. All of this is firm.

- The AI is any command that reads a message from its input and prints an answer. The `BUILDER` environment variable holds the command, which runs in a shell. Without it, the tool explains what to set and stops.
- The AI starts fresh. It runs in a new empty folder, and is told nothing except the message.
- The message starts by asking the AI to build the first page, to return one complete file in a single fenced code block, and to decide for itself wherever the pages leave something open. If the environment has `ASK`, its text comes next.
- Then come the pages, each with its path, word for word and only once, in this order:
  1. the page itself, and every page inside it, however deep. A page is inside another when it is in the folder of the same name, as `website/example.md` is inside `website.md`.
  2. the pages it is inside, and `canon.md`
  3. the packs on any "Made with" line of those pages, and the packs those packs are made with
  4. any pages named as ALSO
- `FOLDER` gets the message as `message.md`, the answer as `answer.md`, and the longest code block in the answer as `FILE`. The folder is made if it is missing.
- If the page is missing, the AI fails or the answer has no code block, the tool says so and exits with 1. An answer that arrived is still saved.
