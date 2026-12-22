You have run services like this for years, and it is you who gets woken at night when one goes wrong.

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

- An item can be taken only while it is `"waiting"`, and taking it makes it `"taken"`.
- `poll` lists every waiting item, oldest first, and does not take or change them.
- `add` refuses a prompt that is empty or only whitespace, and `take` refuses a worker name that is.
- Each task can have only one item waiting or taken at a time, and `add` refuses another until that one is done, failed, cancelled or expired.
- An item still waiting 24 hours after it was added becomes `"expired"`, even if the queue is paused, but a taken item never expires.
- While the queue is paused, `poll` returns an empty array and `take` is refused, but adding, reporting, cancelling and `get` work as usual.
- Only a waiting item can be cancelled, so work that a worker has taken cannot be.
- Only the worker who took an item can report on it, and `worker` is `null` until it is taken and keeps that worker's name afterwards.
- A report must have text, an outcome or both, and any text, even an empty string, is added to `messages` with the current time.
- A report's outcome becomes the item's status, and a report without one leaves the status alone.
- The worker can keep reporting after the item is done or failed: the text is still added, but the first outcome stands and a later one is ignored without being refused.
- A report whose `key` was already used in an accepted report on the same item returns `{ ok: true }` and changes nothing, even if its contents differ.
- Credentials in report text are replaced with `[REDACTED]` before it is stored, leaving the text around them intact; prompts are kept exactly as given.
- Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, recognisable GitHub, GitLab, npm, Slack, OpenAI, Anthropic, Stripe, AWS and Google keys or tokens, bearer and basic authorization values, passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key, in any letter case.
- For authorization values, URLs and assignments, only the secret itself is replaced, so the scheme, user name or setting name stays readable.
- Finished, cancelled and expired items are kept, and `get` still returns them.
