```js
const TTL = 24 * 60 * 60 * 1000;
const no = (reason) => ({ ok: false, reason });
const filled = (v) => typeof v === "string" && v.trim() !== "";

export function createQueue({ now }) {
  const items = new Map();
  let nextId = 1;
  let paused = false;

  // Expiry is applied lazily, whenever an item is looked at.
  const find = (id) => {
    const it = items.get(id);
    if (it && it.status === "waiting" && now() - it.addedAt >= TTL) it.status = "expired";
    return it;
  };

  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id, task, prompt, status, worker,
    messages: messages.map((m) => ({ ...m })),
  });

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== "string") return no("bad task");
      if (!filled(prompt)) return no("blank prompt");
      for (const id of items.keys()) {
        const it = find(id);
        if (it.task === task && (it.status === "waiting" || it.status === "taken")) {
          return no("task already queued");
        }
      }
      const id = String(nextId++);
      items.set(id, {
        id, task, prompt, status: "waiting", worker: null, messages: [],
        addedAt: now(), keys: new Map(),
      });
      return { ok: true, id };
    },

    // Items a worker could take right now.
    poll() {
      if (paused) return [];
      return [...items.keys()].map(find).filter((it) => it.status === "waiting").map(view);
    },

    take(id, worker) {
      if (!filled(worker)) return no("bad worker");
      const it = find(id);
      if (!it) return no("not found");
      if (it.status !== "waiting") return no(it.status);
      if (paused) return no("paused");
      it.status = "taken";
      it.worker = worker;
      return { ok: true, item: view(it) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const it = find(id);
      if (!it) return no("not found");
      if (!["taken", "done", "failed"].includes(it.status)) return no(it.status);
      if (it.worker !== worker) return no("not your item");
      if (text != null && typeof text !== "string") return no("bad text");
      if (outcome != null && outcome !== "done" && outcome !== "failed") return no("bad outcome");
      if (key != null && typeof key !== "string") return no("bad key");
      const hasText = filled(text);
      if (!hasText && outcome == null) return no("nothing to report");

      if (key != null) {
        const content = JSON.stringify([text ?? null, outcome ?? null]);
        if (it.keys.has(key)) {
          return it.keys.get(key) === content ? { ok: true } : no("key reused");
        }
        it.keys.set(key, content);
      }
      if (hasText) it.messages.push({ text, at: now() });
      if (outcome != null && it.status === "taken") it.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      const it = find(id);
      if (!it) return no("not found");
      if (it.status !== "waiting") return no(it.status);
      it.status = "cancelled";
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
      const it = find(id);
      return it ? view(it) : null;
    },
  };
}
```

The module is above; I have not run it, since this environment has no way to execute code.

Where the definition left things open, I chose:

- **Reports without text:** a report with an outcome but no text is accepted and records no message. A report with neither is refused as `"nothing to report"`.
- **Key reused:** the same key with the same content on the same item is a retry, so it returns ok and does nothing. The same key with different content is refused as `"key reused"`, so a message is never silently dropped.
- **Cancelling an expired item:** refused with reason `"expired"`. Only waiting items can be cancelled.
- **Pause:** while paused, `poll()` returns nothing and `take` is refused as `"paused"`. Adding, reporting and cancelling still work, and the 24-hour clock keeps running.
- **Refusal reasons:** when an item is in the wrong state, the reason is its current status, such as `"taken"` or `"cancelled"`.
- **Reporting:** only the worker who took the item can report on it; anyone else gets `"not your item"`.
- **Ids:** these are counter strings (`"1"`, `"2"`, …).
- **Returned items:** these are copies, so callers cannot alter the queue's state through them.