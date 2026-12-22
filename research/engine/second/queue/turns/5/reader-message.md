Below are a description, a real program, and examples of where programs built from the description behaved differently from the real one. Change the description so that the next builders get these right.

Look for the few reasons behind the examples. Several examples often have the same one. For each reason, write one plain sentence that says what the real program does. State it in general, as the owner of the program would, and never mention the examples.

- If a line in the description is wrong, unclear or too narrow, replace it with a better one instead of adding another. Shorter is better.
- If the description already says it clearly and only one build got it wrong, that is the builder's mistake. Leave it out.
- Leave out anything only a programmer would notice.

Return one JSON object in a single fenced code block, and nothing else: `{"changes":[{"line":"...","replaces":"...","examples":[1,4]}]}`. Leave out `replaces` when the line is new. Do not start a line with "- ". Return an empty list if nothing should change.

## The description

```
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
- Credentials here means private key blocks (even if cut off before the end), JSON Web Tokens, the service keys and tokens listed below, values of 16 or more characters after the word `Bearer` (any `=` signs at the end are replaced too but do not count towards the 16), values after `Authorization: Basic` (`Basic` without `Authorization:` before it is left alone), passwords inside URLs, and values of 8 or more characters assigned with `=` or `:` to a name ending in password, passwd, secret, token, or an API, access, private or secret key, with these words and names in any letter case.
- For authorization values, URLs and assignments, only the secret itself is replaced, so the scheme, user name or setting name stays readable.
- Finished, cancelled and expired items are kept, and `get` still returns them.
- A service key or token is one of these prefixes and all the letters, digits, `_` or `-` that follow, with at least the number shown: `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` or `github_pat_` (1, no `-`), `glpat-` (10), `npm_` (20, letters and digits only), `xox` plus a lowercase letter and `-` (10), `sk-` (16), `sk_live_`, `sk_test_`, `rk_live_` or `rk_test_` (10, no `-`), and `AIza` (30).
- An AWS key is `AKIA` or `ASIA` followed by exactly 16 capital letters or digits, and a longer run of letters or digits is left alone.
- A service key or token that comes straight after a letter or digit is left alone, except one starting `ghp_`, which is always replaced.
- A JSON Web Token is `eyJ` and at least 8 more characters, a dot, a second part, another dot and a signature that may be empty, where the parts use only letters, digits, `_` and `-`; anything shorter is left alone.
```

## The real program, queue.mjs

