Build the module below. Return one complete JavaScript ES module in a single fenced code block, using only the language and Node.js built-ins. Where the definition leaves something open, choose what you think a good version of this would do.

# Work queue

Hold prompts for coding agents until a worker takes them, and keep a record of what each worker reported.

## Interface

`export function createQueue({ now })` returns a queue held in memory. `now()` gives the current time in milliseconds. Every method is synchronous. Methods that can refuse return `{ ok: false, reason }` with a short string instead of throwing.

- `add({ task, prompt })` returns `{ ok: true, id }`. `task` and `prompt` are strings.
- `poll()` returns an array of items.
- `take(id, worker)` returns `{ ok: true, item }`. `worker` is a string naming the caller.
- `report(id, worker, { text, outcome, key })` returns `{ ok: true }`. `outcome` is absent, `"done"` or `"failed"`. `key` is an optional string.
- `cancel(id)` returns `{ ok: true }`.
- `pause()` and `resume()` return `{ ok: true }`.
- `get(id)` returns an item, or `null`.

An item is `{ id, task, prompt, status, worker, messages }`. `status` is `"waiting"`, `"taken"`, `"done"`, `"failed"`, `"cancelled"` or `"expired"`. `messages` is an array of `{ text, at }`.

## Rules

- A task can have only one item waiting or taken at a time, and `add` refuses another until that one is done, failed, cancelled or expired.
- `add` refuses a blank prompt, but any string is accepted as a task, even an empty one.
- An item that has been waiting for 24 hours expires, including while the queue is paused, but a taken item never expires.
- `poll` returns every waiting item, oldest first, without taking any of them.
- While the queue is paused, `poll` returns an empty array and `take` refuses, but everything else works as usual.
- `take` accepts any waiting item, not only the oldest, and refuses a blank worker name.
- `worker` is `null` until the item is taken, and keeps the worker's name after the item finishes.
- `cancel` works only on a waiting item, so a taken item cannot be cancelled.
- `report` is accepted only from the worker that took the item.
- A report must have text, an outcome or both, and empty text counts as text and is recorded as a message.
- A report without an outcome leaves the item taken.
- The worker can keep reporting after the item is done or failed: new messages are added, but the first outcome stands and later ones are accepted and ignored.
- A report whose key was already used in an accepted report on the same item returns `{ ok: true }` and changes nothing, even if its text or outcome differs.
- A refused report records nothing and does not use up its key.
- Credentials in message text are replaced with `[REDACTED]` before being stored, and the text around them is kept.
- Prompts are never redacted, so workers get them exactly as added.
- Credentials recognised by their form are private key blocks (even if cut off before the end), JSON Web Tokens, AWS access key ids, Google API keys, and GitHub, GitLab, npm, Slack, Stripe and `sk-` style (OpenAI, Anthropic) tokens.
- Anything starting with `ghp_` is redacted however short it is, even when it directly follows other letters.
- Also redacted are the values in Bearer and Basic authorization headers, the password in a `scheme://user:password@host` URL, and any value of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or api, access, private or secret key, in any letter case, keeping the name, scheme or username before it.
- Items are never removed, so `get` still returns finished, cancelled and expired ones.
