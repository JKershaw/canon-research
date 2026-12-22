```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Reports have no size limit and come from workers we don't control, so every
// pattern here is written to avoid super-linear backtracking. Keep it that way:
// anchor the start of a match on a literal or a run boundary.
// ---------------------------------------------------------------------------

const KEY_MARKER = /-----(BEGIN|END) [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
const TRUNCATED_KEY_BODY =
  /(?:\s+|\\[rn]|(?:Proc-Type|DEK-Info|Version|Comment):[^\r\n\\]*|[A-Za-z0-9+/]{16,}={0,2}|[A-Za-z0-9+/]+={1,2})*/y;
const BASE64_LINE = /^[A-Za-z0-9+/]{4,}={0,2}$/;

/** For an END marker with no BEGIN (e.g. `tail` of a key file): where the body starts. */
function orphanBodyStart(text, markerStart, floor) {
  let start = markerStart;
  while (start > floor && text[start - 1] === '\n') {
    const lineStart = start >= 2 ? text.lastIndexOf('\n', start - 2) + 1 : 0;
    if (lineStart < floor || !BASE64_LINE.test(text.slice(lineStart, start).trim())) break;
    start = lineStart;
  }
  return start;
}

function redactPrivateKeys(text) {
  let out = '';
  let copied = 0;
  let open = -1;
  let openEnd = 0;

  const cut = (start, end) => {
    out += text.slice(copied, start) + REDACTED;
    copied = end;
  };
  // A BEGIN with no END: take only what still looks like key material.
  const cutTruncated = () => {
    TRUNCATED_KEY_BODY.lastIndex = openEnd;
    TRUNCATED_KEY_BODY.exec(text);
    let end = TRUNCATED_KEY_BODY.lastIndex;
    while (end > openEnd && /\s/.test(text[end - 1])) end -= 1;
    cut(open, end);
  };

  for (const match of text.matchAll(KEY_MARKER)) {
    const end = match.index + match[0].length;
    if (match[1] === 'BEGIN') {
      if (open >= 0) cutTruncated();
      open = match.index;
      openEnd = end;
    } else {
      cut(open >= 0 ? open : orphanBodyStart(text, match.index, copied), end);
      open = -1;
    }
  }
  if (open >= 0) cutTruncated();
  return out + text.slice(copied);
}

const AUTH_HEADER =
  /\b((?:proxy-)?authorization(?:\\?["'])?[ \t]*[:=][ \t]*(?:[a-z]?\\?["'])?(?:bearer|basic|token|apikey)[ \t]+)([^\s"'\\,;]+)/gi;
const BEARER = /\b(bearer[ \t]+)([A-Za-z0-9._~+/=-]{8,})/gi;
const URL_USERINFO = /:\/\/([^\s/?#"'<>]+)@/g;
const SLACK_WEBHOOK = /(hooks\.slack\.com\/services\/)[A-Za-z0-9/]{20,}/g;
const JWT = /(?:(?<![\w-])|(?<=\\[nrt]))eyJ[\w-]+\.[\w-]+\.[\w-]*(?:\.[\w-]+)*/g;

const KNOWN_TOKENS = new RegExp(
  // Not glued to a preceding word, though a literal "\n", "\r" or "\t" is fine.
  String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))(?:` +
    [
      /sk-[\w-]{16,}/, // OpenAI, Anthropic
      /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/, // Stripe
      /whsec_[A-Za-z0-9]{16,}/,
      /gh[pousr]_[A-Za-z0-9]{16,}/, // GitHub
      /github_pat_\w{20,}/,
      /glpat-[\w-]{16,}/, // GitLab
      /(?:xox[abposr]|xapp)-[A-Za-z0-9-]{10,}/, // Slack
      /(?:AKIA|ASIA)[A-Z0-9]{16}/, // AWS
      /AIza[\w-]{30,}/, // Google
      /ya29\.[\w-]{20,}/,
      /GOCSPX-[\w-]{20,}/,
      /npm_[A-Za-z0-9]{30,}/,
      /pypi-[\w-]{40,}/,
      /hf_[A-Za-z0-9]{30,}/, // Hugging Face
      /SG\.[\w-]{16,}\.[\w-]{16,}/, // SendGrid
    ].map((pattern) => pattern.source).join('|') +
    ')',
  'g',
);