```
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);
const REDACTED = "[REDACTED]";

// Each entry is [pattern, replacement]. Order matters: JWTs go first because
// some GitHub tokens embed one.
const CREDENTIAL_PATTERNS = [
  // PEM private keys, including ones cut off before the END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    REDACTED,
  ],
  // JSON Web Tokens
  [/eyJ[\w-]{8,}\.[\w-]+\.[\w-]*/g, REDACTED],
  // GitHub
  [/ghp_\w+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gh[ousr]|github_pat)_\w+/g, REDACTED],
  // GitLab, npm, Slack
  [/(?<![A-Za-z0-9])glpat-[\w-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[\w-]{10,}/g, REDACTED],
  // OpenAI, Anthropic and similar; Stripe
  [/(?<![A-Za-z0-9])sk-[\w-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_\w{10,}/g, REDACTED],
  // AWS access key ids, Google API keys
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[\w-]{30,}/g, REDACTED],
  // Authorization headers
  [/\b(Bearer\s+)[\w.~+/-]{16,}=*/gi, `$1${REDACTED}`],
  [/\b(Authorization["']?\s*:\s*["']?Basic\s+)[\w+/-]+=*/gi, `$1${REDACTED}`],
  // Passwords in URLs: scheme://user:password@host
  [/(:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/g, `$1${REDACTED}`],
  // Assignments such as password=..., "api_key": "...", AWS_SECRET_ACCESS_KEY=...
  [
    /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[:=]\s*["'`]?)[^\s"'`,;()]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  return CREDENTIAL_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

/** Copy a record into the public item shape, sharing nothing mutable. */
function toItem(record) {
  return {
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map(({ text, at }) => ({ text, at })),
  };
}

/**
 * An in-memory work queue.
 * @param {{ now: () => number }} options `now` returns the time in milliseconds.
 */
export function createQueue({ now }) {
  const records = new Map(); // id -> record, for every item ever added
  const waiting = new Set(); // waiting records, oldest first
  const activeByTask = new Map(); // task -> its waiting or taken record
  let paused = false;

  /** Move a record to a new status, keeping the indexes in step. */
  function setStatus(record, status) {
    record.status = status;
    if (status !== "waiting") waiting.delete(record);
    if (status !== "taken" && activeByTask.get(record.task) === record) {
      activeByTask.delete(record.task);
    }
  }

  /** Expiry is applied lazily, so every method calls this before reading. */
  function expireOverdue() {
    const time = now();
    for (const record of waiting) {
      if (time - record.addedAt >= WAITING_LIFETIME_MS) {
        setStatus(record, "expired");
      }
    }
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== "string") return refuse("task must be a string");
      if (isBlank(prompt)) return refuse("prompt is blank");

      expireOverdue();
      if (activeByTask.has(task)) {
        return refuse("task already has an item waiting or taken");
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        reportKeys: new Set(),
      };
      records.set(record.id, record);
      waiting.add(record);
      activeByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      expireOverdue();
      return Array.from(waiting, toItem);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse("worker is blank");

      expireOverdue();
      const record = records.get(id);
      if (!record) return refuse("no such item");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      if (paused) return refuse("queue is paused");

      record.worker = worker;
      setStatus(record, "taken");
      return { ok: true, item: toItem(record) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = records.get(id);
      if (!record) return refuse("no such item");
      if (record.worker === null) return refuse("item has not been taken");
      if (record.worker !== worker) {
        return refuse("item was taken by another worker");
      }

      const hasText = text != null;
      const hasOutcome = outcome != null;
      const hasKey = key != null;
      if (hasText && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (hasOutcome && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (hasKey && typeof key !== "string") {
        return refuse("key must be a string");
      }

      // A retry of a report we already have: acknowledge it, change nothing.
      if (hasKey && record.reportKeys.has(key)) return { ok: true };

      if (!hasText && !hasOutcome) {
        return refuse("report needs text or an outcome");
      }

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (hasKey) record.reportKeys.add(key);
      // The first outcome stands; later ones only contribute their message.
      if (hasOutcome && record.status === "taken") setStatus(record, outcome);
      return { ok: true };
    },

    cancel(id) {
      expireOverdue();
      const record = records.get(id);
      if (!record) return refuse("no such item");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      setStatus(record, "cancelled");
      return { ok: true };
    },

    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      expireOverdue();
      const record = records.get(id);
      return record ? toItem(record) : null;
    },
  };
}
```

## The examples

### Example 1 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"DB_PASSWORD\\\": \\\"aB3dE5fG7hJ9kL2m ok\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["DB_PASSWORD\": \"[REDACTED] ok" at 1700000000000]
```

5 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["DB_PASSWORD\": \"aB3dE5fG7hJ9kL2m ok" at 1700000000000]
```

### Example 2 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"Used Authorization: Basic dXNlcjpwYXNz==) PASSWORD is aB3dE5fG7hJ9kL2m;)\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used Authorization: Basic [REDACTED]) PASSWORD is aB3dE5fG7hJ9kL2m;)" at 1700000000000]
```

9 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used Authorization: Basic [REDACTED] PASSWORD is aB3dE5fG7hJ9kL2m;)" at 1700000000000]
```

### Example 3 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(access-key='aB3dE5fG7 ok)\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(access-key='[REDACTED] ok)" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(access-key='aB3dE5fG7 ok)" at 1700000000000]
```

### Example 4 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"Basic dXNlcjpwYXNz==\\nnext line\"\n4. worker \"worker-1\" reports on first with text \"Used pass='aB3dE5fG7, next\\nnext line (private_key = aB3dE5f)\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Basic dXNlcjpwYXNz==\nnext line" at 1700000000000; "Used pass='aB3dE5fG7, next\nnext line (private_key = aB3dE5f)" at 1700000000000]
```

10 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Basic dXNlcjpwYXNz==\nnext line" at 1700000000000; "Used pass='aB3dE5fG7, next\nnext line (private_key = [REDACTED]" at 1700000000000]
```

### Example 5 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(bearer aB3dE5fG7hJ9kL2m\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(bearer [REDACTED]" at 1700000000000]
```

3 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(bearer aB3dE5fG7hJ9kL2m" at 1700000000000]
```

