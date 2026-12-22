I haven't run this module.

```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// Setting names whose assigned value is a secret. Only the end of the name is
// matched, so any prefix (DB_PASSWORD, clientSecret, ...) is accepted.
const SETTING = String.raw`(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)`;

// name, optional closing quote, one "=" or ":", optional opening quote, value.
// The lookahead skips a "value" that is really the name of a nested setting:
//
//   secret:
//     password: hunter2hunter2
//
// Without it, "password:" would be consumed as the value of "secret" and the
// real password after it would be missed. (\x60 is a backtick.)
const ASSIGNMENT = new RegExp(
  String.raw`(${SETTING}["']?\s*[=:]\s*["'\x60]?)` +
    String.raw`(?![\w.-]*${SETTING}["']?\s*[=:][\s"'\x60])` +
    String.raw`[^\s"'\x60,;()]{8,}`,
  'gi',
);

// PEM, OpenSSH, PGP and SSH2 blocks; an unterminated one runs to the end.
const PRIVATE_KEY_BLOCK =
  /-{4,5} ?BEGIN [^\r\n-]*?PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [^\r\n-]*?PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g;

// PuTTY keys have no BEGIN/END lines; they finish with a MAC.
const PUTTY_KEY =
  /PuTTY-User-Key-File-\d+:[\s\S]*?(?:Private-(?:MAC|Hash): *[0-9a-fA-F]+|$)/g;

const BASIC_HEADER =
  /(authorization\\*["'`]?\s*:\s*(?:\\*["'`]\s*)?basic[ \t]+)[^\s"'`,;()<>\\]*[^\s"'`,;()<>\\.]/gi;

// At least 16 characters; a full stop ending the sentence is not included.
const BEARER = /(\bbearer[ \t]+)[\w.~+\/=|:%-]{15,}[\w~+\/=|%-]/gi;

// "://user:password@". The lookahead avoids reading the port in
// "http://localhost:3000","a@b.com" as the start of a password.
const URL_PASSWORD =
  /(:\/\/[^\s\/:@"'`<>]*:)(?!\d{1,5}\\?["'`])[^\s\/@]+(?=@)/g;

// The first branch covers tokens with a JSON Web Token embedded, including
// one cut off part-way through its payload.
const GITHUB_TOKEN =
  /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))(?:(?=\w*eyJ)[\w-]+\.(?:[\w-]+\.[\w-]*|eyJ[\w-]*)|\w+)/g;

// The last branch matches runs that are not tokens so the scan can step over
// them in one go; the replacer puts those back unchanged. Short headers count
// only when the payload also looks encoded, so `keyJson.data.id` survives.
const JSON_WEB_TOKEN =
  /(eyJ[\w-]*\.eyJ[\w-]*\.[\w-]*|eyJ[\w-]{12,}\.[\w-]*\.[\w-]*)|eyJ[\w-]*/g;

const PREFIXED_KEY = new RegExp(
  '(?<![A-Za-z0-9])(?:' +
    [
      // OpenAI, Anthropic and others
      String.raw`sk-[\w-]{16,}`,
      // Stripe secret and restricted keys
      String.raw`[sr]k_(?:org_)?(?:live|test)_\w{10,}`,
      // GitLab, with the dotted suffix used by newer tokens
      String.raw`glpat-[\w-]{10,}(?:(?:\.[0-9a-z]{2})?\.[0-9a-z]{9}(?![A-Za-z0-9]))?`,
      // Slack; xoxd- values are often percent-encoded
      String.raw`xoxd-[\w%+/=-]{10,}`,
      String.raw`xox[abceoprs]-[\w-]{10,}`,
      // npm
      String.raw`npm_[A-Za-z0-9]{20,}`,
      // Google
      String.raw`AIza[\w-]{30,}`,
      // AWS access key IDs
      String.raw`(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])`,
    ].join('|') +
    ')',
  'g',
);

// Order matters. Multi-word forms (key blocks, headers, URLs) go before
// assignments, which would otherwise consume only their first word. Bare
// tokens go last, so they never split a longer secret that contains them.
function redact(text) {
  return text
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(PUTTY_KEY, REDACTED)
    .replace(BASIC_HEADER, `$1${REDACTED}`)
    .replace(BEARER, `$1${REDACTED}`)
    .replace(URL_PASSWORD, `$1${REDACTED}`)
    .replace(ASSIGNMENT, `$1${REDACTED}`)
    .replace(GITHUB_TOKEN, REDACTED)
    .replace(JSON_WEB_TOKEN, (match, token) => (token ? REDACTED : match))
    .replace(PREFIXED_KEY, REDACTED);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const refuse = (reason) => ({ ok: false, reason });
const isAbsent = (value) => value === undefined || value === null;
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

// Callers get copies, so they cannot alter the queue's own records.
function snapshot(record) {
  return {
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map(({ text, at }) => ({ text, at })),
  };
}

export function createQueue({ now }) {
  const records = new Map(); // id -> record, kept for good
  const waiting = new Map(); // id -> record, oldest first
  const activeByTask = new Map(); // task -> its waiting or taken record
  let paused = false;

  // Ends an item that is waiting or taken, freeing its task name.
  function finish(record, status) {
    record.status = status;
    waiting.delete(record.id);
    activeByTask.delete(record.task);
  }

  // Expires overdue items and returns the time used. Every method that reads
  // or changes an item calls this first, so no timer is needed.
  function refresh() {
    const time = now();
    for (const record of waiting.values()) {
      if (time - record.addedAt >= EXPIRY_MS) finish(record, 'expired');
    }
    return time;
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return refuse('task must be a string');
    if (typeof prompt !== 'string') return refuse('prompt must be a string');
    if (isBlank(prompt)) return refuse('prompt is empty');

    const time = refresh();
    const active = activeByTask.get(task);
    if (active) return refuse(`task already has a ${active.status} item`);

    const record = {
      id: randomUUID(),
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: time,
      reportKeys: new Set(),
    };
    records.set(record.id, record);
    waiting.set(record.id, record);
    activeByTask.set(task, record);
    return { ok: true, id: record.id };
  }

  // Items available to take, oldest first. Nothing is available while paused.
  function poll() {
    refresh();
    return paused ? [] : Array.from(waiting.values(), snapshot);
  }

  function take(id, worker) {
    if (isBlank(worker)) return refuse('worker name is empty');

    refresh();
    const record = records.get(id);
    if (!record) return refuse('no such item');
    if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
    if (paused) return refuse('queue is paused');

    record.status = 'taken';
    record.worker = worker;
    waiting.delete(id);
    return { ok: true, item: snapshot(record) };
  }

  function report(id, worker, details) {
    const { text, outcome, key } = details ?? {};

    const time = refresh();
    const record = records.get(id);
    if (!record) return refuse('no such item');
    if (record.worker === null) return refuse('item has not been taken');
    if (record.worker !== worker) return refuse('item is held by another worker');

    // Checked before the contents, because a retry is accepted whatever it says.
    if (!isAbsent(key)) {
      if (typeof key !== 'string') return refuse('key must be a string');
      if (record.reportKeys.has(key)) return { ok: true };
    }

    const hasText = !isAbsent(text);
    const hasOutcome = !isAbsent(outcome);
    if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');
    if (hasText && typeof text !== 'string') return refuse('text must be a string');
    if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
      return refuse('outcome must be "done" or "failed"');
    }

    if (hasText) record.messages.push({ text: redact(text), at: time });
    if (hasOutcome && record.status === 'taken') finish(record, outcome);
    if (!isAbsent(key)) record.reportKeys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    refresh();
    const record = records.get(id);
    if (!record) return refuse('no such item');
    if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

    finish(record, 'cancelled');
    return { ok: true };
  }

  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    refresh();
    const record = records.get(id);
    return record ? snapshot(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

Where the definition left something open, I chose the following:

- **Pausing:** while paused, `poll()` returns an empty array and `take` is refused. Adding, reporting and cancelling still work, and the 24-hour expiry keeps running.
- **Polling:** `poll()` returns only waiting items, oldest first.
- **Copies:** returned items are copies, so changing one doesn't affect the queue.
- **Prompts:** only report text is redacted. Prompts, task names and worker names are stored as given.
- **Absent fields:** `null` counts as absent for `text`, `outcome` and `key`. An empty string is a real `key`, so a second report with `key: ""` is treated as a retry.
- **Nested settings:** when `secret:` is followed on the next line by `password: ...`, the inner value is redacted and the name `password` stays readable.
- **Cut-off GitHub tokens:** if the embedded JSON Web Token is cut off partway through its payload, the whole fragment is still redacted.
- **Short JSON Web Token lookalikes:** code such as `keyJson.data.id` is left alone, because the first part is too short to be a real token header.