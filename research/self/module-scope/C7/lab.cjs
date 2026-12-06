'use strict';
// lab.cjs: Canon engine (audit / pin / why / where)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Make the public API available before any CLI execution.
module.exports = { audit, pin };

let acorn;
try { acorn = require(path.join(__dirname, 'vendor', 'acorn.cjs')); }
catch (e) { acorn = require('acorn'); }

const JS_EXT = /\.(js|cjs|mjs)$/i;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function readJSON(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Normalize a relative path. Return null if it is invalid, absolute or escaping.
function normPath(p) {
  if (typeof p !== 'string' || p === '') return null;
  let s = p.replace(/\\/g, '/');
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null;
  s = path.posix.normalize(s);
  if (s.endsWith('/')) s = s.slice(0, -1);
  if (s === '' || s === '.' || s === '..' || s.startsWith('../')) return null;
  return s;
}

function splitLines(src) { return src.split('\n'); }

function fingerprint(lines, start, end) {
  return crypto.createHash('sha256')
    .update(lines.slice(start - 1, end).join('\n'), 'utf8').digest('hex');
}

function validRange(r, count) {
  return Array.isArray(r) && r.length === 2 &&
    Number.isInteger(r[0]) && Number.isInteger(r[1]) &&
    r[0] >= 1 && r[0] <= r[1] && r[1] <= count;
}

function lineStarts(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  return starts;
}

function lineOf(starts, offset) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

function walk(root, rel, out) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); }
  catch (e) { return; }
  for (const ent of entries) {
    const r = rel ? rel + '/' + ent.name : ent.name;
    if (ent.isDirectory()) walk(root, r, out);
    else if (ent.isFile() && JS_EXT.test(ent.name)) out.push(r);
  }
}