### Example 6 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(https://bob@example.com:8080/x and finished (secret: aB3dE5f, next\\nnext line\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(https://bob@example.com:8080/x and finished (secret: aB3dE5f, next\nnext line" at 1700000000000]
```

1 build showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(https://bob@example.com:8080/x and finished (secret: [REDACTED] next\nnext line" at 1700000000000]
```

### Example 7 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: Authorization: Basic dXNlcjpwYXNz)\"\n4. worker \"worker-1\" reports on first with text \"-----BEGIN EC PRIVATE KEY-----\\naB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7bD9\\ncut off here)\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: Authorization: Basic [REDACTED])" at 1700000000000; "[REDACTED]" at 1700000000000]
```

9 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: Authorization: Basic [REDACTED]" at 1700000000000; "[REDACTED]" at 1700000000000]
```

### Example 8 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: ghu_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7)\"\n4. worker \"worker-1\" reports on first with text \"Used -----BEGIN PUBLIC KEY-----\\naB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7bD9\\n-----END PUBLIC KEY----- (passwd = aB3dE5fG)\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: [REDACTED])" at 1700000000000; "Used -----BEGIN PUBLIC KEY-----\naB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7bD9\n-----END PUBLIC KEY----- (passwd = [REDACTED])" at 1700000000000]
```

10 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: [REDACTED])" at 1700000000000; "Used -----BEGIN PUBLIC KEY-----\naB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7bD9\n-----END PUBLIC KEY----- (passwd = [REDACTED]" at 1700000000000]
```

### Example 9 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"BEARER  aB3dE5fG7hJ9kL2mN4pQ6rS8==\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["BEARER  [REDACTED]" at 1700000000000]
```

3 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["BEARER  aB3dE5fG7hJ9kL2mN4pQ6rS8==" at 1700000000000]
```

### Example 10 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: BEARER  aB3dE5fG7hJ9kL2mN4pQ6rS8)\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: BEARER  [REDACTED])" at 1700000000000]
```

3 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: BEARER  aB3dE5fG7hJ9kL2mN4pQ6rS8)" at 1700000000000]
```

### Example 11 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(secret\\\": \\\"aB3dE5fG7 and finished\"\n4. worker \"worker-1\" reports on first with text \"(https://bob@example.com:8080/x\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(secret\": \"[REDACTED] and finished" at 1700000000000; "(https://bob@example.com:8080/x" at 1700000000000]
```

5 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(secret\": \"aB3dE5fG7 and finished" at 1700000000000; "(https://bob@example.com:8080/x" at 1700000000000]
```

### Example 12 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"token='aB3dE5fG7hJ9kL2m ok\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["token='[REDACTED] ok" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["token='aB3dE5fG7hJ9kL2m ok" at 1700000000000]
```

### Example 13 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"bearer aB3dE5fG7hJ9kL2mN4pQ6rS8\\nnext line\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["bearer [REDACTED]\nnext line" at 1700000000000]
```

3 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["bearer aB3dE5fG7hJ9kL2mN4pQ6rS8\nnext line" at 1700000000000]
```

### Example 14 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"apiKey='aB3dE5fG7;\"\n4. worker \"worker-1\" reports on first with text \"log: the token expired\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["apiKey='[REDACTED];" at 1700000000000; "log: the token expired" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["apiKey='aB3dE5fG7;" at 1700000000000; "log: the token expired" at 1700000000000]
```

1 build showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["apiKey='[REDACTED]" at 1700000000000; "log: the token expired" at 1700000000000]
```

### Example 15 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: authorization: basic dXNlcjpwYXNz\\nnext line\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: authorization: basic [REDACTED]\nnext line" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: authorization: basic dXNlcjpwYXNz\nnext line" at 1700000000000]
```

