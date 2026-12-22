# Report

1 turn(s), $1.25 spent of $5.00. It has not finished yet.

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

## Said but not followed

Nothing.

## What every build got right without being told

Nothing.

## Turn by turn

Surprise is about how many new answers one more build would bring.

| Turn | Working builds | Gaps | Lines added | Surprise | Cost | Total |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 9 of 9 | 12 | 12 | 0.56 | $1.25 | $1.25 |

## Builders

| Builder | Builds | Working | Points | Cost | Points per dollar |
| --- | --- | --- | --- | --- | --- |
| C low | 2 | 2 | 0.92 | $0.0055 | 166.28 |
| C high | 1 | 1 | 3.58 | $0.0063 | 568.43 |
| B low | 1 | 1 | 0.75 | $0.0326 | 22.99 |
| B high | 1 | 1 | 2.83 | $0.0889 | 31.86 |
| A low | 1 | 1 | 0.83 | $0.14 | 5.79 |
| A high | 1 | 1 | 1.33 | $0.12 | 11.36 |
| D low | 1 | 1 | 0.25 | $0.22 | 1.15 |
| D high | 1 | 1 | 0.50 | $0.45 | 1.10 |

## Starts

| Start | Builds | Working | Points | Cost | Points per build |
| --- | --- | --- | --- | --- | --- |
| nothing | 1 | 1 | 0.33 | $0.0029 | 0.33 |
| on call | 1 | 1 | 3.58 | $0.0063 | 3.58 |
| small | 1 | 1 | 0.75 | $0.0326 | 0.75 |
| daily user | 1 | 1 | 2.83 | $0.0889 | 2.83 |
| misuse | 1 | 1 | 0.83 | $0.14 | 0.83 |
| number | 1 | 1 | 1.33 | $0.12 | 1.33 |
| title | 1 | 1 | 0.25 | $0.22 | 0.25 |
| poem | 1 | 1 | 0.50 | $0.45 | 0.50 |
| picture | 1 | 1 | 0.58 | $0.0026 | 0.58 |
