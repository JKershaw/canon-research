import { randomUUID } from "node:crypto";

const LIFETIME_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);
// Whitespace, control and invisible format characters only.
const BLANK = /^[\s\p{Cc}\p{Cf}]*$/u;

const isFilled = (value) => typeof value === "string" && !BLANK.test(value);
const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now } = {}) {
  if (typeof now !== "function") throw new TypeError("now must be a function");

  const items = new Map(); // id -> record, in the order added
  const openByTask = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  // A broken clock is a programming error. Letting NaN through would
  // silently stop anything from ever expiring.
  function clock() {
    const time = now();
    if (!Number.isFinite(time)) throw new TypeError("now() must return a finite number");
    return time;
  }

  // Expiry is applied when an item is next looked at, and is then permanent,
  // even if the clock later moves backwards.
  function refresh(record) {
    if (record.status === "waiting" && clock() - record.addedAt >= LIFETIME_MS) {
      record.status = "expired";
      openByTask.delete(record.task);
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record && refresh(record);
  }

  // Callers only ever get copies, so editing a result cannot change the queue.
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
      if (!isFilled(task)) return refuse("blank task");
      if (!isFilled(prompt)) return refuse("blank prompt");

      // Stray spaces must not let one task be queued twice.
      const name = task.trim();
      const openId = openByTask.get(name);
      if (openId !== undefined) {
        const { status } = find(openId);
        if (status === "waiting" || status === "taken") return refuse("task already queued");
      }

      const record = {
        id: randomUUID(),
        task: name,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: clock(),
        reports: new Map(), // key -> content first sent with it
      };
      items.set(record.id, record);
      openByTask.set(name, record.id);
      return ok({ id: record.id });
    },

    poll() {
      if (paused) return [];
      return [...items.values()]
        .map(refresh)
        .filter((record) => record.status === "waiting")
        .map(view);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("blank worker");
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      if (paused) return refuse("queue paused");

      record.status = "taken";
      record.worker = worker;
      return ok({ item: view(record) });
    },

    report(id, worker, details) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.worker === null || record.worker !== worker) return refuse("not your item");

      const text = details?.text ?? undefined;
      const outcome = details?.outcome ?? undefined;
      const key = details?.key ?? undefined;

      if (text !== undefined && typeof text !== "string") return refuse("bad text");
      if (outcome !== undefined && !OUTCOMES.has(outcome)) return refuse("bad outcome");
      if (key !== undefined && !isFilled(key)) return refuse("bad key");

      const message = isFilled(text) ? text : undefined;
      if (message === undefined && outcome === undefined) return refuse("empty report");

      if (key !== undefined) {
        const first = record.reports.get(key);
        if (first) {
          const isRetry = first.message === message && first.outcome === outcome;
          return isRetry ? ok() : refuse("key already used");
        }
      }

      const finished = record.status !== "taken";
      // With no message to keep, a conflicting outcome would be a silent no-op.
      if (finished && message === undefined && outcome !== record.status) {
        return refuse("already finished");
      }

      if (message !== undefined) record.messages.push({ text: message, at: clock() });
      if (!finished && outcome !== undefined) {
        record.status = outcome;
        openByTask.delete(record.task);
      }
      if (key !== undefined) record.reports.set(key, { message, outcome });
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status === "cancelled") return ok();
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);

      record.status = "cancelled";
      openByTask.delete(record.task);
      return ok();
    },

    pause() {
      paused = true;
      return ok();
    },

    resume() {
      paused = false;
      return ok();
    },

    get(id) {
      const record = find(id);
      return record ? view(record) : null;
    },
  };
}