// name, then a separator: `x=`, `x: `, `"x": `, `env["x"] = `, `x := `
const ASSIGNMENT = /(?<![\w.-])([\w.-]+)((?:\\?["'`])?\]?[ \t]*(:=|=>|={1,3}|:(?!:))[ \t]*)/g;
const SECRET_FLAG =
  /(?<![\w-])--(?:password|passwd|token|secret|api-?key|client-secret|access-token|auth-token)[ \t]+/gi;
const USER_PASSWORD_FLAG = /(?<![\w-])(?:-u|--user)[ \t]+["']?([^\s:"']+):/g;
const SECRET_NAME =
  /(?:password|passwd|pwd|passphrase|secret|secretkey|token|apikey|accesskey|accountkey|privatekey|authkey|signingkey|encryptionkey|credentials?|authorization)$/;

const QUOTED_VALUE =
  /\\"([^"\\\r\n]*)\\"|"([^"\\\r\n]*(?:\\.[^"\\\r\n]*)*)"|'([^'\\\r\n]*(?:\\.[^'\\\r\n]*)*)'|`([^`\\\r\n]*)`/y;
const BARE_VALUE = /[^\s"'`]+/y;
const NEXT_PAIR = /[&;,](?=[A-Za-z_][\w.-]*=)/; // query and connection strings
const MORE_WORDS = /[ \t]+[A-Za-z]/y;

const NOT_SECRETS =
  /^(?:null|nil|none|undefined|true|false|string|str|number|boolean|bearer|basic|token|apikey|required|optional|await|new|yield|\*+|x+|\.+)$/i;
// Closing brackets are optional because trailing punctuation gets trimmed.
const PLACEHOLDER = /^(?:\$\{?[A-Za-z_]\w*\}?|<[\w-]*>?|\{\{?[\w.]*\}{0,2}|%\w+%?)$/;
const CODE_REFERENCE =
  /^(?:(?:process\.env|os\.environ|import\.meta|req|this|self|config|env|ctx|options|args|params)[.[]|[A-Za-z_$][\w$.]*\()/;

const isHarmless = (value) =>
  value === '' ||
  value === REDACTED ||
  value === '[REDACTED' ||
  NOT_SECRETS.test(value) ||
  PLACEHOLDER.test(value);

/** Locates the value beginning at `at`, quoted or bare. */
function findValue(text, at) {
  QUOTED_VALUE.lastIndex = at;
  const quoted = QUOTED_VALUE.exec(text);
  if (quoted) {
    const width = quoted[1] !== undefined ? 2 : 1;
    return { start: at + width, end: QUOTED_VALUE.lastIndex - width, quoted: true };
  }

  // Skip over an opening quote that is never closed (truncated output).
  let start = at;
  if (text.startsWith('\\"', at)) start += 2;
  else if (text[at] === '"' || text[at] === "'" || text[at] === '`') start += 1;

  BARE_VALUE.lastIndex = start;
  const bare = BARE_VALUE.exec(text);
  if (!bare) return null;
  const next = bare[0].search(NEXT_PAIR);
  let end = start + (next < 0 ? bare[0].length : next);
  while (end > start && ',;.)]}>\\'.includes(text[end - 1])) end -= 1;
  return { start, end, quoted: false };
}

/** Redacts the value following each `opener` match that `isSecret` accepts. */
function redactValues(text, opener, isSecret, wantsValue = () => true) {
  let out = '';
  let copied = 0;
  let match;
  opener.lastIndex = 0;
  while ((match = opener.exec(text)) !== null) {
    if (!wantsValue(match)) continue;
    const found = findValue(text, opener.lastIndex);
    if (!found) continue;
    const value = text.slice(found.start, found.end);
    if (!isHarmless(value) && isSecret(value, found, match)) {
      out += text.slice(copied, found.start) + REDACTED;
      copied = found.end;
    }
    opener.lastIndex = Math.max(opener.lastIndex, found.end);
  }
  return out + text.slice(copied);
}

function hasSecretName([, name]) {
  return SECRET_NAME.test(name.toLowerCase().replace(/[_.-]/g, '')) || /(?:^|[_.-])pass$/i.test(name);
}

function isAssignedSecret(text) {
  return (value, found, [, name, between, separator]) => {
    if (found.quoted) return true;
    if (separator === '=>' || separator === '==' || separator === '===') return false;
    if (CODE_REFERENCE.test(value)) return false;
    if (/^(?:OLD)?PWD$/.test(name) && value.startsWith('/')) return false; // shell cwd
    // `this.token = token`, `{ apiKey: apiKey }`
    if (between !== '=' && value.toLowerCase() === name.split('.').pop().toLowerCase()) return false;
    // Prose such as "bad token: signature has expired".
    if (separator === ':' && /^[A-Za-z]+$/.test(value)) {
      MORE_WORDS.lastIndex = found.end;
      if (MORE_WORDS.test(text)) return false;
    }
    return true;
  };
}

function redact(input) {
  let text = redactPrivateKeys(input);

  text = text.replace(AUTH_HEADER, (all, lead, token) =>
    isHarmless(token) || /^[${<%]/.test(token) ? all : lead + REDACTED);

  text = text.replace(BEARER, (all, lead, token) =>
    // Leave prose like "bearer authentication" alone.
    /\d/.test(token) || /[a-z][A-Z]/.test(token) || token.length >= 24 ? lead + REDACTED : all);

  text = text.replace(URL_USERINFO, (all, userinfo) => {
    const colon = userinfo.indexOf(':');
    if (colon >= 0) {
      return isHarmless(userinfo.slice(colon + 1))
        ? all
        : `://${userinfo.slice(0, colon)}:${REDACTED}@`;
    }
    return userinfo.length >= 20 && /\d/.test(userinfo) ? `://${REDACTED}@` : all;
  });

  text = text
    .replace(SLACK_WEBHOOK, `$1${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(KNOWN_TOKENS, (token) =>
      token.startsWith('sk-') && !/\d/.test(token) ? token : REDACTED);

  text = redactValues(text, ASSIGNMENT, isAssignedSecret(text), hasSecretName);
  text = redactValues(text, SECRET_FLAG, (value) => !value.startsWith('-'));
  return redactValues(text, USER_PASSWORD_FLAG, (value, _found, [, user]) =>
    !(/^\d+$/.test(user) && /^\d+$/.test(value))); // `docker -u 1000:1000`
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

// Callers get copies, so nothing they do to a result can change the queue.
const view = ({ id, task, prompt, status, worker, messages }) => ({
  id, task, prompt, status, worker,
  messages: messages.map((message) => ({ ...message })),
});

export function createQueue({ now }) {
  const items = new Map();
  const waiting = new Set(); // in the order added
  const latestByTask = new Map();
  let paused = false;

  // Expiry is applied lazily, whenever an item is looked at.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt > EXPIRY_MS) {
      record.status = 'expired';
      waiting.delete(record);
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (isBlank(task)) return refuse('task is required');
      if (isBlank(prompt)) return refuse('prompt is required');

      const previous = latestByTask.get(task);
      if (previous) {
        const { status } = refresh(previous);
        if (status === 'waiting' || status === 'taken') {
          return refuse(`task already has a ${status} item`);
        }
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      };
      items.set(record.id, record);
      waiting.add(record);
      latestByTask.set(task, record);
      return ok({ id: record.id });
    },

    poll() {
      if (paused) return [];
      for (const record of waiting) refresh(record);
      return Array.from(waiting, view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is required');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return ok({ item: view(record) });
    },

    report(id, worker, input) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null) return refuse('item was not taken');
      if (worker !== record.worker) return refuse('item belongs to another worker');

      const { text, outcome, key } = input ?? {};
      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      // An empty key counts as no key, so it can't silently swallow later reports.
      if (key && record.keys.has(key)) return ok();

      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      const hasText = !isBlank(text);
      if (!hasText && outcome == null) return refuse('text or outcome is required');

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (outcome != null && record.status === 'taken') record.status = outcome;
      if (key) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      record.status = 'cancelled';
      waiting.delete(record);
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
      const record = find(id);
      return record ? view(record) : null;
    },
  };
}
```

I haven't run or tested this.

**Choices I made where the definition was open**
- `poll` returns waiting items, oldest first.
- While paused, `poll` returns `[]` and `take` is refused. Adding, reporting and cancelling still work, and the 24-hour expiry clock keeps running.
- Only the worker that took an item can report on it.
- A blank `task` is refused. Blank report text counts as no text.
- An item expires once it is more than 24 hours old, so taking it at exactly 24 hours still works.

**Before you rely on it**
- **A dead worker blocks its task for good.** The rules require this. To clear it by hand, call `report(id, get(id).worker, { outcome: 'failed' })`. Keep the id, because there is no way to list taken items.
- **Worker names are not authentication.** Anyone who can call `get` can read a name and report under it. If workers reach the queue over a network, the layer in front should set the name from their login.
- **Redaction is best-effort pattern matching.** It will miss a bare random string with no recognisable prefix or label, or a secret split across two reports. It may also sometimes redact harmless values, such as a pagination `next_token`.
- **Only report text is redacted.** Prompts are stored and handed to workers as written, so don't put secrets in them.