This is the module. I couldn't run code here, so it is untested.

```js
const DAY_MS = 24 * 60 * 60 * 1000;
const MASK = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every detector reads the ORIGINAL text and returns spans to hide. Overlapping
// spans are merged afterwards, so no detector can spoil another's match.
// Reports have no size limit, so the detectors avoid quadratic backtracking.
// ---------------------------------------------------------------------------

// Keys recognised by prefix. None may directly follow a letter or digit.
const PREFIXED_KEYS = [
  // GitLab, including the dotted "routable" form
  /(?<![A-Za-z0-9])gl(?:pat|dt|rt|ptt|ft|soat|cbt|imt|agent|oas|ffct)-[\w-]{10,}(?:\.[0-9a-z]{2}\.[0-9a-z]{7,})?/g,
  // npm
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  // Slack
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9%-]{10,}/g,
  // OpenAI and Anthropic
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/g,
  // Stripe secret and restricted keys
  /(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g,
  // AWS access key IDs
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}/g,
  // Google API keys
  /(?<![A-Za-z0-9])AIza[\w-]{30,}/g,
];

function findPrefixedKeys(text, spans) {
  for (const pattern of PREFIXED_KEYS) {
    for (const m of text.matchAll(pattern)) spans.push([m.index, m.index + m[0].length]);
  }
}

function findGitHubTokens(text, spans) {
  const token = /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))\w+/g;
  const jwtTail = /[\w-]*(?:\.[\w-]+){0,2}/y;
  for (const m of text.matchAll(token)) {
    let end = m.index + m[0].length;
    if (m[0].includes('eyJ')) {
      // Newer form with an embedded JWT: take the rest of the JWT too.
      jwtTail.lastIndex = end;
      end += jwtTail.exec(text)[0].length;
    }
    spans.push([m.index, end]);
  }
}

// JSON Web Tokens are recognised anywhere, even glued to other text.
function findJwts(text, spans) {
  for (const run of text.matchAll(/[\w.-]+/g)) {
    if (!run[0].includes('eyJ')) continue;
    const parts = run[0].split('.');
    const starts = [];
    let offset = run.index;
    for (const part of parts) {
      starts.push(offset);
      offset += part.length + 1;
    }
    for (let i = 0; i + 2 < parts.length; i++) {
      const at = parts[i].indexOf('eyJ');
      if (at < 0 || parts[i].length - at < 4) continue;
      let last = -1;
      // Five parts is an encrypted token (JWE); three is a signed one.
      if (i + 4 < parts.length && !parts[i + 1].startsWith('eyJ') &&
          parts[i + 2] && parts[i + 3] && parts[i + 4]) {
        last = i + 4;
      } else if (parts[i + 1]) {
        last = i + 2;
      }
      if (last >= 0) spans.push([starts[i] + at, starts[last] + parts[last].length]);
    }
  }
}

function findPrivateKeys(text, spans) {
  const begin = /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
  const end = /-{4,5} ?END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
  let match;
  while ((match = begin.exec(text))) {
    end.lastIndex = begin.lastIndex;
    const stop = end.exec(text) ? end.lastIndex : text.length;
    spans.push([match.index, stop]);
    begin.lastIndex = stop;
  }
}

function findBearerTokens(text, spans) {
  const pattern = /(?<![A-Za-z0-9])bearer\s+([^\s"'`,;()<>{}\[\]\\]+)/dgi;
  for (const m of text.matchAll(pattern)) {
    const [start, rawEnd] = m.indices[1];
    let end = rawEnd;
    while (end > start && '.:!?'.includes(text[end - 1])) end--; // sentence punctuation
    if (end - start >= 16) spans.push([start, end]);
  }
}

