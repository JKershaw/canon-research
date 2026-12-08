// Differential evaluator for the priority-queue definition.
// Usage (from this directory, Node 24+):
//   node check.mjs --reference-only          reference against itself + mutant kill check
//   node check.mjs candidate/queue.mjs        reference vs candidate (accepted cases, dev seeds, held-back seeds)
// Exit code 0 only when every case agrees and every mutant is killed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REF_DIR = path.join(here, 'upstream', 'dist');

// ---------- deterministic PRNG (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];

// ---------- accepted-input domain profiles
const PROFILES = {
  dev: { prios: [0, 1, 2, -1, 5], ids: ['a', 'b', 'c'], len: 40 },
  // held back: wider magnitudes, fractions, -0, more ids, longer runs
  held: { prios: [0, -0, 0.5, -2.25, 3, 1e9, -1e9, 7, Number.MAX_SAFE_INTEGER, 1e300, -1e300], ids: ['x', 'y', 'z', 'w', '🦀', ''], len: 90 },
};

function genSequence(seed, prof) {
  const r = rng(seed);
  const ops = [];
  let runN = 0;
  for (let i = 0; i < prof.len; i++) {
    const k = r();
    if (k < 0.45) {
      const shape = Math.floor(r() * 6);
      const run = `r${runN++}`;
      let options;
      if (shape === 0) options = undefined;
      else if (shape === 1) options = {};
      else if (shape === 2) options = { priority: pick(r, prof.prios) };
      else if (shape === 3) options = { id: pick(r, prof.ids) };
      else if (shape === 4) options = { priority: pick(r, prof.prios), id: pick(r, prof.ids) };
      else options = { priority: pick(r, prof.prios), id: pick(r, prof.ids), extra: true };
      ops.push(['enqueue', run, options]);
    } else if (k < 0.62) ops.push(['dequeue']);
    else if (k < 0.80) ops.push(['setPriority', r() < 0.85 ? pick(r, prof.ids) : 'missing-' + i, pick(r, prof.prios)]);
    else if (k < 0.93) ops.push(['filter', r() < 0.9 ? { priority: pick(r, prof.prios) } : {}]);
    else ops.push(['size']);
  }
  ops.push(['drain']);
  return ops;
}

// ---------- fixed accepted cases (README contract + verified quirks)
const FIXED = {
  'readme-raise': [['enqueue', 'u', { priority: 1 }], ['enqueue', 'c', { priority: 0, id: '🦀' }], ['enqueue', 'u2', { priority: 1 }], ['setPriority', '🦀', 2], ['drain']],
  'readme-lower': [['enqueue', 'u', { priority: 1 }], ['enqueue', 'c', { priority: 1, id: '🦀' }], ['enqueue', 'u2', { priority: 0 }], ['setPriority', '🦀', -1], ['drain']],
  'readme-sizeBy': [['enqueue', 'a', { priority: 1 }], ['enqueue', 'b', { priority: 0 }], ['enqueue', 'c', { priority: 1 }], ['filter', { priority: 1 }], ['filter', { priority: 0 }]],
  'equal-fifo': [['enqueue', 'a'], ['enqueue', 'b', {}], ['enqueue', 'c', { priority: 0 }], ['enqueue', 'd', { priority: 3 }], ['enqueue', 'e', { priority: 3 }], ['drain']],
  'same-priority-moves-back': [['enqueue', 'a', { priority: 1, id: 'x' }], ['enqueue', 'b', { priority: 1 }], ['enqueue', 'c', { priority: 1 }], ['setPriority', 'x', 1], ['drain']],
  'duplicate-id-first-only': [['enqueue', 'a', { id: 'd' }], ['enqueue', 'b', { id: 'd', priority: 5 }], ['setPriority', 'd', 9], ['setPriority', 'd', 9], ['drain']],
  'missing-id': [['enqueue', 'a', { id: 'p' }], ['setPriority', 'q', 1], ['size'], ['drain']],
  'filter-absent-priority': [['enqueue', 'a'], ['enqueue', 'b', { priority: 0 }], ['filter', {}], ['filter', { priority: 0 }], ['filter', { priority: -0 }]],
  'empty-dequeue': [['dequeue'], ['size'], ['enqueue', 'a', { priority: -4 }], ['dequeue'], ['dequeue'], ['size']],
  'filter-is-copy': [['enqueue', 'a'], ['filterMutate', { priority: 0 }], ['drain']],
  'lower-insert-middle': [['enqueue', 'a', { priority: 5 }], ['enqueue', 'b', { priority: 1 }], ['enqueue', 'c', { priority: 3 }], ['enqueue', 'd', { priority: 3 }], ['enqueue', 'e', { priority: 5 }], ['drain']],
};

// ---------- runner: returns an observation trace
function trace(Queue, ops) {
  const q = new Queue();
  const other = new Queue();
  const out = [];
  const obs = (fn) => {
    try { return { v: fn() }; } catch (e) { return { throw: e?.constructor?.name, message: e?.message }; }
  };
  for (const op of ops) {
    const [name, a, b] = op;
    if (name === 'enqueue') out.push(obs(() => (b === undefined ? q.enqueue(a) : q.enqueue(a, { ...b }))));
    else if (name === 'dequeue') out.push(obs(() => q.dequeue()));
    else if (name === 'setPriority') out.push(obs(() => q.setPriority(a, b)));
    else if (name === 'filter') out.push(obs(() => q.filter({ ...a })));
    else if (name === 'filterMutate') out.push(obs(() => { const f = q.filter({ ...a }); f.length = 0; f.push('junk'); return q.size; }));
    else if (name === 'size') out.push(obs(() => q.size));
    else if (name === 'drain') out.push(obs(() => { const d = []; while (q.size > 0) d.push(q.dequeue()); d.push(q.dequeue()); return d; }));
    out.push({ size: q.size });
  }
  out.push({ otherSize: other.size, otherDequeue: other.dequeue() });
  return JSON.stringify(out, (k, v) => (Object.is(v, -0) ? '-0' : v));
}

