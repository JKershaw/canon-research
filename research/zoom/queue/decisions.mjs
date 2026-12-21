// The declared decisions. Each has the sentence that would state it, a probe that observes what a build
// chose, and the intended answer. `matters: false` marks a choice we are content to leave to the builder.
// Frozen before any build. Intent follows Harbour's public dispatch queue where that has a clear rule.
const H = 3600e3, DAY = 24 * H;
export function world(createQueue) {
  let t = 1_700_000_000_000; const q = createQueue({ now: () => t });
  const add = (task = 'T1', prompt = 'do it') => q.add({ task, prompt }).id;
  return { q, add, tick: (ms) => { t += ms; }, at: () => t, taken: (task = 'T1', w = 'ann') => { const id = add(task); q.take(id, w); return id; } };
}
const yn = (b) => (b ? 'yes' : 'no'), ids = (a) => a.map((x) => x.id), offered = (q, id) => yn(ids(q.poll()).includes(id));
export const decisions = [
  { id: 'order', say: 'Offer the oldest waiting item first.', want: 'oldest', probe: ({ q, add, tick }) => { const a = add('A'); tick(5); const b = add('B'); return ids(q.poll())[0] === a ? 'oldest' : ids(q.poll())[0] === b ? 'newest' : 'none'; } },
  { id: 'poll-all', say: 'Polling lists every waiting item.', want: '3', probe: ({ q, add }) => { add('A'); add('B'); add('C'); return String(q.poll().length); } },
  { id: 'poll-pure', say: 'Polling does not claim anything.', want: 'yes', probe: ({ q, add }) => { const a = add(); q.poll(); return offered(q, a); } },
  { id: 'poll-waiting-only', say: 'A taken item is no longer offered.', want: 'no', probe: ({ q, taken }) => offered(q, taken()) },
  { id: 'one-taker', say: 'Only one worker can take an item.', want: 'refused', probe: ({ q, taken }) => (q.take(taken(), 'bob').ok ? 'allowed' : 'refused') },
  { id: 'retake', say: 'Taking an item again is refused, even for the worker that holds it.', want: 'refused', probe: ({ q, taken }) => (q.take(taken(), 'ann').ok ? 'allowed' : 'refused') },
  { id: 'expiry-exists', say: 'A waiting item expires 24 hours after it was added and is no longer offered.', want: 'no', probe: ({ q, add, tick }) => { const a = add(); tick(25 * H); return offered(q, a); } },
  { id: 'expiry-not-early', say: 'A waiting item stays on offer for 24 hours.', want: 'yes', probe: ({ q, add, tick }) => { const a = add(); tick(23 * H); return offered(q, a); } },
  { id: 'expired-kept', say: 'An expired item can still be read, with the status `expired`.', want: 'expired', probe: ({ q, add, tick }) => { const a = add(); tick(8 * DAY); q.poll(); return String(q.get(a)?.status); } },
  { id: 'expired-take', say: 'An expired item cannot be taken.', want: 'refused', probe: ({ q, add, tick }) => { const a = add(); tick(8 * DAY); return q.take(a, 'ann').ok ? 'allowed' : 'refused'; } },
  { id: 'never-twice', say: 'A taken item is never handed out again, however long its worker stays silent.', want: 'no/taken', probe: ({ q, taken, tick }) => { const a = taken(); tick(30 * DAY); return offered(q, a) + '/' + q.get(a)?.status; } },
  { id: 'owner-only', say: 'Only the worker that took an item can report on it.', want: 'refused', probe: ({ q, taken }) => (q.report(taken(), 'bob', { text: 'x' }).ok ? 'allowed' : 'refused') },
  { id: 'report-untaken', say: 'An item nobody has taken accepts no reports.', want: 'refused', probe: ({ q, add }) => (q.report(add(), 'ann', { text: 'x' }).ok ? 'allowed' : 'refused') },
  { id: 'messages-kept', say: 'Keep every message, in the order it arrived.', want: 'a,b', probe: ({ q, taken }) => { const a = taken(); q.report(a, 'ann', { text: 'a' }); q.report(a, 'ann', { text: 'b' }); return q.get(a).messages.map((m) => m.text).join(); } },
  { id: 'message-time', say: 'Stamp each message with the time it arrived, in milliseconds.', want: 'yes', probe: ({ q, taken, at, tick }) => { const a = taken(); tick(7); q.report(a, 'ann', { text: 'a' }); return yn(q.get(a).messages[0].at === at()); } },
  { id: 'outcome-status', say: 'An outcome becomes the status of the item.', want: 'done/failed', probe: ({ q, taken }) => { const a = taken('A'), b = taken('B'); q.report(a, 'ann', { text: 'x', outcome: 'done' }); q.report(b, 'ann', { text: 'x', outcome: 'failed' }); return q.get(a).status + '/' + q.get(b).status; } },
  { id: 'key-once', say: 'A report repeated with the same `key` is stored once.', want: '1', probe: ({ q, taken }) => { const a = taken(); q.report(a, 'ann', { text: 'a', key: 'k' }); q.report(a, 'ann', { text: 'a', key: 'k' }); return String(q.get(a).messages.length); } },
  { id: 'key-repeat-ok', say: 'Repeating a report with the same `key` succeeds.', want: 'ok', probe: ({ q, taken }) => { const a = taken(); q.report(a, 'ann', { text: 'a', key: 'k' }); return q.report(a, 'ann', { text: 'a', key: 'k' }).ok ? 'ok' : 'refused'; } },
  { id: 'key-after-done', say: 'Repeating a report with the same `key` succeeds even when the first one finished the item.', want: 'ok/1', probe: ({ q, taken }) => { const a = taken(), r = { text: 'a', key: 'k', outcome: 'done' }; q.report(a, 'ann', r); return (q.report(a, 'ann', r).ok ? 'ok' : 'refused') + '/' + q.get(a).messages.length; } },
  { id: 'key-per-item', say: 'A key means nothing to other items.', want: '1', probe: ({ q, taken }) => { const a = taken('A'), b = taken('B'); q.report(a, 'ann', { text: 'a', key: 'k' }); q.report(b, 'ann', { text: 'b', key: 'k' }); return String(q.get(b).messages.length); } },
  { id: 'late-message', say: 'A finished item still accepts messages from its worker.', want: 'ok/2', probe: ({ q, taken }) => { const a = taken(); q.report(a, 'ann', { text: 'a', outcome: 'done' }); return (q.report(a, 'ann', { text: 'b' }).ok ? 'ok' : 'refused') + '/' + q.get(a).messages.length; } },
  { id: 'first-outcome', say: 'The first outcome stands.', want: 'done', probe: ({ q, taken }) => { const a = taken(); q.report(a, 'ann', { text: 'a', outcome: 'done' }); q.report(a, 'ann', { text: 'b', outcome: 'failed' }); return q.get(a).status; } },
  { id: 'mask-secrets', say: 'Replace anything that looks like a credential, such as a GitHub token starting `ghp_`, before storing a message.', want: 'masked', probe: ({ q, taken }) => { const a = taken(), s = 'ghp_' + 'a1B2'.repeat(9); q.report(a, 'ann', { text: `pushed with ${s} ok` }); const m = q.get(a).messages[0].text; return m.includes(s) ? 'stored' : m.includes('pushed with') ? 'masked' : 'dropped'; } },
  { id: 'cancel-waiting', say: 'Cancelling a waiting item withdraws it, and it can still be read as `cancelled`.', want: 'no/cancelled', probe: ({ q, add }) => { const a = add(); q.cancel(a); return offered(q, a) + '/' + q.get(a)?.status; } },
  { id: 'cancel-taken', say: 'An item that has been taken cannot be cancelled.', want: 'refused/taken', probe: ({ q, taken }) => { const a = taken(); return (q.cancel(a).ok ? 'allowed' : 'refused') + '/' + q.get(a).status; } },
  { id: 'one-live', say: 'Refuse a new item for a task that already has one waiting or taken.', want: 'refused/refused', probe: ({ q, add, taken }) => { add('A'); taken('B'); const f = (t) => (q.add({ task: t, prompt: 'again' }).ok ? 'allowed' : 'refused'); return f('A') + '/' + f('B'); } },
  { id: 'readd-after-end', say: 'Once a task’s item has ended in any way, the task can be added again.', want: 'yes', probe: ({ q, taken }) => { const a = taken(); q.report(a, 'ann', { text: 'x', outcome: 'failed' }); return yn(q.add({ task: 'T1', prompt: 'again' }).ok); } },
  { id: 'blank-prompt', say: 'Refuse a blank prompt.', want: 'refused', probe: ({ q }) => (q.add({ task: 'T1', prompt: '  ' }).ok ? 'allowed' : 'refused') },
  { id: 'pause-poll', say: 'While paused, nothing is offered.', want: '0', probe: ({ q, add }) => { add(); q.pause(); return String(q.poll().length); } },
  { id: 'pause-take', say: 'While paused, nothing can be taken.', want: 'refused', probe: ({ q, add }) => { const a = add(); q.pause(); return q.take(a, 'ann').ok ? 'allowed' : 'refused'; } },
  { id: 'pause-report', say: 'Work already taken carries on, and its worker can still report.', want: 'ok', probe: ({ q, taken }) => { const a = taken(); q.pause(); return q.report(a, 'ann', { text: 'x' }).ok ? 'ok' : 'refused'; } },
  { id: 'pause-add', say: 'New items can still be added.', want: 'ok', probe: ({ q }) => { q.pause(); return q.add({ task: 'T1', prompt: 'p' }).ok ? 'ok' : 'refused'; } },
  { id: 'copies', say: 'Changing a returned item does not change the queue.', want: 'safe', probe: ({ q, add }) => { const a = add(); q.get(a).status = 'done'; return q.get(a).status === 'waiting' ? 'safe' : 'exposed'; } },
  { id: 'pause-clock', matters: false, say: 'Time spent paused counts towards expiry.', want: 'expired', probe: ({ q, add, tick }) => { const a = add(); q.pause(); tick(25 * H); q.resume(); q.poll(); return String(q.get(a)?.status); } },
  { id: 'untrimmed-task', matters: false, say: 'Task names are compared exactly.', want: 'allowed', probe: ({ q, add }) => { add('A'); return q.add({ task: 'A ', prompt: 'p' }).ok ? 'allowed' : 'refused'; } },
  { id: 'empty-message', matters: false, say: 'An empty message is refused.', want: 'refused', probe: ({ q, taken }) => (q.report(taken(), 'ann', { text: '' }).ok ? 'ok' : 'refused') },
];
