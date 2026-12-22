Below are a description, a real program, and examples of where programs built from the description behaved differently from the real one. Change the description so that the next builders get these right.

Look for the few reasons behind the examples. Several examples often have the same one. For each reason, write one plain sentence that says what the real program does. State it in general, as the owner of the program would, and never mention the examples.

- If a line in the description is wrong, unclear or too narrow, replace it with a better one instead of adding another. Shorter is better.
- If the description already says it clearly and only one build got it wrong, that is the builder's mistake. Leave it out.
- Leave out anything only a programmer would notice.

Return one JSON object in a single fenced code block, and nothing else: `{"changes":[{"line":"...","replaces":"...","examples":[1,4]}]}`. Leave out `replaces` when the line is new. Do not start a line with "- ". Return an empty list if nothing should change.

# The description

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

# The real program (queue.mjs)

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

# The examples

## Example 1 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "glpat-aB3dE5fG7h"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["[REDACTED]" at 1700000000000]

Different answer, from 3 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["glpat-aB3dE5fG7h" at 1700000000000]

## Example 2 (unusual user)

Done: 1. add task "" prompt "  padded prompt  " (call it first)
2. add with {"task":"fix"}
3. worker "Worker-1" takes first
4. cancel first
5. poll
6. get first

The real program showed: 1. ok
2. refused
3. ok first: task "", prompt "  padded prompt  ", taken, worker "Worker-1", messages []
4. refused
5. empty
6. first: task "", prompt "  padded prompt  ", taken, worker "Worker-1", messages []

Different answer, from 2 builds: saw: 1. refused
2. refused
3. refused
4. refused
5. empty
6. null

## Example 3 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "glpat-aB3dE5fG7hJ)"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["[REDACTED])" at 1700000000000]

Different answer, from 3 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["glpat-aB3dE5fG7hJ)" at 1700000000000]

## Example 4 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "Basic dXNlcjpwYXNz=="
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Basic dXNlcjpwYXNz==" at 1700000000000]

Different answer, from 3 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Basic [REDACTED]" at 1700000000000]

## Example 5 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "Used AKIAQ7RT2XK9LM4PZ8WB3"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used AKIAQ7RT2XK9LM4PZ8WB3" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used [REDACTED]3" at 1700000000000]

## Example 6 (unusual user)

Done: 1. add task "  " prompt "x" (call it first)
2. add task "constructor" prompt "<b>bold</b> & more" (call it second)
3. cancel second
4. cancel second
5. poll
6. get first
7. get second

The real program showed: 1. ok
2. ok
3. ok
4. refused
5. first: task "  ", prompt "x", waiting, worker null, messages []
6. first: task "  ", prompt "x", waiting, worker null, messages []
7. second: task "constructor", prompt "<b>bold</b> & more", cancelled, worker null, messages []

Different answer, from 2 builds: saw: 1. refused
2. ok
3. ok
4. refused
5. empty
6. null
7. second: task "constructor", prompt "<b>bold</b> & more", cancelled, worker null, messages []

## Example 7 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "npm_aB3dE5fG7hJ9kL2mN4p)"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["npm_aB3dE5fG7hJ9kL2mN4p)" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["[REDACTED])" at 1700000000000]

## Example 8 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "log: glpat-aB3dE5fG7h\nnext line"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: [REDACTED]\nnext line" at 1700000000000]

Different answer, from 3 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: glpat-aB3dE5fG7h\nnext line" at 1700000000000]

## Example 9 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "hello", outcome null, key null
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["hello" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. refused
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []

## Example 10 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "log: gho_a eyJaB3dE5f.aB3dE5fG7hJ9."
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: [REDACTED] eyJaB3dE5f.aB3dE5fG7hJ9." at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: gho_a [REDACTED]." at 1700000000000]

Different answer, from 2 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: gho_a [REDACTED]" at 1700000000000]

## Example 11 (unusual user)

Done: 1. add task "  " prompt "line one\nline two" (call it first)
2. add task "fix " prompt "<b>bold</b> & more" (call it second)
3. get first
4. get first
5. resume
6. poll
7. get first
8. get second

The real program showed: 1. ok
2. ok
3. first: task "  ", prompt "line one\nline two", waiting, worker null, messages []
4. first: task "  ", prompt "line one\nline two", waiting, worker null, messages []
5. ok
6. first: task "  ", prompt "line one\nline two", waiting, worker null, messages [] | second: task "fix ", prompt "<b>bold</b> & more", waiting, worker null, messages []
7. first: task "  ", prompt "line one\nline two", waiting, worker null, messages []
8. second: task "fix ", prompt "<b>bold</b> & more", waiting, worker null, messages []

