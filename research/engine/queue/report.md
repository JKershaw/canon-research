# Report

5 turn(s), $4.57 spent of $5.00. It stopped because another turn was expected to go over the budget.

## What was added, and why

- **Anything in a report's text that looks like a credential (API keys, access tokens, private keys, bearer headers, passwords in URLs or assignments) is replaced with `[REDACTED]` before it is stored, and the rest of the text is kept.**
  - Turn 1: If a worker's report contains something secret, such as an access token or a password, is it kept in the record as written? The real project: `token hidden, password hidden, other text kept`. 9 of 9 builds differed: `token kept, password kept, other text kept` (9).
- **A task can have only one item waiting or taken at a time: `add` refuses another for the same `task` until the current one is done, failed, cancelled or expired.**
  - Turn 1: Can the same task have two items in the queue at once? The real project: `while waiting: false, while taken: false, after done: true`. 9 of 9 builds differed: `while waiting: true, while taken: true, after done: true` (9).
- **A taken item never expires or returns to the queue, however long its worker is silent; it stays taken until that worker reports an outcome.**
  - Turn 1: If a worker takes an item and then goes silent for a long time, does the item expire or go back in the queue? The real project: `after silence: taken, report ok: true, then: done`. 8 of 9 builds differed: `after silence: expired, report ok: false, then: expired` (6), `after silence: expired, report ok: true, then: done` (2).
- **The worker that took an item can keep reporting after it is done or failed: the new messages are recorded, but the first outcome stands.**
  - Turn 1: Can a worker still report on an item after it has already reported it done or failed, and can it change the result? The real project: `late report ok: true, status: done, messages: 2`. 9 of 9 builds differed: `late report ok: false, status: done, messages: 1` (9).
- **Only a waiting item can be cancelled; cancelling one that is taken, finished, expired or already cancelled is refused and changes nothing.**
  - Turn 1: Can an item be cancelled once a worker has taken it, or once it is already over? The real project: `cancel taken: false (taken), cancel again: false`. 9 of 9 builds differed: `cancel taken: true (cancelled), cancel again: true` (6), `cancel taken: true (cancelled), cancel again: false` (3).
- **An item that has not been taken within 24 hours of being added expires and can no longer be taken.**
  - Turn 1: How long does an item wait for a worker before it expires? The real project: `23h: waiting, 25h: expired, take ok: false`. 2 of 9 builds differed: `23h: waiting, 25h: waiting, take ok: true` (2).
- **A report needs text or an outcome and is refused with neither; an outcome without text sets the status and adds no message.**
  - Turn 1: Can a worker report just an outcome with no text, and what happens if it sends neither? The real project: `empty ok: false, outcome only ok: true, status: done, messages: 0`. 9 of 9 builds differed: `empty ok: false, outcome only ok: false, status: taken, messages: 0` (8), `empty ok: true, outcome only ok: true, status: done, messages: 2` (1).
- **A report whose `key` was already recorded on that item is treated as a retry: it returns `{ ok: true }` and changes nothing, even if its text or outcome differs.**
  - Turn 1: What happens if a worker sends a second report on an item with a key it has already used there? The real project: `repeat ok: true, messages: 1, status: taken`. 3 of 9 builds differed: `repeat ok: false, messages: 1, status: taken` (3).
- **An item can be taken only once; a second `take` is refused even for the worker that already holds it.**
  - Turn 1: If the worker that already holds an item tries to take it again, does that succeed? The real project: `first: true, same worker again: false`. 2 of 9 builds differed: `first: true, same worker again: true` (2).
- **Items are never removed; `get` still returns them, with their messages, however long ago they ended.**
  - Turn 1: Are finished items ever removed from the record? The real project: `kept: done, messages: 1`. 1 of 9 builds differed: `gone` (1).
- **A prompt or worker name that is empty or only whitespace is refused.**
  - Turn 1: Is a prompt or a worker name made only of spaces accepted? The real project: `blank prompt ok: false, blank worker ok: false`. 4 of 9 builds differed: `blank prompt ok: true, blank worker ok: true` (4).