function normRule(r) {
  return typeof r === 'string' ? r.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function audit(dir, { runTests = true } = {}) {
  dir = path.resolve(dir || process.cwd());
  const errors = [], warnings = [];
  let spec = {}, map = {};
  try { spec = readJSON(path.join(dir, 'spec.json')); }
  catch (e) { errors.push(`cannot load spec.json: ${e.message}`); }
  try { map = readJSON(path.join(dir, 'map.json')); }
  catch (e) { errors.push(`cannot load map.json: ${e.message}`); }
  if (!isPlainObject(spec)) { errors.push('spec.json must be an object'); spec = {}; }
  if (!isPlainObject(map)) { errors.push('map.json must be an object'); map = {}; }

  // ---- definitions
  const rawNodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  if (!Array.isArray(spec.nodes)) errors.push('spec.json nodes must be an array');
  const nodes = [];
  const byId = new Map();
  const ruleSeen = new Map();
  for (const n of rawNodes) {
    if (!isPlainObject(n) || typeof n.id !== 'string' || n.id === '') {
      errors.push(`invalid node: ${JSON.stringify(n)}`); continue;
    }
    if (byId.has(n.id)) { errors.push(`duplicate node ID: ${n.id}`); continue; }
    const nr = normRule(n.rule);
    if (!nr) errors.push(`empty rule: ${n.id}`);
    else if (ruleSeen.has(nr)) errors.push(`duplicate rule: ${n.id} duplicates ${ruleSeen.get(nr)}`);
    else ruleSeen.set(nr, n.id);
    let req = n.requires;
    if (req === undefined) req = [];
    if (!Array.isArray(req)) { errors.push(`requires must be an array: ${n.id}`); req = []; }
    const entry = { node: n, id: n.id, requires: req, anchors: [], closure: [] };
    byId.set(n.id, entry);
    nodes.push(entry);
  }
  const order = new Map(nodes.map((e, i) => [e.id, i]));

  // ---- closure
  for (const e of nodes) for (const r of e.requires) {
    if (typeof r !== 'string' || !byId.has(r)) errors.push(`unknown ID: ${e.id} requires ${JSON.stringify(r)}`);
  }
  const closureOf = (id) => {
    const seen = new Set(); const stack = [id];
    while (stack.length) {
      const c = stack.pop();
      if (seen.has(c) || !byId.has(c)) continue;
      seen.add(c);
      for (const r of byId.get(c).requires) if (typeof r === 'string' && byId.has(r)) stack.push(r);
    }
    return [...seen].sort((a, b) => order.get(a) - order.get(b));
  };
  for (const e of nodes) e.closure = closureOf(e.id);
  // cycles
  const color = new Map();
  const pathStack = [];
  const cycles = new Set();
  const dfs = (id) => {
    color.set(id, 1); pathStack.push(id);
    for (const r of byId.get(id).requires) {
      if (typeof r !== 'string' || !byId.has(r)) continue;
      const c = color.get(r) || 0;
      if (c === 1) {
        const cyc = pathStack.slice(pathStack.indexOf(r)).concat(r).join(' -> ');
        if (!cycles.has(cyc)) { cycles.add(cyc); errors.push(`cycle: ${cyc}`); }
      } else if (c === 0) dfs(r);
    }
    pathStack.pop(); color.set(id, 2);
  };
  for (const e of nodes) if (!color.get(e.id)) dfs(e.id);
  const root = spec.root;
  if (typeof root !== 'string' || !byId.has(root)) errors.push(`unknown root: ${JSON.stringify(root)}`);
  else {
    const reach = new Set(byId.get(root).closure);
    for (const e of nodes) if (!reach.has(e.id)) errors.push(`unreachable from root: ${e.id}`);
  }

  // ---- scope
  const scope = [];
  const scopeSet = new Set();
  if (!Array.isArray(map.scope)) errors.push('map.json scope must be an array');
  for (const s of Array.isArray(map.scope) ? map.scope : []) {
    const n = normPath(s);
    if (n === null) { errors.push(`invalid scope path: ${JSON.stringify(s)}`); continue; }
    if (!scopeSet.has(n)) { scopeSet.add(n); scope.push(n); }
  }
  const sourceType = new Map();
  if (map.sourceTypes !== undefined) {
    if (!isPlainObject(map.sourceTypes)) errors.push('map.json sourceTypes must be an object');
    else for (const [k, v] of Object.entries(map.sourceTypes)) {
      let ok = true;
      if (!scopeSet.has(k)) { errors.push(`sourceTypes key is not a normalized scoped path: ${JSON.stringify(k)}`); ok = false; }
      if (v !== 'script' && v !== 'module') { errors.push(`invalid source type for ${JSON.stringify(k)}: ${JSON.stringify(v)}`); ok = false; }
      if (ok) sourceType.set(k, v);
    }
  }

  const files = new Map();
  for (const name of scope) {
    const f = { name, source: null, lines: null, starts: null, tokens: [], owners: [], readable: false };
    files.set(name, f);
    let src;
    try { src = fs.readFileSync(path.join(dir, name), 'utf8'); }
    catch (e) { errors.push(`cannot read scoped file: ${name}`); continue; }
    f.readable = true; f.source = src;
    f.lines = splitLines(src); f.starts = lineStarts(src);
    const st = sourceType.get(name) || 'script';
    const opts = { ecmaVersion: 'latest', sourceType: st, locations: true };
    let syntaxReported = false;
    try { acorn.parse(src, opts); }
    catch (e) { errors.push(`syntax error in ${name}: ${e.message}`); syntaxReported = true; }
    try { for (const t of acorn.tokenizer(src, opts)) f.tokens.push(t); }
    catch (e) { if (!syntaxReported) errors.push(`syntax error in ${name}: ${e.message}`); }
    f.owners = f.tokens.map(() => new Set());
  }
  const discovered = [];
  walk(dir, '', discovered);
  for (const d of discovered.sort()) {
    if (d === 'cases.cjs') continue;
    if (!scopeSet.has(d)) errors.push(`undeclared JavaScript file: ${d}`);
  }

  // ---- anchors
  let anchorCount = 0;
  const links = map.links === undefined ? {} : map.links;
  if (!isPlainObject(links)) errors.push('map.json links must be an object');
  else for (const [id, list] of Object.entries(links)) {
    if (!byId.has(id)) { errors.push(`anchors for unknown node ID: ${id}`); continue; }
    if (!Array.isArray(list)) { errors.push(`links for ${id} must be an array`); continue; }
    list.forEach((a, i) => {
      const where = `${id}[${i}]`;
      if (!isPlainObject(a)) { errors.push(`invalid anchor ${where}`); return; }
      const file = normPath(a.file);
      if (file === null || !scopeSet.has(file)) { errors.push(`anchor ${where} file not in scope: ${JSON.stringify(a.file)}`); return; }
      const f = files.get(file);
      if (!f.readable) { errors.push(`anchor ${where} file unreadable: ${file}`); return; }
      if (!validRange(a.lines, f.lines.length)) { errors.push(`anchor ${where} invalid line range: ${JSON.stringify(a.lines)}`); return; }
      const [s, e] = a.lines;
      if (a.sha256 !== fingerprint(f.lines, s, e)) { errors.push(`anchor ${where} fingerprint mismatch: ${file}:${s}-${e}`); return; }
      const rs = f.starts[s - 1];
      const re = f.starts[e - 1] + f.lines[e - 1].length;
      const inside = [];
      f.tokens.forEach((t, k) => { if (t.start >= rs && t.end <= re) inside.push(k); });
      if (!inside.length) { errors.push(`anchor ${where} contains no complete syntax token: ${file}:${s}-${e}`); return; }
      for (const k of inside) f.owners[k].add(id);
      byId.get(id).anchors.push({ file, lines: [s, e], sha256: a.sha256 });
      anchorCount++;
    });
  }
  for (const e of nodes) {
    if (!e.closure.some(c => byId.get(c).anchors.length)) errors.push(`no anchor in closure: ${e.id}`);
  }

  // ---- coverage
  const fileReports = [];
  let tTok = 0, tCov = 0, tSh = 0;
  for (const name of scope) {
    const f = files.get(name);
    let cov = 0, sh = 0; const missing = [];
    f.tokens.forEach((t, k) => {
      const n = f.owners[k].size;
      if (n >= 1) cov++;
      if (n >= 2) sh++;
      if (n === 0) {
        const ln = lineOf(f.starts, t.start);
        if (missing[missing.length - 1] !== ln) missing.push(ln);
      }
    });
    const uniq = [...new Set(missing)].sort((a, b) => a - b);
    if (uniq.length) errors.push(`uncovered tokens in ${name} at lines ${uniq.join(', ')}`);
    tTok += f.tokens.length; tCov += cov; tSh += sh;
    fileReports.push({ name, source: f.source, tokens: f.tokens.length, covered: cov, shared: sh, missing: uniq });
  }

  // ---- evidence
  const evidence = [];
  let passed = 0;
  if (runTests) {
    let cases = null;
    const cp = path.join(dir, 'cases.cjs');
    try { delete require.cache[require.resolve(cp)]; } catch (e) { /* not cached */ }
    try { cases = require(cp); }
    catch (e) { errors.push(`cannot load cases.cjs: ${e && e.message}`); }
    if (cases !== null && !Array.isArray(cases)) { errors.push('cases.cjs must export an array'); cases = null; }
    const directPass = new Set();
    for (const c of cases || []) {
      if (!Array.isArray(c) || !Array.isArray(c[0]) || typeof c[2] !== 'function') {
        errors.push(`invalid test tuple: ${JSON.stringify(Array.isArray(c) ? c[1] : c)}`);
        continue;
      }
      const [ids, name] = c;
      for (const id of ids) if (!byId.has(id)) errors.push(`unknown test ID: ${JSON.stringify(id)} in ${JSON.stringify(name)}`);
      const rec = { ids: ids.slice(), name, pass: true };
      try { c[2](); }
      catch (e) { rec.pass = false; rec.error = String(e && e.message !== undefined ? e.message : e); }
      if (rec.pass) { passed++; for (const id of ids) directPass.add(id); }
      else errors.push(`test failed: ${name}: ${rec.error}`);
      evidence.push(rec);
    }
    for (const e of nodes) {
      if (e.requires.length === 0 && !directPass.has(e.id)) warnings.push(`leaf without passing evidence: ${e.id}`);
    }
  }

  return {
    title: spec.title,
    root: spec.root,
    nodes: nodes.map(e => ({ ...e.node, anchors: e.anchors, closure: e.closure })),
    scope,
    stats: { nodes: nodes.length, anchors: anchorCount, tokens: tTok, covered: tCov, shared: tSh, tests: evidence.length, passed },
    files: fileReports,
    evidence,
    errors,
    warnings,
  };
}

function pin(dir) {
  dir = path.resolve(dir || process.cwd());
  const mp = path.join(dir, 'map.json');
  const map = readJSON(mp);
  const cache = new Map();
  if (isPlainObject(map) && isPlainObject(map.links)) {
    for (const list of Object.values(map.links)) {
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        if (!isPlainObject(a)) continue;
        const file = normPath(a.file);
        if (file === null) continue;
        if (!cache.has(file)) {
          try { cache.set(file, splitLines(fs.readFileSync(path.join(dir, file), 'utf8'))); }
          catch (e) { cache.set(file, null); }
        }
        const lines = cache.get(file);
        if (!lines || !validRange(a.lines, lines.length)) continue;
        a.sha256 = fingerprint(lines, a.lines[0], a.lines[1]);
      }
    }
  }
  fs.writeFileSync(mp, JSON.stringify(map, null, 2) + '\n');
}

