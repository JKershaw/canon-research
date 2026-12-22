```js
export function createQueue({ now, leaseMs = 30 * 60_000 }) {
  const records = new Map(); // id -> { item, seenAt, keys }, oldest first
  let paused = false;

  const ok = (extra) => ({ ok: true, ...extra });
  const no = (reason) => ({ ok: false, reason });
  const isName = (value) => typeof value === 'string' && value.trim() !== '';

  // Expiry is applied on lookup, so no timers are needed.
  function find(id) {
    const record = records.get(id);
    if (record?.item.status === 'taken' && now() - record.seenAt >= leaseMs) {
      record.item.status = 'expired';
    }
    return record;
  }

  return {
    add({ task, prompt } = {}) {
      if (!isName(task)) return no('task required');
      if (!isName(prompt)) return no('prompt required');
      const id = String(records.size + 1);
      const item = { id, task, prompt, status: 'waiting', worker: null, messages: [] };
      records.set(id, { item, seenAt: null, keys: new Set() });
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      return [...records.values()]
        .filter(({ item }) => item.status === 'waiting')
        .map(({ item }) => structuredClone(item));
    },

    take(id, worker) {
      const record = find(id);
      if (!record) return no('unknown id');
      if (!isName(worker)) return no('worker required');
      const { item } = record;
      // A repeated take by the holder succeeds, so a lost reply is safe to retry.
      const retry = item.status === 'taken' && item.worker === worker;
      if (!retry) {
        if (item.status !== 'waiting') return no(item.status);
        if (paused) return no('paused');
        item.status = 'taken';
        item.worker = worker;
      }
      record.seenAt = now();
      return ok({ item: structuredClone(item) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = find(id);
      if (!record) return no('unknown id');
      const { item, keys } = record;
      if (item.worker !== worker) return no('not your item');
      if (typeof text !== 'string') return no('text required');
      if (![undefined, 'done', 'failed'].includes(outcome)) return no('bad outcome');
      if (key !== undefined && typeof key !== 'string') return no('bad key');
      // Checked before status, so retrying a final report still succeeds.
      if (keys.has(key)) return ok();
      // A late report from the holder revives an expired item.
      if (item.status !== 'taken' && item.status !== 'expired') return no(item.status);

      const at = now();
      item.messages.push({ text, at });
      item.status = outcome ?? 'taken';
      record.seenAt = at;
      if (key !== undefined) keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return no('unknown id');
      const { item } = record;
      if (item.status === 'done' || item.status === 'failed') return no(item.status);
      item.status = 'cancelled';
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
      return record ? structuredClone(record.item) : null;
    },
  };
}
```

I haven't run this code. These are the choices I made where the definition was open:

- **Expiry:** a taken item expires after 30 minutes without a report. You can change this with the optional `leaseMs`. Waiting items never expire.
- **No automatic requeue:** a silent agent may have left work half done, so the item isn't handed to someone else. Its original worker can still report late.
- **Pause:** it stops new work from being handed out. Agents already working can still report.
- **Retries:** a `key` is remembered per item, and a repeated key is ignored. Reports without a key are always recorded.
- **Cancel:** reports on a cancelled item are refused with `"cancelled"`, which tells the worker to stop. That report's text is not saved.
- **`task`:** it is only a label, so two workers can hold prompts for the same task at once.