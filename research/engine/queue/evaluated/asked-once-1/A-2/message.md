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

- An item that has waited 24 hours or more since it was added becomes `"expired"` and can no longer be taken or cancelled; time spent paused counts, and a taken item never expires.
- `add` refuses a prompt that is empty or only whitespace, and otherwise keeps the prompt exactly as given, with nothing redacted.
- `add` refuses a task that already has an item waiting or taken; once that item is done, failed, cancelled or expired, the task can be added again.
- `poll` returns only waiting items, oldest first, and does not claim them.
- `take` works only on a waiting item and refuses a blank worker name, and a taken item never goes back to waiting.
- While paused, `poll` returns an empty array and `take` refuses, but `add`, `report`, `cancel` and `get` work as usual.
- `cancel` works only on a waiting item, so a taken item cannot be cancelled.
- `report` is accepted only from the worker that took the item, and `worker` is `null` until an item is taken and stays set afterwards.
- A report must have text or an outcome, and empty text counts as text.
- A report with text adds a message stamped with the current time, and a report with only an outcome adds none.
- A report without an outcome leaves the status alone, and the first outcome reported becomes the item's status for good.
- The same worker can keep reporting after the item is done or failed; the text is still added, and any later outcome is accepted but ignored.
- A report whose key was already accepted for the same item returns `{ ok: true }` and changes nothing, even if its text or outcome differs; a refused report does not use up its key.
- Credentials in report text are each replaced with `[REDACTED]` before the message is stored, and the rest of the text is kept as written.
- Redaction covers PEM private keys (to the end of the text if the END line is missing), JSON Web Tokens, AWS access key ids, and GitHub, GitLab, npm, Slack, Stripe (`sk_` and `rk_`), Google and `sk-` style (OpenAI, Anthropic) keys.
- GitHub tokens starting `ghp_` are redacted even when joined to the end of another word, while other key prefixes count only when no letter or digit comes right before them, so ordinary words such as `task-...` are left alone.
- Redaction also covers Bearer tokens of 16 or more characters, Basic authorization header values, and passwords in URLs, keeping the text around the secret.
- Redaction also covers values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or api, access, private or secret key, in any letter case and with or without quotes, keeping the name.
- Items in every status stay available through `get` indefinitely.