Different answer, from 2 builds: saw: 1. refused
2. ok
3. null
4. null
5. ok
6. second: task "fix ", prompt "<b>bold</b> & more", waiting, worker null, messages []
7. null
8. second: task "fix ", prompt "<b>bold</b> & more", waiting, worker null, messages []

## Example 12 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "Used npm_aB3dE5fG7hJ9kL2mN4pQ"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used [REDACTED]" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used npm_aB3dE5fG7hJ9kL2mN4pQ" at 1700000000000]

## Example 13 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "(npm_aB3dE5fG7hJ9kL2mN4p and finished"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(npm_aB3dE5fG7hJ9kL2mN4p and finished" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["([REDACTED] and finished" at 1700000000000]

## Example 14 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "Basic dXNlcjpwYXNz==) AKIAQ7RT2XK9LM4PZ8WB"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Basic dXNlcjpwYXNz==) [REDACTED]" at 1700000000000]

Different answer, from 3 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Basic [REDACTED]) [REDACTED]" at 1700000000000]

## Example 15 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "npm_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1v"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["[REDACTED]" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["npm_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1v" at 1700000000000]

## Example 16 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "log: eyJaB3dE5f.aB3dE5fG7hJ9. and finished"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: eyJaB3dE5f.aB3dE5fG7hJ9. and finished" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: [REDACTED]. and finished" at 1700000000000]

Different answer, from 2 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["log: [REDACTED] and finished" at 1700000000000]

## Example 17 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "(bearer aB3dE5fG7hJ9kL2mN== (glpat-aB3dE5fG7hJ"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(bearer [REDACTED] ([REDACTED]" at 1700000000000]

Different answer, from 3 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(bearer [REDACTED] (glpat-aB3dE5fG7hJ" at 1700000000000]

## Example 18 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "(AIzaaB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7bD"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["([REDACTED]" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["([REDACTED]7bD" at 1700000000000]

## Example 19 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "Used xghu_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used xghu_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zC7" at 1700000000000]

Different answer, from 2 builds: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used x[REDACTED]" at 1700000000000]

## Example 20 (unusual user)

Done: 1. add task "fix" prompt "Use Used glpat-aB3dE5fG7hJ9kL2mN4)" (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "Used glpat-aB3dE5fG7hJ"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Use Used glpat-aB3dE5fG7hJ9kL2mN4)", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Use Used glpat-aB3dE5fG7hJ9kL2mN4)", taken, worker "worker-1", messages ["Used [REDACTED]" at 1700000000000]

Different answer, from 3 builds: saw: 1. ok
2. ok first: task "fix", prompt "Use Used glpat-aB3dE5fG7hJ9kL2mN4)", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Use Used glpat-aB3dE5fG7hJ9kL2mN4)", taken, worker "worker-1", messages ["Used glpat-aB3dE5fG7hJ" at 1700000000000]

## Example 21 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "AIzaaB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3 and finished"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["[REDACTED] and finished" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["AIzaaB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3 and finished" at 1700000000000]

## Example 22 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "(npm_aB3dE5fG7hJ9kL2mN4p Used npm_aB3dE5fG7hJ9kL2mN4p"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["(npm_aB3dE5fG7hJ9kL2mN4p Used npm_aB3dE5fG7hJ9kL2mN4p" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["([REDACTED] Used [REDACTED]" at 1700000000000]

## Example 23 (unusual user)

Done: 1. add task "  " prompt "line one\nline two" (call it first)
2. worker "worker-1" takes first
3. worker "worker-2" takes first
4. add with {"task":true,"prompt":"Do it."}
5. cancel id ""
6. poll
7. get first

The real program showed: 1. ok
2. ok first: task "  ", prompt "line one\nline two", taken, worker "worker-1", messages []
3. refused
4. refused
5. refused
6. empty
7. first: task "  ", prompt "line one\nline two", taken, worker "worker-1", messages []

Different answer, from 2 builds: saw: 1. refused
2. refused
3. refused
4. refused
5. refused
6. empty
7. null

## Example 24 (unusual user)

Done: 1. add task "fix" prompt "Do it." (call it first)
2. worker "worker-1" takes first
3. worker "worker-1" reports on first with text "Used npm_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1v\nnext line"
4. poll
5. get first

The real program showed: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used [REDACTED]\nnext line" at 1700000000000]

Different answer, from 1 build: saw: 1. ok
2. ok first: task "fix", prompt "Do it.", taken, worker "worker-1", messages []
3. ok
4. empty
5. first: task "fix", prompt "Do it.", taken, worker "worker-1", messages ["Used npm_aB3dE5fG7hJ9kL2mN4pQ6rS8tU1v\nnext line" at 1700000000000]