function findBasicCredentials(text, spans) {
  // Allows quoted (and JSON-escaped) header names and values.
  const pattern =
    /authorization(?:\\?["'`])?\s*:\s*(?:\\?["'`]\s*)?basic[ \t]+([A-Za-z0-9+/=_-]+)/dgi;
  for (const m of text.matchAll(pattern)) spans.push(m.indices[1]);
}

function findUrlPasswords(text, spans) {
  const pattern = /:\/\/[^\s/?#@:"'`<>]*:([^\s/@"`<>]+)@/dg;
  for (const m of text.matchAll(pattern)) {
    if (/^\d*[?#]/.test(m[1])) continue; // a port followed by a query or fragment
    spans.push(m.indices[1]);
  }
}

function findAssignments(text, spans) {
  const name =
    /(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\?["'`])?\s*(?:=(?![=>])|:(?![:=]))\s*(?:\\?["'`])?/gi;
  const value = /[^\s"'`,;()]*/y;
  let valueEnd = 0;
  while (name.exec(text)) {
    const start = name.lastIndex;
    // A name inside an earlier value shares its end, so don't rescan.
    if (start >= valueEnd) {
      value.lastIndex = start;
      value.exec(text);
      valueEnd = value.lastIndex;
    }
    let end = valueEnd;
    // Leave the backslash of an escaped closing quote in place.
    if (text[end - 1] === '\\' && `"'\``.includes(text[end] || ' ')) end--;
    if (end - start >= 8) spans.push([start, end]);
  }
}

const DETECTORS = [
  findPrivateKeys,
  findGitHubTokens,
  findJwts,
  findPrefixedKeys,
  findBearerTokens,
  findBasicCredentials,
  findUrlPasswords,
  findAssignments,
];

function redact(text) {
  const spans = [];
  for (const detect of DETECTORS) detect(text, spans);
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);

  const out = [];
  let copied = 0;
  let current = null;
  const flush = () => {
    if (!current) return;
    out.push(text.slice(copied, current[0]), MASK);
    copied = current[1];
  };
  for (const [start, end] of spans) {
    if (current && start < current[1]) {
      current[1] = Math.max(current[1], end);
    } else {
      flush();
      current = [start, end];
    }
  }
  flush();
  out.push(text.slice(copied));
  return out.join('');
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const records = new Map();     // id -> record (never removed)
  const waiting = new Set();     // records still waiting, oldest first
  const activeByTask = new Map(); // task -> record that is waiting or taken
  let nextId = 1;
  let paused = false;

  function release(record, status) {
    record.status = status;
    waiting.delete(record);
    activeByTask.delete(record.task);
  }

  // Expiry is applied lazily, whenever a record is looked at.
  function refresh(record) {
    if (record?.status === 'waiting' && now() - record.addedAt >= DAY_MS) {
      release(record, 'expired');
    }
    return record;
  }

  const lookup = (id) => refresh(records.get(id));

  // Callers get copies, so they cannot alter what the queue holds.
  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id, task, prompt, status, worker,
    messages: messages.map((message) => ({ ...message })),
  });

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');
      refresh(activeByTask.get(task));
      if (activeByTask.has(task)) return refuse('task already queued');

      const record = {
        id: `item-${nextId++}`,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      };
      records.set(record.id, record);
      waiting.add(record);
      activeByTask.set(task, record);
      return ok({ id: record.id });
    },

    poll() {
      if (paused) return [];
      for (const record of waiting) refresh(record);
      return Array.from(waiting, view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker is empty');
      const record = lookup(id);
      if (!record) return refuse('not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return ok({ item: view(record) });
    },

    report(id, worker, input) {
      const record = lookup(id);
      if (!record) return refuse('not found');
      if (record.worker === null || record.worker !== worker) return refuse('not your item');

      const { text, outcome, key } = input ?? {};
      const hasKey = key !== undefined && key !== null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasKey && record.keys.has(key)) return ok(); // retry

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (!hasText && !hasOutcome) return refuse('empty report');

      // Redact before changing anything, so a failure leaves no partial report.
      const message = hasText ? { text: redact(text), at: now() } : null;
      if (message) record.messages.push(message);
      if (hasOutcome && record.status === 'taken') release(record, outcome);
      if (hasKey) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = lookup(id);
      if (!record) return refuse('not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      release(record, 'cancelled');
      return ok();
    },

    pause() {
      paused = true;
      return ok();
    },

    resume() {
      paused = false;
      return ok();
    },

    get(id) {
      const record = lookup(id);
      return record ? view(record) : null;
    },
  };
}
```

**Choices I made where the definition was open**
- **Pause:** `poll` returns nothing and `take` is refused. Adding, reporting and cancelling still work, and waiting items still age towards expiry.
- **Redaction scope:** only report text is redacted. Prompts are stored exactly as given, so don't put secrets in them.
- **Polling:** `poll` returns every waiting item, oldest first.
- **Stuck items:** as the rules require, an item whose worker disappears stays taken, and its task stays blocked. You can't cancel it, so since you'll use this daily, you may eventually want an explicit operator override.

**Limits of the redaction**
- It is pattern matching, so treat it as a safety net rather than a guarantee.
- It doesn't recognise PuTTY key files, or a bare AWS secret access key with no setting name.
- A URL password containing an unencoded `/` is missed.