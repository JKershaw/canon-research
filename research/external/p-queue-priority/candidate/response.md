```js
// queue.mjs
// Priority-ordered queue of opaque run entries.
// Higher priority is released first, FIFO within equal priority.

export default class Queue {
  #entries = [];

  constructor() {}

  get size() {
    return this.#entries.length;
  }

  enqueue(run, options) {
    const opts = options ?? {};
    const priority = Object.hasOwn(opts, 'priority') ? opts.priority : 0;
    const id = Object.hasOwn(opts, 'id') ? opts.id : undefined;
    this.#insert({ run, priority, id });
    return undefined;
  }

  dequeue() {
    if (this.#entries.length === 0) return undefined;
    return this.#entries.shift().run;
  }

  setPriority(id, priority) {
    const index = this.#entries.findIndex((entry) => entry.id === id);
    if (index === -1) {
      throw new ReferenceError(
        `No promise function with the id "${String(id)}" exists in the queue.`
      );
    }
    const [entry] = this.#entries.splice(index, 1);
    this.#insert({ run: entry.run, priority, id: entry.id });
    return undefined;
  }

  filter(options) {
    const opts = options ?? {};
    if (!Object.hasOwn(opts, 'priority')) return [];
    const wanted = opts.priority;
    const result = [];
    for (const entry of this.#entries) {
      if (entry.priority === wanted) result.push(entry.run);
    }
    return result;
  }

  // Insert at the first index whose entry has strictly lower priority,
  // or at the end if none. Entries are sorted by descending priority,
  // so a binary search finds that index.
  #insert(entry) {
    const entries = this.#entries;
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid].priority < entry.priority) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    entries.splice(lo, 0, entry);
  }
}
```

**Assumptions**

- I treat a key as "present" in `options` only when it is an own property (`Object.hasOwn`). This follows from `options` being a plain object. An explicit `id: undefined` is the same as having no id.
- Entries without an id are stored with `id === undefined`. Valid ids are always strings, so `setPriority` can never match an entry that has no id.
- I treat a missing `options` argument on `filter` the same as an absent `priority` key, so it returns `[]`.
- Insertion uses a binary search. This works because entries always stay sorted by descending priority. `dequeue` uses `Array.prototype.shift`, which is O(n) but simple and correct.
- Entries live in a private class field, so each instance is fully isolated and outside code can't change the internal state.