function why(dir, file, line) {
  dir = path.resolve(dir || process.cwd());
  const rep = audit(dir, { runTests: false });
  const errors = rep.errors.slice();
  const empty = { direct: [], dependent: [], errors };
  let rel = typeof file === 'string' ? file : '';
  if (path.isAbsolute(rel)) rel = path.relative(dir, rel);
  const name = normPath(rel);
  if (name === null || !rep.scope.includes(name)) { errors.push(`not a scoped file: ${file}`); return empty; }
  let src;
  try { src = fs.readFileSync(path.join(dir, name), 'utf8'); }
  catch (e) { errors.push(`cannot read scoped file: ${file}`); return empty; }
  const count = splitLines(src).length;
  const ln = typeof line === 'number' ? line : (/^\d+$/.test(String(line)) ? Number(line) : NaN);
  if (!Number.isInteger(ln) || ln < 1 || ln > count) { errors.push(`invalid line: ${line}`); return empty; }
  const direct = rep.nodes.filter(n => n.anchors.some(a => a.file === name && a.lines[0] <= ln && ln <= a.lines[1]));
  const ds = new Set(direct.map(n => n.id));
  const dependent = rep.nodes.filter(n => n.closure.some(c => ds.has(c)));
  return { direct: direct.map(n => [n.id, n.rule]), dependent: dependent.map(n => [n.id, n.rule]), errors };
}

