```js
import { randomUUID } from "node:crypto";

const MAX_WAIT_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

/* ------------------------------------------------------------------ *
 * Redaction
 *
 * Every rule is matched against the original text and yields spans.
 * Overlapping spans are merged before replacement, so one rule can never
 * hide a secret from another. A rule with a `secret` group redacts only
 * that group; otherwise the whole match is redacted.
 * ------------------------------------------------------------------ */

const REDACTED = "[REDACTED]";

const QUOTE = String.raw`["'\x60]`;
const SPACE = String.raw`[^\S\r\n]*`; // whitespace within one line

// Only the end of the name matters, so DB_PASSWORD and x-api-key both match.
const NAME = String.raw`(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)`;
// What may sit between a name and its separator: "name", ['name'], **name**
const NAME_CLOSE = String.raw`[\\"'\x60\]*]{0,6}`;
const SEPARATOR = String.raw`(?::=|=>|={1,3}(?![=>])|:(?![:=]))`;

const ASSIGNMENT_HEADS = [
  // password = ..., "password": ..., **Password:** ...
  String.raw`${NAME}${NAME_CLOSE}${SPACE}${SEPARATOR}(?:\*{1,2}(?=\s))?${SPACE}`,
  // password: string = ...
  String.raw`${NAME}${SPACE}:${SPACE}[a-z][\w.<>[\]]*(?: ?\| ?[\w.<>[\]]+)*[ \t]+=(?![=>])${SPACE}`,
];

// In code such as log("token:", x) the quote closes a string, not opens a value.
const NOT_A_CLOSING_QUOTE = String.raw`(?!\s*[,;:)\]}+&|?=.]+(?:\s|$))`;

// Where an unquoted value stops, besides whitespace.
const BARE_END = [
  String.raw`\\{1,4}${QUOTE}`,
  String.raw`${QUOTE}(?![a-z0-9])`,
  String.raw`[)\]}>](?![a-z0-9])`,
  String.raw`[.,;:]{1,3}["'\x60)\]}>]{0,3}(?!\S)`,
  String.raw`&&|&(?:amp;)?[\w.%[\]-]+=`,
  String.raw`[,;](?:\\{0,4}["'\x60{[]|[\w.-]+["'\x60]?[=:])`,
  String.raw`<\/`,
].join("|");

const ASSIGNMENT_VALUES = [
  // "value", 'value', """value""", b"value"; runs to end of line if unclosed
  String.raw`(?:[bruf@$]{1,2})?(?<quote>${QUOTE})(?:\k<quote>{2})?${NOT_A_CLOSING_QUOTE}` +
    String.raw`(?<secret>(?:\\(?:.|(?!.))|(?!\k<quote>)[^\\\r\n]){8,})`,
  // \"value\" inside an escaped string
  String.raw`\\{1,4}${QUOTE}${NOT_A_CLOSING_QUOTE}` +
    String.raw`(?<secret>(?:(?!\\{1,4}${QUOTE})[^\r\n]){8,})`,
  // value
  String.raw`(?!\[REDACTED\]|[[({<]?(?:[bruf@$]{1,2})?\\{0,4}${QUOTE})[[({<]?` +
    String.raw`(?<secret>(?:(?!${BARE_END})\S){8,})`,
];

const REDACTION_RULES = [
  // PEM private keys, to the end of the text if the END line is missing
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/dg,

  // JSON Web Tokens: signed or unsecured (3 parts) and encrypted (5 parts)
  /(?<![A-Za-z0-9])eyJ[\w-]+\.(?:[\w-]+\.[\w-]*(?:\.[\w-]+\.[\w-]+)?|\.[\w-]+\.[\w-]+\.[\w-]+)/dg,

  // AWS access key ids
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}/dg,

  // GitHub; ghp_ counts even when joined to the end of another word
  /ghp_(?:(?!ghp_)[A-Za-z0-9]){16,}/dg,
  /(?<![A-Za-z0-9])(?:gh[ousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})/dg,

  // GitLab
  /(?<![A-Za-z0-9])gl(?:pat|dt|rt|cbt|ptt|ft|soat|imt|agent|oas|ffct)-[\w-]{16,}(?:\.[0-9a-z]{2}\.[0-9a-z]{7,})?/dg,

  // npm
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{16,}/dg,

  // Slack
  /(?<![A-Za-z0-9])(?:xoxd-[\w%+\/=-]{10,}|(?:xoxe\.)?xox[a-z]-[A-Za-z0-9-]{10,}|(?:xapp|xwfp)-[A-Za-z0-9-]{10,})/dg,

  // Stripe
  /(?<![A-Za-z0-9])[sr]k_(?:[a-z]+_){0,3}[A-Za-z0-9]{16,}/dg,

  // Google API keys, OAuth access tokens and client secrets
  /(?<![A-Za-z0-9])(?:AIza[\w-]{30,}|AQ\.[\w-]{30,}|ya29\.[\w.-]{16,}|GOCSPX-[\w-]{16,})/dg,

  // OpenAI, Anthropic and similar. The lookahead spares plain kebab-case
  // names such as sk-loading-spinner-container.
  /(?<![A-Za-z0-9])sk-(?=(?:ant|proj|svcacct|admin|or)-|[\w-]*(?:[A-Z0-9]|[a-z]{16}))[\w-]{16,}/dg,

  // Bearer tokens; a full stop ending the sentence is not part of the token
  /bearer[\s:=]+["'`]?(?<secret>[\w.~+\/=|:%-]{15,}[\w~+\/=|%-])/dgi,

  // Basic authorization header values, but not the phrase "Basic auth"
  /authorization[\\"'`\]\s]{0,8}[:=,][\\"'`\s]{0,8}basic\s+(?!auth(?:entication|orization)?(?![\w+\/=-]))(?<secret>[\w+\/-]+={0,2})/dgi,

  // Passwords in URLs, up to the last @ before the host
  /:\/\/[^\s\/?#:"'`<>[\]]*:(?<secret>[^\s\/?#"'`<>]+)@/dg,
  // The same with an unescaped / ? or # in the password, skipping host:port
  /:\/\/[^\s\/?#:@"'`<>[\]]*:(?!\d+(?!\w)|[${])(?<secret>[^\s"'`<>]+?)@/dg,

  // name = value and name: value
  ...ASSIGNMENT_HEADS.flatMap((head) =>
    ASSIGNMENT_VALUES.map((value) => new RegExp(head + value, "dgi")),
  ),
];

function findSecrets(text) {
  const spans = [];
  for (const rule of REDACTION_RULES) {
    rule.lastIndex = 0;
    let match;
    while ((match = rule.exec(text)) !== null) {
      const secret = match.indices.groups?.secret;
      spans.push(secret ?? match.indices[0]);
      // Resume inside the secret: in "token: password: hunter22" the first
      // value is itself the name of the second.
      if (secret) rule.lastIndex = secret[0];
    }
  }
  return spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function redact(text) {
  const merged = [];
  for (const [start, end] of findSecrets(text)) {
    const last = merged[merged.length - 1];
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }

  let result = "";
  let position = 0;
  for (const [start, end] of merged) {
    result += text.slice(position, start) + REDACTED;
    position = end;
  }
  return result + text.slice(position);
}

/* ------------------------------------------------------------------ *
 * Queue
 * ------------------------------------------------------------------ */

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => value.trim() === "";

/** A copy for callers, so they cannot change the queue's own state. */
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

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record, kept indefinitely
  const waiting = new Set(); // waiting records, in the order they were added
  const latestByTask = new Map(); // task -> most recently added record
  let paused = false;

  function leaveWaiting(record, status) {
    record.status = status;
    waiting.delete(record);
  }

  /** Expiry is applied whenever a record is looked at; no timers needed. */
  function expireIfDue(record, time) {
    if (record.status === "waiting" && time - record.addedAt >= MAX_WAIT_MS) {
      leaveWaiting(record, "expired");
    }
  }

  function find(id) {
    const record = records.get(id);
    if (record) expireIfDue(record, now());
    return record;
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== "string") return refuse("task must be a string");
      if (typeof prompt !== "string") return refuse("prompt must be a string");
      if (isBlank(prompt)) return refuse("prompt is empty");

      const time = now();
      const previous = latestByTask.get(task);
      if (previous) {
        expireIfDue(previous, time);
        if (previous.status === "waiting" || previous.status === "taken") {
          return refuse(`task already has an item ${previous.status}`);
        }
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: time,
        acceptedKeys: new Set(),
      };
      records.set(record.id, record);
      waiting.add(record);
      latestByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      const time = now();
      for (const record of waiting) expireIfDue(record, time);
      return Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (typeof worker !== "string" || isBlank(worker)) {
        return refuse("worker name is required");
      }
      if (paused) return refuse("queue is paused");
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);

      leaveWaiting(record, "taken");
      record.worker = worker;
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, details) {
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.worker === null) return refuse("item has not been taken");
      if (record.worker !== worker) return refuse("item was taken by another worker");

      const { text, outcome, key } = details ?? {};
      const hasKey = key !== undefined && key !== null;
      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;

      if (hasKey && typeof key !== "string") return refuse("key must be a string");
      // A retry succeeds whatever else it carries, so check before the rest.
      if (hasKey && record.acceptedKeys.has(key)) return { ok: true };

      if (hasText && typeof text !== "string") return refuse("text must be a string");
      if (hasOutcome && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (!hasText && !hasOutcome) return refuse("report needs text or an outcome");

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (hasOutcome && record.status === "taken") record.status = outcome;
      if (hasKey) record.acceptedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      leaveWaiting(record, "cancelled");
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
      const record = find(id);
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this, so test it before relying on it, especially the redaction patterns.

Where the definition left things open, I chose the following:

- **Returned items are copies.** Changing one doesn't affect the queue.
- **Ids are random UUIDs.** A worker holding an id from before a restart can't hit a different item by accident.
- **Repeated keys are checked early.** The check comes after the worker check but before `text` and `outcome` are validated. A retry with a used key returns `{ ok: true }` even if the rest of it is malformed.
- **`null` counts as absent.** This applies to `text`, `outcome` and `key`. An empty string is a valid key, and any string is accepted as a task, including an empty one.
- **Unquoted values keep surrounding punctuation.** They stop at things like `&next=`, a closing bracket or a sentence-ending full stop. If it's unclear where the value ends, the code usually redacts more.
- **Assigned values must be on the same line as the name.** This keeps prose like "Here is the token:" from redacting the next paragraph.
- **Some plain `sk-` names are left alone.** All-lowercase hyphenated names such as `sk-loading-spinner-container` aren't treated as keys.