- **Prompts and reports have no length limit and are never refused for size.**
  - Turn 1: Is there a limit on how long a prompt or a report can be? The real project: `long prompt ok: true, long report ok: true`. 2 of 9 builds differed: `long prompt ok: false, long report ok: false` (1), `long prompt ok: true, long report ok: false` (1).
- **GitHub tokens are redacted whole, however short the fragment, including the newer form that has a JSON Web Token embedded after the prefix.**
  - Turn 2: Are GitHub tokens hidden when they are only a short fragment, or when they are the newer long kind that has another token with dots and underscores inside it? The real project: `embedded=hidden short=hidden`. 9 of 9 builds differed: `embedded=leaked short=leaked` (9).
- **Recognised credentials include GitHub, GitLab, npm, Slack, OpenAI, Anthropic, Stripe, AWS and Google keys, JSON Web Tokens, and Basic as well as Bearer authorization headers.**
  - Turn 2: Which services' keys and which kinds of login header are recognised as credentials even with no label next to them? The real project: `leaked: none`. 8 of 9 builds differed: `leaked: gitlab,npm,stripe,basic` (4), `leaked: gitlab,npm,stripe,jwt,basic` (2), `leaked: basic` (1), `leaked: npm,stripe` (1).
- **An assigned value is redacted when the setting's name ends in password, passwd, secret, token, or API, access, private or secret key, in any letter case and with any prefix, such as `DB_PASSWORD` or `AWS_SECRET_ACCESS_KEY`.**
  - Turn 2: Is a secret hidden when its setting name has a prefix, such as DB_PASSWORD, GITHUB_TOKEN or AWS_SECRET_ACCESS_KEY? The real project: `leaked: none`. 5 of 9 builds differed: `leaked: AWS_SECRET_ACCESS_KEY` (3), `leaked: DB_PASSWORD,GITHUB_TOKEN,AWS_SECRET_ACCESS_KEY` (2).
- **Short values are left alone so ordinary wording survives: an assigned value is redacted only from 8 characters and a bearer token only from 16.**
  - Turn 2: Is ordinary wording such as "token: 1234" or "bearer authentication" left alone, or hidden as if it were a secret? The real project: `assignment=kept bearer=kept`. 9 of 9 builds differed: `assignment=changed bearer=changed` (7), `assignment=changed bearer=kept` (1), `assignment=kept bearer=changed` (1).
- **Private key blocks of every kind, including PGP, are redacted whole, and one with no end line is redacted through to the end of the text.**
  - Turn 2: Are PGP private keys hidden too, and what happens when a private key is cut off before its end line? The real project: `pgp=hidden cutoff=hidden`. 9 of 9 builds differed: `pgp=leaked cutoff=hidden` (8), `pgp=hidden cutoff=leaked` (1).
- **An empty or whitespace-only report text still counts as text: the report is accepted and the message is recorded.**
  - Turn 2: If a worker reports an empty text, is that refused, ignored, or recorded as a message? The real project: `emptyOk=true messages=1 blankWithOutcomeOk=true messages=2`. 9 of 9 builds differed: `emptyOk=false messages=0 blankWithOutcomeOk=true messages=0` (9).
- **A task name may be empty or blank; it is accepted and treated like any other task name.**
  - Turn 2: Can an item be added with an empty task name? The real project: `empty=true emptyAgain=false blank=true`. 8 of 9 builds differed: `empty=false emptyAgain=false blank=false` (8).
- **Task and worker names are kept and compared exactly as given, so names that differ only in surrounding spaces are different.**
  - Turn 2: Do extra spaces around a task name or worker name make it a different name? The real project: `spacedTaskAccepted=true spacedWorkerAccepted=false`. 5 of 9 builds differed: `spacedTaskAccepted=false spacedWorkerAccepted=true` (3), `spacedTaskAccepted=true spacedWorkerAccepted=true` (2).
- **Only the secret itself is replaced; the word `Bearer`, the setting's name, and a URL's user name and host stay readable.**
  - Turn 2: When a secret is hidden, do the words around it, such as "Bearer", the setting's name or the user name in a web address, stay readable? The real project: `bearer=true name=true url=true`. 5 of 9 builds differed: `bearer=false name=true url=true` (5).
