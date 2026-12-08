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
