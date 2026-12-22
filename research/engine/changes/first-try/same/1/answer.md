```javascript
const DAY_MS = 24 * 60 * 60 * 1000;
const MARK = "[REDACTED]";

// Each entry is [pattern, replacement]. "$1" keeps the readable part
// (scheme, user name, setting name) and only the secret is replaced.
const REDACTIONS = [
  // Private key blocks, including ones cut off before their end marker.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    MARK,
  ],
  // JSON Web Tokens.
  [/\beyJ[\w-]{2,}\.[\w-]{2,}\.[\w-]*/g, MARK],
  // GitHub.
  [/\bgh[pousr]_[A-Za-z0-9]{36,}/g, MARK],
  [/\bgithub_pat_[A-Za-z0-9_]{22,}/g, MARK],
  // GitLab.
  [/\bgl(?:pat|dt|rt|ptt|cbt|soat)-[A-Za-z0-9_-]{20,}/g, MARK],
  // npm.
  [/\bnpm_[A-Za-z0-9]{36,}/g, MARK],
  // Slack.
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, MARK],
  [/\bxapp-[A-Za-z0-9-]{10,}/g, MARK],
  // Anthropic and OpenAI.
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/g, MARK],
  [/\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, MARK],
  // Stripe.
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g, MARK],
  [/\bwhsec_[A-Za-z0-9]{16,}/g, MARK],
  // AWS access key IDs.
  [/\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z0-9]{16}\b/g, MARK],
  // Google.
  [/\bAIza[0-9A-Za-z_-]{35}/g, MARK],
  [/\bya29\.[0-9A-Za-z_-]{20,}/g, MARK],
  // Authorization header values: keep the scheme, replace the credential.
  [
    /(\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic)\s+)[^\s"',;&]+/gi,
    "$1" + MARK,
  ],
  // Bare bearer tokens (length floor avoids replacing ordinary prose).
  [/(\bbearer\s+)[A-Za-z0-9._~+\/-]{8,}=*/gi, "$1" + MARK],
  // Passwords inside URLs.
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/gi, "$1" + MARK],
  // Values of 8+ characters assigned to names ending in a secret-like word.
  [
    /([\w.-]*(?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)["']?\s*[:=]\s*["']?)[^\s"',;&]{8,}/gi,
    "$1" + MARK,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record, in insertion order
  let seq = 0;
  let paused = false;

  // Expiry is applied lazily, on every call, so it works while paused.
  function sweep() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
      }
    }
  }

  function snapshot(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  return {
    add(args) {
      sweep();
      const { task, prompt } = args ?? {};
      if (typeof task !== "string" || task.trim() === "") {
        return { ok: false, reason: "task must be a non-empty string" };
      }
      if (typeof prompt !== "string" || prompt.trim() === "") {
        return { ok: false, reason: "prompt is empty" };
      }
      const key = task.trim();
      for (const rec of items.values()) {
        if (
          rec.task.trim() === key &&
          (rec.status === "waiting" || rec.status === "taken")
        ) {
          return { ok: false, reason: "task already queued" };
        }
      }
      const id = `q${++seq}`;
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      // Map order is insertion order and sort is stable, so ties keep add order.
      return [...items.values()]
        .filter((rec) => rec.status === "waiting")
        .sort((a, b) => a.addedAt - b.addedAt)
        .map(snapshot);
    },

    take(id, worker) {
      sweep();
      if (paused) return { ok: false, reason: "queue is paused" };
      if (typeof worker !== "string" || worker.trim() === "") {
        return { ok: false, reason: "worker name is empty" };
      }
      const rec = items.get(id);
      if (!rec) return { ok: false, reason: "no such item" };
      if (rec.status !== "waiting") {
        return { ok: false, reason: `item is ${rec.status}` };
      }
      rec.status = "taken";
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, report) {
      sweep();
      const { text, outcome, key } = report ?? {};
      const rec = items.get(id);
      if (!rec) return { ok: false, reason: "no such item" };
      if (typeof worker !== "string" || worker !== rec.worker) {
        return { ok: false, reason: "only the worker that took this item can report" };
      }
      if (key !== undefined && typeof key !== "string") {
        return { ok: false, reason: "key must be a string" };
      }
      // A repeated key is a no-op, whatever its contents.
      if (key !== undefined && rec.keys.has(key)) {
        return { ok: true };
      }
      const hasOutcome = outcome === "done" || outcome === "failed";
      if (outcome !== undefined && outcome !== null && !hasOutcome) {
        return { ok: false, reason: "outcome must be done or failed" };
      }
      if (text !== undefined && typeof text !== "string") {
        return { ok: false, reason: "text must be a string" };
      }
      const hasText = typeof text === "string";
      if (!hasText && !hasOutcome) {
        return { ok: false, reason: "report needs text or an outcome" };
      }

      if (hasText) {
        rec.messages.push({ text: redact(text), at: now() });
      }
      // Only the first outcome counts; later ones are ignored, not refused.
      if (hasOutcome && rec.status === "taken") {
        rec.status = outcome;
      }
      if (key !== undefined) {
        rec.keys.add(key);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = items.get(id);
      if (!rec) return { ok: false, reason: "no such item" };
      if (rec.status !== "waiting") {
        return { ok: false, reason: `item is ${rec.status}` };
      }
      rec.status = "cancelled";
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
      sweep();
      const rec = items.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```