- **An item expires as soon as 24 hours have passed, so at exactly 24 hours it can no longer be taken.**
  - Turn 2: At exactly 24 hours after being added, can an item still be taken? The real project: `justBefore=waiting exactly=expired take=false`. 3 of 9 builds differed: `justBefore=waiting exactly=waiting take=true` (3).
- **Apart from GitHub tokens, text that starts like a key but is too short to be a real one, such as `sk-learn` or `npm_config`, is left alone.**
  - Turn 3: If a report mentions something short that only starts like a key, such as `sk-learn` or `npm_config`, is it blanked out? The real project: `installed sk-learn and set npm_config today`. 3 of 9 builds differed: `installed [REDACTED] and set [REDACTED] today` (3).
- **Ordinary words that merely contain a key prefix part-way through, such as `task-management-dashboard-page`, are left alone.**
  - Turn 4: Is an ordinary hyphenated phrase blanked out because a key prefix appears in the middle of a word, as in `task-management-dashboard-page`? The real project: `built task-management-dashboard-page and risk-assessment-and-mitigation`. 1 of 9 builds differed: `built ta[REDACTED] and ri[REDACTED]` (1).
- **A Basic credential is redacted however short it is, but only in an `Authorization:` header; the word "basic" in ordinary prose is left alone.**
  - Turn 3: When is something after the word "Basic" treated as a credential, and does a very short one count? The real project: `short header redacted, prose kept`. 3 of 9 builds differed: `short header kept, prose kept` (1), `short header kept, prose redacted` (1), `short header redacted, prose redacted` (1).
- **The words of a key setting's name must be run together or joined by `_` or `-`, as in `apikey` or `api-key`; a setting named just `api`, or "api key" written with a space, is not redacted.**
  - Turn 3: Which spellings of a key setting's name count: does a setting called just `api`, or "api key" written with a space, have its value blanked out? The real project: `api kept, spaced kept, joined redacted, hyphen redacted`. 7 of 9 builds differed: `api redacted, spaced redacted, joined redacted, hyphen redacted` (4), `api redacted, spaced kept, joined redacted, hyphen redacted` (2), `api kept, spaced redacted, joined redacted, hyphen redacted` (1).
- **A retry with an already recorded key is accepted even if it carries neither text nor an outcome.**
  - Turn 3: If a worker resends a report with a key that was already recorded, but this time with no text and no outcome, is it accepted or refused? The real project: `ok true messages 1`. 5 of 9 builds differed: `ok false messages 1` (5).
- **Stripe secret and restricted keys are redacted, but publishable keys (`pk_`) are left alone.**
  - Turn 3: Are Stripe publishable keys, which are meant to be public, blanked out like Stripe's secret keys? The real project: `pk kept, sk redacted, rk redacted`. 8 of 9 builds differed: `pk redacted, sk redacted, rk redacted` (8).
- **A GitHub token starting `ghp_` is redacted even when it directly follows other letters or digits.**
  - Turn 3: Is a GitHub token still blanked out when it is stuck directly onto the text before it, with no space or punctuation between? The real project: `redacted`. 5 of 9 builds differed: `kept` (5).
- **An assigned value ends at the first space, quote, comma, semicolon or parenthesis, even inside quotes; an `&` does not end it, so whatever follows the `&` is redacted too.**
  - Turn 3: When a password or token setting is blanked out, where does its value end: at a space inside quotes, or at an `&` in a web address? The real project: `after space kept, after ampersand redacted`. 9 of 9 builds differed: `after space redacted, after ampersand kept` (5), `after space kept, after ampersand kept` (4).
- **Only the worker that took an item can report on it; a report from anyone else, or on an item nobody has taken, is refused, even if its `key` was already recorded.**
  - Turn 4: Can anyone other than the worker that took an item report on it, for example by repeating a report key that was already used? The real project: `other worker false, other worker with used key false, untaken false`. 1 of 9 builds differed: `other worker false, other worker with used key true, untaken false` (1).
- **Apart from `ghp_` tokens and JSON Web Tokens, which are redacted anywhere, a key recognised by its prefix is redacted only when it does not directly follow a letter or digit, so a word like `highs_and_lows` survives.**
  - Turn 4: If something that looks like the start of a key appears in the middle of a longer word, such as `highs_and_lows`, is it redacted? The real project: `word kept, glued JWT redacted`. 9 of 9 builds differed: `word redacted, glued JWT kept` (4), `word redacted, glued JWT redacted` (3), `word kept, glued JWT kept` (2).