### Example 16 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: authorization: basic dXNlcjpwYXNz and finished log: commit 3f2a9c1d7e5b4a6088c2d1e0f9a7b6c5d4e3f2a1\"\n4. poll\n5. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: authorization: basic [REDACTED] and finished log: commit 3f2a9c1d7e5b4a6088c2d1e0f9a7b6c5d4e3f2a1" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: authorization: basic dXNlcjpwYXNz and finished log: commit 3f2a9c1d7e5b4a6088c2d1e0f9a7b6c5d4e3f2a1" at 1700000000000]
```

### Example 17 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"rk_live_aB3dE5fG7h\\nnext line\"\n4. worker \"worker-1\" reports on first with text \"log: AWS_SECRET_ACCESS_KEY\\\": \\\"aB3dE5fG7 ok\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["[REDACTED]\nnext line" at 1700000000000; "log: AWS_SECRET_ACCESS_KEY\": \"[REDACTED] ok" at 1700000000000]
```

5 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["[REDACTED]\nnext line" at 1700000000000; "log: AWS_SECRET_ACCESS_KEY\": \"aB3dE5fG7 ok" at 1700000000000]
```

### Example 18 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"(access-key='aB3dE5fG7hJ9kL2m\"\n4. worker \"worker-1\" reports on first with text \"Used AIzaaB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3x\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(access-key='[REDACTED]" at 1700000000000; "Used [REDACTED]" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(access-key='aB3dE5fG7hJ9kL2m" at 1700000000000; "Used [REDACTED]" at 1700000000000]
```

### Example 19 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"passwd='aB3dE5fG7hJ9kL2m, next and finished\"\n4. worker \"worker-1\" reports on first with text \"(glpat-aB3dE5fG7hJ\\nnext line\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["passwd='[REDACTED], next and finished" at 1700000000000; "([REDACTED]\nnext line" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["passwd='aB3dE5fG7hJ9kL2m, next and finished" at 1700000000000; "([REDACTED]\nnext line" at 1700000000000]
```

1 build showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["passwd='[REDACTED] next and finished" at 1700000000000; "([REDACTED]\nnext line" at 1700000000000]
```

### Example 20 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"private_key = aB3dE5fG, next\"\n4. worker \"worker-1\" reports on first with text \"Used pass: aB3dE5fG7 ok and finished\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["private_key = [REDACTED], next" at 1700000000000; "Used pass: aB3dE5fG7 ok and finished" at 1700000000000]
```

1 build showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["private_key = [REDACTED] next" at 1700000000000; "Used pass: aB3dE5fG7 ok and finished" at 1700000000000]
```

### Example 21 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: sk-ant-aB3dE5fG7hJ9kL2)\"\n4. worker \"worker-1\" reports on first with text \"(authorization: basic dXNlcjpwYXNz==\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: [REDACTED])" at 1700000000000; "(authorization: basic [REDACTED]" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: [REDACTED])" at 1700000000000; "(authorization: basic dXNlcjpwYXNz==" at 1700000000000]
```

### Example 22 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"Used authorization: basic dXNlcjpwYXNz==\"\n4. worker \"worker-1\" reports on first with text \"github_pat_aB3d\\nnext line\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used authorization: basic [REDACTED]" at 1700000000000; "[REDACTED]\nnext line" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used authorization: basic dXNlcjpwYXNz==" at 1700000000000; "[REDACTED]\nnext line" at 1700000000000]
```

### Example 23 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"log: https://bob@example.com:8080/x\\nnext line\"\n4. worker \"worker-1\" reports on first with text \"log: secret\\\": \\\"aB3dE5fG7\\nnext line\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: https://bob@example.com:8080/x\nnext line" at 1700000000000; "log: secret\": \"[REDACTED]\nnext line" at 1700000000000]
```

5 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: https://bob@example.com:8080/x\nnext line" at 1700000000000; "log: secret\": \"aB3dE5fG7\nnext line" at 1700000000000]
```

### Example 24 (unusual user)

What was done: "1. add task \"fix\" prompt \"Do it.\" (call it first)\n2. worker \"worker-1\" takes first\n3. worker \"worker-1\" reports on first with text \"xgithub_pat_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7\"\n4. worker \"worker-1\" reports on first with text \"log: DB_PASSWORD='aB3dE5fG7hJ9kL2m\"\n5. poll\n6. get first"

The real program showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["xgithub_pat_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7" at 1700000000000; "log: DB_PASSWORD='[REDACTED]" at 1700000000000]
```

2 builds showed:

```
1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. ok
5. empty
6. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["xgithub_pat_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7" at 1700000000000; "log: DB_PASSWORD='aB3dE5fG7hJ9kL2m" at 1700000000000]
```