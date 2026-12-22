```js
const DAY = 24 * 60 * 60 * 1000;
const MARK = '[REDACTED]';

// Tokens recognisable by their shape alone.
const TOKENS = new RegExp('(?<![A-Za-z0-9])(?:' + [
  'eyJ[\\w-]+\\.[\\w-]*\\.[\\w-]*(?:\\.[\\w-]+){0,2}',            // JWT / JWE
  'gh[pousr]_[A-Za-z0-9]{20,}',                                    // GitHub
  'github_pat_\\w{20,}',
  'gl(?:pat|dt|ptt|rt|cbt|soat|ft|imt|agent|oas)-[\\w-]{20,}(?:\\.[0-9a-z]{2}\\.[0-9a-z]{9})?',
  'npm_[A-Za-z0-9]{30,}',
  '(?:xox[abeoprs]|xapp)[-.][A-Za-z0-9.-]{10,}',                   // Slack
  'sk-(?:(?:proj|svcacct|admin|ant)-[\\w-]{20,}|[A-Za-z0-9]{20,})', // OpenAI, Anthropic
  '(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}',                      // Stripe
  'whsec_[A-Za-z0-9]{24,}',
  '(?:AKIA|ASIA)[A-Z0-9]{16}',                                     // AWS
  'AIza[\\w-]{35}',                                                // Google
  'ya29\\.[\\w-]{20,}',
  'GOCSPX-[\\w-]{20,}',
  '1//0[\\w-]{30,}',
].join('|') + ')', 'g');

const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
const AUTH = /(authorization\\?["']?[ \t]*[:=][ \t]*\\?["']?)?\b(bearer|basic)([ \t]+)([\w.~+/-]*[\w~+/-]=*)/gi;
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/?#:"'<>]*:)[^\s/?#"'<>]+(?=@)/gi;
// Groups: name and separator, opening quote, quoted value, unquoted value.
const ASSIGNMENT = /((?:password|passwd|secret|token|(?:api|access|private|secret)[ _-]?key)(?:\\?["'`])?\]?[ \t]*(?:=>|:=|={1,3}|:)[ \t]*)(?:(\\?["'`])((?:(?!\2)(?:\\.|[^\\\n]))+)|((?:(?![&;,][\w.-]+=)[^\s"'`<>])+))/gi;

function redact(text) {
  return text
    .replace(PRIVATE_KEY, MARK)
    .replace(TOKENS, MARK)
    .replace(AUTH, (match, header, scheme, space, value) => {
      // Outside a header, "basic" and "bearer" are also ordinary English words.
      const secret = header || (scheme.toLowerCase() === 'basic'
        ? Buffer.from(value, 'base64').toString().includes(':')
        : value.length >= 8 && /[\d+/=_~.]|[a-z][A-Z]/.test(value));
      return secret ? `${header ?? ''}${scheme}${space}${MARK}` : match;
    })
    .replace(URL_PASSWORD, `$1${MARK}`)
    .replace(ASSIGNMENT, (match, name, quote = '', quoted, bare) => {
      // Trailing punctuation on a bare value belongs to the sentence or code around it.
      const value = quoted ?? bare.replace(/[.,;:)\]}]+$/, '');
      if (value.length < 8 || value.startsWith(MARK)) return match;
      return name + quote + MARK + (bare?.slice(value.length) ?? '');
    });
}

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const blank = (s) => typeof s !== 'string' || !s.trim();

export function createQueue({ now }) {
  const items = new Map(); // insertion order is age order
  let paused = false;
  let lastId = 0;

  // Expiry is applied lazily, whenever an item is looked at.
  function fresh(item) {
    if (item?.status === 'waiting' && now() - item.addedAt >= DAY) item.status = 'expired';
    return item;
  }
  const find = (id) => fresh(items.get(id));
  const all = () => [...items.values()].map(fresh);
  const view = ({ id, task, prompt, status, worker, messages }) =>
    ({ id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) });

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (blank(prompt)) return refuse('empty prompt');
      if (all().some((i) => i.task === task && ['waiting', 'taken'].includes(i.status))) {
        return refuse('task already queued');
      }
      const id = String(++lastId);
      items.set(id, {
        id, task, prompt, status: 'waiting', worker: null,
        messages: [], keys: new Set(), addedAt: now(),
      });
      return ok({ id });
    },

    poll() {
      return paused ? [] : all().filter((i) => i.status === 'waiting').map(view);
    },

    take(id, worker) {
      if (paused) return refuse('paused');
      if (blank(worker)) return refuse('empty worker');
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.status !== 'waiting') return refuse('not waiting');
      item.status = 'taken';
      item.worker = worker;
      return ok({ item: view(item) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.worker === null || item.worker !== worker) return refuse('not your item');
      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');
      if (item.keys.has(key)) return ok();
      if (text !== undefined && typeof text !== 'string') return refuse('text must be a string');
      if (![undefined, 'done', 'failed'].includes(outcome)) return refuse('unknown outcome');
      if (text === undefined && outcome === undefined) return refuse('empty report');

      if (text !== undefined) item.messages.push({ text: redact(text), at: now() });
      if (outcome && item.status === 'taken') item.status = outcome;
      if (key !== undefined) item.keys.add(key);
      return ok();
    },

    cancel(id) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.status !== 'waiting') return refuse('not waiting');
      item.status = 'cancelled';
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
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
```

I haven't run this code, as I have no way to execute it here.

Choices I made where the definition was open:

- **Expiry:** an item expires at exactly 24 hours.
- **Bearer and basic:** after `Authorization`, any value is redacted. Elsewhere it must look like a credential, so phrases such as "basic understanding" survive.
- **Assignments:** these err towards redacting, so code like `token = getToken()` is redacted too.
- **Limits:** pattern-based redaction can't catch everything. A bare AWS secret key with no setting name, or `--password x` with a space, will get through.