```javascript
// Work queue: prompts held for coding agents until a worker takes them,
// with a record of what each worker reported. In memory and synchronous.

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN = new Set(['waiting', 'taken']);

// Credential shapes, applied in order. Each replacement keeps the surrounding
// text and swaps only the secret for [REDACTED].
const SECRETS = [
  // PEM private key blocks; a block with no END line is cut at end of text
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[REDACTED]'],
  // Bearer headers
  [/\bBearer\s+[\w\-.~+\/]+=*/gi, '[REDACTED]'],
  // Passwords in URLs: scheme://user:password@host
  [/(\b[a-z][a-z0-9+]*:\/\/[^\s:\/@]*:)[^\s@\/]+(?=@)/gi, '$1[REDACTED]'],
  // Passwords, tokens and keys in assignments: password=..., "api_key": "..."
  [/((?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[\w-]*["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, '$1[REDACTED]'],
  // Well-known key and token formats
  [/\bsk-[\w-]{16,}/g, '[REDACTED]'],
  [/\bgh[pousr]_\w{20,}/g, '[REDACTED]'],
  [/\bgithub_pat_\w{20,}/g, '[REDACTED]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED]'],
  [/\bAIza[\w-]{35}/g, '[REDACTED]'],
  [/\bxox[abposr]-[\w-]{10,}/g, '[REDACTED]'],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, '[REDACTED]'],
];

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> record, including private addedAt and keys
  let seq = 0;
  let paused = false;

  const refuse = reason => ({ ok: false, reason });
  const isText = s => typeof s === 'string' && s.trim() !== '';
  const redact = text => SECRETS.reduce((t, [re, rep]) => t.replace(re, rep), text);
  const find = id => items.get(String(id)) ?? null;

  // Waiting items past their 24 hours expire here, so every method sees current statuses.
  function sweep() {
    const t = now();
    for (const r of items.values()) {
      if (r.status === 'waiting' && t - r.addedAt > DAY_MS) r.status = 'expired';
    }
  }

  // Public snapshot: copies, so callers cannot change queue state.
  const view = r => ({
    id: r.id,
    task: r.task,
    prompt: r.prompt,
    status: r.status,
    worker: r.worker,
    messages: r.messages.map(m => ({ ...m })),
  });

  return {
    add({ task, prompt } = {}) {
      sweep();
      if (!isText(prompt)) return refuse('empty-prompt');
      if (!isText(task)) return refuse('empty-task');
      for (const r of items.values()) {
        if (r.task === task && OPEN.has(r.status)) return refuse('task-busy');
      }
      const id = String(++seq);
      items.set(id, {
        id, task, prompt, status: 'waiting', worker: null,
        messages: [], addedAt: now(), keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...items.values()].filter(r => r.status === 'waiting').map(view);
    },

    take(id, worker) {
      sweep();
      if (!isText(worker)) return refuse('empty-worker');
      const r = find(id);
      if (!r) return refuse('not-found');
      if (paused) return refuse('paused');
      if (r.status !== 'waiting') return refuse('not-waiting');
      r.status = 'taken';
      r.worker = worker;
      return { ok: true, item: view(r) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      sweep();
      if (!isText(worker)) return refuse('empty-worker');
      const r = find(id);
      if (!r) return refuse('not-found');
      if (r.worker !== worker) return refuse('not-holder');

      const hasText = isText(text);
      const hasOutcome = outcome != null;
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') return refuse('bad-outcome');
      if (!hasText && !hasOutcome) return refuse('empty-report');

      // A repeated key is a retry: nothing changes, whatever it contains.
      if (typeof key === 'string') {
        if (r.keys.has(key)) return { ok: true };
        r.keys.add(key);
      }
      if (hasText) r.messages.push({ text: redact(text), at: now() });
      // The first outcome stands; later reports only add messages.
      if (hasOutcome && r.status === 'taken') r.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const r = find(id);
      if (!r) return refuse('not-found');
      if (r.status !== 'waiting') return refuse('not-waiting');
      r.status = 'cancelled';
      return { ok: true };
    },

    // Pausing stops handing out work; adds and reports still go through.
    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep();
      const r = find(id);
      return r ? view(r) : null;
    },
  };
}
```