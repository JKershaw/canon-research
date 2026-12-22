# Engine report

Settled: the builds are close enough to the real project, and ten more agreed.

## How close the builds are

Each figure is the share of visits on which a working build differs from the real project: the average, then the worst. Close enough means no more than 2% for both users.

| Turn | Builds that work | Ordinary | Unusual | Lines changed | Spent |
| --- | --- | --- | --- | --- | --- |
| 1 | 3 of 3 | 0.0% / 0.0% | 14.2% / 17.7% | 0 | $0.6000 |
| 2 | 3 of 3 | 0.0% / 0.0% | 13.9% / 17.6% | 7 | $1.0593 |
| 3 | 3 of 3 | 33.3% / 100.0% | 33.2% / 98.0% | 3 | $1.5937 |
| 4 | 3 of 3 | 0.0% / 0.0% | 0.1% / 0.2% | 0 | $2.0999 |
| 5 (proof) | 10 of 10 | 0.0% / 0.0% | 1.4% / 2.6% | 4 | $2.3898 |
| 6 | 3 of 3 | 0.0% / 0.0% | 0.1% / 0.3% | 1 | $2.5037 |
| 7 (proof) | 10 of 10 | 0.0% / 0.0% | 0.1% / 0.5% | 0 | $2.6307 |

## What was added

- Turn 2: `add({ task, prompt })` returns `{ ok: true, id }`. `task` can be any string, even an empty or blank one, and `prompt` is a string.
  - In place of: `add({ task, prompt })` returns `{ ok: true, id }`. `task` and `prompt` are strings.
  - Shown by example 2
  - Shown by example 6
  - Shown by example 11
- Turn 2: `report(id, worker, { text, outcome, key })` returns `{ ok: true }`. `text` and `key` are optional strings, `outcome` is optional and either `"done"` or `"failed"`, and `null` for any of them means it was left out.
  - In place of: `report(id, worker, { text, outcome, key })` returns `{ ok: true }`. `outcome` is absent, `"done"` or `"failed"`. `key` is an optional string.
  - Shown by example 9
- Turn 2: Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, the service keys and tokens listed below, values of 16 or more characters after the word `Bearer`, values after `Authorization: Basic` (`Basic` without `Authorization:` before it is left alone), passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key, with these words and names in any letter case.
  - In place of: Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, recognisable GitHub, GitLab, npm, Slack, OpenAI, Anthropic, Stripe, AWS and Google keys or tokens, bearer and basic authorization values, passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key, in any letter case.
  - Shown by example 4
  - Shown by example 14
- Turn 2: A service key or token is one of these prefixes and all the letters, digits, `_` or `-` that follow, with at least the number shown: `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` or `github_pat_` (1, no `-`), `glpat-` (10), `npm_` (20, letters and digits only), `xox` plus a lowercase letter and `-` (10), `sk-` (16), `sk_live_`, `sk_test_`, `rk_live_` or `rk_test_` (10, no `-`), and `AIza` (30).
  - Shown by example 1
  - Shown by example 3
  - Shown by example 7
- Turn 2: An AWS key is `AKIA` or `ASIA` followed by exactly 16 capital letters or digits, and a longer run of letters or digits is left alone.
  - Shown by example 5
- Turn 2: A service key or token that comes straight after a letter or digit is left alone, except one starting `ghp_`, which is always replaced.
  - Shown by example 19
- Turn 2: A JSON Web Token is `eyJ` and at least 8 more characters, a dot, a second part, another dot and a signature that may be empty, where the parts use only letters, digits, `_` and `-`; anything shorter is left alone.
  - Shown by example 10
  - Shown by example 16
- Turn 3: `add({ task, prompt })` returns `{ ok: true, id }`, where `id` is a unique, non-empty string (never a number) that identifies the item everywhere else. `task` can be any string, even an empty or blank one, and `prompt` is a string.
  - In place of: `add({ task, prompt })` returns `{ ok: true, id }`. `task` can be any string, even an empty or blank one, and `prompt` is a string.
  - Shown by example 1
  - Shown by example 2
  - Shown by example 3
- Turn 3: A report whose `key` was already used in an accepted report on the same item returns `{ ok: true }` and changes nothing, even if its contents differ or it has no text or outcome, but one with an outcome other than `"done"` or `"failed"` is still refused.
  - In place of: A report whose `key` was already used in an accepted report on the same item returns `{ ok: true }` and changes nothing, even if its contents differ.
  - Shown by example 19
  - Shown by example 20
  - Shown by example 22
- Turn 3: Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, the service keys and tokens listed below, values of 16 or more characters after the word `Bearer` (any `=` signs at the end are replaced too but do not count towards the 16), values after `Authorization: Basic` (`Basic` without `Authorization:` before it is left alone), passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key, with these words and names in any letter case.
  - In place of: Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, the service keys and tokens listed below, values of 16 or more characters after the word `Bearer`, values after `Authorization: Basic` (`Basic` without `Authorization:` before it is left alone), passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key, with these words and names in any letter case.
  - Shown by example 17
