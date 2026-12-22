const DAY = 24 * 60 * 60 * 1000;

export function createQueue({ now }) {
  const items = new Map(); // id -> item, plus private addedAt and keys
  const active = new Map(); // task -> its one waiting or taken item
  let seq = 0;
  let paused = false;

  const ok = { ok: true };
  const no = (reason) => ({ ok: false, reason });
  const blank = (s) => typeof s !== 'string' || s.trim() === '';

  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id, task, prompt, status, worker,
    messages: messages.map((m) => ({ ...m })),
  });

  const close = (it, status) => {
    it.status = status;
    active.delete(it.task);
  };

  // Every read goes through here, so expiry is applied lazily.
  const find = (id) => {
    const it = items.get(id);
    if (it && it.status === 'waiting' && now() - it.addedAt >= DAY) close(it, 'expired');
    return it;
  };

  return {
    add({ task, prompt } = {}) {
      if (blank(task)) return no('blank task');
      if (blank(prompt)) return no('blank prompt');
      if (active.has(task)) find(active.get(task).id);
      if (active.has(task)) return no('task already queued');
      const it = {
        id: String(++seq), task, prompt, status: 'waiting', worker: null,
        messages: [], addedAt: now(), keys: new Map(),
      };
      items.set(it.id, it);
      active.set(task, it);
      return { ok: true, id: it.id };
    },

    poll() {
      if (paused) return [];
      return [...items.keys()].map(find).filter((it) => it.status === 'waiting').map(view);
    },

    take(id, worker) {
      if (blank(worker)) return no('worker required');
      if (paused) return no('paused');
      const it = find(id);
      if (!it) return no('not found');
      if (it.status !== 'waiting') return no(it.status);
      it.status = 'taken';
      it.worker = worker;
      return { ok: true, item: view(it) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const it = find(id);
      if (!it) return no('not found');
      if (it.worker !== worker) return no('not your item');
      outcome ??= undefined;
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') return no('bad outcome');
      const said = !blank(text);
      if (!said && !outcome) return no('nothing to report');
      if (key !== undefined) {
        const content = JSON.stringify([said ? text : null, outcome ?? null]);
        if (it.keys.has(key)) return it.keys.get(key) === content ? ok : no('key reused');
        it.keys.set(key, content);
      }
      if (said) it.messages.push({ text, at: now() });
      if (outcome && it.status === 'taken') close(it, outcome);
      return ok;
    },

    release(id, worker) {
      const it = find(id);
      if (!it) return no('not found');
      if (it.status !== 'taken') return no(it.status);
      if (it.worker !== worker) return no('not your item');
      it.status = 'waiting';
      it.worker = null;
      return ok;
    },

    cancel(id) {
      const it = find(id);
      if (!it) return no('not found');
      if (it.status !== 'waiting') return no(it.status);
      close(it, 'cancelled');
      return ok;
    },

    pause() {
      paused = true;
      return ok;
    },

    resume() {
      paused = false;
      return ok;
    },

    get(id) {
      const it = find(id);
      return it ? view(it) : null;
    },
  };
}
