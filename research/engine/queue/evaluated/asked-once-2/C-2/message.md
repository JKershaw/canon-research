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

- A task can have only one item waiting or taken at a time, and `add` refuses another until that item is done, failed, cancelled or expired.
- `add` refuses a prompt that is empty or only whitespace, but an empty `task` is allowed.
- `poll` returns every waiting item and no others, oldest first, without changing them.
- An item that has waited 24 hours or more becomes expired and can no longer be taken or cancelled; a taken item never expires.
- `take` refuses a blank worker name and any item that is not waiting, even if the same worker already took it.
- `worker` is `null` until the item is taken, and then keeps the taker's name for good.
- While the queue is paused, `poll` returns an empty array and `take` is refused, but adding, reporting, cancelling and `get` still work and waiting items still age towards expiry.
- `cancel` works only on a waiting item, so taken work cannot be cancelled.
- `report` is accepted only from the worker that took the item.
- A report must have text or an outcome, and only a report with text, even empty text, adds a message.
- A report with an outcome sets the item's status to that outcome, and one without leaves the status alone.
- The worker can keep reporting after the item is done or failed: messages are still added, but the first outcome stands.
- A report whose `key` was already accepted for the same item returns `{ ok: true }` and changes nothing, even if its contents differ or are missing.
- A refused report does not use up its key, and the same key on a different item is unrelated.
- Credentials in report text are replaced with `[REDACTED]` before the message is stored, leaving the rest of the text as it was; prompts are never altered.
- Credentials recognised by their form are private key blocks (even if cut off before the end), JSON Web Tokens, and GitHub, GitLab, npm, Slack, OpenAI, Anthropic, Stripe, AWS and Google keys or tokens.
- A GitHub token starting `ghp_` is redacted whatever its length and even when it directly follows other letters or digits.
- Also redacted, keeping the text around the secret, are Bearer tokens of 16 or more characters, Basic authorization header values, and passwords in URLs of the form `scheme://user:password@host`.
- Also redacted is any value of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or api, access, private or secret key, in any letter case and with or without quotes, keeping the name.
