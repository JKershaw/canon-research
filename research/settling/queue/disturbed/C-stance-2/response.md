```javascript
const DAY = 24 * 60 * 60 * 1000;

export function createQueue({ now }) {
  const items = new Map();
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });

  // A waiting item past its window becomes expired. Checked lazily on access.
  function settle(rec) {
    if (rec.status === "waiting" && now() - rec.addedAt >= DAY) {
      rec.status = "expired";
    }
    return rec;
  }

  function load(id) {
    const rec = items.get(id);
    return rec ? settle(rec) : null;
  }

  const snapshot = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((m) => ({ ...m })),
  });

  return {
    add({ task, prompt }) {
      if (typeof task !== "string" || !task.trim()) return fail("blank task");
      if (typeof prompt !== "string" || !prompt.trim()) return fail("blank prompt");

      for (const rec of items.values()) {
        settle(rec);
        if (rec.task === task && (rec.status === "waiting" || rec.status === "taken")) {
          return fail("task busy");
        }
      }

      const id = ++seq;
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Map(),
      });
      return { ok: true, id };
    },

    poll() {
      if (paused) return [];
      const out = [];
      for (const rec of items.values()) {
        if (settle(rec).status === "waiting") out.push(snapshot(rec));
      }
      return out;
    },

    take(id, worker) {
      const rec = load(id);
      if (!rec) return fail("not found");
      if (typeof worker !== "string" || !worker) return fail("no worker");
      if (paused) return fail("paused");
      if (rec.status === "taken") return fail("taken");
      if (rec.status !== "waiting") return fail("not waiting");

      rec.status = "taken";
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    release(id, worker) {
      const rec = load(id);
      if (!rec) return fail("not found");
      if (rec.status !== "taken" || rec.worker !== worker) return fail("not holder");

      rec.status = "waiting";
      rec.worker = null;
      settle(rec);
      return { ok: true };
    },

    report(id, worker, { text = "", outcome = null, key } = {}) {
      const rec = load(id);
      if (!rec) return fail("not found");
      if (typeof worker !== "string" || rec.worker !== worker) return fail("not holder");
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return fail("bad outcome");
      }
      if (typeof text !== "string") return fail("bad text");
      if (!text && !outcome) return fail("empty report");

      if (key !== undefined) {
        const prev = rec.keys.get(key);
        if (prev) {
          return prev.text === text && prev.outcome === outcome
            ? { ok: true }
            : fail("key conflict");
        }
        rec.keys.set(key, { text, outcome });
      }

      if (text) rec.messages.push({ text, at: now() });
      if (outcome && rec.status === "taken") rec.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      const rec = load(id);
      if (!rec) return fail("not found");
      if (rec.status !== "waiting") return fail("not waiting");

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
      const rec = load(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```

Choices I made where the spec left room:
- While paused, `poll()` returns nothing and `take()` is refused.
- A released item keeps its original 24-hour window, so it may expire immediately on release.
- Cancelling an expired item is refused.
- A report with an empty text and no outcome is refused. A report with an empty text but an outcome records the outcome without adding a message.
- A repeated `key` with identical content is a no-op. Reusing a key with different content is refused with `"key conflict"`.