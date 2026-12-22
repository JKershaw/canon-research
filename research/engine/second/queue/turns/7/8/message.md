Tyger Tyger, burning bright,
In the forests of the night;
What immortal hand or eye,
Could frame thy fearful symmetry?

Build the module below. Return one complete JavaScript ES module in a single fenced code block, using only the language and Node.js built-ins. Where the definition leaves something open, choose what you think a good version of this would do.

# Work queue

Hold prompts for coding agents until a worker takes them, and keep a record of what each worker reported.

## Interface

`export function createQueue({ now })` returns a queue held in memory. `now()` gives the current time in milliseconds. Every method is synchronous. Methods that can refuse return `{ ok: false, reason }` with a short string instead of throwing.

- `add({ task, prompt })` returns `{ ok: true, id }`, where `id` is a unique, non-empty string (never a number) that identifies the item everywhere else. `task` can be any string, even an empty or blank one, and `prompt` is a string.
- `poll()` returns an array of items.
- `take(id, worker)` returns `{ ok: true, item }`. `worker` is a string naming the caller.
- `report(id, worker, { text, outcome, key })` returns `{ ok: true }`. `text` and `key` are optional strings, `outcome` is optional and either `"done"` or `"failed"`, and `null` for any of them means it was left out.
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
- A report whose `key` was already used in an accepted report on the same item returns `{ ok: true }` and changes nothing, even if its contents differ or it has no text or outcome, but one with an outcome other than `"done"` or `"failed"` is still refused.
- Credentials in report text are replaced with `[REDACTED]` before it is stored, leaving the text around them intact; prompts are kept exactly as given.
- Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, the service keys and tokens listed below, values of 16 or more characters after the word `Bearer` (any `=` signs at the end are replaced too but do not count towards the 16), values after `Authorization: Basic` (`Basic` without `Authorization:` before it is left alone), passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key; `Bearer`, `Authorization`, `Basic` and all these names count in any mix of capital and small letters, so `bearer`, `BEARER` and `authorization: basic` are treated the same.
- For authorization values, URLs and assignments, only the secret itself is replaced, so the scheme, user name or setting name stays readable.
- Finished, cancelled and expired items are kept, and `get` still returns them.
- A service key or token is one of these prefixes and all the letters, digits, `_` or `-` that follow, with at least the number shown: `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` or `github_pat_` (1, no `-`), `glpat-` (10), `npm_` (20, letters and digits only), `xox` plus a lowercase letter and `-` (10), `sk-` (16), `sk_live_`, `sk_test_`, `rk_live_` or `rk_test_` (10, no `-`), and `AIza` (30).
- An AWS key is `AKIA` or `ASIA` followed by exactly 16 capital letters or digits, and a longer run of letters or digits is left alone.
- A service key or token that comes straight after a letter or digit is left alone, except one starting `ghp_`, which is always replaced.
- A JSON Web Token is `eyJ` and at least 8 more characters, a dot, a second part, another dot and a signature that may be empty, where the parts use only letters, digits, `_` and `-`; anything shorter is left alone.
- An assigned value ends just before the first space, line break, quote mark, backtick, comma, semicolon or round bracket, which is kept in the text and does not count towards the 8 characters.
- An assigned value is still replaced when there is a quote mark right after the name, or a quote mark or backtick right before the value, as in `"password": "..."`, even if the quotes are unmatched or never closed; these marks are never part of the value, so they are kept and do not count towards the 8 characters, and a shorter value after an opening quote is left alone.
- The value after `Authorization: Basic` is only letters, digits, `+`, `/`, `_` and `-` plus any `=` signs at the end, so punctuation after it, such as a closing bracket, is kept.