function where(dir, id) {
  const rep = audit(dir, { runTests: false });
  const node = rep.nodes.find(n => n.id === id);
  if (!node) throw new Error(`unknown ID: ${id}`);
  const set = new Set(node.closure);
  return rep.nodes.filter(n => set.has(n.id)).map(n => ({ id: n.id, rule: n.rule, anchors: n.anchors }));
}

function cli(argv) {
  const [cmd, ...args] = argv;
  const out = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  try {
    if (cmd === 'audit') {
      const rep = audit(path.resolve(args[0] || process.cwd()));
      for (const f of rep.files) delete f.source;
      out(rep);
      return rep.errors.length ? 1 : 0;
    }
    if (cmd === 'pin') { pin(path.resolve(args[0] || process.cwd())); return 0; }
    if (cmd === 'why') {
      let d, f, l;
      if (args.length >= 3) [d, f, l] = args; else { d = process.cwd(); [f, l] = args; }
      const r = why(path.resolve(d), f, l);
      out(r);
      return r.errors.length ? 1 : 0;
    }
    if (cmd === 'where') {
      let d, s;
      if (args.length >= 2) [d, s] = args; else { d = process.cwd(); [s] = args; }
      out(where(path.resolve(d), s));
      return 0;
    }
    process.stderr.write('usage: lab.cjs audit|pin [DIR] | why [DIR] FILE LINE | where [DIR] SPEC\n');
    return 2;
  } catch (e) {
    process.stderr.write(`error: ${e && e.message}\n`);
    return 1;
  }
}

if (require.main === module) process.exitCode = cli(process.argv.slice(2));
