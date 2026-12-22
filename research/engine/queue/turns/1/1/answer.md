```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and records what each worker reports back. In memory, synchronous.

const WAITING_TTL_MS = 24 * 60 * 60 * 1000; // unclaimed items expire after 24h
const LEASE_MS = 30 * 60 * 1000;            // a taken item expires if its worker goes silent for 30min
const OUTCOMES = new Set(["done", "failed"]);

const isStr = (v) => typeof v === "string";
const nonEmpty = (v) => isStr(v) && v.trim().length > 0;
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  // id -> internal record. Records never leave this closure; callers get snapshots.
  const items = new Map();
  let nextId = 1;
  let paused = false;

  function snapshot(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  // Move stale items to "expired". Run at the start of every method so
  // time-based state is always current without timers.
  function sweep() {
    const t = now();
    for (const r of items.values()) {
      if (r.status === "waiting" && t - r.touchedAt > WAITING_TTL_MS) {
        r.status = "expired";
        r.touchedAt = t;
      } else if (r.status === "taken" && t - r.touchedAt > LEASE_MS) {
        r.status = "expired";
        r.touchedAt = t;
      }
    }
  }

  return {
    add(args) {
      sweep();
      const { task, prompt } = args ?? {};
      if (!nonEmpty(task) || !nonEmpty(prompt)) return refuse("invalid_input");

      const id = nextId++;
      const t = now();
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        keys: new Set(),
        createdAt: t,
        touchedAt: t,
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      const waiting = [];
      for (const r of items.values()) {
        if (r.status === "waiting") waiting.push(snapshot(r));
      }
      return waiting;
    },

    take(id, worker) {
      sweep();
      const r = items.get(id);
      if (!r) return refuse("not_found");
      if (!nonEmpty(worker)) return refuse("invalid_worker");
      if (paused) return refuse("paused");
      if (r.status !== "waiting") return refuse("not_waiting");

      r.status = "taken";
      r.worker = worker;
      r.touchedAt = now();
      return { ok: true, item: snapshot(r) };
    },

    report(id, worker, opts) {
      sweep();
      const r = items.get(id);
      if (!r) return refuse("not_found");

      const { text, outcome, key } = opts ?? {};
      if (!isStr(text)) return refuse("invalid_text");
      if (outcome != null && !OUTCOMES.has(outcome)) return refuse("invalid_outcome");
      if (key != null && !isStr(key)) return refuse("invalid_key");
      if (r.worker === null || worker !== r.worker) return refuse("not_owner");

      // Same worker resending a keyed report (e.g. after a retry): succeed without duplicating.
      if (key != null && r.keys.has(key)) return { ok: true };

      if (r.status !== "taken") return refuse("not_taken");

      const t = now();
      r.messages.push({ text, at: t });
      if (key != null) r.keys.add(key);
      r.touchedAt = t;
      if (outcome != null) r.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const r = items.get(id);
      if (!r) return refuse("not_found");
      if (r.status !== "waiting" && r.status !== "taken") return refuse("not_active");

      r.status = "cancelled";
      r.touchedAt = now();
      return { ok: true };
    },

    pause() {
      sweep();
      paused = true;
      return { ok: true };
    },

    resume() {
      sweep();
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep();
      const r = items.get(id);
      return r ? snapshot(r) : null;
    },
  };
}
```