// run-is-never-called + instance independence
function sideChecks(Queue) {
  let calls = 0;
  const fn = () => { calls++; };
  const q1 = new Queue(), q2 = new Queue();
  q1.enqueue(fn, { priority: 2, id: 'f' });
  q1.setPriority('f', 3);
  const f = q1.filter({ priority: 3 });
  const d = q1.dequeue();
  return JSON.stringify({ calls, same: d === fn && f[0] === fn, q2: q2.size, typeofCtor: typeof Queue });
}

async function load(file) {
  const m = await import(pathToFileURL(path.resolve(file)).href + '?v=' + Math.random());
  return m.default;
}

const MUTANTS = [
  // Expected equivalent on finite priorities: lowerBound also appends after equal priorities.
  ['fast-path-strict', 'priority-queue.js', '.priority >= options.priority', '.priority > options.priority', 'equivalent'],
  ['fast-path-inverted', 'priority-queue.js', '.priority >= options.priority', '.priority <= options.priority'],
  ['lower-bound-strict', 'lower-bound.js', 'comparator(array[it], value) <= 0', 'comparator(array[it], value) < 0'],
  ['dequeue-pop', 'priority-queue.js', 'this.#queue.shift()', 'this.#queue.pop()'],
  ['last-duplicate', 'priority-queue.js', '#queue.findIndex(', '#queue.findLastIndex('],
  ['error-type', 'priority-queue.js', 'new ReferenceError(', 'new TypeError('],
  ['filter-default-zero', 'priority-queue.js', '=== options.priority)', '=== (options.priority ?? 0))'],
  ['same-priority-stays', 'priority-queue.js', 'const [item] = this.#queue.splice(index, 1);', 'if (this.#queue[index].priority === priority) return; const [item] = this.#queue.splice(index, 1);'],
  ['default-priority-one', 'priority-queue.js', 'priority: 0,', 'priority: 1,'],
];

async function mutant(m) {
  const [, file, from, to] = m;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-mutant-'));
  for (const f of ['priority-queue.js', 'lower-bound.js']) {
    let src = fs.readFileSync(path.join(REF_DIR, f), 'utf8');
    if (f === file) {
      if (!src.includes(from)) throw new Error(`mutant ${m[0]}: pattern not found`);
      src = src.replace(from, to);
    }
    fs.writeFileSync(path.join(dir, f), src);
  }
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  return load(path.join(dir, 'priority-queue.js'));
}

function suites() {
  const s = [];
  for (const [n, ops] of Object.entries(FIXED)) s.push({ set: 'accepted', name: n, ops });
  for (let seed = 1; seed <= 300; seed++) s.push({ set: 'dev', name: `dev-${seed}`, ops: genSequence(seed, PROFILES.dev) });
  for (let seed = 9001; seed <= 9300; seed++) s.push({ set: 'held', name: `held-${seed}`, ops: genSequence(seed, PROFILES.held) });
  return s;
}

function compare(Ref, Cand, all) {
  const res = { accepted: [0, 0], dev: [0, 0], held: [0, 0], side: null, first: null };
  for (const c of all) {
    const r = trace(Ref, c.ops), k = trace(Cand, c.ops);
    res[c.set][1]++;
    if (r === k) res[c.set][0]++;
    else if (!res.first) res.first = { case: c.name, set: c.set, ops: c.ops, reference: JSON.parse(r), candidate: JSON.parse(k) };
  }
  res.side = sideChecks(Ref) === sideChecks(Cand);
  return res;
}

const arg = process.argv[2];
const Ref = await load(path.join(REF_DIR, 'priority-queue.js'));
const all = suites();
const report = { node: process.version, cases: all.length };
let ok = true;

const self = compare(Ref, Ref, all);
report.referenceSelf = { accepted: self.accepted, dev: self.dev, held: self.held, side: self.side };
ok &&= !self.first && self.side;

report.mutants = {};
for (const m of MUTANTS) {
  const M = await mutant(m);
  const r = compare(Ref, M, all);
  const killed = !!r.first || !r.side;
  const expectEquivalent = m[4] === 'equivalent';
  report.mutants[m[0]] = { killed, expectEquivalent, firstCase: r.first?.case ?? (r.side ? null : 'side-checks') };
  ok &&= expectEquivalent ? !killed : killed;
}

if (arg && arg !== '--reference-only') {
  const Cand = await load(arg);
  const r = compare(Ref, Cand, all);
  report.candidate = { file: arg, accepted: r.accepted, dev: r.dev, held: r.held, side: r.side, firstCounterexample: r.first };
  ok &&= !r.first && r.side;
}
report.pass = ok;
console.log(JSON.stringify(report, null, 2));
process.exitCode = ok ? 0 : 1;