- **Anything starting `sk-` followed by at least 16 letters, digits, hyphens or underscores is redacted, even when it is made of ordinary words, such as `sk-learn-pipeline-refactor`.**
  - Turn 4: Is a long hyphenated name that starts with `sk-` but is made of ordinary words, such as `sk-learn-pipeline-refactor`, treated as a key? The real project: `long sk- name redacted`. 2 of 9 builds differed: `long sk- name kept` (2).
- **A key that has been cut short is still redacted once enough follows its prefix: 10 characters for GitLab, Slack and Stripe, 16 for `sk-` keys, 20 for npm and 30 for Google.**
  - Turn 4: If a key has been cut short, how much of it must be there before it is redacted? The real project: `all cut-off keys redacted`. 9 of 9 builds differed: `cut-off keys kept: gitlab,sk,npm,google` (3), `cut-off keys kept: gitlab,stripe,sk,npm` (3), `cut-off keys kept: gitlab,stripe,sk,npm,google` (3).
- **An `Authorization` header written with quotes around its name or value, as in `"Authorization": "Basic ..."`, counts as a header, and its Basic credential is redacted.**
  - Turn 4: Is a Basic credential redacted when the Authorization header is written with quotes, as in JSON or code? The real project: `quoted Basic header redacted`. 7 of 9 builds differed: `quoted Basic header kept` (7).
- **Spaces and line breaks are allowed around the `=` or `:` of an assignment, so a value on the line after `password:` is redacted too.**
  - Turn 4: If a setting's name and its `:` or `=` are on one line and the value is on the next, is the value redacted? The real project: `value on next line redacted`. 5 of 9 builds differed: `value on next line kept` (5).
- **An assignment is recognised only as the setting's name, optionally closed by a quote, then a single `=` or `:` and the value; forms such as `password := "..."`, `password => "..."` and `config["password"] = "..."` are left alone.**
  - Turn 4: Are secrets redacted when they are assigned in other code styles, such as `password := "..."`, `password => "..."` or `config["password"] = "..."`? The real project: `walrus kept, arrow kept, bracket kept`. 2 of 9 builds differed: `walrus redacted, arrow redacted, bracket redacted` (2).
- **A password in a URL is taken to end at the first `@`, so if the password itself contains an `@`, the part after it stays readable.**
  - Turn 4: If a password inside a URL itself contains an `@`, how much of it is redacted? The real project: `redacted up to first @`. 3 of 9 builds differed: `redacted up to last @` (3).
- **A GitHub token ends at the first character that is not a letter, digit or underscore, unless a JSON Web Token is embedded in it, so `ghp_abc123.log` becomes `[REDACTED].log`.**
  - Turn 4: When a GitHub token is directly followed by a dot or hyphen and more text, such as `ghp_abc123.log`, is the extra text redacted too? The real project: `.log kept, -old kept`. 9 of 9 builds differed: `.log swallowed, -old swallowed` (8), `.log kept, -old swallowed` (1).
- **Slack app tokens (`xapp-`), Slack webhook URLs, Stripe webhook secrets (`whsec_`) and Google OAuth secrets and tokens (`GOCSPX-`, `ya29.`) are not recognised by themselves and are left as they are.**
  - Turn 4: Are related secrets from the same companies, such as Slack app tokens, Slack webhook addresses, Stripe webhook secrets and Google sign-in secrets, also recognised on their own? The real project: `all left alone`. 3 of 9 builds differed: `redacted: xapp,webhook,whsec,gocspx,ya29` (2), `redacted: xapp` (1).
- **A backtick counts as a quote around or after an assigned value, so it ends the value and stays in the text.**
  - Turn 4: When an assignment is wrapped in backticks, as in Markdown, is the closing backtick kept? The real project: `value redacted, closing backtick kept`. 7 of 9 builds differed: `value redacted, closing backtick swallowed` (7).
