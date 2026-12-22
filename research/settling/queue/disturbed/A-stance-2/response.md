```js
const DAY = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

export function createQueue({ now }) {
  const items = new Map();
  let paused = false;
  let lastId = 0;

  // Every read goes through here, so an overdue item is never seen as waiting.
  function refresh(item) {
    if (item?.status === "waiting" && now() - item.addedAt >= DAY) {
      item.status = "expired";
    }
    return item;
  }

  const find = (id) => refresh(items.get(id));
  const all = () => [...items.values()].map(refresh);

  // Callers get copies, so they cannot alter the queue's record.
  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  return {
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse("task is blank");
      if (isBlank(prompt)) return refuse("prompt is blank");
      const busy = all().some(
        (item) =>
          item.task === task &&
          (item.status === "waiting" || item.status === "taken"),
      );
      if (busy) return refuse("task already has an open item");

      const id = String(++lastId);
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        reports: new Map(), // worker and key -> content, to recognise retries
      });
      return { ok: true, id };
    },

    // Items that can be taken right now, oldest first.
    poll() {
      if (paused) return [];
      return all().filter((item) => item.status === "waiting").map(view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse("worker is blank");
      const item = find(id);
      if (!item) return refuse("no such item");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);
      if (paused) return refuse("queue is paused");
      item.status = "taken";
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const item = find(id);
      if (!item) return refuse("no such item");
      if (item.worker === null || item.worker !== worker) {
        return refuse("item is not held by this worker");
      }
      if (text != null && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (outcome != null && outcome !== "done" && outcome !== "failed") {
        return refuse("outcome must be done or failed");
      }
      if (key != null && typeof key !== "string") {
        return refuse("key must be a string");
      }
      const hasText = !isBlank(text);
      if (!hasText && outcome == null) return refuse("report is empty");

      if (key != null) {
        const slot = JSON.stringify([worker, key]);
        const content = JSON.stringify([hasText ? text : null, outcome ?? null]);
        const earlier = item.reports.get(slot);
        if (earlier === content) return { ok: true };
        if (earlier !== undefined) {
          return refuse("key already used with different content");
        }
        item.reports.set(slot, content);
      }

      if (hasText) item.messages.push({ text, at: now() });
      if (outcome != null && item.status === "taken") item.status = outcome;
      return { ok: true };
    },

    release(id, worker) {
      const item = find(id);
      if (!item) return refuse("no such item");
      if (item.status !== "taken") return refuse(`item is ${item.status}`);
      if (item.worker !== worker) {
        return refuse("item is not held by this worker");
      }
      item.status = "waiting";
      item.worker = null;
      return { ok: true };
    },

    cancel(id) {
      const item = find(id);
      if (!item) return refuse("no such item");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);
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

I haven't run this. These are the choices I made where the definition was open:

- **Reports without text:** accepted if they carry an outcome, but no empty message is stored. A report with neither text nor an outcome is refused. Whitespace-only text counts as no text.
- **Reused key:** the same key with the same content is treated as a retry, so it returns `ok` and records nothing new. With different content it is refused, so a new message is never silently lost. Keys are separate for each item and worker.
- **Cancelling an expired item:** refused with `"item is expired"`, so the record keeps showing what happened. Finished and already cancelled items are refused the same way.
- **Pause:** `poll()` returns nothing and `take` is refused. Adding, reporting, releasing and cancelling still work, and the expiry clock keeps running.
- **Second outcome:** the report returns `ok` and its text is kept, but the status does not change.
- **Blank names:** a blank `task` or `worker` is refused, as a blank prompt is.

**Late releases:** expiry always counts from when the item was added, as the rule says. An item handed back after 24 hours therefore expires immediately, and its task needs a fresh `add`.

**Memory:** nothing is ever deleted, so memory use grows with the number of items added.