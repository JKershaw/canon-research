```javascript
const TTL_MS = 24 * 60 * 60 * 1000;

const fail = (reason) => ({ ok: false, reason });
const isText = (v) => typeof v === "string" && v.trim() !== "";

export function createQueue({ now = Date.now } = {}) {
  const items = new Map();
  let seq = 0;
  let paused = false;

  // Expiry is applied lazily, so no timers are needed.
  function refresh(item) {
    if (item.status === "waiting" && now() - item.addedAt >= TTL_MS) {
      item.status = "expired";
    }
    return item;
  }

  function find(id) {
    const item = items.get(id);
    return item ? refresh(item) : undefined;
  }

  function view(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ ...m })),
    };
  }

  return {
    add({ task, prompt } = {}) {
      if (!isText(task)) return fail("bad-task");
      if (!isText(prompt)) return fail("blank-prompt");

      for (const item of items.values()) {
        if (item.task !== task) continue;
        refresh(item);
        if (item.status === "waiting" || item.status === "taken") {
          return fail("task-busy");
        }
      }

      const id = ++seq;
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        addedAt: now(),
        messages: [],
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      if (paused) return [];
      return [...items.values()]
        .filter((item) => refresh(item).status === "waiting")
        .map(view);
    },

    take(id, worker) {
      const item = find(id);
      if (!item) return fail("not-found");
      if (!isText(worker)) return fail("bad-worker");
      if (paused) return fail("paused");
      if (item.status === "taken") return fail("already-taken");
      if (item.status !== "waiting") return fail(item.status);

      item.status = "taken";
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, { text = "", outcome, key } = {}) {
      const item = find(id);
      if (!item) return fail("not-found");
      if (!item.worker) return fail("not-taken");
      if (item.worker !== worker) return fail("not-holder");
      if (typeof text !== "string") return fail("bad-text");
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return fail("bad-outcome");
      }
      if (key !== undefined && typeof key !== "string") return fail("bad-key");

      // A repeated key is a retry: accept it without recording it twice.
      if (key !== undefined) {
        if (item.keys.has(key)) return { ok: true };
        item.keys.add(key);
      }

      item.messages.push({ text, at: now() });

      // Only the first outcome counts; later ones are recorded as messages only.
      if (outcome && item.status === "taken") {
        item.status = outcome;
      }
      return { ok: true };
    },

    cancel(id) {
      const item = find(id);
      if (!item) return fail("not-found");
      if (item.status !== "waiting") return fail(item.status);

      item.status = "cancelled";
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
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
```