- **A password in a URL is recognised only if it contains no slash, so an address with a port and a later `@`, such as `http://localhost:8080/users/@me`, is left alone.**
  - Turn 5: If a web address has a port and then an @ later in its path, or a password containing a slash, is anything hidden? The real project: `port: kept; slash: kept`. 8 of 9 builds differed: `port: redacted; slash: redacted` (6), `port: kept; slash: redacted` (2).
- **An assignment inside JSON with backslash-escaped quotes, such as `\"password\":\"...\"`, is not recognised and its value is left as it is.**
  - Turn 5: When a report contains JSON whose quotes are escaped with backslashes, are the passwords inside it hidden? The real project: `kept`. 3 of 9 builds differed: `redacted` (3).
- **The only GitLab tokens recognised by prefix are those starting `glpat-`; other kinds, such as `glrt-` and `gldt-`, are left as they are.**
  - Turn 5: Are GitLab tokens other than personal access tokens, such as runner or deploy tokens, hidden too? The real project: `glrt kept, gldt kept`. 7 of 9 builds differed: `glrt redacted, gldt redacted` (7).
- **When a URL's user name itself ends in a secret setting's name, as in `https://x-access-token:...@github.com/...`, everything after the colon is redacted, including the host and path.**
  - Turn 5: In a URL like https://x-access-token:SECRET@github.com, does the host stay readable? The real project: `secret redacted, host redacted`. 1 of 9 builds differed: `secret redacted, host kept` (1).
- **An AWS access key ID is recognised only as `AKIA` or `ASIA` followed by exactly 16 capital letters or digits; longer runs and other AWS prefixes such as `AROA` are left alone.**
  - Turn 5: Which AWS key IDs are recognised, and does the length have to be exact? The real project: `exact redacted, longer kept, AROA kept`. 8 of 9 builds differed: `exact redacted, longer redacted, AROA kept` (6), `exact redacted, longer redacted, AROA redacted` (2).
- **A setting's name closed by a backtick, as in `` `password`: value ``, is not recognised as an assignment, so the value is left as it is.**
  - Turn 5: If a setting's name is wrapped in backticks, as in Markdown, is the value after it hidden? The real project: `kept`. 6 of 9 builds differed: `redacted` (6).
- **When the value directly follows `:=`, `==` or `=>` with no space or quote between, as in `password:=value`, it is redacted, because the second symbol counts as part of the value.**
  - Turn 5: If a password follows := or == directly, with no space or quote in between, is it hidden? The real project: `:= redacted, == redacted`. 9 of 9 builds differed: `:= kept, == kept` (9).
- **A JSON Web Token is recognised only when its first two parts are each followed by a dot; one cut off before the second dot is left as it is.**
  - Turn 5: If a JSON Web Token was cut off so that only its first two parts remain, is it still hidden? The real project: `two parts kept, with second dot redacted`. 2 of 9 builds differed: `two parts kept, with second dot kept` (1), `two parts redacted, with second dot redacted` (1).

## Said but not followed

- **GitHub tokens are redacted whole, however short the fragment, including the newer form that has a JSON Web Token embedded after the prefix.** Are GitHub tokens hidden when they are only a short fragment, or when they are the newer long kind that has another token with dots and underscores inside it? The real project: `embedded=hidden short=hidden`.
  - turn 5: 4 of 9 builds, `embedded=leaked short=hidden` (4)
- **Apart from `ghp_` tokens and JSON Web Tokens, which are redacted anywhere, a key recognised by its prefix is redacted only when it does not directly follow a letter or digit, so a word like `highs_and_lows` survives.** If something that looks like the start of a key appears in the middle of a longer word, such as `highs_and_lows`, is it redacted? The real project: `word kept, glued JWT redacted`.
  - turn 5: 1 of 9 builds, `word redacted, glued JWT redacted` (1)

## What every build got right without being told

