# Claude Code

Lets a program give work to Claude Code, the coding agent from Anthropic that runs in a terminal. Tried with 2.1.357 in December 2026. The options are the same in 2.1.112.

- `claude -p` reads a message from its input, works in the folder it was started in, and ends. The message comes through the input, because a long one doesn't fit into an argument.
- With `--output-format json` it prints one JSON object at the end. `result` is the answer, `total_cost_usd` the cost, `num_turns` and `duration_ms` how much it was, `is_error` and `subtype` how it ended.
- Nobody is there to answer its questions. `--permission-mode auto` lets it work and holds back what looks dangerous. `--tools "Bash,Read,Write,Edit,Glob,Grep"` leaves out everything else.
- `--max-budget-usd` ends it when it has cost that much. It can go over a little, because it looks after each step.
- `--model` and `--effort` choose how clever and how thorough it is.
- So that it knows only what it is told: `--setting-sources ""`, `--strict-mcp-config`, `--disable-slash-commands` and `--no-session-persistence`.
- With a subscription, the cost it names is what the same work would have cost with a key, and it counts towards the limits of the subscription instead.
- Whoever uses it has to have signed in to it. If nobody has, it ends with 1, `is_error` is true and `result` is "Not logged in · Please run /login". The person then has to start `claude` once by hand. A program that starts it never asks for that, and never handles the key.
- In a browser, with WebContainers, 2.1.112 works with `-p` as well, and ends. Started without `-p`, for a person, it never ends there.
- There is no limit on time or memory. Whoever starts it sets those.
