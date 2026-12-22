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
