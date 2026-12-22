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

- Anything in a report's text that looks like a credential (API keys, access tokens, private keys, bearer headers, passwords in URLs or assignments) is replaced with `[REDACTED]` before it is stored, and the rest of the text is kept.
- A task can have only one item waiting or taken at a time: `add` refuses another for the same `task` until the current one is done, failed, cancelled or expired.
- A taken item never expires or returns to the queue, however long its worker is silent; it stays taken until that worker reports an outcome.
- The worker that took an item can keep reporting after it is done or failed: the new messages are recorded, but the first outcome stands.
- Only a waiting item can be cancelled; cancelling one that is taken, finished, expired or already cancelled is refused and changes nothing.
- An item that has not been taken within 24 hours of being added expires and can no longer be taken.
- A report needs text or an outcome and is refused with neither; an outcome without text sets the status and adds no message.
- A report whose `key` was already recorded on that item is treated as a retry: it returns `{ ok: true }` and changes nothing, even if its text or outcome differs.
- An item can be taken only once; a second `take` is refused even for the worker that already holds it.
- Items are never removed; `get` still returns them, with their messages, however long ago they ended.
- A prompt or worker name that is empty or only whitespace is refused.
- Prompts and reports have no length limit and are never refused for size.
- GitHub tokens are redacted whole, however short the fragment, including the newer form that has a JSON Web Token embedded after the prefix.
- Recognised credentials include GitHub, GitLab, npm, Slack, OpenAI, Anthropic, Stripe, AWS and Google keys, JSON Web Tokens, and Basic as well as Bearer authorization headers.
- An assigned value is redacted when the setting's name ends in password, passwd, secret, token, or API, access, private or secret key, in any letter case and with any prefix, such as `DB_PASSWORD` or `AWS_SECRET_ACCESS_KEY`.
- Short values are left alone so ordinary wording survives: an assigned value is redacted only from 8 characters and a bearer token only from 16.
- Private key blocks of every kind, including PGP, are redacted whole, and one with no end line is redacted through to the end of the text.
- An empty or whitespace-only report text still counts as text: the report is accepted and the message is recorded.
- A task name may be empty or blank; it is accepted and treated like any other task name.
- Task and worker names are kept and compared exactly as given, so names that differ only in surrounding spaces are different.
- Only the secret itself is replaced; the word `Bearer`, the setting's name, and a URL's user name and host stay readable.
- An item expires as soon as 24 hours have passed, so at exactly 24 hours it can no longer be taken.
- Apart from GitHub tokens, text that starts like a key but is too short to be a real one, such as `sk-learn` or `npm_config`, is left alone.
- A Basic credential is redacted however short it is, but only in an `Authorization:` header; the word "basic" in ordinary prose is left alone.
- The words of a key setting's name must be run together or joined by `_` or `-`, as in `apikey` or `api-key`; a setting named just `api`, or "api key" written with a space, is not redacted.
- A retry with an already recorded key is accepted even if it carries neither text nor an outcome.
- Stripe secret and restricted keys are redacted, but publishable keys (`pk_`) are left alone.
- A GitHub token starting `ghp_` is redacted even when it directly follows other letters or digits.
- An assigned value ends at the first space, quote, comma, semicolon or parenthesis, even inside quotes; an `&` does not end it, so whatever follows the `&` is redacted too.