- Turn 5: Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, the service keys and tokens listed below, values of 16 or more characters after the word `Bearer` (any `=` signs at the end are replaced too but do not count towards the 16), values after `Authorization: Basic` (`Basic` without `Authorization:` before it is left alone), passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key; `Bearer`, `Authorization`, `Basic` and all these names count in any mix of capital and small letters, so `bearer`, `BEARER` and `authorization: basic` are treated the same.
  - In place of: Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, the service keys and tokens listed below, values of 16 or more characters after the word `Bearer` (any `=` signs at the end are replaced too but do not count towards the 16), values after `Authorization: Basic` (`Basic` without `Authorization:` before it is left alone), passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key, with these words and names in any letter case.
  - Shown by example 5, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(bearer aB3dE5fG7hJ9kL2m\"\n4. poll\n5. get first"
  - Shown by example 9, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"BEARER  aB3dE5fG7hJ9kL2mN4pQ6rS8==\"\n4. poll\n5. get fi […cut, 204 characters in all]
  - Shown by example 10, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: BEARER  aB3dE5fG7hJ9kL2mN4pQ6rS8)\"\n4. poll\n5. ge […cut, 208 characters in all]
- Turn 5: An assigned value ends just before the first space, line break, quote mark, backtick, comma, semicolon or round bracket, which is kept in the text and does not count towards the 8 characters.
  - Shown by example 4, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"Basic dXNlcjpwYXNz==\\nnext line\"\n4. worker \"worker-1 […cut, 320 characters in all]
  - Shown by example 6, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(https://bob@example.com:8080/x and finished (secret: aB […cut, 249 characters in all]
  - Shown by example 8, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: ghu_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7)\"\n4. wor […cut, 392 characters in all]
- Turn 5: An assigned value is still replaced when there is a quote mark right after the name or right before the value, as in `"password": "..."`, even if the quotes are unmatched or never closed, and the quote marks are kept.
  - Shown by example 1, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"DB_PASSWORD\\\": \\\"aB3dE5fG7hJ9kL2m ok\"\n4. poll\n5.  […cut, 210 characters in all]
  - Shown by example 3, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(access-key='aB3dE5fG7 ok)\"\n4. poll\n5. get first"
  - Shown by example 11, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(secret\\\": \\\"aB3dE5fG7 and finished\"\n4. worker \"w […cut, 296 characters in all]
- Turn 5: The value after `Authorization: Basic` is only letters, digits, `+`, `/`, `_` and `-` plus any `=` signs at the end, so punctuation after it, such as a closing bracket, is kept.
  - Shown by example 2, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"Used Authorization: Basic dXNlcjpwYXNz==) PASSWORD is aB […cut, 242 characters in all]
  - Shown by example 7, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: Authorization: Basic dXNlcjpwYXNz)\"\n4. worker \"w […cut, 353 characters in all]
- Turn 6: An assigned value is still replaced when there is a quote mark right after the name, or a quote mark or backtick right before the value, as in `"password": "..."`, even if the quotes are unmatched or never closed; these marks are never part of the value, so they are kept and do not count towards the 8 characters, and a shorter value after an opening quote is left alone.
  - In place of: An assigned value is still replaced when there is a quote mark right after the name or right before the value, as in `"password": "..."`, even if the quotes are unmatched or never closed, and the quote marks are kept.
  - Shown by example 1, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(xoxp-aB3dE5fG7)\"\n4. worker \"worker-1\" reports on fi […cut, 308 characters in all]
  - Shown by example 2, unusual: "1. add task \"fix\" prompt \"Use Used sk-ant-aB3dE5fG7hJ9kL2mN4pQ6rS8\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: token='aB3dE5f;)\ […cut, 337 characters in all]
  - Shown by example 3, unusual: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: -----BEGIN PUBLIC KEY-----\\naB3dE5fG7hJ9kL2mN4pQ6r […cut, 360 characters in all]

## Offered to you

Only unusual use showed these, so they were not made. Add any that you care about to the description.

Nothing.

## What it cost

$2.6307 of a budget of $4.0000: $0.4884 to get ready, $1.5904 for builds and $0.5520 for explaining.

## Builders

| Builder | Builds | Cost | Points | Points per dollar |
| --- | --- | --- | --- | --- |
| C low | 28 | $0.3452 | 2097.0 | 6075.3 |
| C high | 3 | $0.0827 | 130.0 | 1571.6 |
| B low | 1 | $0.0768 | 94.0 | 1223.6 |
| B high | 1 | $0.2587 | 100.0 | 386.5 |
| A low | 1 | $0.3453 | 0.0 | 0.0 |
| A high | 1 | $0.4816 | 2.0 | 4.2 |

## Starts

| Start | Builds | Points | Points per build |
| --- | --- | --- | --- |
| nothing | 5 | 34.0 | 6.8 |
| on call | 3 | 66.0 | 22.0 |
| small | 3 | 101.2 | 33.7 |
| daily user | 3 | 100.0 | 33.3 |
| misuse | 3 | 54.1 | 18.1 |
| number | 3 | 53.6 | 17.9 |
| title | 3 | 5.0 | 1.7 |
| poem | 9 | 1985.0 | 220.6 |
| picture | 3 | 24.0 | 8.0 |
