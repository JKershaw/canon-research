```js
const DAY = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

export function createQueue({ now }) {
  const items = new Map(); // id -> record, in the order added
  let paused = false;

  // All reads go through here, so expiry needs no timer.
  function refresh(item) {
    if (item?.status === "waiting" && now() - item.addedAt >= DAY) {
      item.status = "expired";
    }
    return item;
  }

  const find = (id) => refresh(items.get(id));
  const all = () => [...items.values()].map(refresh);

  // Callers get copies, so they cannot edit the record.
  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  return {
    add({ task, prompt }) {
      if (isBlank(task)) return refuse("task is blank");
      if (isBlank(prompt)) return refuse("prompt is blank");
      const busy = all().some(
        (item) =>
          item.task === task &&
          (item.status === "waiting" || item.status === "taken"),
      );
      if (busy) return refuse("task already has an open item");

      const id = crypto.randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        reports: new Map(), // key -> content, to recognise retries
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
      if (item.worker === null) return refuse(`item is ${item.status}`);
      if (item.worker !== worker) return refuse("item belongs to another worker");
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return refuse("unknown outcome");
      }
      if (isBlank(text) && !outcome) return refuse("report is empty");

      if (key !== undefined) {
        const content = JSON.stringify([text, outcome]);
        const earlier = item.reports.get(key);
        if (earlier === content) return { ok: true };
        if (earlier !== undefined) {
          return refuse("key already used with different content");
        }
        item.reports.set(key, content);
      }

      if (!isBlank(text)) item.messages.push({ text, at: now() });
      if (outcome && item.status === "taken") item.status = outcome;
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

- **Reports without text:** accepted if they carry an outcome, with no message added. With neither text nor outcome, they are refused.
- **Reused key:** the same content counts as a retry and returns `ok` without recording it twice. Different content is refused, so the worker knows it wasn't saved. Keys are scoped to one item.
- **Cancelling an expired item:** refused, so the record still shows that it expired.
- **Pause:** `poll()` returns nothing and `take()` is refused, which also stops workers who polled before the pause. Adding, reporting and cancelling still work, and the 24-hour clock keeps running.
- **Later outcomes:** a second outcome on a finished item returns `ok` but is ignored, and any text with it is kept.
- **Blank names:** a blank `task` or `worker` is refused, since neither would identify anything.

Finished items are never removed, so memory grows for as long as the process runs. If it will be long-lived, you'll want a rule for how long to keep records.