- What does pausing the queue stop, and what keeps working while it is paused? `poll=0 take=false add=true report=true cancel=true afterResume=1`
- Can anyone other than the worker that took an item report on it, or can anyone report on an item nobody has taken? `untaken=false other=false own=true status=taken`
- What does polling show, in what order, and does looking at an item reserve it? `first=acd second=acd`
- Does the 24-hour limit keep running while the queue is paused? `during=expired after=expired take=false`
- If a prompt contains a credential, does the worker receive it as written or with the credential hidden? `pollExact=true takeExact=true`
- What does pausing the queue stop, and what carries on as normal? `polled 0 take false add true report true cancel true afterPoll 1 afterTake true`
- Which items does polling list, and in what order? `a,c then a,c`
- Can anyone other than the worker who took an item report on it, and can an item be reported on before it is taken? `untaken false other false status taken messages 0`
- Does the 24-hour limit keep running while the queue is paused? `status expired take false`
- Are credentials inside a prompt blanked out too, or does the worker receive the prompt exactly as written? `poll exact, take exact`
- What happens if a report gives an outcome other than "done" or "failed"? `ok false status taken messages 0`
- If a caller changes an item it was given, does that change the queue's own record? `status taken messages hello`
- What does pausing the queue actually stop? `paused: poll 0, take false; resumed: poll 1, take true`
- While the queue is paused, can people still add and cancel items, and can workers still report on items they already hold? `while paused: add true, report true (done), cancel true (cancelled)`
- Does time spent paused count towards the 24 hours after which a waiting item expires? `after 25h paused: expired, take false`
- What does polling show, in what order, and does it reserve anything for the caller? `first a,c,d; second a:waiting,c:waiting,d:waiting`
- What does pausing the queue actually stop? `paused: poll=0 take=false; resumed: poll=1 take=true`
- While the queue is paused, can people still add and cancel items, and can workers still report on items they already hold? `report=true cancel=true add=true status=done`
- Does the 24-hour limit keep running while the queue is paused? `while paused: expired; after resume: expired take=false`
- Which items does polling show, in what order, and does being shown to one worker hide an item from the next? `acd|acd`
- If a prompt contains something that looks like a credential, is it hidden as it would be in a report? `prompt unchanged`
- What happens if a worker reports an outcome other than done or failed, along with some text? `ok=false messages=0 status=taken`
- What does an item show as its worker before anyone takes it, and after the work is finished? `before=null after=w`

## Turn by turn

Surprise is about how many new answers one more build would bring.

| Turn | Working builds | Gaps | Lines added | Surprise | Cost | Total |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 9 of 9 | 12 | 12 | 0.56 | $1.25 | $1.25 |
| 2 | 9 of 9 | 10 | 10 | 0.78 | $0.71 | $1.96 |
| 3 | 9 of 9 | 7 | 7 | 0.56 | $0.57 | $2.54 |
| 4 | 9 of 9 | 12 | 12 | 0.44 | $0.89 | $3.43 |
| 5 | 9 of 9 | 10 | 8 | 0.67 | $1.14 | $4.57 |

## Builders

| Builder | Builds | Working | Points | Cost | Points per dollar |
| --- | --- | --- | --- | --- | --- |
| C low | 16 | 16 | 17.58 | $0.17 | 103.71 |
| C high | 16 | 16 | 20.75 | $0.33 | 63.15 |
| B low | 5 | 5 | 9.83 | $0.50 | 19.53 |
| B high | 4 | 4 | 11.92 | $1.04 | 11.49 |
| A low | 1 | 1 | 0.83 | $0.14 | 5.79 |
| A high | 1 | 1 | 1.33 | $0.12 | 11.36 |
| D low | 1 | 1 | 0.25 | $0.22 | 1.15 |
| D high | 1 | 1 | 0.50 | $0.45 | 1.10 |

## Starts

| Start | Builds | Working | Points | Cost | Points per build |
| --- | --- | --- | --- | --- | --- |
| nothing | 1 | 1 | 0.33 | $0.0029 | 0.33 |
| on call | 10 | 10 | 15.75 | $0.15 | 1.57 |
| small | 3 | 3 | 1.58 | $0.0640 | 0.53 |
| daily user | 12 | 12 | 25.25 | $0.77 | 2.10 |
| misuse | 5 | 5 | 4.50 | $0.62 | 0.90 |
| number | 7 | 7 | 10.00 | $0.45 | 1.43 |
| title | 1 | 1 | 0.25 | $0.22 | 0.25 |
| poem | 1 | 1 | 0.50 | $0.45 | 0.50 |
| picture | 5 | 5 | 4.83 | $0.24 | 0.97 |
