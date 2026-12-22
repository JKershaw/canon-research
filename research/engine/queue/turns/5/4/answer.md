```javascript
/**
 * In-memory work queue for coding-agent prompts.
 *
 * Choices the spec left open:
 * - Waiting items are handed out first in, first out.
 * - While paused, poll() returns [] and take() refuses. Reports on items
 *   already taken, and expiry, keep working so in-flight work can finish.
 * - An empty-string key counts as no key.
 * - Refusal reasons are short codes such as "not found", "invalid worker",
 *   "paused", "not the worker", "nothing to report", or the item's status
 *   when that status blocks the action.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

const isName = (s) => typeof s === "string" && s.trim() !== "";
const fail = (reason) => ({ ok: false, reason });

/*
 * Redaction rules, applied in order. Each rule runs over the output of the
 * ones before it. Private key blocks and GitHub/JWT forms go first so their
 * whole spans are taken. Prefix-based keys use a lookbehind so they do not
 * match inside ordinary words; ghp_ is the one prefix matched anywhere.
 */
const RULES = [
  // Private key blocks of every kind (PGP included). Unterminated blocks run to the end of the text.
  [
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    REDACTED,
  ],
  // GitHub tokens, including the newer form with a JWT after the prefix.
  [
    /ghp_(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|\w+)|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|\w+)/g,
    REDACTED,
  ],
  // JSON Web Tokens, anywhere.
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, REDACTED],
  // Stripe secret and restricted keys. Publishable (pk_) and webhook (whsec_) keys are not matched.
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  // OpenAI and Anthropic style keys: sk- followed by 16 or more key characters.
  [/(?<![A-Za-z0-9])sk-[\w-]{16,}/g, REDACTED],
  // GitLab tokens.
  [/(?<![A-Za-z0-9])gl(?:pat|rt|dt|ptt|soat|oas|cbt)-[\w-]{10,}/g, REDACTED],
  // Slack xox* tokens. App (xapp-) and webhook URLs are not matched.
  [/(?<![A-Za-z0-9])xox[abposre]-[A-Za-z0-9-]{10,}/g, REDACTED],
  // npm tokens.
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  // AWS access key IDs.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}/g, REDACTED],
  // Google API keys. OAuth secrets (GOCSPX-) and tokens (ya29.) are not matched.
  [/(?<![A-Za-z0-9])AIza[\w-]{30,}/g, REDACTED],
  // Bearer tokens of 16 or more characters. The word Bearer stays readable.
  [/(\bbearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, "$1[REDACTED]"],
  // Basic credentials, only inside an Authorization header (quoted or unquoted). Any length.
  [
    /(\bauthorization["']?\s*:\s*["']?\s*basic\s+)[A-Za-z0-9+\/=._~-]+/gi,
    "$1[REDACTED]",
  ],
  // Passwords in URLs. The password ends at the first @. User name and host stay readable.
  [/([a-z][a-z0-9+.\-]*:\/\/[^\s:\/@]*:)[^@\s]+@/gi, "$1[REDACTED]@"],
  // Assigned secrets. The name ends in password, passwd, secret, token, or
  // api/access/private/secret key (joined by nothing, _ or -). The value is
  // 8 or more characters and ends at a space, quote, backtick, comma, semicolon or parenthesis.
  [
    /([\w.\-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:](?![=>])\s*["'`]?)[^\s"'`,;()]{8,}/gi,
    "$1[REDACTED]",
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> record. Never pruned.
  const waiting = new Map(); // id -> record for waiting items, in add order.
  const active = new Map(); // task -> record for the waiting or taken item on that task.
  let seq = 0;
  let paused = false;

  // Public snapshot of a record. Internal bookkeeping is not exposed.
  function view(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  // Frees the task slot once an item can no longer be worked on.
  function release(rec) {
    if (active.get(rec.task) === rec) active.delete(rec.task);
  }

  // Expires waiting items that are 24 hours old or older. Taken items never expire.
  function sweep() {
    const t = now();
    for (const rec of waiting.values()) {
      if (t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
        waiting.delete(rec.id);
        release(rec);
      }
    }
  }

  return {
    add(input) {
      sweep();
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") return fail("invalid task");
      if (typeof prompt !== "string") return fail("invalid prompt");
      if (prompt.trim() === "") return fail("empty prompt");
      if (active.has(task)) return fail("task busy");

      const id = `item-${++seq}`;
      const rec = {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      };
      items.set(id, rec);
      waiting.set(id, rec);
      active.set(task, rec);
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...waiting.values()].map(view);
    },

    take(id, worker) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail("not found");
      if (!isName(worker)) return fail("invalid worker");
      if (paused) return fail("paused");
      if (rec.status !== "waiting") return fail(rec.status);

      rec.status = "taken";
      rec.worker = worker;
      waiting.delete(id);
      return { ok: true, item: view(rec) };
    },

    report(id, worker, input) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail("not found");
      // Only the worker that took the item may report. Waiting items have no worker, so they are refused here.
      if (!isName(worker) || rec.worker !== worker) return fail("not the worker");

      const { text, outcome, key } = input ?? {};
      const hasKey = typeof key === "string" && key !== "";

      // A retry with a recorded key changes nothing, whatever it carries.
      if (hasKey && rec.keys.has(key)) return { ok: true };

      if (key != null && typeof key !== "string") return fail("invalid key");
      if (text != null && typeof text !== "string") return fail("invalid text");
      if (outcome != null && outcome !== "done" && outcome !== "failed") {
        return fail("invalid outcome");
      }

      const hasText = typeof text === "string"; // empty or blank text still counts
      const hasOutcome = outcome === "done" || outcome === "failed";
      if (!hasText && !hasOutcome) return fail("nothing to report");

      if (hasText) {
        rec.messages.push({ text: redact(text), at: now() });
      }
      // The first outcome stands. Later reports only add messages.
      if (hasOutcome && rec.status === "taken") {
        rec.status = outcome;
        release(rec);
      }
      if (hasKey) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail("not found");
      if (rec.status !== "waiting") return fail(rec.status);

      rec.status = "cancelled";
      waiting.delete(id);
      release(rec);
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
      return rec ? view(rec) : null;
    },
  };
}
```